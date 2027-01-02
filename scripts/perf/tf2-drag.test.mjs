/*
 * Plan 86 / TF-2 "The other scenarios" — a drag: the redraws it causes and their
 * durations. Focused proof.
 *
 * The gesture is Plan 77's own clip drag: a real pointer press, interpolated
 * moves and a release on a clip body, from a point the App's own press gate
 * accepts (`pressPointOnClip`), over the same small control (the seeded demo
 * timeline) and the same venue as TF-1/TF-2.1/TF-2.2 (the App's dev server plus
 * the fake Runtime).
 *
 * Two measures, both on the control:
 *   - redraws: React commits during the drag, from the shared redraw counter
 *     (`redraw-counter.mjs`, installed before the App loads), started just before
 *     the press and stopped just after release.
 *   - duration: the gesture's wall time (press → release) and the time to settle
 *     after release (until the dragged clip's own box stops changing).
 *
 * Falsifiability, in TF-2.1's style:
 *   (a) the drag is shown to move the clip (its box shifts by the gesture's own
 *       delta), so the commit count is attributable to a real edit; and
 *   (b) with counting never started, the same drag reads ZERO commits — the
 *       counter counts only what the scenario starts.
 *
 * Run alone on GitHub-hosted ubuntu-24.04 by `.github/workflows/focused-proof.yml`
 * as `node --test --reporter=junit scripts/perf/tf2-drag.test.mjs`.
 *
 * Measuring half: this file changes measuring tools only, never the product, and
 * never an existing test's assertions.
 */
import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { declaredSkipIf } from '../quality/declared-skip.mjs';
import {
  clipRect, dragFrom, installRedrawCounter, median, openVenue, pressPointOnClip, resetClip,
  rulerMap, seekByRuler, spread, startRedraws, stopRedraws, writeManifest,
} from './tf2-harness.mjs';
import { scenarioEntry } from './tf2-scenarios.mjs';

/** The clip the gesture drags: the hero image on V1, well clear of the timeline edges. */
const DRAG_CLIP = process.env.TF2_DRAG_CLIP ?? 'clip-hero';
/** How far (CSS px) the gesture carries the clip along its row. */
const DRAG_PX = Number(process.env.TF2_DRAG_PX ?? 120);
/** Interpolated pointer moves the gesture makes (`dragFrom`'s own default is 12). */
const DRAG_STEPS = Number(process.env.TF2_DRAG_STEPS ?? 12);
/** The five measured runs. */
const RUNS = Number(process.env.TF2_DRAG_RUNS ?? 5);
/** How long the clip's box may keep changing after release before the settle is called. */
const SETTLE_TIMEOUT_MS = Number(process.env.TF2_DRAG_SETTLE_TIMEOUT_MS ?? 4_000);
/** How close a box must be to count as "settled" / "restored" (CSS px). */
const BOX_EPSILON = Number(process.env.TF2_DRAG_BOX_EPSILON ?? 2);

let venue = null;
let bootError = null;

before(async () => {
  try {
    venue = await openVenue({ init: installRedrawCounter });
  } catch (error) {
    bootError = error;
  }
});

after(async () => {
  await venue?.close().catch(() => {});
});

const boxKey = (rect) => (rect ? `${Math.round(rect.x)},${Math.round(rect.y)}` : 'none');

/** Wait until the clip's own box stops changing; returns the settled box and how long it took. */
async function waitForSettle(page, clipId, startMs) {
  let last = await clipRect(page, clipId);
  let lastKey = boxKey(last);
  let stableSince = Date.now();
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await page.waitForTimeout(50);
    const current = await clipRect(page, clipId);
    const key = boxKey(current);
    if (key !== lastKey) {
      last = current;
      lastKey = key;
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= 200) {
      break;
    }
  }
  return { box: last, settleMs: Date.now() - startMs };
}

/** One drag: press on a point the App accepts, gesture the clip, and time the settle. */
async function measureDrag(page) {
  const press = await pressPointOnClip(page, DRAG_CLIP);
  if (!press.point) throw new Error(`drag clip ${DRAG_CLIP} never held the pointer: ${JSON.stringify(press.tries)}`);
  const from = press.point;
  const to = { x: from.x + DRAG_PX, y: from.y };

  await startRedraws(page);
  const startedAt = Date.now();
  await dragFrom(page, from, { dx: DRAG_PX, steps: DRAG_STEPS });
  const gestureMs = Date.now() - startedAt;
  const redraws = await stopRedraws(page);
  const { box: after, settleMs } = await waitForSettle(page, DRAG_CLIP, startedAt);

  return {
    from,
    to,
    pressTries: press.tries,
    gestureMs,
    settleMs,
    movedPx: after ? Number((after.cx - from.x).toFixed(1)) : null,
    requestedPx: DRAG_PX,
    commits: redraws.commits,
    commitsPerSec: redraws.commitsPerSec,
    rendersTotal: redraws.rendersTotal,
    renderMsTotal: redraws.renderMsTotal,
    rendersPerCommit: redraws.rendersPerCommit,
    secs: redraws.secs,
  };
}

/**
 * Put the clip back where the run found it, by measurement rather than by
 * trusting the App's undo: this venue's Runtime refuses every commit, so the
 * App's durable history never settles and Ctrl+Z is a no-op here, and a reset
 * that assumed otherwise would let the clip drift along its row until a later
 * gesture is clamped and moves nothing. The reset's own attempts are reported.
 */
async function restore(page, original) {
  return resetClip(page, DRAG_CLIP, original.cx);
}

test('TF-2 drag: redraws and durations across a clip drag, with the two falsifiability controls', { timeout: 3_600_000 }, async (t) => {
  if (bootError) {
    if (declaredSkipIf(t, 'perf-editor-venue-unavailable')) return;
    throw bootError;
  }
  const { page } = venue;
  const entry = scenarioEntry('drag');
  const records = [];
  const controlResults = {};
  const limitations = [
    'the gesture is `dragFrom` (press, one interpolated move per animation frame, release) from a point `pressPointOnClip` verified is on the clip; the commit count depends on how many pointer moves that gesture makes',
    'the redraw count is React commits over the counter\'s window (start → stop), a React-DevTools-hook count, not frames painted',
    'settle is "the dragged box stopped changing for 200 ms", an observable proxy for the editor going quiet, not an app contract',
    'the control is the seeded demo timeline; the drag carries the hero clip 120 px along its row and is put back between runs by measurement, because this venue\'s Runtime refuses every commit and the App\'s own undo is therefore a no-op here',
    'the compiled editor and the heavy project are not exercised by this venue (TF-0/TF-3); this is the development server on the control',
  ];

  try {
    await seekByRuler(page, await rulerMap(page), 1.0);

    await t.test('five runs of the drag: redraws and durations', async () => {
      for (let run = 0; run < RUNS; run += 1) {
        const original = await clipRect(page, DRAG_CLIP);
        const record = await measureDrag(page);
        record.run = run;
        record.restored = await restore(page, original);
        records.push(record);
      }
    });

    await t.test('control: the drag moves the clip by the gesture delta', async () => {
      const original = await clipRect(page, DRAG_CLIP);
      const record = await measureDrag(page);
      await restore(page, original);
      controlResults.moved = { movedPx: record.movedPx, requestedPx: DRAG_PX };
      assert.ok(
        record.movedPx !== null && Math.abs(record.movedPx - DRAG_PX) <= DRAG_PX * 0.5,
        `the gesture must carry the clip roughly its own delta: moved ${record.movedPx} px, requested ${DRAG_PX} px`,
      );
    });

    await t.test('control: a drag with counting never started reads zero commits', async () => {
      const original = await clipRect(page, DRAG_CLIP);
      const press = await pressPointOnClip(page, DRAG_CLIP);
      if (!press.point) throw new Error(`drag clip ${DRAG_CLIP} never held the pointer: ${JSON.stringify(press.tries)}`);
      // Deliberately do NOT call startRedraws; the counter is off until it is started.
      await dragFrom(page, press.point, { dx: DRAG_PX, steps: DRAG_STEPS });
      const redraws = await stopRedraws(page);
      await restore(page, original);
      controlResults.counterOff = { commits: redraws.commits };
      assert.equal(redraws.commits, 0, `a drag with the counter never started must read 0 commits, got ${redraws.commits}`);
    });
  } finally {
    const commits = records.map((record) => record.commits);
    const gestureMs = records.map((record) => record.gestureMs);
    const settleMs = records.map((record) => record.settleMs);
    const summary = {
      medianCommits: median(commits),
      commitsSpread: spread(commits),
      medianGestureMs: median(gestureMs),
      gestureSpreadMs: spread(gestureMs),
      medianSettleMs: median(settleMs),
      settleSpreadMs: spread(settleMs),
    };
    const manifestPath = await writeManifest('tf2-drag.json', {
      card: 'TF-2 drag',
      scenario: entry,
      kind: entry.kind,
      measures: entry.measures,
      venue: 'GitHub-hosted ubuntu-24.04 (focused-proof.yml)',
      control: { project: 'demo-project-id', timeline: 'demo-timeline', clip: DRAG_CLIP, dragPx: DRAG_PX },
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
    t.diagnostic(`TF-2 drag: redraws ${JSON.stringify(commits)} (median ${summary.medianCommits}, spread ${summary.commitsSpread}); gesture ${JSON.stringify(gestureMs)} ms (median ${summary.medianGestureMs}); settle ${JSON.stringify(settleMs)} ms (median ${summary.medianSettleMs}); controls ${JSON.stringify(controlResults)}`);

    assert.equal(records.length, RUNS, `expected ${RUNS} measured drags, got ${records.length}`);
    const noCommits = records.filter((record) => !(record.commits > 0));
    assert.equal(noCommits.length, 0, `${noCommits.length} drag(s) recorded no React commits: ${JSON.stringify(noCommits.map((record) => record.commits))}`);
    const noTime = records.filter((record) => !(record.gestureMs > 0));
    assert.equal(noTime.length, 0, `${noTime.length} drag(s) recorded no gesture time`);
    const unmoved = records.filter((record) => record.movedPx === null || Math.abs(record.movedPx - DRAG_PX) > DRAG_PX * 0.5);
    assert.equal(unmoved.length, 0, `${unmoved.length} drag(s) did not move the clip: ${JSON.stringify(unmoved.map((record) => record.movedPx))}`);
  }
});
