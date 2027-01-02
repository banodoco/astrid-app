/*
 * Plan 86 / TF-2 "The other scenarios" — zoom and scroll: the redraws they cause.
 * Focused proof.
 *
 * The gestures are the toolbar's own Zoom in / Zoom out controls
 * (`TimelineEditorShellToolbar.tsx`, `aria-label="Zoom in timeline"` /
 * `"Zoom out timeline"`) and the timeline's own scroll container
 * (`[data-timeline-row-layout="managed"]`), over the same small control (the
 * seeded demo timeline) and the same venue as TF-1/TF-2.1/TF-2.2.
 *
 * One measure, in two parts, on the control:
 *   - zoom: React commits across one zoom-in and one zoom-out, from the shared
 *     redraw counter; the zoom's effect is proved by the ruler's own
 *     pixels-per-second rising then falling.
 *   - scroll: React commits across one scroll of the timeline container, with the
 *     container's own scrollLeft shown to move.
 *
 * Falsifiability, in TF-2.1's style:
 *   (a) the zoom is shown to change the ruler scale and the scroll to move
 *       scrollLeft, so the commit counts are attributable to real changes; and
 *   (b) with counting never started, the same gestures read ZERO commits.
 *
 * Run alone on GitHub-hosted ubuntu-24.04 by `.github/workflows/focused-proof.yml`
 * as `node --test --reporter=junit scripts/perf/tf2-zoom-scroll.test.mjs`.
 *
 * Measuring half: this file changes measuring tools only, never the product, and
 * never an existing test's assertions.
 */
import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { declaredSkipIf } from '../quality/declared-skip.mjs';
import {
  installRedrawCounter, median, openVenue, rulerMap, scrollTimeline, seekByRuler,
  spread, startRedraws, stopRedraws, timelineScrollLeft, TIMELINE_SCROLL, writeManifest,
  zoomIn, zoomOut,
} from './tf2-harness.mjs';
import { scenarioEntry } from './tf2-scenarios.mjs';

/** How far (CSS px) the measured scroll moves the timeline container. */
const SCROLL_PX = Number(process.env.TF2_SCROLL_PX ?? 320);
/** The five runs of each part. */
const RUNS = Number(process.env.TF2_ZOOM_SCROLL_RUNS ?? 5);
/** How many unmeasured zoom-ins may be tried to make the timeline scrollable. */
const SCROLLABLE_ATTEMPTS = Number(process.env.TF2_SCROLLABLE_ATTEMPTS ?? 8);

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

/** The ruler's own pixels-per-second: the readout that moves when the timeline is zoomed. */
async function pixelsPerSecond(page) {
  const map = await rulerMap(page);
  return Number(map.pixelsPerSecond.toFixed(3));
}

/** Scroll metrics of the timeline's own container. */
function scrollMetrics(page) {
  return page.evaluate((selector) => {
    const node = document.querySelector(selector);
    return node ? { scrollWidth: node.scrollWidth, clientWidth: node.clientWidth, scrollLeft: node.scrollLeft } : null;
  }, TIMELINE_SCROLL);
}

/** Zoom in (unmeasured) until the timeline is wider than its viewport, so a scroll has room. */
async function ensureScrollable(page) {
  for (let attempt = 0; attempt < SCROLLABLE_ATTEMPTS; attempt += 1) {
    const metrics = await scrollMetrics(page);
    if (metrics && metrics.scrollWidth > metrics.clientWidth + SCROLL_PX) return metrics;
    await zoomIn(page);
    await page.waitForTimeout(150);
  }
  return scrollMetrics(page);
}

/** One zoom-in then zoom-out, counted; returns both commit counts and the ruler scale either side. */
async function measureZoom(page) {
  const before = await pixelsPerSecond(page);
  await startRedraws(page);
  await zoomIn(page);
  await page.waitForTimeout(150);
  const mid = await pixelsPerSecond(page);
  await zoomOut(page);
  await page.waitForTimeout(150);
  const redraws = await stopRedraws(page);
  const after = await pixelsPerSecond(page);
  return { before, mid, after, commits: redraws.commits, rendersTotal: redraws.rendersTotal, renderMsTotal: redraws.renderMsTotal };
}

/** One scroll of the timeline container, counted; returns the commit count and the scrollLeft either side. */
async function measureScroll(page) {
  const before = await scrollMetrics(page);
  const target = Math.max(SCROLL_PX, Math.min(before.scrollWidth - before.clientWidth, SCROLL_PX));
  await startRedraws(page);
  await scrollTimeline(page, { left: target });
  await page.waitForTimeout(200);
  const redraws = await stopRedraws(page);
  const after = await scrollMetrics(page);
  await scrollTimeline(page, { left: 0 });
  return {
    scrollLeftBefore: before.scrollLeft,
    scrollLeftAfter: after.scrollLeft,
    target,
    commits: redraws.commits,
    rendersTotal: redraws.rendersTotal,
    renderMsTotal: redraws.renderMsTotal,
  };
}

test('TF-2 zoom and scroll: redraws across a zoom in/out and a scroll, with the two falsifiability controls', { timeout: 3_600_000 }, async (t) => {
  if (bootError) {
    if (declaredSkipIf(t, 'perf-editor-venue-unavailable')) return;
    throw bootError;
  }
  const { page } = venue;
  const entry = scenarioEntry('zoom-scroll');
  const zoomRecords = [];
  const scrollRecords = [];
  const controlResults = {};
  const limitations = [
    'the redraw count is React commits over the counter\'s window (start → stop), a React-DevTools-hook count, not frames painted',
    'the zoom\'s effect is read from the ruler\'s rendered label geometry (pixels-per-second); the scroll\'s from the container\'s own scrollLeft, both the app\'s own DOM',
    'the scroll fires the container\'s real `scroll` handler via a dispatched event, matching the pointer-\'scroll behaviour the canvas\'s onScroll owns',
    'the control is the seeded demo timeline; the timeline is zoomed in first (unmeasured) so a measured scroll has room',
    'the compiled editor and the heavy project are not exercised by this venue (TF-0/TF-3); this is the development server on the control',
  ];

  try {
    await seekByRuler(page, await rulerMap(page), 1.0);

    await t.test('five zoom measurements: commits across a zoom in then out', async () => {
      for (let run = 0; run < RUNS; run += 1) {
        zoomRecords.push({ run, ...(await measureZoom(page)) });
      }
    });

    await t.test('five scroll measurements: commits across a scroll', async () => {
      const metrics = await ensureScrollable(page);
      t.diagnostic(`scrollable metrics: ${JSON.stringify(metrics)}`);
      for (let run = 0; run < RUNS; run += 1) {
        scrollRecords.push({ run, ...(await measureScroll(page)) });
      }
    });

    await t.test('control: the zoom changes the ruler scale in the right direction', async () => {
      const zoomed = await measureZoom(page);
      controlResults.scale = zoomed;
      assert.ok(zoomed.mid > zoomed.before, `Zoom in must raise the ruler scale: before=${zoomed.before} px/s, mid=${zoomed.mid} px/s`);
      assert.ok(zoomed.after < zoomed.mid, `Zoom out must lower the ruler scale: mid=${zoomed.mid} px/s, after=${zoomed.after} px/s`);
    });

    await t.test('control: a gesture with counting never started reads zero commits', async () => {
      // Deliberately do NOT call startRedraws; the counter is off until it is started.
      await zoomIn(page);
      await zoomOut(page);
      const redraws = await stopRedraws(page);
      controlResults.counterOff = { commits: redraws.commits };
      assert.equal(redraws.commits, 0, `zoom with the counter never started must read 0 commits, got ${redraws.commits}`);
    });
  } finally {
    const zoomCommits = zoomRecords.map((record) => record.commits);
    const scrollCommits = scrollRecords.map((record) => record.commits);
    const summary = {
      medianZoomCommits: median(zoomCommits),
      zoomCommitsSpread: spread(zoomCommits),
      medianScrollCommits: median(scrollCommits),
      scrollCommitsSpread: spread(scrollCommits),
    };
    const manifestPath = await writeManifest('tf2-zoom-scroll.json', {
      card: 'TF-2 zoom-scroll',
      scenario: entry,
      kind: entry.kind,
      measures: entry.measures,
      venue: 'GitHub-hosted ubuntu-24.04 (focused-proof.yml)',
      control: { project: 'demo-project-id', timeline: 'demo-timeline', scrollPx: SCROLL_PX },
      runs: RUNS,
      zoomRecords,
      scrollRecords,
      summary,
      controls: controlResults,
      limitations,
    });
    t.diagnostic(`manifest written to ${manifestPath}`);
    // The manifest stays on the runner; the JUnit report is what the workflow
    // uploads, so the figures travel in it too (node's junit reporter writes a
    // diagnostic as a comment into the report it leaves behind).
    t.diagnostic(`TF-2 zoom-scroll: zoom redraws ${JSON.stringify(zoomCommits)} (median ${summary.medianZoomCommits}, spread ${summary.zoomCommitsSpread}); scroll redraws ${JSON.stringify(scrollCommits)} (median ${summary.medianScrollCommits}, spread ${summary.scrollCommitsSpread}); controls ${JSON.stringify(controlResults)}`);

    assert.equal(zoomRecords.length, RUNS, `expected ${RUNS} zoom runs, got ${zoomRecords.length}`);
    assert.equal(scrollRecords.length, RUNS, `expected ${RUNS} scroll runs, got ${scrollRecords.length}`);
    const noZoomCommits = zoomRecords.filter((record) => !(record.commits > 0));
    assert.equal(noZoomCommits.length, 0, `${noZoomCommits.length} zoom run(s) recorded no React commits: ${JSON.stringify(zoomCommits)}`);
    const noScaleChange = zoomRecords.filter((record) => !(record.mid > record.before) || !(record.after < record.mid));
    assert.equal(noScaleChange.length, 0, `${noScaleChange.length} zoom run(s) did not move the ruler scale: ${JSON.stringify(noScaleChange.map((record) => [record.before, record.mid, record.after]))}`);
    const noScrollCommits = scrollRecords.filter((record) => !(record.commits > 0));
    assert.equal(noScrollCommits.length, 0, `${noScrollCommits.length} scroll run(s) recorded no React commits: ${JSON.stringify(scrollCommits)}`);
    const noScrollMove = scrollRecords.filter((record) => !(record.scrollLeftAfter > record.scrollLeftBefore));
    assert.equal(noScrollMove.length, 0, `${noScrollMove.length} scroll run(s) did not move scrollLeft: ${JSON.stringify(noScrollMove.map((record) => [record.scrollLeftBefore, record.scrollLeftAfter]))}`);
  }
});
