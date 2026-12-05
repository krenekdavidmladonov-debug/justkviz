import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { downloadMp4Section } from './mp4-section.mjs';

const sourceUrl = 'https://rr1.googlevideo.com/videoplayback?private=hidden';
function box(type, body) {
  const output = Buffer.alloc(body.length + 8);
  output.writeUInt32BE(output.length); output.write(type, 4); body.copy(output, 8);
  return output;
}
function mediaFixture(version = 0, count = 10, segmentBytes = 12000) {
  const init = [box('ftyp', Buffer.from('isom')), box('moov', Buffer.alloc(12))];
  const body = Buffer.alloc((version === 0 ? 24 : 32) + count * 12);
  body[0] = version; body.writeUInt32BE(1000, 8);
  const countOffset = version === 0 ? 22 : 30;
  body.writeUInt16BE(count, countOffset);
  const segments = [];
  for (let i = 0; i < count; i++) {
    const segment = box('moof', Buffer.alloc(segmentBytes, i)); segments.push(segment);
    body.writeUInt32BE(segment.length, countOffset + 2 + i * 12);
    body.writeUInt32BE(10000, countOffset + 6 + i * 12);
    body.writeUInt32BE(0x90000000, countOffset + 10 + i * 12);
  }
  const index = box('sidx', body);
  return { bytes: Buffer.concat([...init, index, ...segments]), init: Buffer.concat(init), index, segments };
}
async function fixture(t, options = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'jk-mp4-section-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const media = mediaFixture(options.version, 10, options.segmentBytes), requests = [];
  const fetchImpl = async (url, request) => {
    requests.push(request);
    assert.equal(url, sourceUrl); assert.equal(request.redirect, 'error');
    const [, first, last] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.Range);
    const start = Number(first), end = Math.min(Number(last), media.bytes.length - 1);
    const body = media.bytes.subarray(start, end + 1);
    return new Response(options.truncate ? body.subarray(0, -1) : body, {
      status: options.status ?? 206,
      headers: { 'Content-Range': options.contentRange ?? `bytes ${start}-${end}/${media.bytes.length}` },
    });
  };
  return { directory, file: path.join(directory, 'section.mp4'), media, requests, fetchImpl };
}
for (const version of [0, 1]) {
  test(`version ${version} downloads selected segments plus preceding segment and removes stale index`, async t => {
    const f = await fixture(t, { version });
    const result = await downloadMp4Section(sourceUrl, f.file, 35.1, 49.8, 200000, undefined, f.fetchImpl);
    const expected = Buffer.concat([f.media.init, ...f.media.segments.slice(2, 5)]);
    assert.deepEqual(await readFile(f.file), expected);
    assert.ok(Math.abs(result.seekSeconds - 15.1) < 1e-10);
    assert.equal(result.bytes, 65536 + 3 * f.media.segments[0].length);
    assert.equal(f.requests.length, 2);
    assert.equal(f.requests[0].headers.Range, 'bytes=0-65535');
  });
}
test('start zero and exact segment boundary include only required prefix segments', async t => {
  const f = await fixture(t);
  const result = await downloadMp4Section(sourceUrl, f.file, 0, 10, 200000, undefined, f.fetchImpl);
  assert.equal(result.seekSeconds, 0);
  assert.deepEqual(await readFile(f.file), Buffer.concat([f.media.init, f.media.segments[0]]));
});
test('original source larger than budget works when selected ranges fit', async t => {
  const f = await fixture(t);
  const result = await downloadMp4Section(sourceUrl, f.file, 30, 40, 100000, undefined, f.fetchImpl);
  assert.ok(f.media.bytes.length > 100000); assert.ok(result.bytes < 100000);
});
test('rejects missing range support, wrong range, truncated responses and interval beyond source', async t => {
  for (const options of [{ status: 200 }, { contentRange: 'bytes 1-65536/120180' }, { truncate: true }, {}]) {
    const f = await fixture(t, options);
    await assert.rejects(downloadMp4Section(sourceUrl, f.file, options.truncate === undefined && Object.keys(options).length === 0 ? 110 : 30,
      options.truncate === undefined && Object.keys(options).length === 0 ? 115 : 40, 200000, undefined, f.fetchImpl));
    assert.deepEqual(await readdir(f.directory), []);
  }
});
test('network byte budget includes prefix and refuses second request before overflow', async t => {
  const f = await fixture(t);
  await assert.rejects(downloadMp4Section(sourceUrl, f.file, 35, 55, 80000, undefined, f.fetchImpl), error => error.code === 'source-too-large');
  assert.equal(f.requests.length, 1); assert.deepEqual(await readdir(f.directory), []);
});
test('rejects indirect indexes and malformed reference sizes', async t => {
  for (const reference of [0x80000010, 0, 0x7fffffff]) {
    const f = await fixture(t);
    const indexOffset = f.media.init.length;
    f.media.bytes.writeUInt32BE(reference, indexOffset + 32);
    await assert.rejects(downloadMp4Section(sourceUrl, f.file, 30, 40, 200000, undefined, f.fetchImpl), error => error.code === 'invalid-media');
    assert.deepEqual(await readdir(f.directory), []);
  }
});
test('aborted requests and untrusted origins never reach fetch or create output', async t => {
  const f = await fixture(t), controller = new AbortController(); controller.abort();
  await assert.rejects(downloadMp4Section(sourceUrl, f.file, 30, 40, 200000, controller.signal, f.fetchImpl), error => error.code === 'deadline-exceeded');
  for (const url of ['http://rr1.googlevideo.com/x', 'https://googlevideo.com.attacker.test/x', 'https://user:pass@rr1.googlevideo.com/x', 'file:///secret']) {
    await assert.rejects(downloadMp4Section(url, f.file, 30, 40, 200000, undefined, f.fetchImpl), error => error.code === 'invalid-input');
  }
  assert.equal(f.requests.length, 0); assert.deepEqual(await readdir(f.directory), []);
});
test('errors hide provider URLs and leave an existing destination intact', async t => {
  const f = await fixture(t);
  const privateFetch = async () => { throw new Error(sourceUrl); };
  await assert.rejects(downloadMp4Section(sourceUrl, f.file, 30, 40, 200000, undefined, privateFetch), error => {
    assert.equal(error.code, 'network'); assert.ok(!String(error).includes('private')); return true;
  });
  await downloadMp4Section(sourceUrl, f.file, 30, 40, 200000, undefined, f.fetchImpl);
  const before = await readFile(f.file);
  await assert.rejects(downloadMp4Section(sourceUrl, f.file, 30, 40, 200000, undefined, f.fetchImpl));
  assert.deepEqual(await readFile(f.file), before);
});

test('large selected ranges stream in bounded chunks with a short final range', async t => {
  const f = await fixture(t, { segmentBytes: 3 * 1024 * 1024 });
  const result = await downloadMp4Section(sourceUrl, f.file, 35, 49.8, 20 * 1024 * 1024, undefined, f.fetchImpl);
  assert.deepEqual(await readFile(f.file), Buffer.concat([f.media.init, ...f.media.segments.slice(2, 5)]));
  const ranges = f.requests.slice(1).map(request => request.headers.Range.match(/\d+/g).map(Number));
  assert.equal(ranges.length, 3);
  for (const [start, end] of ranges) assert.ok(end - start + 1 <= 4 * 1024 * 1024);
  assert.ok(ranges.at(-1)[1] - ranges.at(-1)[0] + 1 < 4 * 1024 * 1024);
  assert.equal(result.bytes, 65536 + 3 * f.media.segments[0].length);
});
test('cancellation during media transfer removes the partial destination', async t => {
  const f = await fixture(t), controller = new AbortController();
  let requests = 0;
  const fetchImpl = async (...args) => {
    const response = await f.fetchImpl(...args);
    if (++requests === 2) controller.abort();
    return response;
  };
  await assert.rejects(downloadMp4Section(sourceUrl, f.file, 30, 40, 200000, controller.signal, fetchImpl), error => error.code === 'deadline-exceeded');
  assert.deepEqual(await readdir(f.directory), []);
});
test('inconsistent total size during media transfer removes the partial destination', async t => {
  const f = await fixture(t);
  let requests = 0;
  const fetchImpl = async (...args) => {
    const response = await f.fetchImpl(...args);
    if (++requests === 2) response.headers.set('content-range', response.headers.get('content-range').replace(/\/\d+$/, '/999999'));
    return response;
  };
  await assert.rejects(downloadMp4Section(sourceUrl, f.file, 30, 40, 200000, undefined, fetchImpl), error => error.code === 'invalid-media');
  assert.deepEqual(await readdir(f.directory), []);
});

test('partial byte ranges retry atomically and charge every attempt to the same budget', async t => {
  const f = await fixture(t);
  let interrupted = false;
  const partial = async (...args) => {
    const response = await f.fetchImpl(...args);
    if (f.requests.length === 2) {
      interrupted = true;
      return new Response(new Uint8Array(100), { status: 206, headers: response.headers });
    }
    return response;
  };
  const result = await downloadMp4Section(sourceUrl, f.file, 35, 49.8, 200000, undefined, partial);
  assert.ok(interrupted); assert.equal(f.requests.length, 3);
  assert.equal(f.requests[1].headers.Range, f.requests[2].headers.Range);
  assert.equal(result.bytes, 65536 + 100 + 3 * f.media.segments[0].length);
  assert.deepEqual(await readFile(f.file), Buffer.concat([f.media.init, ...f.media.segments.slice(2, 5)]));
});
test('retries transient HTTP failures within the same deadline and only three times', async t => {
  const f = await fixture(t), controller = new AbortController();
  let calls = 0;
  const unavailable = async (_url, options) => {
    assert.equal(options.signal, controller.signal); calls++;
    return new Response('', { status: 503 });
  };
  await assert.rejects(downloadMp4Section(sourceUrl, f.file, 2, 4, 200000, controller.signal, unavailable), { code: 'network' });
  assert.equal(calls, 3);
  calls = 0;
  const cancelled = async (...args) => { controller.abort(); return unavailable(...args); };
  await assert.rejects(downloadMp4Section(sourceUrl, f.file, 2, 4, 200000, controller.signal, cancelled), { code: 'deadline-exceeded' });
  assert.equal(calls, 1);
});
