// @vitest-environment node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer, type Server } from 'node:http';
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, firefox, webkit, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, expect, it } from 'vitest';

const exec = promisify(execFile);
const app = process.cwd();
const engine = process.env.CR5_BROWSER ?? 'chromium';
if (engine !== 'chromium' && engine !== 'firefox' && engine !== 'webkit') throw new Error(`Unknown CR5_BROWSER: ${engine}`);
const browserType = { chromium, firefox, webkit }[engine];
let root: string;
let base: string;
let browser: Browser | undefined;
let server: Server | undefined;

/** Pinned real VP9 alpha media; regenerate with fixtures/generateClipCopyMedia.mjs. */
async function mediaFixtures() {
  const fixtures = path.join(app, 'src/tools/video-editor/compositions/fixtures');
  await copyFile(path.join(fixtures, 'clip-copy-alpha.webm'), path.join(root, 'copy.webm'));
  await copyFile(path.join(fixtures, 'clip-copy-contact-sheet.png'), path.join(root, 'sheet.png'));
}

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'cr5-browser-'));
  const dist = path.join(root, 'dist');
  await writeFile(path.join(root, 'index.html'), `<!doctype html><html><head><style>
body{margin:0;padding:24px;background:#17191e;color:#eee;font-family:system-ui}main{display:grid;grid-template-columns:repeat(3,320px);gap:24px}
h2{font-size:15px;margin:0 0 8px}section{width:320px}button{padding:6px 12px;border:1px solid #d5aa53;background:#31250f;color:#ffe082;border-radius:4px}
</style></head><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>`);
  await writeFile(path.join(root, 'entry.tsx'), `import ${JSON.stringify(path.join(app, 'src/tools/video-editor/compositions/fixtures/clipCopyPage.tsx'))};`);
  const aliases = {
    '@': path.join(app, 'src'), '@astrid/editor-sdk': path.join(app, 'src/sdk/index.ts'),
    '@astrid': path.join(app, 'vendor/astrid-browser/astrid'),
    react: path.join(app, 'node_modules/react'), 'react-dom': path.join(app, 'node_modules/react-dom'),
    remotion: path.join(app, 'node_modules/remotion'), '@remotion/player': path.join(app, 'node_modules/@remotion/player'),
    '@remotion/layout-utils': path.join(app, 'node_modules/@remotion/layout-utils'), '@remotion/media': path.join(app, 'node_modules/@remotion/media'),
    '@workspace-effects': path.join(app, 'vendor/banodoco-effects'), '@workspace-animations': path.join(app, 'vendor/banodoco-animations'),
    '@workspace-transitions': path.join(app, 'vendor/banodoco-transitions'),
  };
  const buildScript = path.join(root, 'build.mts');
  await writeFile(buildScript, `import {build} from ${JSON.stringify(path.join(app, 'node_modules/vite/dist/node/index.js'))};
await build({configFile:false,root:${JSON.stringify(root)},publicDir:false,logLevel:'error',esbuild:{jsx:'automatic'},
resolve:{alias:${JSON.stringify(aliases)},dedupe:['react','react-dom','remotion']},build:{outDir:${JSON.stringify(dist)},target:'esnext',minify:false}});`);
  await exec(process.execPath, ['--import', path.join(app, 'node_modules/tsx/dist/loader.mjs'), buildScript], { maxBuffer: 2_000_000 });
  await mediaFixtures();
  server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://fixture');
      const file = url.pathname.startsWith('/objects/') ? path.join(root, path.basename(url.pathname))
        : path.resolve(dist, url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
      if (!file.startsWith(`${root}${path.sep}`)) { response.writeHead(403).end(); return; }
      const body = await readFile(file);
      const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.webm') ? 'video/webm'
        : file.endsWith('.png') ? 'image/png' : file.endsWith('.woff2') ? 'font/woff2' : 'text/javascript';
      const range = request.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
      if (range) {
        const start = Number(range[1]), end = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
        response.writeHead(206, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${body.length}`, 'Content-Length': end - start + 1 });
        response.end(body.subarray(start, end + 1));
      } else {
        response.writeHead(200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': body.length }); response.end(body);
      }
    } catch { response.writeHead(404).end(); }
  });
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing fixture address');
  base = `http://127.0.0.1:${address.port}`;
  browser = await browserType.launch(engine === 'chromium'
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args: ['--no-sandbox'] } : {});
});
afterAll(async () => {
  await browser?.close();
  await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve());
  if (root) await rm(root, { recursive: true, force: true });
});

async function screenshotColours(page: Page, png: Buffer): Promise<number[][]> {
  // Decode the browser's composited screenshot, not the source video frame.
  // Native PNG decoding keeps the proof independent of a system FFmpeg install.
  return page.evaluate(async base64 => {
    const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    return [[240, 40], [60, 40]].map(([x, y]) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3));
  }, png.toString('base64'));
}
function expectColour(actual: number[], expected: number[]) { expected.forEach((value, i) => expect(Math.abs(actual[i] - value)).toBeLessThan(12)); }

it(`plays a real alpha copy over a coloured clip, or the middle still in ${engine}`, async () => {
  const page = await browser!.newPage({ viewport: { width: 1100, height: 800 }, deviceScaleFactor: 1 });
  try {
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    const copy = page.getByTestId('rendered-clip');
    await page.waitForFunction(() => document.querySelector('[data-copy-state="current"]'));
    if (engine === 'webkit') {
      await page.getByText('Preview in Chrome or Firefox').waitFor();
      expect(await page.getByTestId('clip-copy-video').count()).toBe(0);
      await page.waitForFunction(() => (document.querySelector('[data-testid="clip-copy-middle-still"] img') as HTMLImageElement)?.naturalWidth === 960);
    } else {
      await page.getByTestId('clip-copy-video').waitFor();
      await page.evaluate(() => (window as any).proof.current.play());
      await page.waitForFunction(() => (document.querySelector('video') as HTMLVideoElement)?.currentTime > 0.1);
      await page.evaluate(() => { (window as any).proof.current.pause(); (window as any).proof.current.seekTo(30); });
      await page.waitForFunction(() => { const video = document.querySelector('video'); return video && video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - 2.5) < 0.15; });
      expect(await page.locator('video').evaluate(video => (video as HTMLVideoElement).playbackRate)).toBe(1);
    }
    const capture = await copy.screenshot();
    const [transparentPixel, artworkPixel] = await screenshotColours(page, capture);
    expectColour(transparentPixel, [24, 108, 178]);
    expectColour(artworkPixel, [240, 210, 20]);
    expect(errors).toEqual([]);
  } finally { await page.close(); }
});

it(`captures live, current, stale, never, progress, failure, disabled, blocked and unknown states in ${engine}`, async () => {
  const page = await browser!.newPage({ viewport: { width: 1060, height: 740 }, deviceScaleFactor: 1 });
  try {
    await page.goto(`${base}/?gallery`);
    await page.locator('[data-mode="current"] [data-copy-state="current"]').waitFor();
    await page.locator('[data-mode="in-progress"]').getByRole('button', { name: 'Render clip' }).click();
    await page.locator('[data-mode="in-progress"]').getByText('Rendering clip…').waitFor();
    for (const [mode, status] of [['out-of-date', 'out-of-date'], ['never-rendered', 'never-rendered'], ['failed', 'failed'], ['in-progress', 'in-progress']]) {
      expect(await page.locator(`[data-mode="${mode}"] [data-copy-state]`).getAttribute('data-copy-state')).toBe(status);
    }
    expect(await page.locator('[data-mode="live"]').getByTestId('live-element').count()).toBe(1);
    expect(await page.locator('[data-mode="disabled"]').getByTestId('unknown-clip-placeholder').count()).toBe(1);
    expect(await page.locator('[data-mode="blocked"]').getByTestId('generated-module-placeholder').count()).toBe(1);
    expect(await page.locator('[data-mode="unknown"]').getByTestId('unknown-clip-placeholder').count()).toBe(1);
    if (process.env.CR5_EVIDENCE_DIR) {
      await mkdir(process.env.CR5_EVIDENCE_DIR, { recursive: true });
      await page.screenshot({ path: path.join(process.env.CR5_EVIDENCE_DIR, `cr5-states-${engine}.png`), fullPage: true });
    }
  } finally { await page.close(); }
});
