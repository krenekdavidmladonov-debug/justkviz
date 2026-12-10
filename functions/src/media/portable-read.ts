import { getFirestore } from 'firebase-admin/firestore';
import { parseQuizAsset, validOwnedMedia, validPortableDriveMedia } from '@filmovy-kviz/quiz-domain';
import { authorize, freshIdentity, type AuthIdentity } from '../access/authorization.js';
import { assertEventOperational } from '../events/guards.js';
import { readPortableDrivePart } from '../drive/media-read.js';
import { offlineId, offlineInput, offlinePermissions, offlineRecord, offlineUnavailable } from '../offline/source.js';
import { portableAssetDelivery, portablePin } from '../offline/portable.js';
import { ExternalMediaLimited, externalPart, maxExternalBytes, partBytes, validSignature, type MediaPart } from './external.js';
import { assetPath } from './model.js';
import { mediaBucket } from './storage.js';

export async function readPortableMedia(auth: AuthIdentity, query: unknown, environment: string,
  { drive: readDrive = readPortableDrivePart, external = externalPart, deadline = Infinity }:
    { drive?: typeof readPortableDrivePart; external?: typeof externalPart; deadline?: number } = {}): Promise<MediaPart> {
  const input = offlineInput(query, ['portable', 'eventId', 'index', 'offset', 'integrity']);
  const eventId = offlineId(input.eventId), exportId = offlineId(input.portable);
  const index = Number(offlineId(input.index)), offset = Number(offlineId(input.offset));
  if (!Number.isSafeInteger(index) || index < 0 || !Number.isSafeInteger(offset) || offset < 0 || offset >= maxExternalBytes || offset % partBytes) throw offlineUnavailable();
  const db = getFirestore(), eventRef = db.doc('events/' + eventId);
  async function check() {
    if (Date.now() >= deadline) throw offlineUnavailable();
    await freshIdentity(auth);
    return db.runTransaction(async tx => {
      const member = await authorize(auth, offlinePermissions, { kind: 'event', id: eventId }, tx);
      const [eventDoc, exportDoc] = await tx.getAll(eventRef, eventRef.collection('offlineExports').doc(exportId));
      const event = eventDoc!.data(), record = exportDoc!.data(), seed = offlineRecord(record?.manifestSeed);
      assertEventOperational(event);
      const assignment = offlineRecord(event.quizAssignment);
      if (record?.schemaVersion !== 2 || record.status !== 'prepared' || record.actorId !== member.uid || record.membershipVersion !== member.version
        || record.exportId !== exportId || seed.environment !== environment || offlineRecord(seed.event).id !== eventId
        || assignment.snapshotId !== record.snapshotId) throw offlineUnavailable();
      const snapshot = (await tx.get(db.doc('quizSnapshots/' + offlineId(record.snapshotId)))).data();
      if (!snapshot || snapshot.status !== 'ready' || snapshot.eventId !== eventId || snapshot.quizId !== assignment.quizId
        || snapshot.quizRevision !== assignment.quizRevision) throw offlineUnavailable();
      const entry = offlineRecord(offlineRecord(record.sources)[index]);
      if (typeof entry.reference !== 'string' || !entry.reference || typeof entry.kind !== 'string') throw offlineUnavailable();
      const parsed = parseQuizAsset(entry.reference);
      if (!parsed) return { reference: entry.reference, kind: entry.kind };
      if (parsed.quizId !== assignment.quizId) throw offlineUnavailable();
      const asset = (await tx.get(db.doc(`quizzes/${parsed.quizId}/mediaAssets/${parsed.assetId}`))).data();
      if (!asset || asset.status !== 'ready' || typeof asset.generation !== 'string' || portablePin(asset) !== entry.pin) throw offlineUnavailable();
      const { drive, missing } = portableAssetDelivery(asset);
      const valid = drive ? validPortableDriveMedia : validOwnedMedia;
      if (missing || !valid(asset.kind, asset.contentType, asset.size)) throw offlineUnavailable();
      // An older ZIP writer only checked ETag. Never give it unverified multipart bytes.
      if (drive && Number(asset.size) > partBytes && input.integrity !== 'sha256') throw offlineUnavailable();
      return { asset, parsed, drive, reference: entry.reference, kind: entry.kind };
    });
  }
  const { asset, parsed, drive, reference, kind } = await check();
  // Do not start a late download after the gateway has already returned.
  const remaining = deadline - Date.now() - 1000;
  if (remaining <= 0) throw offlineUnavailable();
  let part: MediaPart;
  if (asset && parsed) {
    const total = Number(asset.size), end = Math.min(offset + partBytes, total);
    if (end <= offset) throw offlineUnavailable();
    const bytes = drive
      ? await readDrive(asset, parsed.quizId, offset)
      : (await mediaBucket().file(assetPath(parsed.quizId, parsed.assetId), { generation: String(asset.generation) })
        .download({ start: offset, end: end - 1, decompress: false }))[0];
    const contentType = String(asset.contentType);
    if (bytes.length !== end - offset || (!offset && !validSignature(bytes, contentType))) throw offlineUnavailable();
    part = { bytes, contentType, total, etag: portablePin(asset) };
  } else {
    try { part = await external(reference, kind, offset, { timeoutMillis: remaining }); }
    catch (error) {
      // A revoked export must not disclose even the external source's status.
      if (error instanceof ExternalMediaLimited) await check();
      throw error;
    }
  }
  await check();
  return part;
}
