import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('Windows launchers refuse Store virtualization before prompting, launching or installing', { skip: process.platform !== 'win32' }, async t => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'justkviz-launch-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const regular = path.join(temp, 'Normal Package'), virtual = path.join(temp, 'pACkages', 'Synthetic.App', 'localcache', 'Local');
  for (const dir of [regular, virtual]) await mkdir(dir, { recursive: true });
  const shell = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  for (const name of ['Pair.ps1', 'Start.ps1', 'Install-Logon.ps1']) {
    for (const [dir, local] of [[virtual, regular], [regular, virtual], [regular, regular]]) {
      const file = path.join(dir, name);
      await copyFile(path.join(import.meta.dirname, name), file);
      // The fixture contains no executable or client, so even the normal-path case stops at package validation.
      const result = spawnSync(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file],
        { env: { ...process.env, LOCALAPPDATA: local }, encoding: 'utf8', windowsHide: true, timeout: 10000 });
      assert.equal(result.status, 1);
      assert.equal(result.stderr.includes('Microsoft Store'), dir === virtual || local === virtual);
      if (dir === regular && local === regular) assert.match(result.stderr, /prepared portable package/u);
    }
  }
});
