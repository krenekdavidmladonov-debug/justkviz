import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSamples, selectedVideos, withNarration } from './audio.mjs';
import { recordings } from '../../apps/web/src/routes/admin/guides/guideTiming.ts';

// Each alignment entry pairs the start of a subtitle in ms with its first word.
// Supply fresh alignment after recording. Never infer timings from text length.
const folder = process.argv[2] ?? 'output/guides';
const alignment = JSON.parse(readFileSync(join(folder, 'alignment.json'), 'utf8'));
const selected = selectedVideos();
const measured = process.argv.includes('--id') ? { ...recordings } : {};
for (const video of selected) {
  const { id, narration } = withNarration(folder, video);
  const samples = readSamples(folder, id);
  const { cues } = alignment[id];
  if (!cues.length || cues[0][1] !== 0 ||
    cues.some(([ms, word], i) => !Number.isInteger(ms) || !Number.isInteger(word) || ms < 0 ||
      ms >= samples / 48 - 200 || word >= narration.split(' ').length ||
      (i > 0 && (ms <= cues[i-1][0] || word <= cues[i-1][1])))) throw Error('Neplatné časování ' + id);
  measured[id] = { narrationHash: createHash('sha256').update(narration).digest('hex'), samples, cues };
}
writeFileSync('apps/web/src/routes/admin/guides/guideTiming.ts', `// Measured 48 kHz narration masters including head and tail silence.
// Cue pairs are [milliseconds in video, first word index] aligned to speech.
export const recordings = ${JSON.stringify(measured, null, 2).replace(/\[\s+(\d+),\s+(\d+)\s+\]/gu, '[$1, $2]')} as const;
`);
