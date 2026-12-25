import type { EditorQuiz } from '../editor/types';
import type { PreflightFixTarget } from './types';

export { runQuizPreflight } from '@filmovy-kviz/quiz-domain';

export function preflightFixUrl(quizId: string, target: PreflightFixTarget): string {
  const params = new URLSearchParams();
  if (target.roundId !== undefined) params.set('roundId', target.roundId);
  if (target.questionId !== undefined) params.set('questionId', target.questionId);
  if (target.systemKey !== undefined) params.set('section', target.systemKey);
  if (target.field !== undefined) params.set('field', target.field);
  const query = params.toString();
  return `/admin/quizzes/${encodeURIComponent(quizId)}/edit${query === '' ? '' : `?${query}`}`;
}

/** Recheck current UI authority even if the editor still holds a previously loaded private model. */
export function preflightVisibleQuiz(quiz: EditorQuiz, answersReadable: boolean): EditorQuiz {
  if (answersReadable) return quiz;
  return { ...quiz, slides: quiz.slides.map(slide => {
    const { answerDesign, ...visible } = slide; void answerDesign;
    return { ...visible, correctAnswer: '', answerImage: '', answerExplanation: '',
      media: slide.media.filter(media => media.role === 'prompt' || media.role === 'background') };
  }) };
}
