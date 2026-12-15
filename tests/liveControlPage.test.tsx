// @vitest-environment happy-dom

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('../apps/web/src/features/events/eventWarmup', () => ({ warmEventFunctionsOnce: vi.fn(async () => ({ ready: [], failed: [] })), warmSlideActionOnce: vi.fn(async () => undefined) }));
import { LiveControlPage } from '../apps/web/src/routes/admin/LiveControlPage';
import { subscribeLiveControl, subscribeLiveControlSlides } from '../apps/web/src/features/live/liveRepository';
import type { LiveControlSlide, LiveControlState } from '../apps/web/src/features/live/types';

const access = vi.hoisted(() => ({ manage: false, live: true }));
vi.mock('../apps/web/src/auth/AuthProvider', () => ({ useAuth: () => ({ can: (permission: string) => permission === 'event.live' ? access.live : permission === 'event.manage' && access.manage }) }));

const invoke = vi.hoisted(() => vi.fn<(name: string, payload: Record<string, unknown>) => Promise<{ data: { revision: number } }>>());
vi.mock('firebase/functions', () => ({ httpsCallable: (_functions: unknown, name: string) => (payload: Record<string, unknown>) => invoke(name, payload) }));
vi.mock('../apps/web/src/services/firebase/client', () => ({ getFirebaseServices: () => ({ functions: {} }) }));
vi.mock('../apps/web/src/features/events/localEventMediaApi', () => ({ localEventMediaAvailable: () => false }));
vi.mock('../apps/web/src/features/live/liveRepository', () => ({
  subscribeLiveControl: vi.fn(), subscribeLiveControlSlides: vi.fn(), subscribePublicLiveState: () => () => {},
}));

const slides: LiveControlSlide[] = ['question', 'question', 'end'].map((kind, index) => ({
  id: `slide-${index}`, position: index + 1, kind, isQuestion: kind === 'question',
  title: `Snímek ${index + 1}`, text: '', options: [], media: [], presentation: {},
}));
function session(sessionId: string): LiveControlState {
  return {
    sessionId, quizId: `quiz-${sessionId}`, quizTitle: `Kvíz ${sessionId}`, revision: 10,
    slideCount: slides.length, status: 'active', currentSlidePosition: 1, answerRevealed: false,
    presentationMode: 'slide', mediaCommand: 'idle', mediaPlaybackState: 'idle', mediaGeneration: 0, introGeneration: 0,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

let host: HTMLDivElement, root: Root;
const records = new Map<string, LiveControlState>();
const path = (id: string) => `/admin/live/${id}`;
const next = () => host.querySelector<HTMLButtonElement>('button[title^="Další"]')!;
const previous = () => host.querySelector<HTMLButtonElement>('button[title^="Předchozí"]')!;
async function mount() {
  const router = createMemoryRouter([{ path: '/admin/live/:sessionId', element: <LiveControlPage /> }], { initialEntries: [path('A')] });
  await act(async () => root.render(<RouterProvider router={router} />));
  return router;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('BroadcastChannel', undefined);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  access.manage = false;
  access.live = true;
  records.set('A', session('A'));
  records.set('B', { ...session('B'), revision: 11 });
  vi.mocked(subscribeLiveControl).mockImplementation((id, value) => { value(records.get(id) ?? null); return () => {}; });
  vi.mocked(subscribeLiveControlSlides).mockImplementation((_id, value) => { value(slides); return () => {}; });
  invoke.mockReset().mockResolvedValue({ data: { revision: 12 } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

test('a late finale hide cannot dispatch the follow-up Previous after switching sessions', async () => {
  records.set('A', { ...session('A'), eventId: 'event-A', snapshotId: 'snapshot-A', currentSlidePosition: 3,
    finalReveal: { versionId: 'a'.repeat(64), visible: true, mode: 'table', rank: null, revealedCount: 1, totalGroups: 1, page: 0, pageCount: 1 },
  });
  const hide = deferred<{ data: { revision: number } }>();
  invoke.mockReturnValueOnce(hide.promise);
  const router = await mount();
  await act(async () => previous().click());
  expect(invoke).toHaveBeenCalledExactlyOnceWith('controlFinalReveal', expect.objectContaining({ action: 'hide', sessionId: 'A', expectedRevision: 10 }));

  await act(async () => { await router.navigate(path('B')); });
  expect(host.querySelector('h1')?.textContent).toBe('Kvíz B');
  await act(async () => hide.resolve({ data: { revision: 11 } }));
  expect(invoke).toHaveBeenCalledTimes(1);
});

test('an unresolved write in A neither blocks B nor clears its busy controls on settlement', async () => {
  const a = deferred<{ data: { revision: number } }>();
  const b = deferred<{ data: { revision: number } }>();
  invoke.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
  const router = await mount();
  await act(async () => next().click());
  expect(invoke).toHaveBeenCalledExactlyOnceWith('goToSlide', { sessionId: 'A', expectedRevision: 10, direction: 1 });

  await act(async () => { await router.navigate(path('B')); });
  expect(next().disabled).toBe(false);
  await act(async () => next().click());
  expect(invoke).toHaveBeenLastCalledWith('goToSlide', { sessionId: 'B', expectedRevision: 11, direction: 1 });
  expect(next().disabled).toBe(true);
  await act(async () => a.resolve({ data: { revision: 11 } }));
  expect(next().disabled).toBe(true);
  await act(async () => b.resolve({ data: { revision: 12 } }));
  expect(next().disabled).toBe(false);
});

test('a late finale preview cannot start the old finale or unlock the new preview', async () => {
  for (const id of ['A', 'B']) {
    records.set(id, { ...records.get(id)!, eventId: `event-${id}`, snapshotId: `snapshot-${id}`, currentSlidePosition: 2 });
  }
  type PreviewReply = { data: { revision: number; complete: boolean; sessionRevision: number } };
  const a = deferred<PreviewReply>();
  const b = deferred<PreviewReply>();
  invoke.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
  const router = await mount();
  await act(async () => next().click());
  await act(async () => { await router.navigate(path('B')); });
  await act(async () => next().click());
  expect(invoke.mock.calls).toEqual([
    ['previewFinalResults', { sessionId: 'A', eventId: 'event-A' }],
    ['previewFinalResults', { sessionId: 'B', eventId: 'event-B' }],
  ]);
  await act(async () => a.resolve({ data: { revision: 10, complete: true, sessionRevision: 10 } }));
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(next().disabled).toBe(true);
  await act(async () => b.resolve({ data: { revision: 11, complete: true, sessionRevision: 11 } }));
  expect(invoke).toHaveBeenLastCalledWith('controlFinalReveal', expect.objectContaining({ action: 'start', sessionId: 'B', expectedRevision: 11 }));
});

test('one click and one shortcut before React rerenders only dispatch one Next', async () => {
  await mount();
  await act(async () => {
    next().click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
  });
  expect(invoke).toHaveBeenCalledExactlyOnceWith('goToSlide', { sessionId: 'A', expectedRevision: 10, direction: 1 });
});

test('a standard moderator ends a bound quiz without completing its event', async () => {
  records.set('A', { ...session('A'), eventId: 'event-A', snapshotId: 'snapshot-A' });
  await mount();
  const end = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Ukončit kvíz')!;
  await act(async () => end.click());
  expect(invoke).toHaveBeenCalledExactlyOnceWith('endLiveSession', { sessionId: 'A', expectedRevision: 10 });
  expect(host.textContent).toContain('Akci dokončí správce');
  expect(host.textContent).not.toContain('Dokončit akci a ukončit kvíz');
});

test('ending a standalone rehearsal keeps the existing presentation-only request', async () => {
  await mount();
  const end = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Ukončit kvíz')!;
  await act(async () => end.click());
  expect(invoke).toHaveBeenCalledExactlyOnceWith('endLiveSession', { sessionId: 'A', expectedRevision: 10 });
});

test('event managers explicitly choose event completion separately from ending the quiz', async () => {
  access.manage = true;
  records.set('A', { ...session('A'), eventId: 'event-A', snapshotId: 'snapshot-A' });
  await mount();
  const complete = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Dokončit akci a ukončit kvíz')!;
  expect(host.textContent).not.toContain('Akci dokončí správce');
  await act(async () => complete.click());
  expect(invoke).toHaveBeenCalledExactlyOnceWith('endLiveSession', { sessionId: 'A', expectedRevision: 10, completeEvent: true });
});

test('event managers can still end only the quiz', async () => {
  access.manage = true;
  records.set('A', { ...session('A'), eventId: 'event-A', snapshotId: 'snapshot-A' });
  await mount();
  const end = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === 'Ukončit kvíz')!;
  await act(async () => end.click());
  expect(invoke).toHaveBeenCalledExactlyOnceWith('endLiveSession', { sessionId: 'A', expectedRevision: 10 });
});

test('snapshot changes hide private answers until the new scope is confirmed and ignore old slide callbacks', async () => {
  records.set('A', { ...session('A'), snapshotId: 'snapshot-old' });
  const reads: { snapshotId?: string; receive: (value: readonly LiveControlSlide[]) => void; fail: (error: Error) => void }[] = [];
  vi.mocked(subscribeLiveControlSlides).mockImplementation((_quiz, receive, fail, snapshotId) => {
    reads.push({ snapshotId, receive, fail });
    return () => {};
  });
  let updateSession!: (value: LiveControlState) => void;
  vi.mocked(subscribeLiveControl).mockImplementation((_id, receive) => { updateSession = receive; receive(records.get('A')!); return () => {}; });
  await mount();
  await act(async () => reads[0]!.receive(slides.map(slide => ({ ...slide, correctAnswer: 'OLD-PRIVATE-ANSWER' }))));
  expect(host.textContent).toContain('OLD-PRIVATE-ANSWER');
  await act(async () => updateSession({ ...records.get('A')!, snapshotId: 'snapshot-new', revision: 11 }));
  expect(host.textContent).not.toContain('OLD-PRIVATE-ANSWER');
  expect(host.textContent).toContain('Načítám obsah kvízu');
  expect(host.textContent).toContain('Ukončit kvíz');
  expect(next()).toBeNull();
  expect(host.querySelector('.live-control')).toBeNull();
  await act(async () => reads[0]!.receive(slides.map(slide => ({ ...slide, correctAnswer: 'LATE-PRIVATE-ANSWER' }))));
  expect(host.textContent).not.toContain('LATE-PRIVATE-ANSWER');
  await act(async () => reads[1]!.receive(slides.map(slide => ({ ...slide, correctAnswer: 'NEW-PRIVATE-ANSWER' }))));
  expect(host.textContent).toContain('NEW-PRIVATE-ANSWER');
  expect(reads.map(read => read.snapshotId)).toEqual(['snapshot-old', 'snapshot-new']);
  expect(vi.mocked(subscribeLiveControlSlides).mock.calls.at(-1)?.[4]).toBe('A');
});

test('a confirmed ended session remains identifiable when its old snapshot is unavailable', async () => {
  records.set('A', { ...session('A'), status: 'ended', eventId: 'event-A', snapshotId: 'old' });
  vi.mocked(subscribeLiveControlSlides).mockImplementation((_id, _value, fail) => {
    fail(new Error('Old snapshot unavailable')); return () => {};
  });
  await mount();
  expect(host.textContent).toContain('Kvíz byl ukončen');
  expect(host.querySelector('a[href="/admin/events/event-A"]')).not.toBeNull();
  expect(host.querySelector('.live-control')).toBeNull();
  expect(invoke).not.toHaveBeenCalled();
});

test('can stop an active projection after losing private slides without restoring their controls', async () => {
  records.set('A', { ...session('A'), eventId: 'event-A', snapshotId: 'snapshot-A' });
  let fail!: (error: Error) => void;
  vi.mocked(subscribeLiveControlSlides).mockImplementation((_id, receive, error) => {
    fail = error; receive(slides); return () => {};
  });
  await mount();
  await act(async () => fail(new Error('Read failed')));
  const end = () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Ukončit kvíz');
  expect(next()).toBeNull();
  expect(end()).toBeDefined();
  const pending = deferred<void>();
  invoke.mockImplementationOnce(async () => { await pending.promise; throw new Error('offline'); });
  await act(async () => end()!.click());
  expect(end()!.disabled).toBe(true);
  const retry = [...host.querySelectorAll('button')].find(button => button.textContent === 'Načíst obsah znovu')!;
  expect(retry.disabled).toBe(true);
  await act(async () => { end()!.click(); retry.click(); });
  await act(async () => pending.resolve());
  expect(invoke).toHaveBeenCalledExactlyOnceWith('endLiveSession', { sessionId: 'A', expectedRevision: 10 });
  expect(end()!.disabled).toBe(false);
  expect(retry.disabled).toBe(false);
  expect(host.textContent).toContain('Načíst obsah znovu');
  expect(next()).toBeNull();
});

test('a failed private slide read removes the private view and blocks late delivery until an explicit retry', async () => {
  access.live = false;
  let receive!: (value: readonly LiveControlSlide[]) => void, fail!: (error: Error) => void;
  vi.mocked(subscribeLiveControlSlides).mockImplementation((_quiz, value, error) => {
    receive = value; fail = error; value(slides.map(slide => ({ ...slide, correctAnswer: 'PRIVATE-ANSWER' })));
    return () => {};
  });
  await mount();
  expect(host.textContent).toContain('PRIVATE-ANSWER');
  await act(async () => fail(new Error('Permission revoked')));
  expect(host.textContent).not.toContain('Ukončit kvíz');
  expect(host.textContent).not.toContain('PRIVATE-ANSWER');
  expect(host.querySelector('.live-control')).toBeNull();
  await act(async () => receive(slides.map(slide => ({ ...slide, correctAnswer: 'LATE-PRIVATE-ANSWER' }))));
  expect(host.textContent).not.toContain('LATE-PRIVATE-ANSWER');
});
