import type { RefereeEvent, RefereeRead } from './api';

// A retried write can confirm an earlier revision than the last poll.
export function mergeRefereeScores(previous: RefereeEvent, changes: RefereeEvent['scores']) {
  const scores = new Map<string, RefereeEvent['scores'][number]>();
  for (const score of [...previous.scores, ...changes]) {
    const key = JSON.stringify([score.teamId, score.roundId]);
    if ((scores.get(key)?.revision ?? -1) < score.revision) scores.set(key, score);
  }
  return { ...previous, scores: [...scores.values()] };
}

export function applyRefereeRead(previous: RefereeEvent | null, response: RefereeRead): RefereeEvent {
  if (response.sync !== 'delta' && response.sync !== 'unchanged') return response as RefereeEvent;
  if (!previous) throw new Error('Nejprve je potřeba načíst celý přehled bodování.');
  const { scores, cursor, sync, ...metadata } = response;
  void cursor; void sync;
  const view = scores.length ? mergeRefereeScores(previous, scores) : previous;
  return Object.entries(metadata).every(([key, value]) => view[key as keyof RefereeEvent] === value)
    ? view : { ...view, ...metadata };
}
