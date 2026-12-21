import { validateQuestion, type EditorSlide } from '@filmovy-kviz/quiz-domain';
export { correctOptionIndex, hasBlockingIssues, hasSaveBlockingIssues, validateQuestion } from '@filmovy-kviz/quiz-domain';

// The form, readiness summary and outline render the same immutable slide.
const issueCache = new WeakMap<EditorSlide, ReturnType<typeof validateQuestion>>();
export function questionIssues(slide: EditorSlide) {
  let issues = issueCache.get(slide);
  if (!issues) { issues = validateQuestion(slide); issueCache.set(slide, issues); }
  return issues;
}
