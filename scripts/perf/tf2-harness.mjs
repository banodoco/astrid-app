/*
 * Plan 86 / TF-2 — the shared harness the "other scenarios" proof files boot on.
 *
 * TF-2.1 and TF-2.2 each carried their own copy of the boot/wait/terminate
 * boilerplate; the remaining scenarios share this one so every file measures on
 * the same venue (the App's own dev server plus the fake Runtime, launched the
 * way `tests/e2e/fake-runtime/launch.mjs` builds them) and the same control
 * (the seeded demo timeline).
 *
 * Nothing here touches the product. It is a measuring tool: boot the editor,
 * open it, and read the App's own DOM/clock/attributes. The redraw counter
 * lives in `redraw-counter.mjs` and the seek probe in `playhead-seek-probe.mjs`.
 *
 * Measuring half: this file changes measuring tools only, never the product,
 * and never an existing test's assertions.
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:net';
import { hostname, platform, release, tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createTokenFile, buildFakeRuntimeEnv } from '../../tests/e2e/fake-runtime/launch.mjs';
import { FPS, PREVIEW, RULER, currentTime } from './playhead-seek-probe.mjs';

export { FPS, PREVIEW, RULER, currentTime };

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const PROJECT_ID = 'demo-project-id';
export const TIMELINE_SLUG = 'demo-timeline';
export const EDITOR_PATH = `/tools/video-editor?${new URLSearchParams({
  runtime: '1',
  runtimeProject: PROJECT_ID,
  runtimeTimeline: TIMELINE_SLUG,
  localTest: '1',
}).toString()}`;

/** The editor shell root; keyboard/pointer handlers gate on events inside it (`runtime.shellRootRef`). */
export const SHELL_ROOT = '[data-video-editor-instance]';
/** The timeline's scroll container (its own overflow), keyed by the app's row-layout attribute. */
export const TIMELINE_SCROLL = '[data-timeline-row-layout="managed"]';
/** The toolbar control that adds a visual row. */
export const ADD_VIDEO_ROW = 'button:text-is("+ Video")';

/** How long the editor needs to boot, resolve assets and lay the timeline out (the shared harness's value). */
export const EDITOR_SETTLE_MS = 9_000;

/** Chromium resolves every provider/foreign host to a closed loopback port, so a stray fetch fails fast. */
export const BROWSER_ARGS = [
  '--no-sandbox',
  '--autoplay-policy=no-user-gesture-required',
  '--enable-precise-memory-info',
  '--host-resolver-rules=MAP supabase.co 127.0.0.1:1, MAP *.supabase.co 127.0.0.1:1, '
    + 'MAP *.supabase.in 127.0.0.1:1, MAP openrouter.ai 127.0.0.1:1, MAP *.openrouter.ai 127.0.0.1:1, '
    + 'MAP api.openai.com 127.0.0.1:1, MAP api.anthropic.com 127.0.0.1:1, '
    + 'MAP huggingface.co 127.0.0.1:1, MAP *.huggingface.co 127.0.0.1:1',
];

/** The seeded control's timeline geometry, in seconds (track V1 paints above V2, so the picture is V1). */
export const CONTROL = {
  project: PROJECT_ID,
  timeline: TIMELINE_SLUG,
  note: 'the small several-clip control (seeded demo timeline)',
  clips: [
    { id: 'clip-hero', track: 'V1', start: 0, end: 4, kind: 'image' },
    { id: 'clip-title', track: 'V1', start: 4, end: 6.5, kind: 'text' },
    { id: 'clip-detail', track: 'V1', start: 6.5, end: 10.5, kind: 'image' },
    { id: 'clip-video', track: 'V2', start: 1.5, end: 6.5, kind: 'video' },
  ],
};

export function median(values) {
  const nums = values.filter((value) => typeof value === 'number' && Number.isFinite(value)).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = Math.floor(nums.length / 2);
  return Number((nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2).toFixed(1));
}

export function mean(values) {
  const nums = values.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (nums.length === 0) return null;
  return Number((nums.reduce((sum, value) => sum + value, 0) / nums.length).toFixed(1));
}

/** `max - min` across the finite values, i.e. how far the five runs spread. */
export function spread(values) {
  const nums = values.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (nums.length === 0) return null;
  return Number((Math.max(...nums) - Math.min(...nums)).toFixed(1));
}

export function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolvePort(address.port));
    });
  });
}

export async function waitForHttp(url, timeoutMs) {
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

export function terminate(child) {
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
 * live handles plus `reset()` (a hard reset of the fake Runtime's world), the
 * bearer token the fake requires, and a `close()` that stops both.
 */
export async function boot() {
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
  const fakeOrigin = `http://127.0.0.1:${fakePort}`;
  try {
    await waitForHttp(`${fakeOrigin}/runtime-config/v1/workspace.json`, 60_000);
    await waitForHttp(`http://127.0.0.1:${editorPort}/`, 180_000);
  } catch (error) {
    await terminate(editor);
    await terminate(fake);
    token.dispose();
    const tail = (rows) => rows.join('').split('\n').slice(-20).join('\n');
    throw new Error(`editor/runtime did not boot: ${error.message}\n--- editor ---\n${tail(log.editor)}\n--- fake runtime ---\n${tail(log.fake)}`);
  }
  const bearer = readFileSync(token.tokenFile, 'utf8').trim();
  return {
    editorUrl: `http://127.0.0.1:${editorPort}${EDITOR_PATH}`,
    fakeOrigin,
    token: bearer,
    log,
    /** Hard-reset the fake Runtime's world to the pristine seed (POST /__test/reset). */
    async reset(seed = 'demo') {
      const response = await fetch(`${fakeOrigin}/__test/reset`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ seed }),
      });
      if (!response.ok) throw new Error(`fake Runtime reset returned HTTP ${response.status}`);
      return response.json();
    },
    async close() {
      await terminate(editor);
      await terminate(fake);
      token.dispose();
    },
  };
}

/**
 * Install the profile marks every scenario wants before the App loads: a fresh
 * profile must not open onboarding or the first-run tour over the editor (both
 * own the keyboard/pointer), and the stale project id must not win.
 */
export async function installEditorProfile(page) {
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem('astrid-setup-complete', 'true');
      window.localStorage.setItem('astrid.lastSelectedProjectId', 'stale-project-from-earlier-session');
      window.localStorage.setItem('astrid-editor-tour-v1', '1');
    } catch {
      /* storage unavailable — the waits below still gate on the editor itself */
    }
  });
}

/**
 * Open the editor over the fake Runtime and wait until its preview, ruler and
 * shell root are usable. Returns the wall-clock milliseconds from the start of
 * the navigation to the moment the Render control was usable.
 */
export async function openEditor(page, editorUrl) {
  await installEditorProfile(page);
  const navStartedAt = Date.now();
  await page.goto(editorUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForFunction(() => {
    const runtime = window.__ASTRID_APP_LOCAL_TEST__;
    return runtime?.enabled
      && Array.isArray(runtime.diagnostics?.loader)
      && Array.isArray(runtime.diagnostics?.runtime);
  }, undefined, { timeout: 90_000 });
  await page.getByRole('button', { name: 'Render', exact: true }).waitFor({ state: 'visible', timeout: 60_000 });
  const timeToUsableMs = Date.now() - navStartedAt;
  await page.waitForTimeout(EDITOR_SETTLE_MS);
  await page.locator(PREVIEW).first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.locator(RULER).first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.locator(SHELL_ROOT).first().waitFor({ state: 'attached', timeout: 30_000 });
  return { timeToUsableMs };
}

/** Poll `read` until `done`, returning the last value read (never throws). */
export async function pollUntil(read, done, { timeoutMs = 10_000, pollMs = 50 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let value = await read();
  while (!done(value) && Date.now() < deadline) {
    await new Promise((resolveWait) => setTimeout(resolveWait, pollMs));
    value = await read();
  }
  return value;
}

/**
 * The `data-clip-id` body of a rendered clip, as the timeline's own DOM
 * contract names it (`src/tools/video-editor/lib/timeline-dom.ts`:
 * `.clip-action[data-clip-id]`). The node is scrolled into view first.
 */
export function clipBodySelector(clipId) {
  const value = String(clipId).replaceAll('\\', '\\\\').replaceAll('"', '\\"');
  return `.clip-action[data-clip-id="${value}"]`;
}

/** The box of a rendered clip body, scrolled into view, or null when it is not on the timeline. */
export function clipRect(page, clipId) {
  return page.evaluate((id) => {
    const element = document.querySelector(`.clip-action[data-clip-id="${id}"]:not([data-resize-edge])`);
    if (!element) return null;
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return { x: rect.x, y: rect.y, w: rect.width, h: rect.height, cx: rect.x + rect.width / 2, cy: rect.y + rect.height / 2 };
  }, clipId);
}

/** The centre of a timeline row (its `data-row-id` container), scrolled into view, or null. */
export function rowPoint(page, rowId) {
  return page.evaluate((id) => {
    const row = document.querySelector(`[data-row-id="${id}"]`);
    if (!row) return null;
    row.scrollIntoView({ block: 'center', inline: 'nearest' });
    const rect = row.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return { x: rect.left + rect.width * 0.5, y: rect.top + rect.height / 2, width: rect.width, height: rect.height };
  }, rowId);
}

/** A clip box's identity, rounded so sub-pixel jitter does not read as movement. */
function boxKey(rect) {
  return rect ? `${Math.round(rect.x * 10) / 10},${Math.round(rect.y * 10) / 10}` : 'none';
}

/** Let one animation frame run, so the App's own rAF work happens between two pointer moves. */
async function nextFrame(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(null))));
}

/** How long a clip's own box must hold still, and for how long to keep looking. */
const SETTLE = { quietMs: 150, timeoutMs: 2_000, pollMs: 50 };

/**
 * Wait until the clip's own box stops changing, then return that box (or null
 * when the clip is not on the timeline). The App animates a clip toward its
 * slot, re-lays the row out when the save banner appears, and repaints from the
 * head it believes it saved, so a press point read while any of those are in
 * flight lands off the clip and the App's own press gate refuses it.
 */
export async function clipAtRest(page, clipId, { quietMs, timeoutMs, pollMs } = {}) {
  const quietFor = quietMs ?? SETTLE.quietMs;
  const deadline = Date.now() + (timeoutMs ?? SETTLE.timeoutMs);
  let last = await clipRect(page, clipId);
  if (!last) return null;
  let key = boxKey(last);
  let stableSince = Date.now();
  while (Date.now() < deadline) {
    await page.waitForTimeout(pollMs ?? SETTLE.pollMs);
    const current = await clipRect(page, clipId);
    if (!current) return null;
    const next = boxKey(current);
    if (next !== key) {
      last = current;
      key = next;
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= quietFor) {
      break;
    }
  }
  return last;
}

/** Whether a point is over this clip's own action element right now (the App's press gate). */
export async function clipUnderPoint(page, clipId, point) {
  return page.evaluate(({ id, x, y }) => {
    const node = document.elementFromPoint(x, y);
    const clip = node && node.closest ? node.closest('.clip-action[data-clip-id]') : null;
    return Boolean(clip) && clip.getAttribute('data-clip-id') === id;
  }, { id: clipId, x: point.x, y: point.y });
}

/**
 * A press point the App's own gate accepts: the clip's box read once it is at
 * rest, the pointer hovered over it for two frames, and the element under the
 * point confirmed to be this clip (`useClipDrag.ts`: `wrapper.contains(event.target)`).
 * A press that missed would move nothing and be indistinguishable from an App
 * refusal, so it is re-read and re-hovered up to `attempts` times, and every
 * attempt is returned. Returns `point: null` when the clip never held the pointer.
 */
export async function pressPointOnClip(page, clipId, { attempts = 4, settle } = {}) {
  const tries = [];
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const rect = await clipAtRest(page, clipId, settle);
    if (!rect) return { point: null, tries };
    const point = { x: rect.cx, y: rect.cy };
    await page.mouse.move(point.x, point.y);
    await nextFrame(page);
    await nextFrame(page);
    const onClip = await clipUnderPoint(page, clipId, point);
    tries.push({ x: point.x, y: point.y, onClip });
    if (onClip) return { point, tries };
    await page.waitForTimeout(100);
  }
  return { point: null, tries };
}

/**
 * A real pointer drag from `from` by (`dx`, `dy`) CSS px: press, `steps`
 * interpolated moves with one animation frame between each, release. The frame
 * between moves is what lets the App's own drag coordinator see every position
 * on a loaded machine, where a burst of moves arrives as one.
 */
export async function dragFrom(page, from, { dx, dy = 0, steps = 12, settleMs = 0 } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let step = 1; step <= steps; step += 1) {
    await page.mouse.move(from.x + (dx * step) / steps, from.y + (dy * step) / steps);
    await nextFrame(page);
  }
  await page.mouse.up();
  if (settleMs) await page.waitForTimeout(settleMs);
  return { x: from.x + dx, y: from.y + dy };
}

/**
 * Drag the clip `dx`/`dy` CSS px with a real pointer, from its own verified
 * centre, waiting for its box to settle again before returning. `movedBy` is the
 * movement the App's own DOM shows, so a clamped or refused gesture reads as the
 * shortfall it is rather than as a passed run.
 */
export async function dragClipBy(page, clipId, { dx, dy = 0, steps = 12, settleMs = 0, settle } = {}) {
  const { point, tries } = await pressPointOnClip(page, clipId, { settle });
  if (!point) throw new Error(`clip ${clipId} never held the pointer at its own centre: ${JSON.stringify(tries)}`);
  const to = await dragFrom(page, point, { dx, dy, steps, settleMs });
  const after = await clipAtRest(page, clipId, settle);
  return {
    from: point,
    to,
    pressTries: tries,
    movedBy: after ? Number((after.cx - point.x).toFixed(1)) : null,
    after,
  };
}

/**
 * Put the clip's own centre back on `targetCx`, by measuring the gap the App's
 * own DOM shows and closing it with a real drag.
 *
 * A reset must not depend on the App's undo. This venue's Runtime refuses every
 * `POST .../commit` (the fake Runtime's fixture has no commit route), so the
 * App's durable history never settles, `remoteHistoryAvailable()` is false
 * (`timelineLocalSaveHandoff.ts`) and Ctrl+Z is a no-op: a reset that trusted it
 * would leave the clip drifting along its row until the App clamps the next
 * gesture and the measured run moves nothing. Up to `attempts` measured closes,
 * and every attempt is reported.
 */
export async function resetClip(page, clipId, targetCx, { epsilon = 2, attempts = 4, steps = 12 } = {}) {
  const closes = [];
  let rect = await clipAtRest(page, clipId);
  if (!rect) return { restored: false, closes, residualPx: null };
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const dx = Number((targetCx - rect.cx).toFixed(1));
    if (Math.abs(dx) <= epsilon) return { restored: true, closes, residualPx: dx };
    const gesture = await dragClipBy(page, clipId, { dx, steps, settleMs: 0 });
    closes.push({ dx, movedBy: gesture.movedBy });
    if (!gesture.after) return { restored: false, closes, residualPx: null };
    rect = gesture.after;
  }
  return { restored: false, closes, residualPx: Number((rect.cx - targetCx).toFixed(1)) };
}

const MIME_BY_EXTENSION = {
  '.aac': 'audio/aac', '.flac': 'audio/flac', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg',
  '.m4a': 'audio/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4', '.ogg': 'audio/ogg', '.png': 'image/png', '.wav': 'audio/wav',
  '.webm': 'video/webm', '.webp': 'image/webp',
};

/** The browser MIME type for a path, the way `scripts/save-loop/drops.mjs` maps extensions. */
export function mimeForPath(path) {
  const dot = path.lastIndexOf('.');
  const ext = dot >= 0 ? path.slice(dot).toLowerCase() : '';
  const mime = MIME_BY_EXTENSION[ext];
  if (!mime) throw new Error(`unsupported drop media extension: ${path}`);
  return mime;
}

/**
 * Dispatch a real file drop at (x, y), mirroring
 * `scripts/save-loop/drops.mjs`'s `dispatchFileDrop`: one DataTransfer carrying
 * the file(s), delivered as dragenter → dragover → drop on whatever is under the
 * point. `files` are `{ name, type, bytes }` where `bytes` is a Node Buffer.
 */
export async function fileDrop(page, point, files) {
  const payloads = files.map((file) => ({ name: file.name, type: file.type, base64: file.bytes.toString('base64') }));
  await page.evaluate(({ x, y, files: items }) => {
    const transfer = new DataTransfer();
    for (const payload of items) {
      const binary = atob(payload.base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      transfer.items.add(new File([bytes], payload.name, { type: payload.type }));
    }
    const target = document.elementFromPoint(x, y);
    if (!target) throw new Error(`no drop target at ${x},${y}`);
    for (const type of ['dragenter', 'dragover', 'drop']) {
      target.dispatchEvent(new DragEvent(type, {
        bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: transfer,
      }));
    }
  }, { x: point.x, y: point.y, files: payloads });
}

/** Count the clips currently on the timeline, by id (the timeline's own readout). */
export function clipIds(page) {
  return page.evaluate(() => [...new Set([...document.querySelectorAll('.clip-action[data-clip-id]')]
    .map((element) => element.getAttribute('data-clip-id')).filter(Boolean))]);
}

/* ---------------------------------------------------------------------------
 * Venue capability probes and control states.
 *
 * A scenario that measures a *write* (a drop, an undo, a render) must state
 * what this venue can actually do. The fake Runtime serves no timeline document
 * (`src/test/fakeRuntimeRouter.ts`: "It serves no timeline document") and no
 * media route, and its fallback answers an unknown route with
 * `404 {error:'not_found', detail:'No fake route for <path>'}`. These helpers
 * ask the venue itself — same origin, same bearer token, same path the App uses
 * (`src/integrations/runtime/generated.ts`) — and read the App's own controls,
 * so a stand-in record quotes an observation rather than inferring one.
 * ------------------------------------------------------------------------- */

/** The Runtime route the App writes one timeline edit to (`generated.ts`: `commitTimeline`). */
export function commitRoutePath(timelineId = TIMELINE_SLUG) {
  return `/v1/projects/${PROJECT_ID}/timelines/${timelineId}/commit`;
}

/** The Runtime route the App reads the timeline's own committed history through (`generated.ts`: `listTimelineCommits`). */
export function commitHistoryPath(timelineId = TIMELINE_SLUG) {
  return `${commitRoutePath(timelineId)}s`;
}

/** The Runtime route the App reads a dropped file's own bytes through (`generated.ts`: `getProjectMediaSelection`). */
export function mediaSelectionRoutePath() {
  return `/v1/projects/${PROJECT_ID}/media-selection?asset=tf2-probe&generation_id=tf2-probe&variant_id=tf2-probe`;
}

/**
 * Ask the venue's own Runtime for a route, exactly as the App asks for it, and
 * return its answer: `{ method, path, status, detail }`, `detail` being the
 * Runtime's own message. A status ≥ 400 is the venue refusing the route.
 */
export async function probeRuntimeRoute(env, { method = 'GET', path, body = null, idempotencyKey = 'tf2-probe' }) {
  const headers = { Authorization: `Bearer ${env.token}` };
  if (body) {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = idempotencyKey;
  }
  const response = await fetch(`${env.fakeOrigin}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await response.text();
  let detail = null;
  try {
    const parsed = JSON.parse(text);
    detail = parsed.detail ?? parsed.message ?? null;
  } catch {
    detail = text.slice(0, 200) || null;
  }
  return { method, path, status: response.status, detail };
}

/**
 * The venue's answer on the App's timeline-write route (`generated.ts`: `commitTimeline`).
 *
 * The probe asks with the venue's own current head pair and `dry_run`, so the answer is the
 * Runtime's own verdict on the route and on the base it was given — 2xx when it would accept, the
 * Runtime's own 409 when the base is stale, a refusal when it serves no such route. A probe that
 * actually committed would advance the very history the measurement is read back from, and would
 * leave its own publication in the App's undo targets. A venue that serves no history is asked with
 * a base it cannot have accepted, so its answer is still its own.
 */
export async function probeCommitRoute(env) {
  const response = await fetch(`${env.fakeOrigin}${commitHistoryPath()}?limit=1`, {
    headers: { Authorization: `Bearer ${env.token}` },
  }).catch(() => null);
  const history = response?.ok ? await response.json().catch(() => null) : null;
  const head = history?.head?.revision_id && history?.head?.publication_id
    ? history.head : { revision_id: 'tf2-probe', publication_id: 'tf2-probe' };
  return probeRuntimeRoute(env, {
    method: 'POST',
    path: commitRoutePath(),
    body: {
      api_version: 1, project_id: PROJECT_ID, timeline_id: TIMELINE_SLUG,
      base_revision_id: head.revision_id, base_publication_id: head.publication_id, commands: [], dry_run: true,
    },
  });
}

/** The venue's answer on the App's media-selection route (a dropped file's own bytes). */
export function probeMediaSelectionRoute(env) {
  return probeRuntimeRoute(env, { method: 'GET', path: mediaSelectionRoutePath() });
}

/** Whether the venue refused a probe (status ≥ 400). */
export function isRefused(probe) {
  return Number(probe?.status) >= 400;
}

/**
 * Every Runtime response this page has seen (through the dev server's
 * `/api/runtime/v1` proxy), in order, as `{ method, path, status }`. Installed
 * before the editor navigates, so the App's own first request is on the record.
 *
 * `bodies: true` also records `bodyBytes`, the size of the request the App sent,
 * which is what an edit's own cost is on the wire. The default records no body,
 * so every existing caller reads exactly what it read before.
 */
export function watchRuntimeResponses(page, { bodies = false } = {}) {
  const entries = [];
  page.on('response', (response) => {
    let url;
    try {
      url = new URL(response.url());
    } catch {
      return;
    }
    if (!url.pathname.startsWith('/api/runtime/v1/')) return;
    const entry = { method: response.request().method(), path: `${url.pathname}${url.search}`, status: response.status() };
    if (bodies) {
      let bytes = null;
      try {
        bytes = response.request().postDataBuffer()?.length ?? 0;
      } catch {
        bytes = null;
      }
      entry.bodyBytes = bytes;
    }
    entries.push(entry);
  });
  /** The refusals (status ≥ 400) seen so far, optionally restricted to a route pattern. */
  const refusals = (pattern = null) => entries.filter((entry) => entry.status >= 400 && (!pattern || pattern.test(entry.path)));
  return { entries, refusals };
}

/** The Undo/Redo controls' own state, as the DOM shows it (`TimelineEditorShellToolbar.tsx`). */
export function undoRedoState(page) {
  return page.evaluate(() => {
    const read = (prefix) => {
      const element = [...document.querySelectorAll('button')]
        .find((node) => (node.getAttribute('aria-label') || '').startsWith(prefix));
      if (!element) return null;
      return { label: element.getAttribute('aria-label'), title: element.getAttribute('title'), disabled: element.disabled === true };
    };
    return { undo: read('Undo'), redo: read('Redo') };
  });
}

/** The Render control's own state, as the DOM shows it (`TimelineRenderControls.tsx`). */
export function renderControlState(page) {
  return page.evaluate(() => {
    const button = [...document.querySelectorAll('button')]
      .find((node) => /^Render(\s+\d+%)?$/.test((node.textContent || '').trim()) || node.getAttribute('aria-label') === 'Render');
    const blocker = document.querySelector('[data-video-editor-render-blocker="true"]');
    return {
      found: button !== null,
      label: button ? ((button.textContent || '').trim() || button.getAttribute('aria-label')) : null,
      disabled: button ? button.disabled === true : null,
      attributes: button ? [...button.attributes].map((attribute) => attribute.name).filter((name) => name === 'disabled' || name.startsWith('aria-disabled')) : [],
      blocker: blocker ? ((blocker.innerText || blocker.textContent || '').trim() || null) : null,
    };
  });
}

/** Write a run manifest under the runner's temp dir (or the OS temp dir). */
export async function writeManifest(name, manifest) {
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const dir = process.env.RUNNER_TEMP ?? tmpdir();
  const path = join(dir, name);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
  return path;
}

/**
 * Where this run actually happened, for the manifest: the CI runner's own label when
 * the file runs under GitHub Actions (`RUNNER_OS`/`RUNNER_ARCH`), else the machine and
 * Node that ran it. A manifest that named a CI runner it did not run on would be a
 * false record of the venue.
 */
export function venueLabel() {
  if (process.env.RUNNER_OS) return `GitHub-hosted ${process.env.RUNNER_OS} ${process.env.RUNNER_ARCH ?? ''} (focused-proof.yml)`.trim();
  return `${hostname()} ${platform()} ${release()} (node ${process.version})`;
}

/** A fresh artifacts directory for screenshots/captures on this run. */
export function makeArtifactsDir(prefix) {
  return mkdtemp(`${tmpdir()}/${prefix}`);
}

/**
 * Serve the one Runtime read the fake Runtime's fixture omits but the App's local
 * save session asks for. Without it `withTimelineSaveReadiness`
 * (`src/tools/video-editor/lib/timeline-editability.ts`) keeps every edit surface
 * read-only, so a drag is refused (`timeline_read_only`) and measures nothing.
 *
 * The response is the Runtime's own contract, not product behaviour — the shape the
 * App's own save-session environment serves in
 * `src/tools/video-editor/commands/__tests__/commitSessionEnvironment.ts`:
 *   - `GET .../composition-revisions/:rev` → the fixture revision plus the empty
 *                                            dependency manifest a verified head carries.
 *
 * The App's history read (`GET .../timelines/:t/commits`) is deliberately NOT
 * shimmed: the venue answers it itself, from its own writer's record
 * (`src/test/fakeWorkspaceRuntime.ts`), so a scenario that measures an undo reads
 * the history its own commits produced rather than a fabricated page. Every
 * gesture, plan, commit and DOM read below is the App's own.
 */
export async function installRuntimeReadShims(page) {
  await page.route('**/api/runtime/v1/projects/*/timelines/*/composition-revisions/*', async (route) => {
    const response = await route.fetch();
    let body;
    try {
      body = await response.json();
    } catch {
      await route.fulfill({ response });
      return;
    }
    body.dependency_manifest = { shots: [], internal_timelines: [], media: [], documents: [] };
    await route.fulfill({ response, json: body });
  });
}

/**
 * A ready-to-drive browser + page + editor, plus the boot handle, for a test's
 * `before`. `init(page)` runs once before the editor navigates, which is where a
 * scenario installs a page script that must exist before React mounts (the
 * redraw counter, say) — Playwright's `addInitScript` applies on the next
 * navigation.
 *
 * `editorPath` overrides the editor URL's path/query, so a scenario can select a
 * route the App itself exposes (e.g. its DEV `localBrowserRender=1` WebCodecs
 * proof flag) without changing the default venue for every other scenario.
 *
 * `PW_CHANNEL` selects an installed browser distribution by channel (e.g.
 * `chrome` for Chrome-for-Testing, which carries proprietary codecs). Unset, the
 * launch is exactly Playwright's bundled Chromium — the default is unchanged.
 */
export async function openVenue({
  viewport = { width: 1600, height: 1000 },
  init,
  editorPath = EDITOR_PATH,
} = {}) {
  const env = await boot();
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: BROWSER_ARGS });
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await installRuntimeReadShims(page);
  // On the record before the App's first request: the venue's own refusals.
  const runtime = watchRuntimeResponses(page);
  if (init) await init(page);
  const editorUrl = `${new URL(env.editorUrl).origin}${editorPath}`;
  const opened = await openEditor(page, editorUrl);
  return {
    env, browser, context, page, runtime, ...opened,
    async close() {
      await browser.close().catch(() => {});
      await env.close().catch(() => {});
    },
  };
}

/* ---------------------------------------------------------------------------
 * Driving primitives, shared by the scenarios.
 *
 * The seek probe and the redraw counter already own their mechanisms; the
 * harness re-exports them so a scenario imports one module, and adds the small
 * gestures the remaining scenarios share (play, keys, zoom/scroll, render). The
 * product is never touched: every primitive reads or drives the App's own DOM.
 * ------------------------------------------------------------------------- */

export {
  beginInput, hideTransport, makeReference, matchPixels,
  MEDIA_SELECTOR, rmse, rulerMap, seekByRuler,
} from './playhead-seek-probe.mjs';
export { installRedrawCounter, startRedraws, stopRedraws } from './redraw-counter.mjs';

/** The preview surface's own transport (`PreviewTransport.tsx`, `data-preview-transport`). */
export const PREVIEW_TRANSPORT = '[data-preview-transport]';
/** The transport's Play/Pause control is named by its `aria-label` (`Play` / `Pause`). */
const PLAY = `${PREVIEW} [data-preview-transport] [aria-label="Play"]`;
const PAUSE = `${PREVIEW} [data-preview-transport] [aria-label="Pause"]`;
/** The toolbar's Zoom controls, named by their `aria-label` (`TimelineEditorShellToolbar.tsx`). */
export const ZOOM_IN = '[aria-label="Zoom in timeline"]';
export const ZOOM_OUT = '[aria-label="Zoom out timeline"]';

/** Hover the centre of the preview so its hover-revealed transport is visible before a pointer input. */
export async function revealPreview(page) {
  const box = await page.locator(PREVIEW).first().boundingBox();
  if (!box) throw new Error('preview surface has no box to hover');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(150);
}

/** Whether the preview transport is showing its Pause control, i.e. the player is running. */
export async function isPlaying(page) {
  return page.evaluate((selector) => document.querySelector(`${selector} [aria-label="Pause"]`) !== null, PREVIEW);
}

/** Press the preview transport's own Play/Pause control (its `aria-label` names the action). */
export async function togglePlay(page) {
  await revealPreview(page);
  const selector = (await isPlaying(page)) ? PAUSE : PLAY;
  await page.locator(selector).first().click();
}

/** Put keyboard focus on the shell root so a key press lands inside the shortcut handler's gate. */
export async function focusShell(page) {
  await page.locator(SHELL_ROOT).first().focus();
}

/** A real, trusted key press on the focused shell root (no synthetic events). */
export async function pressKey(page, key) {
  await page.keyboard.press(key);
}

/** Undo / redo through the editor's own bindings (`useKeyboardShortcuts.ts`: Ctrl+Z, Ctrl+Shift+Z). */
export async function undo(page) {
  await focusShell(page);
  await pressKey(page, 'Control+z');
}
export async function redo(page) {
  await focusShell(page);
  await pressKey(page, 'Control+Shift+z');
}

/** Click the toolbar's Zoom in / Zoom out control. */
export async function zoomIn(page) {
  await page.locator(ZOOM_IN).first().click();
}
export async function zoomOut(page) {
  await page.locator(ZOOM_OUT).first().click();
}

/** The timeline's scroll container's own scrollLeft, in CSS pixels, or null when it is not mounted. */
export function timelineScrollLeft(page) {
  return page.evaluate((selector) => document.querySelector(selector)?.scrollLeft ?? null, TIMELINE_SCROLL);
}

/** Scroll the timeline's own container and fire its `scroll` handler (a real, dispatched scroll event). */
export async function scrollTimeline(page, { left, top = null }) {
  await page.evaluate(({ selector, left, top }) => {
    const node = document.querySelector(selector);
    if (!node) throw new Error('timeline scroll container not found');
    node.scrollLeft = left;
    if (top !== null) node.scrollTop = top;
    node.dispatchEvent(new Event('scroll', { bubbles: true }));
  }, { selector: TIMELINE_SCROLL, left, top });
}

/** The toolbar's Render control, by its accessible name (`Render` or `Render N%`). */
export function renderButton(page) {
  return page.getByRole('button', { name: /^Render( \d+%)?$/ }).first();
}

/** Press the Render control, starting a client render (`useClientRender.ts`). */
export async function clickRender(page) {
  await renderButton(page).click();
}

/**
 * Observe the Render control's own label from the page, so a scenario reads the
 * renderer's progress over time from the DOM the app itself draws. Each sample
 * is `{ t: performance.now(), percent, text }`; `percent` is 0 while the label
 * is the bare `Render`.
 */
export async function installRenderObserver(page) {
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')]
      .find((node) => /^Render(\s+\d+%)?$/.test((node.textContent || '').trim()));
    if (!button) { window.__renderProbe = { error: 'render button not found', samples: [] }; return; }
    const samples = [];
    const read = () => {
      const text = (button.textContent || '').trim();
      const match = text.match(/(\d+)%/);
      samples.push({ t: performance.now(), percent: match ? Number(match[1]) : 0, text });
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(button, { childList: true, subtree: true, characterData: true });
    window.__renderProbe = { samples, stop: () => observer.disconnect() };
  });
}

/** The render progress samples the installed observer has collected so far. */
export function readRenderProbe(page) {
  return page.evaluate(() => window.__renderProbe?.samples ?? []);
}

/** The render-blocker panel's text when the app refused the format, else null (`data-video-editor-render-blocker`). */
export function renderBlocker(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-video-editor-render-blocker="true"]');
    return panel ? (panel.innerText || '').trim() : null;
  });
}

/** Whether the rendered film's own player dialog is open (a completed render). */
export async function renderedFilmOpen(page) {
  return (await page.locator('[data-testid="timeline-render-player"]').count()) > 0;
}

/** The timeline's stated duration in seconds, from the duration guide's own attribute, or null. */
export function timelineDurationSeconds(page) {
  return page.evaluate(() => {
    const node = document.querySelector('[data-duration-seconds]');
    const value = node ? Number(node.getAttribute('data-duration-seconds')) : NaN;
    return Number.isFinite(value) ? value : null;
  });
}

/** Read one CDP `Performance` metric (e.g. `JSHeapUsedSize`) from a page's session. */
export async function performanceMetric(cdp, name) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const row = metrics.find((metric) => metric.name === name);
  return row ? row.value : null;
}
