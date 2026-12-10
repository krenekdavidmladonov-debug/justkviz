import {
  calculateOfflineResults, finalModel, normalizeSlideDesign, quizAssetReference, resolveSlideDesign,
  type PortableBackup, type PortableTemplate, type PortableSlide, type PublicResultRow,
} from '@filmovy-kviz/quiz-domain';
import type { LiveControlSlide, LiveControlState, PublicLiveState } from '../live/types';
import { recapQuestionChoices } from '../live/livePresentation';

export type Archive = PortableBackup & { paths: (string | null)[] };
export const finale = finalModel((_, message) => new Error(message));
export function standings(data: Archive, scores: PortableBackup['scores']) {
  const rounds = [...data.rounds].sort((a, b) => a.position - b.position);
  const last = rounds.at(-1)!;
  const result = calculateOfflineResults(data, scores, last.id);
  const ranks = Object.fromEntries(result.rowTeamIds.map((id, i) => [id, result.rows[i]!.rank]));
  return { ...result, ranks, includedRounds: rounds, throughRoundId: last.id, roundNumber: rounds.length,
    missing: result.missing.map(cell => ({ ...cell, teamName: data.teams.find(t => t.id === cell.teamId)!.name,
      roundTitle: rounds.find(r => r.id === cell.roundId)!.title })),
    sourceFingerprint: '', sessionRevision: 0, publishedVersionId: null };
}

// The numeric index alone is never authority. The server removes shared answer
// assets from all prompt, background and result lists before exporting.
export function reference(data: Archive, allowed: number[], index?: number) {
  return index !== undefined && allowed.includes(index) && data.paths[index]
    ? quizAssetReference('justkviz', String(index).padStart(64, '0')) : undefined;
}
function design(data: Archive, allowed: number[], template: PortableTemplate) {
  return normalizeSlideDesign({ ...template.design, backgroundImage: reference(data, allowed, template.backdrop),
    logoImage: reference(data, allowed, template.logo) });
}

export function privateSlides(data: Archive): LiveControlSlide[] {
  return data.slides.map(s => ({
    id: String(s.position), position: s.position, kind: s.kind, title: s.title, text: s.text, options: s.options,
    isQuestion: s.question, questionNumber: s.questionNumber, questionCount: s.questionCount,
    roundId: s.roundId, roundTitle: s.round, roundNumber: data.rounds.find(r => r.id === s.roundId)?.position,
    presentation: s.presentation, imageLayout: s.imageLayout, backgroundOverlay: s.backgroundOverlay,
    design: design(data, s.background, s),
    answerDesign: design(data, s.revealed, { design: s.answerDesign, backdrop: s.answerBackdrop, logo: s.answerLogo }),
    questionImage: reference(data, s.prompt, s.questionImage), answerImage: reference(data, s.revealed, s.answerImage),
    correctAnswer: s.answer, moderatorNote: s.note, answerExplanation: s.explanation, media: [],
    mediaSource: reference(data, s.prompt, s.prompt.find(i => ['audio', 'video'].includes(data.media[i]!.kind))),
    clipStartSeconds: s.start, clipEndSeconds: s.end ?? undefined,
  }));
}

export function selected(data: Archive, slides: LiveControlSlide[], session: LiveControlState) {
  const current = slides.find(s => s.position === session.currentSlidePosition)!;
  const choices = current.kind === 'recap' ? recapQuestionChoices(current, slides) : [];
  const choice = choices.find(c => c.slide.position === session.recapQuestionPosition);
  const slide = choice?.slide ?? current;
  const raw: PortableSlide = data.slides.find(s => s.position === slide.position)!;
  const answerVideo = reference(data, raw.revealed, raw.answerVideo);
  const revealed = session.answerRevealed && slide.isQuestion && (session.presentationMode !== 'recap' || !!choice);
  return { current, choices, slide, raw, answerVideo, revealed };
}

function slideMode(kind: string): PublicLiveState['renderMode'] {
  if (['intro', 'round', 'roundheader', 'round-header', 'section'].includes(kind)) return 'roundIntro';
  return kind === 'agenda' || kind === 'rules' || kind === 'end' ? kind : 'question';
}

function prompt(slide: LiveControlSlide) {
  return { slideKind: slide.kind, title: slide.title, text: slide.text, options: slide.options,
    roundTitle: slide.roundTitle, questionNumber: slide.questionNumber, questionCount: slide.questionCount,
    imageLayout: slide.imageLayout, backgroundOverlay: slide.backgroundOverlay, design: slide.design,
    questionImage: slide.questionImage, renderMode: slideMode(slide.kind) };
}

/** Fresh public allowlist, including for the backdrop behind an interim table. */
export function project(data: Archive, slides: LiveControlSlide[], session: LiveControlState, rows: PublicResultRow[]): PublicLiveState {
  const { current, slide, answerVideo, revealed } = selected(data, slides, session);
  const { sessionId, quizTitle, status, currentSlidePosition: slidePosition, mediaCommand, mediaPlaybackState,
    mediaGeneration, introGeneration, revision, presentationMode, interimResults, finalReveal, showCue } = session;
  const base: PublicLiveState = { sessionId, quizTitle, status, slidePosition, mediaCommand, mediaPlaybackState,
    mediaGeneration, introGeneration, revision, presentationMode, answerRevealed: false,
    renderMode: 'question', options: [], media: [], presentation: {} };
  if (status !== 'active') return base;
  if (interimResults || finalReveal) {
    const mode = interimResults ? 'interim' : 'final';
    const template = data.templates?.[mode];
    return { ...base, showCue, title: template?.title, subtitle: template?.subtitle,
      design: template && design(data, data.results[mode], template),
      ...(interimResults ? { interimBackdrop: prompt(current), interimResults: { ...interimResults,
        rows: rows.slice(interimResults.page * 6, (interimResults.page + 1) * 6) } }
        : { finalReveal: finale.publicFinalPage(finalReveal!, rows) }) };
  }
  const clip = revealed && session.mediaPlaybackMode === 'answer' && answerVideo;
  return { ...base, ...prompt(slide), presentation: slide.presentation, roundNumber: slide.roundNumber,
    renderMode: presentationMode === 'recap' || revealed ? 'recap' : slideMode(slide.kind),
    ...(['video', 'youtube'].includes(slide.kind) || presentationMode === 'recap' ? { mediaSource: slide.mediaSource } : {}),
    clipStartSeconds: clip ? 0 : slide.clipStartSeconds, clipEndSeconds: clip ? undefined : slide.clipEndSeconds,
    ...(revealed ? { answerRevealed: true, revealedAnswer: slide.correctAnswer,
      answerImage: slide.answerImage, answerExplanation: slide.answerExplanation,
      recapQuestionPosition: session.recapQuestionPosition,
      design: resolveSlideDesign(undefined, undefined, slide.design, slide.answerDesign, true),
      ...(clip ? { mediaPlaybackMode: 'answer' as const, mediaSource: clip } : {}) } : {}) };
}
