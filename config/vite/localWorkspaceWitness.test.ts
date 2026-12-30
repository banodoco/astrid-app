// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { build, createServer, preview, type Plugin, type PreviewOptions } from 'vite';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request, type IncomingHttpHeaders } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createLocalWorkspaceEntryWitnessPlugin, resolveLocalWorkspaceProxy } from './vite.config';
import { createPreviewCacheHeadersPlugin } from './previewCacheHeaders';
import { LOCAL_WORKSPACE_ENTRY_META_NAME } from '../../src/app/localWorkspaceWitness';

const INDEX_HTML = '<!doctype html><html><head><title>Astrid</title></head><body><div id="root"></div></body></html>';
const WITNESS = `<meta name="${LOCAL_WORKSPACE_ENTRY_META_NAME}" content="1">`;
// As large as the real built index.html: well over the 1,024 bytes at which Vite preview starts compressing.
const BUILT_HTML = INDEX_HTML.replace('</body>', `${Array.from({ length: 600 },
  (_, index) => `<link rel="modulepreload" href="/assets/chunk-${index}.js">`).join('\n')}</body>`);
const VISION_HTML = BUILT_HTML.replace('<title>Astrid</title>', '<title>Vision</title>');
const ASSET = 'console.log("ready");\n'.repeat(200);
// A standalone site copied from public/ beside the App: its own document, not the App's.
const STATIC_PAGE = '<!doctype html><html><head><title>Living planet</title></head><body>static</body></html>';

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

/** A production-shaped project root: the source entry plus a prebuilt dist/. */
function builtRoot(): string {
  const root = newRoot();
  mkdirSync(join(root, 'dist', 'assets'), { recursive: true });
  writeFileSync(join(root, 'dist', 'index.html'), BUILT_HTML);
  writeFileSync(join(root, 'dist', 'vision.html'), VISION_HTML);
  mkdirSync(join(root, 'dist', 'living-planet'), { recursive: true });
  writeFileSync(join(root, 'dist', 'living-planet', 'index.html'), STATIC_PAGE);
  writeFileSync(join(root, 'dist', 'assets', 'index-abc12345.js'), ASSET);
  return root;
}

/** A real `vite` preview server over a prebuilt dist/, with an optional runtime proxy that may be down. */
async function previewServer(plugin: Plugin, { proxy = {}, root = builtRoot() }: { proxy?: PreviewOptions['proxy']; root?: string } = {}) {
  const outDir = join(root, 'dist');
  const server = await preview({
    root,
    configFile: false,
    logLevel: 'silent',
    build: { outDir },
    preview: { host: '127.0.0.1', port: 0, proxy },
    // The cache-header plugin rides along in the same order as in the app config.
    plugins: [plugin, createPreviewCacheHeadersPlugin()],
  });
  return { server, url: server.resolvedUrls!.local[0], outDir };
}

/** The response exactly as sent: `fetch` would negotiate and decompress on its own. */
function send(url: string, path: string, headers: Record<string, string> = {}, method = 'GET') {
  return new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    request(new URL(path, url), { method, headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body: Buffer.concat(chunks) }));
      response.on('error', reject);
    }).on('error', reject).end();
  });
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

  const documents = ['/', '/tools/video-editor?connect=1'] as const;

  it.each(documents.flatMap((path) => (['gzip', 'identity'] as const).map((encoding) => ({ path, encoding }))))(
    'serves the witnessed built document for $path with Accept-Encoding $encoding, and leaves the file clean',
    async ({ path, encoding }) => {
      expect(Buffer.byteLength(BUILT_HTML)).toBeGreaterThanOrEqual(25 * 1024);
      const { server, url, outDir } = await previewServer(createLocalWorkspaceEntryWitnessPlugin(true));
      try {
        const headers = { Accept: 'text/html', 'Accept-Encoding': encoding };
        const response = await send(url, path, headers);
        expect(response.status).toBe(200);
        expect(response.headers['content-type']).toBe('text/html; charset=utf-8');
        expect(response.headers['content-encoding']).toBe(encoding === 'gzip' ? 'gzip' : undefined);
        expect(Number(response.headers['content-length'])).toBe(response.body.byteLength);
        expect(response.headers.vary).toBe('Accept-Encoding');
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.headers.etag).toBeUndefined();
        expect(response.headers['last-modified']).toBeUndefined();
        const html = (encoding === 'gzip' ? gunzipSync(response.body) : response.body).toString('utf8');
        expect(html).toBe(BUILT_HTML.replace('<head>', `<head>${WITNESS}`));

        const head = await send(url, path, headers, 'HEAD');
        expect(head.headers['content-length']).toBe(response.headers['content-length']);
        expect(head.body.byteLength).toBe(0);
        // The witness is serve-time only: dist/index.html on disk never carries it.
        expect(readFileSync(join(outDir, 'index.html'), 'utf8')).toBe(BUILT_HTML);
      } finally { await server.close(); }
    },
  );

  it('witnesses the other HTML documents preview would answer with', async () => {
    const { server, url } = await previewServer(createLocalWorkspaceEntryWitnessPlugin(true));
    try {
      const vision = await fetchText(url, '/vision');
      expect(vision).toContain('<title>Vision</title>');
      expect(vision).toContain(WITNESS);
      expect(await fetchText(url, '/index.html')).toContain(WITNESS);
    } finally { await server.close(); }
  });

  it('leaves static files and API paths to Vite', async () => {
    const { server, url } = await previewServer(createLocalWorkspaceEntryWitnessPlugin(true));
    try {
      const asset = await send(url, '/assets/index-abc12345.js', { Accept: '*/*', 'Accept-Encoding': 'gzip' });
      expect(gunzipSync(asset.body).toString('utf8')).toBe(ASSET);
      expect(asset.headers['content-type']).toContain('javascript');
      expect(asset.headers.etag).toBeDefined();
      expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      for (const path of ['/assets/missing.js', '/api/unknown']) {
        expect(await fetchText(url, path)).not.toContain(WITNESS);
      }
    } finally { await server.close(); }
  });

  it('leaves a standalone static HTML page beside the App untouched', async () => {
    const { server, url } = await previewServer(createLocalWorkspaceEntryWitnessPlugin(true));
    try {
      for (const path of ['/living-planet/index.html', '/living-planet/']) {
        const page = await send(url, path, { Accept: 'text/html', 'Accept-Encoding': 'identity' });
        expect(page.status).toBe(200);
        expect(page.body.toString('utf8')).toBe(STATIC_PAGE);
      }
    } finally { await server.close(); }
  });

  it('answers a Host whose IPv6 bracket never closes as Vite does, never with the witnessed document', async () => {
    const { server, url } = await previewServer(createLocalWorkspaceEntryWitnessPlugin(true));
    try {
      const malformed = await send(url, '/', { Accept: 'text/html', Host: '[::1' });
      expect(malformed.status).toBe(403);
      expect(malformed.body.toString('utf8')).not.toContain(WITNESS);
      const wellFormed = await send(url, '/', { Accept: 'text/html', Host: `[::1]:${new URL(url).port}` });
      expect(wellFormed.status).toBe(200);
      expect(wellFormed.body.toString('utf8')).toContain(WITNESS);
    } finally { await server.close(); }
  });

  it('keeps Vite\'s host check ahead of the witnessed document', async () => {
    const { server, url } = await previewServer(createLocalWorkspaceEntryWitnessPlugin(true));
    try {
      expect((await send(url, '/', { Host: 'rebound.example' })).status).toBe(403);
    } finally { await server.close(); }
  });

  it.each(documents)('never revalidates %s into the other mode\'s copy of the same dist/', async (path) => {
    const root = builtRoot();
    const undeclared = await previewServer(createLocalWorkspaceEntryWitnessPlugin(false), { root });
    const declared = await previewServer(createLocalWorkspaceEntryWitnessPlugin(true), { root });
    try {
      const headers = { Accept: 'text/html', 'Accept-Encoding': 'identity' };
      const plain = await send(undeclared.url, path, headers);
      expect(plain.body.toString('utf8')).toBe(BUILT_HTML);
      const etag = plain.headers.etag!;
      expect(etag).toBeDefined();
      // The undeclared copy does revalidate where it came from...
      expect((await send(undeclared.url, path, { ...headers, 'If-None-Match': etag })).status).toBe(304);
      // ...but the declared server ignores that validator and sends its own document.
      const witnessed = await send(declared.url, path, { ...headers, 'If-None-Match': etag });
      expect(witnessed.status).toBe(200);
      expect(witnessed.body.toString('utf8')).toContain(WITNESS);
      // The other way round there is nothing to revalidate: the witnessed copy is never stored and has no validator.
      expect(witnessed.headers['cache-control']).toBe('no-store');
      expect(witnessed.headers.etag).toBeUndefined();
      const again = await send(undeclared.url, path, headers);
      expect(again.status).toBe(200);
      expect(again.body.toString('utf8')).not.toContain(WITNESS);
    } finally {
      await declared.server.close();
      await undeclared.server.close();
    }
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
      { proxy: { '/runtime-config/v1/workspace.json': { target: 'http://127.0.0.1:1', changeOrigin: true } } },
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
