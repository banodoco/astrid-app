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
/** The witness composition runs at 12 fps and its underlay behind the copy is `rgb(24,108,178)`. */
const FPS = 12;
const UNDERLAY = [24, 108, 178];
let root: string;
let base: string;
let browser: Browser | undefined;
let server: Server | undefined;

/**
 * Plan 125 EA-3b locks two alpha proxy formats, and this harness witnesses both over one coloured
 * underlay. Chromium and Firefox decode VP9 alpha in WebM (`copy.webm`); only Safari decodes HEVC
 * alpha in MOV (`copy.mov`), whose transparency is Apple's own alpha signalling: one `hvc1` sample
 * entry carrying the `almo` alpha-mode box inside it.
 *
 * The MOV's own browser witness is the real-Safari macOS run accepted on astrid-dev#4080:
 * banodoco/astrid-agent run 52246401581, job 161567568925, int/proof-125-ea3b-macos@ce234a4dd,
 * which drove `tools/proof/ea3b/safari-ea3b.mjs` over exactly the VideoToolbox output committed
 * here and recorded 320x180 at 15 fps, `hvc1`, alpha 0 outside the artwork and 255 inside it, and
 * 224.3 px of travel between its first and last frame.
 *
 * No Linux encoder can stand in for that file: ffmpeg/libx265 writes neither Apple's `almo`
 * alpha-mode box nor any alpha layer, so an HEVC MOV from it would carry no transparency at all.
 * The sample-entry check below fails on such a stand-in rather than passing quietly.
 */
const FORMATS = ['webm', 'mov'] as const;
type Format = (typeof FORMATS)[number];

/** The artwork each candidate carries, as fractions of its own duration. The WebM steps red,
 *  yellow, green in thirds of the clip; the VideoToolbox MOV is one red square travelling the
 *  width of the frame, and the accepted Safari witness has already recorded its colours. */
const ARTWORK: Record<Format, { samples: [number, number]; colours?: [number[], number[]] }> = {
  webm: { samples: [0.5, 0.83], colours: [[240, 210, 20], [30, 220, 70]] },
  mov: { samples: [0.2, 0.8] },
};

/** The witness page publishes the Player refs it drives as `window.proof`. */
type ProofWindow = Window & { proof: Record<string, { play(): void; pause(): void; seekTo(frame: number): void }> };

/** Pinned real alpha proxies; regenerate the WebM with fixtures/generateClipCopyMedia.mjs. */
async function mediaFixtures() {
  const fixtures = path.join(app, 'src/tools/video-editor/compositions/fixtures');
  await copyFile(path.join(fixtures, 'clip-copy-alpha.webm'), path.join(root, 'copy.webm'));
  await copyFile(path.join(fixtures, 'clip-copy-alpha-hevc.mov'), path.join(root, 'copy.mov'));
  await copyFile(path.join(fixtures, 'clip-copy-contact-sheet.png'), path.join(root, 'sheet.png'));
}

/**
 * The sample-entry formats of the first `stsd` box. Apple's HEVC-with-alpha keeps the picture and
 * its alpha in one `hvc1` sample entry and marks the alpha with an `almo` (alpha mode) box inside
 * it, so the genuine file's layout is that entry plus that box; a libx265/ffmpeg MOV has neither.
 */
function sampleEntries(bytes: Buffer): string[] {
  const at = bytes.indexOf('stsd');
  if (at < 0) return [];
  const count = bytes.readUInt32BE(at + 8);
  const entries: string[] = [];
  let cursor = at + 12;
  for (let index = 0; index < count && cursor + 8 <= bytes.length; index += 1) {
    const size = bytes.readUInt32BE(cursor);
    if (size < 8 || cursor + size > bytes.length) break;
    entries.push(bytes.toString('ascii', cursor + 4, cursor + 8));
    cursor += size;
  }
  return entries;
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
        : file.endsWith('.mov') ? 'video/quicktime' : file.endsWith('.png') ? 'image/png'
          : file.endsWith('.woff2') ? 'font/woff2' : 'text/javascript';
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

/** One composited clip frame: how much of the underlay shows through, how much opaque artwork
 *  covers it, where that artwork sits and its colour. */
type FrameEvidence = { underlay: number; artwork: number; centroidX: number; dominant: number[] };

async function frameEvidence(page: Page, png: Buffer): Promise<FrameEvidence> {
  // Decode the browser's composited screenshot, not the source video frame.
  // Native PNG decoding keeps the proof independent of a system FFmpeg install.
  return page.evaluate(async ({ base64, underlay }) => {
    const image = new Image(); image.src = `data:image/png;base64,${base64}`; await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const near = (rgb: number[], target: number[]) => target.every((value, index) => Math.abs(rgb[index] - value) < 12);
    const background = [23, 25, 30];
    let clear = 0, artwork = 0, centroidX = 0;
    const colours = new Map<string, { count: number; rgb: number[] }>();
    for (let y = 0; y < canvas.height; y += 1) for (let x = 0; x < canvas.width; x += 1) {
      const offset = (y * canvas.width + x) * 4;
      const rgb = [data[offset], data[offset + 1], data[offset + 2]];
      if (near(rgb, underlay)) { clear += 1; continue; }
      if (near(rgb, background)) continue;
      artwork += 1; centroidX += x;
      const key = rgb.join(',');
      const entry = colours.get(key) ?? { count: 0, rgb };
      entry.count += 1; colours.set(key, entry);
    }
    const dominant = [...colours.values()].sort((a, b) => b.count - a.count)[0];
    return { underlay: clear, artwork, centroidX: artwork ? centroidX / artwork : -1, dominant: dominant?.rgb ?? [] };
  }, { base64: png.toString('base64'), underlay: UNDERLAY });
}

type Witness = { state: string | null; videos: number; stillWidth: number; decoded: boolean; frames: FrameEvidence[] };

/** Play the declared copy the way the editor does and sample the two frames the witness needs. */
async function witness(page: Page, format: Format): Promise<Witness> {
  await page.goto(format === 'webm' ? `${base}/` : `${base}/?copy=mov`);
  const copy = page.getByTestId('rendered-clip');
  await page.waitForFunction(() => ['current', 'failed'].includes(
    document.querySelector('[data-testid="rendered-clip"]')?.getAttribute('data-copy-state') ?? ''));
  const state = await copy.getAttribute('data-copy-state');
  const videos = await page.getByTestId('clip-copy-video').count();
  if (videos === 0) {
    // Either CR-5's still fallback, or the notice for a copy this engine already refused.
    const still = page.locator('[data-testid="clip-copy-middle-still"] img');
    if (await still.count() === 0) return { state, videos, stillWidth: 0, decoded: false, frames: [] };
    // The still is CR-5 keeping this candidate away from an engine it was not proved in, and it
    // names the browser that proxy needs: the HEVC-alpha MOV copy points at Safari off WebKit
    // (`TimelineRenderer.rendered.test.tsx`, "keeps the middle still and names Safari"), the
    // VP9-alpha WebM copy at Chrome and Firefox inside it.
    await page.getByText(format === 'mov' ? 'Preview in Safari' : 'Preview in Chrome or Firefox').waitFor();
    await page.waitForFunction(() => (document.querySelector('[data-testid="clip-copy-middle-still"] img') as HTMLImageElement)?.naturalWidth === 960);
    return { state, videos, stillWidth: 960, decoded: false, frames: [] };
  }
  // Ask the engine to play the copy and read its own verdict: an engine without the format
  // reports the media error CR-5 surfaces, and one that has it advances the clock.
  await page.evaluate(() => { try { (window as ProofWindow).proof.current.play(); } catch { /* the copy's own state decides */ } });
  const verdict = await page.waitForFunction(() => {
    const video = document.querySelector('video') as HTMLVideoElement | null;
    if (!video || video.error) return 'unsupported';
    return video.currentTime > 0.05 ? 'ready' : false;
  }, undefined, { timeout: 25_000 });
  if (await verdict.jsonValue() === 'unsupported') {
    await page.waitForFunction(() => document.querySelector('[data-testid="rendered-clip"]')?.getAttribute('data-copy-state') === 'failed');
    return { state: 'failed', videos: 0, stillWidth: 0, decoded: false, frames: [] };
  }
  await page.evaluate(() => (window as ProofWindow).proof.current.pause());
  expect(await page.locator('video').evaluate(video => (video as HTMLVideoElement).playbackRate)).toBe(1);
  const duration = await page.locator('video').evaluate(video => (video as HTMLVideoElement).duration);
  const frames: FrameEvidence[] = [];
  for (const fraction of ARTWORK[format].samples) {
    const frame = Math.round(fraction * duration * FPS);
    await page.evaluate(at => (window as ProofWindow).proof.current.seekTo(at), frame);
    const expected = frame / FPS;
    await page.waitForFunction(time => {
      const video = document.querySelector('video') as HTMLVideoElement | null;
      return !!video && video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - time) < 0.15;
    }, expected);
    frames.push(await frameEvidence(page, await copy.screenshot()));
  }
  return { state, videos, stillWidth: 0, decoded: true, frames };
}

const expectColour = (actual: number[], expected: number[], label: string) =>
  expected.forEach((value, index) => expect(Math.abs(actual[index] - value), `${label}: ${actual.join(',')}`).toBeLessThan(12));

/** Transparency, opacity and motion of the copy as the browser actually composited it. */
function expectProven(frames: FrameEvidence[], label: string, colours?: [number[], number[]]) {
  const [first, second] = frames;
  for (const frame of frames) {
    expect(frame.underlay, `${label}: the underlay does not show through the copy`).toBeGreaterThan(20000);
    expect(frame.artwork, `${label}: no opaque artwork over the underlay`).toBeGreaterThan(5000);
  }
  expect(second.centroidX - first.centroidX, `${label}: artwork centroid ${first.centroidX} -> ${second.centroidX}`).toBeGreaterThan(40);
  colours?.forEach((expected, index) => expectColour(frames[index].dominant, expected, `${label}: frame ${index}`));
}

it(`witnesses the locked alpha proxy formats over a coloured underlay in ${engine}`, async () => {
  const page = await browser!.newPage({ viewport: { width: 1100, height: 800 }, deviceScaleFactor: 1 });
  try {
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    const evidence = [`engine=${engine} version=${browser!.version()}`];
    const seen: Partial<Record<Format, Witness>> = {};
    for (const format of FORMATS) {
      const verdict = await witness(page, format);
      seen[format] = verdict;
      evidence.push(`format=${format} state=${verdict.state} videos=${verdict.videos} still=${verdict.stillWidth} `
        + verdict.frames.map(frame => `[underlay=${frame.underlay} artwork=${frame.artwork} `
          + `centroid-x=${frame.centroidX.toFixed(1)} rgb=${frame.dominant.join(',')}]`).join(' '));
      if (verdict.decoded) {
        // CR-5 handed this engine the declared copy and the engine played it: prove it, whichever
        // format it is doing this for.
        expectProven(verdict.frames, format, ARTWORK[format].colours);
      } else if (verdict.state === 'failed') {
        // The engine refused the copy. CR-5 must report that rather than keep the copy looking
        // played, and the format is simply not one this engine carries.
        await page.getByText('Clip preview failed to load').waitFor();
        expect(verdict.frames, `${format}: a refused copy carries no played frames`).toEqual([]);
      } else {
        // CR-5 kept its still fallback for this candidate: the renderer's middle frame.
        expect(verdict.state, `${format}: the copy is not current`).toBe('current');
        expect(verdict.videos, `${format}: the still fallback renders no video`).toBe(0);
        expect(verdict.stillWidth, `${format}: the still fallback`).toBe(960);
        expect(verdict.frames, `${format}: the still fallback carries no played frames`).toEqual([]);
      }
    }
    // The WebM candidate is the one Chromium and Firefox carry, so it has to be played and never
    // quietly replaced; WebKit is the engine CR-5 keeps on the still for it.
    expect(seen.webm?.decoded, `${engine} did not play the VP9-alpha WebM candidate`).toBe(engine !== 'webkit');
    expect(errors).toEqual([]);
    console.log(evidence.join('\n'));
  } finally { await page.close(); }
});

it(`holds the committed HEVC-alpha MOV to Apple's own alpha sample entry in ${engine}`, async () => {
  const bytes = await readFile(path.join(app, 'src/tools/video-editor/compositions/fixtures/clip-copy-alpha-hevc.mov'));
  const entries = sampleEntries(bytes);
  expect(entries, 'the MOV fixture is not HEVC').toContain('hvc1');
  expect(bytes.includes(Buffer.from('almo')), 'the MOV fixture is not Apple alpha (no almo box)').toBe(true);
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
