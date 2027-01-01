/*
 * Plan 86 / TF-2.1 "Keyboard seek" — focused proof.
 *
 * The keyboard path for moving the playhead, measured like TF-1: from a key
 * press until the preview shows the right frame, the first time and again, at
 * the same five kinds of point on the same seeded control project (the demo
 * timeline), on the same venue.
 *
 * The editor's real keyboard handler is `useKeyboardShortcuts`
 * (`src/tools/video-editor/hooks/useKeyboardShortcuts.ts`, the arrow branch at
 * lines 264-274): a `window` `keydown` listener, gated on the shell root
 * (`runtime.shellRootRef`, rendered as `[data-video-editor-instance]`), that
 * maps `ArrowLeft`/`ArrowRight` to `seekRelative(-1 | 1)`. `seekRelative` is
 * wired in `TimelineEditorShellCore.tsx:488` as
 * `preview.seek(Math.max(0, preview.getCurrentTime() + deltaSeconds))`, so one
 * arrow press moves the playhead by one SECOND (frame ±30 at 30 fps), clamped
 * at 0 — NOT one frame. A search of the editor finds no separate playhead
 * frame-step key at this base: `ArrowUp`/`ArrowDown` move a selected clip
 * between tracks, an unmodified arrow seeks, `Shift`-arrows are not bound (the
 * arrow branch ignores `shiftKey`), and the `←/→` = ±1 frame with `Shift` = ±1 s
 * and the `J/K/L` shuttle the plan records (`plans/86-the-timeline-feels-fast/
 * plan.md`, "End-artist UX fixes", 19 Dec 2026) are not in the code yet. So the
 * measured "arrow-key nudge and step keys" are the two bound arrow keys, and
 * this card measures what the code does and says so.
 *
 * Every measured input is a real, trusted key press (Playwright's keyboard) on
 * the editor shell root; the playhead is parked beforehand by the same ruler
 * move TF-1 uses (the unmeasured set-up), so each figure is the key press
 * alone. A press counts as arrived only when the editor reports the target frame
 * (`waitForFrame`, polling the shared clock every 100 ms — a still-image clip
 * shows one picture over many frames, so position, not picture, pins the frame),
 * and `matchPixels` then proves the shown frame is the right one. Both polls use
 * the probe's 100 ms cadence, so `inputToPixelMatchMs` is an upper bound.
 *
 * Falsifiability, both in TF-1's style:
 *   (a) with `TF21_INJECT_DELAY_MS` (default 400) a key press delayed on purpose
 *       reads slower than the same press without it;
 *   (b) a key the editor does not bind is shown to read as UNCHANGED — the
 *       playhead stays where it was and the target picture is never shown — so
 *       a build that ignored the key press could not report a fast seek.
 *
 * Run alone on GitHub-hosted ubuntu-24.04 by `.github/workflows/focused-proof.yml`
 * as `node --test --test-reporter=junit scripts/perf/tf21-keyboard-seek.test.mjs`.
 * The runner installs Node 20.19.0, `npm ci`, Playwright's bundled Chromium,
 * ffmpeg/ffprobe; it does NOT install astrid-runtime or ImageMagick.
 *
 * The preview here plays images only (`public/example-image1.jpg` /
 * `example-image2.jpg`), which the bundled Chromium decodes. The demo timeline's
 * V2 clip is H.264 (`example-video.mp4`), which the bundled Chromium cannot
 * decode, so no target lands on it; that is stated in the manifest's limits.
 *
 * Measuring half: this file changes measuring tools only, never the product, and
 * never an existing test's assertions.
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
import { beginInput, currentTime, matchPixels, makeReference, rulerMap, seekByRuler, PREVIEW, RULER, FPS } from './playhead-seek-probe.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const PROJECT_ID = 'demo-project-id';
const TIMELINE_SLUG = 'demo-timeline';
const EDITOR_PATH = `/tools/video-editor?${new URLSearchParams({
  runtime: '1',
  runtimeProject: PROJECT_ID,
  runtimeTimeline: TIMELINE_SLUG,
  localTest: '1',
}).toString()}`;

/** The editor shell root; the shortcut handler only acts on events inside it (`runtime.shellRootRef`). */
const SHELL_ROOT = '[data-video-editor-instance]';
const ARROW_RIGHT = 'ArrowRight';
const ARROW_LEFT = 'ArrowLeft';
/** A plain key the editor binds to nothing — neither a built-in nor an extension shortcut — for the falsifiability control. */
const UNBOUND_KEY = 'q';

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

const IMAGE_THRESHOLD = Number(process.env.TF21_IMAGE_RMSE_THRESHOLD ?? 0.25);
const INJECT_DELAY_MS = Number(process.env.TF21_INJECT_DELAY_MS ?? 400);
const RUNS = Number(process.env.TF21_RUNS ?? 5);

/**
 * The five kinds of point, on the seeded control timeline — the same five as
 * TF-1, so the pointer and keyboard paths are compared at the same places.
 *
 * Control geometry — track V1 paints above V2, so the visible picture is V1:
 *   V1: clip-hero `example-image1.jpg` [0,4) · clip-title (text) [4,6.5) · clip-detail `example-image2.jpg` [6.5,10.5)
 *   V2: clip-video `example-video.mp4` [1.5,6.5) — H.264, not decoded by bundled Chromium, never a target
 * Every target lies inside an image-only window and is proved pixel-for-pixel;
 * the control carries no nested shot and no crossfade element, so those two
 * kinds are exercised at the nearest representative media position and the
 * manifest says so.
 */
const POINT_KINDS = [
  { name: 'not-yet-loaded', time: 7.0, reference: 'detail', note: 'a region whose image has not been fetched yet; run first, before any other seek, so its first run is genuinely cold' },
  { name: 'inside-a-clip', time: 1.0, reference: 'hero', note: 'strictly inside the hero image clip (V1, [0,4)), clear of every edge' },
  { name: 'on-a-cut', time: 6.5, reference: 'detail', note: 'exactly the title→detail clip boundary (frame 195), where two clips abut' },
  { name: 'inside-a-shot', time: 7.5, reference: 'detail', note: 'inside the detail image clip (V1, [6.5,10.5)); the control carries no nested shot, so this is the representative media position' },
  { name: 'on-a-transition', time: 0.5, reference: 'hero', note: 'the point just before the V2 clip cuts in over V1; the control carries no crossfade element' },
];

/**
 * The editor's bound playhead keys. `delta` is the move the handler makes
 * (`seekRelative(±1)`, i.e. ±1 second); the unmeasured set-up parks the playhead
 * at `targetTime - delta` so one press lands exactly on the target frame.
 */
const KEYS = [
  { name: 'arrow-right', key: ARROW_RIGHT, delta: 1, note: 'ArrowRight → seekRelative(+1): one second forward (frame +30 at 30 fps)' },
  { name: 'arrow-left', key: ARROW_LEFT, delta: -1, note: 'ArrowLeft → seekRelative(-1): one second back, clamped at 0' },
];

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

/** Open the editor over the fake Runtime and wait until its preview, ruler and shell root are usable. */
async function openEditor(page, editorUrl) {
  await page.addInitScript(() => {
    try {
      // A fresh profile would otherwise open onboarding over the editor and swallow the ruler input.
      window.localStorage.setItem('astrid-setup-complete', 'true');
      window.localStorage.setItem('astrid.lastSelectedProjectId', 'stale-project-from-earlier-session');
      // The first-run editor tour owns the keyboard in a capture-phase listener while it runs
      // (`tour/runner/useTourKeys.ts`), which would swallow the arrow keys this card presses. Mark
      // it seen (`shared/lib/editorTourVersion.ts` → `astrid-editor-tour-v1`) so it does not start.
      window.localStorage.setItem('astrid-editor-tour-v1', '1');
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
  await page.locator(SHELL_ROOT).first().waitFor({ state: 'attached', timeout: 30_000 });
}

/** Put keyboard focus on the shell root, so a key press is delivered inside the handler's gate. */
async function focusShell(page) {
  await page.locator(SHELL_ROOT).first().focus();
}

/** A real, trusted key press on the focused shell root (no synthetic events). */
async function pressEditorKey(page, key) {
  await page.keyboard.press(key);
}
/**
 * Poll the editor's own position (every `pollMs`, the probe's cadence) until it
 * reports `targetFrame`, then return whether it arrived, the position seen and
 * the page-clock milliseconds since `inputStartedAt`. It never throws: a key the
 * editor ignores simply arrives as `reached: false`. The position is the shared
 * clock the probe already reads (`currentTime`); a picture alone cannot tell two
 * frames inside one still-image clip apart, so the position pins the frame and
 * the reference-picture check below proves it is the right one.
 */
async function waitForFrame(page, inputStartedAt, targetFrame, { timeoutMs = 8_000, pollMs = 100 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let observedTime = await currentTime(page);
  let reached = Math.round(observedTime * FPS) === targetFrame;
  while (!reached && Date.now() < deadline) {
    await page.waitForTimeout(pollMs);
    observedTime = await currentTime(page);
    reached = Math.round(observedTime * FPS) === targetFrame;
  }
  const ms = await page.evaluate((startedAt) => performance.now() - startedAt, inputStartedAt);
  return { reached, observedTime, ms };
}

/**
 * One keyboard measurement: focus the shell, stamp the clock, press `key`,
 * optionally wait `injectDelayMs`, wait until the editor reports `targetFrame`,
 * then poll until the preview matches `referencePath`. The figure is
 * `matchPixels`' `inputToPixelMatchMs` — from the key press to the verified
 * frame — and `positionReached` records whether the playhead actually moved, so
 * a same-picture press is still a measured move, not a no-op read as fast.
 */
async function probeKeyStep(page, options) {
  const {
    key, targetFrame, referencePath, wrongReferencePath, label = 'key',
    threshold = IMAGE_THRESHOLD, injectDelayMs = 0, timeoutMs = 8_000, pollMs = 100, artifactsDir,
  } = options;
  await focusShell(page);
  const inputStartedAt = await beginInput(page);
  await pressEditorKey(page, key);
  if (injectDelayMs > 0) await page.waitForTimeout(injectDelayMs);
  const position = await waitForFrame(page, inputStartedAt, targetFrame, { timeoutMs, pollMs });
  const match = await matchPixels(page, {
    inputStartedAt, referencePath, wrongReferencePath, label, threshold, pollMs, timeoutMs: 3_000, artifactsDir,
  });
  return {
    inputStartedAt,
    observedTime: await currentTime(page),
    positionReached: position.reached,
    positionMs: position.ms,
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
    artifactsDir = await mkdtemp(join(tmpdir(), 'tf21-keyboard-'));
    browser = await chromium.launch({ args: BROWSER_ARGS });
    context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    page = await context.newPage();
    await openEditor(page, env.editorUrl);
  } catch (error) {
    bootError = error;
  }
});

after(async () => {
  await browser?.close().catch(() => {});
  await env?.close().catch(() => {});
});

test('TF-2.1 keyboard seek: first and repeated key presses at five kinds of point, with the two falsifiability controls', { timeout: 3_600_000 }, async (t) => {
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

  const manifestPath = join(process.env.RUNNER_TEMP ?? tmpdir(), 'tf21-keyboard-seek.json');

  const records = [];
  const controlResults = {};
  const limitations = [
    'inputToPixelMatchMs is an upper bound: the probe polls every 100 ms (the source probe\'s cadence)',
    'the measured input is a real key press on the editor shell root; the playhead is parked first with the ruler move (unmeasured set-up), so the figure is the key press alone',
    'one arrow press seeks ±1 second (seekRelative(±1) in useKeyboardShortcuts.ts), not ±1 frame; the plan\'s intended ←/→ = ±1 frame with Shift = ±1 s and its J/K/L shuttle are not in the code at this base',
    'the unmeasured park is one second from the target, as a real ±1 s arrow press requires; where the park and the target share one picture (a still-image clip), the picture cannot change on the press, so that record\'s move is proved by the position reaching the target frame and the picture check still rejects the wrong reference',
    'the control is the seeded demo timeline; it carries no nested shot and no crossfade element, so those two kinds are exercised at the nearest representative media position (see each record\'s note)',
    'the preview is image-only here: the demo\'s V2 clip is H.264, which Playwright\'s bundled Chromium cannot decode, so no target lands on it',
    'references are decoded and compared with ffmpeg + a pure-JS RMSE; ImageMagick is not installed by focused-proof.yml',
    'the compiled editor and the heavy project are not exercised by this venue (TF-0/TF-3); this is the development server on the control',
  ];

  try {
    await t.test('five kinds of point, two arrow keys, FIRST then REPEATED', async () => {
      for (const kind of POINT_KINDS) {
        const wrong = kind.reference === 'hero' ? 'detail' : 'hero';
        for (const keyDef of KEYS) {
          const park = kind.time - keyDef.delta;
          if (park < 0) {
            // The handler clamps at 0, so this (point, key) is not reachable by a single press.
            records.push({ kind: kind.name, key: keyDef.name, phase: 'unreachable', run: null, note: `${keyDef.note}; ${kind.time}s is not reachable by this key (park would be ${park}s)` });
            continue;
          }
          for (let run = 0; run < RUNS; run += 1) {
            await seekByRuler(page, await rulerMap(page), park);
            const first = await probeKeyStep(page, {
              key: keyDef.key, targetFrame: Math.round(kind.time * FPS), referencePath: referencePaths[kind.reference], wrongReferencePath: referencePaths[wrong],
              label: `${kind.name}-${keyDef.name}-first-${run}`, artifactsDir,
            });
            records.push({ kind: kind.name, key: keyDef.name, phase: 'first', run, note: kind.note, targetTime: kind.time, parkTime: park, ...first });

            await seekByRuler(page, await rulerMap(page), park);
            const repeated = await probeKeyStep(page, {
              key: keyDef.key, targetFrame: Math.round(kind.time * FPS), referencePath: referencePaths[kind.reference], wrongReferencePath: referencePaths[wrong],
              label: `${kind.name}-${keyDef.name}-repeated-${run}`, artifactsDir,
            });
            records.push({ kind: kind.name, key: keyDef.name, phase: 'repeated', run, note: kind.note, targetTime: kind.time, parkTime: park, ...repeated });
          }
        }
      }
    });

    await t.test('control: a key press delayed on purpose reads slower', async () => {
      await seekByRuler(page, await rulerMap(page), 1.0);
      const base = await probeKeyStep(page, {
        key: ARROW_RIGHT, targetFrame: Math.round(2 * FPS), referencePath: referencePaths.hero, wrongReferencePath: referencePaths.detail,
        label: 'control-plain', artifactsDir,
      });
      await seekByRuler(page, await rulerMap(page), 1.0);
      const delayed = await probeKeyStep(page, {
        key: ARROW_RIGHT, targetFrame: Math.round(2 * FPS), referencePath: referencePaths.hero, wrongReferencePath: referencePaths.detail,
        label: `control-delayed-${INJECT_DELAY_MS}`, injectDelayMs: INJECT_DELAY_MS, artifactsDir,
      });
      controlResults.injectedDelay = { injectDelayMs: INJECT_DELAY_MS, plainMs: base.inputToPixelMatchMs, delayedMs: delayed.inputToPixelMatchMs, plain: base, delayed };
      assert.equal(base.matched, true, `plain control key press did not show the right frame: ${JSON.stringify(base)}`);
      assert.equal(delayed.matched, true, `delayed control key press did not show the right frame: ${JSON.stringify(delayed)}`);
      assert.ok(
        delayed.inputToPixelMatchMs > base.inputToPixelMatchMs + INJECT_DELAY_MS * 0.5,
        `a key press delayed by ${INJECT_DELAY_MS} ms must read slower: plain=${base.inputToPixelMatchMs} ms, delayed=${delayed.inputToPixelMatchMs} ms`,
      );
      // The key really moved the playhead (park 1.0 s → ArrowRight → 2.0 s), so the figure is a movement, not a no-op.
      assert.equal(base.positionReached, true, `ArrowRight must move the playhead to the target frame: ${JSON.stringify(base)}`);
      assert.ok(
        Math.abs(base.observedTime - 2.0) <= 3 / FPS,
        `ArrowRight from a 1.0 s park must land on 2.0 s: observed=${base.observedTime} s`,
      );
    });

    await t.test('control: a key the editor does not bind reads as UNCHANGED, not fast', async () => {
      // Park on the hero clip (an image is on screen), then press a key the editor
      // binds to nothing. Require the probe to read the OTHER image as never shown
      // and the playhead as unmoved — a build that ignored the key cannot report a
      // fast seek.
      await seekByRuler(page, await rulerMap(page), 1.0);
      const parkedAt = await currentTime(page);
      const ignored = await probeKeyStep(page, {
        key: UNBOUND_KEY, targetFrame: Math.round(2 * FPS), referencePath: referencePaths.detail, wrongReferencePath: referencePaths.hero,
        label: 'control-ignored-key', timeoutMs: 2_500, artifactsDir,
      });
      controlResults.ignoredKey = { key: UNBOUND_KEY, parkTime: 1.0, parkedAt, ...ignored };
      assert.equal(ignored.matched, false, `a key the editor ignores must not read as a fast match: ${JSON.stringify(ignored)}`);
      assert.equal(ignored.inputToPixelMatchMs, null, 'no arrival time is recorded for a key the editor ignored');
      assert.ok(ignored.rmse >= IMAGE_THRESHOLD, `the target picture must never be shown for an ignored key: rmse=${ignored.rmse}`);
      assert.equal(ignored.positionReached, false, 'an ignored key must not move the playhead to the target frame');
      assert.equal(
        Math.round(ignored.observedTime * FPS), Math.round(parkedAt * FPS),
        `an ignored key must leave the playhead unchanged: before=${parkedAt} s, after=${ignored.observedTime} s`,
      );
    });
  } finally {
    // Always leave the raw evidence behind, whatever the assertions decided.
    const measured = records.filter((record) => record.phase === 'first' || record.phase === 'repeated');
    const groups = {};
    for (const kind of POINT_KINDS) {
      for (const keyDef of KEYS) {
        const rows = measured.filter((record) => record.kind === kind.name && record.key === keyDef.name);
        groups[`${kind.name}/${keyDef.name}`] = {
          note: kind.note,
          keyNote: keyDef.note,
          targetTime: kind.time,
          firstMs: rows.filter((row) => row.phase === 'first').map((row) => row.inputToPixelMatchMs),
          repeatedMs: rows.filter((row) => row.phase === 'repeated').map((row) => row.inputToPixelMatchMs),
          medianFirstMs: median(rows.filter((row) => row.phase === 'first').map((row) => row.inputToPixelMatchMs)),
          medianRepeatedMs: median(rows.filter((row) => row.phase === 'repeated').map((row) => row.inputToPixelMatchMs)),
        };
      }
    }
    const manifest = {
      card: 'TF-2.1 keyboard seek',
      venue: 'GitHub-hosted ubuntu-24.04 (focused-proof.yml)',
      project: { id: PROJECT_ID, timeline: TIMELINE_SLUG, note: 'the small several-clip control' },
      keys: KEYS.map(({ name, key, delta, note }) => ({ name, key, deltaSeconds: delta, note })),
      unboundKey: UNBOUND_KEY,
      handler: 'src/tools/video-editor/hooks/useKeyboardShortcuts.ts arrow branch (seekRelative ±1 s), wired at TimelineEditorShellCore.tsx:488',
      fps: FPS,
      runs: RUNS,
      imageThreshold: IMAGE_THRESHOLD,
      records,
      summaryByKindAndKey: groups,
      controls: controlResults,
      limitations,
    };
    await mkdir(dirname(manifestPath), { recursive: true });
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    t.diagnostic(`manifest written to ${manifestPath}`);
    // The manifest stays on the runner; the JUnit report is what the workflow
    // uploads, so the figures travel in it too (node's junit reporter writes a
    // diagnostic as a comment into the report it leaves behind).
    t.diagnostic(`TF-2.1 by kind/key: ${JSON.stringify(groups)}`);
    t.diagnostic(`TF-2.1 controls: ${JSON.stringify(controlResults)}`);

    // Every recorded keyboard seek must have shown the right frame (the pixel
    // proof), landed on the target frame, and had its wrong reference rejected.
    const unmatched = measured.filter((record) => record.matched !== true);
    assert.equal(unmatched.length, 0, `${unmatched.length} keyboard seek(s) never matched their reference frame: ${JSON.stringify(unmatched.slice(0, 4))}`);
    const notMoved = measured.filter((record) => record.positionReached !== true);
    assert.equal(notMoved.length, 0, `${notMoved.length} keyboard press(es) never reached the target frame (the playhead did not move): ${JSON.stringify(notMoved.slice(0, 4))}`);
    const noFigure = measured.filter((record) => typeof record.inputToPixelMatchMs !== 'number');
    assert.equal(noFigure.length, 0, `${noFigure.length} keyboard seek(s) recorded no arrival figure: ${JSON.stringify(noFigure.slice(0, 4))}`);
    const offTarget = measured.filter((record) => Math.abs(record.observedTime - record.targetTime) > 3 / FPS);
    assert.equal(offTarget.length, 0, `${offTarget.length} keyboard press(es) did not land on the target frame: ${JSON.stringify(offTarget.slice(0, 4))}`);
    const notRejected = measured.filter((record) => record.wrongRmse !== null && !(record.wrongRmse > record.rmse));
    assert.equal(notRejected.length, 0, `a wrong timestamp was not rejected at: ${JSON.stringify(notRejected.slice(0, 4))}`);
  }
});
