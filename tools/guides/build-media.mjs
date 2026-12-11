import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { videos } from '../../apps/web/src/routes/admin/guides/guideContent.ts';
import { recordings } from '../../apps/web/src/routes/admin/guides/guideTiming.ts';
import { readSamples, selectedVideos, withNarration } from './audio.mjs';

const qr = createRequire(new URL('../../apps/web/package.json', import.meta.url))('qrcode');
const dir = process.argv[2] ?? 'output/guides';
mkdirSync(dir, { recursive: true });
const stamp = ms => new Date(Math.round(ms)).toISOString().slice(11, 23);
writeFileSync(join(dir, 'videos.json'), JSON.stringify(videos));
for (const video of selectedVideos()) {
  const { id, narration, next } = withNarration(dir, video);
  await qr.toFile(join(dir, id + '.png'), 'https://justkviz.cz/admin/navody#' + next, { width: 440, margin: 4 });
  if (process.argv.includes('--script-only')) continue;
  const { narrationHash, samples, cues } = recordings[id];
  if (createHash('sha256').update(narration).digest('hex') !== narrationHash)
    throw Error('Nový komentář vyžaduje nové audio a časování videa ' + id);
  if (process.argv.includes('--verify-audio') && readSamples(dir, id) !== samples)
    throw Error('Nesouhlasí délka WAV ' + id);
  let vtt = 'WEBVTT\n\n';
  const words = narration.split(' ');
  for (const [i, [ms, word]] of cues.entries()) {
    const [next, until] = cues[i + 1] ?? [samples / 48 - 200, words.length];
    const line = words.slice(word, until).join(' ')
      .replace('Justkvíz offline s příponou há té em el', 'JustKviz-offline.html')
      .replace('klávesu ef', 'klávesu F');
    const cut = line.length > 42 ? line.indexOf(' ', Math.floor(line.length / 2) - 3) : -1;
    vtt += id + '-' + (i + 1) + '\n' + stamp(ms) + ' --> ' + stamp(next) + '\n'
      + (cut > 0 ? line.slice(0, cut) + '\n' + line.slice(cut + 1) : line) + '\n\n';
  }
  writeFileSync(join(dir, id + '.vtt'), vtt.trimEnd() + '\n');
}
