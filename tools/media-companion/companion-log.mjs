import { appendFileSync, lstatSync, renameSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { failureReasons } from './clip.mjs';
import { runtimePins } from './runtime.mjs';

const logLimit = 1024 * 1024;
const phases = ['setup', 'tools', 'select-format', 'download-video', 'download-audio', 'transcode', 'verify', 'ready', 'transfer'];
const statuses = ['working', 'paired', 'ready', 'failed', 'stale', 'lease-expired', 'offline', 'pairing-required', 'stopped'];
const tools = ['ytDlp', 'ffmpeg', 'ffprobe', 'http', 'companion'];
const ytDlpVersion = runtimePins.find(pin => pin.name === 'yt-dlp.exe').version;

function fileSize(file) {
  try {
    const entry = lstatSync(file);
    if (!entry.isFile() || entry.isSymbolicLink() || entry.nlink !== 1) throw new Error('invalid-log');
    return entry.size;
  } catch (error) { if (error.code !== 'ENOENT') throw error; return null; }
}

// The caller holds the companion lock in the ACL-protected state directory.
export function appendCompanionLog(directory, status, { reason, phase, tool, source } = {}) {
  if (!statuses.includes(status)) return;
  const entry = { time: new Date().toISOString(), status, phase: phases.includes(phase) ? phase : 'transfer',
    tool: tools.includes(tool) ? tool : 'companion', ytDlpVersion };
  if (failureReasons.includes(reason)) entry.code = reason;
  if (typeof source?.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/u.test(source.videoId)
    && Number.isFinite(source.startSeconds) && source.startSeconds >= 0
    && Number.isFinite(source.endSeconds) && source.endSeconds <= 86400 && source.endSeconds > source.startSeconds
    && source.endSeconds - source.startSeconds <= 180) {
    entry.videoId = source.videoId; entry.startSeconds = source.startSeconds; entry.endSeconds = source.endSeconds;
  }
  const line = JSON.stringify(entry) + '\n';
  const file = path.join(directory, 'companion.log'), previous = file + '.1';
  const size = fileSize(file);
  if (size !== null && size + Buffer.byteLength(line) > logLimit) {
    if (fileSize(previous) !== null) unlinkSync(previous);
    if (size > logLimit) unlinkSync(file);
    else renameSync(file, previous);
  }
  appendFileSync(file, line, { mode: 0o600 });
}
