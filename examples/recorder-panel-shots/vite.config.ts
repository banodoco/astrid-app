/**
 * The build for the Recorder panel's screenshots: the App's own stylesheet, the
 * App's own panel host, and the pack as it is checked out — nothing else.
 *
 * `ASTRID_CHECKOUT` is the Agent checkout the pack is read from (it is also
 * where the App's Tailwind config looks for pack UI classes, so the shots and
 * the App build generate the same CSS). Run it from the repository root:
 *
 *   ASTRID_CHECKOUT=/path/to/astrid-agent npx vite build --config examples/recorder-panel-shots/vite.config.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';

const repoRoot = path.resolve(__dirname, '../..');
const checkout = process.env.ASTRID_CHECKOUT?.trim();
if (!checkout) {
  throw new Error('ASTRID_CHECKOUT must be the Astrid Agent checkout holding the Recorder pack');
}
const realCheckout = fs.realpathSync(checkout);

export default defineConfig({
  root: __dirname,
  publicDir: path.resolve(repoRoot, 'public'),
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(repoRoot, 'src'),
      '@astrid/editor-sdk': path.resolve(repoRoot, 'src/sdk/index.ts'),
      // The pack itself, and the in-memory documents surface from its own tests.
      '@astrid': path.join(realCheckout, 'astrid'),
      '@astrid-tests': path.join(realCheckout, 'tests'),
      react: path.resolve(repoRoot, 'node_modules/react'),
      'react-dom': path.resolve(repoRoot, 'node_modules/react-dom'),
    },
    dedupe: ['react', 'react-dom'],
  },
  server: { fs: { allow: [repoRoot, realCheckout] } },
  build: {
    outDir: path.resolve(repoRoot, 'dist/recorder-panel-shots'),
    emptyOutDir: true,
    sourcemap: false,
  },
});
