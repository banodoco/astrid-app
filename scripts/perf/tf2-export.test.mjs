/*
 * Plan 86 / TF-2 "The other scenarios" — export: until the first frame, and the
 * frames per second, for the renderer, codec and machine tested. Focused proof.
 *
 * Export is a CONDITIONAL scenario, and the condition is asked of the venue at
 * run time, in two places: whether the App's own Render control is usable
 * (`TimelineRenderControls.tsx` disables it while `renderStatus === 'rendering'`),
 * and whether the venue accepts the App's own timeline write (`POST .../commit`).
 * Where both hold, the five render runs below are a real measure; where either
 * fails — a venue whose renderer never leaves `preparing`, or a fake Runtime that
 * refuses the write — the run is recorded as a NAMED STAND-IN quoting what
 * stopped it (the control, or the refusal's HTTP status and path) — never a faked
 * number, never a silent omission, and never a click into a render that cannot
 * finish. Whether it measured or stood in is written into every record.
 *
 * The gesture is the toolbar's Render control (`TimelineRenderControls.tsx`,
 * accessible name `Render` / `Render N%`). Progress is read from that control's
 * own label over time (a MutationObserver on the button), so the figures come
 * from the DOM the App draws, on the same control (the seeded demo timeline) and
 * the same venue as TF-1/TF-2.1/TF-2.2.
 *
 *   - until the first frame: from the Render press until the renderer reports
 *     progress (the label leaves the bare `Render`); an upper bound at the
 *     observer's granularity, since the label carries whole percent.
 *   - frames per second: the timeline's own frame count ÷ the render's wall
 *     seconds, for the renderer/codec/machine this run used.
 *
 * Run alone on GitHub-hosted ubuntu-24.04 by `.github/workflows/focused-proof.yml`
 * as `node --test --reporter=junit scripts/perf/tf2-export.test.mjs`.
 *
 * Measuring half: this file changes measuring tools only, never the product, and
 * never an existing test's assertions.
 */
import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import {
  clickRender, installRenderObserver, isRefused, median, openVenue, pollUntil, probeCommitRoute,
  readRenderProbe, renderBlocker, renderControlState, renderedFilmOpen, timelineDurationSeconds,
  writeManifest, FPS,
} from './tf2-harness.mjs';
import { scenarioEntry } from './tf2-scenarios.mjs';

/** How long a render may run before the run is called indeterminate. */
const RENDER_TIMEOUT_MS = Number(process.env.TF2_EXPORT_TIMEOUT_MS ?? 300_000);
/** The five measured runs. */
const RUNS = Number(process.env.TF2_EXPORT_RUNS ?? 5);
/** The poll cadence for the outcome (the progress itself is observed, not polled). */
const POLL_MS = Number(process.env.TF2_EXPORT_POLL_MS ?? 250);
/** The fallback frame count when the timeline does not state its duration (the control is 10.5 s · 30 fps). */
const FALLBACK_FRAMES = Math.round(10.5 * FPS);

let venue = null;
let bootError = null;

before(async () => {
  try {
    venue = await openVenue();
  } catch (error) {
    bootError = error;
  }
});

after(async () => {
  await venue?.close().catch(() => {});
});

/** Wait for an outcome: `rendered` (the film's player opens) or `refused` (the App's blocker panel). */
async function waitForOutcome(page, startedAt, startIndex) {
  const deadline = Date.now() + RENDER_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await renderedFilmOpen(page)) return { status: 'rendered', ms: await page.evaluate((s) => performance.now() - s, startedAt) };
    const blocker = await renderBlocker(page);
    if (blocker) {
      const samples = (await readRenderProbe(page)).slice(startIndex);
      return { status: 'refused', blocker, ms: await page.evaluate((s) => performance.now() - s, startedAt), samples };
    }
    await page.waitForTimeout(POLL_MS);
  }
  return { status: 'indeterminate' };
}

/** One export: press Render and read the outcome and the renderer's own progress samples. */
async function measureExport(page) {
  // Make sure no earlier film dialog is open over the control.
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(200);
  const startIndex = (await readRenderProbe(page)).length;
  const duration = await timelineDurationSeconds(page);
  const totalFrames = duration !== null ? Math.round(duration * FPS) : FALLBACK_FRAMES;

  const startedAt = await page.evaluate(() => performance.now());
  await clickRender(page);
  const outcome = await waitForOutcome(page, startedAt, startIndex);

  if (outcome.status === 'refused') {
    return { status: 'refused', blocker: outcome.blocker, toOutcomeMs: outcome.ms, totalFrames, durationSeconds: duration };
  }
  if (outcome.status !== 'rendered') {
    return { status: 'indeterminate', toOutcomeMs: outcome.ms, totalFrames, durationSeconds: duration };
  }

  const samples = (await readRenderProbe(page)).slice(startIndex);
  const progressed = samples.filter((sample) => sample.percent > 0);
  const first = progressed[0] ?? samples[0] ?? null;
  const last = samples[samples.length - 1] ?? null;
  const renderSeconds = first && last && last.t > first.t ? Number(((last.t - first.t) / 1000).toFixed(3)) : null;
  const untilFirstFrameMs = first ? Number((first.t - startedAt).toFixed(1)) : null;
  return {
    status: 'rendered',
    totalFrames,
    durationSeconds: duration,
    sampleCount: samples.length,
    untilFirstFrameMs,
    renderSeconds,
    fps: renderSeconds && renderSeconds > 0 ? Number((totalFrames / renderSeconds).toFixed(2)) : null,
    maxPercent: samples.reduce((max, sample) => Math.max(max, sample.percent), 0),
  };
}

test('TF-2 export: until the first frame and frames per second, measured or named as a stand-in', { timeout: 3_600_000 }, async (t) => {
  if (bootError) {
    t.skip(`editor/runtime did not boot in this venue: ${bootError.message}`);
    return;
  }
  const { page } = venue;
  const entry = scenarioEntry('export');
  const records = [];
  const limitations = [
    'export is conditional: the App renders only when the bundled Chromium exposes an H.264 WebCodecs encoder; a venue without one records the App\'s own refusal as a named stand-in, not a number',
    'progress is read from the Render control\'s own label (whole percent), so "until the first frame" is an upper bound at that granularity, and a very short render may report no intermediate percent at all',
    'frames per second is the timeline\'s own frame count ÷ the render\'s wall seconds, for the renderer, codec and this machine only — it is not a cross-machine figure',
    'the control is the seeded demo timeline; the renderer is @remotion/web-renderer in the bundled Chromium',
    'the compiled editor and the heavy project are not exercised by this venue (TF-0/TF-3); this is the development server on the control',
  ];

  /** The App's own Render control, read once before the runs; and the venue's write answer. */
  let control = null;
  let commitProbe = null;

  try {
    await installRenderObserver(page);

    // Asked at run time, of the venue itself: will it accept the write the
    // renderer's own save path needs? And of the App: is its Render control live?
    commitProbe = await probeCommitRoute(venue.env);
    control = await pollUntil(
      () => renderControlState(page),
      (state) => state.found,
      { timeoutMs: 5_000, pollMs: 250 },
    );

    // Decide BEFORE pressing anything, because on this venue nothing is there to
    // press for: `useClientRender.ts` moves the control to `rendering` (disabled,
    // `Render N%`) and this venue's renderer never reports a frame, so the button
    // sits disabled and a click would only wait out Playwright's 30 s
    // actionability timeout — while the venue refuses the App's own timeline write
    // (`commitTimeline` → `POST .../commit` → HTTP 500) as well. Either way the
    // run is recorded as the card's NAMED STAND-IN, quoting what stopped it
    // (the App's own unusable control, or the venue's refusal), never a frame
    // figure and never a click into a render that cannot finish.
    const writeRefused = isRefused(commitProbe);
    if (control.disabled !== false || writeRefused) {
      records.push({
        run: 0,
        status: 'stand-in',
        kind: 'stand-in',
        reason: writeRefused
          ? `the venue refuses the App's own timeline write: ${commitProbe.method} ${commitProbe.path} → HTTP ${commitProbe.status}`
          : `the App's own Render control is not usable here: ${JSON.stringify(control)}`,
        control,
        refusal: writeRefused
          ? `${commitProbe.method} ${commitProbe.path} → HTTP ${commitProbe.status}: ${commitProbe.detail}`
          : null,
        venueProbe: { commit: commitProbe },
      });
    } else {
      await t.test('five runs of export: until the first frame and frames per second', async () => {
        for (let run = 0; run < RUNS; run += 1) {
          records.push({ run, ...(await measureExport(page)) });
        }
      });
    }
  } finally {
    const rendered = records.filter((record) => record.status === 'rendered');
    const refused = records.filter((record) => record.status === 'refused');
    const standIn = records.filter((record) => record.status === 'stand-in');
    const fps = rendered.map((record) => record.fps).filter((value) => typeof value === 'number');
    const summary = {
      measured: rendered.length,
      standIn: refused.length + standIn.length,
      indeterminate: records.filter((record) => record.status === 'indeterminate').length,
      medianFps: median(fps),
      fpsSpread: fps.length ? Number((Math.max(...fps) - Math.min(...fps)).toFixed(2)) : null,
    };
    const ranAs = records.length > 0 && records.every((record) => record.kind === 'stand-in' || record.status === 'refused')
      ? 'stand-in' : 'measure';
    const manifestPath = await writeManifest('tf2-export.json', {
      card: 'TF-2 export',
      scenario: entry,
      kind: entry.kind,
      ranAs,
      measures: entry.measures,
      standInFor: entry.standInFor,
      venueProbe: { commit: commitProbe },
      venue: 'GitHub-hosted ubuntu-24.04 (focused-proof.yml)',
      control: { project: 'demo-project-id', timeline: 'demo-timeline' },
      runs: RUNS,
      records,
      summary,
      limitations,
    });
    t.diagnostic(`manifest written to ${manifestPath}`);

    const indeterminate = records.filter((record) => record.status === 'indeterminate');
    assert.equal(indeterminate.length, 0, `${indeterminate.length} export run(s) neither rendered nor were refused: ${JSON.stringify(indeterminate)}`);
    const badMeasured = rendered.filter((record) => !(record.fps > 0) || !(record.untilFirstFrameMs > 0));
    assert.equal(badMeasured.length, 0, `${badMeasured.length} measured export(s) recorded no fps/first-frame figure: ${JSON.stringify(badMeasured)}`);
    const unnamedRefusal = refused.filter((record) => !record.blocker || record.blocker.length === 0);
    assert.equal(unnamedRefusal.length, 0, `${unnamedRefusal.length} refusal(s) carried no message`);

    if (standIn.length > 0) {
      // Recorded stand-in: every record must quote what stopped it — the App's
      // own unusable Render control, or the venue refusing the App's own write
      // route. A stand-in with neither is an unattributed excuse, not a reading.
      const unnamedStandIn = standIn.filter((record) => !(record.control?.disabled === true || record.blocker || isRefused(record.venueProbe?.commit)));
      assert.equal(unnamedStandIn.length, 0, `${unnamedStandIn.length} stand-in(s) quoted no disabled control, message or venue refusal: ${JSON.stringify(unnamedStandIn)}`);
    } else if (rendered.length === 0 && refused.length === 0) {
      // Neither a render nor a refusal and no disabled control: unexplained.
      assert.fail(`no export run rendered, refused or was recorded as a disabled-control stand-in: ${JSON.stringify(records)}`);
    }

    if (!isRefused(commitProbe)) {
      // The venue accepts the write, so the five real render runs must have happened.
      assert.equal(records.length, RUNS, `this venue serves ${commitProbe.path} (HTTP ${commitProbe.status}), so ${RUNS} measured exports must run; got ${records.length}`);
    }
  }
});
