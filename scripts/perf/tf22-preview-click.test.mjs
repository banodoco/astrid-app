/*
 * Plan 86 / TF-2.2 "Preview click" — focused proof.
 *
 * From a pointer interaction with the preview pane's own position control until
 * the frame under the pointer is shown, the first time and again, at five kinds
 * of point (inside a clip, on a cut, inside a shot, on a transition, and
 * somewhere not yet loaded). Five runs at each kind, FIRST then REPEATED. Plus
 * the two falsifiability controls:
 *   (a) with `TF22_INJECT_DELAY_MS` (default 400) a deliberately slowed seek
 *       reads slower than the same seek without it;
 *   (b) two unchanged runs read identical/unchanged within the poll's noise.
 *
 * Where the preview pane's position control actually is — verified on base
 * 4b1885e8b, so this is decided, not guessed:
 *   - The *normal* preview pane has NO click-to-seek. Its only pointer handler is
 *     `src/tools/video-editor/components/PreviewPanel/PreviewPanel.tsx:159`
 *     (`onPointerDownCapture`), which sets `contextTarget`/`inspectorTarget` to
 *     `preview` and clears the clip selection; it never seeks. A preview click
 *     that seeks the playhead therefore does not exist on this base, and this
 *     card does not invent one and does not silently swap in the ruler (a ruler
 *     click is TF-1's input).
 *   - The preview pane's own pointer-to-time control is the FULLSCREEN scrubber:
 *     `src/tools/video-editor/components/PreviewPanel/PreviewTransport.tsx:322-363`
 *     (`PreviewScrubber`), a Base UI `Slider` with `label="Playback position"`,
 *     `step={1}`, whose `onChange` calls `onSeekFrame(frame)`
 *     (wired at `RemotionPreview.tsx:748-749` to `requestSeek`, i.e.
 *     `Player.seekTo`). Its fullscreen mode is entered by the transport's own
 *     "Full screen" button (`PreviewTransport.tsx:163-172` →
 *     `RemotionPreview.tsx:552` `usePreviewFullscreen.toggle`). That is the
 *     control this card measures.
 *
 * The scrubber is a Base UI `Slider` (`@base-ui/react@1.4.1`). Its `Control`
 * maps a left pointer press/move to a value (`SliderControl.js` `onPointerDown`
 * / `handleTouchMove` → `SliderRoot.js` `setValue` → `onValueChange`); its
 * `Thumb` renders the `<input type="range" aria-label="Playback position">`, and
 * the thumb sits inside the track inside the control (`SliderThumb.js` /
 * `SliderTrack.js`, and `PreviewTransport.tsx:240-251`). The seek here is a real
 * pointer drag of that thumb (press the thumb, move to the pixel for the target
 * frame, release), with the pixel for a frame read off the track/thumb boxes —
 * `x(F) = track.x + thumb.width/2 + (track.width - thumb.width) * (F - min) /
 * (max - min)`, the track's box being the control's content box, which is what
 * `getFingerState` measures against — then corrected against the frame the
 * editor reports.
 *
 * A press in fullscreen is not automatically a press on the scrubber: the
 * picture lies over the whole player (`RemotionPreview.tsx:830-838`, `z-[5]`)
 * and a mouse click on it plays or pauses (`RemotionPreview.tsx:664-668`),
 * while the bar is hidden by a class, not a style, whenever the chrome is idle
 * (`PreviewTransport.tsx:108` — so clearing the inline style does not reveal
 * it). The probe therefore wakes the transport the way the app does (a real
 * pointer move over the player, `RemotionPreview.tsx:770`), pins it visible, and
 * checks the point with `elementFromPoint` before every press, so the input can
 * only ever land on the playback-position slider. `presses` in each record names
 * what the pointer actually hit.
 *
 * The proof that the right frame was shown is the pixel match against an
 * independently decoded reference picture (plus the wrong-timestamp negative
 * control), never the editor's own `data-current-time`: that attribute is the
 * editor's playback state, so it cannot say what the Player drew.
 *
 * Run alone on GitHub-hosted ubuntu-24.04 by `.github/workflows/focused-proof.yml`
 * as `node --test --test-reporter=junit scripts/perf/tf22-preview-click.test.mjs`.
 * The runner installs Node 20.19.0, `npm ci`, Playwright's bundled Chromium,
 * ffmpeg/ffprobe; it does NOT install astrid-runtime or ImageMagick.
 *
 * The preview here plays images only (`public/example-image1.jpg` /
 * `example-image2.jpg`), which the bundled Chromium decodes. The demo timeline's
 * V2 clip is H.264 (`example-video.mp4`), which the bundled Chromium cannot
 * decode, so no target lands on it; that is stated in the manifest's limits.
 *
 * Measuring half: this file changes measuring tools only, never the product, and
 * never an existing test's assertions. It reuses `playhead-seek-probe.mjs` for
 * the launch-independent pieces (`MEDIA_SELECTOR`, `currentTime`, `beginInput`,
 * `hideTransport`, `makeReference`, `matchPixels`) and drives the preview pane's
 * fullscreen scrubber itself, because `probeSeek` seeks by the ruler.
 */
import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { declaredSkipIf } from '../quality/declared-skip.mjs';
import { chromium } from 'playwright';
import { createTokenFile, buildFakeRuntimeEnv } from '../../tests/e2e/fake-runtime/launch.mjs';
import {
  beginInput,
  currentTime,
  hideTransport,
  makeReference,
  matchPixels,
  MEDIA_SELECTOR,
  PREVIEW,
  RULER,
  FPS,
} from './playhead-seek-probe.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const PROJECT_ID = 'demo-project-id';
const TIMELINE_SLUG = 'demo-timeline';
const EDITOR_PATH = `/tools/video-editor?${new URLSearchParams({
  runtime: '1',
  runtimeProject: PROJECT_ID,
  runtimeTimeline: TIMELINE_SLUG,
  localTest: '1',
}).toString()}`;

/** How long the editor needs to boot, resolve assets and lay the timeline out (the shared harness's value). */
const EDITOR_SETTLE_MS = 9_000;
/** Chromium resolves every provider/foreign host to a closed loopback port, so a stray fetch fails fast. */
const BROWSER_ARGS = [
  '--no-sandbox',
  '--autoplay-policy=no-user-gesture-required',
  '--host-resolver-rules=MAP supabase.co 127.0.0.1:1, MAP *.supabase.co 127.0.0.1:1, '
    + 'MAP *.supabase.in 127.0.0.1:1, MAP openrouter.ai 127.0.0.1:1, MAP *.openrouter.ai 127.0.0.1:1, '
    + 'MAP api.openai.com 127.0.0.1:1, MAP api.anthropic.com 127.0.0.1:1, '
    + 'MAP huggingface.co 127.0.0.1:1, MAP *.huggingface.co 127.0.0.1:1',
];

const IMAGE_THRESHOLD = Number(process.env.TF22_IMAGE_RMSE_THRESHOLD ?? 0.25);
const INJECT_DELAY_MS = Number(process.env.TF22_INJECT_DELAY_MS ?? 400);
const RUNS = Number(process.env.TF22_RUNS ?? 5);

/** The preview pane's own position control, once fullscreen has revealed it (`PreviewTransport.tsx:351-363`). */
const SCRUBBER_INPUT = 'input[type="range"][aria-label="Playback position"]';
/** The same control, scoped to the preview surface's player (`PreviewPanel.tsx:210`). */
const SCRUBBER_SELECTOR = `${PREVIEW} ${SCRUBBER_INPUT}`;

/** Attempts allowed to land the pointer input on the target frame before the probe fails. */
const MAX_DRAG_ATTEMPTS = 4;
/** Set on the player while the preview fills the screen (`RemotionPreview.tsx:771`). */
const FULLSCREEN_ATTRIBUTE = 'data-preview-fullscreen';
/** The transport bar that carries the scrubber; the probe hides it so chrome never bleeds into the compared pixels. */
const TRANSPORT_SELECTOR = '.astrid-preview-transport';

/**
 * The player's own interim states, neither of which is the frame under the
 * pointer: the loading placeholder Remotion swaps in place of the composition
 * while the frame's media is still arriving (`RemotionPreview.tsx:822`), and the
 * paused-seek hold — a canvas copy of the previous picture drawn over the stage
 * (`usePausedSeekHold.ts:139-142`). A capture taken while either is up reads the
 * wrong thing, so the probe waits for a real picture and never photographs the hold.
 */
const LOADING_PLACEHOLDER = '[data-testid="preview-loading-placeholder"]';
const SEEK_HOLD = '[data-preview-seek-hold]';
/** The stage's sibling that hosts the paused-seek hold; the stage itself has no test id (`RemotionPreview.tsx:782-793`). */
const SEEK_HOLD_HOST = '[data-preview-seek-hold-host]';

/** How long the picture may take to come back after a pointer input before the probe fails. */
const PICTURE_WAIT_MS = Number(process.env.TF22_PICTURE_WAIT_MS ?? 30_000);
/** How many times a capture may lose the picture to an interim state before the probe fails. */
const CAPTURE_ATTEMPTS = Number(process.env.TF22_CAPTURE_ATTEMPTS ?? 3);

/**
 * The five kinds of point, on the seeded control timeline.
 *
 * Control geometry — track V1 paints above V2, so the visible picture is V1:
 *   V1: clip-hero `example-image1.jpg` [0,4) · clip-title (text) [4,6.5) · clip-detail `example-image2.jpg` [6.5,10.5)
 *   V2: clip-video `example-video.mp4` [1.5,6.5) — H.264, not decoded by bundled Chromium, never a target
 * An `<img>` is present on V1 in [0,4) (image1) and [6.5,10.5) (image2); the
 * 4–6.5 title card carries no image. The V2 clip is H.264, which Playwright's
 * bundled Chromium cannot decode, so every target also stays clear of its
 * [1.5,6.5) window (its letterbox would otherwise sit behind V1's bars).
 * Each target is therefore inside an image-only window and can be proved
 * pixel-for-pixel. The control carries no nested shot and no crossfade element,
 * so those two kinds are exercised at the nearest representative media position
 * and the run manifest says so.
 */
const POINT_KINDS = [
  { name: 'not-yet-loaded', time: 7.0, reference: 'detail', note: 'a region whose image has not been fetched yet; run first, before any other seek, so its first run is genuinely cold' },
  { name: 'inside-a-clip', time: 1.0, reference: 'hero', note: 'strictly inside the hero image clip (V1, [0,4)), clear of every edge' },
  { name: 'on-a-cut', time: 6.5, reference: 'detail', note: 'exactly the title→detail clip boundary (frame 195), where two clips abut' },
  { name: 'inside-a-shot', time: 7.5, reference: 'detail', note: 'inside the detail image clip (V1, [6.5,10.5)); the control carries no nested shot, so this is the representative media position' },
  { name: 'on-a-transition', time: 0.5, reference: 'hero', note: 'the point just before the V2 clip cuts in over V1; the control carries no crossfade element' },
];

/** Park time used between a kind's runs so each "first" seek is a real move, not a no-op (both are safe image points). */
function parkTime(target) {
  return target >= 5 ? 1.0 : 7.0;
}

/**
 * The reference picture a point in the timeline shows: V1 paints image1 over
 * [0,4) and image2 over [6.5,10.5), and the only park points used are 1.0 and
 * 7.0 — one on each side of the title card.
 */
function referenceForTime(seconds) {
  return seconds < 5 ? 'hero' : 'detail';
}

/** Frame numbers are the scrubber's own unit; the five points are frame-exact at the control's 30 fps. */
function frameOf(seconds) {
  return Math.round(seconds * FPS);
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolvePort(address.port));
    });
  });
}

async function waitForHttp(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no attempt';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { redirect: 'manual' });
      if (response.status < 500) return response;
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error.message;
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
  throw new Error(`timed out after ${timeoutMs} ms waiting for ${url}: ${lastError}`);
}

function captureOutput(child, sink) {
  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue;
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => sink.push(chunk));
  }
}

function terminate(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  const exited = new Promise((resolveExit) => child.once('exit', resolveExit));
  try {
    if (child.pid) process.kill(-child.pid, 'SIGTERM');
    else child.kill('SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
  const kill = setTimeout(() => {
    try {
      if (child.pid) process.kill(-child.pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }, 5_000);
  kill.unref?.();
  return exited;
}

/**
 * Boot the editor dev server and the fake Runtime as child processes, using the
 * launcher's own environment builder, and wait until both answer. Returns the
 * live handles plus a `close()` that stops both and removes the token directory.
 */
async function boot() {
  const editorPort = await freePort();
  const fakePort = await freePort();
  const token = createTokenFile();
  const fakeEnv = buildFakeRuntimeEnv({ port: fakePort, tokenFile: token.tokenFile, token: token.token });
  const env = {
    ...process.env,
    ...fakeEnv,
    PLAYWRIGHT_PORT: String(editorPort),
    FAKE_RUNTIME_PORT: String(fakePort),
    FAKE_RUNTIME_TOKEN_FILE: token.tokenFile,
  };
  const log = { fake: [], editor: [] };
  const fake = spawn(process.execPath, [
    'tests/e2e/fake-runtime/launch.mjs', '--serve',
    '--port', String(fakePort), '--token-file', token.tokenFile,
  ], { cwd: REPO_ROOT, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const editor = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', [
    'run', 'dev', '--', '--mode', 'test', '--host', '127.0.0.1', '--port', String(editorPort),
  ], { cwd: REPO_ROOT, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  captureOutput(fake, log.fake);
  captureOutput(editor, log.editor);
  try {
    await waitForHttp(`http://127.0.0.1:${fakePort}/runtime-config/v1/workspace.json`, 60_000);
    await waitForHttp(`http://127.0.0.1:${editorPort}/`, 180_000);
  } catch (error) {
    await terminate(editor);
    await terminate(fake);
    token.dispose();
    const tail = (rows) => rows.join('').split('\n').slice(-20).join('\n');
    throw new Error(`editor/runtime did not boot: ${error.message}\n--- editor ---\n${tail(log.editor)}\n--- fake runtime ---\n${tail(log.fake)}`);
  }
  return {
    editorUrl: `http://127.0.0.1:${editorPort}${EDITOR_PATH}`,
    log,
    async close() {
      await terminate(editor);
      await terminate(fake);
      token.dispose();
    },
  };
}

/** Open the editor over the fake Runtime and wait until its preview and ruler are usable. */
async function openEditor(page, editorUrl) {
  await page.addInitScript(() => {
    try {
      // A fresh profile would otherwise open onboarding over the editor and swallow the ruler input.
      window.localStorage.setItem('astrid-setup-complete', 'true');
      window.localStorage.setItem('astrid.lastSelectedProjectId', 'stale-project-from-earlier-session');
    } catch {
      /* storage unavailable — the waits below still gate on the editor itself */
    }
  });
  await page.goto(editorUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForFunction(() => {
    const runtime = window.__ASTRID_APP_LOCAL_TEST__;
    return runtime?.enabled
      && Array.isArray(runtime.diagnostics?.loader)
      && Array.isArray(runtime.diagnostics?.runtime);
  }, undefined, { timeout: 90_000 });
  await page.getByRole('button', { name: 'Render', exact: true }).waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForTimeout(EDITOR_SETTLE_MS);
  await page.locator(PREVIEW).first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.locator(RULER).first().waitFor({ state: 'visible', timeout: 30_000 });
}

/**
 * Enter the preview pane's own fullscreen through the transport's Full screen
 * button (`PreviewTransport.tsx:163-172`), the only path that reveals the
 * pane's position control: the editor's `F` shortcut deliberately drives the
 * *panel* Full Screen instead (`TimelineEditorShellCore.tsx:477-483`), which
 * does not show the scrubber.
 */
async function enterFullscreen(page) {
  const preview = page.locator(PREVIEW).first();
  const button = preview.getByRole('button', { name: 'Full screen', exact: true });
  await button.waitFor({ state: 'visible', timeout: 30_000 });
  await button.click();
  try {
    await page.waitForFunction(
      (attribute) => document.querySelector(`[${attribute}]`) !== null,
      FULLSCREEN_ATTRIBUTE,
      { timeout: 30_000 },
    );
  } catch (error) {
    throw new Error(
      `the preview pane never entered fullscreen, so its position control never appeared: ${error.message} `
      + '(PreviewTransport.tsx:163-172 → RemotionPreview.tsx:552 usePreviewFullscreen.toggle)',
    );
  }
  await preview.locator(SCRUBBER_INPUT).first().waitFor({ state: 'attached', timeout: 30_000 });
}

/**
 * Read the frames the scrubber's geometry is built from. Base UI puts the
 * `<input type="range">` inside the thumb, which sits inside the track inside
 * the control (`SliderThumb.js` / `SliderTrack.js`); the track's own box is the
 * control's content box, which is exactly what the pointer-to-value mapping
 * measures against (`SliderControl.js` `getFingerState`), so the pixel for a
 * frame is read straight off the track and thumb rectangles.
 */
async function scrubberGeometry(page) {
  const geometry = await page.evaluate((selector) => {
    const input = document.querySelector(selector);
    if (!(input instanceof HTMLInputElement)) return null;
    const thumb = input.parentElement;
    const track = thumb && thumb.parentElement instanceof HTMLElement ? thumb.parentElement : null;
    if (!thumb || !track) return null;
    const trackRect = track.getBoundingClientRect();
    const thumbRect = thumb.getBoundingClientRect();
    return {
      track: { x: trackRect.x, y: trackRect.y, width: trackRect.width, height: trackRect.height },
      thumb: { x: thumbRect.x, y: thumbRect.y, width: thumbRect.width, height: thumbRect.height },
      min: Number(input.getAttribute('min') ?? 0),
      max: Number(input.getAttribute('max')),
      step: Number(input.getAttribute('step') ?? 1),
      value: Number(input.value),
    };
  }, SCRUBBER_SELECTOR);
  if (
    !geometry
    || !(geometry.thumb.width > 0)
    || !(geometry.track.height > 0)
    || !(geometry.track.width > geometry.thumb.width)
    || !Number.isFinite(geometry.max)
  ) {
    throw new Error(`the fullscreen scrubber's geometry is not readable: ${JSON.stringify(geometry)}`);
  }
  return geometry;
}

/**
 * Reveal the transport before a pointer input the way the app's own fullscreen
 * chrome does, then pin it: a real pointer move over the player calls the app's
 * `wakeChrome` (`RemotionPreview.tsx:770`), and the inline `visible` beats the
 * `invisible` class the bar wears while the chrome is idle
 * (`PreviewTransport.tsx:108`), so the scrubber is hit-testable and not merely
 * laid out. Clearing the inline style would not do it: the bar is hidden by a
 * class, and an invisible bar is not a hit target.
 */
async function revealTransport(page) {
  const player = await page.locator(`[${FULLSCREEN_ATTRIBUTE}]`).first().boundingBox().catch(() => null);
  if (player) await page.mouse.move(Math.round(player.x + player.width / 2), Math.round(player.y + player.height / 2));
  await page.locator(TRANSPORT_SELECTOR).evaluateAll((nodes) => {
    for (const node of nodes) node.style.visibility = 'visible';
  });
  await page.waitForTimeout(40);
}

/**
 * What a press at (x, y) would land on, named: the guard that keeps this probe
 * from pressing the picture. In fullscreen the picture covers the player and its
 * click plays or pauses (`RemotionPreview.tsx:664-668`), so a press that misses
 * the scrubber is not a missed measurement, it is a different action.
 */
async function pressTarget(page, x, y) {
  return page.evaluate(({ x, y }) => {
    const node = document.elementFromPoint(x, y);
    if (!node) return 'nothing';
    const describe = (element) => {
      const testid = element.getAttribute('data-testid');
      const aria = element.getAttribute('aria-label');
      const className = typeof element.className === 'string' ? element.className.trim().replace(/\s+/g, '.') : '';
      return `${element.tagName.toLowerCase()}${testid ? `[${testid}]` : ''}${aria ? `[${aria}]` : ''}${className ? `.${className}` : ''}`;
    };
    const chain = [describe(node)];
    let current = node.parentElement;
    while (current && chain.length < 4) {
      chain.push(describe(current));
      current = current.parentElement;
    }
    return chain.join(' < ');
  }, { x, y });
}

/**
 * The scrubber's own marks, as `pressTarget` names them: the thumb's input
 * carries the label, and the slider's root carries `group/stage-slider`
 * (`PreviewTransport.tsx:238`), which is what makes the point a slider and not
 * the picture underneath it.
 */
const SCRUBBER_MARKS = ['Playback position', 'stage-slider'];

/**
 * Wait until a press at (x, y) would land on the scrubber, and name what is
 * there. Anything else (the fullscreen picture, whose click plays or pauses) is
 * not a seek, so the probe wakes the transport and reads again instead of
 * pressing through.
 */
async function aimAtScrubber(page, x, y) {
  let landed = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    landed = await pressTarget(page, x, y);
    if (SCRUBBER_MARKS.some((mark) => landed.includes(mark))) return landed;
    await revealTransport(page);
  }
  throw new Error(`the pointer input would land on ${landed}, not the playback-position scrubber`);
}

/** Whether the app's transport is showing its Pause control, i.e. the player is running (`PreviewTransport.tsx:151`). */
async function isPlaying(page) {
  return page.evaluate((selector) => document.querySelector(`${selector} [aria-label="Pause"]`) !== null, PREVIEW);
}

/**
 * What the preview surface is showing right now, read from the DOM the pixel
 * check will screenshot: every media element with the box Playwright's own
 * `:visible` is built from (a non-empty rectangle, not `visibility: hidden`,
 * not `display: none`), where each sits in the tree, every element carrying the
 * app's own media state, the interim states above, the surface's own box, and a
 * shallow structural outline of the stage the composition renders into. One
 * object, so a slow or missing picture is reported by name (and by DOM) instead
 * of as a bare locator timeout.
 */
async function pictureCensus(page) {
  return page.evaluate((selectors) => {
    const surface = document.querySelector(selectors.surface);
    if (!surface) return { surface: false };
    const isVisible = (node) => {
      const rect = node.getBoundingClientRect();
      const style = window.getComputedStyle(node);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    /** Where a node sits, up to four ancestors, so a stray canvas is never anonymous. */
    const path = (node) => {
      const parts = [];
      let current = node.parentElement;
      while (current && parts.length < 4) {
        const testid = current.getAttribute('data-testid');
        const className = typeof current.className === 'string' ? current.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
        parts.push(`${current.tagName.toLowerCase()}${current.id ? `#${current.id}` : ''}${testid ? `[${testid}]` : ''}${className.length ? `.${className.join('.')}` : ''}`);
        current = current.parentElement;
      }
      return parts.join(' < ');
    };
    const describe = (node) => {
      const rect = node.getBoundingClientRect();
      const style = window.getComputedStyle(node);
      const src = node.getAttribute('src') ?? node.getAttribute('poster') ?? '';
      return {
        tag: node.tagName.toLowerCase(),
        testid: node.getAttribute('data-testid'),
        mediaState: node.getAttribute('data-media-state'),
        box: [Math.round(rect.width), Math.round(rect.height)],
        visibility: style.visibility,
        visible: isVisible(node),
        src: src.split('/').pop() || null,
        path: path(node),
      };
    };
    const outline = (root, maxDepth) => {
      const lines = [];
      const walk = (node, depth) => {
        if (depth > maxDepth || lines.length >= 48) return;
        const rect = node.getBoundingClientRect();
        const attributes = ['data-testid', 'data-media-state', 'data-preview-decoded-frame', 'data-preview-presented-frame', 'data-clip-id', 'data-preview-seek-hold']
          .flatMap((name) => {
            const value = node.getAttribute(name);
            return value === null ? [] : [`${name}=${value}`];
          });
        lines.push(`${'  '.repeat(depth)}<${node.tagName.toLowerCase()}${attributes.length ? ` ${attributes.join(' ')}` : ''}> ${Math.round(rect.width)}x${Math.round(rect.height)}`);
        for (const child of node.children) walk(child, depth + 1);
      };
      walk(root, 0);
      return lines;
    };
    const holdHost = surface.querySelector(selectors.seekHoldHost);
    const stage = holdHost?.previousElementSibling ?? surface;
    const rect = surface.getBoundingClientRect();
    return {
      surface: true,
      surfaceBox: [Math.round(rect.width), Math.round(rect.height)],
      surfaceHidden: surface.hasAttribute('hidden'),
      pictures: [...surface.querySelectorAll('img')].map(describe),
      videos: [...surface.querySelectorAll('video')].map(describe),
      canvases: [...surface.querySelectorAll('canvas')].map(describe),
      mediaStates: [...surface.querySelectorAll('[data-media-state]')].map(describe),
      decodedFrames: [...surface.querySelectorAll('[data-preview-decoded-frame]')].map((node) => `${node.getAttribute('data-preview-decoded-frame')}/${node.getAttribute('data-preview-presented-frame')}`),
      stageOutline: outline(stage, 3),
      loadingPlaceholder: surface.querySelector(selectors.loadingPlaceholder) !== null,
      seekHold: surface.querySelector(selectors.seekHold) !== null,
      fullscreen: document.querySelector(selectors.fullscreen)?.getAttribute(selectors.fullscreenAttribute) ?? null,
      currentTime: surface.getAttribute('data-current-time'),
      stageHtml: stage.innerHTML.slice(0, 1200),
      playerAttributes: (() => {
        const player = surface.querySelector(selectors.fullscreen);
        if (!player) return null;
        return [...player.attributes]
          .filter((attribute) => attribute.name.startsWith('data-'))
          .map((attribute) => `${attribute.name}=${attribute.value}`)
          .join(' ');
      })(),
    };
  }, {
    surface: PREVIEW,
    loadingPlaceholder: LOADING_PLACEHOLDER,
    seekHold: SEEK_HOLD,
    seekHoldHost: SEEK_HOLD_HOST,
    fullscreen: `[${FULLSCREEN_ATTRIBUTE}]`,
    fullscreenAttribute: FULLSCREEN_ATTRIBUTE,
  });
}

/** Whether the census describes a picture the pixel check can photograph. */
function pictureIsUp(census) {
  return census.surface === true
    && census.seekHold !== true
    && census.pictures.some((picture) => picture.visible === true);
}

/** The census, trimmed to the counts a record keeps: the DOM outline stays in the failure message. */
function summarizeCensus(census) {
  return {
    pictures: census.pictures.length,
    visiblePictures: census.pictures.filter((picture) => picture.visible === true).length,
    videos: census.videos.length,
    canvases: census.canvases.length,
    mediaStates: census.mediaStates.map((node) => `${node.tag}[${node.mediaState}]`),
    decodedFrames: census.decodedFrames,
    surfaceBox: census.surfaceBox,
    loadingPlaceholder: census.loadingPlaceholder,
    seekHold: census.seekHold,
  };
}

/**
 * Wait until the preview is actually showing a picture again: a visible media
 * element and no paused-seek hold over the stage. Returns how long that took and
 * the census it settled on, so a picture that arrives late is a recorded number
 * in the figure rather than a silent retry, and a picture that never arrives
 * fails with the DOM that was there instead of a bare locator timeout.
 */
async function waitForPicture(page, label, timeoutMs = PICTURE_WAIT_MS) {
  const startedAt = Date.now();
  const trail = [];
  let census = null;
  for (;;) {
    census = await pictureCensus(page);
    if (pictureIsUp(census)) return { waitedMs: Date.now() - startedAt, census };
    const state = JSON.stringify(summarizeCensus(census));
    if (!trail.includes(state)) trail.push(state);
    if (Date.now() - startedAt >= timeoutMs) break;
    await page.waitForTimeout(100);
  }
  const report = JSON.stringify({ ...census, statesSeen: trail });
  process.stderr.write(`[tf22] ${label}: no picture after ${timeoutMs} ms: ${report}\n`);
  throw new Error(`the preview showed no picture within ${timeoutMs} ms of the pointer input: ${report}`);
}

/**
 * The position control's own frame: `PreviewScrubber` feeds its slider Remotion's
 * `frameupdate`, so this is the frame the player is on. Null when the control is
 * not in the DOM.
 */
async function scrubberFrame(page) {
  return page.evaluate((selector) => {
    const input = document.querySelector(selector);
    if (!(input instanceof HTMLInputElement)) return null;
    const value = Number(input.value);
    return Number.isFinite(value) ? value : null;
  }, SCRUBBER_SELECTOR);
}

/**
 * The frame the player itself published for the media it drew
 * (`ReadinessVideo.tsx:61`), recorded beside the control's frame as a second
 * opinion. Null for a frame whose media publishes no marker (a still), which is
 * why it never drives the aim.
 */
async function drawnFrame(page) {
  return page.evaluate((selector) => {
    const frames = [...document.querySelectorAll(`${selector} [data-preview-presented-frame]`)]
      .map((marker) => Number(marker.getAttribute('data-preview-presented-frame')))
      .filter((frame) => Number.isFinite(frame));
    return frames.length ? Math.max(...frames) : null;
  }, PREVIEW);
}

/**
 * Drag the preview pane's own position control to `targetFrame`, stamped on the
 * page clock immediately before the pointer input.
 *
 * The control measured is the preview pane's own fullscreen transport scrubber
 * (`PreviewTransport.tsx:322-363`, reached by the transport's Full screen button):
 * at this base the normal pane has no click-to-seek (`PreviewPanel.tsx:159` only
 * sets the context/inspector target and clears selection) and a click on the
 * fullscreen picture plays or pauses (`RemotionPreview.tsx:830-838`), so the
 * scrubber's thumb is the preview's own pointer-to-time path.
 *
 * The frame is read from the control's own value, never from the editor's
 * `data-current-time` clock, which trails the drawn frame by ~10 frames at this
 * base and so cannot be compared against a frame. The pixel for a frame comes
 * from the track/thumb boxes, and the correction loop is the ruler probe's idea —
 * re-aim by the frames the move missed — with two differences that keep it
 * stable: the pixels-per-frame is measured between the frames the previous attempt
 * landed on (bounded to 0.2-5x the geometric value), and no single attempt may
 * move the thumb more than a quarter of the track, so a bad sample re-aims
 * instead of throwing the thumb to an end of the track.
 *
 * Every press is aimed through `elementFromPoint` first, so the input can only
 * land on the scrubber: underneath the transport sits the fullscreen picture,
 * whose click plays or pauses, and that is not a seek.
 */
async function seekByScrubber(page, targetFrame, { settleMs = 350 } = {}) {
  await revealTransport(page);
  const first = await scrubberGeometry(page);
  const inputStartedAt = await beginInput(page);
  const { min, max } = first;
  const track = first.track;
  const thumbWidth = first.thumb.width;
  const y = track.y + track.height / 2;
  // Base UI's edge alignment: the thumb's centre travels from the track's left
  // inset to its right inset.
  const geometric = (track.width - thumbWidth) / Math.max(1, max - min);
  const maxStep = Math.max(8, track.width * 0.25);
  let perFrame = geometric;
  let x = track.x + thumbWidth / 2 + geometric * (targetFrame - min);
  let previous = null;
  const presses = [];
  let observed = null;
  let attempts = 0;
  for (; attempts < MAX_DRAG_ATTEMPTS; attempts += 1) {
    const current = await scrubberGeometry(page);
    const thumbCentreX = current.thumb.x + current.thumb.width / 2;
    if (attempts > 0) {
      const correction = (targetFrame - current.value) * perFrame;
      x = thumbCentreX + Math.max(-maxStep, Math.min(maxStep, correction));
    }
    // Press the thumb where it currently is (Base UI records the grab offset),
    // move to the pixel for the target frame, and release to commit.
    presses.push(await aimAtScrubber(page, thumbCentreX, y));
    await page.mouse.move(thumbCentreX, y);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(settleMs);
    observed = await scrubberFrame(page);
    if (observed === targetFrame) {
      attempts += 1;
      break;
    }
    if (attempts > 0 && previous !== null && observed !== null && observed !== previous.value && x !== previous.x) {
      const measured = (x - previous.x) / (observed - previous.value);
      if (Number.isFinite(measured) && measured > 0) {
        perFrame = Math.min(geometric * 5, Math.max(geometric * 0.2, measured));
      }
    }
    previous = { x, value: observed };
  }
  const editorTime = await currentTime(page);
  const frame = observed === null ? Math.round(editorTime * FPS) : observed;
  return {
    inputStartedAt,
    targetFrame,
    frame,
    drawnFrame: await drawnFrame(page),
    editorTime,
    attempts,
    presses,
    perFrame: Number(perFrame.toFixed(4)),
    geometricPerFrame: Number(geometric.toFixed(4)),
    maxStep: Number(maxStep.toFixed(1)),
    aimSignal: observed === null ? 'current-time-fallback' : 'scrubber-value',
    aimed: frame === targetFrame,
  };
}

/**
 * One preview-pane seek measurement: drag the fullscreen scrubber to the frame
 * for `targetTime`, optionally wait `injectDelayMs`, then poll until the preview
 * matches `referencePath` (the probe's independent reference-picture check).
 *
 * The seek is measured until the right frame is shown, so the wait for a picture
 * is inside the figure, and a picture the player takes seconds to put back stands
 * in it. What is never inside it is the wrong picture: the hold over the stage and
 * Remotion's loading placeholder are waited out, and the capture is retried when
 * one of them takes the picture away between the wait and the screenshot.
 * `pictureWaitMs` and `captureAttempts` are recorded so that shows in the run.
 *
 * Returns the same contract the run manifest records for TF-1 plus the pixel
 * evidence: the matched RMSE, the wrong-reference RMSE, and whether the right
 * frame was actually shown.
 */
async function probeScrub(page, options) {
  const {
    targetTime, referencePath, wrongReferencePath, label,
    threshold = 0.25, injectDelayMs = 0, settleMs = 350, mediaSelector = MEDIA_SELECTOR, artifactsDir,
  } = options;
  const playingBefore = await isPlaying(page);
  const seek = await seekByScrubber(page, frameOf(targetTime), { settleMs });
  // The aim is enforced before the picture check: a pointer input that landed on
  // the wrong frame fails here, with the geometry, instead of being masked by a
  // static clip whose reference picture cannot tell two frames apart. The picture
  // check below stays the falsifiability control for the frame that is shown.
  if (!seek.aimed) {
    throw new Error(
      `the pointer input did not land on the target frame: target ${seek.targetFrame}, control reported ${seek.frame} `
      + `(signal ${seek.aimSignal}, ${seek.perFrame} px/frame vs geometric ${seek.geometricPerFrame}, max step ${seek.maxStep}), `
      + `attempts ${seek.attempts}, presses ${JSON.stringify(seek.presses)}`,
    );
  }
  if (injectDelayMs > 0) await page.waitForTimeout(injectDelayMs);
  const picture = await waitForPicture(page, label);
  const playingAfter = await isPlaying(page);
  let match = null;
  let captureAttempts = 0;
  while (captureAttempts < CAPTURE_ATTEMPTS) {
    captureAttempts += 1;
    try {
      match = await matchPixels(page, {
        label, referencePath, wrongReferencePath,
        inputStartedAt: seek.inputStartedAt, mediaSelector, threshold, artifactsDir,
      });
      break;
    } catch (error) {
      if (captureAttempts >= CAPTURE_ATTEMPTS) throw error;
      process.stderr.write(`[tf22] ${label}: capture ${captureAttempts} lost the picture (${error.message.split('\n')[0]}); waiting for it again\n`);
      await waitForPicture(page, `${label}-retry${captureAttempts}`);
    }
  }
  if (picture.waitedMs > 1_000 || captureAttempts > 1) {
    process.stderr.write(`[tf22] ${label}: picture after ${picture.waitedMs} ms, capture attempts ${captureAttempts}\n`);
  }
  return {
    inputStartedAt: seek.inputStartedAt,
    targetFrame: seek.targetFrame,
    frame: seek.frame,
    drawnFrame: seek.drawnFrame,
    observedTime: seek.editorTime,
    aimSignal: seek.aimSignal,
    dragAttempts: seek.attempts,
    presses: seek.presses,
    perFrame: seek.perFrame,
    geometricPerFrame: seek.geometricPerFrame,
    playingBefore,
    playingAfter,
    pictureWaitMs: picture.waitedMs,
    picture: summarizeCensus(picture.census),
    captureAttempts,
    inputToPixelMatchMs: match.matched ? match.inputToPixelMatchMs : null,
    rmse: match.rmse,
    wrongRmse: match.wrongRmse,
    matched: match.matched,
  };
}

function median(values) {
  const nums = values.filter((value) => typeof value === 'number' && Number.isFinite(value)).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = Math.floor(nums.length / 2);
  return Number((nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2).toFixed(1));
}

let env = null;
let bootError = null;
let browser = null;
let context = null;
let page = null;
let artifactsDir = null;

before(async () => {
  try {
    env = await boot();
    artifactsDir = await mkdtemp(join(tmpdir(), 'tf22-preview-click-'));
    browser = await chromium.launch({ args: BROWSER_ARGS });
    context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    page = await context.newPage();
    await openEditor(page, env.editorUrl);
    await enterFullscreen(page);
  } catch (error) {
    bootError = error;
  }
});

after(async () => {
  await browser?.close().catch(() => {});
  await env?.close().catch(() => {});
});

test('TF-2.2 preview click: first and repeated scrubber seeks at five kinds of point, with the two falsifiability controls', { timeout: 3_600_000 }, async (t) => {
  if (bootError) {
    if (declaredSkipIf(t, 'perf-editor-venue-unavailable')) return;
    throw bootError;
  }

  const referencePaths = {
    hero: join(artifactsDir, 'reference-example-image1.png'),
    detail: join(artifactsDir, 'reference-example-image2.png'),
  };
  const sources = {
    hero: join(REPO_ROOT, 'public', 'example-image1.jpg'),
    detail: join(REPO_ROOT, 'public', 'example-image2.jpg'),
  };
  // Decode both reference pictures once, so a bad source fails here, by name.
  await Promise.all(Object.keys(sources).map((key) => makeReference('ffmpeg', sources[key], referencePaths[key])));

  const manifestPath = join(process.env.RUNNER_TEMP ?? tmpdir(), 'tf22-preview-click.json');

  const records = [];
  const controlResults = {};
  const limitations = [
    'the input measured is the preview pane\'s own fullscreen transport scrubber, not a click on the picture: at this base the normal pane has no click-to-seek (PreviewPanel.tsx:159 only sets context/inspector target and clears selection) and a click on the fullscreen picture plays or pauses (RemotionPreview.tsx:830-838), so the scrubber\'s thumb is the preview\'s pointer-to-time path',
    'inputToPixelMatchMs is an upper bound: the probe polls every 100 ms (the source probe\'s cadence)',
    'the player can briefly replace the picture while it catches up with a seek (Remotion\'s loading placeholder) or hold the previous one over the stage (the paused-seek hold, usePausedSeekHold.ts); the probe waits those out, records the wait as pictureWaitMs, and never photographs the hold, so the figure includes the wait and the pixel check still sees only the frame the player drew',
    'the normal preview pane has no click-to-seek (PreviewPanel.tsx:159 clears selection only); the measured control is the preview pane\'s fullscreen scrubber (PreviewTransport.tsx:322-363), reached through the transport\'s Full screen button',
    'the control is the seeded demo timeline; it carries no nested shot and no crossfade element, so those two kinds are exercised at the nearest representative media position (see each record\'s note)',
    'the preview is image-only here: the demo\'s V2 clip is H.264, which Playwright\'s bundled Chromium cannot decode, so no target lands on it',
    'references are decoded and compared with ffmpeg + a pure-JS RMSE; ImageMagick is not installed by focused-proof.yml',
    'the compiled editor and the heavy project are not exercised by this venue (TF-0/TF-3); this is the development server on the control',
  ];

  try {
    await t.test('five kinds of point, FIRST then REPEATED', async () => {
      for (const kind of POINT_KINDS) {
        const wrong = kind.reference === 'hero' ? 'detail' : 'hero';
        for (let run = 0; run < RUNS; run += 1) {
          await probeScrub(page, {
            targetTime: parkTime(kind.time), referencePath: referencePaths[referenceForTime(parkTime(kind.time))],
            label: `${kind.name}-park-${run}`, threshold: IMAGE_THRESHOLD, artifactsDir,
          });
          const first = await probeScrub(page, {
            targetTime: kind.time, referencePath: referencePaths[kind.reference], wrongReferencePath: referencePaths[wrong],
            label: `${kind.name}-first-${run}`, threshold: IMAGE_THRESHOLD, artifactsDir,
          });
          records.push({ kind: kind.name, phase: 'first', run, note: kind.note, targetTime: kind.time, ...first });

          const repeated = await probeScrub(page, {
            targetTime: kind.time, referencePath: referencePaths[kind.reference], wrongReferencePath: referencePaths[wrong],
            label: `${kind.name}-repeated-${run}`, threshold: IMAGE_THRESHOLD, artifactsDir,
          });
          records.push({ kind: kind.name, phase: 'repeated', run, note: kind.note, targetTime: kind.time, ...repeated });
        }
      }
    });

    await t.test('control: a deliberately slowed seek reads slower', async () => {
      await probeScrub(page, {
        targetTime: parkTime(1.0), referencePath: referencePaths.detail, label: 'control-park', threshold: IMAGE_THRESHOLD, artifactsDir,
      });
      const base = await probeScrub(page, {
        targetTime: 1.0, referencePath: referencePaths.hero, wrongReferencePath: referencePaths.detail,
        label: 'control-plain', threshold: IMAGE_THRESHOLD, artifactsDir,
      });
      await probeScrub(page, {
        targetTime: parkTime(1.0), referencePath: referencePaths.detail, label: 'control-park-delayed', threshold: IMAGE_THRESHOLD, artifactsDir,
      });
      const delayed = await probeScrub(page, {
        targetTime: 1.0, referencePath: referencePaths.hero, wrongReferencePath: referencePaths.detail,
        label: `control-delayed-${INJECT_DELAY_MS}`, threshold: IMAGE_THRESHOLD, injectDelayMs: INJECT_DELAY_MS, artifactsDir,
      });
      controlResults.injectedDelay = { injectDelayMs: INJECT_DELAY_MS, plainMs: base.inputToPixelMatchMs, delayedMs: delayed.inputToPixelMatchMs, plain: base, delayed };
      assert.equal(base.matched, true, `plain control seek did not show the right frame: ${JSON.stringify(base)}`);
      assert.equal(delayed.matched, true, `delayed control seek did not show the right frame: ${JSON.stringify(delayed)}`);
      assert.ok(
        delayed.inputToPixelMatchMs > base.inputToPixelMatchMs + INJECT_DELAY_MS * 0.5,
        `a seek delayed by ${INJECT_DELAY_MS} ms must read slower: plain=${base.inputToPixelMatchMs} ms, delayed=${delayed.inputToPixelMatchMs} ms`,
      );
    });

    await t.test('control: two unchanged runs read the same', async () => {
      await probeScrub(page, {
        targetTime: parkTime(1.0), referencePath: referencePaths.detail, label: 'control-unchanged-park', threshold: IMAGE_THRESHOLD, artifactsDir,
      });
      const runA = await probeScrub(page, {
        targetTime: 1.0, referencePath: referencePaths.hero, wrongReferencePath: referencePaths.detail,
        label: 'control-unchanged-a', threshold: IMAGE_THRESHOLD, artifactsDir,
      });
      await probeScrub(page, {
        targetTime: parkTime(1.0), referencePath: referencePaths.detail, label: 'control-unchanged-park-2', threshold: IMAGE_THRESHOLD, artifactsDir,
      });
      const runB = await probeScrub(page, {
        targetTime: 1.0, referencePath: referencePaths.hero, wrongReferencePath: referencePaths.detail,
        label: 'control-unchanged-b', threshold: IMAGE_THRESHOLD, artifactsDir,
      });
      controlResults.unchanged = { aMs: runA.inputToPixelMatchMs, bMs: runB.inputToPixelMatchMs, runA, runB };
      assert.equal(runA.matched, true, `unchanged run A did not show the right frame: ${JSON.stringify(runA)}`);
      assert.equal(runB.matched, true, `unchanged run B did not show the right frame: ${JSON.stringify(runB)}`);
      assert.equal(Math.round(runA.observedTime * FPS), Math.round(runB.observedTime * FPS), 'two unchanged runs must land on the same frame');
      assert.ok(
        Math.abs(runA.inputToPixelMatchMs - runB.inputToPixelMatchMs) <= 300,
        `two unchanged runs must read the same within the poll's noise: a=${runA.inputToPixelMatchMs} ms, b=${runB.inputToPixelMatchMs} ms`,
      );
    });
  } finally {
    // Always leave the raw evidence behind, whatever the assertions decided.
    const byKind = {};
    for (const kind of POINT_KINDS) {
      const rows = records.filter((record) => record.kind === kind.name);
      byKind[kind.name] = {
        note: kind.note,
        targetTime: kind.time,
        firstMs: rows.filter((row) => row.phase === 'first').map((row) => row.inputToPixelMatchMs),
        repeatedMs: rows.filter((row) => row.phase === 'repeated').map((row) => row.inputToPixelMatchMs),
        medianFirstMs: median(rows.filter((row) => row.phase === 'first').map((row) => row.inputToPixelMatchMs)),
        medianRepeatedMs: median(rows.filter((row) => row.phase === 'repeated').map((row) => row.inputToPixelMatchMs)),
        // The wait for the picture is part of the figure (the seek is measured
        // until the right frame is shown), so it is summarised beside it.
        medianPictureWaitMs: median(rows.map((row) => row.pictureWaitMs)),
        maxPictureWaitMs: rows.length ? Math.max(...rows.map((row) => row.pictureWaitMs)) : null,
        capturesRetried: rows.filter((row) => row.captureAttempts > 1).length,
      };
    }
    const manifest = {
      card: 'TF-2.2 preview click',
      venue: 'GitHub-hosted ubuntu-24.04 (focused-proof.yml)',
      project: { id: PROJECT_ID, timeline: TIMELINE_SLUG, note: 'the small several-clip control' },
      control: {
        measured: 'the preview pane\'s own fullscreen transport scrubber/thumb (PreviewTransport.tsx:322-363), reached by the transport\'s Full screen button: the preview-carried pointer-to-time path at this base',
        normalPane: 'no click-to-seek: PreviewPanel.tsx:159 only sets context/inspector target and clears selection',
        fullscreenPicture: 'a click on the picture plays or pauses (RemotionPreview.tsx:830-838), which is why every press is aimed at the scrubber\'s thumb and guarded by elementFromPoint',
      },
      fps: FPS,
      runs: RUNS,
      imageThreshold: IMAGE_THRESHOLD,
      records,
      aim: {
        signal: 'scrubber-value: the control\'s own frame (`PreviewScrubber` feeds its slider Remotion\'s `frameupdate`), read back after every attempt and required to equal the target frame before the picture check',
        beside: 'the editor\'s `data-current-time` is recorded per record as `editorTime` and never used to aim (it trails the drawn frame); the player\'s own `data-preview-presented-frame` is recorded as `drawnFrame` where its media publishes one',
        fallback: 'current-time-fallback, recorded per record, when the control is not in the DOM',
      },
      summaryByKind: byKind,
      controls: controlResults,
      limitations,
    };
    await mkdir(dirname(manifestPath), { recursive: true });
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    t.diagnostic(`manifest written to ${manifestPath}`);
    // The manifest file is the run's evidence, but the JUnit report is what the
    // workflow uploads and a reader has, so the figure travels in both.
    t.diagnostic(`summary by kind: ${JSON.stringify(byKind)}`);
    for (const record of records) {
      t.diagnostic(`${record.kind}/${record.phase}/${record.run}: ${JSON.stringify({
        targetFrame: record.targetFrame,
        frame: record.frame,
        drawnFrame: record.drawnFrame,
        observedTime: record.observedTime,
        aimSignal: record.aimSignal,
        dragAttempts: record.dragAttempts,
        perFrame: record.perFrame,
        presses: record.presses,
        playingBefore: record.playingBefore,
        playingAfter: record.playingAfter,
        pictureWaitMs: record.pictureWaitMs,
        picture: record.picture,
        captureAttempts: record.captureAttempts,
        matched: record.matched,
        rmse: record.rmse,
        wrongRmse: record.wrongRmse,
      })}`);
    }

    // Every recorded seek must have shown the right frame (the pixel proof), and
    // the wrong-timestamp reference must have been rejected.
    const unmatched = records.filter((record) => record.matched !== true);
    assert.equal(unmatched.length, 0, `${unmatched.length} seek(s) never matched their reference frame: ${JSON.stringify(unmatched.slice(0, 4))}`);
    const notRejected = records.filter((record) => record.wrongRmse !== null && !(record.wrongRmse > record.rmse));
    assert.equal(notRejected.length, 0, `a wrong timestamp was not rejected at: ${JSON.stringify(notRejected.slice(0, 4))}`);
  }
});
