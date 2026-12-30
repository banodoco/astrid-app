/**
 * Plan 86 / TF-2.4 "Edit while generating (contention)", on the real Runtime.
 *
 * The claim: with a render running, the playhead is moved and one edit is saved; the preview shows the right frame while
 * the job runs, and the edit is not lost — it reads back from the Runtime after the job finishes and after a restart.
 *
 * Venue (Lead ruling R19-TI-TF23-DIRECT-JOURNEY-VENUE): `playwright.direct.config.ts`, run by
 * `.github/workflows/direct-journey.yml` on ubuntu-24.04 — the compiled App on the harness's origin, a real
 * `astrid-runtime` daemon with its browser door, and Chromium. Never the fake Runtime.
 *
 * The job is the App's own. The Render button (`TimelineRenderControls`) calls `useRenderState.startRender`, whose managed
 * route (`renderRouter.enqueueAstridRuntimeRenderTimeline`) admits one `rendering.render` task through `POST /v1/tasks`.
 * The Runtime does not render — a task waits in its ledger until a host claims it — so the venue's own pinned-Agent host
 * runs it: `AstridCli.startHost({ runOnce: true, render: true })` (`support/astrid.ts`), the same
 * `astrid.core.dev.cross_client host` the F2 render journey drives through `AstridCli.host()`, started here *before* the
 * measurement so the job is in flight while the playhead moves and the edit is saved. Its `--register` pass runs first
 * because a task can only be admitted once the capability is in the Runtime's catalog. Nothing is stood in for: the
 * timeline is the harness's real render seed (`seedRenderTimeline`), the pack is the pinned Agent's installed
 * `astrid/packs/rendering`, and the task, its claim and its output are the Runtime's own records.
 *
 * What is measured, and why it is the smallest thing that carries the claim:
 *   - the timeline is that render seed (a 6 s film: a test pattern over 0-2 s, a solid grey placeholder over 2-4 s, the
 *     pattern again over 4-6 s), opened by URL — the smallest seeded timeline the App can render whose preview draws a
 *     picture that depends on the time;
 *   - the one edit is the App's own smallest real edit, the first parent track name (`editFirstTrackName`), delivered
 *     rather than held, so the contention is real: the Runtime holds both a running task and the App's commit;
 *   - the figures are the page's own clock. `inputToPresentedFrameMs` is page-clock time from the ruler's pointer input
 *     to the first clip that reports it presented the requested frame (`data-preview-presented-frame`, ReadinessVideo),
 *     so it is an upper bound bounded by Playwright's observation; the same-build idle seek of the same frame change is
 *     measured beside it.
 *
 * Reported, never judged (R-10 — `playwright.direct.config.ts`'s `timeout` is only a hang guard): every figure, the
 * task's states at each step, the job's own exit and the Runtime's final status. "The right frame is shown" is carried by
 * the editor's own presented-frame evidence plus the shared reference-picture comparator (`support/pictures.ts`), with a
 * different frame of the same film as the negative control (the 3 s grey placeholder against the 4.5 s pattern).
 *
 * One baseline row per run is appended to `test-results/tf24-generating-baseline.json` (override with
 * ASTRID_TF24_CAPTURE_OUT) and attached to the test as a `tf24-generating-baseline` annotation.
 *
 * Run: npx playwright test -c playwright.direct.config.ts edit-while-generating-capture
 */
import { expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getTimelineLabelWidth } from '../../../src/tools/video-editor/lib/coordinate-utils.ts';
import { skipWhen } from '../support/declaredSkip.ts';
import { calibrateRuler, PREVIEW_SURFACE, seekRulerToFrame, type RulerCalibration } from '../support/previewRuler.ts';
import {
  APP_ENTRY_ROUTE, commandOutboxes, editFirstTrackName, expectConnected, firstTrackName, test, UI,
} from './support/app.ts';
import { AstridCli, type AstridHostResult } from './support/astrid.ts';
import type { DirectHarness, RenderSeed } from './support/harness.ts';
import { gridDifference, matches, MATCH, pictureGrid, type GridDifference, type PictureGrid, type Rect } from './support/pictures.ts';

/** `renderRouter.ts`'s `MANAGED_RENDER_CAPABILITY_ID` (module-private there): the capability the App's Render button admits. */
const RENDER_CAPABILITY_ID = 'rendering.render';
/** Every wait in this file is bounded; a hang fails by name rather than by the config's hang guard. */
const CEILING = { timeout: 90_000 };
/** The App's render admission is one POST; a missing response is a failure by name, not a slow render. */
const ADMISSION_CEILING = { timeout: 30_000 };
/** The capability registration is a pack import; it is not the job, so it gets its own, tighter bound. */
const REGISTER_CEILING_MS = 180_000;
/**
 * The job's own budget. The Render button's task is a real 6 s render on this machine, so the test needs room above the
 * observed cost; every wait inside is bounded by name first, so this guards against a hung render and nothing more.
 */
const JOB_CEILING_MS = 240_000;
/** The hang guard for the whole card, above a real render and its measurements. */
const CARD_HANG_GUARD_MS = 420_000;
/**
 * The frame this card measures: 4.5 s, inside the seeded test pattern (4-6 s), so the picture is the film's frame at that
 * time and not a still that looks the same at every position.
 */
const TARGET_SECONDS = 4.5;
/** The frame the contention seek starts from: 3 s, the solid grey placeholder (2-4 s), whose picture the control rejects. */
const START_SECONDS = 3;
/** The states in which the Runtime holds a task that is not settled: the job exists and is the Runtime's, whatever the worker is doing right now. */
const LIVE_TASK_STATES = ['queued', 'ready', 'running'];
/**
 * The preview's chrome — the region grips, the panel's drag handle, the overlay wrapper (the timeline picker, the
 * timecode readout, Render), the transport, the status strip and the revision labels — is laid over the picture, and none
 * of it is a child of the player: the picker's chip is a near-opaque blurred card (`picker-menu.tsx`, `CHIP`) that a
 * pending save dims (`disabled:opacity-50`), while the render's own progress lives in the same row. So everything in the
 * preview region is hidden, and only the composition's own box and its own pixels are shown again: the surface (the
 * element the picture is screenshotted from — Playwright waits for that element to be visible, and a hidden one has no
 * screenshot), the chain of boxes that carries the player, the player itself and everything the composition draws.
 * `:has()` names that chain exactly, so chrome a layout puts beside it stays hidden whatever the layout does.
 */
const PREVIEW_OVERLAY_CSS = '[data-video-editor-shell-region="preview"] * { visibility: hidden !important; } '
  + '[data-video-editor-shell-region="preview"] :has(.__remotion-player), '
  + '[data-video-editor-shell-region="preview"] .__remotion-player, '
  + '[data-video-editor-shell-region="preview"] .__remotion-player * { visibility: visible !important; }';

interface TimelineTrack { id: string; label?: string }
interface PersistedTimeline { head: string; fps: number; tracks: TimelineTrack[] }

/** The Runtime's read and mutation envelopes both nest the resource under `data` (a mutation carries `receipt` beside it). */
function unwrapResource<T>(body: T | { data: T }): T {
  const wrapped = body as { data?: T };
  return wrapped !== null && typeof wrapped === 'object' && wrapped.data !== undefined ? wrapped.data : body as T;
}

/** What the Runtime's task ledger says about the job, at the moment it was read. */
interface TaskReading {
  taskId: string;
  status: string;
  waitingReason: string | null;
  result: Record<string, unknown> | null;
  readAt: string;
}

/** One seek measurement, all of it on the page's own clock (ms). */
interface SeekFigure {
  requestedFrame: number;
  observedFrame: number;
  /** Until the preview's playhead reports the frame the click asked for. */
  inputToObservedFrameMs: number;
  /** Until a clip of the preview reports it presented that frame — the figure the card asks for. */
  inputToPresentedFrameMs: number;
  /** Correction clicks after the first (a bound: a miss fails the assertion below, it is never retried away). */
  adjustments: number;
}

/** The App's own commit, as the browser sent it (the encoding is the App's, read and never rewritten here). */
interface CommitPost { path: string; body: { base_revision_id: string; commands: Array<{ op: string; args?: { changes?: Array<{ op: string; ref: string; path: string[]; value?: unknown }> } }> } }

/** The comparator's difference, rounded for a report (the numbers are read, never judged). */
const rounded = (difference: GridDifference) => ({
  meanPerChannel: difference.meanPerChannel.map((value) => Number(value.toFixed(2))),
  worstCell: Number(difference.worstCell.toFixed(2)),
});

/**
 * The timeline's own head, its output fps and its track labels, read from the Runtime rather than from the page: the
 * edit's durability is a fact about the Runtime's store, so every readback below is the Runtime's own.
 */
async function persistedTimeline(harness: DirectHarness, timelineId: string): Promise<PersistedTimeline> {
  const root = `/v1/projects/${harness.seed.projectId}/timelines/${timelineId}`;
  const timeline = await harness.runtimeJson<{ head_revision_id?: string }>('GET', root);
  expect(timeline.status, JSON.stringify(timeline.body)).toBe(200);
  const head = String(timeline.body?.head_revision_id ?? '');
  expect(head, 'the Runtime timeline must have a canonical head').not.toBe('');
  const revision = await harness.runtimeJson<{ payload?: { config?: { output?: { fps?: number }; tracks?: TimelineTrack[] } } }>(
    'GET', `${root}/composition-revisions/${head}`,
  );
  expect(revision.status, JSON.stringify(revision.body)).toBe(200);
  const config = revision.body?.payload?.config ?? {};
  return { head, fps: Number(config.output?.fps), tracks: config.tracks ?? [] };
}

const labelOf = (tracks: TimelineTrack[], id: string) => tracks.find((track) => track.id === id)?.label;

/** The job, as the Runtime's own task ledger has it — the route the App polls (`useRenderState.readAstridRender`). */
async function renderTask(harness: DirectHarness, taskId: string): Promise<TaskReading> {
  const response = await harness.runtimeJson<unknown>('GET', `/v1/tasks/${encodeURIComponent(taskId)}`);
  expect(response.status, `the Runtime must answer for task ${taskId}: ${JSON.stringify(response.body)}`).toBe(200);
  const record = unwrapResource(response.body) as {
    task_id?: unknown; status?: unknown; state?: unknown; waiting_reason?: unknown; result?: unknown;
  };
  if (record === null || typeof record !== 'object') throw new Error(`the Runtime returned no task for ${taskId}: ${JSON.stringify(response.body)}`);
  return {
    taskId: String(record.task_id ?? taskId),
    // The task resource names its progress field `state` (the App's client projects it as `status`): read whichever is there.
    status: String(record.state ?? record.status ?? '<none>'),
    waitingReason: typeof record.waiting_reason === 'string' ? record.waiting_reason : null,
    result: record.result !== null && typeof record.result === 'object' ? record.result as Record<string, unknown> : null,
    readAt: new Date().toISOString(),
  };
}

/** The editor on the render timeline, mounted and ready to be driven (the URL names the project and the timeline). */
async function expectEditorReady(page: Page, render: RenderSeed): Promise<void> {
  const surface = page.locator(`${PREVIEW_SURFACE}:visible`).first();
  await expect(surface, 'the preview panel must be on screen').toBeVisible(CEILING);
  await expect.poll(async () => {
    const raw = await surface.getAttribute('data-current-time');
    return raw === null ? null : Number(raw);
  }, { ...CEILING, message: 'the preview must report the playhead the ruler moves' }).not.toBeNull();
  await expect(page.locator(render.occurrenceBlockSelector).first(), 'the timeline must draw the shot the film is').toBeVisible(CEILING);
  await expect(page.getByRole('textbox', { name: 'Track name' }).first(), 'the editor must offer the seeded track-name field').toBeVisible(CEILING);
}

/** Opens the editor on this card's timeline, as the media case opens the harness's media seed. */
async function openRenderTimeline(page: Page, harness: DirectHarness, render: RenderSeed): Promise<void> {
  await page.goto(`${harness.origin}${APP_ENTRY_ROUTE}?project=${encodeURIComponent(harness.seed.projectId)}&timeline=${encodeURIComponent(render.timelineId)}`);
  await expectConnected(page);
  // The editor mounts beneath the connection card and is inert until the card has left (support/app.ts openSeededTimeline).
  await expect(page.locator(UI.panel)).toHaveCount(0);
  await expectEditorReady(page, render);
}

/** Move the playhead with a real ruler click and read the measured figure, on the page's own clock. */
async function seekAndReadFigure(page: Page, calibration: RulerCalibration, requestedFrame: number, fps: number, label: string): Promise<SeekFigure> {
  const startedAt = await page.evaluate(() => performance.now());
  const seek = await seekRulerToFrame(page, calibration, requestedFrame, fps, label);
  const inputToObservedFrameMs = Number((await page.evaluate((started) => performance.now() - started, startedAt)).toFixed(3));
  await expect(
    page.locator(`${PREVIEW_SURFACE}:visible [data-preview-decoded-frame="true"][data-preview-presented-frame="${seek.observedFrame}"]`).first(),
    `${label}: a clip of the preview must present frame ${seek.observedFrame}`,
  ).toBeAttached({ timeout: 30_000 });
  const inputToPresentedFrameMs = Number((await page.evaluate((started) => performance.now() - started, startedAt)).toFixed(3));
  return { requestedFrame, observedFrame: seek.observedFrame, inputToObservedFrameMs, inputToPresentedFrameMs, adjustments: seek.adjustments };
}

/** The picture's own geometry at a capture, so a box shift or a scale change is visible beside the difference. */
interface CaptureGeometry {
  /** The preview surface the picture was screenshotted from (CSS px): the element the crop is relative to. */
  surface: { width: number; height: number };
  /** The composition's own rect, relative to the surface's top-left corner: what is cropped and compared. */
  composition: Rect;
  /** The composition player's rect in the viewport (CSS px), as the browser laid it out. */
  player: { x: number; y: number; width: number; height: number };
  viewport: { width: number; height: number; devicePixelRatio: number };
}

/** One captured picture: its grid, the geometry it was read from, and the file it was written to. */
interface PictureCapture { grid: PictureGrid; box: CaptureGeometry; file: string }

/**
 * The preview composition's own picture, reduced to a mean-RGB grid by the shared comparator.
 *
 * The surface is screenshotted and cropped to the composition's own rect, so the picture is the film's pixels and never
 * the bars or chrome around them, and the crop is explicit so a one-pixel change of the player's box cannot silently
 * rescale the grid. The overlay is hidden by `PREVIEW_OVERLAY_CSS`, and the frame is presented and the layout settled
 * (two animation frames, then the fonts the overlay and the title metrics depend on) before the pixels are read.
 */
async function capturePicture(page: Page, file: string, presentedFrame: number): Promise<PictureCapture> {
  const surface = page.locator(`${PREVIEW_SURFACE}:visible`).first();
  await expect(surface, 'the preview surface must be on screen').toBeVisible(CEILING);
  await expect(
    page.locator(`${PREVIEW_SURFACE}:visible [data-preview-decoded-frame="true"][data-preview-presented-frame="${presentedFrame}"]`).first(),
    `the preview must present frame ${presentedFrame} when its picture is captured`,
  ).toBeAttached(CEILING);
  const box = await surface.evaluate((element) => {
    const outer = element.getBoundingClientRect();
    const player = element.querySelector('.__remotion-player');
    if (!player) throw new Error('the preview surface has no .__remotion-player');
    const inner = player.getBoundingClientRect();
    return {
      surface: { width: outer.width, height: outer.height },
      composition: { x: inner.left - outer.left, y: inner.top - outer.top, width: inner.width, height: inner.height },
      player: { x: inner.x, y: inner.y, width: inner.width, height: inner.height },
      viewport: { width: window.innerWidth, height: window.innerHeight, devicePixelRatio: window.devicePixelRatio },
    };
  });
  // The frame is presented; two frames of layout and the fonts settle what the title and the overlay are drawn against.
  await page.evaluate(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    await document.fonts.ready;
  });
  const png = await surface.screenshot({ animations: 'disabled', style: PREVIEW_OVERLAY_CSS, path: file });
  return { grid: await pictureGrid(page, png, box.composition, box.surface), box, file };
}

/** Appends one baseline row, so a run's figures are a file the report can carry (TF-2.3's file, TF-2.4's name). */
function writeBaseline(row: Record<string, unknown>): void {
  const file = process.env.ASTRID_TF24_CAPTURE_OUT ?? path.join('test-results', 'tf24-generating-baseline.json');
  mkdirSync(path.dirname(file), { recursive: true });
  const existing: unknown[] = (() => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return []; } })();
  existing.push(row);
  writeFileSync(file, `${JSON.stringify(existing, null, 2)}\n`);
}

test.beforeEach(() => { skipWhen('direct-journey-harness'); });

test('TF-2.4 edit while generating: the seek figure and the edit saved while a real render runs, and the edit after the job finishes and a Runtime restart', async ({ page, harness }, testInfo) => {
  // This card's media and its frame oracle are real VP8 (ffmpeg makes them, stock Chromium decodes them): the same
  // condition the media and render cases declare in config/testing/skipRegistry.mjs.
  skipWhen('direct-journey-ffmpeg');
  // A real render is the job; this guard is for a hang, and every wait inside fails by name first.
  test.setTimeout(CARD_HANG_GUARD_MS);

  const render = await harness.seedRenderTimeline();
  const label = `TF-2.4 generating ${Date.now()}`;
  const outputDir = path.join(testInfo.outputDir, 'edit-while-generating');
  mkdirSync(outputDir, { recursive: true });
  await page.setViewportSize({ width: 1600, height: 1000 });

  // The App's own commits, as the browser sent them (delivered, not held): the edit's identity and its Runtime readback.
  const commits: CommitPost[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (response.request().method() !== 'POST' || !/\/v1\/projects\/[^/]+\/timelines\/[^/]+\/commit$/.test(url.pathname)) return;
    try { commits.push({ path: url.pathname, body: response.request().postDataJSON() as CommitPost['body'] }); } catch { /* not JSON: not one of the App's commits */ }
  });

  const seeded = await persistedTimeline(harness, render.timelineId);
  expect(Number.isFinite(seeded.fps) && seeded.fps > 0, 'the timeline must carry the output fps the preview snaps to').toBe(true);
  const fps = seeded.fps;
  const targetFrame = Math.round(TARGET_SECONDS * fps);
  const startFrame = Math.round(START_SECONDS * fps);
  expect(startFrame, 'the two measured positions must be different frames').not.toBe(targetFrame);

  await openRenderTimeline(page, harness, render);
  const mounted = await persistedTimeline(harness, render.timelineId);
  expect(mounted.tracks.length, 'the render timeline must carry the parent tracks the App renames').toBeGreaterThan(0);
  const calibration = await calibrateRuler(page, {
    fps,
    startLeft: getTimelineLabelWidth('desktop'),
    lastClipSelector: render.occurrenceBlockSelector,
  });

  // (a) The frame the contention seek asks for, and the picture of it while nothing runs: the reference.
  const idleSeek = await seekAndReadFigure(page, calibration, targetFrame, fps, 'idle seek to the measured frame');
  expect(idleSeek.observedFrame, 'the ruler click must land on the measured frame').toBe(targetFrame);
  const reference = await capturePicture(page, path.join(outputDir, 'idle-reference.png'), targetFrame);

  // (b) The position the contention seek starts from, with nothing running: the control the comparator must reject.
  const idleStart = await seekAndReadFigure(page, calibration, startFrame, fps, 'idle seek to the starting frame');
  expect(idleStart.observedFrame).toBe(startFrame);
  const control = await capturePicture(page, path.join(outputDir, 'idle-control.png'), startFrame);
  const controlDifference = gridDifference(reference.grid, control.grid);
  expect(matches(controlDifference), `a different frame of the same film must be rejected as the measured frame: ${JSON.stringify(rounded(controlDifference))}`).toBe(false);
  // The evidence tracks the drawn frame, so the measured frame's marker can only come back by being drawn again.
  await expect(page.locator(`${PREVIEW_SURFACE}:visible [data-preview-decoded-frame="true"][data-preview-presented-frame="${targetFrame}"]`), 'the starting seek must move the preview off the measured frame').toHaveCount(0);

  // (c) The App's own render. The capability is registered first: admission reads it (and its digest) from the Runtime's
  // catalog, so without a registered host there is no task at all — that is the registration, not the job.
  const astrid = await AstridCli.create(harness);
  const registration: AstridHostResult = await astrid.startHost({ render: true, register: true }).finished(REGISTER_CEILING_MS);
  // The pass reports the worker's own primary capability (`f2.marker`); `--render` installs the rendering pack beside it and
  // the Runtime's catalog is where that shows, so the claim is asserted there rather than from this printout.
  expect(registration.executor_id, `the host must register under the executor the Runtime knows: ${JSON.stringify(registration)}`).toBeTruthy();
  // The Runtime's own catalog row, as the App's admission reads it (`GET /v1/capabilities`): a capability that is listed but
  // not ready is an admission failure by name, never a slow render.
  const catalog = await harness.runtimeJson<{ items?: Array<{ capability_id?: string; status?: string; unavailable_reason?: string | null }> }>('GET', '/v1/capabilities?limit=200');
  expect(catalog.status, JSON.stringify(catalog.body)).toBe(200);
  const capability = (catalog.body?.items ?? []).find((item) => item.capability_id === RENDER_CAPABILITY_ID);
  expect(capability, `the Runtime must list ${RENDER_CAPABILITY_ID} for the App to admit it`).toBeTruthy();
  expect({ status: capability?.status, unavailable_reason: capability?.unavailable_reason }, `the capability the App admits must be ready: ${JSON.stringify(capability)}`).toEqual({ status: 'ready', unavailable_reason: null });
  testInfo.annotations.push({ type: 'tf24-render-capability', description: JSON.stringify(registration) });
  const admitted = page.waitForResponse(
    (response) => response.request().method() === 'POST'
      && new URL(response.url()).pathname.endsWith('/v1/tasks')
      && response.request().postDataJSON()?.capability_id === RENDER_CAPABILITY_ID,
    ADMISSION_CEILING,
  );
  await page.getByRole('button', { name: 'Render', exact: true }).click();
  const admission = await admitted;
  const admittedBody = unwrapResource<{ task_id?: string; task?: { id?: string } }>(await admission.json());
  const taskId = admittedBody.task_id ?? admittedBody.task?.id ?? '';
  expect(admission.status(), `the App's render admission: ${JSON.stringify(admittedBody)}`).toBeLessThan(300);
  expect(taskId, `the App's render request named a task: ${JSON.stringify(admittedBody)}`).toBeTruthy();
  // The App's own render state: the Cancel control is rendered only while `renderStatus === 'rendering'` with this task.
  await expect(page.getByRole('button', { name: 'Cancel render' }), 'the App must report the render it admitted').toBeVisible(CEILING);

  // (d) The registered host claims and runs it — started before the measurement, so the job is in flight while the
  // playhead is moved and the edit is saved.
  const job = astrid.startHost({ runOnce: true, render: true });
  try {
    await expect.poll(async () => (await renderTask(harness, taskId)).status, {
      ...CEILING,
      message: `the registered host must claim the admitted render: ${job.transcript()}`,
    }).not.toBe('queued');

    // (e) While it runs: move the playhead with a real ruler click and read the contention figure.
    const statusBeforeSeek = await renderTask(harness, taskId);
    const contentionSeek = await seekAndReadFigure(page, calibration, targetFrame, fps, 'contention seek while the render runs');
    const statusAfterSeek = await renderTask(harness, taskId);
    expect(contentionSeek.observedFrame, 'the ruler click must land on the measured frame while the job runs').toBe(targetFrame);

    // (f) One real edit, saved: the App's own smallest edit, the first parent track name.
    const statusBeforeEdit = await renderTask(harness, taskId);
    const commitsBefore = commits.length;
    await editFirstTrackName(page, label);
    await expect.poll(() => commits.length, { ...CEILING, message: 'the one edit must produce one Runtime commit' }).toBeGreaterThan(commitsBefore);
    // The App's own encoding of a lone track-name edit: a `doc.patch` carrying one change at
    // `config.tracks.id:<track>.label` (src/tools/video-editor/commands/localSaveSession.ts).
    const commit = commits.at(-1)!;
    const renamed = commit.body.commands.flatMap((command) => command.args?.changes ?? [])
      .filter((change) => change.path?.[0] === 'config' && change.path?.[1] === 'tracks' && change.path?.[3] === 'label');
    expect(renamed, `the App's commit must carry its track-name change: ${JSON.stringify(commit.body)}`).toHaveLength(1);
    expect(renamed[0].op).toBe('set');
    expect(renamed[0].ref).toBe('parent');
    expect(renamed[0].value).toBe(label);
    const trackId = String(renamed[0].path[2] ?? '').replace(/^id:/, '');
    expect(trackId, 'the change must name the track it renames').not.toBe('');
    await expect.poll(async () => labelOf((await persistedTimeline(harness, render.timelineId)).tracks, trackId),
      { ...CEILING, message: 'the saved edit must reach the Runtime while the render runs' }).toBe(label);
    const statusAfterEdit = await renderTask(harness, taskId);
    const savedEdit = await persistedTimeline(harness, render.timelineId);
    expect(savedEdit.head, 'the saved edit must advance the Runtime head').not.toBe(mounted.head);
    expect(labelOf(savedEdit.tracks, trackId), 'the Runtime must carry the label the App saved').toBe(label);
    expect(savedEdit.tracks.filter((track) => labelOf(mounted.tracks, track.id) !== track.label).map((track) => track.id),
      'the edit touches exactly the one track the commit named').toEqual([trackId]);

    // The contention picture: the frame the seek asked for, with the job in flight. Attached before the assertions, so a
    // failing run still uploads every picture it read.
    const contention = await capturePicture(page, path.join(outputDir, 'contention-seek.png'), targetFrame);
    for (const name of ['idle-reference.png', 'idle-control.png', 'contention-seek.png']) {
      await testInfo.attach(name, { path: path.join(outputDir, name), contentType: 'image/png' });
    }
    const contentionDifference = gridDifference(reference.grid, contention.grid);
    // Reported, never judged: the contention picture against the starting frame's own picture. A contention picture that
    // equalled the control's would mean the seek drew the start frame — a defect the report names beside the difference.
    const contentionVsControl = gridDifference(control.grid, contention.grid);
    const jobStates = { beforeSeek: statusBeforeSeek.status, afterSeek: statusAfterSeek.status, beforeEdit: statusBeforeEdit.status, afterEdit: statusAfterEdit.status };
    console.log(`TF-2.4 pictures: contention vs idle reference ${JSON.stringify(rounded(contentionDifference))}; contention vs start-frame control ${JSON.stringify(rounded(contentionVsControl))}`);
    console.log(`TF-2.4 capture boxes: ${JSON.stringify({ reference: reference.box, control: control.box, contention: contention.box })}`);
    console.log(`TF-2.4 job states: ${JSON.stringify(jobStates)}`);
    expect(matches(contentionDifference), `the frame under the running render must be the frame the seek asked for: ${JSON.stringify(rounded(contentionDifference))} against ${JSON.stringify(MATCH)}`).toBe(true);
    // The card's two measurements were taken with the job in flight: the Runtime's ledger says so on both sides of the
    // seek and immediately before the save. The read after the save is reported, not judged — a 6 s render may legitimately
    // settle while the App's own commit is in flight, and the reads after that point carry the "present after it" claim.
    for (const step of ['beforeSeek', 'afterSeek', 'beforeEdit']) {
      expect(LIVE_TASK_STATES, `the render must be in flight at "${step}" when the card measures (the Runtime said: ${JSON.stringify(jobStates)})`).toContain(jobStates[step as keyof typeof jobStates]);
    }

    // (g) The job's own finish: the host exits with the task it ran, and the Runtime settles it.
    const hostResult = await job.finished(JOB_CEILING_MS);
    testInfo.annotations.push({ type: 'tf24-render-host', description: JSON.stringify(hostResult) });
    expect(hostResult.task_id, `the host must have run the task the App admitted: ${JSON.stringify(hostResult)}`).toBe(taskId);
    const settled = await renderTask(harness, taskId);
    console.log(`TF-2.4 render job: ${JSON.stringify({ taskId, hostState: hostResult.state, runtimeStatus: settled.status, outputs: hostResult.outputs })}`);
    expect(settled.status, `the render must finish successfully: the App's task settled as ${JSON.stringify(settled)}`).toBe('succeeded');

    // (h) The edit is present after the job finishes — read from the Runtime's own store, not from the page.
    const afterJob = await persistedTimeline(harness, render.timelineId);
    expect(afterJob.head, 'the finished render must not move the Runtime head').toBe(savedEdit.head);
    expect(labelOf(afterJob.tracks, trackId), 'the edit must be present after the job finishes').toBe(label);
    expect(harness.runtimeTimingLines().length, 'the Runtime measured the commits it accepted').toBeGreaterThan(0);
    await expect.poll(async () => (await commandOutboxes(page, render.timelineId)).every((owner) => !owner.pending && owner.intents.length === 0),
      { ...CEILING, message: "the browser must hold nothing pending: the edit is the Runtime's, not a draft" }).toBe(true);

    // (i) A project restart: a fresh mount reads the edit back from the Runtime.
    await openRenderTimeline(page, harness, render);
    await expect(firstTrackName(page), 'a fresh mount must show the edit').toHaveValue(label, CEILING);

    // (j) A Runtime restart: the edit is in the Runtime's own store, not in the daemon's memory.
    const restarted = await harness.restartRuntime();
    expect(harness.runtimeInstanceId, 'the Runtime really restarted').not.toBe(restarted.oldInstanceId);
    const afterRestart = await persistedTimeline(harness, render.timelineId);
    expect(afterRestart.head).toBe(savedEdit.head);
    expect(labelOf(afterRestart.tracks, trackId), 'the restarted Runtime must still carry the edit').toBe(label);
    // The App notices the new instance and reloads itself, once per restart (RuntimeConnectionPill's restart watch), so the
    // editor that comes back is a fresh mount of the restarted Runtime. No navigation here: the page's own reload is the
    // restart, and the two assertions below re-resolve against whatever it leaves on screen.
    await expect(page.locator(UI.status), 'the App must come back connected to the restarted Runtime').toHaveAttribute('data-state', 'connected', CEILING);
    await expect(firstTrackName(page), 'the editor must show the edit after a Runtime restart').toHaveValue(label, CEILING);

    const row = {
      card: '86/TF-2.4 edit while generating (contention)',
      ruling: 'R19-TI-TF23-DIRECT-JOURNEY-VENUE',
      venue: 'playwright.direct.config.ts on ubuntu-24.04 (CI job direct-journey): compiled App + real astrid-runtime with its browser door + Chromium',
      timeline: { timelineId: render.timelineId, fps, shotId: render.shotId, occurrenceId: render.occurrenceId, slotClipId: render.slotClipId },
      frames: { target: targetFrame, start: startFrame, targetSeconds: TARGET_SECONDS, startSeconds: START_SECONDS },
      figure: {
        idle: { ...idleSeek },
        idleStart: { ...idleStart },
        contention: { ...contentionSeek },
        contentionMinusIdleMs: Number((contentionSeek.inputToPresentedFrameMs - idleSeek.inputToPresentedFrameMs).toFixed(3)),
      },
      picture: {
        method: 'the preview surface screenshotted, cropped to the composition rect and reduced to a 16x9 grid of mean RGB cells (tests/e2e/local/support/pictures.ts)',
        matchRule: MATCH,
        contentionDifference: rounded(contentionDifference),
        controlDifference: rounded(controlDifference),
        contentionVsControl: rounded(contentionVsControl),
        sameFrameMatches: matches(contentionDifference),
        differentFrameMatches: matches(controlDifference),
      },
      job: {
        capability: RENDER_CAPABILITY_ID,
        taskId,
        admissionStatus: admission.status(),
        host: { capabilityId: registration.capability_id, executorId: registration.executor_id, hostState: hostResult.state, outputs: hostResult.outputs },
        runtimeStatus: settled.status,
        runtimeStatusReadAt: settled.readAt,
        states: jobStates,
        wasRunning: Object.values(jobStates).includes('running'),
      },
      edit: {
        label,
        trackId,
        commitPath: commit.path,
        command: commit.body.commands[0]?.op,
        basis: commit.body.base_revision_id,
        headMounted: mounted.head,
        headAfterEdit: savedEdit.head,
        labelAfterEdit: labelOf(savedEdit.tracks, trackId),
      },
      readback: {
        headAfterJob: afterJob.head,
        labelAfterJob: labelOf(afterJob.tracks, trackId),
        projectRestartLabel: await firstTrackName(page).inputValue(),
        runtimeRestartHead: afterRestart.head,
        runtimeRestartLabel: labelOf(afterRestart.tracks, trackId),
      },
    };
    writeBaseline(row);
    testInfo.annotations.push({ type: 'tf24-generating-baseline', description: JSON.stringify(row) });

    // Reported, never judged: the figures exist and were measured on this build, beside TF-1's idle figure and TF-2.3's.
    expect(contentionSeek.inputToPresentedFrameMs).toBeGreaterThan(0);
    expect(idleSeek.inputToPresentedFrameMs).toBeGreaterThan(0);
  } finally {
    await job.stop();
  }
});
