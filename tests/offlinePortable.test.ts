import { createHash } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import { portableAssetDelivery } from '../functions/src/offline/portable';
import type { PortableBackup } from '../packages/quiz-domain/src/portable';
import { writeZip, warnings } from '../apps/web/src/features/offline/portableZip';
import { restore } from '../apps/web/src/features/offline/PortableScores';
import { readResults } from '../apps/web/src/features/offline/portableResults';

vi.mock('../apps/web/src/services/firebase/auth', () => ({ getFirebaseAuth: () => ({
  currentUser: { uid: 'actor', getIdToken: () => Promise.resolve('demo') },
}) }));
vi.mock('../apps/web/src/services/firebase/mediaEndpoint', () => ({ quizMediaEndpoint: () => new URL('http://127.0.0.1:5001/media') }));
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function backup(): PortableBackup {
  return { title: 'Zkouška </script>', exportId: 'a'.repeat(64), eventId: 'example', startsAt: 1, issuedAt: 1,
    teams: [], scores: [], slides: [], rounds: [], cues: [], results: { interim: [], final: [] },
    media: [{ index: 0, kind: 'video', positions: [2, 3] }] };
}

test('keeps unsaved offline scores when a different tab writes the same revision', () => {
  const score = { roundId: 'r', teamId: 'a', revision: 0, halfPoints: null };
  const data = { ...backup(), paths: [], scores: [score, { ...score, teamId: 'b' }] };
  const local = { ...score, revision: 1, halfPoints: 2 };
  const pending = { entries: [local, data.scores[1]!], pending: data.scores };
  const other = { ...local, teamId: 'b', halfPoints: 0 };
  const read = vi.fn().mockReturnValueOnce(JSON.stringify([score, other])).mockReturnValue(JSON.stringify([{ ...local, halfPoints: 0 }, other]));
  vi.stubGlobal('localStorage', { getItem: read });
  const merged = restore(data, pending);
  expect(merged.entries).toEqual([local, other]);
  expect(restore(data, merged)).toMatchObject({ conflict: true, entries: [local, other] });
});

const limited = (status = 429, hint = 'default') => new Response(null, {
  status, headers: { 'X-JustKviz-Source-Retry': hint },
});
const image = () => new Response(new Uint8Array([137, 80, 78, 71]), {
  headers: { 'Content-Type': 'image/png', 'X-Total-Bytes': '4', ETag: 'image' },
});
function images(count = 1) {
  const content = backup();
  content.media = Array.from({ length: count }, (_, index) => ({ index, kind: 'image', positions: [index + 1] }));
  return content;
}
async function archive(content: PortableBackup, signal = new AbortController().signal, onMissing?: () => void) {
  const parts: Uint8Array[] = [];
  await writeZip(new WritableStream({ write(chunk) { parts.push(chunk); } }), content, 'actor', signal, () => undefined, onMissing);
  const zip = Buffer.concat(parts);
  expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50);
  return zip.toString();
}

test.each([
  { status: 429, hint: 'default', waits: [2] },
  { status: 429, hint: 'default', waits: [2, 5] },
  { status: 503, hint: '15', waits: [15] },
  { status: 503, hint: 'default', waits: [2, 5] },
])('retries $status in the browser and archives the image after $waits seconds', async ({ status, hint, waits }) => {
  vi.useFakeTimers();
  const content = images();
  const fetcher = vi.fn((): Promise<Response> => Promise.resolve(image()));
  for (let i = 0; i < waits.length; i++) fetcher.mockResolvedValueOnce(limited(status, hint));
  vi.stubGlobal('fetch', fetcher);
  const pending = archive(content);
  for (const [i, seconds] of waits.entries()) {
    await vi.advanceTimersByTimeAsync(seconds * 1000 - 1);
    expect(fetcher).toHaveBeenCalledTimes(i + 1);
    await vi.advanceTimersByTimeAsync(1);
  }
  expect(await pending).toContain('media/0.png');
  expect(fetcher).toHaveBeenCalledTimes(waits.length + 1);
  expect(warnings(content)).toEqual([]);
});

test.each(['stop', 'default'])('finishes a serial ZIP after a source limit (%s) and retries on a new save', async hint => {
  vi.useFakeTimers();
  const content = images(2), order: string[] = [], during: string[][] = [];
  let active = 0, peak = 0, blocked = true;
  vi.stubGlobal('fetch', async (url: URL) => {
    const index = url.searchParams.get('index')!;
    order.push(index);
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 10));
    active--;
    return index === '0' && blocked ? limited(429, hint) : image();
  });
  const pending = archive(content, undefined, () => during.push(warnings(content)));
  await vi.advanceTimersByTimeAsync(hint === 'stop' ? 20 : 7040);
  const zip = await pending;
  expect(order).toEqual(hint === 'stop' ? ['0', '1'] : ['0', '0', '0', '1']);
  expect(peak).toBe(1);
  const reason = 'Zdroj dočasně omezil stahování. Zkuste zálohu stáhnout později.';
  const warning = 'Snímek 1: médium chybí (' + reason + ')';
  expect(during).toEqual([[warning]]);
  expect(warnings(content)).toEqual(during[0]);
  expect(zip).not.toContain('media/0.png');
  expect(zip).toContain('media/1.png');
  expect(zip).toContain('"missing":"' + reason + '"');
  expect(zip).toContain(warning);
  blocked = false;
  const again = archive(content);
  await vi.advanceTimersByTimeAsync(20);
  expect(await again).toContain('media/0.png');
  expect(warnings(content)).toEqual([]);
});

test.each([403, 404, 200, 429, 503])('does not retry HTML or an unmarked gateway error (%i)', async status => {
  const fetcher = vi.fn().mockResolvedValue(new Response('<html>', { status, headers: { 'Content-Type': 'text/html' } }));
  vi.stubGlobal('fetch', fetcher);
  const content = images();
  expect(await archive(content)).not.toContain('media/0.png');
  expect(fetcher).toHaveBeenCalledOnce();
  expect(content.media[0]!.missing).toBe('soubor není dostupný nebo má nepodporovaný formát');
});

test('cancel during source backoff stops immediately without another request', async () => {
  vi.useFakeTimers();
  const controller = new AbortController(), fetcher = vi.fn().mockResolvedValue(limited(503, '15'));
  vi.stubGlobal('fetch', fetcher);
  const pending = archive(images(), controller.signal);
  await vi.advanceTimersByTimeAsync(100);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

test.each([true, false])('retries just the interrupted byte range, stable ETag = %s', async stable => {
  vi.useFakeTimers();
  const part = 8 * 1024 * 1024, offsets: string[] = [];
  vi.stubGlobal('fetch', (url: URL) => {
    offsets.push(url.searchParams.get('offset')!);
    if (offsets.length === 2) return Promise.resolve(limited(503));
    return Promise.resolve(new Response(new Uint8Array(offsets.length === 1 ? part : 1), {
      headers: { 'Content-Type': 'video/mp4', 'X-Total-Bytes': String(part + 1), ETag: stable ? 'same' : String(offsets.length) },
    }));
  });
  const content = backup(), pending = archive(content);
  await vi.advanceTimersByTimeAsync(2000);
  expect((await pending).includes('media/0.mp4')).toBe(stable);
  expect(offsets).toEqual(['0', String(part), String(part)]);
  expect(content.media[0]!.missing).toBe(stable ? undefined : 'soubor není dostupný nebo má nepodporovaný formát');
});

test('private Drive accepts 300 MiB, larger files are skipped without affecting Storage or the rest of the ZIP', async () => {
  const size = 300 * 1024 * 1024, reason = 'soubor je pro zálohu příliš velký';
  for (const marker of [{ drive: {} }, { storageBackend: 'drive' }, { generation: 'drive:abc' }]) {
    expect(portableAssetDelivery({ ...marker, size })).toEqual({ drive: true, missing: undefined });
    expect(portableAssetDelivery({ ...marker, size: size + 1 })).toEqual({ drive: true, missing: reason });
  }
  expect(portableAssetDelivery({ generation: '123', size: size + 1 })).toEqual({ drive: false, missing: undefined });
  const content = backup(), parts: Uint8Array[] = [];
  content.media[0]!.missing = portableAssetDelivery({ storageBackend: 'drive', size: size + 1 }).missing;
  content.media.push({ index: 1, kind: 'image', positions: [4] });
  const fetcher = vi.fn().mockResolvedValue(new Response(new Uint8Array(24), {
    headers: { 'Content-Type': 'image/png', 'X-Total-Bytes': '24', ETag: 'image' },
  }));
  vi.stubGlobal('fetch', fetcher);
  await writeZip(new WritableStream({ write(chunk) { parts.push(chunk); } }), content, 'actor', new AbortController().signal, () => undefined);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(warnings(content)).toEqual([2, 3].map(n => 'Snímek ' + n + ': médium chybí (' + reason + ')'));
  const zip = Buffer.concat(parts).toString();
  expect(zip).toContain('media/1.png');
  expect(zip).not.toContain('media/0.mp4');
  expect(zip).toContain('Snímek 3: médium chybí (' + reason + ')');
});

test('same-length corruption despite a stable pin omits the Drive entry and still archives the following image', async () => {
  const first = new Uint8Array(8 * 1024 * 1024), tail = new Uint8Array(17), size = first.length + tail.length;
  const content = backup(), parts: Uint8Array[] = [];
  content.media[0]!.size = size;
  content.media[0]!.sha256 = createHash('sha256').update(first).update(tail).digest('hex');
  content.media.push({ index: 1, kind: 'image', positions: [4] });
  tail[3] = 1;
  const video = { 'Content-Type': 'video/mp4', 'X-Total-Bytes': String(size), ETag: 'unchanged' };
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(first, { headers: video }))
    .mockResolvedValueOnce(new Response(tail, { headers: video }))
    .mockResolvedValueOnce(new Response(new Uint8Array(24), { headers: { 'Content-Type': 'image/png', 'X-Total-Bytes': '24', ETag: 'image' } }));
  vi.stubGlobal('fetch', fetcher);
  await writeZip(new WritableStream({ write(chunk) { parts.push(chunk); } }), content, 'actor', new AbortController().signal, () => undefined);
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(warnings(content)).toHaveLength(2);
  const zip = Buffer.concat(parts).toString();
  expect(zip).not.toContain('media/0.mp4');
  expect(zip).toContain('kontrolou integrity');
  expect(zip).toContain('media/1.png');
});

test('an interrupted or changed second part leaves a valid archive with warnings for every slide and no partial media', async () => {
  const part = 8 * 1024 * 1024;
  const response = (size: number, tag: string) => new Response(new Uint8Array(size), {
    headers: { 'Content-Type': 'video/mp4', 'X-Total-Bytes': String(part + 20), ETag: tag },
  });
  const fetcher = vi.fn().mockResolvedValueOnce(response(part, 'one')).mockResolvedValueOnce(response(20, 'two'));
  vi.stubGlobal('fetch', fetcher);
  const content = backup(), parts: Uint8Array[] = [];
  await writeZip(new WritableStream({ write(chunk) { parts.push(chunk); } }), content, 'actor', new AbortController().signal, () => undefined);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(warnings(content)).toHaveLength(2);
  const zip = Buffer.concat(parts);
  expect(zip.readUInt32LE(zip.length-22)).toBe(0x06054b50);
  expect(zip.toString()).not.toContain('media/0.mp4');
  expect(zip.toString()).toContain('Snímek 3: médium chybí');
  expect(zip.toString().split('</html>')[0]).not.toContain('Zkouška </script>');
});

test('cancel aborts the writable file without completing a partial ZIP', async () => {
  const abort = vi.fn(), close = vi.fn(), controller = new AbortController();
  const stream = new WritableStream<Uint8Array<ArrayBuffer>>({ abort, close });
  await expect(writeZip(stream, backup(), 'actor', controller.signal, () => controller.abort())).rejects.toMatchObject({ name: 'AbortError' });
  expect(abort).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
});

test('results parser rejects wrong events, duplicate rows, missing and fractional half points', async () => {
  const base = { teamId: 'team', roundId: 'round', revision: 0, halfPoints: null, value: 3 };
  const file = (scores: unknown[]) => new File([JSON.stringify({ format: 'justkviz-results-1', eventId: 'event', exportId: 'b'.repeat(64),
    observedAt: 1000, scores })], 'results.json');
  await expect(readResults(file([base]), 'other')).rejects.toThrow();
  await expect(readResults(file([base, base]), 'event')).rejects.toThrow();
  for (const value of [null, -1, 1.5, 2001]) await expect(readResults(file([{ ...base, value }]), 'event')).rejects.toThrow();
  expect((await readResults(file([base]), 'event')).operations.map(op => op.type)).toEqual(['start', 'round-scores', 'end']);
});

test('a 256 MiB archive flows to a backpressured sink in bounded writes', async () => {
  const part = 8 * 1024 * 1024, bytes = new Uint8Array(part);
  let requests = 0, written = 0, maxWrite = 0;
  vi.stubGlobal('fetch', () => {
    requests++;
    return Promise.resolve(new Response(bytes, { headers: {
      'Content-Type': 'video/mp4', 'X-Total-Bytes': String(2 * part), ETag: 'stable',
    } }));
  });
  const content = backup();
  content.media = Array.from({ length: 16 }, (_, index) => ({ index, positions: [1], kind: 'video' }));
  const sink = new WritableStream<Uint8Array<ArrayBuffer>>({
    write(chunk) { written += chunk.length; maxWrite = Math.max(maxWrite, chunk.length); return Promise.resolve(); },
  });
  const size = await writeZip(sink, content, 'actor', new AbortController().signal, () => undefined);
  expect(size).toBe(written);
  expect(requests).toBe(32);
  expect(written).toBeGreaterThan(256 * 1024 * 1024);
  expect(maxWrite).toBeLessThanOrEqual(2 * part);
  expect(warnings(content)).toEqual([]);
}, 30000);
