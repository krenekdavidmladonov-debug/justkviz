import { scoringRoundsFromSlides } from '@filmovy-kviz/quiz-domain';
import { privateRead } from '../access/api';
import type { EditorMutationResponse, EditorQuiz, EditorSlide } from './types';

// Only reuse an actual server view, never an edited or partially saved working copy.
const views = new WeakMap<EditorQuiz, string>();
type Response = (EditorQuiz | { changed: EditorSlide[]; roundIds: string[] }) & { viewKey?: string };

export async function getEditorQuiz(quizId: string, base?: EditorQuiz, change?: EditorMutationResponse): Promise<EditorQuiz | null> {
  const viewKey = base && views.get(base);
  const order = viewKey && base?.id === quizId && change?.quizId === quizId && change.revision === base.revision + 1
    && change.slideOrder?.length === change.slideCount ? change.slideOrder : undefined;
  const refresh = order && change ? { viewKey, revision: change.revision, positions: order.flatMap((p, i) => p ? [] : [i + 1]) } : {};
  const response = await privateRead<Response | null>('editor', { quizId, ...refresh });
  if (!response) return null;
  const { viewKey: key, ...view } = response;
  let quiz: EditorQuiz;
  if ('changed' in view && base && change && order && key === viewKey) {
    const changed = new Map(view.changed.map(slide => [slide.position, slide]));
    const slides: EditorSlide[] = [];
    for (const [i, slot] of order.entries()) {
      const position = i + 1;
      const slide = slot ? base.slides[slot[0]] : changed.get(position);
      if (!slide?.id) return getEditorQuiz(quizId);
      const numbering = slot?.[1] === undefined ? {} : { questionNumber: slot[1], questionCount: slot[2] };
      slides.push({ ...slide, position, ...numbering });
    }
    if (new Set(slides.map(s => s.id)).size !== slides.length) return getEditorQuiz(quizId);
    const { revision, slideCount, questionCount, roundCount } = change;
    quiz = { ...base, revision, slideCount, questionCount, roundCount, slides, scoringRounds: scoringRoundsFromSlides(slides, view.roundIds) };
  } else if ('slides' in view) quiz = view;
  else return null;
  if (key) views.set(quiz, key);
  return quiz;
}
