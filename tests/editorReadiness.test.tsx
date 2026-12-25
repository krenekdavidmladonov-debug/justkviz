// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, Link, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QuizEditorPage } from '../apps/web/src/routes/admin/QuizEditorPage';
import { getEditorQuiz } from '../apps/web/src/features/editor/editorRepository';
import { createQuizRound, createQuizSlide, deleteQuizSlide, removeQuizRound, updateQuizMetadata, updateQuizSlide } from '../apps/web/src/features/editor/editorApi';
import { runQuizPreflight } from '../apps/web/src/features/preflight/validation';
import { QuizPractice } from '../apps/web/src/features/editor/QuizPractice';
import { SlideRenderer } from '../apps/web/src/features/presentation/SlideRenderer';
import type { EditorQuiz, EditorSlide } from '../apps/web/src/features/editor/types';

const access = vi.hoisted(() => ({ denied: [] as string[] }));
vi.mock('../apps/web/src/auth/AuthProvider', () => ({ useAuth: () => ({ can: (permission: string) => !access.denied.includes(permission) }) }));
vi.mock('../apps/web/src/features/editor/editorRepository', () => ({ getEditorQuiz: vi.fn() }));
vi.mock('../apps/web/src/features/editor/editorApi', () => ({
  staleEditorMessage: 'stale',
  ...Object.fromEntries(['createQuizSlide', 'createQuizRound', 'deleteQuizSlide', 'duplicateQuizRound', 'duplicateQuizSlide',
    'moveQuizQuestionToRound', 'moveQuizRound', 'moveQuizSlide', 'removeQuizRound', 'reorderQuizQuestion',
    'updateQuizMetadata', 'updateQuizRound', 'updateQuizSlide'].map(name => [name, vi.fn()])),
}));
vi.mock('../apps/web/src/features/presentation/SlidePreview', () => ({ SlidePreview: () => <div className="slide-renderer" /> }));
vi.mock('../apps/web/src/features/presentation/SlideRenderer', async importOriginal => {
  const actual = await importOriginal<typeof import('../apps/web/src/features/presentation/SlideRenderer')>();
  return { ...actual, SlideRenderer: vi.fn((props: React.ComponentProps<typeof actual.SlideRenderer>) =>
    <div className={props.liveEventsEnabled === false ? 'measurement-renderer' : 'practice-renderer'} />) };
});
const lastPracticeRender = () => vi.mocked(SlideRenderer).mock.calls.filter(([props]) => props.liveEventsEnabled !== false).at(-1)!;
vi.mock('../apps/web/src/features/preflight/AnswerLengthMeasurement', async importOriginal => {
  const actual = await importOriginal<typeof import('../apps/web/src/features/preflight/AnswerLengthMeasurement')>();
  // This suite measures editor focus/navigation frames. Geometry and warnings have their own renderer tests.
  return { ...actual, AnswerLengthMeasurement: () => null, AnswerLengthWarning: () => null };
});
vi.mock('../apps/web/src/features/preflight/validation', async importOriginal => {
  const actual = await importOriginal<typeof import('../apps/web/src/features/preflight/validation')>();
  return { ...actual, runQuizPreflight: vi.fn(actual.runQuizPreflight) };
});

const question = (id: string, position: number): EditorSlide => ({
  id, position, kind: 'free', storedKind: 'free', isQuestion: true, roundId: 'r1', roundTitle: 'Filmy',
  title: '', text: `Zadání ${id}`, correctAnswer: 'Odpověď', options: [], moderatorNote: '', media: [], hasLegacyData: false,
  backgroundImage: '', questionImage: '', answerImage: '', mediaSource: '', backgroundOverlay: null, clipStartSeconds: null, clipEndSeconds: null,
  presentation: { videoStart: null, videoEnd: null, audioTrigger: null, backgroundOverlay: null, answerOverlay: null, sourceQuestionNumber: null },
});
const quiz: EditorQuiz = { id: 'quiz', title: 'Filmový večer', description: '', revision: 1, slideCount: 2, questionCount: 2, roundCount: 1, slides: [question('q1', 1), question('q2', 2)] };
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.mocked(getEditorQuiz).mockReset().mockResolvedValue(quiz); vi.mocked(runQuizPreflight).mockClear();
  vi.mocked(createQuizRound).mockReset(); vi.mocked(createQuizSlide).mockReset(); vi.mocked(updateQuizSlide).mockReset();
  vi.mocked(updateQuizMetadata).mockReset();
  vi.mocked(deleteQuizSlide).mockReset(); vi.mocked(removeQuizRound).mockReset(); access.denied = [];
  vi.mocked(SlideRenderer).mockClear();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
async function render(query = '?questionId=q1') {
  const router = createMemoryRouter([{ path: '/admin/quizzes/:quizId/edit', element: <QuizEditorPage /> }], { initialEntries: ['/admin/quizzes/quiz/edit' + query] });
  await act(async () => root.render(<RouterProvider router={router} />));
  await advance(220);
  return router;
}
async function advance(ms: number) { await act(async () => vi.advanceTimersByTimeAsync(ms)); }
async function setText(field: string, value: string) {
  const input = host.querySelector<HTMLTextAreaElement>(`[data-preflight-field="${field}"] textarea`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('does not send remaining drafts after the editor closes during a save', async () => {
  let finish!: (value: Awaited<ReturnType<typeof updateQuizSlide>>) => void;
  vi.mocked(updateQuizSlide).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await render();
  await setText('prompt', 'First change');
  await act(async () => host.querySelectorAll<HTMLButtonElement>('.outline-question')[1]!.click());
  await setText('prompt', 'Remaining change');
  await act(async () => host.querySelector<HTMLButtonElement>('.round-editor-save .primary-button')!.click());
  expect(updateQuizSlide).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  await act(async () => finish({ quizId: quiz.id, revision: 2, slideCount: 2, questionCount: 2, roundCount: 1 }));
  expect(updateQuizSlide).toHaveBeenCalledTimes(1);
});

it('isolates the editor during a failed quiz switch and writes only to the retried quiz', async () => {
  const otherQuiz: EditorQuiz = { ...quiz, id: 'other', title: 'Druhý filmový večer', revision: 8 };
  let rejectOther!: (reason: Error) => void;
  vi.mocked(getEditorQuiz).mockResolvedValueOnce(quiz)
    .mockImplementationOnce(() => new Promise((_, reject) => { rejectOther = reject; }))
    .mockResolvedValue(otherQuiz);
  vi.mocked(createQuizRound).mockRejectedValue(new Error('Synthetic write stopped'));
  const router = await render('');
  expect(host.querySelector('.round-editor-title strong')?.textContent).toBe(quiz.title);
  expect(host.querySelector('.add-round-button')).not.toBeNull();

  await act(async () => router.navigate('/admin/quizzes/other/edit'));
  expect(router.state.location.pathname).toBe('/admin/quizzes/other/edit');
  expect(getEditorQuiz).toHaveBeenLastCalledWith('other');
  expect(host.textContent).toContain('Načítám editor kvízu');
  expect(host.textContent).not.toContain(quiz.title);
  expect(host.querySelector('.add-round-button')).toBeNull();

  await act(async () => rejectOther(Object.assign(new Error('Synthetic quiz denied'), { code: 'functions/permission-denied' })));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('nemáte oprávnění');
  expect(host.textContent).not.toContain(quiz.title);
  expect(host.querySelector('.add-round-button')).toBeNull();
  expect(createQuizRound).not.toHaveBeenCalled();

  await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  expect(host.querySelector('.round-editor-title strong')?.textContent).toBe(otherQuiz.title);
  expect(getEditorQuiz).toHaveBeenLastCalledWith('other');
  await act(async () => host.querySelector<HTMLButtonElement>('.add-round-button')!.click());
  expect(createQuizRound).toHaveBeenCalledExactlyOnceWith('other', 8, '2. kolo');
});

it('does not start a quiz save after clicking the library link during a slow route change', async () => {
  const otherQuiz = { ...quiz, id: 'other', title: 'Druhý filmový večer', revision: 8 };
  vi.mocked(getEditorQuiz).mockImplementation(async id => id === otherQuiz.id ? otherQuiz : quiz);
  vi.mocked(updateQuizSlide).mockRejectedValue(new Error('Synthetic save during navigation'));
  let finishLibrary!: () => void;
  const router = createMemoryRouter([
    { path: '/admin/quizzes/:quizId/edit', element: <QuizEditorPage /> },
    { path: '/admin/quizzes', loader: () => new Promise<null>(resolve => { finishLibrary = () => resolve(null); }),
      element: <Link to="/admin/quizzes/other/edit?questionId=q1">Otevřít druhý kvíz</Link> },
  ], { initialEntries: ['/admin/quizzes/quiz/edit?questionId=q1'] });
  await act(async () => root.render(<RouterProvider router={router} />));
  await advance(220);

  await act(async () => host.querySelector<HTMLAnchorElement>('.back-link')!.click());
  expect(router.state.location.pathname).toBe('/admin/quizzes/quiz/edit');
  expect(router.state.navigation.location?.pathname).toBe('/admin/quizzes');
  const prompt = questionField('prompt');
  if (prompt && !prompt.disabled) {
    await setText('prompt', 'Novější text při odchodu');
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true })));
  }

  await act(async () => finishLibrary());
  await act(async () => host.querySelector<HTMLAnchorElement>('a')!.click());
  expect(router.state.location.pathname).toBe('/admin/quizzes/other/edit');
  expect(host.textContent).toContain(otherQuiz.title);
  expect(updateQuizSlide).not.toHaveBeenCalled();

  vi.mocked(updateQuizSlide).mockResolvedValueOnce({ quizId: otherQuiz.id, revision: 9, slideCount: 2, questionCount: 2, roundCount: 1 });
  await setText('prompt', 'Zadání pouze pro druhý kvíz');
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true })));
  expect(updateQuizSlide).toHaveBeenCalledExactlyOnceWith(otherQuiz.id, 8, expect.objectContaining({ id: 'q1', text: 'Zadání pouze pro druhý kvíz' }));
});

it('continues to the latest blocked quiz after another Back during save and continue', async () => {
  const otherQuiz = { ...quiz, id: 'other', title: 'Druhý filmový večer', revision: 8 };
  let finishSave!: (value: Awaited<ReturnType<typeof updateQuizSlide>>) => void;
  vi.mocked(updateQuizSlide).mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve; }));
  vi.mocked(getEditorQuiz).mockImplementation(async id => id === otherQuiz.id ? otherQuiz : quiz);
  const router = createMemoryRouter([
    { path: '/admin/quizzes/:quizId/edit', element: <QuizEditorPage /> },
    { path: '/admin/quizzes', element: <p>Knihovna testu</p> },
  ], { initialEntries: ['/admin/quizzes/other/edit', '/admin/quizzes/quiz/edit?questionId=q1'] });
  await act(async () => root.render(<RouterProvider router={router} />));
  await advance(220);
  await setText('prompt', 'Text při odchodu do jiného kvízu');
  await act(async () => host.querySelector<HTMLAnchorElement>('.back-link')!.click());
  const save = [...host.querySelectorAll<HTMLButtonElement>('dialog button')].find(button => button.textContent === 'Uložit a pokračovat')!;
  await act(async () => save.click());
  expect(updateQuizSlide).toHaveBeenCalledExactlyOnceWith(quiz.id, 1, expect.objectContaining({ text: 'Text při odchodu do jiného kvízu' }));
  expect(getEditorQuiz).not.toHaveBeenCalledWith(otherQuiz.id);

  await act(async () => {
    await router.navigate(-1);
    expect([...router.state.blockers.values()][0]?.location?.pathname).toBe('/admin/quizzes/other/edit');
    finishSave({ quizId: quiz.id, revision: 2, slideCount: 2, questionCount: 2, roundCount: 1 });
  });
  expect(router.state.location.pathname).toBe('/admin/quizzes/other/edit');
  expect(host.textContent).toContain(otherQuiz.title);
  expect(updateQuizSlide).toHaveBeenCalledOnce();
});

it('keeps a dirty question and its blocker when a same-quiz deep link is cancelled', async () => {
  const router = await render();
  await setText('prompt', 'Rozepsané zadání otázky 1');
  await act(async () => router.navigate('/admin/quizzes/quiz/edit?questionId=q2'));
  expect(router.state.location.search).toBe('?questionId=q1');
  expect(host.querySelector('dialog')).not.toBeNull();
  await act(async () => host.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })));
  expect(host.querySelector('dialog')).toBeNull();
  expect(questionField('prompt').value).toBe('Rozepsané zadání otázky 1');
  expect(getEditorQuiz).toHaveBeenCalledTimes(1);
  expect(updateQuizSlide).not.toHaveBeenCalled();
});

it('visiting a missing system screen does not add its pristine local draft to readiness', async () => {
  await render('?section=agenda');
  expect(host.textContent).toContain('Harmonogram');
  expect(host.querySelector('.readiness-chip')?.textContent).toBe('Zkontrolovat kvíz');
  expect(runQuizPreflight).not.toHaveBeenCalled();
  await act(async () => host.querySelector<HTMLButtonElement>('.readiness-chip')!.click());
  expect(vi.mocked(runQuizPreflight).mock.lastCall?.[0].slides.map(slide => slide.id)).toEqual(['q1', 'q2']);
  expect(vi.mocked(runQuizPreflight).mock.lastCall?.[1]).toEqual({ source: 'SAVED_QUIZ', hasUnsavedChanges: false });
});

async function openActions(selector: string) {
  const menu = host.querySelector<HTMLDetailsElement>(selector + ' .outline-item-actions')!;
  if (!menu.open) await act(async () => menu.querySelector('summary')!.click());
  expect(menu.open).toBe(true);
  return menu.querySelector<HTMLButtonElement>('.editor-delete-button')!;
}

it('mounts actions only on demand and confirms the actual question', async () => {
  await render();
  expect(host.querySelector('.outline-action-panel')).toBeNull();
  const round = await openActions('.outline-round-header');
  expect(round.getAttribute('aria-label')).toBe('Smazat kolo Filmy');
  const remove = await openActions('[data-question-id="q1"]');
  expect(remove.getAttribute('aria-label')).toContain('Zadání q1');
  expect(host.querySelector('.editor-selection-actions button')?.textContent).toBe('Smazat otázku…');
  remove.focus(); await act(async () => remove.click());
  expect(host.querySelector('dialog')?.textContent).toContain('Zadání q1'); expect(host.querySelector('dialog')?.textContent).toContain('Kolo: Filmy');
  expect(document.activeElement?.textContent).toBe('Zrušit');
  await act(async () => host.querySelector<HTMLButtonElement>('dialog .secondary-button')!.click());
  expect(host.querySelector('dialog')).toBeNull(); expect(document.activeElement).toBe(remove);
  expect(deleteQuizSlide).not.toHaveBeenCalled(); expect(removeQuizRound).not.toHaveBeenCalled();
});

it('deletes once with the rendered revision, blocks cancellation while pending, and refreshes the acknowledged outline', async () => {
  let resolve!: (response: { quizId: string; revision: number; slideCount: number; questionCount: number; roundCount: number }) => void;
  vi.mocked(deleteQuizSlide).mockImplementation(() => new Promise(done => { resolve = done; }));
  vi.mocked(getEditorQuiz).mockResolvedValueOnce(quiz).mockResolvedValue({ ...quiz, revision: 2, slideCount: 1, questionCount: 1, slides: [{ ...question('q2', 1) }] });
  await render(); const remove = await openActions('[data-question-id="q1"]'); await act(async () => remove.click());
  const confirm = host.querySelector<HTMLButtonElement>('dialog .danger-button')!;
  await act(async () => { confirm.click(); confirm.click(); });
  expect(deleteQuizSlide).toHaveBeenCalledExactlyOnceWith('quiz', 1, 'q1'); expect(confirm.disabled).toBe(true);
  expect(host.querySelector('dialog')?.textContent).toContain('Mažu otázku');
  await act(async () => host.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true })));
  expect(host.querySelector('dialog')).not.toBeNull();
  await act(async () => resolve({ quizId: 'quiz', revision: 2, slideCount: 1, questionCount: 1, roundCount: 1 }));
  expect(host.querySelector('dialog')).toBeNull(); expect(host.querySelector('[data-question-id="q1"]')).toBeNull();
  expect(getEditorQuiz).toHaveBeenCalledTimes(2);
});

it('keeps the question confirmation open with a readable error after a failed delete', async () => {
  vi.mocked(deleteQuizSlide).mockRejectedValue(new Error('stale'));
  await render(); await act(async () => host.querySelector<HTMLButtonElement>('.editor-selection-actions button')!.click());
  await act(async () => host.querySelector<HTMLButtonElement>('dialog .danger-button')!.click());
  expect(host.querySelector('dialog [role="alert"]')?.textContent).toContain('mezitím upravil');
  expect(host.querySelector<HTMLButtonElement>('dialog .danger-button')?.disabled).toBe(false);
  expect(host.querySelector('[data-question-id="q1"]')).not.toBeNull(); expect(getEditorQuiz).toHaveBeenCalledTimes(1);
});

it('names the round before deletion and preserves the existing move-questions option', async () => {
  const q3 = { ...question('q3', 3), roundId: 'r2', roundTitle: 'Seriály' };
  vi.mocked(getEditorQuiz).mockResolvedValue({ ...quiz, slideCount: 3, questionCount: 3, roundCount: 2, slides: [...quiz.slides, q3] });
  vi.mocked(removeQuizRound).mockRejectedValue(new Error('stale'));
  await render(); const remove = await openActions('[data-round-id="r1"] .outline-round-header'); await act(async () => remove.click());
  expect(host.querySelector('dialog h2')?.textContent).toBe('Smazat kolo „Filmy“?');
  expect(host.querySelector('dialog')?.textContent).toContain('Smazat kolo včetně 2 otázek');
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('dialog button')].find(button => button.textContent === 'Přesunout otázky a smazat kolo')!.click());
  expect(removeQuizRound).toHaveBeenCalledExactlyOnceWith('quiz', 1, 'r1', 'move', 'r2');
  expect(host.querySelector('dialog [role="alert"]')?.textContent).toContain('mezitím upravil');
});

it('uses the existing round deletion operation and retains the modal after failure', async () => {
  vi.mocked(removeQuizRound).mockRejectedValue(new Error('offline'));
  await render(); const remove = await openActions('.outline-round-header'); await act(async () => remove.click());
  await act(async () => host.querySelector<HTMLButtonElement>('dialog .danger-button')!.click());
  expect(removeQuizRound).toHaveBeenCalledExactlyOnceWith('quiz', 1, 'r1', 'delete');
  expect(host.querySelector('dialog [role="alert"]')?.textContent).toContain('nepodařilo uložit');
});

it('disables deletion without permission and while edits remain unsaved', async () => {
  access.denied = ['quiz.delete']; await render();
  expect((await openActions('.outline-question-row')).disabled).toBe(true);
  expect((await openActions('.outline-round-header')).disabled).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('.editor-selection-actions button')?.disabled).toBe(true);
  access.denied = []; await render(); await setText('prompt', 'Rozepsané zadání');
  expect((await openActions('.outline-question-row')).disabled).toBe(true);
  expect((await openActions('.outline-round-header')).disabled).toBe(true);
  expect(host.querySelector<HTMLButtonElement>('.editor-selection-actions button')?.disabled).toBe(true);
  expect(deleteQuizSlide).not.toHaveBeenCalled(); expect(removeQuizRound).not.toHaveBeenCalled();
});

it('clean question navigation keeps checked readiness and performs no new reads or full-quiz checks', async () => {
  const slides = Array.from({ length: 180 }, (_, index) => question(`q${index + 1}`, index + 1));
  vi.mocked(getEditorQuiz).mockResolvedValue({ ...quiz, slides, slideCount: 180, questionCount: 180 });
  await render();
  await act(async () => host.querySelector<HTMLButtonElement>('.readiness-chip')!.click());
  const calls = vi.mocked(runQuizPreflight).mock.calls.length;
  const selections = [17, 65, 129, 179, 0];
  for (const index of selections) {
    await act(async () => host.querySelectorAll<HTMLButtonElement>('.outline-question')[index]!.click());
    expect(host.querySelector<HTMLTextAreaElement>('[data-preflight-field="prompt"] textarea')?.value).toBe(`Zadání q${index + 1}`);
    expect(host.querySelector('.readiness-chip')?.textContent).toBe('Zkontrolovat kvíz');
    expect(host.querySelector<HTMLButtonElement>('.practice-button')?.disabled).toBe(false);
    await advance(220);
  }
  expect(runQuizPreflight).toHaveBeenCalledTimes(calls);
  expect(getEditorQuiz).toHaveBeenCalledTimes(1);
}, 20_000);

it('keeps the saved library status distinct from editorial findings and allows private practice', async () => {
  vi.mocked(getEditorQuiz).mockResolvedValue({ ...quiz, status: 'ready', slides: [{ ...question('q1', 1), correctAnswer: '' }] });
  await render();
  expect(host.querySelector('.quiz-status')?.textContent).toBe('Připravený');
  await act(async () => host.querySelector<HTMLButtonElement>('.readiness-chip')!.click());
  const checked = vi.mocked(runQuizPreflight).mock.results.at(-1)?.value as ReturnType<typeof runQuizPreflight> | undefined;
  expect(checked?.blockerCount).toBeGreaterThan(0);
  expect(host.querySelector<HTMLButtonElement>('.practice-button')?.disabled).toBe(false);
  await act(async () => host.querySelector<HTMLButtonElement>('.practice-button')!.click());
  expect(host.querySelector('dialog[aria-label="Soukromá zkouška kvízu"]')).not.toBeNull();
});

function deferQuizStatusChange() {
  let resolve!: (value: Awaited<ReturnType<typeof updateQuizMetadata>>) => void;
  let reject!: (error: Error) => void;
  vi.mocked(updateQuizMetadata).mockImplementationOnce(() => new Promise((accept, decline) => {
    resolve = accept;
    reject = decline;
  }));
  return {
    succeed: () => resolve({ quizId: quiz.id, revision: 2, slideCount: 2, questionCount: 2, roundCount: 1 }),
    fail: () => reject(new Error('Synthetic status update failed')),
  };
}

const quizStatusButton = () => host.querySelector<HTMLButtonElement>('.quiz-status-control button')!;

it('blocks editing and saving a newer draft while a library status change reloads the quiz', async () => {
  const change = deferQuizStatusChange();
  await render();
  expect(quizStatusButton().textContent).toBe('Označit jako připravený');
  await act(async () => quizStatusButton().click());
  expect(updateQuizMetadata).toHaveBeenCalledExactlyOnceWith(quiz.id, 1, quiz.title, quiz.description, undefined, undefined, undefined, undefined, 'ready');

  const fieldWasDisabled = questionField('prompt').disabled;
  if (!fieldWasDisabled) await setText('prompt', 'Novější rozepsané zadání');
  const save = [...host.querySelectorAll('button')].find(button => button.textContent === 'Uložit vše')!;
  if (!save.disabled) {
    vi.mocked(updateQuizSlide).mockRejectedValueOnce(new Error('Concurrent revision'));
    await act(async () => save.click());
  }

  const draftDuringStatus = questionField('prompt').value;
  let finishReload!: (value: EditorQuiz) => void;
  vi.mocked(getEditorQuiz).mockImplementationOnce(() => new Promise(resolve => { finishReload = resolve; }));
  await act(async () => change.succeed());
  const fieldWasDisabledDuringReload = questionField('prompt').disabled;
  const readyQuiz: EditorQuiz = { ...quiz, status: 'ready', revision: 2 };
  await act(async () => finishReload(readyQuiz));
  expect(host.querySelector('.quiz-status')?.textContent).toBe('Připravený');
  await act(async () => host.querySelector<HTMLButtonElement>('.outline-question')!.click());
  expect({
    draftDuringStatus,
    draftAfterReload: questionField('prompt').value,
    fieldWasDisabled,
    fieldWasDisabledDuringReload,
    concurrentWriteRevisions: vi.mocked(updateQuizSlide).mock.calls.map(([, revision]) => revision),
  }).toEqual({
    draftDuringStatus: 'Zadání q1',
    draftAfterReload: 'Zadání q1',
    fieldWasDisabled: true,
    fieldWasDisabledDuringReload: true,
    concurrentWriteRevisions: [],
  });
  expect(questionField('prompt').disabled).toBe(false);
  await setText('prompt', 'Zadání po uložení stavu');
  expect(questionField('prompt').value).toBe('Zadání po uložení stavu');
  vi.mocked(updateQuizSlide).mockResolvedValue({ quizId: quiz.id, revision: 3, slideCount: 2, questionCount: 2, roundCount: 1 });
  vi.mocked(getEditorQuiz).mockResolvedValue({ ...readyQuiz, revision: 3, slides: [{ ...quiz.slides[0]!, text: 'Zadání po uložení stavu' }, quiz.slides[1]!] });
  await act(async () => save.click());
  expect(updateQuizSlide).toHaveBeenCalledExactlyOnceWith(quiz.id, 2, expect.objectContaining({ text: 'Zadání po uložení stavu' }));
});

it('admits only the status write when status and draft save are triggered in the same batch', async () => {
  const change = deferQuizStatusChange();
  vi.mocked(updateQuizSlide).mockRejectedValueOnce(new Error('Concurrent revision'));
  await render();
  const draftSave = host.querySelector<HTMLButtonElement>('.draft-save-button')!;
  expect(draftSave.disabled).toBe(false);
  await act(async () => {
    quizStatusButton().click();
    draftSave.click();
  });
  expect(updateQuizMetadata).toHaveBeenCalledOnce();
  expect(updateQuizSlide).not.toHaveBeenCalled();

  await act(async () => change.fail());
  expect(host.querySelector('.quiz-status-control [role="alert"]')?.textContent).toContain('Stav se nepodařilo změnit');
  expect(quizStatusButton().disabled).toBe(false);
  expect(draftSave.disabled).toBe(false);
});

it('keeps navigation on the active quiz until the status write settles', async () => {
  const change = deferQuizStatusChange();
  const otherQuiz = { ...quiz, id: 'other', title: 'Druhý filmový večer' };
  const router = await render();
  await act(async () => quizStatusButton().click());
  vi.mocked(getEditorQuiz).mockImplementation(async id => id === otherQuiz.id ? otherQuiz : { ...quiz, status: 'ready', revision: 2 });

  await act(async () => router.navigate('/admin/quizzes/other/edit'));
  expect(router.state.location.pathname).toBe('/admin/quizzes/quiz/edit');
  expect(getEditorQuiz).not.toHaveBeenCalledWith(otherQuiz.id);
  const discard = [...host.querySelectorAll<HTMLButtonElement>('dialog button')].find(button => button.textContent === 'Pokračovat bez uložení')!;
  expect(discard.disabled).toBe(true);

  await act(async () => change.succeed());
  expect(discard.disabled).toBe(false);
  await act(async () => discard.click());
  expect(router.state.location.pathname).toBe('/admin/quizzes/other/edit');
  expect(host.textContent).toContain(otherQuiz.title);
});

it('does not allow private practice when the saved source contains no visible slides', async () => {
  vi.mocked(getEditorQuiz).mockResolvedValue({ ...quiz, slides: [], slideCount: 0, questionCount: 0, roundCount: 0 });
  await render('?section=quiz');
  expect(host.querySelector<HTMLButtonElement>('.practice-button')?.disabled).toBe(true);
});

it('private practice navigates with arrows and space without hijacking controls or repeated keys', async () => {
  await act(async () => root.render(<QuizPractice quiz={quiz} onClose={vi.fn()} />));
  const dialog = host.querySelector('dialog')!;
  const press = async (target: Element, key: string, repeat = false) => {
    await act(async () => { target.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true })); });
  };
  await press(dialog, 'ArrowRight');
  expect(lastPracticeRender()[0].slide).toMatchObject({ id: 'q2' });
  await press(dialog, 'ArrowLeft');
  expect(lastPracticeRender()[0].slide).toMatchObject({ id: 'q1' });
  await press(dialog, ' ', true);
  await press(host.querySelector('button')!, ' ');
  expect(lastPracticeRender()[0].slide).toMatchObject({ id: 'q1' });
  await press(dialog, ' ');
  expect(lastPracticeRender()[0].slide).toMatchObject({ id: 'q2' });
  await press(dialog, 'ArrowRight');
  expect(lastPracticeRender()[0].slide).toMatchObject({ id: 'q2' });
});

it('recap selects a private answer immediately and retains its resolved slide through playback commands', async () => {
  const recap: EditorSlide = { ...question('recap', 0), kind: 'recap', storedKind: 'recap', isQuestion: false };
  const video: EditorSlide = { ...question('video', 1), kind: 'video', storedKind: 'video', mediaSource: 'https://example.test/clip.mp4', correctAnswer: 'Soukromá odpověď', answerImage: 'https://example.test/answer.png' };
  await act(async () => root.render(<QuizPractice quiz={{ ...quiz, slides: [recap, video] }} onClose={vi.fn()} />));
  const select = host.querySelector('select')!;
  await act(async () => { select.value = 'video'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  const selected = lastPracticeRender()[0];
  expect(selected.mode).toBe('recap');
  expect(selected.slide).toEqual(expect.objectContaining({ id: 'video', revealedAnswer: 'Soukromá odpověď', answerImage: 'https://example.test/answer.png' }));
  await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Přehrát')!.click());
  expect(lastPracticeRender()[0].slide).toBe(selected.slide);
  expect(lastPracticeRender()[0].onMediaFinished).toBe(selected.onMediaFinished);
  expect(getEditorQuiz).not.toHaveBeenCalled();
});

it('private practice offers full original only after reveal and resets it on hide and recap selection', async () => {
  const video: EditorSlide = { ...question('video', 1), kind: 'video', storedKind: 'video', mediaSource: `quiz-asset:quiz/${'a'.repeat(64)}`, originalMediaSource: 'https://www.youtube.com/watch?v=abcdefghijk', clipStartSeconds: 0, clipEndSeconds: 12 };
  const recap: EditorSlide = { ...question('recap', 2), kind: 'recap', storedKind: 'recap', isQuestion: false };
  const click = async (label: string) => act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === label)!.click());
  const fullButton = () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Přehrát celé původní video z YouTube');
  await act(async () => root.render(<QuizPractice quiz={{ ...quiz, slides: [video, recap] }} onClose={vi.fn()} />));
  expect(fullButton()).toBeUndefined();
  await click('Odhalit odpověď ve zkoušce');
  expect(fullButton()).toBeDefined();
  await click('Přehrát celé původní video z YouTube');
  expect(lastPracticeRender()[0].slide).toMatchObject({ mediaPlaybackMode: 'original', mediaSource: video.originalMediaSource, clipEndSeconds: null });
  await click('Skrýt odpověď');
  expect(lastPracticeRender()[0].slide.mediaSource).toBe(video.mediaSource);
  expect(fullButton()).toBeUndefined();
  await click('Další');
  const select = host.querySelector('select')!;
  await act(async () => { select.value = video.id; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await click('Přehrát celé původní video z YouTube');
  await act(async () => { select.value = ''; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(lastPracticeRender()[0].slide).not.toHaveProperty('mediaPlaybackMode');
});

it('debounces edits, hides stale results and checks only the newest complete working snapshot', async () => {
  const intro: EditorSlide = { ...question('intro', 1), kind: 'intro', storedKind: 'intro', isQuestion: false,
    roundId: undefined, roundTitle: undefined, title: 'Úvod kvízu', text: '', correctAnswer: '' };
  vi.mocked(getEditorQuiz).mockResolvedValue({ ...quiz, slideCount: 3,
    slides: [intro, ...quiz.slides.map(slide => ({ ...slide, position: slide.position + 1 }))] });
  await render();
  await act(async () => host.querySelector<HTMLButtonElement>('.readiness-chip')!.click());
  const calls = vi.mocked(runQuizPreflight).mock.calls.length;
  expect(host.querySelector('[data-preflight-status]')?.getAttribute('data-preflight-status')).toBe('READY');
  await setText('prompt', '');
  expect(host.querySelector('.readiness-chip')?.textContent).toBe('Zkontrolovat kvíz');
  expect(host.querySelector('[data-preflight-status]')).toBeNull();
  expect(host.textContent).toContain('Aktualizuji připravenost');
  await advance(100);
  await setText('prompt', 'Nejnovější zadání');
  await advance(219);
  expect(vi.mocked(runQuizPreflight).mock.calls).toHaveLength(calls);
  await advance(1);
  expect(vi.mocked(runQuizPreflight).mock.calls).toHaveLength(calls + 1);
  expect(vi.mocked(runQuizPreflight).mock.lastCall?.[0].slides.find(slide => slide.id === 'q1')?.text).toBe('Nejnovější zadání');
  expect(vi.mocked(runQuizPreflight).mock.lastCall?.[1]).toEqual({ source: 'LOCAL_DRAFT', hasUnsavedChanges: true });
  const result = vi.mocked(runQuizPreflight).mock.results.at(-1)?.value as ReturnType<typeof runQuizPreflight> | undefined;
  expect(result?.issues.map(issue => issue.code)).toEqual(['UNSAVED_CHANGES']);
  expect(host.querySelector('[data-content-blocker-count]')?.getAttribute('data-content-blocker-count')).toBe('0');
  expect(host.textContent).toContain('Před hraním uložte rozepsané změny');
  expect(host.textContent).not.toContain('Vyžaduje opravu');
  expect(host.textContent).not.toContain('Chybí zadání otázky');
  const practice = [...host.querySelectorAll('button')].find(button => button.textContent === 'Zkouška');
  expect(practice?.disabled).toBe(true);

  await act(async () => host.querySelector<HTMLButtonElement>('.readiness-chip')!.click());
  await setText('prompt', 'Změna při zavřené kontrole');
  await advance(100);
  await act(async () => host.querySelector<HTMLButtonElement>('.readiness-chip')!.click());
  expect(host.querySelector('[data-preflight-status]')).toBeNull();
  expect(host.textContent).toContain('Aktualizuji připravenost');
  expect(runQuizPreflight).toHaveBeenCalledTimes(calls + 1);
  await advance(120);
  expect(runQuizPreflight).toHaveBeenCalledTimes(calls + 2);
  expect(vi.mocked(runQuizPreflight).mock.lastCall?.[0].slides.find(slide => slide.id === 'q1')?.text).toBe('Změna při zavřené kontrole');
});

it('retains the title, description and templates together when a settings save is retried', async () => {
  const resultTemplates = { final: { title: 'Vítězové' } };
  vi.mocked(getEditorQuiz).mockResolvedValue({ ...quiz, resultTemplates });
  vi.mocked(updateQuizMetadata).mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ quizId: quiz.id, revision: 2, slideCount: 2, roundCount: 1, questionCount: 2 });
  await render('');
  const form = host.querySelector('[aria-labelledby="quiz-settings-title"]')!;
  const title = form.querySelector('input')!, description = form.querySelector('textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Nový večer');
    title.dispatchEvent(new Event('input', { bubbles: true }));
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(description, 'Změněný popis');
    description.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const save = () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Uložit vše')!.click();
  await act(async () => save());
  expect(title.value).toBe('Nový večer');
  expect(description.value).toBe('Změněný popis');
  await act(async () => save());
  expect(vi.mocked(updateQuizMetadata).mock.calls).toEqual([
    [quiz.id, 1, 'Nový večer', 'Změněný popis', expect.any(Object), {}, resultTemplates, {}],
    [quiz.id, 1, 'Nový večer', 'Změněný popis', expect.any(Object), {}, resultTemplates, {}],
  ]);
});

it('readiness includes parked edits from another question without saving or overwriting them', async () => {
  await render();
  await setText('prompt', 'První rozepsané zadání');
  const second = [...host.querySelectorAll<HTMLButtonElement>('.outline-question')].find(button => button.textContent?.includes('Zadání q2'))!;
  await act(async () => second.click());
  await setText('correctAnswer', 'Pracovní verze');
  await advance(220);
  await setText('correctAnswer', 'Druhá rozepsaná odpověď');
  await advance(220);
  expect(runQuizPreflight).not.toHaveBeenCalled();
  await act(async () => host.querySelector<HTMLButtonElement>('.readiness-chip')!.click());
  expect(host.textContent).not.toContain('Aktualizuji připravenost');
  const checked = vi.mocked(runQuizPreflight).mock.lastCall?.[0];
  expect(checked?.slides.find(slide => slide.id === 'q1')?.text).toBe('První rozepsané zadání');
  expect(checked?.slides.find(slide => slide.id === 'q2')?.correctAnswer).toBe('Druhá rozepsaná odpověď');
  expect(quiz.slides[0]?.text).toBe('Zadání q1');
  expect(quiz.slides[1]?.correctAnswer).toBe('Odpověď');
  await act(async () => host.querySelector<HTMLButtonElement>('.outline-question')!.click());
  expect(questionField('prompt').value).toBe('První rozepsané zadání');
});

it('a readiness deep link opens and focuses the lazy appearance section for an invalid background', async () => {
  vi.mocked(getEditorQuiz).mockResolvedValue({ ...quiz, slides: [{ ...quiz.slides[0]!, backgroundImage: 'invalid-background' }, quiz.slides[1]!] });
  await render('?questionId=q1&field=backgroundImage');
  const section = host.querySelector<HTMLDetailsElement>('[data-preflight-field="backgroundImage"]')!;
  expect(section.open).toBe(true);
  expect(section.querySelector('.slide-design-editor')).not.toBeNull();
  expect(document.activeElement).toBe(section.querySelector('summary'));
  expect(host.textContent).toContain('Obnovit výchozí vzhled');
});

it('new questions inherit shared appearance without copying it into local overrides', async () => {
  vi.mocked(getEditorQuiz).mockResolvedValue({ ...quiz, defaultAppearance: { backgroundImage: 'https://example.invalid/default.jpg', backgroundOverlay: 35, imageLayout: 'stacked' } });
  vi.mocked(createQuizSlide).mockResolvedValue({ quizId: 'quiz', revision: 2, slideCount: 3, questionCount: 3, roundCount: 1, selectedSlideId: 'new-question' });
  await render();
  await addQuestion();
  await setText('prompt', 'Nová otázka'); await setText('correctAnswer', 'Nová odpověď');
  const save = [...host.querySelectorAll('button')].find(button => button.textContent === 'Uložit vše')!;
  await act(async () => save.click());
  expect(createQuizSlide).toHaveBeenCalledTimes(1);
  expect(vi.mocked(createQuizSlide).mock.calls[0]?.[3]).toEqual(expect.objectContaining({ text: 'Nová otázka', correctAnswer: 'Nová odpověď', backgroundImage: '', backgroundOverlay: null }));
  expect(vi.mocked(createQuizSlide).mock.calls[0]?.[3].imageLayout).toBeUndefined();
});

it('save and next preserves the current question when its save fails', async () => {
  vi.mocked(updateQuizSlide).mockRejectedValue(new Error('offline'));
  await render(); await setText('prompt', 'Neuložené zadání');
  const next = [...host.querySelectorAll('button')].find(button => button.textContent === 'Uložit a přidat další')!;
  await act(async () => next.click());
  expect(updateQuizSlide).toHaveBeenCalledTimes(1);
  expect(createQuizSlide).not.toHaveBeenCalled();
  expect(host.querySelector<HTMLTextAreaElement>('[data-preflight-field="prompt"] textarea')?.value).toBe('Neuložené zadání');
  expect(host.textContent).toContain('Rozepsané hodnoty zůstaly v editoru');
});


function holdQuestionFocusFrames() {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
  return frames;
}
async function addQuestion() {
  const gap = host.querySelector<HTMLButtonElement>('[data-before=""] .outline-insert')!;
  await act(async () => gap.click());
  const button = [...host.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(item => item.textContent === 'Volná odpověď')!;
  button.focus();
  await act(async () => button.click());
  return gap;
}
const questionField = (field: string) => host.querySelector<HTMLTextAreaElement>(`[data-preflight-field="${field}"] textarea`)!;
async function releaseFocusFrame(frame: FrameRequestCallback) { await act(async () => frame(0)); }

it('does not discard a new question while its first save is pending', async () => {
  let finishSave!: (value: Awaited<ReturnType<typeof createQuizSlide>>) => void;
  vi.mocked(createQuizSlide).mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve; }));
  await render();
  await addQuestion();
  await setText('prompt', 'Rozpracovaná nová otázka');
  await setText('correctAnswer', 'Správná odpověď');
  const save = [...host.querySelectorAll('button')].find(button => button.textContent === 'Uložit vše')!;
  await act(async () => save.click());
  expect(createQuizSlide).toHaveBeenCalledOnce();

  const cancel = [...host.querySelectorAll('button')].find(button => button.textContent === 'Zrušit novou otázku')!;
  const cancelWasDisabled = cancel.disabled;
  await act(async () => cancel.click());
  const textWhilePending = questionField('prompt')?.value;

  const persisted = { ...question('new-question', 3), text: 'Rozpracovaná nová otázka' };
  vi.mocked(getEditorQuiz).mockResolvedValue({ ...quiz, slides: [...quiz.slides, persisted], slideCount: 3, questionCount: 3, revision: 2 });
  await act(async () => finishSave({ quizId: quiz.id, revision: 2, slideCount: 3, questionCount: 3, roundCount: 1, selectedSlideId: persisted.id }));
  expect(questionField('prompt').value).toBe(persisted.text);
  expect(textWhilePending).toBe(persisted.text);
  expect(cancelWasDisabled).toBe(true);
});

it('deferred question autofocus preserves normal initial prompt focus', async () => {
  await render(); const frames = holdQuestionFocusFrames();
  await addQuestion(); expect(frames).toHaveLength(1);
  await releaseFocusFrame(frames[0]!);
  expect(document.activeElement).toBe(questionField('prompt'));
});

it('deferred question autofocus does not steal answer focus or redirect typed answer into the prompt', async () => {
  await render(); const frames = holdQuestionFocusFrames(); await addQuestion();
  await setText('prompt', 'Synthetic question');
  const answer = questionField('correctAnswer'); answer.focus();
  await releaseFocusFrame(frames[0]!);
  expect(document.activeElement).toBe(answer);
  await act(async () => {
    const focused = document.activeElement as HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(focused, 'Synthetic answer');
    focused.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(questionField('prompt').value).toBe('Synthetic question');
  expect(answer.value).toBe('Synthetic answer');
});

it('deferred question autofocus respects another explicitly focused control before any edit', async () => {
  await render(); const frames = holdQuestionFocusFrames(); await addQuestion();
  const save = [...host.querySelectorAll('button')].find(button => button.textContent === 'Uložit vše')!;
  save.focus(); await releaseFocusFrame(frames[0]!);
  expect(document.activeElement).toBe(save);
});

it('deferred question autofocus ignores an already edited draft even after its field loses focus', async () => {
  await render(); const frames = holdQuestionFocusFrames(); const opener = await addQuestion();
  await setText('prompt', 'Already edited'); opener.focus();
  await releaseFocusFrame(frames[0]!);
  expect(document.activeElement).toBe(opener);
  expect(questionField('prompt').value).toBe('Already edited');
});

it('deferred question autofocus ignores selection of an existing question', async () => {
  await render(); const frames = holdQuestionFocusFrames(); await addQuestion();
  const existing = host.querySelector<HTMLButtonElement>('#outline-question-q1')!;
  existing.focus(); await act(async () => existing.click());
  const discard = [...host.querySelectorAll('dialog button')].find(button => button.textContent === 'Pokračovat bez uložení') as HTMLButtonElement;
  await act(async () => discard.click());
  existing.focus(); expect(questionField('prompt').value).toBe('Zadání q1');
  await releaseFocusFrame(frames[0]!);
  expect(document.activeElement).toBe(existing);
  expect(questionField('prompt').value).toBe('Zadání q1');
});

it('deferred question autofocus cannot target another editor after unmount', async () => {
  await render(); const frames = holdQuestionFocusFrames(); await addQuestion();
  await act(async () => root.render(<div><button id="other-control">Other control</button><div data-preflight-field="prompt"><textarea /></div></div>));
  const other = host.querySelector<HTMLButtonElement>('#other-control')!; other.focus(); other.blur();
  expect(document.activeElement).toBe(document.body);
  await releaseFocusFrame(frames[0]!);
  expect(document.activeElement).toBe(document.body);
});

it('deferred question autofocus ignores the old draft after quiz A to B to A navigation', async () => {
  vi.mocked(getEditorQuiz).mockImplementation(async id => ({ ...quiz, id }));
  const router = await render(); const frames = holdQuestionFocusFrames(); await addQuestion();
  const oldFrame = frames[0]!;
  await act(async () => router.navigate('/admin/quizzes/other/edit?questionId=q1'));
  const discard = [...host.querySelectorAll('dialog button')].find(button => button.textContent === 'Pokračovat bez uložení') as HTMLButtonElement;
  expect(discard).toBeDefined(); await act(async () => discard.click());
  await advance(220);
  await act(async () => router.navigate('/admin/quizzes/quiz/edit?questionId=q1'));
  await advance(220); await addQuestion();
  const answer = questionField('correctAnswer'); answer.focus(); answer.blur();
  expect(document.activeElement).toBe(document.body);
  await releaseFocusFrame(oldFrame);
  expect(document.activeElement).toBe(document.body);
  expect(questionField('prompt').value).toBe('');
});

it('deferred question autofocus ignores a discarded draft replaced by another draft of the same type', async () => {
  await render(); const frames = holdQuestionFocusFrames(); await addQuestion(); const oldFrame = frames[0]!;
  await act(async () => host.querySelector<HTMLButtonElement>('#outline-question-q1')!.click());
  const discard = [...host.querySelectorAll('dialog button')].find(button => button.textContent === 'Pokračovat bez uložení') as HTMLButtonElement;
  await act(async () => discard.click()); await addQuestion();
  const answer = questionField('correctAnswer'); answer.focus(); answer.blur();
  expect(document.activeElement).toBe(document.body);
  await releaseFocusFrame(oldFrame);
  expect(document.activeElement).toBe(document.body);
  expect(questionField('prompt').value).toBe('');
});
