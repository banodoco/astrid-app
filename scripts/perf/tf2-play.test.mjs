/*
 * Plan 86 / TF-2 "The other scenarios" — play: the delay to start, the hold over
 * ten seconds, and the sound/picture offset across a cut. Focused proof.
 *
 * Two measures and one named stand-in, on the small control (the seeded demo
 * timeline) over the same venue as TF-1/TF-2.1/TF-2.2 (the App's dev server plus
 * the fake Runtime):
 *   - delay to start: from pressing the transport's own Play control
 *     (`PreviewTransport.tsx:144-157`) until the playhead advances past the frame
 *     it started on. The position is the preview surface's own clock
 *     (`data-current-time`), polled every `TF2_PLAY_POLL_MS` (default 20 ms), so
 *     the figure is an upper bound at that cadence.
 *   - holds over ten seconds: from the start of playback, the position is sampled
 *     every `TF2_PLAY_SAMPLE_MS` (default 250 ms) for `TF2_PLAY_HOLD_MS` (default
 *     10 000 ms); the figure is whether it advances monotonically (never steps
 *     back by more than a frame) and at ≈1× (advanced seconds ÷ wall seconds is
 *     within `TF2_PLAY_RATE_BAND`, default 0.85–1.15). The control is 10.5 s, so
 *     a ten-second hold from 0 s stays inside it.
 *   - the sound/picture offset across a cut is a NAMED STAND-IN: the seeded
 *     control carries no audio clip and this venue has no audio sink, so there is
 *     nothing to compare. It is stated as a stand-in in the manifest, never
 *     faked as a number.
 *
 * Falsifiability, in TF-2.1's style: a playhead left alone (no Play press) over
 * the same window reads as UNCHANGED — the position never advances — so a build
 * that ignored the Play press could not report a fast start or a steady hold.
 *
 * Run alone on GitHub-hosted ubuntu-24.04 by `.github/workflows/focused-proof.yml`
 * as `node --test --reporter=junit scripts/perf/tf2-play.test.mjs`.
 *
 * Measuring half: this file changes measuring tools only, never the product, and
 * never an existing test's assertions.
 */
import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { declaredSkipIf } from '../quality/declared-skip.mjs';
import {
  currentTime, beginInput, isPlaying, median, openVenue, rulerMap, seekByRuler,
  spread, timelineDurationSeconds, togglePlay, writeManifest, FPS,
} from './tf2-harness.mjs';
import { scenarioEntry } from './tf2-scenarios.mjs';

/** Where playback starts: inside the hero image clip (V1, [0,4)), clear of the 4 s cut. */
const START_TIME = Number(process.env.TF2_PLAY_START_S ?? 0.5);
/** The delay-to-start poll cadence; the figure is an upper bound at this granularity. */
const POLL_MS = Number(process.env.TF2_PLAY_POLL_MS ?? 20);
/** How long the hold runs (the card's "over ten seconds"). */
const HOLD_MS = Number(process.env.TF2_PLAY_HOLD_MS ?? 10_000);
/** The hold's sampling cadence. */
const SAMPLE_MS = Number(process.env.TF2_PLAY_SAMPLE_MS ?? 250);
/** How long to wait for the first advance before calling the start a failure. */
const START_TIMEOUT_MS = Number(process.env.TF2_PLAY_START_TIMEOUT_MS ?? 5_000);
/** The ≈1× band: advanced seconds ÷ wall seconds must fall inside it. */
const RATE_MIN = Number(process.env.TF2_PLAY_RATE_MIN ?? 0.85);
const RATE_MAX = Number(process.env.TF2_PLAY_RATE_MAX ?? 1.15);
/** The five measured runs of each figure. */
const RUNS = Number(process.env.TF2_PLAY_RUNS ?? 5);
/** The no-press control's window. */
const CONTROL_MS = Number(process.env.TF2_PLAY_CONTROL_MS ?? 3_000);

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

/** Park on the hero clip, paused, so a run always starts from the same still. */
async function park(page, time = START_TIME) {
  await seekByRuler(page, await rulerMap(page), time);
  if (await isPlaying(page)) await togglePlay(page);
}

/**
 * One play measurement: park, press Play, time the first advance, then sample
 * the position for `HOLD_MS`. Returns the delay to start, the hold series and
 * the derived monotonicity/rate. Playback is stopped before returning so the
 * next run starts paused.
 */
async function measurePlay(page) {
  await park(page);
  const duration = await timelineDurationSeconds(page);
  const inputStartedAt = await beginInput(page);
  const startTime = await currentTime(page);
  const startFrame = Math.round(startTime * FPS);
  await togglePlay(page);

  let firstAdvance = null;
  const startDeadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < startDeadline) {
    const now = await currentTime(page);
    if (Math.round(now * FPS) > startFrame) {
      firstAdvance = { frame: Math.round(now * FPS), ms: await page.evaluate((startedAt) => performance.now() - startedAt, inputStartedAt) };
      break;
    }
    await page.waitForTimeout(POLL_MS);
  }

  const hold = [];
  const holdStart = Date.now();
  while (Date.now() - holdStart < HOLD_MS) {
    const position = await currentTime(page);
    hold.push({ ms: Date.now() - holdStart, position });
    if (duration !== null && position >= duration - 0.05) break;
    await page.waitForTimeout(SAMPLE_MS);
  }
  if (await isPlaying(page)) await togglePlay(page);

  // The hold figure is taken over the advancing window only: playback holds its
  // final frame (the player's `moveToBeginningWhenEnded=false`), so the seconds
  // after the timeline ends are not part of the rate.
  let advancingEnd = hold.length - 1;
  for (let index = 1; index < hold.length; index += 1) {
    if (Math.abs(hold[index].position - hold[index - 1].position) <= 1 / FPS) { advancingEnd = index - 1; break; }
  }
  const first = hold[0] ?? { ms: 0, position: startTime };
  const last = hold[Math.max(0, advancingEnd)] ?? first;
  const advancedSeconds = Number((last.position - first.position).toFixed(3));
  const wallSeconds = Number(((last.ms - first.ms) / 1000).toFixed(3));
  const backward = hold.filter((sample, index) => index > 0 && sample.position < hold[index - 1].position - 1 / FPS);
  return {
    startTime,
    startFrame,
    firstAdvanceFrame: firstAdvance?.frame ?? null,
    delayToStartMs: firstAdvance?.ms ?? null,
    reachedEnd: duration !== null && last.position >= duration - 0.05,
    durationSeconds: duration,
    advancedSeconds,
    wallSeconds,
    rate: wallSeconds > 0 ? Number((advancedSeconds / wallSeconds).toFixed(3)) : null,
    monotonic: backward.length === 0,
    backwardCount: backward.length,
    samples: hold.length,
  };
}

test('TF-2 play: delay to start and the ten-second hold, with the no-press control', { timeout: 3_600_000 }, async (t) => {
  if (bootError) {
    if (declaredSkipIf(t, 'perf-editor-venue-unavailable')) return;
    throw bootError;
  }
  const { page } = venue;
  const entry = scenarioEntry('play');
  const records = [];
  const controlResults = {};
  const limitations = [
    'delay to start is an upper bound at the poll cadence (20 ms): the first advance is seen at most one poll late',
    'the hold samples the shared clock every 250 ms; "≈1×" is a band (advanced seconds ÷ wall seconds in 0.85–1.15), not an equality',
    'the control is the seeded demo timeline (10.5 s); the seeded control carries no audio clip, so the sound/picture offset is a named stand-in, not a measurement',
    'this venue has no audio sink, so no audible-sync figure is produced for any scenario',
    'the compiled editor and the heavy project are not exercised by this venue (TF-0/TF-3); this is the development server on the control',
  ];

  try {
    await park(page);

    await t.test('five runs of play: delay to start and the ten-second hold', async () => {
      for (let run = 0; run < RUNS; run += 1) {
        records.push({ run, ...(await measurePlay(page)) });
      }
    });

    await t.test('control: a playhead left alone does not advance', async () => {
      await park(page);
      const parked = await currentTime(page);
      const samples = [parked];
      const deadline = Date.now() + CONTROL_MS;
      while (Date.now() < deadline) {
        await page.waitForTimeout(SAMPLE_MS);
        samples.push(await currentTime(page));
      }
      const advanced = Math.max(...samples) - Math.min(...samples);
      controlResults.noPress = { parked, controlMs: CONTROL_MS, samples, advancedSeconds: Number(advanced.toFixed(3)) };
      assert.ok(
        advanced <= 1 / FPS,
        `without a Play press the playhead must not advance: moved ${advanced} s over ${CONTROL_MS} ms`,
      );
    });
  } finally {
    const delayMs = records.map((record) => record.delayToStartMs);
    const rates = records.map((record) => record.rate);
    const summary = {
      medianDelayToStartMs: median(delayMs),
      delaySpreadMs: spread(delayMs),
      medianRate: median(rates),
      rateSpread: spread(rates),
    };
    const manifestPath = await writeManifest('tf2-play.json', {
      card: 'TF-2 play',
      scenario: entry,
      kind: entry.kind,
      measures: entry.measures,
      standInFor: entry.standInFor,
      venue: 'GitHub-hosted ubuntu-24.04 (focused-proof.yml)',
      control: { project: 'demo-project-id', timeline: 'demo-timeline', startTime: START_TIME, fps: FPS },
      holdMs: HOLD_MS,
      pollMs: POLL_MS,
      sampleMs: SAMPLE_MS,
      runs: RUNS,
      records,
      summary,
      controls: controlResults,
      limitations,
    });
    t.diagnostic(`manifest written to ${manifestPath}`);
    // The manifest stays on the runner; the JUnit report is what the workflow
    // uploads, so the figures travel in it too (node's junit reporter writes a
    // diagnostic as a comment into the report it leaves behind).
    t.diagnostic(`TF-2 play: delay to start ${JSON.stringify(delayMs)} ms (median ${summary.medianDelayToStartMs}, spread ${summary.delaySpreadMs}); rate ${JSON.stringify(rates)} (median ${summary.medianRate}); hold ${HOLD_MS} ms; controls ${JSON.stringify(controlResults)}`);

    assert.equal(records.length, RUNS, `expected ${RUNS} measured plays, got ${records.length}`);
    const noStart = records.filter((record) => record.firstAdvanceFrame === null);
    assert.equal(noStart.length, 0, `${noStart.length} play run(s) never advanced after the press: ${JSON.stringify(noStart.slice(0, 2))}`);
    const notMonotonic = records.filter((record) => record.monotonic !== true);
    assert.equal(notMonotonic.length, 0, `${notMonotonic.length} play run(s) stepped backward during the hold`);
    const offRate = records.filter((record) => record.rate === null || record.rate < RATE_MIN || record.rate > RATE_MAX);
    assert.equal(offRate.length, 0, `${offRate.length} play run(s) did not hold at ≈1× (band ${RATE_MIN}–${RATE_MAX}): ${JSON.stringify(offRate.map((record) => record.rate))}`);
  }
});
