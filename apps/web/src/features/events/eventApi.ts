import { pragueInstant } from '@filmovy-kviz/quiz-domain';
import { FunctionsError, httpsCallable } from 'firebase/functions';

import { getFirebaseServices } from '../../services/firebase/client';
import type { EventFormValues, EventMutationResponse } from './types';
import { eventFormPricing } from './eventPricing';

function eventPayload(values: EventFormValues, storedStart?: Date): Record<string, unknown> {
  const selectedInstant = pragueInstant(values.startsAt, values.utcOffset);
  const storedInstant = storedStart?.toISOString();
  // Compare UTC minutes so both occurrences of a repeated Prague hour remain selectable.
  const sameMinute = storedInstant?.slice(0, 16) === selectedInstant.slice(0, 16);
  return {
    title: values.title,
    pricing: eventFormPricing(values),
    description: values.description ?? '',
    startsAt: sameMinute ? storedInstant : selectedInstant,
    timeZone: 'Europe/Prague',
    venue: { name: values.venueName, publicLocation: values.publicLocation },
    teamCapacity: values.teamCapacity,
    peopleCapacity: values.peopleCapacity,
    teamSizeMin: values.teamSizeMin,
    teamSizeMax: values.teamSizeMax,
  };
}

async function invoke(name: string, data: Record<string, unknown>): Promise<EventMutationResponse> {
  return (await httpsCallable<Record<string, unknown>, EventMutationResponse>(
    getFirebaseServices().functions,
    name,
  )(data)).data;
}

export const createEvent = (values: EventFormValues, requestId?: string) => invoke('createEvent', {
  expectedRevision: 0,
  ...(requestId === undefined ? {} : { requestId }),
  event: eventPayload({ ...values, peopleCapacity: values.teamCapacity * Math.min(4, values.teamSizeMax) }),
});

export const updateEvent = (eventId: string, revision: number, values: EventFormValues, storedStart?: Date) => invoke('updateEvent', {
  eventId,
  expectedRevision: revision,
  event: eventPayload(values, storedStart),
});

export const cancelEvent = (eventId: string, revision: number) => invoke('cancelEvent', {
  eventId,
  expectedRevision: revision,
});

export const archiveEvent = (eventId: string, revision: number) => invoke('archiveEvent', {
  eventId,
  expectedRevision: revision,
});

export const lockEventQuiz = (
  eventId: string,
  eventRevision: number,
  quizId: string,
  quizRevision: number,
  acknowledgeWarnings: boolean,
  options?: { scoreAction?: 'preserve' | 'discard'; confirm?: string; closeUnplayedSession?: boolean },
) => invoke('lockEventQuiz', {
  eventId,
  expectedRevision: eventRevision,
  quizId,
  expectedQuizRevision: quizRevision,
  acknowledgeWarnings,
  ...options,
});

export function eventActionError(error: unknown): string {
  if (error instanceof FunctionsError) {
    if (error.code === 'functions/aborted') return 'Data se mezitím změnila. Načtěte stránku znovu.';
    if (error.code === 'functions/permission-denied') return 'K této změně nemáte oprávnění.';
    if (['functions/failed-precondition', 'functions/invalid-argument', 'functions/unauthenticated'].includes(error.code)) return error.message;
  }
  if (error instanceof Error && !('code' in error)) return error.message;
  return 'Akci se nepodařilo uložit. Zkuste to prosím znovu.';
}

export async function resetEventScores(eventId: string, expectedRevision: number, requestId: string, confirm: string) {
  return (await httpsCallable<Record<string, unknown>, { eventId: string; revision: number; deletedScoreCount: number; deletedHistoryCount: number; scoringEpoch: number }>(
    getFirebaseServices().functions, 'resetEventScores', { timeout: 130000 },
  )({ eventId, expectedRevision, requestId, confirm })).data;
}
