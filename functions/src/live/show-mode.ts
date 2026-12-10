import { parseInterimBackdrop, type InterimBackdrop } from '@filmovy-kviz/quiz-domain';
import { buildPublicSessionState } from './publication.js';
import { applyLiveSessionAction } from './session-machine.js';
import { displayAnswer } from './publication.js';
import type { InterimReturn, PrivateLiveSession, PrivateSlide } from './types.js';

export function parseInterimReturn(value: unknown): InterimReturn {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid interim return.');
  const d = value as Record<string, unknown>;
  const id = (entry: unknown) => typeof entry === 'string' && entry.length > 0 && entry.length <= 1500 && !entry.includes('/');
  if (Object.keys(d).some(k => !['snapshotId', 'slideId', 'slidePosition', 'presentationMode', 'answerRevealed', 'recapQuestionId', 'recapQuestionPosition', 'capturedRevision'].includes(k))
    || !id(d.snapshotId) || !id(d.slideId) || !Number.isSafeInteger(d.slidePosition) || (d.slidePosition as number) < 1
    || !Number.isSafeInteger(d.capturedRevision) || (d.capturedRevision as number) < 0 || typeof d.answerRevealed !== 'boolean'
    || (d.presentationMode !== 'slide' && d.presentationMode !== 'recap')
    || ((d.recapQuestionId === undefined) !== (d.recapQuestionPosition === undefined))
    || (d.recapQuestionId !== undefined && (!id(d.recapQuestionId) || d.presentationMode !== 'recap' || !Number.isSafeInteger(d.recapQuestionPosition) || (d.recapQuestionPosition as number) < 1))) throw new Error('Invalid interim return.');
  return d as unknown as InterimReturn;
}

export function captureInterimReturn(session: PrivateLiveSession, slide: PrivateSlide): InterimReturn {
  if (!session.snapshotId) throw new Error('An event snapshot is required.');
  return { snapshotId: session.snapshotId, slideId: slide.id, slidePosition: slide.position,
    presentationMode: session.presentationMode, answerRevealed: session.answerRevealed,
    ...(session.recapQuestionId === undefined ? {} : { recapQuestionId: session.recapQuestionId }),
    ...(session.recapQuestionPosition === undefined ? {} : { recapQuestionPosition: session.recapQuestionPosition }), capturedRevision: session.revision };
}
export function staticInterimBackdrop(session: PrivateLiveSession, slide: PrivateSlide): InterimBackdrop {
  const publicSlide = buildPublicSessionState({ ...session, answerRevealed: false, presentationMode: 'slide', mediaCommand: 'idle', mediaPlaybackState: 'idle' }, slide);
  const keys = ['renderMode', 'slideKind', 'title', 'text', 'options', 'roundTitle', 'questionNumber', 'questionCount', 'design', 'backgroundImage', 'questionImage', 'backgroundOverlay', 'imageLayout'] as const;
  const result: Record<string, unknown> = { renderMode: publicSlide.renderMode, slideKind: publicSlide.slideKind ?? slide.kind, title: publicSlide.title ?? '', text: publicSlide.text ?? '' };
  for (const key of keys) if (publicSlide[key] !== undefined) result[key] = publicSlide[key];
  return parseInterimBackdrop(result);
}
export function restoreInterimReturn(session: PrivateLiveSession, slide: PrivateSlide, selected: PrivateSlide | undefined, allowAnswers: boolean, uid: string, now: unknown) {
  const { interimResults, interimReturn: intent, showCue, ...clean } = session;
  void interimResults; void showCue;
  let updated = applyLiveSessionAction(clean, { type: 'go-to-slide', position: slide.position, slideId: slide.id }, session.revision, uid, now, slide);
  const valid = !!intent && intent.snapshotId === session.snapshotId && intent.slidePosition === slide.position && intent.slideId === slide.id
    && intent.capturedRevision <= session.revision;
  if (!valid) return { session: updated, slide, restored: !intent };
  if (intent.presentationMode === 'recap' && intent.recapQuestionId !== undefined) {
    if (!intent.answerRevealed || !allowAnswers || !selected || slide.kind.toLowerCase() !== 'recap' || !selected.isQuestion
      || selected.id !== intent.recapQuestionId || selected.position !== intent.recapQuestionPosition || selected.position >= slide.position
      || (slide.roundId !== undefined && selected.roundId !== slide.roundId) || displayAnswer(selected.correctAnswer, selected.kind) === undefined)
      return { session: updated, slide, restored: false };
    updated = { ...updated, presentationMode: 'recap', answerRevealed: true, recapQuestionId: selected.id, recapQuestionPosition: selected.position };
    return { session: updated, slide: selected, restored: true };
  }
  if (intent.answerRevealed) {
    if (!allowAnswers || !slide.isQuestion || displayAnswer(slide.correctAnswer, slide.kind) === undefined) return { session: updated, slide, restored: false };
    updated = { ...updated, answerRevealed: true };
  }
  return { session: updated, slide, restored: true };
}
export { makeShowCue, attachResultMovement } from '@filmovy-kviz/quiz-domain';
