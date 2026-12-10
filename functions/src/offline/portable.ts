import { randomBytes } from 'node:crypto';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { canHideInfoSlide, canonicalOfflineJson, eventScoringEpoch, normalizeShowPreferences, normalizeSlideDesign, offlineEventLimits,
  parseQuizAsset, validOwnedMedia, validPortableDriveMedia, youtubeVideoId, type OfflineMediaKind, type PortableBackup, type PortableMedia } from '@filmovy-kviz/quiz-domain';
import { publicResultTemplate, displayAnswer } from '../live/publication.js';
import { freshIdentity, type AuthIdentity } from '../access/authorization.js';
import { portableDriveHash } from '../drive/media-read.js';
import { maxExternalBytes, partBytes } from '../media/external.js';
import { loadSnapshotClipAssets } from '../media/snapshot-clip-store.js';
import { resolveSnapshotClip } from '../media/snapshot-clips.js';
import { imageSourceUrl } from '../drive/images.js';
import { offlineDigest } from './signing.js';
import type { OfflineScope } from './activation.js';
import { manifestFromSource, offlineRecord, readOfflineSource, storedDigest, type OfflineSource } from './source.js';

export function portableAssetDelivery(asset: Record<string, unknown>) {
  const drive = asset.drive !== undefined || asset.storageBackend === 'drive' || String(asset.generation).startsWith('drive:');
  return { drive, missing: drive && Number(asset.size) > maxExternalBytes ? 'soubor je pro zálohu příliš velký' : undefined };
}

export function portablePin(asset: Record<string, unknown>) {
  return storedDigest([asset.quizId, asset.assetId, asset.generation, asset.status, asset.size, asset.kind,
    asset.contentType, asset.storageBackend, asset.drive, asset.sha256]);
}

/** Reuse the existing frozen-source + interval verifier for separate answer clips. */
export function answerClipSource(raw: Record<string, unknown>) {
  const clip = offlineRecord(raw.answerYoutubeClip);
  if (typeof clip.videoId !== 'string' || !/^[\w-]{11}$/u.test(clip.videoId)) return undefined;
  return { kind: 'video', isQuestion: true, position: raw.position, mediaSource: 'https://www.youtube.com/watch?v=' + clip.videoId,
    clipStartSeconds: clip.startSeconds, clipEndSeconds: clip.endSeconds };
}

function displayDesign(value: unknown) {
  const { backgroundImage, logoImage, ...style } = normalizeSlideDesign(value);
  void backgroundImage; void logoImage;
  return style;
}

interface SourceMedia { reference: string; kind: OfflineMediaKind; pin?: string }
export function portableSlides(source: OfflineSource, clips: Awaited<ReturnType<typeof loadSnapshotClipAssets>>) {
  const media: PortableMedia[] = [], sources: SourceMedia[] = [], bySource = new Map<string, number>();
  const privateMedia = new Set<number>();
  function add(value: unknown, kind: OfflineMediaKind, position: number, target: number[], answer = false) {
    if (!value || typeof value !== 'string') return;
    let index = bySource.get(value);
    if (index === undefined) {
      index = sources.length;
      bySource.set(value, index);
      sources.push({ reference: value, kind });
      media.push({ index, kind, positions: [] });
    }
    const item = media[index]!;
    if (!item.positions.includes(position)) item.positions.push(position);
    if (!target.includes(index)) target.push(index);
    if (answer) privateMedia.add(index);
  }
  const raw = new Map(source.rawRecords.filter(row => row.level === 'slide').map(row => [row.position, row.data]));
  const slides = source.slides.filter(s => !s.hidden || !canHideInfoSlide(s)).map(s => {
    const prompt: number[] = [], background: number[] = [], revealed: number[] = [];
    const original = raw.get(s.position)!;
    const resolved = resolveSnapshotClip(source.quizId, original, clips, 'portable');
    const converted = resolved !== original;
    const image = (value: unknown, target: number[]) => add(value, 'image', s.position, target, target === revealed);
    image(s.backgroundImage, background);
    image(s.design?.backgroundImage, background);
    image(s.design?.logoImage, background);
    image(s.questionImage, prompt);
    image(s.answerImage, revealed);
    image(s.answerDesign?.backgroundImage, revealed);
    image(s.answerDesign?.logoImage, revealed);
    if (['audio', 'music', 'video', 'youtube'].includes(s.kind)) {
      add(converted ? resolved.mediaSource : s.mediaSource, ['audio', 'music'].includes(s.kind) ? 'audio' : 'video', s.position, prompt);
    }
    for (const m of s.media) {
      if (converted && m.source === s.mediaSource) continue;
      const secret = m.role !== 'prompt' && m.role !== 'background';
      add(m.source, m.kind === 'audio' || m.kind === 'video' ? m.kind : 'image', s.position,
        secret ? revealed : m.role === 'background' ? background : prompt, secret);
    }
    const answer = answerClipSource(original);
    const answerVideo = answer && resolveSnapshotClip(source.quizId, answer, clips, 'portable').mediaSource;
    if (answerVideo) add(answerVideo, 'video', s.position, revealed, true);
    const legacyImage = (role: string) => s.media.find(m => m.role === role && m.kind === 'image')?.source;
    const questionImage = bySource.get(s.questionImage || legacyImage('prompt') || '');
    const answerImage = bySource.get(s.answerImage || legacyImage('answer') || '');
    const presentation = offlineRecord(original.presentation);
    const backdrop = bySource.get(s.design?.backgroundImage || s.backgroundImage || legacyImage('background') || '');
    const answerBackdrop = bySource.get(s.answerDesign?.backgroundImage ?? '');
    const logo = bySource.get(s.design?.logoImage ?? ''), answerLogo = bySource.get(s.answerDesign?.logoImage ?? '');
    return { kind: s.kind, presentation: {
        ...(typeof presentation.backgroundOverlay === 'number' ? { backgroundOverlay: presentation.backgroundOverlay } : {}),
        ...(typeof presentation.answerOverlay === 'number' ? { answerOverlay: presentation.answerOverlay } : {}),
        ...(typeof presentation.sourceQuestionNumber === 'string' ? { sourceQuestionNumber: presentation.sourceQuestionNumber } : {}),
      },
      ...(s.imageLayout ? { imageLayout: s.imageLayout } : {}),
      ...(s.questionCount ? { questionCount: s.questionCount } : {}),
      ...(s.backgroundOverlay == null ? {} : { backgroundOverlay: s.backgroundOverlay }),
      ...(questionImage === undefined ? {} : { questionImage }), ...(answerImage === undefined ? {} : { answerImage }),
      ...(typeof answerVideo === 'string' ? { answerVideo: bySource.get(answerVideo) } : {}),
      design: displayDesign(s.design), answerDesign: displayDesign(s.answerDesign),
      ...(backdrop === undefined ? {} : { backdrop }), ...(answerBackdrop === undefined ? {} : { answerBackdrop }),
      ...(logo === undefined ? {} : { logo }), ...(answerLogo === undefined ? {} : { answerLogo }),
      position: s.position, title: s.title, text: s.text, round: s.roundTitle ?? '', roundId: s.roundId ?? '',
      boundary: ['round','roundheader','round-header','section'].includes(s.kind.toLowerCase()),
      ...(s.questionNumber ? { questionNumber: s.questionNumber } : {}), question: s.isQuestion,
      recap: s.kind === 'recap', options: s.options, note: s.moderatorNote, answer: displayAnswer(s.correctAnswer, s.kind) ?? '',
      explanation: s.answerExplanation ?? '', start: converted ? 0 : s.clipStartSeconds ?? 0,
      end: converted ? Number(resolved.clipEndSeconds) : s.clipEndSeconds, prompt, background, revealed };
  });
  const cues: number[] = [], results = { interim: [] as number[], final: [] as number[] };
  const show = normalizeShowPreferences(source.event.showPreferences);
  if (show.audioEnabled) for (const cue of Object.values(show.cues)) add(cue, 'audio', 0, cues);
  function template(mode: 'interim' | 'final') {
    const { title, subtitle, design } = publicResultTemplate(source.snapshot, mode);
    for (const value of [design?.backgroundImage, design?.logoImage]) add(value, 'image', 0, results[mode]);
    return { title, subtitle, design: displayDesign(design), backdrop: bySource.get(design?.backgroundImage ?? ''), logo: bySource.get(design?.logoImage ?? '') };
  }
  const templates = { interim: template('interim'), final: template('final') };
  // A shared answer file must never leak through a prompt, theme or results background.
  for (const list of [...slides.flatMap(s => [s.prompt, s.background]), cues, results.interim, results.final]) {
    for (let i = list.length - 1; i >= 0; i--) if (privateMedia.has(list[i]!)) list.splice(i, 1);
  }
  return { slides, media, sources, cues, results, templates, show: { ...show, cues: {} } };
}

export async function preparePortable(eventId: string, expectedSnapshotId: string, auth: AuthIdentity, scope: OfflineScope): Promise<PortableBackup> {
  await freshIdentity(auth);
  const db = getFirestore(), exportId = randomBytes(32).toString('hex');
  const backup = await db.runTransaction(async tx => {
    const source = await readOfflineSource(tx, eventId, auth, true, true);
    if (source.snapshotId !== expectedSnapshotId) throw new HttpsError('aborted', 'Zamčený kvíz se změnil. Obnovte detail akce.');
    const raw = source.rawRecords.filter(row => row.level === 'slide').map(row => row.data);
    const answers = raw.flatMap(row => answerClipSource(row) ?? []);
    const clips = [...await loadSnapshotClipAssets(tx, db, source.quizId, raw),
      ...await loadSnapshotClipAssets(tx, db, source.quizId, answers)];
    const { sources, ...content } = portableSlides(source, clips);
    const refs = sources.flatMap(({ reference }) => {
      const parsed = parseQuizAsset(reference);
      return parsed?.quizId === source.quizId ? [db.doc(`quizzes/${source.quizId}/mediaAssets/${parsed.assetId}`)] : [];
    });
    const assets = new Map((refs.length ? await tx.getAll(...refs) : []).map(row => [row.id, row.data()]));
    for (const item of content.media) {
      const entry = sources[item.index]!, ref = entry.reference, parsed = parseQuizAsset(ref);
      if (parsed) {
        const asset = assets.get(parsed.assetId);
        if (parsed.quizId !== source.quizId || !asset || asset.quizId !== parsed.quizId || asset.assetId !== parsed.assetId
          || asset.status !== 'ready' || asset.kind !== item.kind) {
          item.missing = 'soubor není dostupný';
        } else {
          const { drive, missing } = portableAssetDelivery(asset);
          const valid = drive ? validPortableDriveMedia : validOwnedMedia;
          if (missing) item.missing = missing;
          else if (!valid(asset.kind, asset.contentType, asset.size)) item.missing = 'soubor není dostupný';
          else {
            item.size = Number(asset.size);
            if (drive && item.size > partBytes) {
              try { item.sha256 = portableDriveHash(asset, source.quizId); }
              catch { item.missing = 'soubor nemá platné ověření integrity'; }
            }
            if (!item.missing) entry.pin = portablePin(asset);
          }
        }
      } else if (youtubeVideoId(ref)) item.missing = 'YouTube bez převedeného souboru';
      else {
        try { imageSourceUrl(ref); } catch { item.missing = 'nepodporovaný nebo nezabezpečený odkaz'; }
      }
      if (item.missing) entry.reference = '';
    }
    const issuedAtMs = Date.now();
    // This seed is server-only. No expiring V1 grant or private media address goes to the file.
    const header = { exportId, sessionId: 'portable-' + exportId.slice(0, 40), issuedAtMs,
      expiresAtMs: issuedAtMs + offlineEventLimits.ttlMs };
    const manifest = manifestFromSource(source, header, [], scope);
    const { slides, assets: unused, ...seed } = manifest;
    void slides; void unused;
    const manifestSeed = JSON.parse(canonicalOfflineJson(seed)) as Record<string, unknown>;
    const record = { schemaVersion: 2, ...header, actorId: source.member.uid, membershipVersion: source.member.version,
      snapshotId: source.snapshotId, scoringEpoch: eventScoringEpoch(source.event.scoring), manifestSeed,
      manifestDigest: offlineDigest(canonicalOfflineJson(manifest)), structuralDigest: source.portableDigest, baselineDigest: source.baselineDigest,
      status: 'prepared', assets: [], mediaPins: [], sources: {} as Record<string, SourceMedia> };
    // Keep Firestore's 1 MiB document limit independent of URL count/length.
    let remaining = 850 * 1024 - Buffer.byteLength(canonicalOfflineJson(record));
    for (const [i, item] of sources.entries()) {
      if (!item.reference) continue;
      const bytes = Buffer.byteLength(JSON.stringify(item)) + 32;
      if (bytes > remaining) { content.media[i]!.missing = 'překročen limit seznamu médií'; continue; }
      record.sources[i] = item;
      remaining -= bytes;
    }
    tx.create(source.eventRef.collection('offlineExports').doc(exportId), { ...record, createdAt: Timestamp.now() });
    return { eventId, exportId, title: manifest.event.title, startsAt: manifest.event.startsAtMs, issuedAt: issuedAtMs,
      teams: source.teams.map(({ id, name }) => ({ id, name })), rounds: source.rounds, scores: source.baseScores, ...content };
  });
  await freshIdentity(auth);
  return backup;
}
