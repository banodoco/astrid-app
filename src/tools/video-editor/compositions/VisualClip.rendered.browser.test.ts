// @vitest-environment node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer, type Server } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, firefox, webkit, type Browser } from '@playwright/test';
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

/** Real VP9 alpha copy and the CR-3 three-frame horizontal contact sheet. */
async function mediaFixtures() {
  const width = 320, height = 180, frames = 60;
  const rgba = Buffer.alloc(width * height * 4 * frames);
  for (let frame = 0; frame < frames; frame++) {
    const colour = frame < 20 ? [235, 30, 30] : frame < 40 ? [240, 210, 20] : [30, 220, 70];
    for (let y = 20; y < 100; y++) for (let x = 30; x < 130; x++) {
      const offset = ((frame * height + y) * width + x) * 4;
      rgba.set([...colour, 255], offset);
    }
  }
  const raw = path.join(root, 'frames.rgba'); await writeFile(raw, rgba);
  await exec('ffmpeg', ['-nostdin', '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '320x180', '-r', '12',
    '-i', raw, '-an', '-c:v', 'libvpx-vp9', '-lossless', '1', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-threads', '1', path.join(root, 'copy.webm')]);
  const sheet = Buffer.alloc(width * 3 * height * 4);
  for (const [index, frame] of [0, frames / 2, frames - 1].entries()) for (let y = 0; y < height; y++) {
    rgba.copy(sheet, (y * width * 3 + index * width) * 4, (frame * height + y) * width * 4, (frame * height + y + 1) * width * 4);
  }
  await writeFile(path.join(root, 'sheet.rgba'), sheet);
  await exec('ffmpeg', ['-nostdin', '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '960x180', '-i', path.join(root, 'sheet.rgba'),
    '-frames:v', '1', '-threads', '1', path.join(root, 'sheet.png')]);
  // The actual encoded copy has opaque artwork AND transparent pixels.
  const decoded = await exec('ffmpeg', ['-nostdin', '-v', 'error', '-c:v', 'libvpx-vp9', '-i', path.join(root, 'copy.webm'),
    '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { encoding: 'buffer', maxBuffer: 1_000_000 });
  expect(decoded.stdout[(40 * width + 60) * 4 + 3]).toBe(255);
  expect(decoded.stdout[(40 * width + 240) * 4 + 3]).toBe(0);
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

async function rgb(png: Buffer): Promise<Buffer> {
  const file = path.join(root, 'capture.png'); await writeFile(file, png);
  const result = await exec('ffmpeg', ['-nostdin', '-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
    { encoding: 'buffer', maxBuffer: 1_000_000 });
  return result.stdout;
}
function colourAt(pixels: Buffer, x: number, y: number) { return [...pixels.subarray((y * 320 + x) * 3, (y * 320 + x) * 3 + 3)]; }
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
    const pixels = await rgb(capture);
    expectColour(colourAt(pixels, 240, 40), [24, 108, 178]);
    expectColour(colourAt(pixels, 60, 40), [240, 210, 20]);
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
