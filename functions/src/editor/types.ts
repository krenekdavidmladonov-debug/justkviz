import type { AnswerYoutubeClip, EditorSlide } from '@filmovy-kviz/quiz-domain';

export { editableSlideKinds as editorSlideKinds } from '@filmovy-kviz/quiz-domain';
export type {
  EditableSlideKind as EditorSlideKind, EditorMedia as EditorMediaInput, EditorPresentation as EditorPresentationInput,
  EditorMediaKind, EditorMediaRole, EditorMutationResponse as EditorQuizMutationResponse,
} from '@filmovy-kviz/quiz-domain';

export interface EditorSlideInput extends Pick<EditorSlide,
  | 'kind' | 'title' | 'text' | 'moderatorNote' | 'options' | 'correctAnswer' | 'media' | 'presentation'
  | 'backgroundImage' | 'questionImage' | 'answerImage' | 'backgroundOverlay' | 'clipStartSeconds' | 'clipEndSeconds'
  | 'resetAppearance' | 'hidden' | 'automaticAgenda' | 'design' | 'answerDesign' | 'authoringStatus'
  | 'answerMode' | 'imageLayout' | 'answerExplanation'
> {
  readonly answerYoutubeClip?: AnswerYoutubeClip | null;
  readonly mediaSource?: string;
}
