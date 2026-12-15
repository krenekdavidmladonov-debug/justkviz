import { useContext, useEffect, useMemo } from 'react';
import { canHideInfoSlide, isSafeHttpUrl, parseQuizAsset, resolveLegacySlideAppearance, resolveSlideDesign, type EditorQuiz, type EditorSlide } from '@filmovy-kviz/quiz-domain';
import { readQuizMediaBlob } from './mediaApi';
import { quizMediaBlobCache } from './mediaBlobCache';
import { SnapshotMediaContext } from './SnapshotMediaContext';
import type { LiveControlSlide } from '../live/types';

/** Only prompt images from private editor/moderator state, never clips or answer fields. */
function adjacentReferences(quizId: string, allSlides: readonly (EditorSlide | LiveControlSlide)[], currentSlideId: string, quiz?: EditorQuiz): readonly string[] {
  const slides = allSlides.filter(slide => !(slide.hidden === true && canHideInfoSlide(slide))).sort((a, b) => a.position - b.position);
  const index = slides.findIndex(slide => slide.id === currentSlideId);
  if (index < 0) return [];
  const scope = quiz?.slides ?? slides;
  const references = (slide: EditorSlide | LiveControlSlide) => {
    const round = scope.find(item => item.roundId === slide.roundId && ['round', 'roundheader', 'round-header', 'section'].includes(item.kind))
      ?? scope.find(item => item.roundId === slide.roundId && item.kind === 'intro' && !item.isQuestion);
    const design = resolveSlideDesign(quiz?.defaultDesign, round?.design, slide.design);
    const background = design.backgroundImage ?? (quiz ? resolveLegacySlideAppearance(quiz.defaultAppearance, slide).backgroundImage : slide.backgroundImage);
    return [slide.questionImage, background, design.showLogo === false ? undefined : design.logoImage]
      .filter((ref): ref is string => typeof ref === 'string' && ref !== '' && (isSafeHttpUrl(ref) || parseQuizAsset(ref)?.quizId === quizId));
  };
  // Give each direction a slot before loading a second image from one slide.
  const current = new Set(references(slides[index]!));
  const neighbours = [slides[index + 1], slides[index - 1], slides[index + 2], slides[index - 2]]
    .filter(slide => slide !== undefined)
    .map(slide => references(slide).filter(reference => !current.has(reference)));
  const result = new Set<string>();
  for (let image = 0; image < 2; image++) {
    for (const candidates of neighbours) {
      const reference = candidates[image];
      if (reference) result.add(reference);
      if (result.size === 2) return [...result];
    }
  }
  return [...result];
}

export function nextPrivateMediaReferences(quiz: EditorQuiz, currentSlideId: string): readonly string[] {
  return adjacentReferences(quiz.id, quiz.slides, currentSlideId, quiz);
}

/** Private moderator only; never called by public/projector clients. */
export function nextPrivateLiveMediaReferences(quizId: string, slides: readonly LiveControlSlide[], currentSlideId: string): readonly string[] {
  return adjacentReferences(quizId, slides, currentSlideId);
}

/** Use the same browser image cache as AssetImage, without requiring cross-origin fetch access. */
function preloadHttpImage(reference: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const finish = (error?: Error) => {
      image.onload = null; image.onerror = null; signal.removeEventListener('abort', cancel);
      if (error) { image.removeAttribute('src'); reject(error); } else resolve();
    };
    const cancel = () => finish(new DOMException('Image preload aborted', 'AbortError'));
    if (signal.aborted) { cancel(); return; }
    image.onload = () => finish();
    image.onerror = () => finish(new Error('Image preload failed'));
    signal.addEventListener('abort', cancel, { once: true });
    image.src = reference;
  });
}

/** Private editor/rehearsal only. */
export function usePrivateMediaPrefetch(quiz: EditorQuiz | null, currentSlideId: string | undefined, enabled: boolean, accessKey: string): void {
  const references = useMemo(() => enabled && quiz && currentSlideId ? nextPrivateMediaReferences(quiz, currentSlideId) : [],
    [enabled, quiz, currentSlideId]);
  usePrivateMediaReferencesPrefetch(references, enabled, accessKey);
}

function schedulePrefetch(references: string, delay: number, read: (reference: string, signal: AbortSignal) => Promise<unknown>) {
  const abort = new AbortController();
  const timer = window.setTimeout(() => {
    void (async () => {
      await quizMediaBlobCache.waitForPendingReads();
      for (const reference of references.split('\n')) {
        if (abort.signal.aborted) return;
        const request = new AbortController();
        const cancel = () => request.abort();
        abort.signal.addEventListener('abort', cancel, { once: true });
        const timeout = window.setTimeout(cancel, 15000);
        try { await read(reference, request.signal); }
        catch { /* Speculative failures must not interrupt visible reads. */ }
        finally { window.clearTimeout(timeout); abort.signal.removeEventListener('abort', cancel); }
      }
    })();
  }, delay);
  return () => { window.clearTimeout(timer); abort.abort(); };
}

/** At most two prompt images, fetched sequentially after visible reads settle. */
export function usePrivateMediaReferencesPrefetch(candidates: readonly string[], enabled: boolean, accessKey: string): void {
  const snapshotId = useContext(SnapshotMediaContext);
  const references = [...new Set(candidates)].slice(0, 2).join('\n');
  useEffect(() => {
    if (!enabled || !references) return;
    return schedulePrefetch(references, 900, (reference, signal) => isSafeHttpUrl(reference)
      ? preloadHttpImage(reference, signal) : readQuizMediaBlob(reference, signal, undefined, snapshotId));
  }, [accessKey, enabled, references, snapshotId]);
}

/** Inputs must come exclusively from the server's bounded public prompt allowlist. */
export function usePublicMediaPrefetch(sessionId: string | undefined, references: readonly string[], enabled: boolean): void {
  const candidates = [...new Set(references)].slice(0, 9).join('\n');
  useEffect(() => {
    if (!enabled || !sessionId || !candidates) return;
    return schedulePrefetch(candidates, 300, (reference, signal) => readQuizMediaBlob(reference, signal, sessionId));
  }, [sessionId, candidates, enabled]);
}
