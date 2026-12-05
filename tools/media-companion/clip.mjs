import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { ClipError, clipLimits, createYouTubeClip, runBoundedProcess } from '../media-worker/clip.mjs';
import { downloadMp4Section } from '../media-worker/mp4-section.mjs';

export const failureReasons = Object.freeze(['source-too-large', 'output-too-large', 'deadline-exceeded',
  'source-unavailable', 'format-unavailable', 'network', 'invalid-media', 'process-failed']);
export const safeReason = value => failureReasons.includes(value) ? value : 'process-failed';

const patterns = [
  ['source-unavailable', /sign in to confirm|login required|private video|video (?:is )?unavailable|(?:video|content) (?:has been|was) (?:removed|deleted|blocked)|age[- ]restricted|confirm your age|not (?:made .*?available|available) in your (?:country|region)|blocked .*?in your country|members.only/iu],
  ['source-too-large', /larger than max.filesize|larger than max file size|exceeds (?:the )?(?:maximum|max) file ?size/iu],
  ['network', /HTTP Error (?:408|429|5\d\d)|timed? out|connection (?:reset|refused|aborted)|network is unreachable|temporary failure in name resolution|unable to resolve|remote end closed/iu],
  ['format-unavailable', /requested format (?:is )?not available|no (?:suitable |video )?formats (?:found|available)/iu],
];

// Inspect only bounded, transient stderr. A terminal availability diagnosis wins over an earlier retry warning.
async function downloadWithReason(command, args, options, spawnProcess) {
  let reasonIndex = patterns.length, tail = '';
  const observe = (...parameters) => {
    const child = spawnProcess(...parameters);
    child.stderr.on('data', chunk => {
      const window = tail + chunk.toString('utf8');
      for (let i = 0; i < reasonIndex; i++) {
        if (patterns[i][1].test(window)) { reasonIndex = i; break; }
      }
      tail = window.slice(-256);
    });
    return child;
  };
  // The range downloader and the whole-track path both use the same job deadline.
  // yt-dlp can silently skip --max-filesize with exit 0. The bounded stdout writer
  // enforces exactly the same remaining byte cap and reports source-too-large.
  const flags = args.flatMap((arg, index) => {
    if (arg === '--max-filesize' || args[index - 1] === '--max-filesize') return [];
    return ['--retries', '--fragment-retries'].includes(args[index - 1]) ? ['3'] : [arg];
  });
  try {
    const result = await runBoundedProcess(command, flags, options, observe);
    if (options.stdoutFile && patterns[reasonIndex]?.[0] === 'source-too-large') throw new ClipError('source-too-large');
    return result;
  } catch (error) {
    if (error.code === 'process-failed' && reasonIndex < patterns.length) throw new ClipError(patterns[reasonIndex][0]);
    throw error;
  }
}

// The Linux processor uses the original worker entry point and its original downloader policy.
export async function createCompanionClip(source, config, { spawnProcess = spawn, downloadSection = downloadMp4Section,
  runProcess = runBoundedProcess, onProgress } = {}) {
  let sectionFailure, phase, tool, outputSize, shortOutput = false;
  try {
    return await createYouTubeClip(source, config, {
      onProgress(event) { phase = event.phase; tool = undefined; },
      async runProcess(command, args, options) {
        tool = command === config.ytDlpPath ? 'ytDlp' : command === config.ffmpegPath ? 'ffmpeg' : 'ffprobe';
        if (tool === 'ytDlp' && !args.includes('--version')) {
          if (phase === 'tools') phase = 'select-format';
          onProgress?.(phase, tool);
          return downloadWithReason(command, args, options, spawnProcess);
        }
        onProgress?.(phase, tool);
        const result = await runProcess(command, args, options);
        if (phase === 'verify' && tool === 'ffprobe' && outputSize >= clipLimits.outputBytes - 65536) {
          try { shortOutput = Number(JSON.parse(result.stdout).format?.duration) < source.endSeconds - source.startSeconds - 0.3; }
          catch { /* The worker reports malformed probe output as invalid-media. */ }
        }
        if (tool === 'ffmpeg' && args.includes('-fs')) outputSize = (await stat(args.at(-1))).size;
        return result;
      },
      async downloadSection(...args) {
        tool = 'http'; onProgress?.(phase, tool);
        try { return await downloadSection(...args); }
        catch (error) { sectionFailure = safeReason(error?.code); throw error; }
      },
    });
  } catch (error) {
    let code = error?.code === 'deadline-exceeded' ? error.code : sectionFailure ?? safeReason(error?.code);
    // ffmpeg may exit successfully at -fs with a shortened stream just below the cap.
    if (phase === 'verify' && code === 'invalid-media' && shortOutput) code = 'output-too-large';
    const failure = new ClipError(code);
    failure.phase = phase ?? 'setup';
    failure.tool = tool;
    throw failure;
  }
}
