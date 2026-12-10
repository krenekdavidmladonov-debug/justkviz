import { offlineOperationContent, parseOfflineOperation, parseOfflineScore, type OfflineCommand, type OfflineOperation } from '@filmovy-kviz/quiz-domain';
import { offlineDigest } from './offlineCrypto';

/** Convert a score sheet into one bounded correction per changed cell; the server replays against its own seed. */
export async function readResults(file: File, eventId: string) {
  if (file.size > 1024 * 1024) throw new Error('Soubor výsledků je příliš velký.');
  const data = JSON.parse(await file.text()) as Record<string, unknown>;
  if (data?.format !== 'justkviz-results-1' || data.eventId !== eventId || typeof data.exportId !== 'string'
    || !/^[a-f0-9]{64}$/u.test(data.exportId) || !Array.isArray(data.scores)) {
    throw new Error('Vyberte JSON s výsledky této akce.');
  }
  if (data.scores.length > 200) throw new Error('Online import podporuje nejvýše 200 výsledků týmů v kolech.');
  if (!data.scores.length) throw new Error('Soubor neobsahuje žádný tým.');
  const byRound = new Map<string, { teamId: string; expectedRevision: number; halfPoints: number; reason: string }[]>();
  const names = new Set<string>();
  for (const row of data.scores as Record<string, unknown>[]) {
    const { value, ...base } = row;
    const { teamId, roundId, halfPoints, revision } = parseOfflineScore(base);
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || (value > 2000 && value !== halfPoints)) throw new Error('Nejdříve doplňte platné body za všechna kola.');
    const key = JSON.stringify([roundId, teamId]);
    if (names.has(key)) throw new Error('Soubor obsahuje duplicitní body.');
    names.add(key);
    if (value === halfPoints) continue;
    const changes = byRound.get(roundId) ?? [];
    changes.push({ teamId, expectedRevision: revision, halfPoints: value, reason: 'Import výsledků ze zálohy JustKvíz' });
    byRound.set(roundId, changes);
  }
  const operations: OfflineOperation[] = [];
  const add = async (command: OfflineCommand) => {
    const content = { ...command, operationId: 'zip-' + operations.length, observedAtMs: data.observedAt as number,
      sequence: operations.length + 1, previousHash: operations.at(-1)?.hash ?? '0'.repeat(64) };
    operations.push(parseOfflineOperation({ ...content, hash: await offlineDigest(offlineOperationContent(content)) }));
  };
  await add({ type: 'start', payload: {} });
  for (const [roundId, changes] of byRound) await add({ type: 'round-scores', payload: { roundId, changes } });
  await add({ type: 'end', payload: {} });
  return { exportId: data.exportId, operations };
}
