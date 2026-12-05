import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { appendCompanionLog } from './companion-log.mjs';

test('rotated and active logs contain only reviewed diagnostic fields', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'justkviz-log-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'companion.log'), secret = 'private-pair-token https://host.googlevideo.com/secret';
  const event = { reason: 'network', tool: 'http', phase: 'download-video', message: secret, token: secret,
    source: { videoId: '0123456789A', startSeconds: 2, endSeconds: 5, title: secret, quizId: secret } };
  appendCompanionLog(directory, 'failed', event);
  const line = await readFile(file, 'utf8');
  assert.deepEqual({ ...JSON.parse(line), time: null }, { time: null, status: 'failed', phase: 'download-video',
    tool: 'http', ytDlpVersion: '2026.11.23', code: 'network', videoId: '0123456789A', startSeconds: 2, endSeconds: 5 });
  const cap = 1024 * 1024;
  for (let i = 0; i < 2; i++) {
    await writeFile(file, line.repeat(Math.floor(cap / Buffer.byteLength(line))));
    appendCompanionLog(directory, 'failed', event);
    assert.ok((await stat(file)).size <= cap);
    assert.ok((await stat(file + '.1')).size <= cap);
  }
  appendCompanionLog(directory, secret, event);
  appendCompanionLog(directory, 'failed', { phase: secret, reason: secret, tool: secret, source: { videoId: secret } });
  assert.deepEqual((await readdir(directory)).sort(), ['companion.log', 'companion.log.1']);
  for (const name of [file, file + '.1']) assert.ok(!(await readFile(name, 'utf8')).includes(secret));
});
