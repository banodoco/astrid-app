/*
 * Plan 86 / TF-2 "The other scenarios" — undo and redo: until the screen shows
 * the edit reverted and applied again. Focused proof.
 *
 * The edit is Plan 77's own clip drag: a real pointer press, interpolated moves
 * and a release on a clip body, from a point the App's own press gate accepts
 * (`pressPointOnClip`). Undo and redo go through the editor's own bindings
 * (`useKeyboardShortcuts.ts`: `Ctrl+Z` and `Ctrl+Shift+Z`), pressed
 * on the focused shell root. The control is the seeded demo timeline, on the same
 * venue as TF-1/TF-2.1/TF-2.2 (the App's dev server plus the fake Runtime).
 *
 * Two measures, both on the control and both from the App's own DOM:
 *   - undo: from the `Ctrl+Z` press until the dragged clip's own box is back
 *     where it started;
 *   - redo: from the `Ctrl+Shift+Z` press until the clip is moved again.
 * The observable is the clip body's own box (`clipRect`); each figure is a
 * wall-clock time from the press, an upper bound at the poll cadence.
 *
 * Falsifiability, in TF-2.1's style: undo and redo are shown to move the box —
 * undo returns it to the parked position, redo carries it away again — so a
 * build that ignored the keys could not report a fast reversion.
 *
 * CONDITIONAL, like `export`. A reversion needs the Runtime to accept the edit, so
 * the run asks the venue before it measures: `probeCommitRoute` puts one dry-run
 * commit through the App's own write route
 * (`POST /v1/projects/demo-project-id/timelines/demo-timeline/commit`,
 * `generated.ts`: `commitTimeline`) at the venue's own current head. A venue that
 * serves it answers with the Runtime's own verdict and the run MEASURES: the drag
 * commits, `Ctrl+Z` commits its inverse, and `Ctrl+Shift+Z` commits the inverse of
 * that. A venue that serves no such route answers with a status ≥ 400 — the fixture
 * throws for an unknown path (`src/test/fakeWorkspaceRuntime.ts`: `unexpected
 * ${method} ${path}`) and `tests/e2e/fake-runtime/server.ts` maps a fixture throw to
 * HTTP 500 `fake_internal` — the App's durable history never settles, its Undo
 * control stays `disabled` (`TimelineEditorShellToolbar.tsx`: `disabled={!chrome.canUndo}`)
 * and `Ctrl+Z` is a no-op. On such a venue the run is RECORDED as the named stand-in
 * the card allows, quoting the refusal and the disabled control; on a venue that
 * serves it the same file measures the reversion for real.
 *
 * Run alone on GitHub-hosted ubuntu-24.04 by `.github/workflows/focused-proof.yml`
 * as `node --test --reporter=junit scripts/perf/tf2-undo-redo.test.mjs`; run locally
 * the same command, and the manifest then names the machine it ran on
 * (`venueLabel()`), never the CI runner it did not.
 *
 * Measuring half: this file changes measuring tools only, never the product, and
 * never an existing test's assertions.
 */
import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { declaredSkipIf } from '../quality/declared-skip.mjs';
import {
  clipAtRest, clipRect, dragClipBy, isRefused, median, openVenue, pollUntil, probeCommitRoute,
  redo, resetClip, rulerMap, seekByRuler, spread, undo, undoRedoState, venueLabel, writeManifest,
} from './tf2-harness.mjs';
import { scenarioEntry } from './tf2-scenarios.mjs';

/** The clip the edit drags. */
const EDIT_CLIP = process.env.TF2_UNDO_CLIP ?? 'clip-hero';
/** How far (CSS px) the edit carries the clip along its row. */
const DRAG_PX = Number(process.env.TF2_UNDO_DRAG_PX ?? 140);
/** Interpolated pointer moves the gesture makes. */
const DRAG_STEPS = Number(process.env.TF2_UNDO_DRAG_STEPS ?? 12);
/** How many times the edit re-offers the drag while the App's own DOM shows it was refused. */
const DRAG_ATTEMPTS = Number(process.env.TF2_UNDO_DRAG_ATTEMPTS ?? 4);
/** The five measured runs. */
const RUNS = Number(process.env.TF2_UNDO_RUNS ?? 5);
/** How long the screen may take to show an undo/redo before the run fails. */
const SHOW_TIMEOUT_MS = Number(process.env.TF2_UNDO_TIMEOUT_MS ?? 8_000);
/** The poll cadence; each figure is an upper bound at this granularity. */
const POLL_MS = Number(process.env.TF2_UNDO_POLL_MS ?? 50);
/** How close two boxes must be to count as "the same position" (CSS px). */
const EPSILON = Number(process.env.TF2_UNDO_EPSILON ?? 3);
/** How long the tool waits for the App's own control to offer the press before it gives up. */
const READY_TIMEOUT_MS = Number(process.env.TF2_UNDO_READY_TIMEOUT_MS ?? 20_000);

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

/** The clip's own left edge, or null when it is not on the timeline. */
async function leftOf(page) {
  const rect = await clipRect(page, EDIT_CLIP);
  return rect ? Number(rect.x.toFixed(1)) : null;
}

/** Wait until the clip's left edge is within EPSILON of `target`; returns `{ reached, ms }`. */
async function waitForLeft(page, target, startedAt) {
  let left = await leftOf(page);
  const deadline = Date.now() + SHOW_TIMEOUT_MS;
  while (!(left !== null && Math.abs(left - target) <= EPSILON) && Date.now() < deadline) {
    await page.waitForTimeout(POLL_MS);
    left = await leftOf(page);
  }
  const ms = await page.evaluate((startedAtValue) => performance.now() - startedAtValue, startedAt);
  return { reached: left !== null && Math.abs(left - target) <= EPSILON, left, ms };
}

/** Whether the App's own DOM shows the gesture actually carried the clip. */
function gestureMoved(gesture) {
  return gesture.movedBy !== null && Math.abs(gesture.movedBy) > EPSILON;
}

/**
 * Drag the edit clip `DRAG_PX` along its row, re-offering the gesture while the
 * App's own DOM shows the box did not move at all. This venue's own gesture gate
 * intermittently refuses a press that `clipUnderPoint` reads as on the clip — the
 * same refusal the shared harness closes by re-measuring in `resetClip` — and a
 * 0 px gesture read as "the App cannot move the clip" would be the tool's press
 * failing, not the App's behaviour. Every attempt is reported, so a genuine
 * clamp still reads as the shortfall it is.
 */
async function dragEditClip(page) {
  const attempts = [];
  let gesture = null;
  for (let attempt = 1; attempt <= DRAG_ATTEMPTS; attempt += 1) {
    gesture = await dragClipBy(page, EDIT_CLIP, { dx: DRAG_PX, steps: DRAG_STEPS, settleMs: 0 });
    attempts.push(gesture.movedBy);
    if (gestureMoved(gesture)) break;
    await page.waitForTimeout(POLL_MS * 10);
  }
  return { gesture, attempts };
}

/**
 * Wait until the App's own control reports that this press would be accepted, and return what
 * it read. The gate is the App's own affordance
 * (`TimelineEditorShellToolbar.tsx`: `disabled={!chrome.canUndo}`), the same state a person
 * waits for before pressing Ctrl+Z.
 *
 * A press delivered while the App is still committing the edit it just took is dropped rather
 * than queued (`useTimelineHistory.ts`: `pendingOpsRef.current > 0` and the remote-history
 * check both `return` early), so a tool that pressed into that window and then timed the wait
 * would not be timing a reversion at all. Waiting moves nothing and presses nothing: the
 * measured interval still starts at the key press below, and every wait is reported.
 */
async function waitForControl(page, kind) {
  const startedAt = Date.now();
  const deadline = startedAt + READY_TIMEOUT_MS;
  for (;;) {
    const state = await undoRedoState(page);
    const control = state?.[kind] ?? null;
    if (control?.disabled === false) return { ready: true, waitedMs: Date.now() - startedAt, control };
    if (Date.now() >= deadline) return { ready: false, waitedMs: Date.now() - startedAt, control };
    await page.waitForTimeout(POLL_MS);
  }
}

/** One undo/redo run: drag the clip, undo it, then redo it, timing both edges. */
async function measureUndoRedo(page) {
  const parked = await clipAtRest(page, EDIT_CLIP);
  if (!parked) throw new Error(`edit clip ${EDIT_CLIP} is not on the timeline`);
  const parkedLeft = Number(parked.x.toFixed(1));
  const { gesture, attempts } = await dragEditClip(page);
  const movedLeft = gesture.after ? Number(gesture.after.x.toFixed(1)) : null;

  // Press only once the App's own control offers the reversion, and record the box the press
  // actually started from: a press the App dropped must never be timed as a reversion.
  const undoReady = await waitForControl(page, 'undo');
  const undoFrom = await leftOf(page);
  const undoStartedAt = await page.evaluate(() => performance.now());
  await undo(page);
  const undoResult = await waitForLeft(page, parkedLeft, undoStartedAt);

  const redoReady = await waitForControl(page, 'redo');
  const redoFrom = await leftOf(page);
  const redoStartedAt = await page.evaluate(() => performance.now());
  await redo(page);
  const redoResult = await waitForLeft(page, movedLeft ?? Number.NaN, redoStartedAt);

  // Park the clip for the next run with a real drag of its own, never by trusting
  // the undo above: a drag is the tool's own gesture and the next run reads its own
  // start position, so a venue whose undo did not settle cannot let drift build up
  // until a later drag is clamped by the row and moves nothing (moved 0 px).
  const reset = await resetClip(page, EDIT_CLIP, parked.cx);

  return {
    parkedLeft,
    movedLeft,
    movedBy: movedLeft === null ? null : Number((movedLeft - parkedLeft).toFixed(1)),
    pressTries: gesture.pressTries,
    dragAttempts: attempts,
    undoReady: undoReady.ready,
    undoReadyMs: undoReady.waitedMs,
    undoControl: undoReady.control,
    undoFrom,
    untilUndoMs: undoResult.ms,
    undoReached: undoResult.reached,
    redoReady: redoReady.ready,
    redoReadyMs: redoReady.waitedMs,
    redoControl: redoReady.control,
    redoFrom,
    untilRedoMs: redoResult.ms,
    redoReached: redoResult.reached,
    reset,
  };
}

/**
 * The preconditions that make a reversion figure mean something: the App's own control offered
 * the press, and the press started from the box the drag left. A press the App dropped (its
 * control still disabled) or a box the App had already put back on its own would read as a
 * reversion the press did not cause.
 */
function assertPressAccepted(record, label) {
  assert.equal(record.undoReady, true,
    `${label}: the App's own Undo control must offer the reversion before the press: ${JSON.stringify(record.undoControl)}`);
  assert.equal(record.redoReady, true,
    `${label}: the App's own Redo control must offer the reversion before the press: ${JSON.stringify(record.redoControl)}`);
  assert.ok(record.undoFrom !== null && record.movedLeft !== null && Math.abs(record.undoFrom - record.movedLeft) <= EPSILON,
    `${label}: the undo press must start from the moved box, not one the App had already put back: ${JSON.stringify({ undoFrom: record.undoFrom, movedLeft: record.movedLeft })}`);
}

test('TF-2 undo/redo: until the screen shows the edit reverted and applied again', { timeout: 3_600_000 }, async (t) => {
  if (bootError) {
    if (declaredSkipIf(t, 'perf-editor-venue-unavailable')) return;
    throw bootError;
  }
  const { page } = venue;
  const entry = scenarioEntry('undo-redo');
  const records = [];
  const controlResults = {};
  const limitations = [
    'undo/redo are measured from the key press on the focused shell root to the dragged clip\'s own box reaching its target, an upper bound at the poll cadence (50 ms)',
    'the editable observable is one clip\'s own box (its left edge); a build that reverted the model without repainting the box would read as not reached',
    'undo and redo go through the editor\'s own bindings (Ctrl+Z / Ctrl+Shift+Z in useKeyboardShortcuts.ts), not the toolbar buttons',
    'the control is the seeded demo timeline; the edit is a clip drag of 140 px along its row, undone between runs',
    'the compiled editor and the heavy project are not exercised by this venue (TF-0/TF-3); this is the development server on the control',
    'the press is delivered only once the App\'s own Undo/Redo control offers it (`TimelineEditorShellToolbar.tsx`: `disabled={!chrome.canUndo}`); a press during the App\'s own commit is dropped rather than queued (`useTimelineHistory.ts`), so this times a press the App accepted, never a dropped one',
  ];

  /** The venue's answer on the App's write route, and the App's own controls. */
  let commitProbe = null;
  let standIn = false;
  let controlsAtStart = null;

  try {
    await seekByRuler(page, await rulerMap(page), 1.0);
    await pollUntil(() => leftOf(page), (left) => left !== null, { timeoutMs: 5_000, pollMs: 100 });

    // Asked at run time, of the venue itself: will it accept a timeline edit?
    commitProbe = await probeCommitRoute(venue.env);
    standIn = isRefused(commitProbe);
    controlsAtStart = await undoRedoState(page);

    await t.test('five runs of undo then redo', async () => {
      for (let run = 0; run < RUNS; run += 1) {
        const since = venue.runtime.entries.length;
        const record = await measureUndoRedo(page);
        record.kind = standIn ? 'stand-in' : 'measure';
        record.venueRefusals = venue.runtime.entries.slice(since).filter((entryRow) => entryRow.status >= 400);
        records.push({ run, ...record });
      }
    });

    await t.test('control: undo returns the box, redo carries it away again', async () => {
      const record = await measureUndoRedo(page);
      controlResults.direction = record;
      if (!standIn) {
        // The venue accepts the write, so this must be a real reversion measure:
        // the edit has to have carried the clip for the undo below to mean
        // anything.
        assertPressAccepted(record, 'control');
        assert.ok(Math.abs(record.movedBy) >= DRAG_PX * 0.5, `the edit must move the clip: moved ${record.movedBy} px`);
        assert.equal(record.undoReached, true, `undo must return the box to its parked position: ${JSON.stringify(record)}`);
        assert.equal(record.redoReached, true, `redo must carry the box away again: ${JSON.stringify(record)}`);
      } else {
        // The venue refused the write above, so a reversion here would mean this
        // run measured something other than the venue's own acceptance: the box
        // must NOT have returned to its parked position. The drag's own movement
        // is asserted for this path by the five measured runs in the `finally`
        // block below, which require every run to have carried the clip.
        assert.equal(record.undoReached, false, `the venue refuses ${commitProbe.path} with HTTP ${commitProbe.status}, so no reversion is possible: ${JSON.stringify(record)}`);
      }
    });
  } finally {
    const ranAs = records.length > 0 && records.every((record) => record.kind === 'stand-in') ? 'stand-in' : 'measure';
    const undoMs = records.map((record) => record.untilUndoMs);
    const redoMs = records.map((record) => record.untilRedoMs);
    const summary = {
      medianUndoMs: median(undoMs),
      undoSpreadMs: spread(undoMs),
      medianRedoMs: median(redoMs),
      redoSpreadMs: spread(redoMs),
    };
    if (ranAs === 'stand-in') {
      summary.note = 'stand-in: the undo figures are the SHOW_TIMEOUT_MS ceiling, not a reversion time — the App\'s history never settles while the venue refuses the write; the drag itself is a real measure (movedBy)';
      summary.showCeilingMs = SHOW_TIMEOUT_MS;
    }
    const manifestPath = await writeManifest('tf2-undo-redo.json', {
      card: 'TF-2 undo-redo',
      scenario: entry,
      kind: entry.kind,
      ranAs,
      measures: entry.measures,
      standInFor: ranAs === 'stand-in' ? entry.standInFor : undefined,
      venueProbe: { commit: commitProbe },
      controlsAtStart,
      venue: venueLabel(),
      control: { project: 'demo-project-id', timeline: 'demo-timeline', clip: EDIT_CLIP, dragPx: DRAG_PX },
      runs: RUNS,
      records,
      summary,
      controls: controlResults,
      limitations,
    });
    t.diagnostic(`manifest written to ${manifestPath}`);
    // The manifest stays on the runner; the JUnit report is what leaves the venue, so the
    // figures and the path the run took are stated here too (the junit reporter keeps a
    // diagnostic as a comment in the report it writes).
    t.diagnostic([
      `TF-4.8 ${ranAs}`,
      `undo median ${summary.medianUndoMs} ms spread ${summary.undoSpreadMs} ms,`,
      `redo median ${summary.medianRedoMs} ms spread ${summary.redoSpreadMs} ms,`,
      `venue commit probe HTTP ${commitProbe?.status ?? 'none'},`,
      `movedBy ${JSON.stringify(records.map((record) => record.movedBy))},`,
      `undoReached ${JSON.stringify(records.map((record) => record.undoReached))},`,
      `redoReached ${JSON.stringify(records.map((record) => record.redoReached))},`,
      `pressOffered ${JSON.stringify(records.map((record) => record.undoReady))}`,
    ].join(' '));

    assert.equal(records.length, RUNS, `expected ${RUNS} measured runs, got ${records.length}`);
    const badEdit = records.filter((record) => record.movedBy === null || Math.abs(record.movedBy) < DRAG_PX * 0.5);
    assert.equal(badEdit.length, 0, `${badEdit.length} run(s) did not move the clip: ${JSON.stringify(badEdit.map((record) => record.movedBy))}`);

    if (ranAs === 'measure') {
      // The venue accepts the write: this must be a real reversion measure.
      for (const record of records) assertPressAccepted(record, `run ${record.run}`);
      const badUndo = records.filter((record) => record.undoReached !== true);
      assert.equal(badUndo.length, 0, `${badUndo.length} undo(s) did not return the box: ${JSON.stringify(badUndo)}`);
      const badRedo = records.filter((record) => record.redoReached !== true);
      assert.equal(badRedo.length, 0, `${badRedo.length} redo(s) did not move the box: ${JSON.stringify(badRedo)}`);
    } else {
      // Recorded stand-in: the venue's own refusal must be quoted, and no run may
      // claim a reversion — one here would contradict the refusal above.
      assert.ok(isRefused(commitProbe), `the stand-in must quote the venue refusing ${commitProbe.path}: ${JSON.stringify(commitProbe)}`);
      assert.ok(commitProbe.detail && commitProbe.detail.length > 0, `the refusal must carry the Runtime's own message: ${JSON.stringify(commitProbe)}`);
      const reverted = records.filter((record) => record.undoReached === true);
      assert.equal(reverted.length, 0, `${reverted.length} undo(s) reverted the box although the venue refuses ${commitProbe.path} with HTTP ${commitProbe.status}: this venue cannot be both`);
      assert.ok(controlsAtStart?.undo, `the App's own Undo control must be on the record: ${JSON.stringify(controlsAtStart)}`);
    }
  }
});
