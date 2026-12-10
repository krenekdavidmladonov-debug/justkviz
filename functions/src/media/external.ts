import { portableFileBytes, portablePartBytes } from '@filmovy-kviz/quiz-domain';
import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { createHash } from 'node:crypto';
import { imageSourceUrl, publicImageAddress, type ImageFetchTransport } from '../drive/images.js';
import { mediaSignature } from './model.js';

// Leave headroom below the HTTP gateway response limit, even for long recordings.
export const partBytes = portablePartBytes;
export const maxExternalBytes = portableFileBytes;
export interface MediaPart { bytes: Buffer; total: number; contentType: string; etag: string }
const unavailable = () => new Error('MEDIA_UNAVAILABLE');

// Only these normalized hints may cross the gateway. Never forward provider headers or bodies.
export class ExternalMediaLimited extends Error {
  readonly retryAfter: number | 'default' | 'stop';

  constructor(readonly status: 429 | 503, header?: string) {
    super('EXTERNAL_MEDIA_LIMITED');
    const value = header?.trim() ?? '';
    const seconds = /^\d+$/u.test(value) ? Number(value)
      : value.endsWith(' GMT') ? Math.ceil((Date.parse(value) - Date.now()) / 1000) : NaN;
    this.retryAfter = seconds > 15 ? 'stop' : seconds >= 0 ? seconds : 'default';
  }
}

function downloadUrl(source: string) {
  const url = imageSourceUrl(source);
  // Public share links only. Private Drive assets always go through readDriveAsset.
  if (['drive.google.com', 'docs.google.com'].includes(url.hostname)) {
    const id = /^\/file\/d\/([\w-]+)(?:\/|$)/u.exec(url.pathname)?.[1] ?? url.searchParams.get('id');
    if (id && /^[\w-]{5,200}$/u.test(id)) {
      const target = new URL('https://drive.google.com/uc');
      target.searchParams.set('export', 'download'); target.searchParams.set('id', id);
      const key = url.searchParams.get('resourcekey');
      if (key) target.searchParams.set('resourcekey', key);
      return target;
    }
  }
  return url;
}

export function validSignature(bytes: Buffer, type: string) {
  if (type === 'image/gif') return ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6));
  if (type === 'audio/ogg' || type === 'video/ogg') return bytes.toString('ascii', 0, 4) === 'OggS';
  if (type === 'video/webm' || type === 'audio/webm') return bytes.subarray(0, 4).toString('hex') === '1a45dfa3';
  if (type === 'audio/mp4') return bytes.toString('ascii', 4, 8) === 'ftyp';
  return mediaSignature(bytes, type);
}

/** Only server-stored sources. TLS uses the original name, the socket uses exactly the validated address. */
export async function externalPart(source: string, kind: string, offset: number, transport: ImageFetchTransport = {}): Promise<MediaPart> {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= maxExternalBytes || offset % partBytes) throw unavailable();
  const resolve = transport.resolve ?? (async host => (await lookup(host, { all: true, family: 4 })).map(item => item.address));
  const send = transport.request ?? request;
  const deadline = Date.now() + Math.min(transport.timeoutMillis ?? Infinity, 30_000);
  let url = downloadUrl(source);
  for (let hop = 0; hop <= 3; hop++) {
    let timer: NodeJS.Timeout | undefined;
    const addresses = await Promise.race([resolve(url.hostname), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(unavailable()), Math.max(1, deadline - Date.now()));
    })]).finally(() => clearTimeout(timer));
    if (!addresses.length || addresses.some(ip => !publicImageAddress(ip) || ip === '168.63.129.16') || Date.now() >= deadline) throw unavailable();
    const part = await new Promise<MediaPart | URL>((accept, reject) => {
      const fail = () => reject(unavailable());
      const req = send(url, { agent: false, family: 4, lookup: (_host, _options, callback) => callback(null, addresses[0]!, 4),
        headers: { 'User-Agent': 'JustKviz-Media/1', 'Accept-Encoding': 'identity', Range: 'bytes=' + offset + '-' + (offset + partBytes - 1) } }, res => {
        res.on('error', fail);
        const { statusCode: status, headers } = res;
        if (status === 429 || status === 503) {
          reject(new ExternalMediaLimited(status, headers['retry-after']));
          res.destroy();
          return;
        }
        if ([301,302,303,307,308].includes(status ?? 0) && headers.location) {
          res.destroy();
          try { accept(imageSourceUrl(new URL(headers.location, url).href)); } catch { fail(); }
          return;
        }
        const contentType = (headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/u.exec(headers['content-range'] ?? '');
        const length = headers['content-length'] === undefined ? undefined : Number(headers['content-length']);
        const total = status === 206 ? Number(range?.[3]) : length;
        const end = status === 206 ? Number(range?.[2]) : (length ?? 0) - 1;
        if (!contentType.startsWith(kind + '/') || (headers['content-encoding'] && headers['content-encoding'] !== 'identity')
          || (status !== 200 && status !== 206) || (status === 200 && headers['content-range'])
          || !['image/png','image/jpeg','image/gif','image/webp','audio/wav','audio/mpeg','audio/ogg','audio/webm','audio/mp4',
            'video/mp4','video/webm','video/ogg'].includes(contentType)
          || (total !== undefined && (!Number.isSafeInteger(total) || total <= offset || total > maxExternalBytes))
          || (length !== undefined && (!Number.isSafeInteger(length) || length < 1 || length > (status === 206 ? partBytes : maxExternalBytes)))
          || (status === 206 && (!range || Number(range[1]) !== offset || end !== Math.min(offset + partBytes, total!) - 1))) {
          res.destroy(); fail(); return;
        }
        // Some CDNs ignore Range. Discard bytes outside the requested window while
        // counting the complete response, even without Content-Length.
        const skip = status === 200 ? offset : 0;
        const pieces: Buffer[] = [];
        const hash = createHash('sha256');
        let prefix = Buffer.alloc(0);
        let count = 0, done = false;
        res.on('data', (piece: Buffer) => {
          if (status === 200) hash.update(piece);
          const start = count;
          count += piece.length;
          if (count > (status === 206 ? partBytes : maxExternalBytes) || (length !== undefined && count > length)) {
            res.destroy(); fail(); return;
          }
          if (status === 200 && offset && prefix.length < 4096) prefix = Buffer.concat([prefix, piece.subarray(0, 4096 - prefix.length)]);
          if (count > skip && start < skip + partBytes) {
            pieces.push(piece.subarray(Math.max(0, skip - start), skip + partBytes - start));
          }
        });
        res.on('aborted', fail);
        res.on('close', () => { if (!done) fail(); });
        res.on('end', () => {
          done = true;
          const bytes = Buffer.concat(pieces);
          if (count <= skip || (status === 200 && offset && !validSignature(prefix, contentType)) || (length !== undefined && count !== length) || (status === 206 && count !== end - offset + 1)
            || (!offset && !validSignature(bytes, contentType))) { fail(); return; }
          const etag = hash.update(JSON.stringify([source, total ?? count, contentType, headers.etag, headers['last-modified']])).digest('hex');
          accept({ bytes, total: total ?? count, contentType, etag });
        });
      });
      const timeout = setTimeout(() => { req.destroy(); fail(); }, Math.max(1, deadline - Date.now()));
      req.on('close', () => clearTimeout(timeout)); req.on('error', fail); req.end();
    });
    if (!(part instanceof URL)) return part;
    url = part;
  }
  throw unavailable();
}
