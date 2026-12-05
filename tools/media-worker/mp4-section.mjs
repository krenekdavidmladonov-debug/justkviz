import { open, unlink } from 'node:fs/promises';

const headerLimit = 1024 * 1024;
const initialHeaderBytes = 64 * 1024;
const maximumBytes = 200 * 1024 * 1024;

function failure(code = 'invalid-media') {
  return Object.assign(new Error('MP4 section could not be prepared.'), { code });
}
function aborted(signal) {
  if (signal?.aborted) throw failure('deadline-exceeded');
}
function safeNumber(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) throw failure();
  return number;
}
function uint64(buffer, offset) {
  return safeNumber(buffer.readBigUInt64BE(offset));
}
function indexFromHeader(buffer, totalBytes) {
  let offset = 0;
  const initialization = [];
  let hasFileType = false, hasMovie = false;
  while (offset + 8 <= buffer.length) {
    let size = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    let headerBytes = 8;
    if (size === 1) {
      if (offset + 16 > buffer.length) return null;
      size = uint64(buffer, offset + 8); headerBytes = 16;
    }
    if (size < headerBytes || offset + size > totalBytes) throw failure();
    if (offset + size > buffer.length) return null;
    const box = buffer.subarray(offset, offset + size);
    if (type === 'ftyp' || type === 'moov') {
      initialization.push(box);
      if (type === 'ftyp') hasFileType = true;
      else hasMovie = true;
    }
    if (type === 'sidx') {
      if (!hasFileType || !hasMovie || headerBytes !== 8 || size < 32) throw failure();
      const version = box[8];
      if (version > 1 || (version === 1 && size < 40)) throw failure();
      const timescale = box.readUInt32BE(16);
      if (timescale === 0) throw failure();
      const earliest = version === 0 ? box.readUInt32BE(20) : uint64(box, 20);
      const firstOffset = version === 0 ? box.readUInt32BE(24) : uint64(box, 28);
      const countOffset = version === 0 ? 30 : 38;
      const count = box.readUInt16BE(countOffset);
      if (count === 0 || countOffset + 2 + count * 12 !== size) throw failure();
      let byteOffset = safeNumber(offset + size + firstOffset), ticks = earliest;
      const references = [];
      for (let i = 0; i < count; i++) {
        const cursor = countOffset + 2 + i * 12;
        const reference = box.readUInt32BE(cursor), duration = box.readUInt32BE(cursor + 4);
        const bytes = reference & 0x7fffffff;
        if ((reference >>> 31) !== 0 || bytes === 0 || duration === 0) throw failure();
        const endOffset = safeNumber(byteOffset + bytes);
        const endTicks = safeNumber(ticks + duration);
        if (endOffset > totalBytes) throw failure();
        references.push({ offset: byteOffset, endOffset, start: ticks / timescale, end: endTicks / timescale });
        byteOffset = endOffset; ticks = endTicks;
      }
      return { initialization, references };
    }
    if (type === 'mdat' || type === 'moof') throw failure();
    offset += size;
  }
  return null;
}

/** Download indexed fragmented MP4 ranges. URL input stays private and never enters errors. */
export async function downloadMp4Section(url, file, startSeconds, endSeconds, maxBytes, signal, fetchImpl = fetch) {
  let parsed;
  try { parsed = new URL(url); } catch { throw failure('invalid-input'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port
    || !(parsed.hostname === 'googlevideo.com' || parsed.hostname.endsWith('.googlevideo.com'))
    || !Number.isFinite(startSeconds) || startSeconds < 0 || !Number.isFinite(endSeconds)
    || endSeconds <= startSeconds || endSeconds > 86400 || endSeconds - startSeconds > 180
    || !Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > maximumBytes) throw failure('invalid-input');
  let receivedBytes = 0, totalBytes;
  async function readRange(start, end) {
    aborted(signal);
    if (end - start + 1 > maxBytes - receivedBytes) throw failure('source-too-large');
    let response;
    try {
      response = await fetchImpl(parsed.href, { headers: { Range: `bytes=${start}-${end}`, 'Accept-Encoding': 'identity' }, redirect: 'error', signal });
      if (response.status === 408 || response.status === 429 || response.status >= 500) throw failure('network');
      if ([401, 403, 404, 410].includes(response.status)) throw failure('source-unavailable');
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
      const encoding = response.headers.get('content-encoding');
      if (response.status !== 206 || !match || (encoding && encoding !== 'identity')
        || (response.url && response.url !== parsed.href)) throw failure();
      const first = safeNumber(match[1]), last = safeNumber(match[2]), total = safeNumber(match[3]);
      if (first !== start || last !== Math.min(end, total - 1) || last < first || total === 0
        || (totalBytes !== undefined && total !== totalBytes)) throw failure();
      totalBytes = total;
      const expected = last - first + 1, chunks = [];
      let length = 0;
      for await (const chunk of response.body) {
        aborted(signal);
        receivedBytes += chunk.byteLength; length += chunk.byteLength;
        if (receivedBytes > maxBytes) throw failure('source-too-large');
        if (length > expected) throw failure();
        chunks.push(Buffer.from(chunk));
      }
      if (length !== expected) throw failure('network');
      return Buffer.concat(chunks, length);
    } catch (error) {
      await response?.body?.cancel().catch(() => {});
      aborted(signal);
      if (['invalid-media', 'source-too-large', 'source-unavailable'].includes(error?.code)) throw error;
      throw failure('network');
    }
  }
  // A retried range only reaches disk once. Incomplete attempts still consume the byte budget.
  async function range(start, end) {
    for (let attempt = 1; ; attempt++) {
      try { return await readRange(start, end); }
      catch (error) {
        if (error.code !== 'network' || attempt >= 3) throw error;
      }
    }
  }
  let handle, created = false;
  try {
    const firstLength = Math.min(initialHeaderBytes, maxBytes);
    let header = await range(0, firstLength - 1);
    let index = indexFromHeader(header, totalBytes);
    if (!index && header.length < Math.min(headerLimit, totalBytes)) {
      const end = Math.min(headerLimit, totalBytes) - 1;
      header = Buffer.concat([header, await range(header.length, end)]);
      index = indexFromHeader(header, totalBytes);
    }
    if (!index) throw failure();
    const { initialization, references } = index;
    const first = references.findIndex(reference => reference.end > startSeconds);
    const last = references.findIndex(reference => reference.end >= endSeconds);
    if (first < 0 || last < first || startSeconds < references[0].start) throw failure();
    const retained = references[Math.max(0, first - 1)];
    const end = references[last].endOffset - 1;
    if (end - retained.offset + 1 > maxBytes - receivedBytes) throw failure('source-too-large');
    aborted(signal);
    handle = await open(file, 'wx', 0o600); created = true;
    for (const part of initialization) { aborted(signal); await handle.writeFile(part); }
    for (let cursor = retained.offset; cursor <= end; cursor += 4 * 1024 * 1024) {
      const bytes = await range(cursor, Math.min(end, cursor + 4 * 1024 * 1024 - 1));
      aborted(signal);
      await handle.writeFile(bytes);
    }
    await handle.close(); handle = undefined;
    return { bytes: receivedBytes, seekSeconds: startSeconds - retained.start };
  } catch (error) {
    await handle?.close().catch(() => {});
    if (created) await unlink(file).catch(() => {});
    aborted(signal);
    if (['invalid-input', 'invalid-media', 'source-too-large', 'source-unavailable', 'network', 'process-failed'].includes(error?.code)) throw error;
    throw failure('process-failed');
  }
}
