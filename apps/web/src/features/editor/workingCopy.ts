import { buildSemanticQuizModel, type EditorAppearance, type SlideDesign, type ResultTemplates, type PrintTemplate } from '@filmovy-kviz/quiz-domain';
import type { EditorMutationResponse, EditorQuiz, EditorSlide } from './types';

export interface PendingEditorEntry {
  readonly draft: EditorSlide | null;
  readonly dirtySlide: boolean;
  readonly dirtyRound: boolean;
  readonly roundId?: string;
  readonly roundTitle: string;
  readonly pendingCreate: { readonly position: number; readonly semanticKey: string } | null;
}
export type EditorEntries = Readonly<Record<string, PendingEditorEntry>>;
export interface PendingMetadata {
  readonly title: string;
  readonly description: string;
  readonly appearance: EditorAppearance;
  readonly defaultDesign?: SlideDesign;
  readonly resultTemplates?: ResultTemplates;
  readonly printTemplate?: PrintTemplate;
}

export function overlayEntries(quiz: EditorQuiz, entries: EditorEntries): EditorQuiz {
  const changes = Object.values(entries);
  if (!changes.length) return quiz;
  const slides = applyChanges(quiz, changes);
  return { ...quiz, slides, slideCount: slides.length, questionCount: slides.filter(slide => slide.isQuestion).length };
}

function applyChanges(quiz: EditorQuiz, changes: readonly PendingEditorEntry[]) {
  let slides = [...quiz.slides];
  for (const { draft, dirtySlide, pendingCreate, dirtyRound, roundId, roundTitle } of changes) {
    // A round rename compares headings against the state before this entry.
    const round = dirtyRound && roundId !== undefined
      ? buildSemanticQuizModel({ ...quiz, slides }).rounds.find(item => item.id === roundId) : undefined;
    if (dirtySlide && draft) {
      const position = draft.position - 1;
      const index = slides[position]?.id === draft.id ? position : slides.findIndex(slide => slide.id === draft.id);
      if (index >= 0) slides[index] = draft;
      else if (pendingCreate) {
        slides = slides.map(slide => slide.position >= pendingCreate.position ? { ...slide, position: slide.position + 1 } : slide);
        slides.splice(pendingCreate.position - 1, 0, { ...draft, position: pendingCreate.position });
      }
    }
    if (dirtyRound && roundId !== undefined) {
      slides = slides.map(slide => {
        if (slide.roundId !== roundId) return slide;
        const heading = slide.id === round?.settingsSlide?.id || slide.kind === 'recap';
        const rename = heading && !slide.customRoundHeading && (!slide.title || slide.title === round?.title);
        return { ...slide, roundTitle, ...(rename ? { title: roundTitle } : {}) };
      });
    }
  }
  return slides.sort((a, b) => a.position - b.position);
}

interface SaveOperations {
  readonly signal?: AbortSignal;
  updateSlide(quizId: string, revision: number, slide: EditorSlide): Promise<EditorMutationResponse>;
  createSlide(quizId: string, revision: number, position: number, slide: EditorSlide, scope?: 'quiz' | 'first-round', roundId?: string): Promise<EditorMutationResponse>;
  updateRound(quizId: string, revision: number, roundId: string, title: string): Promise<EditorMutationResponse>;
  updateMetadata(quizId: string, revision: number, title: string, description: string, appearance: EditorAppearance, defaultDesign?: SlideDesign, resultTemplates?: ResultTemplates, printTemplate?: PrintTemplate): Promise<EditorMutationResponse>;
}

/** Acknowledge each revision separately: a later failure must not resend earlier writes. */
export async function saveEditorEntries(base: EditorQuiz, pending: EditorEntries, metadata: PendingMetadata | null, operations: SaveOperations) {
  let quiz = base;
  const remaining = { ...pending };
  const created: Record<string, string> = {};
  let metadataPending = metadata !== null;
  const applied: PendingEditorEntry[] = [];
  let error: unknown = null;
  try {
    for (const [key, original] of Object.entries(pending)) {
      let entry = original;
      if (entry.dirtySlide && entry.draft !== null) {
        const roundId = entry.pendingCreate?.semanticKey.startsWith('round:') ? entry.roundId : entry.draft.roundId;
        const scope = entry.pendingCreate?.semanticKey.startsWith('system:') ? 'quiz'
          : entry.draft.isQuestion && !roundId && quiz.roundCount === 0 ? 'first-round' : undefined;
        operations.signal?.throwIfAborted();
        const result = entry.pendingCreate === null
          ? await operations.updateSlide(quiz.id, quiz.revision, entry.draft)
          : await operations.createSlide(quiz.id, quiz.revision, entry.pendingCreate.position, entry.draft, scope, roundId);
        const slide = { ...entry.draft, id: result.selectedSlideId ?? entry.draft.id };
        applied.push({ ...entry, draft: slide, dirtyRound: false });
        quiz = { ...quiz, ...result, id: quiz.id };
        if (entry.pendingCreate !== null) created[key] = slide.id;
        entry = { ...entry, draft: slide, dirtySlide: false, pendingCreate: null };
        remaining[key] = entry;
      }
      if (entry.dirtyRound && entry.roundId !== undefined) {
        operations.signal?.throwIfAborted();
        const result = await operations.updateRound(quiz.id, quiz.revision, entry.roundId, entry.roundTitle.trim());
        applied.push(entry);
        quiz = { ...quiz, ...result, id: quiz.id };
        entry = { ...entry, dirtyRound: false }; remaining[key] = entry;
      }
      if (!entry.dirtySlide && !entry.dirtyRound) delete remaining[key];
    }
    if (metadata !== null) {
      operations.signal?.throwIfAborted();
      const result = await operations.updateMetadata(quiz.id, quiz.revision, metadata.title.trim(), metadata.description, metadata.appearance, metadata.defaultDesign, metadata.resultTemplates, metadata.printTemplate);
      quiz = { ...quiz, ...result, title: metadata.title.trim(), description: metadata.description, defaultAppearance: metadata.appearance, ...(metadata.defaultDesign === undefined ? {} : { defaultDesign: metadata.defaultDesign }), ...(metadata.resultTemplates === undefined ? {} : { resultTemplates: metadata.resultTemplates }), ...(metadata.printTemplate === undefined ? {} : { printTemplate: metadata.printTemplate }) };
      metadataPending = false;
    }
  } catch (failure) {
    error = failure;
  }
  // Apply only confirmed edits, in order, and keep the server's counts even after a partial save.
  if (applied.length) quiz = { ...quiz, slides: applyChanges(base, applied) };
  const acknowledged = applied.length + Number(metadata !== null && !metadataPending);
  return { quiz, remaining, metadataPending, created, acknowledged, error };
}
