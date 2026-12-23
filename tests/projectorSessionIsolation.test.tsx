// @vitest-environment happy-dom

import React, { act, useLayoutEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider, useParams } from 'react-router-dom';
import { expect, test, vi } from 'vitest';

import { subscribePublicLiveState, waitForMediaReads } from '../apps/web/src/features/live/liveRepository';
import type { PublicLiveState } from '../apps/web/src/features/live/types';
import { restartProjectorNetwork } from '../apps/web/src/services/firebase/firestore';
import { ProjectorPage } from '../apps/web/src/routes/projector/ProjectorPage';

vi.mock('../apps/web/src/features/live/liveRepository', () => ({ subscribePublicLiveState: vi.fn(), waitForMediaReads: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../apps/web/src/services/firebase/firestore', () => ({
  observeListenFailure: vi.fn(), restartProjectorNetwork: vi.fn().mockResolvedValue(undefined),
}));

const firstSession = 'synthetic-projector-a';
const secondSession = 'synthetic-projector-b';
const priorAnswer = 'Previously revealed synthetic answer';
const nextQuestion = 'Current synthetic question';

const firstState: PublicLiveState = {
  sessionId: firstSession, quizTitle: 'First synthetic quiz', status: 'active',
  slidePosition: 1, slideKind: 'question', title: 'First synthetic question',
  options: [], media: [], presentation: {}, presentationMode: 'recap', renderMode: 'recap',
  mediaCommand: 'idle', mediaPlaybackState: 'idle', mediaGeneration: 1, introGeneration: 0,
  answerRevealed: true, revealedAnswer: priorAnswer, revision: 12,
};
const secondState: PublicLiveState = {
  ...firstState, sessionId: secondSession, quizTitle: 'Second synthetic quiz', title: nextQuestion,
  presentationMode: 'slide', renderMode: 'question', answerRevealed: false, revealedAnswer: '', revision: 1,
};

test('switches projector sessions without committing the previous session content under the new route', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const unsubscribe = vi.fn();
  const listen = vi.mocked(subscribePublicLiveState).mockClear().mockReturnValue(unsubscribe);

  const secondRouteCommits: string[] = [];
  function ObserveRouteCommit() {
    const { sessionId } = useParams();
    const viewport = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
      if (sessionId === secondSession) secondRouteCommits.push(viewport.current?.textContent ?? '');
    }, [sessionId]);
    return <div ref={viewport}><ProjectorPage /></div>;
  }

  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const router = createMemoryRouter([{ path: '/projector/:sessionId', element: <ObserveRouteCommit /> }], {
    initialEntries: ['/projector/' + firstSession],
  });
  try {
    await act(async () => { root.render(<RouterProvider router={router} />); });
    const showFirst = listen.mock.calls[0]![1];
    act(() => showFirst(firstState));
    expect(host.textContent).toContain(priorAnswer);

    await act(async () => { await router.navigate('/projector/' + secondSession); });
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(listen.mock.calls[1]![0]).toBe(secondSession);
    expect(host.textContent).toContain('Načítám projektor');
    act(() => showFirst({ ...firstState, revision: 99 }));
    expect(host.textContent).toContain('Načítám projektor');
    expect(host.textContent).not.toContain(priorAnswer);

    act(() => listen.mock.calls[1]![1](secondState));
    expect(host.textContent).toContain(nextQuestion);
    expect(host.textContent).not.toContain(priorAnswer);
    expect(secondRouteCommits).toHaveLength(1);
    expect(secondRouteCommits[0]).not.toContain(priorAnswer);
  } finally {
    await act(async () => { root.unmount(); });
    router.dispose();
    host.remove();
  }
});

test.each([false, true])('a 2.8 s spike keeps the frame but a stalled renewal clears it (media read stalled: %s)', async stalled => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const listen = vi.mocked(subscribePublicLiveState).mockClear().mockReturnValue(vi.fn());
  const host = document.createElement('div');
  const root = createRoot(host);
  const router = createMemoryRouter([{ path: '/:sessionId', element: <ProjectorPage /> }], { initialEntries: ['/' + firstSession] });
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  try {
    await act(async () => { root.render(<RouterProvider router={router} />); });
    act(() => listen.mock.calls[0]![1](firstState));
    const frame = host.querySelector('.projector-viewport');
    expect(frame).not.toBeNull();
    for (let index = 0; index < 2; index++) {
      await advance(6_499);
      expect(listen).toHaveBeenCalledTimes(index + 1);
      await advance(1 + 2_800);
      expect(host.querySelector('.projector-viewport')).toBe(frame);
      act(() => listen.mock.calls[index + 1]![1](firstState));
    }
    act(() => listen.mock.calls[2]![1]({ ...firstState, revision: firstState.revision + 1 }));
    if (stalled) {
      vi.mocked(waitForMediaReads).mockReturnValueOnce(new Promise(() => {}));
      vi.mocked(restartProjectorNetwork).mockRejectedValueOnce(new Error('Network unavailable'));
    }
    await advance(9_499);
    expect(listen).toHaveBeenCalledTimes(stalled ? 3 : 4);
    const late = listen.mock.calls.at(-1)![1];
    expect(host.querySelector('.projector-viewport')).toBe(frame);
    expect(host.textContent).toContain(priorAnswer);
    await advance(1);
    act(() => late({ ...firstState, revision: 99 }));
    expect(host.textContent).toContain('Projektor není připojen');
    expect(host.textContent).not.toContain(priorAnswer);
    const silent = listen.mock.calls.at(-1)!;
    const attempts = listen.mock.calls.length;
    expect(attempts).toBe(stalled ? 3 : 5);
    await advance(9_499);
    expect(listen).toHaveBeenCalledTimes(attempts);
    await advance(1);
    expect(listen).toHaveBeenCalledTimes(attempts + 1);
    act(() => silent[1]({ ...firstState, revision: 99 }));
    expect(host.textContent).not.toContain(priorAnswer);
    act(() => listen.mock.calls.at(-1)![1]({ ...secondState, sessionId: firstSession, revision: 14 }));
    expect(host.textContent).toContain(nextQuestion);
    act(() => listen.mock.calls.at(-1)![2](Object.assign(new Error(), { code: 'permission-denied' })));
    act(() => listen.mock.calls.at(-1)![1]({ ...firstState, revision: 99 }));
    expect(host.textContent).not.toContain(priorAnswer);
    await advance(20_000);
    expect(listen).toHaveBeenCalledTimes(attempts + 1);
  } finally {
    await act(async () => { root.unmount(); });
    router.dispose();
    vi.useRealTimers();
  }
});
