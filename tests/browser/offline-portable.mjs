/* global window */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { chromium, expect } from '@playwright/test';
import { offlineEventFixture, offlinePrivateAnswer, offlinePrivateNote } from './offline-event-fixture.mjs';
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
  const f = await offlineEventFixture({ assets });
  try {
    const db = f.identity.db, eventId = f.eventId, event = db.doc('events/' + eventId);
    const { sessionId } = await f.call('createEventLiveSession', { eventId, expectedRevision: (await f.event()).revision });
    await f.call('goToSlide', { sessionId, expectedRevision: 0, position: 1 });
    const slides = await db.collection('quizSnapshots/' + f.snapshotId + '/slides').get();
    const image = slides.docs.find(s => s.get('kind') === 'image');
    const intro = slides.docs.find(s => s.get('kind') === 'intro');
    const external = 'https://media.example.org/question.png';
    await image.ref.update({ questionImage: external });
    await intro.ref.update({ backgroundImage: 'http://127.0.0.1/private', text: '</script><script>window.injected=true</script>' });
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
    assert(prepared?.exportId, 'Expected an authorized portable export');
    const row = prepared.slides.find(s => s.position === image.get('position'));
    const largeMedium = prepared.media.find(m => m.size === large.length);
    assert.equal(largeMedium?.sha256, largeFile.sha256);
    const synthetic = [row.prompt[0], row.revealed[0], largeMedium.index], offsets = [];
    const token = await require('firebase-admin/auth').getAuth(app).verifyIdToken(await f.user.getIdToken());
    const auth = { token, uid: token.uid };
    const io = {
      drive: (asset, quizId, offset) => readPortableDrivePart(asset, quizId, offset, {
        config: { vault },
        provider: { refresh: async () => ({ accessToken: 'synthetic' }), account: async () => account, folder: async () => folder },
        files: {
          download: async (_token, _account, ref) => { assert.deepEqual(ref, file); return drive.bytes; },
          downloadPart: async (_token, _account, ref, start) => {
            assert.deepEqual(ref, largeFile);
            offsets.push(start);
            return large.subarray(start, start + 8 * 1024 * 1024);
          },
        },
      }),
      external: async reference => {
        assert.equal(reference, external);
        return { contentType: 'image/png', total: assets[0].bytes.length, bytes: assets[0].bytes, etag: 'synthetic' };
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
      if (!synthetic.includes(Number(args.index))) return route.fallback();
      const part = await readPortableMedia(auth, args, env.projectId, io);
      return route.fulfill({ body: part.bytes, contentType: part.contentType, headers: { 'Access-Control-Allow-Origin': origin,
        'Access-Control-Expose-Headers': 'ETag, X-Total-Bytes', ETag: part.etag, 'X-Total-Bytes': String(part.total) } });
    });
    const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Uložit ZIP').click()]);
    const archive = path.join(directory, download.suggestedFilename());
    await download.saveAs(archive);
    const zip = await readFile(archive), dest = path.join(directory, 'extracted');
    const files = await extract(zip, dest);
    assert.match(files.get('NAVOD.txt').toString(), /Snímek \d+: médium chybí/u);
    const html = files.get('JustKviz-offline.html').toString();
    assert(!/PRIVATE_CONTACT|PRIVATE_PHONE|media\.example\.org|quiz-asset:/u.test(html));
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
    const network = [];
    offline.on('request', r => { if (/^https?:/u.test(r.url())) network.push(r.url()); });
    const player = await offline.newPage(), href = pathToFileURL(path.join(dest, 'JustKviz-offline.html')).href;
    await player.goto(href);
    assert.equal(await player.evaluate(() => window.injected), undefined);
    const [screen] = await Promise.all([player.waitForEvent('popup'), button(player,'Otevřít projektor').click()]);
    const jump = async text => {
      const option = player.locator('#jump option').filter({ hasText: text }).first();
      await player.locator('#jump').selectOption(await option.getAttribute('value'));
    };
    await jump('Syntetický image');
    await expect.poll(() => screen.locator('img').last().evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    assert(!((await screen.content()).includes(offlinePrivateAnswer) || (await screen.content()).includes(offlinePrivateNote)));
    await button(player, 'Odhalit odpověď').click();
    await expect(screen.locator('body')).toContainText(offlinePrivateAnswer + '_IMAGE');
    for (const kind of ['audio','video']) {
      await jump('Syntetický ' + kind);
      await button(player, 'Přehrát ukázku').click();
      const media = (kind === 'audio' ? player : screen).locator(kind).first();
      await expect.poll(() => media.evaluate(m => m.currentTime)).toBeGreaterThan(1.05);
      await button(player, 'Zastavit ukázku').click();
    }
    await player.locator('#jump').selectOption(String(prepared.slides.findIndex(s => s.recap)));
    await player.locator('#recap button').first().click();
    await expect(screen.locator('body')).toContainText(offlinePrivateAnswer);
    for (const round of [0,1]) {
      await player.locator('#round').selectOption({ index: round });
      for (const field of await player.locator('#scores input').all()) await field.fill('5.5');
      await button(player, round ? 'Konečné výsledky' : 'Průběžné výsledky').click();
      await expect(screen.locator('body')).toContainText(round ? 'QA01 · 11' : 'QA01 · 5,5');
    }
    await offline.close(); offline = await launchCold();
    offline.on('request', r => { if (/^https?:/u.test(r.url())) network.push(r.url()); });
    const reopened = await offline.newPage();
    await reopened.goto(href);
    await expect(reopened.locator('#scores input').first()).toHaveValue('5.5');
    await reopened.clock.install({ time: new Date(Date.now() + 8 * 86400000) });
    const [saved] = await Promise.all([reopened.waitForEvent('download'), button(reopened,'Uložit výsledky').click()]);
    const json = path.join(directory, 'portable-results.json'); await saved.saveAs(json);
    assert.deepEqual(network, []); await offline.close();
    await f.call('endLiveSession', { sessionId, expectedRevision: (await db.doc('sessions/' + sessionId).get()).get('revision') });
    await f.call('saveEventScore', { eventId, snapshotId: f.snapshotId, teamId: prepared.teams[0].id,
      roundId: prepared.rounds[0].id, halfPoints: 77, expectedRevision: 0, reason: '', requestId: randomUUID() });
    await page.getByLabel('Soubor výsledků').setInputFiles(json);
    await expect(page.getByText(/Online body se od přípravy změnily/u)).toBeVisible();
    await button(page,'Přepočítat náhled').click();
    const confirm = button(page,'Potvrdit výsledky a dokončit akci');
    await expect(confirm).toBeEnabled();
    assert.equal((await event.collection('scores').get()).size, 1);
    await confirm.click();
    await expect.poll(async () => (await f.event()).lifecycleStatus).toBe('completed');
    const scores = await event.collection('scores').get();
    assert.equal(scores.size, 20);
    assert.equal(scores.docs.filter(d => d.get('halfPoints') === 77).length, 1);
    await writeFile(path.join(directory,'portable-proof.json'), JSON.stringify({ bytes: zip.length, status: 'PASS', network, offsets, videoBytes: extractedVideo.length, files: [...files.keys()] }));
  } finally {
    await browser.close(); await f.dispose(); await sdk.deleteApp(app);
  }
}
