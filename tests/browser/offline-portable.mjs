/* global window */
import { EventEmitter } from 'node:events';
import { externalPart } from '../../functions/lib/media/external.js';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { chromium, expect } from '@playwright/test';
import { portableArtwork, portableCopy, tapeAnswer, recapAnswer } from './offline-portable-fixture.mjs';
import { offlineEventFixture, offlinePrivateNote } from './offline-event-fixture.mjs';
import { requireFullEmulatorEnvironment } from '../../tools/local-emulator-environment.mjs';
import { createTokenVault } from '../../functions/lib/email/token-vault.js';
import { readPortableDrivePart } from '../../functions/lib/drive/media-read.js';
import { readPortableMedia } from '../../functions/lib/media/portable-read.js';

const button = (page, name) => page.getByRole('button', { name, exact: true });
async function extract(zip, dest) {
  await mkdir(dest); await mkdir(path.join(dest, 'media'));
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  let pos = zip.readUInt32LE(end + 16);
  const files = new Map();
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    assert.equal(zip.readUInt32LE(pos), 0x02014b50);
    const length = zip.readUInt16LE(pos + 28);
    const name = zip.toString('utf8', pos + 46, pos + 46 + length);
    assert.match(name, /^(?:media\/(?:\d+\.[a-z0-9]+)?|JustKviz-offline\.html|NAVOD\.txt)$/u);
    const local = zip.readUInt32LE(pos + 42);
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    const start = local + 30 + length;
    const content = zip.subarray(start, start + zip.readUInt32LE(pos + 24));
    assert.equal(crc32(content), zip.readUInt32LE(pos + 16));
    if (name !== 'media/') {
      files.set(name, content);
      await writeFile(path.join(dest, name), content, { flag: 'wx' });
    }
    pos += 46 + length;
  }
  assert.equal(pos, end);
  return files;
}

export async function verifyPortableBackup({ assets, directory, signInOnline, origin }) {
  const env = requireFullEmulatorEnvironment(process.env, 'Portable ZIP');
  assert.equal(env.projectId, 'demo-filmovy-kviz-v2');
  assert.equal(process.env.FIREBASE_STORAGE_EMULATOR_HOST, '127.0.0.1:9199');
  const require = createRequire(new URL('../../functions/package.json', import.meta.url));
  const sdk = require('firebase-admin/app'), app = sdk.initializeApp({ projectId: env.projectId });
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH ?? chromium.executablePath(), args: ['--mute-audio'] });
  assets = await portableArtwork(browser, assets);
  const f = await offlineEventFixture({ assets });
  try {
    const db = f.identity.db, eventId = f.eventId, event = db.doc('events/' + eventId);
    for (let i = 11; i <= 15; i++) await f.call('adminAddEventTeam', { eventId, teamName: 'QA' + i, memberCount: 2, requestId: randomUUID() });
    const { sessionId } = await f.call('createEventLiveSession', { eventId, expectedRevision: (await f.event()).revision });
    const slides = await db.collection('quizSnapshots/' + f.snapshotId + '/slides').get();
    const image = slides.docs.find(s => s.get('kind') === 'image');
    const external = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Foto.png/640px-Foto.png';
    await portableCopy(slides, image, external);
    await slides.docs.find(s => s.get('kind') === 'end').ref.update({ backgroundImage: 'http://127.0.0.1/private' });
    await slides.docs.find(s => s.get('kind') === 'free' && s.get('position') > image.get('position')).ref.update({ backgroundImage: 'https://missing.example.org/absent.png' });
    await f.call('goToSlide', { sessionId, expectedRevision: 0, position: 1 });
    const drive = f.media[1];
    const ownerUid = f.user.uid, vault = createTokenVault('demo-key', Buffer.alloc(32, 31));
    const account = { permissionId: 'demo_account', email: f.identity.email }, folder = { id: 'demo_folder' };
    await f.memberRef.update({ role: 'owner' });
    await db.doc('driveConnections/' + ownerUid).set({ revision: 1, generation: 1, account, folder,
      refreshToken: vault.seal('synthetic', 'justkviz-drive:v1:' + ownerUid + ':refresh:1') });
    const file = { id: 'demo_file', folderId: folder.id, sha256: drive.sha256, mimeType: drive.contentType, size: drive.bytes.length,
      md5Checksum: createHash('md5').update(drive.bytes).digest('hex') };
    await db.doc('quizzes/' + f.quizId + '/mediaAssets/' + drive.assetId).update({
      storageBackend: 'drive', generation: 'drive:' + drive.sha256, sha256: drive.sha256,
      drive: { ownerUid, connectionGeneration: 1, accountPermissionId: account.permissionId, file },
    });
    // Keep the playable MP4 and append a valid ISO BMFF free-space box.
    const video = f.media.find(m => m.kind === 'video'), large = Buffer.alloc(50 * 1024 * 1024, 0x5a);
    video.bytes.copy(large);
    large.writeUInt32BE(large.length - video.bytes.length, video.bytes.length);
    large.write('free', video.bytes.length + 4);
    const largeFile = { id: 'demo_video', folderId: folder.id, mimeType: video.contentType, size: large.length,
      sha256: createHash('sha256').update(large).digest('hex'), md5Checksum: createHash('md5').update(large).digest('hex') };
    const videoRef = db.doc('quizzes/' + f.quizId + '/mediaAssets/' + video.assetId);
    await videoRef.update({ storageBackend: 'drive', size: large.length, generation: 'drive:' + largeFile.sha256, sha256: largeFile.sha256,
      drive: { ownerUid, connectionGeneration: 1, accountPermissionId: account.permissionId, file: largeFile } });
    const registration = (await event.collection('registrations').limit(1).get()).docs[0];
    await registration.ref.update({ email: 'PRIVATE_CONTACT@example.test', phone: 'PRIVATE_PHONE' });
    const query = { eventId, format: 'zip', expectedSnapshotId: f.snapshotId, expectedActorId: f.user.uid };
    const member = (await f.memberRef.get()).data();
    await f.memberRef.update({ permissions: member.permissions.filter(p => p !== 'event.answers.export') });
    await assert.rejects(f.call('prepareOfflineEvent', query), e => e.code === 'functions/permission-denied');
    await f.memberRef.set(member);
    const driveRef = db.doc('quizzes/' + f.quizId + '/mediaAssets/' + drive.assetId);
    const overLimit = 300 * 1024 * 1024 + 1;
    await driveRef.update({ size: overLimit, 'drive.file.size': overLimit });
    const future = await f.call('prepareOfflineEvent', query);
    const omitted = future.media.find(m => m.missing === 'soubor je pro zálohu příliš velký');
    assert(omitted, 'Oversized private Drive file must not block preparation');
    const exported = await event.collection('offlineExports').doc(future.exportId).get();
    assert.equal(exported.get('sources')[omitted.index], undefined);
    await driveRef.update({ size: file.size, 'drive.file.size': file.size });
    assert(future.media.some(m => m.missing?.includes('nezabezpečený')));
    await slides.docs.find(s => s.get('kind') === 'end').ref.update({ backgroundImage: '' });
    assert.deepEqual(Object.keys(future.teams[0]).sort(), ['id','name']);
    assert(!JSON.stringify(future).includes('PRIVATE_CONTACT'));
    await event.update({ startsAt: new Date('2021-01-01T12:00:00Z') });
    const online = await browser.newContext({ baseURL: origin, acceptDownloads: true });
    const page = await online.newPage();
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
    });
    await signInOnline(page, f.identity);
    await page.goto('/admin/events/' + eventId);
    await page.evaluate(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }));
    const [response] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/prepareOfflineEvent') && r.request().method() === 'POST'),
      button(page, 'Stáhnout offline zálohu').click()]);
    const prepared = (await response.json()).result;
    let retry = false;
    const unavailable = prepared.slides.find(s => s.kind === 'free' && s.background.length).backdrop;
    assert(prepared?.exportId, 'Expected an authorized portable export');
    const row = prepared.slides.find(s => s.position === image.get('position'));
    const largeMedium = prepared.media.find(m => m.size === large.length);
    assert.equal(largeMedium?.sha256, largeFile.sha256);
    const synthetic = [unavailable, row.prompt[0], row.revealed[0], largeMedium.index], offsets = [];
    const token = await require('firebase-admin/auth').getAuth(app).verifyIdToken(await f.user.getIdToken());
    const auth = { token, uid: token.uid };
    const io = {
      drive: (asset, quizId, offset) => readPortableDrivePart(asset, quizId, offset, {
        config: { vault },
        provider: { refresh: async () => ({ accessToken: 'synthetic' }), account: async () => account, folder: async () => folder },
        files: {
          verify: async (_token, _account, ref) => { assert.deepEqual(ref, file); },
          download: async (_token, _account, ref) => { assert.deepEqual(ref, file); return drive.bytes; },
          downloadPart: async (_token, _account, ref, start) => {
            assert.deepEqual(ref, largeFile);
            offsets.push(start);
            return large.subarray(start, start + 8 * 1024 * 1024);
          },
        },
      }),
      external: async reference => {
        assert([external, 'https://missing.example.org/absent.png'].includes(reference));
        return externalPart(reference, 'image', 0, {
          resolve: async () => ['93.184.216.34'],
          request: (_url, options, respond) => {
            const req = new EventEmitter();
            req.end = () => {
              const accepted = options.headers['User-Agent'] === 'JustKviz-Media/1';
              const res = Object.assign(new EventEmitter(), { statusCode: accepted ? 200 : 403, headers: { 'content-type': 'image/png' }, destroy() {} });
              respond(res);
              if (accepted) res.emit('data', assets[0].bytes);
              res.emit('end'); req.emit('close');
            };
            return req;
          },
        });
      },
    };
    const legacyQuery = { portable: prepared.exportId, eventId, index: String(largeMedium.index), offset: '0' };
    await assert.rejects(readPortableMedia(auth, legacyQuery, env.projectId, io), e => e.code === 'failed-precondition');
    await assert.rejects(readPortableMedia(auth, { ...legacyQuery, integrity: 'sha256' }, env.projectId, {
      ...io, drive: async () => {
        await videoRef.update({ 'drive.file.id': 'changed_id' });
        return large.subarray(0, 8 * 1024 * 1024);
      },
    }), e => e.code === 'failed-precondition');
    await videoRef.update({ 'drive.file.id': largeFile.id });
    // Only replace the external providers. Exercise the server reader against real demo membership and export records.
    await page.route('**/readQuizMedia?*', async route => {
      const args = Object.fromEntries(new URL(route.request().url()).searchParams);
      if (!retry && Number(args.index) === unavailable) {
        return route.fulfill({ status: 403, headers: { 'Access-Control-Allow-Origin': origin } });
      }
      if (!synthetic.includes(Number(args.index))) return route.fallback();
      const part = await readPortableMedia(auth, args, env.projectId, io);
      return route.fulfill({ body: part.bytes, contentType: part.contentType, headers: { 'Access-Control-Allow-Origin': origin,
        'Access-Control-Expose-Headers': 'ETag, X-Total-Bytes', ETag: part.etag, 'X-Total-Bytes': String(part.total) } });
    });
    const summary = page.locator('section.event-section').filter({ hasText: 'Kvíz bez připojení' }).last();
    await expect(button(page, 'Stáhnout offline zálohu')).toHaveClass(/primary-button/u);
    await expect(button(page, 'Uložit ZIP')).toHaveClass(/secondary-button/u);
    const before = prepared.media.filter(m => m.missing).length;
    const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Uložit ZIP').click()]);
    await expect(summary).toContainText('V uloženém ZIPu chybí médií: ' + (before + 1));
    await expect(summary.locator('li').filter({ hasText: 'soubor není dostupný nebo má nepodporovaný formát' }).first()).toContainText('Snímek');
    const archive = path.join(directory, download.suggestedFilename());
    await download.saveAs(archive);
    const zip = await readFile(archive), dest = path.join(directory, 'extracted');
    const files = await extract(zip, dest);
    assert.match(files.get('NAVOD.txt').toString(), /Snímek \d+: médium chybí/u);
    const html = files.get('JustKviz-offline.html').toString();
    assert(!/PRIVATE_CONTACT|PRIVATE_PHONE|upload\.wikimedia\.org|quiz-asset:/u.test(html.split('<script id="player">')[0]));
    assert(html.includes("default-src 'none'"));
    assert.deepEqual(offsets, [0, 8, 16, 24, 32, 40, 48].map(mib => mib * 1024 * 1024));
    const extractedVideo = files.get('media/' + largeMedium.index + '.mp4');
    assert.equal(extractedVideo.length, large.length);
    assert.equal(createHash('sha256').update(extractedVideo).digest('hex'), largeFile.sha256);
    for (const asset of assets.filter(a => a.kind !== 'video')) assert([...files.values()].some(bytes => bytes.equals(asset.bytes)), 'Missing ' + asset.contentType);
    const launchCold = () => chromium.launchPersistentContext(path.join(process.env.OFFLINE_QA_PROFILE_ROOT, 'portable'), {
      executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH ?? chromium.executablePath(), offline: true, serviceWorkers: 'block',
      acceptDownloads: true, args: ['--mute-audio'],
    });
    let offline = await launchCold();
    const network = [], errors = [];
    offline.on('page', p => p.on('pageerror', e => errors.push(e.message)));
    offline.on('request', r => { if (/^https?:/u.test(r.url())) network.push(r.url()); });
    const player = await offline.newPage(), href = pathToFileURL(path.join(dest, 'JustKviz-offline.html')).href;
    const screens = path.join(directory, 'screenshoty');
    await mkdir(screens);
    const dimensions = { width: 1440, height: 810 };
    const host = await online.newPage(), projector = await online.newPage();
    await online.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.href === external) return route.fulfill({ body: assets[0].bytes, contentType: 'image/png' });
      if (url.hostname !== '127.0.0.1') return route.abort();
      if (url.pathname.endsWith('/readQuizMedia') && url.searchParams.get('reference') === drive.reference) {
        return route.fulfill({ body: drive.bytes, contentType: drive.contentType, headers: { 'Access-Control-Allow-Origin': origin } });
      }
      return route.continue();
    });
    await Promise.all([host.goto('/admin/live/' + sessionId), projector.goto('/projector/' + sessionId), player.goto(href)]);
    assert.equal(await player.evaluate(() => window.injected), undefined);
    await expect(button(player, 'Otevřít projektor')).toBeVisible();
    await player.evaluate(() => { window.originalOpen = window.open; window.open = () => null; });
    await button(player, 'Otevřít projektor').click();
    await expect(player.getByRole('alert')).toContainText('Povolte vyskakovací okna');
    await player.evaluate(() => { window.open = window.originalOpen; });
    const [screen] = await Promise.all([player.waitForEvent('popup'), button(player, 'Otevřít projektor').click()]);
    await Promise.all([host, projector, player, screen].map(async p => {
      await p.setViewportSize(dimensions); await p.emulateMedia({ reducedMotion: 'reduce' });
    }));
    const pair = async (name, selector, left = projector, right = screen) => {
      const snapshots = await Promise.all([left, right].map(async (p, index) => {
        const subject = p.locator(selector).first();
        await expect(subject).toBeVisible();
        await expect(subject.getByText('Načítám obrázek…', { exact: true })).toHaveCount(0);
        await expect.poll(() => subject.locator('img').evaluateAll(images => images.every(img => img.complete && img.naturalWidth > 0))).toBe(true);
        await p.mouse.move(0, 0);
        await p.screenshot({ path: path.join(screens, name + (index ? '-offline.png' : '-online.png')), animations: 'disabled' });
        return subject.evaluate(root => Array.from(root.querySelectorAll('h1,h2,p,strong,li,[role=row],img'), el => [el.tagName, el.textContent, el.getAttribute('alt')]));
      }));
      assert.deepEqual(snapshots[1], snapshots[0], name);
    };
    const revision = async () => (await db.doc('sessions/' + sessionId).get()).get('revision');
    const live = async (name, extra) => f.call(name, { sessionId, expectedRevision: await revision(), ...extra });
    const jump = async (p, question) => {
      await button(p, 'Přejít na otázku').click();
      await button(p, '1. kolo, otázka ' + question).click();
    };
    await pair('01-uvod', '.slide-renderer.kind-intro');
    await Promise.all([jump(player, 2), live('goToSlide', { position: image.get('position') })]);
    for (const p of [projector, screen, host, player]) await expect(p.locator('img[data-role="question-image"]').first()).toBeVisible();
    await pair('02-otazka', '.slide-renderer.kind-image');
    await pair('03-moderator', '.live-preview-stage', host, player);
    const actions = async p => p.locator('.primary-live-controls button, .live-question-navigator button, .event-night-controls button').allTextContents();
    assert.deepEqual(await actions(player), await actions(host));
    assert(!((await screen.content()).includes(tapeAnswer) || (await screen.content()).includes(offlinePrivateNote)));
    assert.equal(await screen.evaluate(() => window.opener), null);
    assert(!(await screen.content()).includes('Nechte týmům chvíli'));
    await player.locator('input[webkitdirectory]').setInputFiles(dest);
    await expect.poll(() => screen.locator('img[data-role="question-image"]').evaluate(img =>
      img.src.startsWith('blob:') && img.naturalWidth > 0)).toBe(true);
    await Promise.all([button(player, 'Odhalit odpověď').click(), live('revealAnswer', {})]);
    await expect(screen.locator('body')).toContainText(tapeAnswer);
    for (const p of [projector, screen]) await expect(p.locator('img[data-role="answer-image"]').first()).toBeVisible();
    await pair('04-odhaleni', '.slide-renderer.mode-recap');
    await button(player, 'Skrýt odpověď').click();
    await expect(screen.locator('body')).not.toContainText(tapeAnswer);
    for (const [index, kind] of ['video', 'audio'].entries()) {
      await jump(player, index + 3);
      await button(player, 'Play').click();
      const media = (kind === 'audio' ? player : screen).locator(kind).first();
      await expect.poll(() => media.evaluate(m => m.currentTime)).toBeGreaterThan(1.05);
      await button(player, 'Stop').click();
    }
    await button(player, 'Další →').click();
    await live('goToSlide', { position: prepared.slides.find(s => s.recap).position });
    await expect(screen.locator('body')).not.toContainText(tapeAnswer);
    await Promise.all([button(player, 'Odhalit další odpověď').click(),
      live('selectRecapQuestion', { position: prepared.slides.find(s => s.question).position })]);
    for (const p of [screen, projector]) await expect(p.locator('body')).toContainText(recapAnswer);
    await pair('05-rekapitulace', '.slide-renderer.mode-recap');
    assert.equal(prepared.teams.length, 15);
    await button(player, 'Týmy a bodování').click();
    const points = [4,4,3.5,3,2.5,2.5,2,2,2,1.5,1.5,1,1,0.5,0];
    const [other, rival] = await Promise.all(['QA03', 'QA01'].map(async name => {
      const tab = await offline.newPage();
      await tab.goto(href);
      await button(tab, 'Týmy a bodování').click();
      await tab.getByLabel('Kolo připraveného kvízu').selectOption(prepared.rounds[0].id);
      await tab.getByLabel('Body — ' + name).fill(name === 'QA03' ? '3,5' : '1');
      return tab;
    }));
    for (const [i, round] of prepared.rounds.entries()) {
      await player.getByLabel('Kolo připraveného kvízu').selectOption(round.id);
      const scores = [];
      for (const team of prepared.teams) {
        const value = i ? 1 : points[Number(team.name.slice(2)) - 1];
        if (i || team.name !== 'QA03') await player.getByLabel('Body — ' + team.name, { exact: true }).fill(String(value));
        scores.push({ teamId: team.id, halfPoints: value * 2, expectedRevision: 0, reason: '' });
      }
      await button(player, 'Uložit body celého kola').click();
      await expect(player.getByText('Body kola jsou potvrzené.')).toBeVisible();
      if (!i) {
        await button(other, 'Uložit body celého kola').click();
        await expect(player.getByLabel('Body — QA03')).toHaveValue('3,5');
        await expect(other.getByLabel('Body — QA01')).toHaveValue('4');
        await expect(rival.locator('.score-conflict')).toContainText('Aktuálně uloženo');
        await expect(rival.getByLabel('Body — QA01')).toHaveValue('1');
        await Promise.all([other.close(), rival.close()]);
      }
      await f.call('saveEventScore', { eventId, snapshotId: f.snapshotId, roundId: round.id, scores, requestId: randomUUID() });
    }
    await button(player, 'Zpět do kvízu').click();
    for (const p of [host, player]) {
      await button(p, 'Průběžné výsledky').click();
      await button(p, 'Ukázat sálu').click();
    }
    await pair('06-prubezne', '.sm-scene-interim');
    assert(!(await screen.content()).includes(recapAnswer));
    for (const p of [host, player]) {
      await button(p, 'Zavřít průběžné výsledky').click();
      await button(p, 'Přejít na otázku').click();
      await button(p, 'Finální výsledky').click();
    }
    await pair('07-finale', '.sm-scene-intro');
    const teams = [];
    for (let rank = new Set(points).size; rank > 0; rank--) {
      await Promise.all([host, player].map(p => button(p, 'Odhalit další místo').click()));
      for (const p of [screen, projector]) await expect(p.locator(rank === 1 ? '.sm-winner-place' : '.sm-feature-number')).toHaveText(rank + '.');
    }
    await pair('08-vitezove', '.sm-winner-scene');
    for (let i = 0; i < 3; i++) {
      await Promise.all([host, player].map(p => button(p, i ? 'Další strana výsledků' : 'Zobrazit konečné pořadí').click()));
      for (const p of [screen, projector]) await expect(p.locator('.sm-final-table .sm-page')).toHaveText('Strana ' + (i + 1) + ' / 3');
      await pair('09-konecne-' + (i + 1), '.sm-scene-table');
      teams.push(...await screen.locator('.sm-row').evaluateAll(rows => rows.map(r => [r.children[0].textContent, r.children[1].textContent])));
    }
    assert.deepEqual(teams, points.map((v, i) => [[...new Set(points)].indexOf(v) + 1 + '.', 'QA' + String(i + 1).padStart(2, '0')]));
    assert.deepEqual(errors, []);
    await button(player, 'Další →').click();
    await expect(screen.locator('.kind-end')).toBeVisible();
    await screen.emulateMedia({ reducedMotion: 'no-preference' });
    await button(player, '← Předchozí').click();
    await expect(screen.locator('.sm-scene-intro.sm-animate')).toBeVisible();
    await offline.close(); offline = await launchCold();
    offline.on('request', r => { if (/^https?:/u.test(r.url())) network.push(r.url()); });
    offline.on('page', p => p.on('pageerror', e => errors.push(e.message)));
    const reopened = await offline.newPage();
    await reopened.goto(href);
    await button(reopened, 'Týmy a bodování').click();
    await reopened.getByLabel('Kolo připraveného kvízu').selectOption(prepared.rounds[0].id);
    await expect(reopened.getByLabel('Body — QA03')).toHaveValue('3,5');
    await button(reopened, 'Zpět do kvízu').click();
    await reopened.clock.install({ time: new Date(Date.now() + 8 * 86400000) });
    const [saved] = await Promise.all([reopened.waitForEvent('download'), button(reopened,'Uložit výsledky').click()]);
    const json = path.join(directory, 'portable-results.json'); await saved.saveAs(json);
    assert.deepEqual(network, []); assert.deepEqual(errors, []); await offline.close();
    // A second real export after scores were recorded and the host recovered
    // provides a ready-to-open demonstration without a pre-existing browser profile.
    retry = true;
    // Keep the injection sentinel and diagnostic notes confined to the first export.
    const beforeDemo = await db.collection('quizSnapshots/' + f.snapshotId + '/slides').get();
    const changed = beforeDemo.docs.filter(s => s.id !== image.id && s.get('moderatorNote'));
    await Promise.all(changed.map(s => s.ref.update({ moderatorNote: '' })));
    const [again] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/prepareOfflineEvent') && r.request().method() === 'POST'),
      button(page, 'Stáhnout offline zálohu').click()]);
    const demo = (await again.json()).result;
    assert(demo.scores.length === 30 && demo.scores.every(s => s.halfPoints !== null));
    const [ready] = await Promise.all([page.waitForEvent('download'), button(page, 'Uložit ZIP').click()]);
    await ready.saveAs(path.join(directory, 'JustKviz-demo.zip'));
    await expect(summary).toContainText('V uloženém ZIPu chybí médií: 0');
    await extract(await readFile(path.join(directory, 'JustKviz-demo.zip')), path.join(directory, 'demo'));
    // Synchronization checks the first export against its original snapshot, including private notes.
    await Promise.all(changed.map(s => s.ref.update({ moderatorNote: s.get('moderatorNote') })));
    await f.call('endLiveSession', { sessionId, expectedRevision: (await db.doc('sessions/' + sessionId).get()).get('revision') });
    await f.call('saveEventScore', { eventId, snapshotId: f.snapshotId, teamId: prepared.teams[0].id,
      roundId: prepared.rounds[0].id, halfPoints: 77, expectedRevision: 1, reason: 'Souběžná oprava', requestId: randomUUID() });
    await page.getByLabel('Soubor výsledků').setInputFiles(json);
    await expect(page.getByText(/Online body se od přípravy změnily/u).first()).toBeVisible();
    await page.locator('select[name=cell1]').selectOption('offline');
    await page.locator('input[name=reason]').fill('Ověřeno v místním zápisu');
    await button(page,'Přepočítat náhled').click();
    const confirm = button(page,'Potvrdit výsledky a dokončit akci');
    await expect(confirm).toBeEnabled();
    assert.equal((await event.collection('scores').get()).size, 30);
    await confirm.click();
    await expect.poll(async () => (await f.event()).lifecycleStatus).toBe('completed');
    const scores = await event.collection('scores').get();
    assert.equal(scores.size, 30);
    assert.equal(scores.docs.filter(d => d.get('halfPoints') === 77).length, 1);
    await writeFile(path.join(directory,'portable-proof.json'), JSON.stringify({ bytes: zip.length, status: 'PASS', network, offsets, videoBytes: extractedVideo.length, files: [...files.keys()] }));
  } finally {
    await browser.close(); await f.dispose(); await sdk.deleteApp(app);
  }
}
