import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { videos } from '../../apps/web/src/routes/admin/guides/guideContent.ts';

export function withNarration(folder, video) {
  const narration = readFileSync(join(folder, video.id + '.txt'), 'utf8').trim();
  return { ...video, narration };
}

export function selectedVideos() {
  const pos = process.argv.indexOf('--id');
  if (pos < 0) return videos;
  const video = videos.find(v => v.id === process.argv[pos + 1]);
  if (!video) throw Error('Neznámé ID videa');
  return [video];
}

export function readSamples(folder, id) {
  const wav = readFileSync(join(folder, id + '.wav'));
  if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE' ||
    wav.readUInt16LE(20) !== 1 || wav.readUInt32LE(24) !== 48000 || wav.readUInt16LE(22) !== 1 ||
    wav.readUInt16LE(34) !== 16) throw Error(id + ' musí být mono PCM 16 bit / 48 kHz');
  let offset = 12;
  while (offset + 8 <= wav.length && wav.toString('ascii', offset, offset + 4) !== 'data') {
    const size = wav.readUInt32LE(offset + 4);
    offset += 8 + size + size % 2;
  }
  const samples = wav.readUInt32LE(offset + 4) / 2;
  if (!Number.isInteger(samples) || !samples || offset + 8 + samples * 2 > wav.length)
    throw Error('Neúplné audio ' + id);
  return samples;
}
