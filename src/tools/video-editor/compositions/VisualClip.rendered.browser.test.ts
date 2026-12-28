// @vitest-environment node
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { createServer, type Server } from 'node:http';
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, firefox, webkit, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { CLIP_COPY_PROXY_MEDIA_TYPES, clipCopyPlayback } from '../lib/clipCopyClient.ts';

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
 * The MOV's earlier browser witness is the real-Safari macOS run accepted on astrid-dev#4080:
 * banodoco/astrid-agent run 52246401581, job 161567568925, int/proof-125-ea3b-macos@ce234a4dd.
 * That run used a separate video and canvas page, not the editor Player, so it proves the bytes
 * decode and not that the editor plays them; the editor claim is this harness under
 * `CR5_BROWSER=webkit`, where the MOV must decode through TimelineRenderer. The earlier run drove
 * `tools/proof/ea3b/safari-ea3b.mjs` over exactly the VideoToolbox output committed
 * here and recorded 320x180 at 15 fps, `hvc1`, alpha 0 outside the artwork and 255 inside it, and
 * 224.3 px of travel between its first and last frame.
 *
 * No Linux encoder can stand in for that file: ffmpeg/libx265 writes neither Apple's `almo`
 * alpha-mode box nor any alpha layer, so an HEVC MOV from it would carry no transparency at all.
 * The sample-entry check below fails on such a stand-in rather than passing quietly.
 */
const FORMATS = ['webm', 'mov'] as const;
type Format = (typeof FORMATS)[number];

/**
 * What the editor must do with each locked format in each engine, stated here independently of the
 * production rule so a drift in either shows. A pair the engine was proved on has to be decoded
 * frame by frame through TimelineRenderer; any other pair has to keep CR-5's middle still. An engine
 * refusing a pair it is expected to play is a failure, never an accepted outcome: the harness cannot
 * pass without decoded MOV frames in WebKit, nor without decoded WebM frames in Chromium or Firefox.
 *
 * Limitation, until the Agent emits a MOV variant and the App can select it: the Agent's
 * `_encode_clip_copy` writes `clip.webm` only, so a real managed copy reaches Safari as the middle
 * still. The MOV rows below prove the App's playback of a *declared* HEVC-alpha copy (the pinned
 * fixture served as the managed output); they do not show that any managed render produces one.
 */
const EXPECTED: Record<typeof engine, Record<Format, 'decoded' | 'still'>> = {
  chromium: { webm: 'decoded', mov: 'still' },
  firefox: { webm: 'decoded', mov: 'still' },
  webkit: { webm: 'still', mov: 'decoded' },
};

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

/** One ISO base media box: its four-character type, the offset of its payload and that payload. */
type Box = { type: string; start: number; body: Buffer };

/**
 * The boxes nested in `bytes[start, end)`. A box counts only when its own size field stays inside
 * its parent, so a `stsd`- or `almo`-looking byte run inside a payload is never read as a box.
 */
function childBoxes(bytes: Buffer, start: number, end: number): Box[] {
  const boxes: Box[] = [];
  let cursor = start;
  while (cursor + 8 <= end) {
    let size = bytes.readUInt32BE(cursor);
    let header = 8;
    if (size === 1) {
      if (cursor + 16 > end) break;
      size = Number(bytes.readBigUInt64BE(cursor + 8));
      header = 16;
    } else if (size === 0) {
      size = end - cursor;
    }
    if (size < header || cursor + size > end) break;
    boxes.push({ type: bytes.toString('latin1', cursor + 4, cursor + 8), start: cursor + header, body: bytes.subarray(cursor + header, cursor + size) });
    cursor += size;
  }
  return boxes;
}

/** The first box of each type along a container path, e.g. `moov/trak/mdia/minf/stbl/stsd`. */
function boxAt(bytes: Buffer, path: string[]): Box | undefined {
  let scope = childBoxes(bytes, 0, bytes.length);
  let found: Box | undefined;
  for (const type of path) {
    found = scope.find((box) => box.type === type);
    if (!found) return undefined;
    scope = childBoxes(found.body, 0, found.body.length);
  }
  return found;
}

/** A visual sample entry's fixed fields come before the boxes nested inside it. */
const VISUAL_SAMPLE_ENTRY_HEADER = 78;

/**
 * The sample entries of the `stsd` box inside `moov/trak/mdia/minf/stbl`, each with the boxes
 * nested in it. Apple's HEVC-with-alpha keeps the picture and its alpha in one `hvc1` sample entry
 * and marks the alpha with an `almo` (alpha mode) box inside it, so the genuine file's layout is
 * that entry plus that box; a libx265/ffmpeg MOV has neither.
 */
function sampleEntries(bytes: Buffer): { type: string; children: Box[] }[] {
  const stsd = boxAt(bytes, ['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd']);
  if (!stsd) return [];
  return childBoxes(stsd.body, 8, stsd.body.length).map((entry) => ({
    type: entry.type,
    children: childBoxes(entry.body, VISUAL_SAMPLE_ENTRY_HEADER, entry.body.length),
  }));
}

/** The accepted bytes of the committed VideoToolbox alpha proxy, as recorded on astrid-dev#4080. */
const ACCEPTED_SHA256 = '7a249cedd67cc346e8a72f04b4bf093be47eb4f78f4e455ee54961fe3b5481aa';

type HevcAlphaGuard = {
  sha256: string;
  sampleEntry: string | null;
  alphaMode: boolean;
  codedPictures: Record<number, number>;
};

/**
 * What the committed MOV proves about its own bytes, with no browser: the digest of the accepted
 * fixture, the HEVC sample entry reached through the real box tree, the `almo` alpha-mode box
 * nested inside that entry, and the coded pictures of each HEVC `nuh_layer_id` — layer 0 the
 * picture, layer 1 its alpha auxiliary picture. An opaque `hvc1` file, or one whose `almo` bytes
 * sit anywhere but inside the entry, fails this even though those tags are present.
 */
function hevcAlphaGuard(bytes: Buffer): HevcAlphaGuard {
  const entry = sampleEntries(bytes).find(({ type }) => type === 'hvc1' || type === 'hev1');
  const hvcC = entry?.children.find(({ type }) => type === 'hvcC');
  const stbl = boxAt(bytes, ['moov', 'trak', 'mdia', 'minf', 'stbl']);
  const stsz = stbl && boxAt(stbl.body, ['stsz']);
  const stsc = stbl && boxAt(stbl.body, ['stsc']);
  const stco = stbl && boxAt(stbl.body, ['stco']);
  const codedPictures: Record<number, number> = {};
  if (hvcC && stsz && stsc && stco) {
    const lengthSize = (hvcC.body[21] & 3) + 1;
    const uniform = stsz.body.readUInt32BE(4);
    const sampleCount = stsz.body.readUInt32BE(8);
    const sizes = Array.from({ length: sampleCount }, (_, index) => uniform || stsz.body.readUInt32BE(12 + 4 * index));
    const runs = Array.from({ length: stsc.body.readUInt32BE(4) }, (_, index) => ({
      first: stsc.body.readUInt32BE(8 + 12 * index),
      perChunk: stsc.body.readUInt32BE(12 + 12 * index),
    }));
    const chunks = stco.body.readUInt32BE(4);
    let sample = 0;
    for (let chunk = 1; chunk <= chunks && sample < sampleCount; chunk += 1) {
      const run = runs.filter((candidate) => candidate.first <= chunk).at(-1);
      if (!run) break;
      let cursor = stco.body.readUInt32BE(8 + 4 * (chunk - 1));
      for (let index = 0; index < run.perChunk && sample < sampleCount; index += 1, sample += 1) {
        const end = cursor + sizes[sample];
        while (cursor + lengthSize <= end) {
          let length = 0;
          for (let byte = 0; byte < lengthSize; byte += 1) length = length * 256 + bytes[cursor + byte];
          cursor += lengthSize;
          if (length <= 0 || cursor + length > end) break;
          if (bytes[cursor] >> 1 < 32) {
            const layer = ((bytes[cursor] & 1) << 5) | ((bytes[cursor + 1] >> 3) & 0x1f);
            codedPictures[layer] = (codedPictures[layer] ?? 0) + 1;
          }
          cursor += length;
        }
      }
    }
  }
  return {
    sha256: createHash('sha256').update(bytes).digest('hex'),
    sampleEntry: entry?.type ?? null,
    alphaMode: entry?.children.some(({ type }) => type === 'almo') ?? false,
    codedPictures,
  };
}

/** The guard's verdict: only the accepted bytes carry Apple's alpha, entry and layer together. */
function acceptedHevcAlpha(bytes: Buffer): boolean {
  const guard = hevcAlphaGuard(bytes);
  return guard.sha256 === ACCEPTED_SHA256 && guard.sampleEntry === 'hvc1' && guard.alphaMode
    && (guard.codedPictures[0] ?? 0) > 0 && guard.codedPictures[0] === guard.codedPictures[1];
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

type Witness = {
  state: string | null; videos: number; stillWidth: number; decoded: boolean; frames: FrameEvidence[];
  /** The managed object the played video was served from, and the decoded picture size. */
  src: string | null; size: [number, number] | null; insideClip: boolean;
};
const undecoded = { src: null, size: null, insideClip: false } as const;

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
    if (await still.count() === 0) return { state, videos, stillWidth: 0, decoded: false, frames: [], ...undecoded };
    // The still is CR-5 keeping this candidate away from an engine it was not proved in, and it
    // names the browser that proxy needs: the HEVC-alpha MOV copy points at Safari off WebKit
    // (`TimelineRenderer.rendered.test.tsx`, "keeps the middle still and names Safari"), the
    // VP9-alpha WebM copy at Chrome and Firefox inside it.
    await page.getByText(format === 'mov' ? 'Preview in Safari' : 'Preview in Chrome or Firefox').waitFor();
    await page.waitForFunction(() => (document.querySelector('[data-testid="clip-copy-middle-still"] img') as HTMLImageElement)?.naturalWidth === 960);
    return { state, videos, stillWidth: 960, decoded: false, frames: [], ...undecoded };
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
    return { state: 'failed', videos: 0, stillWidth: 0, decoded: false, frames: [], ...undecoded };
  }
  await page.evaluate(() => (window as ProofWindow).proof.current.pause());
  expect(await page.locator('video').evaluate(video => (video as HTMLVideoElement).playbackRate)).toBe(1);
  // The video is the managed copy itself, played inside the clip TimelineRenderer mounted.
  const played = await page.locator('video').evaluate(video => {
    const element = video as HTMLVideoElement;
    return { src: new URL(element.currentSrc).pathname, size: [element.videoWidth, element.videoHeight] as [number, number],
      insideClip: !!element.closest('[data-testid="rendered-clip"]') };
  });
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
  return { state, videos, stillWidth: 0, decoded: true, frames, ...played };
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
      // The pair either plays here or keeps the still, exactly as `EXPECTED` says and as the
      // production rule decides for this engine's own user agent and this copy's media type.
      const expected = EXPECTED[engine][format];
      const userAgent = await page.evaluate(() => navigator.userAgent);
      expect(clipCopyPlayback(userAgent, CLIP_COPY_PROXY_MEDIA_TYPES[format]) === 'native-video' ? 'decoded' : 'still',
        `${engine} ${format}: the production rule disagrees with the proved pairs`).toBe(expected);
      if (expected === 'decoded') {
        expect(verdict.state, `${engine} ${format}: the engine refused a copy it is proved to decode`).toBe('current');
        expect(verdict.decoded, `${engine} did not decode the ${format} copy`).toBe(true);
        expect(verdict.frames, `${engine} ${format}: two decoded frames are required`).toHaveLength(2);
        expect(verdict.src, `${format}: the video is not the managed copy`).toBe(`/objects/copy.${format}`);
        expect(verdict.insideClip, `${format}: the video is not inside the TimelineRenderer clip`).toBe(true);
        expect(verdict.size, `${format}: the decoder produced no picture`).toEqual([320, 180]);
        expectProven(verdict.frames, format, ARTWORK[format].colours);
      } else {
        // CR-5 keeps its still fallback only for a pair this engine was not proved on: the
        // renderer's middle frame, never a refused or silently dropped copy.
        expect(verdict.state, `${format}: the copy is not current`).toBe('current');
        expect(verdict.videos, `${format}: the still fallback renders no video`).toBe(0);
        expect(verdict.stillWidth, `${format}: the still fallback`).toBe(960);
        expect(verdict.frames, `${format}: the still fallback carries no played frames`).toEqual([]);
      }
    }
    expect(Object.keys(seen), 'both locked formats are witnessed').toEqual([...FORMATS]);
    expect(errors).toEqual([]);
    console.log(evidence.join('\n'));
  } finally { await page.close(); }
});

/** A big-endian ISO base media box: 32-bit size, four-character type, payload. */
function box(type: string, body: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(body.length + 8, 0);
  header.write(type, 4, 'latin1');
  return Buffer.concat([header, body]);
}

const u32 = (value: number): Buffer => { const buffer = Buffer.alloc(4); buffer.writeUInt32BE(value, 0); return buffer; };

/** One length-prefixed HEVC NAL unit on `layer`: a coded picture (type 1) with a small payload. */
function nalUnit(layer: number): Buffer {
  const unit = Buffer.alloc(6);
  unit.writeUInt32BE(unit.length - 4, 0);
  unit[4] = (1 << 1) | ((layer >> 5) & 1);
  unit[5] = ((layer & 0x1f) << 3) | 1;
  return unit;
}

/**
 * A hand-built opaque `hvc1` clip: the genuine file's sample-entry tag, `almo` bytes parked in a
 * `free` box outside that entry, and base-layer pictures only, so nothing in it carries alpha.
 */
function opaqueHvc1StandIn(): Buffer {
  const pictures = Buffer.concat([nalUnit(0), nalUnit(0), nalUnit(0)]);
  const mdat = box('mdat', pictures);
  const hvcC = box('hvcC', Buffer.concat([Buffer.alloc(21), Buffer.from([0x03, 0x00])]));
  const hvc1 = box('hvc1', Buffer.concat([Buffer.alloc(VISUAL_SAMPLE_ENTRY_HEADER), hvcC]));
  const stsd = box('stsd', Buffer.concat([Buffer.alloc(4), u32(1), hvc1]));
  const stsz = box('stsz', Buffer.concat([Buffer.alloc(4), u32(0), u32(3), u32(pictures.length), u32(pictures.length), u32(pictures.length)]));
  const stsc = box('stsc', Buffer.concat([Buffer.alloc(4), u32(1), u32(1), u32(3), u32(1)]));
  const ftyp = box('ftyp', Buffer.from('69736f6d0000020069736f6d69736f32', 'hex'));
  const stco = box('stco', Buffer.concat([Buffer.alloc(4), u32(1), u32(ftyp.length + 8)]));
  const stbl = box('stbl', Buffer.concat([stsd, stsz, stsc, stco]));
  const minf = box('minf', stbl);
  const mdia = box('mdia', minf);
  const trak = box('trak', mdia);
  const unrelated = box('free', Buffer.from('almo'));
  const moov = box('moov', Buffer.concat([trak, unrelated]));
  return Buffer.concat([ftyp, mdat, moov]);
}

/** The byte guard reads the committed file only, so it is evidence about the fixture's bytes and
 *  never about what a browser decodes. The decoded alpha evidence is the witness above. */
it(`holds the committed HEVC-alpha MOV to Apple's own alpha sample entry in ${engine}`, async () => {
  const bytes = await readFile(path.join(app, 'src/tools/video-editor/compositions/fixtures/clip-copy-alpha-hevc.mov'));
  const guard = hevcAlphaGuard(bytes);
  expect(guard.sha256, 'the committed MOV is not the accepted fixture bytes').toBe(ACCEPTED_SHA256);
  expect(guard.sampleEntry, 'the MOV fixture is not HEVC').toBe('hvc1');
  expect(guard.alphaMode, 'the MOV fixture is not Apple alpha (no almo box inside the hvc1 entry)').toBe(true);
  expect(guard.codedPictures, 'the MOV fixture carries no alpha auxiliary picture layer').toEqual({ 0: 30, 1: 30 });
  expect(acceptedHevcAlpha(bytes), 'the accepted fixture must pass its own guard').toBe(true);
});

it(`refuses an opaque hvc1 stand-in that carries the same tags in ${engine}`, async () => {
  const accepted = await readFile(path.join(app, 'src/tools/video-editor/compositions/fixtures/clip-copy-alpha-hevc.mov'));
  const standIn = opaqueHvc1StandIn();
  // Every tag the substring guard looked for is here: an hvc1 sample entry and `almo` bytes.
  expect(sampleEntries(standIn).map((entry) => entry.type), 'the stand-in is not tagged hvc1').toContain('hvc1');
  expect(standIn.includes(Buffer.from('almo')), 'the stand-in carries no almo bytes').toBe(true);
  // The guard still refuses it: the almo box is not the entry's own and no alpha layer is coded.
  const refused = hevcAlphaGuard(standIn);
  expect(refused.alphaMode, "alpha mode is not the entry's own almo box").toBe(false);
  expect(refused.codedPictures[1] ?? 0, 'the stand-in codes an alpha auxiliary picture layer').toBe(0);
  expect(acceptedHevcAlpha(standIn), 'an opaque hvc1 stand-in must be refused').toBe(false);

  // A changed payload under the same tags keeps the entry and both layers; only the digest moves.
  const mdat = childBoxes(accepted, 0, accepted.length).find(({ type }) => type === 'mdat');
  expect(mdat, 'the accepted fixture has no mdat').toBeDefined();
  const altered = Buffer.from(accepted);
  altered[mdat!.start + 6] ^= 0xff; // inside the first sample's first NAL payload, past its length and header
  const changed = hevcAlphaGuard(altered);
  expect(changed.sampleEntry, 'the changed payload lost its sample entry').toBe('hvc1');
  expect(changed.alphaMode, 'the changed payload lost its almo box').toBe(true);
  expect(changed.codedPictures, 'the changed payload lost its alpha layer').toEqual({ 0: 30, 1: 30 });
  expect(changed.sha256, 'a changed payload kept the accepted digest').not.toBe(ACCEPTED_SHA256);
  expect(acceptedHevcAlpha(altered), 'a changed payload must be refused').toBe(false);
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
