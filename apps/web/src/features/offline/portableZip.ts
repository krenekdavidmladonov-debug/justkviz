import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { portableFileBytes, portablePartBytes, type PortableBackup, type PortableMedia } from '@filmovy-kviz/quiz-domain';
import { getFirebaseAuth } from '../../services/firebase/auth';
import { quizMediaEndpoint } from '../../services/firebase/mediaEndpoint';
import template from './portable-player.html?raw';

const encoder = new TextEncoder();
const limitedReason = 'Zdroj dočasně omezil stahování. Zkuste zálohu stáhnout později.';
const retryDelays = [2, 5]; // Three attempts per part, including the initial request.
const extensions: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
  'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/webm': 'webm',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/ogg': 'ogv',
};
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let n = 0; n < 8; n++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
  return i;
});
type Bytes = Uint8Array<ArrayBuffer>;
function header(size: number, fields: number[], name = '') {
  const encoded = encoder.encode(name), bytes = new Uint8Array(size + encoded.length);
  const view = new DataView(bytes.buffer);
  for (let n = 0; n < fields.length; n += 2) view.setUint32(fields[n]!, fields[n + 1]!, true);
  bytes.set(encoded, size);
  return bytes;
}

// STORE with data descriptors. Only central directory entries and one HTTP part are live.
// Chrome's Response.blob() fallback consumes the stream in the browser's Blob store.
export async function writeZip(stream: WritableStream<Bytes>, backup: PortableBackup, actorId: string, signal: AbortSignal,
  progress: (bytes: number) => void, onMissing?: () => void) {
  const out = stream.getWriter(), directory: Bytes[] = [], paths: string[] = [];
  let position = 0, reported = 0;
  const report = (value: number) => {
    if (value > reported) { reported = value; progress(value); }
  };
  const write = async (bytes: Bytes) => {
    signal.throwIfAborted();
    await out.write(bytes);
    position += bytes.length;
    report(position);
  };
  async function entry(name: string, content: Blob) {
    const offset = position;
    await write(header(30, [0,0x04034b50,4,20,6,0x808,12,33,26,name.length], name));
    let crc = -1;
    const reader = content.stream().getReader();
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        for (const byte of part.value) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]!;
        await write(part.value);
      }
    } finally { reader.releaseLock(); }
    crc ^= -1;
    await write(header(16, [0,0x08074b50,4,crc,8,content.size,12,content.size]));
    directory.push(header(46, [0,0x02014b50,4,20,6,20,8,0x808,14,33,16,crc,20,content.size,24,content.size,28,name.length,42,offset], name));
  }
  try {
    await entry('media/', new Blob());
    // A new save should try previously throttled sources again.
    const retryable = backup.media.filter(medium => medium.missing === limitedReason);
    for (const medium of retryable) delete medium.missing;
    if (retryable.length) onMissing?.();
    // Keep all sources serial, including retries. The browser never receives source hostnames.
    for (const medium of backup.media) {
      if (medium.missing) continue;
      let file;
      try {
        file = await downloadMedium(backup, medium, actorId, signal, bytes => report(position + bytes));
      } catch {
        signal.throwIfAborted();
        if (getFirebaseAuth().currentUser?.uid !== actorId) throw new Error('Přihlášený uživatel se změnil.');
        medium.missing ??= medium.sha256 !== undefined ? 'soubor z Disku není dostupný nebo neprošel kontrolou integrity'
          : 'soubor není dostupný nebo má nepodporovaný formát';
        onMissing?.();
        continue;
      }
      // Reserve space for the HTML and directory even at the ZIP32 boundary.
      if (position + file.blob.size > 0xfc000000) { medium.missing = 'překročen limit velikosti ZIP'; continue; }
      const name = 'media/' + medium.index + '.' + file.extension;
      paths[medium.index] = name;
      medium.size = file.blob.size;
      await entry(name, file.blob);
    }
    if (getFirebaseAuth().currentUser?.uid !== actorId) throw new Error('Přihlášený uživatel se změnil.');
    const data = JSON.stringify({ ...backup, paths }).replaceAll('<', '\\u003c');
    await entry('JustKviz-offline.html', new Blob([template.replace('<!--DATA-->', () => data)]));
    await entry('NAVOD.txt', new Blob(['\ufeff', [
      'JustKvíz — ' + backup.title, 'Záloha obsahuje stav k ' + new Date(backup.issuedAt).toLocaleString('cs-CZ'),
      'Záloha obsahuje správné odpovědi. Uchovávejte ji v soukromí.',
      '1. Rozbalte celý ZIP do jedné složky. Zachovejte podsložku media.',
      '2. Dvojklikem otevřete JustKviz-offline.html v Chromu nebo Edge.',
      '3. Otevřete projektor, přesuňte okno na druhou obrazovku a stiskněte F11. Povolte vyskakovací okna.',
      '4. Pokud médium nehraje, vyberte složku zálohy, zkontrolujte hlasitost a ovladače přehrávání.',
      '5. V nabídce Týmy a bodování vyberte kolo a zvolte Uložit body celého kola. Body zůstanou v tomto profilu na stejném místě.',
      'Po každém kole zvolte Uložit výsledky a uschovejte soubor JSON.',
      'Průběžné výsledky nejprve zkontrolujte a potvrďte tlačítkem Ukázat sálu. Do finále pokračujte tlačítkem Další → přes poslední snímky.',
      'Po odhalení všech míst přepínejte stránky konečného pořadí tlačítkem Další strana výsledků.',
      '6. Až po dohrání a návratu připojení nahrajte poslední JSON v detailu akce. Zkontrolujte rozdíly. Tlačítko Potvrdit výsledky a dokončit akci rovnou ukončí celý večer.',
      ...(backup.scores.length > 200 ? ['Více než 200 výsledků týmů v kolech nelze automaticky importovat.'] : []),
      '', ...warnings(backup),
    ].join('\r\n')]));
    const offset = position;
    for (const item of directory) await write(item);
    await write(header(22, [0,0x06054b50,8,directory.length,10,directory.length,12,position-offset,16,offset]));
    signal.throwIfAborted();
    await out.close();
    return position;
  } catch (error) {
    await out.abort().catch(() => undefined);
    throw error;
  }
}

export function warnings(backup: PortableBackup) {
  return backup.media.flatMap(m => m.missing ? m.positions.map(p =>
    (p ? 'Snímek ' + p : 'Vyhlášení') + ': médium chybí (' + m.missing + ')') : []);
}

function waitForRetry(seconds: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, seconds * 1000);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}

async function fetchPart(url: URL, actorId: string, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    const user = getFirebaseAuth().currentUser;
    if (!user || user.uid !== actorId) throw new Error();
    const response = await fetch(url, { headers: { Authorization: 'Bearer ' + await user.getIdToken() },
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(65000)]) });
    const hint = response.headers.get('X-JustKviz-Source-Retry');
    if ((response.status !== 429 && response.status !== 503) || hint === null) return response;
    const delay = retryDelays[attempt];
    if (delay === undefined || hint === 'stop') return;
    const seconds = hint === 'default' ? delay : Number(hint);
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > 15) return;
    await waitForRetry(seconds, signal);
  }
}

async function downloadMedium(backup: PortableBackup, medium: PortableMedia, actorId: string, signal: AbortSignal, report: (bytes: number) => void) {
  const url = quizMediaEndpoint();
  url.search = new URLSearchParams({ portable: backup.exportId, eventId: backup.eventId, index: String(medium.index) }).toString();
  const hash = medium.sha256 === undefined ? undefined : sha256.create();
  if (hash) url.searchParams.set('integrity', 'sha256');
  let offset = 0, total = 0, etag = '', extension = '';
  const stream = new ReadableStream<Bytes>({
    async pull(controller) {
      url.searchParams.set('offset', String(offset));
      const response = await fetchPart(url, actorId, signal);
      if (!response) {
        // Blob consumption can mask a stream error, so retain the reason on the medium.
        medium.missing = limitedReason;
        throw new Error(limitedReason);
      }
      const type = response.headers.get('Content-Type')?.split(';')[0] ?? '';
      const length = Number(response.headers.get('X-Total-Bytes')), tag = response.headers.get('ETag');
      if (!response.ok || !type.startsWith(medium.kind + '/') || !extensions[type] || !tag || !Number.isSafeInteger(length)
        || length <= 0 || length > portableFileBytes || (medium.size !== undefined && length !== medium.size)
        || (offset && (etag !== tag || total !== length || extension !== extensions[type]))) throw new Error();
      total = length; etag = tag; extension = extensions[type];
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length !== Math.min(portablePartBytes, total - offset)) throw new Error();
      hash?.update(bytes);
      offset += bytes.length;
      controller.enqueue(bytes);
      report(offset);
      if (offset === total) controller.close();
    },
  });
  // Finish validating a single file before committing its local ZIP header.
  const blob = await new Response(stream).blob();
  if (hash && bytesToHex(hash.digest()) !== medium.sha256) throw new Error();
  return { blob, extension };
}

export async function saveZip(backup: PortableBackup, actorId: string, signal: AbortSignal, progress: (bytes: number) => void, onMissing?: () => void) {
  const title = backup.title.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\w-]+/gu, '-').slice(0, 90);
  const date = new Date(backup.startsAt).toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });
  const suggestedName = 'JustKviz-' + (title || 'akce') + '-' + date + '.zip';
  const picker = (window as Window & { showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
  if (picker) {
    const handle = await picker.call(window, { suggestedName });
    return writeZip(await handle.createWritable(), backup, actorId, signal, progress, onMissing);
  }
  const pipe = new TransformStream<Bytes, Bytes>();
  const [size, blob] = await Promise.all([writeZip(pipe.writable, backup, actorId, signal, progress, onMissing), new Response(pipe.readable).blob()]);
  const link = document.createElement('a');
  link.download = suggestedName; link.href = URL.createObjectURL(blob);
  link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  return size;
}
