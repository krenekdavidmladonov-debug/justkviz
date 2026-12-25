import { moveQuizRound, reorderQuizQuestion } from './editorApi';
import { buildSemanticQuizModel } from './semanticModel';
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
  await reorderQuizQuestion(quiz.id, quiz.revision, id, { beforeSlideId: beforeId ?? null, ...(transfer ? { targetRoundId } : {}) });
  signal?.throwIfAborted();
}

/** A round moves with all its questions and system slides through the trusted API. */
export async function moveOutlineRound(quiz: EditorQuiz, id: string, beforeId?: string, signal?: AbortSignal) {
  const rounds = buildSemanticQuizModel(quiz).rounds.filter(round => round.id !== 'roundless');
  const currentIndex = rounds.findIndex(round => round.id === id);
  if (currentIndex < 0) throw new Error('Přesouvané kolo již neexistuje. Obnovte editor.');
  if (id === beforeId) return;
  const others = rounds.filter(round => round.id !== id);
  const destination = beforeId === undefined ? others.length : others.findIndex(round => round.id === beforeId);
  if (destination < 0) throw new Error('Cílové kolo již neexistuje. Obnovte editor.');
  const direction = destination < currentIndex ? -1 : 1;
  let revision = quiz.revision;
  for (let i = currentIndex; i !== destination; i += direction) {
    signal?.throwIfAborted();
    revision = (await moveQuizRound(quiz.id, revision, id, direction)).revision;
  }
}
