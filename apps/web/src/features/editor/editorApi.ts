import { FunctionsError, httpsCallable } from 'firebase/functions';

import { getFirebaseServices } from '../../services/firebase/client';
import type { EditorAppearance, SlideDesign, ResultTemplates, PrintTemplate } from '@filmovy-kviz/quiz-domain';
import type { EditorMutationResponse, EditorSlide } from './types';

export const staleEditorMessage = 'Kvíz byl mezitím změněn v jiném okně. Načtěte prosím aktuální verzi a své změny zopakujte.';

function callable(name: string, timeout?: number) {
  return httpsCallable<Record<string, unknown>, EditorMutationResponse>(getFirebaseServices().functions, name, timeout === undefined ? undefined : { timeout });
}

function compatibleSlideDesign(design?: SlideDesign) {
  if (design === undefined) return;
  // D1 leaves the custom-build slide callables on c8c83c3. Quiz defaultDesign
  // uses the updated metadata callable and must retain projectorAnimations.
  const { projectorAnimations, ...compatible } = design;
  void projectorAnimations;
  return compatible;
}

// Omit absent fields without discarding explicit false, null or a cleared value.
function defined(fields: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

function slidePayload(slide: EditorSlide) {
  const {
    kind, title, text, moderatorNote, options, correctAnswer, answerYoutubeClip, media, presentation,
    backgroundImage, questionImage, answerImage, mediaSource, backgroundOverlay, clipStartSeconds, clipEndSeconds,
    resetAppearance, hidden, design, answerDesign, automaticAgenda, authoringStatus, answerMode, imageLayout, answerExplanation,
  } = slide;
  return {
    kind, title, text, moderatorNote, correctAnswer, answerYoutubeClip: answerYoutubeClip ?? null,
    options: [...options], media: media.map(item => ({ ...item })), presentation: { ...presentation },
    backgroundImage, questionImage, answerImage, mediaSource, backgroundOverlay, clipStartSeconds, clipEndSeconds,
    ...defined({
      resetAppearance: resetAppearance === true ? true : undefined,
      hidden, automaticAgenda, authoringStatus, answerMode, imageLayout, answerExplanation,
      design: compatibleSlideDesign(design), answerDesign: compatibleSlideDesign(answerDesign),
    }),
  };
}

async function invoke(name: string, data: Record<string, unknown>): Promise<EditorMutationResponse> {
  try {
    return (await callable(name)(data)).data;
  } catch (error) {
    if (error instanceof FunctionsError && error.code === 'functions/aborted') {
      throw new Error(staleEditorMessage, { cause: error });
    }
    throw error;
  }
}

export const createQuiz = (title: string, requestId: string) =>
  invoke('createQuiz', { title, requestId });
export const duplicateQuiz = async (quizId: string, expectedRevision: number, title: string, requestId: string) =>
  (await callable('duplicateQuiz', 550_000)({ quizId, expectedRevision, title, requestId })).data;
export const updateQuizMetadata = (
  quizId: string, expectedRevision: number, title: string, description: string, defaultAppearance?: EditorAppearance,
  defaultDesign?: SlideDesign, resultTemplates?: ResultTemplates, printTemplate?: PrintTemplate, status?: 'draft' | 'ready',
) =>
  invoke('updateQuizMetadata', { quizId, expectedRevision, quiz: defined({ title, description, defaultAppearance, defaultDesign, resultTemplates, printTemplate, status }) });
export const updateQuizSlide = (quizId: string, expectedRevision: number, slide: EditorSlide) =>
  invoke('updateQuizSlide', { quizId, slideId: slide.id, expectedRevision, slide: slidePayload(slide) });
export const repairQuizChoiceAnswer = (quizId: string, expectedRevision: number, slideId: string, optionIndex: number) =>
  invoke('repairQuizPreflightIssue', { quizId, slideId, expectedRevision, kind: 'choice-answer', optionIndex });
export const repairQuizVideoTiming = (
  quizId: string, expectedRevision: number, slideId: string, clipStartSeconds: number, clipEndSeconds: number,
) => invoke('repairQuizPreflightIssue', { quizId, slideId, expectedRevision, kind: 'video-timing', clipStartSeconds, clipEndSeconds });
export const createQuizSlide = (
  quizId: string, expectedRevision: number, position: number, slide: EditorSlide, scope?: 'quiz' | 'first-round', roundId?: string,
) =>
  invoke('createQuizSlide', { quizId, expectedRevision, position, slide: slidePayload(slide), ...defined({ scope, roundId }) });
export const duplicateQuizSlide = (quizId: string, expectedRevision: number, slideId: string) =>
  invoke('duplicateQuizSlide', { quizId, slideId, expectedRevision });
export const deleteQuizSlide = (quizId: string, expectedRevision: number, slideId: string) =>
  invoke('deleteQuizSlide', { quizId, slideId, expectedRevision });
export const moveQuizSlide = (quizId: string, expectedRevision: number, slideId: string, direction: -1 | 1) =>
  invoke('moveQuizSlide', { quizId, slideId, direction, expectedRevision });
export const moveProgramSlide = (quizId: string, expectedRevision: number, slideId: string, beforeSlideId: string | null) =>
  invoke('moveQuizSlide', { quizId, slideId, beforeSlideId, expectedRevision });
export const updateQuizRound = (quizId: string, expectedRevision: number, roundId: string, title: string) =>
  invoke('updateQuizRound', { quizId, roundId, title, expectedRevision });
type QuestionMove = -1 | 1 | { beforeSlideId: string | null; targetRoundId?: string };
export const reorderQuizQuestion = (quizId: string, expectedRevision: number, slideId: string, move: QuestionMove) =>
  invoke('reorderQuizQuestion', { quizId, slideId, expectedRevision, ...(typeof move === 'number' ? { direction: move } : move) });
export const moveQuizQuestionToRound = (quizId: string, expectedRevision: number, slideId: string, targetRoundId: string) =>
  invoke('moveQuizQuestionToRound', { quizId, slideId, targetRoundId, expectedRevision });
export const duplicateQuizRound = (quizId: string, expectedRevision: number, roundId: string) =>
  invoke('duplicateQuizRound', { quizId, roundId, expectedRevision });
export const moveQuizRound = (quizId: string, expectedRevision: number, roundId: string, move: -1 | 1 | string | null) =>
  invoke('moveQuizRound', { quizId, roundId, expectedRevision, ...(typeof move === 'number' ? { direction: move } : { beforeRoundId: move }) });
export const removeQuizRound = (
  quizId: string, expectedRevision: number, roundId: string, mode: 'delete' | 'move', targetRoundId?: string,
) => invoke('removeQuizRound', { quizId, roundId, mode, expectedRevision, ...(targetRoundId ? { targetRoundId } : {}) });

export const createQuizRound = (quizId: string, expectedRevision: number, title: string, position?: number) =>
  invoke('createQuizRound', { quizId, expectedRevision, title, ...defined({ position }) });
