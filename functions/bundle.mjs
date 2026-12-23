import { build } from 'esbuild';

// Keep the two worker-relative paths intact. The SDK and other packages stay external.
await build({
  absWorkingDir: import.meta.dirname, entryPoints: ['lib/index.js'], outfile: 'lib/index.js',
  bundle: true, allowOverwrite: true, sourcemap: true, platform: 'node', target: 'node22', format: 'esm',
  packages: 'external', external: ['./lib/drive/processor.js', './lib/drive/local-output.js'],
});
