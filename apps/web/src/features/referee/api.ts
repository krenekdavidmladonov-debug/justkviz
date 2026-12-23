import { httpsCallable } from 'firebase/functions';
import { getFirebaseServices } from '../../services/firebase/client';
import type { Score, ScoreHistory, ScoreRound } from '../scoring/model';
import type { RoundScoreRequest, RoundScoreResponse } from '../scoring/api';
export interface Access { accessId: string; label: string; expiresAt: string; version: number; status: 'active' | 'expired' | 'revoked' }
export interface Credential { eventId: string; accessId: string; key: string }
export interface RefereeEvent { eventId: string; title: string; label: string; expiresAt: string; scoringEpoch?: number; snapshotId: string; rounds: ScoreRound[]; teams: { id: string; name: string }[]; scores: (Score & { teamId: string; roundId: string })[]; sync?: 'full'; cursor?: string }
export type RefereeChanges = Partial<Omit<RefereeEvent, 'scores' | 'sync' | 'cursor'>> & { sync: 'delta' | 'unchanged'; cursor: string; scores: RefereeEvent['scores'] };
export type RefereeRead = RefereeEvent | RefereeChanges;
export async function refereeCall<T>(name: string, data: unknown): Promise<T> { return (await httpsCallable<unknown, T>(getFirebaseServices().functions, name)(data)).data; }
let prepared = false;
export function readReferee(c: Credential, cursor?: string) {
  const view = refereeCall<RefereeRead>('readRefereeEvent', { ...c, sync: true, ...(cursor === undefined ? {} : { cursor }) });
  if (!prepared) {
    prepared = true;
    // Prepare concurrent writes alongside the initial read, without blocking either operation.
    void Promise.allSettled(Array.from({ length: 3 }, () => refereeCall('saveRefereeScore', { warmup: true })));
  }
  return view;
}
export const writeRefereeRound = (c: Credential, score: RoundScoreRequest) => refereeCall<RoundScoreResponse>('saveRefereeScore', { credential: c, score });
export const historyReferee = (c: Credential, teamId: string, roundId: string) => refereeCall<ScoreHistory[]>('readRefereeHistory', { ...c, teamId, roundId });
