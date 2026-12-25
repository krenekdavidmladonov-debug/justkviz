import { reorderQuizQuestion } from './editorApi';
import type { EditorQuiz } from './types';

export async function moveOutlineQuestion(quiz: EditorQuiz, id: string, targetRoundId: string | undefined, beforeId?: string, signal?: AbortSignal) {
  const source = quiz.slides.find(slide => slide.id === id && slide.isQuestion);
  if (!source || beforeId === id) return;
  const questions = quiz.slides.filter(slide => slide.isQuestion && slide.roundId === targetRoundId).sort((a, b) => a.position - b.position);
  if (beforeId !== undefined && !questions.some(slide => slide.id === beforeId)) {
    throw new Error('Cílová otázka již není v tomto kole. Obnovte editor.');
  }
  const transfer = source.roundId !== targetRoundId;
  if (transfer && !targetRoundId) throw new Error('Otázku lze přesunout pouze do existujícího kola.');
  if (!transfer && questions[questions.indexOf(source) + 1]?.id === beforeId) return;
  signal?.throwIfAborted();
  const result = await reorderQuizQuestion(quiz.id, quiz.revision, id, { beforeSlideId: beforeId ?? null, ...(transfer ? { targetRoundId } : {}) });
  signal?.throwIfAborted();
  return result;
}
