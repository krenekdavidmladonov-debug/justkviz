import type { QuizSummary } from '../quizzes/types';

export function dashboardDrafts(quizzes: readonly QuizSummary[], limit: number) {
  return quizzes.filter(quiz => quiz.status === 'draft' && quiz.disposition !== 'trash')
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).slice(0, limit);
}
