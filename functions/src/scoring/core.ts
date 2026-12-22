import { eventScoringEpoch } from '@filmovy-kviz/quiz-domain';
import { assertEventOperational } from '../events/guards.js';
import { createHash } from 'node:crypto';
import { runAccessTransaction } from '../access/authorization.js';
import { getFirestore, Timestamp, FieldValue, type Transaction } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { isObject } from '../events/validation.js';
import { parseScoreRequest, parseRoundScoreRequest } from './validation.js';

export type ScoreInput = ReturnType<typeof parseScoreRequest>;
export type ScoreActor = { event?: Record<string, unknown>; startVersion?: Timestamp; key: string; audit: { actorUid: string } | { actorAccessId: string; actorLabel: string } };
export const scoreHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

type Authorize = (transaction: Transaction, opening: boolean) => Promise<ScoreActor>;
type RoundInput = ReturnType<typeof parseRoundScoreRequest>;
type SavedScore = { teamId: string; scoreId: string; revision: number; halfPoints: number | null };

export function commitScore(input: ScoreInput, authorize: Authorize) {
  return commitScores(input, authorize, scores => {
    const { scoreId, revision, halfPoints } = scores[0]!;
    return { scoreId, revision, halfPoints };
  });
}

export function commitRoundScores(input: RoundInput, authorize: Authorize) {
  return commitScores(input, authorize, scores => ({ scores }));
}

// Both formats share an atomic write, but retain their original receipt keys and responses.
async function commitScores<T>(input: ScoreInput | RoundInput, authorize: Authorize, result: (scores: SavedScore[]) => T) {
  const batch = 'scores' in input;
  const entries = batch ? input.scores : [input];
  const db = getFirestore(), eventRef = db.collection('events').doc(input.eventId);
  const fingerprint = scoreHash(input);
  const retry = new Error('Recheck event in transaction');
  let starting = false;
  const commit = (opening: boolean) => runAccessTransaction(db, async (transaction, read) => {
    starting = false;
    const actor = await authorize(transaction, opening);
    const event = actor.event ?? (await read(eventRef)).data();
    if (!event) throw new HttpsError('not-found', 'Event was not found.');
    assertScoringEpoch(event, input.scoringEpoch ?? 0);
    const operationRef = eventRef.collection('scoreOperations').doc(scoreHash([actor.key, input.eventId, batch ? 'saveEventRoundScores' : 'saveEventScore', input.requestId]));
    const operation = (await transaction.get(operationRef)).data();
    if (operation) {
      // Replays and conflicts return data without committing an event precondition.
      if (actor.startVersion) throw retry;
      if (operation.fingerprint !== fingerprint) throw new HttpsError('already-exists', 'Request ID was used with different content.');
      return operation.response as T;
    }
    assertEventOperational(event);
    if (!['ready', 'live', 'finalizing'].includes(event.lifecycleStatus as string)) throw new HttpsError('failed-precondition', 'This event cannot be scored.');
    if (!isObject(event.quizAssignment) || event.quizAssignment.snapshotId !== input.snapshotId || !isObject(event.scoring) || event.scoring.unitScale !== 2 || typeof event.scoring.started !== 'boolean') throw new HttpsError('failed-precondition', 'The event snapshot or scoring configuration changed.');
    const snapshotRef = db.collection('quizSnapshots').doc(input.snapshotId);
    const records = entries.map(score => {
      const scoreId = scoreHash([score.teamId, input.roundId]);
      return { input: score, scoreId, teamRef: eventRef.collection('registrations').doc(score.teamId), scoreRef: eventRef.collection('scores').doc(scoreId) };
    });
    const [snapshot, round, ...documents] = await transaction.getAll(snapshotRef, snapshotRef.collection('rounds').doc(input.roundId),
      ...records.flatMap(row => [row.teamRef, row.scoreRef]));
    if (!snapshot?.exists || !round?.exists) throw new HttpsError('not-found', 'Snapshot round was not found.');
    const rows = records.map((row, index) => {
      const team = documents[index * 2]!.data(), current = documents[index * 2 + 1]!.data();
      if (!team || team.eventId !== input.eventId) throw new HttpsError('not-found', 'Team was not found in this event.');
      if (team.status !== 'accepted') throw new HttpsError('failed-precondition', 'Only accepted teams can be scored.');
      const revision = (current?.revision ?? 0) as number, previous = (current?.halfPoints ?? null) as number | null;
      if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER || (previous !== null && (!Number.isSafeInteger(previous) || previous < 0)) || (current && (current.teamId !== row.input.teamId || current.roundId !== input.roundId || current.snapshotId !== input.snapshotId))) throw new HttpsError('failed-precondition', 'Stored score is malformed.');
      return { ...row, revision, previous };
    });
    const conflicts = rows.filter(row => row.revision !== row.input.expectedRevision).map(row => ({ teamId: row.input.teamId, revision: row.revision, halfPoints: row.previous }));
    if (conflicts.length && actor.startVersion) throw retry;
    if (!batch && conflicts.length) {
      const { revision, halfPoints } = conflicts[0]!;
      throw new HttpsError('aborted', 'Score changed in another client.', { revision, halfPoints });
    }
    if (conflicts.length) throw new HttpsError('aborted', 'Round scores changed in another client. No scores were saved.', { scores: conflicts });
    for (const row of rows) {
      if ((row.previous !== null || row.input.halfPoints === null) && row.input.reason === '') throw new HttpsError('invalid-argument', 'A correction or clearing requires a reason.');
      if (row.previous === row.input.halfPoints) throw new HttpsError('failed-precondition', 'Score is unchanged.');
    }
    const now = Timestamp.now(), scores = rows.map(row => ({ teamId: row.input.teamId, scoreId: row.scoreId, revision: row.revision + 1, halfPoints: row.input.halfPoints }));
    const response = result(scores);
    for (const [index, row] of rows.entries()) {
      const revision = scores[index]!.revision;
      transaction.set(row.scoreRef, { teamId: row.input.teamId, roundId: input.roundId, snapshotId: input.snapshotId, halfPoints: row.input.halfPoints, revision, updatedAt: now,
        ...('actorUid' in actor.audit ? { updatedBy: actor.audit.actorUid } : { updatedByAccessId: actor.audit.actorAccessId, actorLabel: actor.audit.actorLabel }) });
      transaction.create(row.scoreRef.collection('history').doc(String(revision)), { revision, previousHalfPoints: row.previous, halfPoints: row.input.halfPoints, ...actor.audit, createdAt: now, reason: row.input.reason });
    }
    transaction.create(operationRef, { fingerprint, response, ...actor.audit, createdAt: now });
    if (!event.scoring.started) {
      if (!Number.isSafeInteger(event.revision) || (event.revision as number) >= Number.MAX_SAFE_INTEGER) throw new HttpsError('failed-precondition', 'Invalid event revision.');
      starting = !!actor.startVersion;
      transaction.update(eventRef, { 'scoring.started': true, revision: (event.revision as number) + 1, updatedAt: now,
        ...('actorUid' in actor.audit ? { updatedBy: actor.audit.actorUid } : { updatedBy: FieldValue.delete(), updatedByAccessId: actor.audit.actorAccessId }) },
        actor.startVersion ? { lastUpdateTime: actor.startVersion } : { exists: true });
    }
    return response;
  });
  try { return await commit(true); }
  catch (error) {
    if (error === retry || (starting && isObject(error) && error.code === 9)) return commit(false);
    throw error;
  }
}

/** Check before receipt replay as well as every new write, including an empty cell. */
function assertScoringEpoch(event: Record<string, unknown>, requested: number): void {
  let epoch: number;
  try { epoch = eventScoringEpoch(event.scoring); }
  catch { throw new HttpsError('failed-precondition', 'Generace bodování není platná. Kontaktujte správce.'); }
  if (epoch !== requested) throw new HttpsError('aborted', 'Body akce byly smazány. Staré změny nelze uložit. Obnovte stránku a zadejte body znovu.');
}
