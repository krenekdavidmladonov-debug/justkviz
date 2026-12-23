import { describe, expect, test } from 'vitest';
import { dashboardDrafts } from '../apps/web/src/features/dashboard/dashboardModel';
import { compactDashboardEvents } from '../apps/web/src/features/dashboard/compactDashboard';
import { eventCapacity } from '../apps/web/src/features/events/eventPresentation';
import { eventFormRecord } from './browser/events-form-ux.data';
import type { QuizSummary } from '../apps/web/src/features/quizzes/types';

const now = Date.parse('2026-10-16T12:00:00Z');
const event = (id: string, patch: Partial<ReturnType<typeof eventFormRecord>> = {}) => ({
  ...eventFormRecord(), id, startsAt: new Date('2026-10-17T18:00:00Z'), lifecycleStatus: 'ready' as const,
  registrationPublished: true, teamCapacity: 10, peopleCapacity: 40, ...patch,
});
describe('dashboard calendar and canonical counters', () => {
  test('keeps readiness independent of publication, omits trash and orders upcoming dates', () => {
    const result = compactDashboardEvents([event('later', { startsAt: new Date('2026-10-20T18:00:00Z') }), event('ready-hidden', { registrationPublished: false }),
      event('first'), event('trashed', { disposition: 'trash' }), event('deleting', { disposition: 'deleting' }),
      event('completed', { lifecycleStatus: 'completed' }), event('cancelled', { lifecycleStatus: 'cancelled' }),
      event('old', { startsAt: new Date('2026-10-15T18:00:00Z') }), event('live', { startsAt: new Date('2026-10-15T18:00:00Z'), lifecycleStatus: 'live' })], now);
    expect(result.map(item => item.id)).toEqual(['live', 'first', 'later']);
  });
  test('uses the accepted team counter independently of people when a team cancels', () => {
    const first = event('one', { acceptedTeams: 2, acceptedPeople: 9 });
    expect(eventCapacity(first)).toEqual({ freeTeams: 8, freePeople: 31 });
    expect(eventCapacity({ ...first, acceptedTeams: 1, acceptedPeople: 5 })).toEqual({ freeTeams: 9, freePeople: 35 });
  });
  test('offers only real drafts, sorted by their update timestamp, with a strict item limit', () => {
    const quiz = (id: string, days: number, status: QuizSummary['status'] = 'draft') => ({ id, title: id, status, updatedAt: new Date(now + days * 86400000) } as QuizSummary);
    const quizzes = [quiz('old', -5), quiz('ready', 1, 'ready'), quiz('new', 0), { ...quiz('trash', 2), disposition: 'trash' as const }];
    expect(dashboardDrafts(quizzes, 1).map(item => item.id)).toEqual(['new']);
    expect(dashboardDrafts(quizzes, 3).map(item => item.id)).toEqual(['new', 'old']);
    expect(quizzes[0]?.id).toBe('old');
  });
});
