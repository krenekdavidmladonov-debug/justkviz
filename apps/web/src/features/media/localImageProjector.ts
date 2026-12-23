import { localImageBackupLimits, type LocalImageAuthority, type LocalImageRole } from '@filmovy-kviz/quiz-domain';
import { verifyImageBlob } from '../events/localImageBackup';
import { readImageAuthority, requestLocalImage, renewLocalImage } from '../live/localImageRelay';
import { readPublicLiveStateFromServer } from '../live/liveRepository';
import { localMediaBackupSupported, readLocalProjectorMediaAuthority, type LocalProjectorMediaAuthority } from '../live/localMediaBackupAuthority';
import { requestLocalProjectorMedia } from '../live/localMediaBackupRelay';
import type { PublicLiveState } from '../live/types';
import type { ImageTiming } from '../presentation/mediaTiming';
import { buildSlideRenderModel } from '../presentation/model';
import { quizMediaReadFailure, readQuizMediaBlob } from './mediaApi';

export type ProjectorImageAuthority = LocalProjectorMediaAuthority | LocalImageAuthority;
export type ProjectorImagePilot = { state: PublicLiveState } & (
  | { kind: 'legacy'; role: 'question-image' }
  | { kind: 'multi-image'; role: LocalImageRole }
);

function visibleSource(state: PublicLiveState, role: LocalImageRole): string | undefined {
  if (state.presentationMode === 'recap' && (!state.answerRevealed || state.recapQuestionPosition === undefined)) return;
  const model = buildSlideRenderModel({
    kind: state.slideKind ?? 'legacy', title: state.title ?? '', text: state.text ?? '', options: state.options,
    media: state.media, presentation: state.presentation, design: state.design, backgroundImage: state.backgroundImage,
    questionImage: state.questionImage, answerImage: state.answerImage, revealedAnswer: state.revealedAnswer,
  }, state.renderMode);
  if (role === 'question-image') return model.contentKind === 'image' ? model.questionImage : undefined;
  if (role === 'background-image') return model.backgroundImage;
  if (role === 'logo-image') return model.design.showLogo !== false ? model.design.logoImage : undefined;
  return state.answerRevealed && state.renderMode === 'recap' && state.revealedAnswer !== undefined ? model.answerImage : undefined;
}

function eligible({ state, kind, role }: ProjectorImagePilot, reference: string): boolean {
  return localMediaBackupSupported() && window.opener !== null && state.status === 'active'
    && !state.interimResults && !state.finalReveal && !state.interimBackdrop && !state.showCue
    && (kind === 'legacy'
      ? state.renderMode === 'question' && state.presentationMode === 'slide' && state.slideKind === 'image'
        && state.questionImage === reference && !state.answerRevealed && state.revealedAnswer === undefined
      : new URLSearchParams(location.search).get('imageBackup') === '3' && visibleSource(state, role) === reference);
}

export function selectProjectorImage(state: PublicLiveState, reference: string, role: LocalImageRole): ProjectorImagePilot | undefined {
  const pilot: ProjectorImagePilot = { state, kind: 'multi-image', role };
  if (eligible(pilot, reference)) return pilot;
  if (role === 'question-image' && typeof window !== 'undefined' && new URLSearchParams(location.search).get('backupPilot') === '1') {
    const legacy: ProjectorImagePilot = { state, kind: 'legacy', role };
    if (eligible(legacy, reference)) return legacy;
  }
}

function binding(authority: ProjectorImageAuthority): string {
  return JSON.stringify([authority.schemaVersion, authority.sessionId, authority.revision, authority.slidePosition,
    authority.mediaGeneration, authority.eventId, authority.snapshotId, authority.quizRevision,
    authority.validUntilMs, authority.media]);
}

async function freshAuthority(pilot: ProjectorImagePilot, reference: string, signal: AbortSignal) {
  const { state, role, kind } = pilot;
  signal.throwIfAborted();
  if (!navigator.onLine || !eligible(pilot, reference)) throw new Error('Local media unavailable.');
  const current = await readPublicLiveStateFromServer(state.sessionId);
  signal.throwIfAborted();
  if (!current || current.status !== 'active' || current.sessionId !== state.sessionId || current.revision !== state.revision
    || current.slidePosition !== state.slidePosition || current.mediaGeneration !== state.mediaGeneration
    || current.renderMode !== state.renderMode || current.presentationMode !== state.presentationMode
    || current.answerRevealed !== state.answerRevealed) throw new Error('Projector authority changed.');
  if (kind === 'legacy' ? current.questionImage !== reference
    : current.recapQuestionPosition !== state.recapQuestionPosition || visibleSource(current, role) !== reference) {
    throw new Error('Projector authority changed.');
  }
  const authority = kind === 'legacy'
    ? await readLocalProjectorMediaAuthority(state, reference, signal)
    : await readImageAuthority(state, reference, role, signal);
  signal.throwIfAborted();
  if (authority.sessionId !== state.sessionId || authority.revision !== state.revision
    || authority.slidePosition !== state.slidePosition || authority.mediaGeneration !== state.mediaGeneration
    || authority.media.reference !== reference || authority.media.role !== role
    || authority.expiresAtMs <= Date.now() || authority.expiresAtMs > Date.now() + 5_000
    || authority.validUntilMs <= Date.now()) throw new Error('Local media authority expired.');
  return authority;
}

async function verifiedImage(authority: ProjectorImageAuthority, signal: AbortSignal): Promise<Blob> {
  if (authority.schemaVersion === 3) {
    const blob = await requestLocalImage(authority, signal);
    await verifyImageBlob(blob, authority.media, signal, false);
    return blob;
  }
  const blob = await requestLocalProjectorMedia(authority, signal);
  if (blob.type !== 'image/png' || blob.size !== authority.media.size || blob.size > 1024 * 1024) throw new Error('Invalid local image.');
  const bytes = await blob.arrayBuffer();
  const signature = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 8));
  if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => signature[index] === byte)) throw new Error('Invalid local image.');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  signal.throwIfAborted();
  if (Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('') !== authority.media.sha256) throw new Error('Invalid local image.');
  return blob;
}

const activeImages = new Map<symbol, { epoch: string; pixels: number }>();
function reserve(authority: LocalImageAuthority) {
  const epoch = JSON.stringify([authority.sessionId, authority.revision, authority.slidePosition, authority.mediaGeneration]);
  const pixels = authority.media.width * authority.media.height;
  const current = [...activeImages.values()].filter(entry => entry.epoch === epoch);
  if (current.length >= 4 || current.reduce((sum, entry) => sum + entry.pixels, pixels) > localImageBackupLimits.framePixels) {
    throw new Error('Překročený rozpočet obrázků.');
  }
  const key = Symbol();
  activeImages.set(key, { epoch, pixels });
  return () => activeImages.delete(key);
}

/** Local bytes bypass the shared media cache and keep a short, actively renewed authority lease. */
export function watchProjectorImage(options: {
  pilot: ProjectorImagePilot; reference: string; signal: AbortSignal;
  onImage: (blob: Blob, source: 'online' | 'local', authority?: ProjectorImageAuthority) => void;
  onFailure: (error: unknown) => void;
  onTiming?: ((stage: ImageTiming) => void) | undefined;
}): void {
  const { pilot, reference, signal, onImage, onFailure, onTiming } = options;
  const gateway = new AbortController(), local = new AbortController();
  let selected: 'online' | 'local' | undefined;
  let terminal = false, started = false, gatewayFailed = false;
  let localFailure: unknown;
  let release: (() => void) | undefined;
  let renewTimer: number | undefined, expiryTimer: number | undefined;
  const stopLocal = () => {
    local.abort();
    release?.();
    release = undefined;
    window.clearTimeout(renewTimer);
    window.clearTimeout(expiryTimer);
  };
  const fail = (error: unknown) => {
    if (signal.aborted || terminal) return;
    terminal = true; stopLocal(); onFailure(error);
  };
  const localSignal = AbortSignal.any([signal, local.signal]);
  // Both the server and the operator must confirm the same source on every renewal.
  async function loadLocal(timeoutMs: number, previous?: ProjectorImageAuthority) {
    const bounded = AbortSignal.any([localSignal, AbortSignal.timeout(timeoutMs)]);
    const first = await freshAuthority(pilot, reference, bounded);
    if (previous && binding(first) !== binding(previous)) throw new Error('Local authority changed.');
    let blob: Blob | undefined;
    if (previous && first.schemaVersion === 3) await renewLocalImage(first, bounded);
    else blob = await verifiedImage(first, bounded);
    const confirmed = await freshAuthority(pilot, reference, bounded);
    bounded.throwIfAborted();
    if (binding(first) !== binding(confirmed)) throw new Error('Local authority changed.');
    if (first.expiresAtMs <= Date.now()) throw new Error('Local authority expired.');
    if (!previous && blob) {
      if (terminal || selected) return;
      if (confirmed.schemaVersion === 3) release = reserve(confirmed);
      selected = 'local';
      onImage(blob, 'local', confirmed);
    }
    if (terminal || localSignal.aborted) return;
    window.clearTimeout(expiryTimer);
    const remaining = Math.min(confirmed.expiresAtMs, confirmed.validUntilMs) - Date.now();
    const expire = () => fail(new Error('Local authority expired.'));
    if (remaining <= 0) return expire();
    expiryTimer = window.setTimeout(expire, remaining);
    renewTimer = window.setTimeout(() => {
      void loadLocal(Math.min(remaining, 2_000), confirmed).catch(fail);
    }, Math.min(2_000, Math.max(1, remaining / 2)));
  }
  const startLocal = () => {
    if (started || terminal || selected || signal.aborted) return;
    started = true;
    // Cold workers can start sequentially. Each individual authority still expires after five seconds.
    void loadLocal(pilot.kind === 'legacy' ? 5_000 : 10_000).catch((error: unknown) => {
      if (localSignal.aborted || selected === 'online') return;
      localFailure = error;
      if (gatewayFailed) fail(error);
    });
  };
  const slow = window.setTimeout(startLocal, 1500);
  const timeout = window.setTimeout(() => {
    gateway.abort();
    if (!selected) fail(new Error('Media request timed out.'));
  }, 15_000);
  signal.addEventListener('abort', () => {
    gateway.abort(); stopLocal(); window.clearTimeout(slow); window.clearTimeout(timeout);
  }, { once: true });
  void readQuizMediaBlob(reference, AbortSignal.any([signal, gateway.signal]), pilot.state.sessionId, undefined, onTiming)
    .then(blob => {
      window.clearTimeout(slow); window.clearTimeout(timeout);
      if (signal.aborted || terminal || selected === 'local') return;
      selected = 'online'; stopLocal(); onImage(blob, 'online');
    }).catch((error: unknown) => {
      window.clearTimeout(slow);
      if (signal.aborted || gateway.signal.aborted) return;
      const reason = quizMediaReadFailure(error);
      if (navigator.onLine && ['network-error', 'gateway-unavailable'].includes(reason)) {
        gatewayFailed = true;
        if (localFailure) fail(localFailure); else startLocal();
      } else fail(error); // Includes denial, ambiguous 404, malformed bytes and unknown errors.
    });
}
