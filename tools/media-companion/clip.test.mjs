import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { createCompanionClip } from './clip.mjs';

import { clipLimits } from '../media-worker/clip.mjs';

const source = { kind: 'audio', videoId: '0123456789A', startSeconds: 2, endSeconds: 5 };
async function fixture(t, diagnostic, exit, section) {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'justkviz-clip-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  const config = Object.fromEntries(['ytDlp', 'ffmpeg', 'ffprobe'].map(tool => [tool + 'Path', path.join(tempRoot, tool)]));
  const runProcess = async command => ({ stdout: command === config.ytDlpPath ? '2026.11.23' : path.basename(command) + ' version 1' });
  const spawnProcess = (_command, args) => {
    for (const flag of ['--retries', '--fragment-retries']) assert.equal(args[args.indexOf(flag) + 1], '3');
    const child = new EventEmitter();
    child.stdout = new PassThrough(); child.stderr = new PassThrough();
    queueMicrotask(() => {
      child.stderr.write(diagnostic.slice(0, 7)); child.stderr.write(diagnostic.slice(7));
      if (section) child.stdout.write(args.includes('--print') ? 'NA' : 'https://test.googlevideo.com/private');
      child.emit('close', exit);
    });
    return child;
  };
  return createCompanionClip(source, { ...config, tempRoot }, { runProcess, spawnProcess, downloadSection: section });
}
test('downloader diagnostics become fixed local reasons, including split provider output', async t => {
  for (const [diagnostic, code] of [
    ['Private video', 'source-unavailable'], ['This video has been removed', 'source-unavailable'],
    ['Not available in your country', 'source-unavailable'], ['This video is age-restricted', 'source-unavailable'],
    ['HTTP Error 429. Sign in to confirm your age', 'source-unavailable'],
    ['Requested format is not available', 'format-unavailable'], ['Connection reset', 'network'],
    ['HTTP Error 503: Service unavailable', 'network'], ['unexpected', 'process-failed'],
  ]) {
    await assert.rejects(fixture(t, diagnostic + ' private-url/token', 1), error => {
      assert.equal(error.code, code); assert.equal(error.phase, 'select-format'); assert.equal(error.tool, 'ytDlp');
      assert.ok(!JSON.stringify(error).includes('private-url')); return true;
    });
  }
});
test('whole-track download succeeds and a short encode at the size cap reports output-too-large', async t => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'justkviz-encode-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  const config = Object.fromEntries(['ytDlp', 'ffmpeg', 'ffprobe'].map(tool => [tool + 'Path', path.join(tempRoot, tool)]));
  for (const capped of [false, true]) {
    const runProcess = async (command, args) => {
      if (args.includes('--version')) return { stdout: '2026.11.23' };
      if (args.includes('-version')) return { stdout: path.basename(command) + ' version 1' };
      if (command === config.ffmpegPath) {
        await writeFile(args.at(-1), 'audio');
        if (capped) await truncate(args.at(-1), clipLimits.outputBytes - 1024);
        return { stdout: '' };
      }
      const output = args.at(-1).endsWith('.mp3');
      return { stdout: JSON.stringify({ streams: [{ codec_type: 'audio', codec_name: 'mp3', channels: 2 }],
        format: { format_name: 'mp3', duration: output ? capped ? 1 : 3 : 30 } }) };
    };
    const spawnProcess = (_command, args) => {
      const child = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
      assert.ok(!args.includes('--max-filesize'));
      queueMicrotask(() => { child.stdout.write(args.includes('--print') ? '50' : 'audio'); child.emit('close', 0); });
      return child;
    };
    const promise = createCompanionClip(source, { ...config, tempRoot }, { runProcess, spawnProcess });
    if (capped) await assert.rejects(promise, { code: 'output-too-large' });
    else { const result = await promise; assert.equal(result.contentType, 'audio/mpeg'); await result.cleanup(); }
  }
});

test('byte-range reason survives shared worker cleanup', async t => {
  for (const code of ['network', 'deadline-exceeded', 'invalid-media', 'source-too-large']) {
    await assert.rejects(fixture(t, '', 0, async () => { throw Object.assign(new Error('secret'), { code }); }),
      { code, phase: 'download-audio', tool: 'http' });
  }
});
