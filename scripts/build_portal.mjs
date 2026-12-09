import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const reactDomEntry = require.resolve('react-dom');
const virtualReact = 'fluid-music-shared-react';

const result = await build({
  stdin: {
    contents: `import { createPortal } from 'react-dom';\nexport { createPortal };`,
    resolveDir: root,
    sourcefile: 'fluid-music-portal-entry.js',
    loader: 'js',
  },
  bundle: true,
  format: 'iife',
  globalName: 'FluidMusicDOM',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
  target: ['chrome120'],
  legalComments: 'inline',
  write: false,
  plugins: [{
    name: 'share-host-react',
    setup(build) {
      build.onResolve({ filter: /^react$/ }, () => ({ path: virtualReact, namespace: 'shared-react' }));
      build.onLoad({ filter: /.*/, namespace: 'shared-react' }, () => ({
        contents: 'module.exports = FluidMusicReact;',
        loader: 'js',
      }));
      build.onResolve({ filter: /^react-dom$/ }, () => ({ path: reactDomEntry }));
    },
  }],
});

process.stdout.write(result.outputFiles[0].text);
