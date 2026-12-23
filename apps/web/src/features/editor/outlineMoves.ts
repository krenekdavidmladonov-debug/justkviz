import { moveQuizQuestionToRound, moveQuizRound, reorderQuizQuestion } from './editorApi';
import { buildSemanticQuizModel } from './semanticModel';
import type { EditorQuiz } from './types';

/** Use only the revision acknowledged by the previous step. */
async function moveSteps(move: typeof moveQuizRound, quizId: string, revision: number, id: string, distance: number, signal?: AbortSignal) {
  const direction = distance < 0 ? -1 : 1;
  for (let step = 0; step < Math.abs(distance); step++) {
    signal?.throwIfAborted();
    revision = (await move(quizId, revision, id, direction)).revision;
  }
}

export async function moveOutlineQuestion(quiz: EditorQuiz, id: string, targetRoundId: string | undefined, beforeId?: string, signal?: AbortSignal) {
  const source = quiz.slides.find(slide => slide.id === id && slide.isQuestion);
  if (!source || beforeId === id) return;
  const questions = quiz.slides.filter(slide => slide.isQuestion && slide.roundId === targetRoundId).sort((a, b) => a.position - b.position);
  const target = questions.filter(slide => slide.id !== id);
  const destination = beforeId === undefined ? target.length : target.findIndex(slide => slide.id === beforeId);
  if (destination < 0) throw new Error('Cílová otázka již není v tomto kole. Obnovte editor.');
  let revision = quiz.revision;
  let currentIndex = questions.findIndex(slide => slide.id === id);
  if (source.roundId !== targetRoundId) {
    if (!targetRoundId) throw new Error('Otázku lze přesunout pouze do existujícího kola.');
    signal?.throwIfAborted();
    revision = (await moveQuizQuestionToRound(quiz.id, revision, id, targetRoundId)).revision;
    currentIndex = target.length;
  }
  return moveSteps(reorderQuizQuestion, quiz.id, revision, id, destination - currentIndex, signal);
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
  return moveSteps(moveQuizRound, quiz.id, quiz.revision, id, destination - currentIndex, signal);
}
