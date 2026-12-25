import { httpsCallable } from 'firebase/functions';
import { getFirebaseFunctions } from '../../services/firebase/functions';
import type { Score, ScoreHistory, ScoreRound } from '../scoring/model';
import type { RoundScoreRequest, RoundScoreResponse } from '../scoring/api';
export interface Access { accessId: string; label: string; expiresAt: string; version: number; status: 'active' | 'expired' | 'revoked' }
export interface Credential { eventId: string; accessId: string; key: string }
export interface RefereeEvent { eventId: string; title: string; label: string; expiresAt: string; scoringEpoch?: number; snapshotId: string; rounds: ScoreRound[]; teams: { id: string; name: string }[]; scores: (Score & { teamId: string; roundId: string })[]; sync?: 'full'; cursor?: string }
export type RefereeChanges = Partial<Omit<RefereeEvent, 'scores' | 'sync' | 'cursor'>> & { sync: 'delta' | 'unchanged'; cursor: string; scores: RefereeEvent['scores'] };
export type RefereeRead = RefereeEvent | RefereeChanges;
export async function refereeCall<T>(name: string, data: unknown): Promise<T> { return (await httpsCallable<unknown, T>(getFirebaseFunctions(), name)(data)).data; }
let prepared = false;
export function readReferee(c: Credential, cursor?: string) {
  const view = refereeCall<RefereeRead>('readRefereeEvent', { ...c, sync: true, ...(cursor === undefined ? {} : { cursor }) });
  if (!prepared) {
    prepared = true;
    // Only prepare extra concurrent saves if the first probe is still pending.
    const ping = () => refereeCall('saveRefereeScore', { warmup: true });
    const timer = setTimeout(() => { void Promise.allSettled([ping(), ping()]); }, 500);
    const cancel = () => clearTimeout(timer);
    void ping().then(cancel, cancel);
  }
  return view;
}
export const writeRefereeRound = (c: Credential, score: RoundScoreRequest) => refereeCall<RoundScoreResponse>('saveRefereeScore', { credential: c, score });
export const historyReferee = (c: Credential, teamId: string, roundId: string) => refereeCall<ScoreHistory[]>('readRefereeHistory', { ...c, teamId, roundId });
