/*
 * Plan 86 / TF-1 "Moving the playhead" — the reusable seek probe.
 *
 * This is the measuring half's probe: from moving the ruler to an arbitrary
 * point until the preview shows the right frame, stamped on the page's own
 * clock. It is ported read-only from the existing reference-picture probe in
 * `tests/e2e/timeline/preview-scrub-evidence.spec.ts` (`rulerMap`,
 * `seekByRuler`, `matchPixels`, `makeReference`, `beginInput`, `currentTime`);
 * that spec is left byte-identical and is not imported (it reads
 * `PLAYWRIGHT_PORT`/`FAKE_RUNTIME_PORT` at import time and refuses to load
 * outside its harness).
 *
 * Two deliberate differences from the source probe, both recorded in the run
 * manifest so the figure is read for what it is:
 *   - the preview screenshot is matched against an independently decoded
 *     reference picture by ffmpeg + a pure-JS RMSE, never by ImageMagick
 *     `magick` (focused-proof.yml installs ffmpeg/ffprobe, not ImageMagick);
 *   - the caller can inject a deliberate delay between the pointer input and the
 *     pixel check, so "a seek delayed on purpose is seen as slower" is a real,
 *     falsifiable assertion rather than a claim.
 *
 * The figure `inputToPixelMatchMs` is an upper bound: the probe polls every
 * `pollMs` (100 ms by default), exactly as the source probe does.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const execFileAsync = promisify(execFile);

export const FPS = 30;
export const PREVIEW = '[data-testid="video-editor-preview-surface"]';
export const RULER = '[data-testid="timeline-ruler"]';
/** The editor stage background; the reference is letterboxed onto it (the source probe's `#0b0b0b`). */
const STAGE_BACKGROUND = '0x0b0b0b';
/** The visible media primitive inside the preview, not editor chrome (the source probe's selector). */
export const MEDIA_SELECTOR = `${PREVIEW} img:visible`;

/** The editor's playback position, in seconds. It is the shared clock, not the drawn frame. */
export async function currentTime(page) {
  const value = Number(await page.locator(PREVIEW).first().getAttribute('data-current-time'));
  if (!Number.isFinite(value)) throw new Error(`preview current time is not finite: ${value}`);
  return value;
}

/** Start of the input, on the page's own clock, for the input-to-pixel-match record. */
export async function beginInput(page) {
  return page.evaluate(() => performance.now());
}

/** The ruler's client-space x of the first label and its pixels-per-second, from rendered label geometry. */
export async function rulerMap(page) {
  const labels = await page.locator(`${RULER} span`).evaluateAll((nodes) => nodes.map((node) => {
    const match = node.textContent?.trim().match(/^(\d+):(\d{2})\.(\d{2})$/);
    // The label is rendered at tick+6px and has 4px horizontal padding; use
    // its positioned parent and remove the intentional 6px label inset to get
    // the actual pointer-to-time tick coordinate without seeking to calibrate.
    const rect = node.parentElement?.getBoundingClientRect() ?? node.getBoundingClientRect();
    return match ? { time: Number(match[1]) * 60 + Number(match[2]) + Number(match[3]) / 100, x: rect.left - 6 } : null;
  }).filter((label) => label !== null));
  const first = labels[0];
  const second = labels.find((label) => label.time > (first?.time ?? -1));
  if (!first || !second) throw new Error(`timeline ruler has insufficient rendered labels: ${JSON.stringify(labels)}`);
  const pixelsPerSecond = (second.x - first.x) / (second.time - first.time);
  if (!Number.isFinite(pixelsPerSecond) || pixelsPerSecond <= 0) throw new Error(`ruler map failed: ${JSON.stringify(labels)}`);
  return { x1: first.x, time1: first.time, pixelsPerSecond };
}

/**
 * Move the ruler to `targetTime` and read back the editor's position, stamped on
 * the page clock immediately before the pointer input. Ported from the source
 * probe, including its 3-attempt correction loop.
 */
export async function seekByRuler(page, map, targetTime, { settleMs = 350 } = {}) {
  const ruler = await page.locator(RULER).boundingBox();
  if (!ruler) throw new Error('timeline ruler disappeared');
  const inputStartedAt = await beginInput(page);
  let x = map.x1 + (targetTime - map.time1) * map.pixelsPerSecond;
  if (x <= ruler.x + 2 || x >= ruler.x + ruler.width - 2) {
    throw new Error(`target ${targetTime}s is outside the visible ruler: x=${x}`);
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.mouse.click(x, ruler.y + ruler.height / 2);
    await page.waitForTimeout(settleMs);
    const observed = await currentTime(page);
    if (Math.round(observed * FPS) === Math.round(targetTime * FPS)) {
      return { observedTime: observed, inputStartedAt };
    }
    x += (targetTime - observed) * map.pixelsPerSecond;
  }
  return { observedTime: await currentTime(page), inputStartedAt };
}

/** Read a PNG's pixel dimensions from its IHDR (offsets 16 and 20, big-endian). */
export async function readPngSize(path) {
  const buffer = await readFile(path);
  if (buffer.length < 24 || buffer.readUInt32BE(0) !== 0x89504e47) throw new Error(`not a PNG: ${path}`);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

async function ffmpegRaw(ffmpegPath, args, maxBuffer) {
  const { stdout } = await execFileAsync(ffmpegPath, args, { encoding: 'buffer', maxBuffer });
  return stdout;
}

/**
 * Hide the preview transport controls before a capture, exactly as the source
 * probe does, so editor chrome never bleeds into the frame pixels.
 */
export async function hideTransport(page) {
  await page.locator('.astrid-preview-transport').evaluateAll((nodes) => {
    for (const node of nodes) node.style.visibility = 'hidden';
  });
}

/**
 * Decode `source` (a jpg/png) once through ffmpeg to a PNG the RMSE can read.
 * Kept as a separate step so a reference that ffmpeg cannot decode fails here,
 * by name, rather than mid-comparison. No ImageMagick is involved.
 */
export async function makeReference(ffmpegPath, source, outPath) {
  await mkdir(dirname(outPath), { recursive: true });
  await execFileAsync(ffmpegPath, ['-y', '-v', 'error', '-i', source, '-frames:v', '1', outPath], { encoding: 'buffer' });
  return outPath;
}

/**
 * RMSE in [0,1] between a screenshot PNG and a reference picture, both decoded
 * to raw 24-bit RGB by ffmpeg and compared byte for byte in JS. The reference is
 * scaled to the screenshot's size and letterboxed on the stage background,
 * exactly as the source probe's ImageMagick `-resize ... -extent` composed it.
 */
export async function rmse(ffmpegPath, screenshotPng, referenceImage, { background = STAGE_BACKGROUND } = {}) {
  const { width, height } = await readPngSize(screenshotPng);
  const expected = width * height * 3;
  const maxBuffer = Math.max(64 << 20, expected * 4);
  const shot = await ffmpegRaw(ffmpegPath, ['-v', 'error', '-i', screenshotPng, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], maxBuffer);
  const reference = await ffmpegRaw(ffmpegPath, [
    '-v', 'error', '-i', referenceImage, '-frames:v', '1',
    '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=${background}`,
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ], maxBuffer);
  const n = Math.min(shot.length, reference.length, expected);
  if (n < expected) throw new Error(`decoded frame too short: shot=${shot.length} reference=${reference.length} expected=${expected} (${screenshotPng})`);
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const delta = shot[i] - reference[i];
    sum += delta * delta;
  }
  return Math.sqrt(sum / n) / 255;
}

async function captureAndCompare(page, { ffmpegPath, label, referencePath, mediaSelector, artifactsDir }) {
  const media = page.locator(mediaSelector).first();
  await media.waitFor({ state: 'visible', timeout: 5_000 });
  await hideTransport(page);
  const screenshot = join(artifactsDir, `${label}.png`);
  await media.screenshot({ path: screenshot, animations: 'disabled' });
  return { screenshot, rmse: await rmse(ffmpegPath, screenshot, referencePath) };
}

/**
 * Poll the preview every `pollMs` until its picture matches `referencePath`
 * under `threshold`, then read the wrong-timestamp negative control. Returns the
 * matched screenshot's RMSE and, when a wrong reference is supplied, its RMSE.
 */
export async function matchPixels(page, { ffmpegPath = 'ffmpeg', label, referencePath, wrongReferencePath, inputStartedAt, mediaSelector = MEDIA_SELECTOR, threshold = 0.25, timeoutMs = 8_000, pollMs = 100, artifactsDir }) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await captureAndCompare(page, { ffmpegPath, label, referencePath, mediaSelector, artifactsDir });
    if (last.rmse < threshold) {
      const inputToPixelMatchMs = await page.evaluate((startedAt) => performance.now() - startedAt, inputStartedAt);
      const wrongRmse = wrongReferencePath ? await rmse(ffmpegPath, last.screenshot, wrongReferencePath) : null;
      return { ...last, wrongRmse, inputToPixelMatchMs, matched: true };
    }
    await page.waitForTimeout(pollMs);
  }
  return { ...last, wrongRmse: null, matched: false };
}

/**
 * One seek measurement: move the ruler to `targetTime`, optionally wait
 * `injectDelayMs`, then poll until the preview matches `referencePath`.
 *
 * Returns `{ inputStartedAt, observedTime, inputToPixelMatchMs }` (the contract
 * the run manifest records) plus the pixel evidence: the matched RMSE, the
 * wrong-reference RMSE, and whether the right frame was actually shown.
 */
export async function probeSeek(page, options) {
  const {
    targetTime, referencePath, wrongReferencePath, label = 'seek',
    ffmpegPath = 'ffmpeg', mediaSelector = MEDIA_SELECTOR, threshold = 0.25,
    injectDelayMs = 0, settleMs = 350, pollMs = 100, timeoutMs = 8_000, artifactsDir,
  } = options;
  const map = await rulerMap(page);
  const seek = await seekByRuler(page, map, targetTime, { settleMs });
  if (injectDelayMs > 0) await page.waitForTimeout(injectDelayMs);
  const match = await matchPixels(page, {
    ffmpegPath, label, referencePath, wrongReferencePath,
    inputStartedAt: seek.inputStartedAt, mediaSelector, threshold, pollMs, timeoutMs, artifactsDir,
  });
  return {
    inputStartedAt: seek.inputStartedAt,
    observedTime: seek.observedTime,
    inputToPixelMatchMs: match.matched ? match.inputToPixelMatchMs : null,
    rmse: match.rmse,
    wrongRmse: match.wrongRmse,
    matched: match.matched,
  };
}
