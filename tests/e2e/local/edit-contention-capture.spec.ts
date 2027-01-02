/**
 * Plan 86 / TF-2.3 "Edit then seek (contention)", on the real Runtime.
 *
 * The claim: one edit is saved and the playhead is moved immediately; the preview shows the right frame while the
 * edit is still pending, and the edit is not lost — it reads back after a project restart and after a Runtime restart.
 *
 * Venue (Lead ruling R19-TI-TF23-DIRECT-JOURNEY-VENUE): `playwright.direct.config.ts`, run by
 * `.github/workflows/direct-journey.yml` on ubuntu-24.04 — the compiled App on a hosted-style origin, a real
 * `astrid-runtime` daemon with its browser door, and Chromium. Never the fake Runtime.
 *
 * What is measured here, and why it is the smallest thing that can carry the claim:
 *   - the timeline is the harness's media seed (the seeded image clip over 0-5 s, the seeded VP8 video clip over
 *     5-10 s), opened by URL: the smallest seeded timeline whose preview draws a picture that depends on the time,
 *     which is what makes a frame identifiable at all;
 *   - the one edit is the App's own smallest real edit, the V1 track name (`editFirstTrackName`), which the seeded
 *     timeline serves in the same job (save-latency-capture.spec.ts);
 *   - the contention is real, not a race: the App's commit POST is held (`holdTimelineSaves`) so the save is
 *     provably unacknowledged while the playhead moves, and the Runtime's own head is read before the seek to show
 *     that the edit has not landed.
 *
 * The figure is reported, never judged (R-10 — `playwright.direct.config.ts`'s `timeout` is only a hang guard):
 * `inputToPresentedFrameMs` is page-clock time from the ruler pointer input to the first clip that reports it
 * presented the requested frame (`data-preview-presented-frame`, ReadinessVideo), so it is an upper bound, bounded
 * by Playwright's observation; a same-build idle seek of the same frame change is measured beside it. "The right
 * frame is shown" is carried by the editor's own presented-frame evidence plus the shared reference-picture
 * comparator (`support/pictures.ts`), with a different frame of the same clip as the negative control: each capture is
 * the preview surface cropped to the composition's own rect with the preview overlay hidden, so what is compared is the
 * film's pixels and never the chrome over them, and the contention picture is reported against the starting frame's
 * picture too, which tells "the same frame, some chrome moved" apart from "the seek drew the starting frame".
 *
 * One baseline row per run is appended to `test-results/tf23-contention-baseline.json` (override with
 * ASTRID_TF23_CAPTURE_OUT) and attached to the test as a `tf23-contention-baseline` annotation.
 *
 * Not part of `npm test`. Run: npx playwright test -c playwright.direct.config.ts edit-contention-capture
 */
import { expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getTimelineLabelWidth } from '../../../src/tools/video-editor/lib/coordinate-utils.ts';
import { skipWhen } from '../support/declaredSkip.ts';
import { calibrateRuler, PREVIEW_SURFACE, seekRulerToFrame, type RulerCalibration } from '../support/previewRuler.ts';
import {
  APP_ENTRY_ROUTE, commandOutboxes, editFirstTrackName, expectConnected, firstTrackName, holdTimelineSaves, test, UI,
} from './support/app.ts';
import type { DirectHarness, MediaSeed } from './support/harness.ts';
import { gridDifference, matches, MATCH, pictureGrid, type GridDifference, type PictureGrid, type Rect } from './support/pictures.ts';

/** Every wait in this file is bounded; a hang fails by name rather than by the config's hang guard. */
const CEILING = { timeout: 90_000 };
/**
 * The frame the card measures: 7.5 s, inside the seeded video clip (5-10 s), so the picture is the clip's frame at
 * that time and not a still that looks the same at every position.
 */
const TARGET_SECONDS = 7.5;
/** The frame the contention seek starts from: the same clip 1.5 s earlier, whose picture the control rejects. */
const START_SECONDS = 6;
/**
 * The preview's chrome — the region grips, the panel's drag handle, the overlay wrapper (the timeline picker, the
 * timecode readout, Render), the transport, the status strip and the revision labels — is laid over the picture, and
 * none of it is a child of the player: the picker's chip is a near-opaque blurred card (`picker-menu.tsx`, `CHIP`)
 * that a pending save dims (`disabled:opacity-50`), so its pixels move with the save state while the film does not.
 * The near-miss that hid only `[data-shell-interaction="true"]` never matched that row (it lives inside the region's
 * overlay wrapper, not inside the region) and cost one 16x9 cell 18.26 levels — chrome, not film. So everything in the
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
  const timeline = await harness.runtimeJson('GET', root);
  expect(timeline.status, JSON.stringify(timeline.body)).toBe(200);
  const head = String((timeline.body as { head_revision_id?: string }).head_revision_id ?? '');
  expect(head, 'the Runtime timeline must have a canonical head').not.toBe('');
  const revision = await harness.runtimeJson('GET', `${root}/composition-revisions/${head}`);
  expect(revision.status, JSON.stringify(revision.body)).toBe(200);
  const config = (revision.body as { payload?: { config?: { output?: { fps?: number }; tracks?: TimelineTrack[] } } }).payload?.config ?? {};
  return { head, fps: Number(config.output?.fps), tracks: config.tracks ?? [] };
}

const labelOf = (tracks: TimelineTrack[], id: string) => tracks.find((track) => track.id === id)?.label;

/** The editor on this card's timeline, mounted and ready to be driven (the URL names the project and the timeline). */
async function expectEditorReady(page: Page, seed: MediaSeed): Promise<void> {
  const surface = page.locator(`${PREVIEW_SURFACE}:visible`).first();
  await expect(surface, 'the preview panel must be on screen').toBeVisible(CEILING);
  await expect.poll(async () => {
    const raw = await surface.getAttribute('data-current-time');
    return raw === null ? null : Number(raw);
  }, { ...CEILING, message: 'the preview must report the playhead the ruler moves' }).not.toBeNull();
  await expect(page.locator(`.clip-action[data-clip-id="${seed.videoClipId}"]`).first(), 'the timeline must draw its video clip').toBeVisible(CEILING);
  await expect(firstTrackName(page), 'the editor must offer the seeded track-name field').toBeVisible(CEILING);
}

/** Opens the editor on this card's timeline, as the media case opens the harness's media seed. */
async function openMediaTimeline(page: Page, harness: DirectHarness, seed: MediaSeed): Promise<void> {
  await page.goto(`${harness.origin}${APP_ENTRY_ROUTE}?project=${encodeURIComponent(harness.seed.projectId)}&timeline=${encodeURIComponent(seed.timelineId)}`);
  await expectConnected(page);
  // The editor mounts beneath the connection card and is inert until the card has left (support/app.ts openSeededTimeline).
  await expect(page.locator(UI.panel)).toHaveCount(0);
  await expectEditorReady(page, seed);
}

/** Move the playhead with a real ruler click and read the contention figure, on the page's own clock. */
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
 * The surface is screenshotted and cropped to the composition's own rect (the pipeline the three-products journey
 * uses), so the picture is the film's pixels and never the bars or chrome around them, and the crop is explicit so a
 * one-pixel change of the player's box cannot silently rescale the grid. The overlay is hidden by
 * `PREVIEW_OVERLAY_CSS`, and the frame is presented and the layout settled (two animation frames, then the fonts the
 * overlay and the title metrics depend on) before the pixels are read.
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
  // The frame is presented; two frames and the fonts settle the layout the overlay and the title lay out against.
  await page.evaluate(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    await document.fonts.ready;
  });
  const png = await surface.screenshot({ animations: 'disabled', style: PREVIEW_OVERLAY_CSS, path: file });
  const grid = await pictureGrid(page, png, box.composition, box.surface);
  return { grid, box, file };
}

function writeBaseline(row: Record<string, unknown>): void {
  const file = process.env.ASTRID_TF23_CAPTURE_OUT ?? path.join('test-results', 'tf23-contention-baseline.json');
  mkdirSync(path.dirname(file), { recursive: true });
  const existing: unknown[] = (() => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return []; } })();
  existing.push(row);
  writeFileSync(file, `${JSON.stringify(existing, null, 2)}\n`);
}

test.beforeEach(() => { skipWhen('direct-journey-harness'); });

test('TF-2.3 edit then seek: the seek figure under a pending one-clip edit, and the edit survives the seek, a project restart and a Runtime restart', async ({ page, harness }, testInfo) => {
  // The frame oracle is a decoded video frame, so the seeded clip must be decodable in stock Chromium (the media
  // case's own condition, declared in config/testing/skipRegistry.mjs).
  skipWhen('direct-journey-ffmpeg');

  const media = await harness.seedMedia();
  const label = `TF-2.3 contention ${Date.now()}`;
  const outputDir = path.join(testInfo.outputDir, 'edit-contention');
  mkdirSync(outputDir, { recursive: true });

  const seeded = await persistedTimeline(harness, media.timelineId);
  expect(Number.isFinite(seeded.fps) && seeded.fps > 0, 'the timeline must carry the output fps the preview snaps to').toBe(true);
  const fps = seeded.fps;
  const targetFrame = Math.round(TARGET_SECONDS * fps);
  const startFrame = Math.round(START_SECONDS * fps);
  expect(startFrame, 'the two measured positions must be different frames').not.toBe(targetFrame);

  await openMediaTimeline(page, harness, media);
  const mounted = await persistedTimeline(harness, media.timelineId);
  const calibration = await calibrateRuler(page, {
    fps,
    startLeft: getTimelineLabelWidth('desktop'),
    lastClipSelector: `.clip-action[data-clip-id="${media.videoClipId}"]`,
  });

  // The frame the contention seek asks for, and the picture of it while nothing is pending: the reference.
  const idleSeek = await seekAndReadFigure(page, calibration, targetFrame, fps, 'idle seek to the measured frame');
  expect(idleSeek.observedFrame, 'the ruler click must land on the measured frame').toBe(targetFrame);
  const reference = await capturePicture(page, path.join(outputDir, 'idle-reference.png'), targetFrame);

  // The position the contention seek starts from, with nothing pending: the control that must be a different frame.
  const idleStart = await seekAndReadFigure(page, calibration, startFrame, fps, 'idle seek to the starting frame');
  expect(idleStart.observedFrame).toBe(startFrame);
  const control = await capturePicture(page, path.join(outputDir, 'idle-control.png'), startFrame);
  const controlDifference = gridDifference(reference.grid, control.grid);
  expect(matches(controlDifference), `a different frame of the same clip must be rejected as the measured frame: ${JSON.stringify(rounded(controlDifference))}`).toBe(false);
  // The evidence tracks the drawn frame, so the measured frame's marker can only come back by being drawn again.
  await expect(page.locator(`${PREVIEW_SURFACE}:visible [data-preview-decoded-frame="true"][data-preview-presented-frame="${targetFrame}"]`), 'the starting seek must move the preview off the measured frame').toHaveCount(0);

  // (a) Save one edit — held before the Runtime sees it, so the save is provably still pending.
  const hold = await holdTimelineSaves(page);
  await editFirstTrackName(page, label);
  await expect.poll(() => hold.requests.length, { ...CEILING, message: 'the one edit must produce one Runtime commit' }).toBe(1);
  // The App's own encoding of a lone track-name edit: a `doc.patch` carrying one change at
  // `config.tracks.id:<track>.label` (src/tools/video-editor/commands/localSaveSession.ts, `isSingleTrackLabelDraft`).
  const commit = hold.requests[0].postDataJSON() as {
    base_revision_id: string;
    commands: Array<{ op: string; args?: { changes?: Array<{ op: string; ref: string; path: string[]; value?: unknown }> } }>;
  };
  const renamed = commit.commands.flatMap((command) => command.args?.changes ?? [])
    .filter((change) => change.path?.[0] === 'config' && change.path?.[1] === 'tracks' && change.path?.[3] === 'label');
  expect(renamed, 'the held commit must carry the App track-name change').toHaveLength(1);
  expect(renamed[0].op).toBe('set');
  expect(renamed[0].ref).toBe('parent');
  expect(renamed[0].value).toBe(label);
  const trackId = String(renamed[0].path[2] ?? '').replace(/^id:/, '');
  expect(trackId, 'the change must name the track it renames').not.toBe('');
  const beforeSeek = await persistedTimeline(harness, media.timelineId);
  expect(beforeSeek.tracks, 'the Runtime must not have seen the edit before the playhead moves').toEqual(mounted.tracks);

  // (b) Move the playhead immediately; (c) the contention figure, and the right frame under the pending edit.
  const timingSeen = harness.runtimeTimingLines().length;
  const contentionSeek = await seekAndReadFigure(page, calibration, targetFrame, fps, 'contention seek to the measured frame');
  expect(contentionSeek.observedFrame).toBe(targetFrame);
  const contention = await capturePicture(page, path.join(outputDir, 'contention-seek.png'), targetFrame);
  // Attached before the assertion, so a failing run still uploads the three pictures it read.
  for (const name of ['idle-reference.png', 'idle-control.png', 'contention-seek.png']) {
    await testInfo.attach(name, { path: path.join(outputDir, name), contentType: 'image/png' });
  }
  const contentionDifference = gridDifference(reference.grid, contention.grid);
  // The discriminator, reported and never judged: the contention picture against the starting frame's own picture. A
  // small value here means the contention seek drew the measured frame (the reference's difference being chrome); a
  // contention picture that equals the control's would mean the seek drew the start frame under the pending edit —
  // a real Runtime/App defect, not a capture artefact.
  const contentionVsControl = gridDifference(control.grid, contention.grid);
  console.log(`TF-2.3 pictures: contention vs idle reference ${JSON.stringify(rounded(contentionDifference))}; contention vs start-frame control ${JSON.stringify(rounded(contentionVsControl))}`);
  console.log(`TF-2.3 capture boxes: ${JSON.stringify({ reference: reference.box, control: control.box, contention: contention.box })}`);
  expect(matches(contentionDifference), `the frame under the pending edit must be the frame the seek asked for: ${JSON.stringify(rounded(contentionDifference))}`).toBe(true);
  expect((await persistedTimeline(harness, media.timelineId)).head, 'the held save must still be unacknowledged under the seek').toBe(beforeSeek.head);

  // (d) The edit is not lost: release it and read it back from the Runtime, which is what a restart reads.
  await hold.release(true);
  await expect.poll(async () => labelOf((await persistedTimeline(harness, media.timelineId)).tracks, trackId),
    { ...CEILING, message: 'the edit must reach the Runtime' }).toBe(label);
  const accepted = await persistedTimeline(harness, media.timelineId);
  expect(accepted.head, 'the accepted edit must advance the Runtime head').not.toBe(beforeSeek.head);
  expect(accepted.tracks.filter((track) => labelOf(beforeSeek.tracks, track.id) !== track.label).map((track) => track.id),
    'the edit touches exactly the one track the commit named').toEqual([trackId]);
  const runtimeTiming = harness.runtimeTimingLines().slice(timingSeen);
  expect(runtimeTiming.length, 'the Runtime measured the commit it accepted').toBeGreaterThan(0);
  await expect.poll(async () => (await commandOutboxes(page, media.timelineId)).every((owner) => !owner.pending && owner.intents.length === 0),
    { ...CEILING, message: "the browser must hold nothing pending: the edit is the Runtime's, not a draft" }).toBe(true);

  // A project restart: a fresh editor mount reads the edit back from the Runtime.
  await openMediaTimeline(page, harness, media);
  await expect(firstTrackName(page), 'a fresh mount must show the edit').toHaveValue(label, CEILING);

  // A Runtime restart: the edit is in the Runtime's own store, not in the daemon's memory.
  const restarted = await harness.restartRuntime();
  expect(harness.runtimeInstanceId, 'the Runtime really restarted').not.toBe(restarted.oldInstanceId);
  const afterRestart = await persistedTimeline(harness, media.timelineId);
  expect(afterRestart.head).toBe(accepted.head);
  expect(labelOf(afterRestart.tracks, trackId), 'the restarted Runtime must still carry the edit').toBe(label);
  // The App notices the new instance and reloads itself, once per restart (RuntimeConnectionPill's restart watch), so
  // the fresh mount reads the edit back from the restarted Runtime. No navigation here: the page's own reload is the
  // project restart, and the assertions below re-resolve against it.
  await expect(page.locator(UI.status), 'the App must come back connected to the restarted Runtime').toHaveAttribute('data-state', 'connected', CEILING);
  await expect(firstTrackName(page), 'the editor must show the edit after a Runtime restart').toHaveValue(label, CEILING);

  const row = {
    card: '86/TF-2.3 edit then seek (contention)',
    ruling: 'R19-TI-TF23-DIRECT-JOURNEY-VENUE',
    venue: 'playwright.direct.config.ts on ubuntu-24.04 (CI job direct-journey): compiled App + real astrid-runtime with its browser door + Chromium',
    timeline: { timelineId: media.timelineId, fps, imageClipId: media.imageClipId, videoClipId: media.videoClipId },
    frames: { target: targetFrame, start: startFrame },
    figure: {
      idle: { ...idleSeek },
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
      geometry: { reference: reference.box, control: control.box, contention: contention.box },
    },
    edit: {
      label,
      trackId,
      heldCommits: hold.requests.length,
      command: commit.commands[0].op,
      basis: commit.base_revision_id,
      headMounted: mounted.head,
      headBeforeSeek: beforeSeek.head,
      headAfterAccept: accepted.head,
      labelAfterAccept: labelOf(accepted.tracks, trackId),
    },
    runtimeTiming,
    readback: {
      projectRestartLabel: await firstTrackName(page).inputValue(),
      runtimeRestartHead: afterRestart.head,
      runtimeRestartLabel: labelOf(afterRestart.tracks, trackId),
    },
  };
  writeBaseline(row);
  testInfo.annotations.push({ type: 'tf23-contention-baseline', description: JSON.stringify(row) });

  // Reported, never judged: the figures exist and were measured on this build, beside TF-1's idle figure.
  expect(contentionSeek.inputToPresentedFrameMs).toBeGreaterThan(0);
  expect(idleSeek.inputToPresentedFrameMs).toBeGreaterThan(0);
});
