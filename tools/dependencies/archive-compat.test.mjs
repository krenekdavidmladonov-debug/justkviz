import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const require = createRequire(import.meta.url);
const cli = createRequire(require.resolve('firebase-tools/package.json'));

async function scratch(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'justkviz-archive-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function serve(t, files) {
  const server = createServer((req, res) => {
    const data = files.get(req.url);
    if (!data) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Length': data.length }).end(data);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return 'http://127.0.0.1:' + server.address().port;
}

// The CLI and node-gyp both honor proxy environment variables, even for local fixtures.
for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy']) delete process.env[key];

test('App Hosting tarball installs through both node-gyp header extraction paths', async t => {
  const superstatic = createRequire(cli.resolve('superstatic'));
  const re2 = createRequire(superstatic.resolve('re2'));
  const gyp = createRequire(re2.resolve('node-gyp/package.json'));

  const dir = await scratch(t);
  const version = process.versions.node;
  const prefix = 'node-v' + version;
  const source = path.join(dir, prefix);
  await mkdir(path.join(source, 'include', 'node'), { recursive: true });
  const header = '#define JUSTKVIZ_TEST 1\n';
  await writeFile(path.join(source, 'include', 'node', 'node.h'), header);
  await writeFile(path.join(source, 'ignored.txt'), 'excluded by node-gyp');

  const { createLocalBuildTarArchive } = cli('./lib/deploy/apphosting/util');
  const archive = await createLocalBuildTarArchive({ backendId: 'demo-justkviz-archive', localBuild: true }, dir, [prefix]);
  t.after(() => rm(archive, { force: true }));
  const files = new Map();
  const tarball = prefix + '-headers.tar.gz';
  const base = '/v' + version + '/';
  const lib = 'win-' + (process.arch === 'ia32' ? 'x86' : process.arch) + '/node.lib';
  const entries = [[tarball, await readFile(archive)], [lib, Buffer.from('synthetic import library')]];
  const sums = [];
  for (const [name, data] of entries) {
    files.set(base + name, data);
    sums.push(createHash('sha256').update(data).digest('hex') + '  ' + name);
  }
  files.set(base + 'SHASUMS256.txt', Buffer.from(sums.join('\n') + '\n'));
  const origin = await serve(t, files);
  for (const mode of ['file', 'stream']) {
    const cache = path.join(dir, mode);
    const args = [gyp.resolve('./bin/node-gyp.js'), 'install', '--devdir=' + cache, '--dist-url=' + origin, '--target=' + version];
    if (mode === 'file') args.push('--tarball=' + archive);
    await exec(process.execPath, args, { cwd: dir, timeout: 30000 });
    assert.equal(await readFile(path.join(cache, version, 'include', 'node', 'node.h'), 'utf8'), header);
    await assert.rejects(readFile(path.join(cache, version, 'ignored.txt')), { code: 'ENOENT' });
  }
});

test('Functions packaging and emulator ZIP download preserve the source bytes', async t => {
  const dir = await scratch(t);
  const source = path.join(dir, 'functions');
  await mkdir(source);
  const code = 'exports.synthetic = true;\n';
  await writeFile(path.join(source, 'index.js'), code);
  const { prepareFunctionsUpload } = cli('./lib/deploy/functions/prepareFunctionsUpload');
  const zipped = await prepareFunctionsUpload(dir, source, {}, []);
  t.after(() => rm(zipped.pathToSource, { force: true }));
  const packed = await prepareFunctionsUpload(dir, source, {}, [], undefined, { exportType: 'tar.gz' });
  t.after(() => rm(packed.pathToSource, { force: true }));
  const unpacked = path.join(dir, 'functions-unpacked');
  await mkdir(unpacked);
  await cli('tar').extract({ cwd: unpacked, file: packed.pathToSource });
  assert.equal(await readFile(path.join(unpacked, 'index.js'), 'utf8'), code);

  const zip = await readFile(zipped.pathToSource);
  const origin = await serve(t, new Map([['/fixture.zip', zip]]));
  const cache = path.join(dir, 'emulator-cache');
  const unzipDir = path.join(cache, 'ui-synthetic');
  const binaryPath = path.join(unzipDir, 'index.js');
  const manifest = cli('./lib/emulator/downloadableEmulators');
  t.mock.method(manifest, 'getDownloadDetails', () => ({
    downloadPath: path.join(cache, 'ui-synthetic.zip'), unzipDir, binaryPath,
    opts: { cacheDir: cache, namePrefix: 'ui-', remoteUrl: origin + '/fixture.zip',
      expectedSize: zip.length, expectedChecksum: createHash('md5').update(zip).digest('hex') },
  }));
  await cli('./lib/emulator/download').downloadEmulator('ui');
  assert.equal(await readFile(binaryPath, 'utf8'), code);
});
