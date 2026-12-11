import React from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, test, vi } from 'vitest';
import { AdminGuidesPage } from '../apps/web/src/routes/admin/AdminGuidesPage';
import { chapters, model, states, startHere, tiles, videos, videoFor } from '../apps/web/src/routes/admin/guides/guideContent';
import { recordings } from '../apps/web/src/routes/admin/guides/guideTiming';

const auth = vi.hoisted(() => ({ allowed: true }));
vi.mock('../apps/web/src/auth/AuthProvider', () => ({ useAuth: () => ({ can: () => auth.allowed }) }));
const path = 'apps/web/public/navody/';
test('the public directory contains only previews, never private files', () => {
  expect(readdirSync(path).sort()).toEqual(videos.map(v => v.id + '.jpg').sort());
  expect(readFileSync('storage.rules', 'utf8')).toBe(readFileSync('tests/access/storage.candidate.rules', 'utf8'));
});

test('every chapter has one video and every next link is valid', () => {
  expect(new Set(videos.map(v => v.id)).size).toBe(7);
  expect(videos.flatMap(v => [...v.chapterIds])).toEqual(chapters.map(c => c.id));
  for (const v of videos) {
    expect(videos.map(item => item.id)).toContain(v.next);
    expect(readFileSync(path + v.id + '.jpg').readUInt16BE()).toBe(0xffd8);
  }
});

test.each(videos)('timings for $id stay within its own recording', ({ id }) => {
  const recording = recordings[id];
  expect(recording.narrationHash).toMatch(/^[a-f0-9]{64}$/u);
  expect(recording.samples / 48000).toBeGreaterThanOrEqual(45);
  expect(recording.samples / 48000).toBeLessThanOrEqual(90);
  expect(recording.cues[0][1]).toBe(0);
  expect(recording.cues[0][0]).toBeLessThan(1000);
  for (const [i, [ms, word]] of recording.cues.entries()) {
    const next = recording.cues[i+1];
    expect(next?.[0] ?? recording.samples/48-200).toBeGreaterThan(ms);
    if (next) expect(next[1]).toBeGreaterThan(word);
  }
});

test('the admin page renders all chapters, actions, results, errors and links from the shared source', () => {
  vi.stubGlobal('React', React);
  const render = () => renderToStaticMarkup(<MemoryRouter initialEntries={['/admin/navody']}><AdminGuidesPage /></MemoryRouter>);
  auth.allowed = true;
  const html = render();
  expect(html).not.toMatch(/\/navody\/[^"]+\.(mp4|vtt|pdf)/u);
  expect(html).toContain('Stáhnout příručku');
  expect(html.match(/Přehrát video –/gu)).toHaveLength(videos.length);
  for (const v of videos) {
    const card = html.split('id="' + v.id + '"')[1]!.split('</section>')[0]!;
    expect(card).toContain(v.title);
    expect(card).toContain(v.summary);
    expect(card).toContain('/navody/' + v.id + '.jpg');
    expect(card).toContain('href="/admin/navody#' + v.next + '"');
    for (const chapter of v.chapterIds) expect(card).toContain('data-chapter="' + chapter + '"');
  }
  for (const text of [...model.flat(), ...states.flat(), startHere]) expect(html).toContain(text);
  for (const [label, ids] of tiles) {
    expect(html).toContain(label);
    for (const id of ids) expect(html).toContain('href="/admin/navody#' + id + '"');
  }
  for (const c of chapters) {
    expect(videoFor(c.id)).toBeDefined();
    const section = html.split('data-chapter="' + c.id + '"')[1]!.split('</details>')[0]!;
    expect(section).toContain(c.title);
    expect(section).toContain(c.intro);
    expect(section.match(/<li>/gu)).toHaveLength(c.steps.length);
    for (const item of [...c.steps, ...c.problems]) {
      for (const value of Object.values(item)) expect(section).toContain(value);
    }
  }
  auth.allowed = false;
  expect(render()).not.toContain('Přehrát video –');
  expect(render()).not.toContain('Stáhnout příručku');
  vi.unstubAllGlobals();
});
