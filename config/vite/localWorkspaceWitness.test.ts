// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { build, createServer, preview, type Plugin, type PreviewOptions } from 'vite';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalWorkspaceEntryWitnessPlugin, resolveLocalWorkspaceProxy } from './vite.config';
import { LOCAL_WORKSPACE_ENTRY_META_NAME } from '../../src/app/localWorkspaceWitness';

const INDEX_HTML = '<!doctype html><html><head><title>Astrid</title></head><body><div id="root"></div></body></html>';
const WITNESS = `<meta name="${LOCAL_WORKSPACE_ENTRY_META_NAME}" content="1">`;

const roots: string[] = [];
afterAll(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

function newRoot(): string {
  // realpath keeps Vite's build input and outDir on one canonical path (macOS /var -> /private/var).
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'astrid-witness-')));
  roots.push(root);
  writeFileSync(join(root, 'index.html'), INDEX_HTML);
  return root;
}

const fetchText = async (url: string, path = '/'): Promise<string> => (await fetch(new URL(path, url))).text();

/** A real `vite` dev server running the witness plugin over a minimal root. */
async function devServer(plugin: Plugin) {
  const server = await createServer({
    root: newRoot(),
    configFile: false,
    logLevel: 'silent',
    plugins: [plugin],
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  return { server, url: server.resolvedUrls!.local[0] };
}

/** A real `vite` preview server over a prebuilt dist/, with an optional runtime proxy that may be down. */
async function previewServer(plugin: Plugin, proxy: PreviewOptions['proxy'] = {}) {
  const root = newRoot();
  const outDir = join(root, 'dist');
  mkdirSync(join(outDir, 'assets'), { recursive: true });
  writeFileSync(join(outDir, 'index.html'), INDEX_HTML);
  writeFileSync(join(outDir, 'assets', 'index-abc123.js'), 'console.log("ready");');
  const server = await preview({
    root,
    configFile: false,
    logLevel: 'silent',
    build: { outDir },
    preview: { host: '127.0.0.1', port: 0, proxy },
    plugins: [plugin],
  });
  return { server, url: server.resolvedUrls!.local[0], outDir };
}

describe('launcher/relay discriminator', () => {
  const origin = 'http://127.0.0.1:5180';

  it('is the launcher assertion alone: never the relay, never another port', () => {
    expect(resolveLocalWorkspaceProxy({ ASTRID_RUNTIME_OPERATION_ORIGIN: origin }, origin, false)).toBe(true);
    expect(resolveLocalWorkspaceProxy({}, origin, false)).toBe(false);
    // A paired relay starts no local workspace proxy even when an origin is around.
    expect(resolveLocalWorkspaceProxy({ ASTRID_RUNTIME_OPERATION_ORIGIN: origin }, origin, true)).toBe(false);
    // A relay/static server sets a runtime proxy target, not the launcher operation origin.
    expect(resolveLocalWorkspaceProxy({ ASTRID_RUNTIME_PROXY_TARGET: 'http://127.0.0.1:7000' }, origin, false)).toBe(false);
    expect(resolveLocalWorkspaceProxy({ ASTRID_RUNTIME_OPERATION_ORIGIN: 'http://127.0.0.1:6000' }, origin, false)).toBe(false);
  });
});

describe('serve-time workspace-entry witness', () => {
  it('injects the witness into dev-served HTML, including SPA fallback routes', async () => {
    const { server, url } = await devServer(createLocalWorkspaceEntryWitnessPlugin(true));
    try {
      expect(await fetchText(url)).toContain(WITNESS);
      expect(await fetchText(url, '/tools/video-editor')).toContain(WITNESS);
    } finally { await server.close(); }
  });

  it('leaves dev-served HTML untouched without the launcher assertion', async () => {
    const { server, url } = await devServer(createLocalWorkspaceEntryWitnessPlugin(false));
    try {
      expect(await fetchText(url)).not.toContain(WITNESS);
    } finally { await server.close(); }
  });

  it('injects the witness into preview-served HTML while the built file stays clean', async () => {
    const { server, url, outDir } = await previewServer(createLocalWorkspaceEntryWitnessPlugin(true));
    try {
      expect(await fetchText(url)).toContain(WITNESS);
      expect(await fetchText(url, '/tools/video-editor')).toContain(WITNESS);
      // The witness is serve-time only: dist/index.html on disk never carries it.
      expect(readFileSync(join(outDir, 'index.html'), 'utf8')).not.toContain(WITNESS);
    } finally { await server.close(); }
  });

  it('leaves preview-served HTML untouched without the launcher assertion', async () => {
    const { server, url } = await previewServer(createLocalWorkspaceEntryWitnessPlugin(false));
    try {
      expect(await fetchText(url, '/tools/video-editor')).not.toContain(WITNESS);
    } finally { await server.close(); }
  });

  it('never bakes the witness into a production build', async () => {
    const root = newRoot();
    const outDir = join(root, 'dist');
    await build({ root, configFile: false, logLevel: 'silent', build: { outDir }, plugins: [createLocalWorkspaceEntryWitnessPlugin(true)] });
    expect(readFileSync(join(outDir, 'index.html'), 'utf8')).not.toContain(WITNESS);
  });

  it('keeps the witness on the page while the Runtime is unavailable', async () => {
    const { server, url } = await previewServer(
      createLocalWorkspaceEntryWitnessPlugin(true),
      { '/runtime-config/v1/workspace.json': { target: 'http://127.0.0.1:1', changeOrigin: true } },
    );
    try {
      const page = await fetchText(url, '/tools/video-editor');
      expect(page).toContain(WITNESS);
      // The Runtime the page would read from is stopped: its config call does not succeed.
      const runtime = await fetch(new URL('/runtime-config/v1/workspace.json', url)).catch(() => null);
      expect(runtime?.ok ?? false).toBe(false);
    } finally { await server.close(); }
  });
});
