/*
 * Plan 86 / TF-1 "Moving the playhead" — focused proof.
 *
 * On the small several-clip control project (the seeded demo timeline), from
 * moving the ruler to an arbitrary point until the right frame is shown, the
 * first time and again, at five kinds of point (inside a clip, on a cut, inside
 * a shot, on a transition, and somewhere not yet loaded). Five runs at each kind,
 * FIRST then REPEATED. Plus the two falsifiability controls:
 *   (a) with `TF1_INJECT_DELAY_MS` (default 400) a deliberately slowed seek reads
 *       slower than the same seek without it;
 *   (b) two unchanged runs read identical/unchanged within the poll's noise.
 *
 * Run alone on GitHub-hosted ubuntu-24.04 by `.github/workflows/focused-proof.yml`
 * as `node --test --test-reporter=junit scripts/perf/tf1-playhead-seek.test.mjs`.
 * The runner installs Node 20.19.0, `npm ci`, Playwright's bundled Chromium,
 * ffmpeg/ffprobe; it does NOT install astrid-runtime or ImageMagick.
 *
 * The preview here plays images only (`public/example-image1.jpg` /
 * `example-image2.jpg`), which the bundled Chromium decodes. The demo timeline's
 * V2 clip is H.264 (`example-video.mp4`), which the bundled Chromium cannot
 * decode, so no target lands on it; that is stated in the manifest's limits.
 *
 * Measuring half: this file and `playhead-seek-probe.mjs` change measuring tools
 * only, never the product, and never an existing test's assertions.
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
import { probeSeek, rulerMap, seekByRuler, makeReference, PREVIEW, RULER, FPS } from './playhead-seek-probe.mjs';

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

const IMAGE_THRESHOLD = Number(process.env.TF1_IMAGE_RMSE_THRESHOLD ?? 0.25);
const INJECT_DELAY_MS = Number(process.env.TF1_INJECT_DELAY_MS ?? 400);
const RUNS = Number(process.env.TF1_RUNS ?? 5);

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
    artifactsDir = await mkdtemp(join(tmpdir(), 'tf1-playhead-'));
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

test('TF-1 moving the playhead: first and repeated seeks at five kinds of point, with the two falsifiability controls', { timeout: 3_600_000 }, async (t) => {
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

  const manifestPath = join(process.env.RUNNER_TEMP ?? tmpdir(), 'tf1-playhead-seek.json');

  const records = [];
  const controlResults = {};
  const limitations = [
    'inputToPixelMatchMs is an upper bound: the probe polls every 100 ms (the source probe\'s cadence)',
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
          await seekByRuler(page, await rulerMap(page), parkTime(kind.time));
          const first = await probeSeek(page, {
            targetTime: kind.time, referencePath: referencePaths[kind.reference], wrongReferencePath: referencePaths[wrong],
            label: `${kind.name}-first-${run}`, threshold: IMAGE_THRESHOLD, artifactsDir,
          });
          records.push({ kind: kind.name, phase: 'first', run, note: kind.note, targetTime: kind.time, ...first });

          const repeated = await probeSeek(page, {
            targetTime: kind.time, referencePath: referencePaths[kind.reference], wrongReferencePath: referencePaths[wrong],
            label: `${kind.name}-repeated-${run}`, threshold: IMAGE_THRESHOLD, artifactsDir,
          });
          records.push({ kind: kind.name, phase: 'repeated', run, note: kind.note, targetTime: kind.time, ...repeated });
        }
      }
    });

    await t.test('control: a deliberately slowed seek reads slower', async () => {
      await seekByRuler(page, await rulerMap(page), parkTime(1.0));
      const base = await probeSeek(page, {
        targetTime: 1.0, referencePath: referencePaths.hero, wrongReferencePath: referencePaths.detail,
        label: 'control-plain', threshold: IMAGE_THRESHOLD, artifactsDir,
      });
      await seekByRuler(page, await rulerMap(page), parkTime(1.0));
      const delayed = await probeSeek(page, {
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
      await seekByRuler(page, await rulerMap(page), parkTime(1.0));
      const runA = await probeSeek(page, {
        targetTime: 1.0, referencePath: referencePaths.hero, wrongReferencePath: referencePaths.detail,
        label: 'control-unchanged-a', threshold: IMAGE_THRESHOLD, artifactsDir,
      });
      await seekByRuler(page, await rulerMap(page), parkTime(1.0));
      const runB = await probeSeek(page, {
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
      };
    }
    const manifest = {
      card: 'TF-1 moving the playhead',
      venue: 'GitHub-hosted ubuntu-24.04 (focused-proof.yml)',
      project: { id: PROJECT_ID, timeline: TIMELINE_SLUG, note: 'the small several-clip control' },
      fps: FPS,
      runs: RUNS,
      imageThreshold: IMAGE_THRESHOLD,
      records,
      summaryByKind: byKind,
      controls: controlResults,
      limitations,
    };
    await mkdir(dirname(manifestPath), { recursive: true });
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    t.diagnostic(`manifest written to ${manifestPath}`);
    // The manifest stays on the runner; the JUnit report is what the workflow
    // uploads, so the figures travel in it too (node's junit reporter writes a
    // diagnostic as a comment into the report it leaves behind).
    t.diagnostic(`TF-1 by kind: ${JSON.stringify(byKind)}`);
    t.diagnostic(`TF-1 controls: ${JSON.stringify(controlResults)}`);

    // Every recorded seek must have shown the right frame (the pixel proof), and
    // the wrong-timestamp reference must have been rejected.
    const unmatched = records.filter((record) => record.matched !== true);
    assert.equal(unmatched.length, 0, `${unmatched.length} seek(s) never matched their reference frame: ${JSON.stringify(unmatched.slice(0, 4))}`);
    const notRejected = records.filter((record) => record.wrongRmse !== null && !(record.wrongRmse > record.rmse));
    assert.equal(notRejected.length, 0, `a wrong timestamp was not rejected at: ${JSON.stringify(notRejected.slice(0, 4))}`);
  }
});
