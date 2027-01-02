/*
 * Plan 86 / TF-2 "The other scenarios" — export: until the first frame, and the
 * frames per second, for the renderer, codec and machine tested. Focused proof.
 *
 * This venue drives the App's OWN local WebCodecs render path, selected with the
 * App's DEV-only proof flag `localBrowserRender=1` (`useRenderState.ts`:
 * `isLocalBrowserRenderProof`). That path renders through `@remotion/web-renderer`
 * and `useClientRender.ts` — the renderer this scenario names — and, unlike the
 * project-scoped Astrid-runtime route, needs neither a Runtime render-task
 * admission nor a timeline write. So the render is measured here, not stood in
 * for, and the venue's answer on the App's write route (`POST .../commit`) is
 * recorded alongside every run but does not by itself gate a measure.
 *
 * The condition is still asked of the venue at run time: the App's own Render
 * control must be usable (`TimelineRenderControls.tsx` disables it while
 * `renderStatus === 'rendering'`). Where it is, the five render runs below are a
 * real measure; where it is not — or where the App's own renderer refuses the
 * format, raising the `data-video-editor-render-blocker` panel — the run is
 * recorded as a NAMED STAND-IN quoting what stopped it (the control, or the
 * refusal's own message), never a faked number and never a silent omission.
 * Whether it measured or stood in is written into every record.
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
 * as `node --test --reporter=junit scripts/perf/tf2-export.test.mjs`; set
 * `PW_CHANNEL` there to select an installed distribution (e.g. `chrome`).
 *
 * Measuring half: this file changes measuring tools only, never the product, and
 * never an existing test's assertions.
 */
import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { declaredSkipIf } from '../quality/declared-skip.mjs';
import {
  clickRender, EDITOR_PATH, installRenderObserver, isRefused, median, openVenue, pollUntil,
  probeCommitRoute, readRenderProbe, renderBlocker, renderControlState, renderedFilmOpen,
  timelineDurationSeconds, writeManifest, FPS,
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
/**
 * The editor route this scenario boots: the shared route plus the App's own
 * DEV-only local WebCodecs render flag (`isLocalBrowserRenderProof`).
 */
const EXPORT_EDITOR_PATH = `${EDITOR_PATH}&localBrowserRender=1`;

let venue = null;
let bootError = null;

before(async () => {
  try {
    venue = await openVenue({ editorPath: EXPORT_EDITOR_PATH });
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

/**
 * The browser's own answer on the H.264 configs this renderer asks for, read
 * from the page exactly as `useClientRender.ts` does — WebCodecs `VideoEncoder`
 * is a secure-context API, and the editor is served from 127.0.0.1 (a secure
 * context), so this is the same answer the App itself would get. Recorded with
 * each run, so a stand-in can quote what this browser actually said.
 */
function probeEncoder(page) {
  return page.evaluate(async () => {
    if (typeof VideoEncoder === 'undefined') return { hasEncoder: false, userAgent: navigator.userAgent, configs: [] };
    const configs = [
      { codec: 'avc1.42E01E', width: 1280, height: 720, bitrate: 8_000_000, framerate: 30 },
      { codec: 'avc1.64001f', width: 1280, height: 720, bitrate: 8_000_000, framerate: 30 },
    ];
    const results = [];
    for (const config of configs) {
      try {
        const support = await VideoEncoder.isConfigSupported(config);
        results.push({ codec: config.codec, supported: support.supported === true });
      } catch (error) {
        results.push({ codec: config.codec, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return { hasEncoder: true, userAgent: navigator.userAgent, configs: results };
  });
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
    if (declaredSkipIf(t, 'perf-editor-venue-unavailable')) return;
    throw bootError;
  }
  const { page } = venue;
  const entry = scenarioEntry('export');
  const records = [];
  const limitations = [
    'the render runs on the App\'s own DEV-only local WebCodecs path (`localBrowserRender=1`), which renders through @remotion/web-renderer and writes no timeline revision; the project-scoped Astrid-runtime render route (which needs a Runtime render-task admission) is not exercised here',
    'export is conditional: without a WebCodecs H.264 encoder the App\'s own renderer refuses the format and this scenario records that refusal as a named stand-in, not a number; the encoder probe recorded with each run quotes what this browser actually answered',
    'progress is read from the Render control\'s own label (whole percent), so "until the first frame" is an upper bound at that granularity, and a very short render may report no intermediate percent at all',
    'frames per second is the timeline\'s own frame count ÷ the render\'s wall seconds, for the renderer, codec and this machine only — it is not a cross-machine figure',
    'the control is the seeded demo timeline; the renderer is @remotion/web-renderer in the browser this venue launched',
    'the compiled editor and the heavy project are not exercised by this venue (TF-0/TF-3); this is the development server on the control',
  ];

  /** The App's own Render control and the venue's write answer; the browser's own encoder answer. */
  let control = null;
  let commitProbe = null;
  let encoderProbe = null;

  try {
    await installRenderObserver(page);

    // Asked at run time, of the venue itself: which H.264 configs this browser's
    // own WebCodecs encoder accepts, and whether the App's Render control is live.
    encoderProbe = await probeEncoder(page);
    commitProbe = await probeCommitRoute(venue.env);
    control = await pollUntil(
      () => renderControlState(page),
      (state) => state.found,
      { timeoutMs: 5_000, pollMs: 250 },
    );

    // Decide BEFORE pressing anything. This render path never writes, so the
    // write route's answer is recorded, not gated on; the only thing that can
    // stop the measure is the App's own Render control being unusable (which
    // would leave a click to wait out Playwright's actionability timeout).
    if (control.found !== true || control.disabled !== false) {
      records.push({
        run: 0,
        status: 'stand-in',
        kind: 'stand-in',
        reason: `the App's own Render control is not usable here: ${JSON.stringify(control)}`,
        control,
        refusal: null,
        venueProbe: { commit: commitProbe, encoder: encoderProbe },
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
      venueProbe: { commit: commitProbe, encoder: encoderProbe },
      venue: 'GitHub-hosted ubuntu-24.04 (focused-proof.yml)',
      editorPath: EXPORT_EDITOR_PATH,
      browserChannel: process.env.PW_CHANNEL || 'bundled-chromium',
      control: { project: 'demo-project-id', timeline: 'demo-timeline' },
      runs: RUNS,
      records,
      summary,
      limitations,
    });
    t.diagnostic(`manifest written to ${manifestPath}`);
    // The manifest itself lands in the runner's temp dir, which this workflow does
    // not upload; the per-test JUnit report IS uploaded, so the figures go into it
    // too (node's junit reporter writes a diagnostic as an XML comment).
    const figures = records
      .map((record) => `${record.run}:${record.status}${record.untilFirstFrameMs ? ` ${record.untilFirstFrameMs} ms` : ''}${record.fps ? ` ${record.fps} fps` : ''}`)
      .join('; ');
    t.diagnostic(`export ${ranAs}: ${figures}; median ${summary.medianFps} fps; encoder ${JSON.stringify(encoderProbe?.configs ?? null)}; browser ${encoderProbe?.userAgent ?? 'unknown'}`);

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
