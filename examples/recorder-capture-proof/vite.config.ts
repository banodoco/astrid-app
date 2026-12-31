/**
 * The build for the capture proof: the App's own page, and the Recorder pack as
 * it is checked out, with nothing of the App's own recorder in the way.
 *
 * `ASTRID_CHECKOUT` is the Agent checkout the pack is read from. The page
 * imports the four modules under proof through their real paths, so what is
 * measured is the pack's own code and not a copy of it.
 *
 * `ui/recorder/engine.ts` is arrived at through `virtual:recorder-engine`, which
 * the plugin below fills in: the real module when the pack commit has one, and a
 * module that says so plainly when it does not. A missing engine must not break
 * the build, because the proof is pointed at whatever pack commit is under test.
 *
 *   ASTRID_CHECKOUT=/path/to/astrid-agent npx vite build --config examples/recorder-capture-proof/vite.config.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const repoRoot = path.resolve(__dirname, '../..');
const checkout = process.env.ASTRID_CHECKOUT?.trim();
if (!checkout) {
  throw new Error('ASTRID_CHECKOUT must be the Astrid Agent checkout holding the Recorder pack');
}
const realCheckout = fs.realpathSync(checkout);
const engineCheckout = fs.realpathSync(process.env.ASTRID_ENGINE_CHECKOUT?.trim() || checkout);
const ENGINE = path.join(engineCheckout, 'astrid/packs/recorder/ui/recorder/engine.ts');

const RECORDER = path.join(realCheckout, 'astrid/packs/recorder/ui/recorder');
const COPY_MODULES = {
  services: path.join(RECORDER, 'services.ts'),
  downloads: path.join(RECORDER, 'views/record/downloadsCopy.ts'),
  playable: path.join(RECORDER, 'playable.ts'),
  run: path.join(RECORDER, 'views/record/run.ts'),
};

/**
 * `virtual:recorder-copy`: the pack's own services (and with them its browser
 * file sink), the automatic copy of a take, and the one file a take is played
 * and downloaded as — or a stub that says so when the pack commit predates them.
 */
function copyModule(): Plugin {
  const name = 'virtual:recorder-copy';
  const resolved = `\0${name}`;
  const present = Object.values(COPY_MODULES).every((file) => fs.existsSync(file));
  return {
    name: 'recorder-copy-module',
    resolveId: (source) => (source === name ? resolved : undefined),
    load: (source) =>
      source === resolved
        ? present
          ? `export { createServices } from ${JSON.stringify(COPY_MODULES.services)};\n` +
            `export { copyOutcome, copyTake, downloadTake } from ${JSON.stringify(COPY_MODULES.downloads)};\n` +
            `export { playable } from ${JSON.stringify(COPY_MODULES.playable)};\n` +
            `export { fileName } from ${JSON.stringify(COPY_MODULES.run)};\n` +
            `export const COPY_PRESENT = true;\n`
          : `export const COPY_PRESENT = false;\n` +
            ['createServices', 'copyOutcome', 'copyTake', 'downloadTake', 'playable', 'fileName']
              .map((symbol) => `export const ${symbol} = undefined;\n`)
              .join('')
        : undefined,
  };
}

/** `virtual:recorder-engine`: the pack's engine, or a stub that says it is absent. */
function engineModule(): Plugin {
  const name = 'virtual:recorder-engine';
  const resolved = `\0${name}`;
  const present = fs.existsSync(ENGINE);
  return {
    name: 'recorder-engine-module',
    resolveId: (source) => (source === name ? resolved : undefined),
    load: (source) =>
      source === resolved
        ? present
          ? `export { createRecorderEngine } from ${JSON.stringify(ENGINE)};\n` +
            `export const ENGINE_PRESENT = true;\nexport const ENGINE_AT = ${JSON.stringify(ENGINE)};\n`
          : `export const ENGINE_PRESENT = false;\nexport const ENGINE_AT = ${JSON.stringify(ENGINE)};\n` +
            `export const createRecorderEngine = () => {\n` +
            `  throw new Error('this pack commit has no ui/recorder/engine.ts');\n};\n`
        : undefined,
  };
}

export default defineConfig({
  root: __dirname,
  publicDir: path.resolve(repoRoot, 'public'),
  plugins: [engineModule(), copyModule()],
  resolve: {
    alias: {
      // The pack's services build a schema checker from the editor SDK; the page
      // takes only that one function, not the SDK's whole surface.
      '@astrid/editor-sdk': path.resolve(repoRoot, 'src/sdk/documentSchema.ts'),
      '@': path.resolve(repoRoot, 'src'),
      '@astrid': path.join(realCheckout, 'astrid'),
      '@astrid-tests': path.join(realCheckout, 'tests'),
    },
  },
  server: { fs: { allow: [repoRoot, realCheckout, engineCheckout] } },
  build: {
    outDir: path.resolve(repoRoot, 'dist/recorder-capture-proof'),
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        index: path.resolve(__dirname, 'index.html'),
        worklet: path.resolve(__dirname, 'worklet-csp.html'),
        workletBlob: path.resolve(__dirname, 'worklet-blob-csp.html'),
      },
    },
  },
});
