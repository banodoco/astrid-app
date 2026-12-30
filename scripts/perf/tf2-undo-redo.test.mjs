/*
 * Plan 86 / TF-2 "The other scenarios" — undo and redo: until the screen shows
 * the edit reverted and applied again. Focused proof.
 *
 * The edit is Plan 77's own clip drag, reused (`dragElement`, the same shape as
 * `scripts/save-loop/lib.mjs`'s `drag`); undo and redo go through the editor's
 * own bindings (`useKeyboardShortcuts.ts`: `Ctrl+Z` and `Ctrl+Shift+Z`), pressed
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
 * Run alone on GitHub-hosted ubuntu-24.04 by `.github/workflows/focused-proof.yml`
 * as `node --test --reporter=junit scripts/perf/tf2-undo-redo.test.mjs`.
 *
 * Measuring half: this file changes measuring tools only, never the product, and
 * never an existing test's assertions.
 */
import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import {
  clipRect, dragElement, median, openVenue, pollUntil, redo, seekByRuler,
  rulerMap, spread, undo, writeManifest,
} from './tf2-harness.mjs';
import { scenarioEntry } from './tf2-scenarios.mjs';

/** The clip the edit drags. */
const EDIT_CLIP = process.env.TF2_UNDO_CLIP ?? 'clip-hero';
/** How far (CSS px) the edit carries the clip along its row. */
const DRAG_PX = Number(process.env.TF2_UNDO_DRAG_PX ?? 140);
/** Interpolated pointer moves the gesture makes. */
const DRAG_STEPS = Number(process.env.TF2_UNDO_DRAG_STEPS ?? 12);
/** The five measured runs. */
const RUNS = Number(process.env.TF2_UNDO_RUNS ?? 5);
/** How long the screen may take to show an undo/redo before the run fails. */
const SHOW_TIMEOUT_MS = Number(process.env.TF2_UNDO_TIMEOUT_MS ?? 8_000);
/** The poll cadence; each figure is an upper bound at this granularity. */
const POLL_MS = Number(process.env.TF2_UNDO_POLL_MS ?? 50);
/** How close two boxes must be to count as "the same position" (CSS px). */
const EPSILON = Number(process.env.TF2_UNDO_EPSILON ?? 3);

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

/**
 * Wait until the clip's own left edge stops changing, then return it. The App
 * animates a dragged clip toward its new slot, so a fixed `settleMs` reads a
 * mid-animation frame (0 px before the gesture registers, a partial px while it
 * eases); this returns the settled edge the edit actually produced.
 */
async function waitForSettledLeft(page, { timeoutMs = 4_000, pollMs = 50, quietMs = 200 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = await leftOf(page);
  let stableSince = Date.now();
  while (Date.now() < deadline) {
    await page.waitForTimeout(pollMs);
    const current = await leftOf(page);
    if (current !== last) {
      last = current;
      stableSince = Date.now();
    } else if (Date.now() - stableSince >= quietMs) {
      break;
    }
  }
  return last;
}

/** One undo/redo run: drag the clip, undo it, then redo it, timing both edges. */
async function measureUndoRedo(page) {
  const parkedLeft = await leftOf(page);
  if (parkedLeft === null) throw new Error(`edit clip ${EDIT_CLIP} is not on the timeline`);
  const rect = await clipRect(page, EDIT_CLIP);
  await dragElement(page, { x: rect.cx, y: rect.cy }, { x: rect.cx + DRAG_PX, y: rect.cy }, { steps: DRAG_STEPS, settleMs: 0 });
  const movedLeft = await waitForSettledLeft(page);

  const undoStartedAt = await page.evaluate(() => performance.now());
  await undo(page);
  const undoResult = await waitForLeft(page, parkedLeft, undoStartedAt);

  const redoStartedAt = await page.evaluate(() => performance.now());
  await redo(page);
  const redoResult = await waitForLeft(page, movedLeft, redoStartedAt);

  // Leave the control pristine for the next run. Wait for the box to actually
  // return to its parked position: a fixed 200 ms is not enough while the App
  // animates the undo, and an unfinished reset lets drift accumulate across runs
  // until a later drag lands out of range and the App refuses it (moved 0 px).
  const resetStartedAt = await page.evaluate(() => performance.now());
  await undo(page);
  await waitForLeft(page, parkedLeft, resetStartedAt);

  return {
    parkedLeft,
    movedLeft,
    movedBy: movedLeft !== null ? Number((movedLeft - parkedLeft).toFixed(1)) : null,
    untilUndoMs: undoResult.ms,
    undoReached: undoResult.reached,
    untilRedoMs: redoResult.ms,
    redoReached: redoResult.reached,
  };
}

test('TF-2 undo/redo: until the screen shows the edit reverted and applied again', { timeout: 3_600_000 }, async (t) => {
  if (bootError) {
    t.skip(`editor/runtime did not boot in this venue: ${bootError.message}`);
    return;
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
  ];

  try {
    await seekByRuler(page, await rulerMap(page), 1.0);
    await pollUntil(() => leftOf(page), (left) => left !== null, { timeoutMs: 5_000, pollMs: 100 });

    await t.test('five runs of undo then redo', async () => {
      for (let run = 0; run < RUNS; run += 1) {
        records.push({ run, ...(await measureUndoRedo(page)) });
      }
    });

    await t.test('control: undo returns the box, redo carries it away again', async () => {
      const record = await measureUndoRedo(page);
      controlResults.direction = record;
      assert.ok(Math.abs(record.movedBy) >= DRAG_PX * 0.5, `the edit must move the clip: moved ${record.movedBy} px`);
      assert.equal(record.undoReached, true, `undo must return the box to its parked position: ${JSON.stringify(record)}`);
      assert.equal(record.redoReached, true, `redo must carry the box away again: ${JSON.stringify(record)}`);
    });
  } finally {
    const undoMs = records.map((record) => record.untilUndoMs);
    const redoMs = records.map((record) => record.untilRedoMs);
    const summary = {
      medianUndoMs: median(undoMs),
      undoSpreadMs: spread(undoMs),
      medianRedoMs: median(redoMs),
      redoSpreadMs: spread(redoMs),
    };
    const manifestPath = await writeManifest('tf2-undo-redo.json', {
      card: 'TF-2 undo-redo',
      scenario: entry,
      kind: entry.kind,
      measures: entry.measures,
      venue: 'GitHub-hosted ubuntu-24.04 (focused-proof.yml)',
      control: { project: 'demo-project-id', timeline: 'demo-timeline', clip: EDIT_CLIP, dragPx: DRAG_PX },
      runs: RUNS,
      records,
      summary,
      controls: controlResults,
      limitations,
    });
    t.diagnostic(`manifest written to ${manifestPath}`);

    assert.equal(records.length, RUNS, `expected ${RUNS} measured runs, got ${records.length}`);
    const badEdit = records.filter((record) => record.movedBy === null || Math.abs(record.movedBy) < DRAG_PX * 0.5);
    assert.equal(badEdit.length, 0, `${badEdit.length} run(s) did not move the clip: ${JSON.stringify(badEdit.map((record) => record.movedBy))}`);
    const badUndo = records.filter((record) => record.undoReached !== true);
    assert.equal(badUndo.length, 0, `${badUndo.length} undo(s) did not return the box: ${JSON.stringify(badUndo)}`);
    const badRedo = records.filter((record) => record.redoReached !== true);
    assert.equal(badRedo.length, 0, `${badRedo.length} redo(s) did not move the box: ${JSON.stringify(badRedo)}`);
  }
});
