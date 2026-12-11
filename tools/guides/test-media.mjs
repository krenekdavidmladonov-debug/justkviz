import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { chapters, model, states, startHere, quickGuide, videos } from '../../apps/web/src/routes/admin/guides/guideContent.ts';
import { recordings } from '../../apps/web/src/routes/admin/guides/guideTiming.ts';
import { readSamples, withNarration } from './audio.mjs';

const [, , media, masters] = process.argv;
if (!media || !masters) throw Error('Použití: node tools/guides/test-media.mjs <MP4 a VTT> <WAV>');

// Our non-fragmented MP4 exports have one mdhd clock per track. Check both
// clocks independently so a truncated audio track cannot hide behind movie duration.
function boxes(buffer, name) {
  const result = [];
  for (let offset = 0; offset < buffer.length;) {
    const size = buffer.readUInt32BE(offset);
    assert.ok(size >= 8 && offset + size <= buffer.length, 'Neplatná velikost bloku MP4');
    if (buffer.toString('ascii', offset + 4, offset + 8) === name)
      result.push(buffer.subarray(offset + 8, offset + size));
    offset += size;
  }
  return result;
}

const catalogue = videos.map(v => withNarration(masters, v));
test('PDF odpovídá kapitolám, videím a taháku', async () => {
  const pdf = await PDFDocument.load(readFileSync(join(media, 'justkviz-prirucka.pdf')));
  const digest = createHash('sha256').update(JSON.stringify({ chapters, model, states, startHere, quickGuide, videos: catalogue })).digest('hex');
  assert.equal(pdf.getSubject(), 'guideContent ' + digest);
  assert.equal(pdf.getPageCount(), chapters.length + 2);
  for (const page of pdf.getPages()) {
    assert.ok(Math.abs(page.getWidth() - 595) < 5);
    assert.ok(Math.abs(page.getHeight() - 842) < 5);
  }
});

const stamp = ms => new Date(Math.round(ms)).toISOString().slice(11, 23);
for (const { id, narration, prerequisite } of catalogue) {
  test(id + ' – MP4, VTT a délka komentáře', () => {
    const { samples, narrationHash } = recordings[id];
    assert.equal(createHash('sha256').update(narration).digest('hex'), narrationHash);
    assert.equal(readSamples(masters, id), samples);
    assert.ok(narration.startsWith('V tomto videu') && narration.includes(prerequisite) && narration.includes('Co dál?'));
    const [header, ...blocks] = readFileSync(join(media, id + '.vtt'), 'utf8').trim().replaceAll('\r', '').split('\n\n');
    assert.equal(header, 'WEBVTT');
    const words = narration.split(' ');
    const { cues } = recordings[id];
    assert.equal(blocks.length, cues.length);
    for (const [i, [ms, word]] of cues.entries()) {
      const [next, end] = cues[i+1] ?? [samples/48-200, words.length];
      const [label, interval, ...lines] = blocks[i].split('\n');
      assert.equal(label, id + '-' + (i+1));
      assert.equal(interval, stamp(ms) + ' --> ' + stamp(next));
      assert.equal(lines.join(' '), words.slice(word, end).join(' ')
        .replace('Justkvíz offline s příponou há té em el', 'JustKviz-offline.html')
        .replace('klávesu ef', 'klávesu F'));
    }
    const bytes = readFileSync(join(media, id + '.mp4'));
    assert.ok(boxes(bytes, 'mdat')[0]?.length);
    const [movie] = boxes(bytes, 'moov');
    const tracks = boxes(movie, 'trak').map(track => {
      const [data] = boxes(track, 'mdia');
      const [clock] = boxes(data, 'mdhd');
      const kind = boxes(data, 'hdlr')[0].toString('ascii', 8, 12);
      const scale = clock.readUInt32BE(clock[0] === 1 ? 20 : 12);
      const ticks = clock[0] === 1 ? Number(clock.readBigUInt64BE(24)) : clock.readUInt32BE(16);
      // One frame at 25 fps also covers AAC encoder priming.
      assert.ok(Math.abs(ticks / scale - samples / 48000) <= 0.04, id + ' – nesouhlasí stopa ' + kind);
      if (kind === 'vide') {
        const [header] = boxes(track, 'tkhd');
        assert.equal(header.readUInt16BE(header.length - 8), 1920);
        assert.equal(header.readUInt16BE(header.length - 4), 1080);
      }
      return kind;
    });
    assert.deepEqual(tracks.sort(), ['soun', 'vide']);
  });
}
