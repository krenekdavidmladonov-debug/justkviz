import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

test('the Functions entry point registers live and print endpoints without loading the PDF stack', async () => {
  // Both media modules locate worker binaries relative to their own file.
  const workers = new Set(['processor', 'local-output'].map(name => new URL('../functions/lib/drive/' + name + '.js', import.meta.url).href));
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      assert.doesNotMatch(specifier, /^(?:pdf-lib|@pdf-lib\/fontkit|@fontsource\/noto-sans)(?:\/|$)/u);
      const resolved = nextResolve(specifier, context);
      workers.delete(resolved.url);
      return resolved;
    },
  });
  try {
    const handlers = await import('../functions/lib/index.js');
    assert.deepEqual([...workers], []);
    for (const name of ['generatePrintArtifact', 'revealAnswer', 'previewInterimResults', 'readRefereeEvent', 'saveRefereeScore']) {
      assert.equal(handlers[name].__endpoint.platform, 'gcfv2');
    }
  } finally {
    hooks.deregister();
  }
});
