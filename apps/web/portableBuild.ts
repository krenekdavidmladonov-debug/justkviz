import { build, type Plugin } from 'vite';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Bundle independently of the hosting chunks. file:// cannot import ES modules
// or retrieve fonts and stylesheets from Hosting.
export function portableBuild(): Plugin {
  const root = fileURLToPath(new URL('.', import.meta.url));
  return {
    name: 'justkviz-portable',
    enforce: 'pre',
    async load(id) {
      if (!id.endsWith('/offline/portable-player.html?raw')) return;
      const template = await readFile(id.split('?')[0], 'utf8');
      const output = await build({
        root, configFile: false, envFile: false, publicDir: false, logLevel: 'warn',
        // The standalone player always ships the production React runtime, even from the dev server.
        esbuild: { jsxDev: false },
        define: { 'process.env.NODE_ENV': '"production"' },
        build: {
          write: false, cssCodeSplit: false, assetsInlineLimit: () => true,
          lib: { entry: 'src/features/offline/portableEntry.tsx', name: 'JustKviz', formats: ['iife'] },
          rollupOptions: { output: { inlineDynamicImports: true } },
        },
      });
      const files = (Array.isArray(output) ? output : [output]).flatMap(result => 'output' in result ? result.output : []);
      const js = files.find(file => file.type === 'chunk');
      const css = files.find(file => file.type === 'asset' && file.fileName.endsWith('.css'));
      if (!js || css?.type !== 'asset' || files.length !== 2) throw Error('Portable build requires one script and one stylesheet.');
      const html = template.replace('<!--STYLE-->', () => String(css.source))
        .replace('<!--SCRIPT-->', () => js.code.replace(/<\/script/giu, '<\\/script'));
      return 'export default ' + JSON.stringify(html);
    },
  };
}
