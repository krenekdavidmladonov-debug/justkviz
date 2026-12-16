import { expect, it, vi } from 'vitest';
import { overlayEntries, saveEditorEntries, type EditorEntries } from '../apps/web/src/features/editor/workingCopy';
import type { EditorQuiz, EditorSlide } from '../apps/web/src/features/editor/types';

const slide = (id: string): EditorSlide => ({ id, position: id === 'a' ? 1 : 2, kind: 'free', storedKind: 'free', isQuestion: true,
  text: id, title: '', options: [], correctAnswer: 'Answer', moderatorNote: '', media: [], hasLegacyData: false,
  presentation: { videoStart: null, videoEnd: null, audioTrigger: null, backgroundOverlay: null, answerOverlay: null, sourceQuestionNumber: null },
  backgroundImage: '', questionImage: '', answerImage: '', mediaSource: '', backgroundOverlay: null, clipStartSeconds: null, clipEndSeconds: null });
const base: EditorQuiz = { id: 'quiz', title: 'Quiz', description: '', revision: 7, slides: [slide('a'), slide('b')], slideCount: 2, questionCount: 2, roundCount: 0 };
const entries: EditorEntries = Object.fromEntries(base.slides.map(s => ['slide:' + s.id, { draft: { ...s, text: s.text + ' changed' }, dirtySlide: true, dirtyRound: false, roundTitle: '', pendingCreate: null }]));
const result = (revision: number, selectedSlideId?: string) => ({ quizId: 'quiz', revision, slideCount: 2, questionCount: 2, roundCount: 0, selectedSlideId });
const operations = () => ({ updateSlide: vi.fn((_id: string, revision: number, s: EditorSlide) => Promise.resolve(result(revision + 1, s.id))),
  createSlide: vi.fn(() => Promise.resolve(result(8, 'created'))), updateRound: vi.fn(() => Promise.resolve(result(9))), updateMetadata: vi.fn(() => Promise.resolve(result(10))) });

it('overlays all pending content without modifying the saved baseline', () => {
  expect(overlayEntries(base, entries).slides.map(s => s.text)).toEqual(['a changed', 'b changed']);
  expect(base.slides.map(s => s.text)).toEqual(['a', 'b']);
});
it('keeps the latest edit by id across insertions and updates automatic round headings only', () => {
  const settings = { ...slide('a'), kind: 'round' as const, storedKind: 'round', roundId: 'r', title: 'Old', roundTitle: 'Old', isQuestion: false };
  const recap = { ...slide('b'), kind: 'recap' as const, storedKind: 'recap', roundId: 'r', title: 'Old', customRoundHeading: true, isQuestion: false };
  const entry = entries['slide:a']!;
  const current = overlayEntries({ ...base, slides: [recap, settings] }, {
    insert: { ...entry, draft: slide('c'), pendingCreate: { position: 2, semanticKey: 'round:r' } },
    first: { ...entry, draft: { ...recap, position: 3, text: 'first', roundTitle: 'Old' } },
    last: { ...entry, draft: { ...recap, position: 3, text: 'last', roundTitle: 'Old' } },
    rename: { ...entry, dirtySlide: false, dirtyRound: true, roundId: 'r', roundTitle: 'New' },
  });
  expect(current).toMatchObject({ slideCount: 3, questionCount: 1, slides: [
    { id: 'a', position: 1, title: 'New' }, { id: 'c', position: 2 }, { id: 'b', position: 3, title: 'Old', roundTitle: 'New', text: 'last' },
  ] });
  expect([settings.title, recap.position]).toEqual(['Old', 2]);
});
it('keeps an inserted slide ahead of an older draft with the same position', () => {
  const older = entries['slide:b']!;
  const insert = { ...older, draft: slide('new'), pendingCreate: { position: 2, semanticKey: 'draft' } };
  expect(overlayEntries(base, { insert, older }).slides.map(s => s.id)).toEqual(['a', 'new', 'b']);
});
it('saves multiple items using each acknowledged revision', async () => {
  const ops = operations(), saved = await saveEditorEntries(base, entries, null, ops);
  expect(ops.updateSlide.mock.calls.map(c => c[1])).toEqual([7, 8]);
  expect(saved.quiz.revision).toBe(9); expect(saved.remaining).toEqual({}); expect(saved.error).toBeNull();
});
it('retains only unacknowledged work after a partial failure and resumes without resending earlier edits', async () => {
  const ops = operations(); ops.updateSlide.mockRejectedValueOnce(new Error('offline'));
  const failedFirst = await saveEditorEntries(base, entries, null, ops);
  expect(failedFirst.remaining).toEqual(entries); expect(failedFirst.quiz.revision).toBe(7);
  ops.updateSlide.mockReset().mockResolvedValueOnce(result(8, 'a')).mockRejectedValueOnce(new Error('offline'));
  const partial = await saveEditorEntries(base, entries, null, ops);
  expect(Object.keys(partial.remaining)).toEqual(['slide:b']); expect(partial.quiz.slides[0]?.text).toBe('a changed');
  expect(partial.quiz.slides[1]?.text).toBe('b'); expect(partial.quiz.revision).toBe(8);
  ops.updateSlide.mockReset().mockResolvedValueOnce(result(9, 'b'));
  const retry = await saveEditorEntries(partial.quiz, partial.remaining, null, ops);
  expect(ops.updateSlide.mock.calls.map(c => [c[1], c[2].id])).toEqual([[8, 'b']]); expect(retry.remaining).toEqual({});
});
it('keeps the expected revision after a lost response, so the server can reject unsafe replay', async () => {
  const ops = operations(); ops.updateSlide.mockRejectedValue(new Error('response lost'));
  const failed = await saveEditorEntries(base, entries, null, ops);
  expect(failed.quiz).toBe(base); expect(failed.acknowledged).toBe(0); expect(failed.remaining).toEqual(entries);
});
it('preserves pending metadata after slide writes succeed and metadata fails', async () => {
  const ops = operations(); ops.updateMetadata.mockRejectedValue(new Error('conflict'));
  const metadata = { title: 'Changed', description: '', appearance: { backgroundImage: '', backgroundOverlay: 0, imageLayout: 'split' as const } };
  const saved = await saveEditorEntries(base, entries, metadata, ops);
  expect(saved.remaining).toEqual({}); expect(saved.metadataPending).toBe(true); expect(saved.quiz.title).toBe('Quiz'); expect(saved.quiz.revision).toBe(9);
});
it('does not recreate an acknowledged new item when a later metadata write fails', async () => {
  const ops = operations(); ops.updateMetadata.mockRejectedValue(new Error('offline'));
  const metadata = { title: 'Changed', description: '', appearance: { backgroundImage: '', backgroundOverlay: 0, imageLayout: 'split' as const } };
  const saved = await saveEditorEntries(base, { draft: { draft: slide('new'), dirtySlide: true, dirtyRound: false, roundTitle: '', pendingCreate: { position: 3, semanticKey: 'draft' } } }, metadata, ops);
  expect(saved.created).toEqual({ draft: 'created' }); expect(saved.remaining).toEqual({}); expect(saved.quiz.slides.some(s => s.id === 'created')).toBe(true);
});

it('acknowledges shared design, results and print templates together without changing slide overrides', async () => {
  const ops = operations();
  const updateMetadata = vi.fn(() => Promise.resolve(result(8)));
  const metadata = { title: 'Quiz', description: '', appearance: { backgroundImage: '', backgroundOverlay: 0, imageLayout: 'split' as const }, defaultDesign: { accentColor: '#f3b33d' }, resultTemplates: { final: { title: 'Naši vítězové', design: { fontScale: 1.2 } } }, printTemplate: { title: 'Hrací list' } };
  const local = { ...base, slides: [{ ...slide('a'), design: { accentColor: '#ffffff' } }, slide('b')] };
  const saved = await saveEditorEntries(local, {}, metadata, { ...ops, updateMetadata });
  expect(updateMetadata.mock.calls[0]).toEqual(['quiz', 7, 'Quiz', '', metadata.appearance, metadata.defaultDesign, metadata.resultTemplates, metadata.printTemplate]);
  expect(saved.quiz.defaultDesign).toEqual(metadata.defaultDesign);
  expect(saved.quiz.resultTemplates).toEqual(metadata.resultTemplates);
  expect(saved.quiz.printTemplate).toEqual(metadata.printTemplate);
  expect(saved.quiz.slides[0]?.design).toEqual({ accentColor: '#ffffff' });
  expect(saved.metadataPending).toBe(false);
});

it('creates a missing round introduction with the existing round identity', async () => {
  const createSlide = vi.fn(() => Promise.resolve(result(8, 'new-header')));
  const draft = { ...slide('header'), kind: 'round' as const, storedKind: 'round', isQuestion: false, roundId: 'existing-round', title: 'Moje kolo', correctAnswer: '' };
  const entry = { draft, dirtySlide: true, dirtyRound: false, roundTitle: 'Moje kolo', roundId: 'existing-round', pendingCreate: { position: 1, semanticKey: 'round:existing-round' } };
  const saved = await saveEditorEntries(base, { 'round:existing-round': entry }, null, { ...operations(), createSlide });
  expect(createSlide.mock.calls[0]).toEqual(['quiz', 7, 1, draft, undefined, 'existing-round']);
  expect(saved.created['round:existing-round']).toBe('new-header');
  expect(saved.remaining).toEqual({});
});
