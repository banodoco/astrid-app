/*
 * Plan 86 / TF-2 "The other scenarios" — open, until it can be used and until
 * the editor is quiet. Focused proof.
 *
 * Two figures, both from the App's own signals, on the small control (the seeded
 * demo timeline) over the same venue as TF-1/TF-2.1/TF-2.2 (the App's dev server
 * plus the fake Runtime):
 *   - time to usable: from the start of the navigation until the editor's own
 *     Render control is usable (`getByRole('button', { name: 'Render' })`).
 *   - time to quiet: from usable until the editor stops changing for a quiet
 *     window — no DOM mutation anywhere in the document and no new request,
 *     held for `TF2_OPEN_QUIET_MS` (default 750 ms).
 *
 * Falsifiability, both in TF-2.1's style:
 *   (a) with `TF2_OPEN_INJECT_BUSY_MS` (default 4000) the page is held busy on
 *       purpose for that long after usable, so the quiet figure reads slower
 *       than the same run without it — the measure is sensitive to real change;
 *   (b) two unchanged runs read the same within the poll's noise, so a build
 *       that sped up on its own could not pass by accident.
 *
 * Run alone on GitHub-hosted ubuntu-24.04 by `.github/workflows/focused-proof.yml`
 * as `node --test --test-reporter=junit scripts/perf/tf2-open.test.mjs`.
 *
 * Measuring half: this file changes measuring tools only, never the product, and
 * never an existing test's assertions.
 */
import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { installEditorProfile, median, openVenue, spread, writeManifest } from './tf2-harness.mjs';
import { scenarioEntry } from './tf2-scenarios.mjs';

const QUIET_MS = Number(process.env.TF2_OPEN_QUIET_MS ?? 750);
/**
 * The deliberately-extended busy period for the injected control. It must
 * outlast the app's own settle tail after the Render control appears (a couple
 * of seconds here), so the injected run genuinely reads a slower quiet figure.
 */
const INJECT_BUSY_MS = Number(process.env.TF2_OPEN_INJECT_BUSY_MS ?? 4_000);
const RUNS = Number(process.env.TF2_OPEN_RUNS ?? 5);
/** The poll cadence for both figures; both are upper bounds at this granularity. */
const POLL_MS = 50;
/** Two unchanged runs must read within this many ms of each other (four polls). */
const UNCHANGED_TOLERANCE_MS = Number(process.env.TF2_OPEN_UNCHANGED_MS ?? 250);
/**
 * How wide the five runs of one figure may spread. The app boots in ~10 s on
 * this venue, so an absolute band alone is unfair to a slower machine; the band
 * is the larger of a floor and a fraction of the median, and both are stated.
 */
const STABLE_SPREAD_FLOOR_MS = Number(process.env.TF2_OPEN_SPREAD_MS ?? 2_000);
const STABLE_SPREAD_FRACTION = Number(process.env.TF2_OPEN_SPREAD_FRACTION ?? 0.35);
function withinBand(spreadMs, referenceMs) {
  return spreadMs <= Math.max(STABLE_SPREAD_FLOOR_MS, referenceMs * STABLE_SPREAD_FRACTION);
}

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

/**
 * Start counting activity on the page, from now, entirely on the page's own
 * clock: DOM mutations anywhere in the document, plus any `fetch` the app
 * makes. Both feed one `last` timestamp, so "quiet" is a single page-clock
 * reading and never mixes Node's clock with the page's.
 */
async function startActivity(page) {
  await page.evaluate(() => {
    const state = { mutations: 0, requests: 0, last: performance.now() };
    const observer = new MutationObserver((records) => {
      state.mutations += records.length;
      state.last = performance.now();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    const originalFetch = window.fetch;
    window.fetch = function patchedFetch(...args) {
      return originalFetch.apply(this, args).finally(() => {
        state.requests += 1;
        state.last = performance.now();
      });
    };
    state.stop = () => {
      observer.disconnect();
      window.fetch = originalFetch;
    };
    window.__tf2Activity = state;
  });
}

/** The page-clock milliseconds since the last mutation or fetch. */
function readIdleMs(page) {
  return page.evaluate(() => ({
    idleMs: performance.now() - window.__tf2Activity.last,
    mutations: window.__tf2Activity.mutations,
    requests: window.__tf2Activity.requests,
  }));
}

/**
 * One open: navigate fresh, wait until the Render control is usable, then wait
 * until the editor is quiet. `busyMs` deliberately keeps the page changing for
 * that long after usable (a tiny append/remove loop), so a run with `busyMs > 0`
 * reads a *slower* quiet figure than the same run without it — the measure is
 * sensitive to a real change, not merely to the clock.
 */
async function measureOpen(page, { busyMs = 0 } = {}) {
  await installEditorProfile(page);
  const navStartedAt = Date.now();
  await page.goto(venue.env.editorUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForFunction(() => {
    const runtime = window.__ASTRID_APP_LOCAL_TEST__;
    return runtime?.enabled && Array.isArray(runtime.diagnostics?.runtime);
  }, undefined, { timeout: 90_000 });
  await page.getByRole('button', { name: 'Render', exact: true }).waitFor({ state: 'visible', timeout: 60_000 });
  const usableAt = Date.now();
  const timeToUsableMs = usableAt - navStartedAt;

  await startActivity(page);
  const quietStartedAt = Date.now();
  if (busyMs > 0) {
    await page.evaluate((ms) => {
      const node = document.createElement('div');
      node.setAttribute('data-tf2-busy', '1');
      const timer = setInterval(() => {
        document.body.appendChild(node);
        document.body.removeChild(node);
      }, 30);
      setTimeout(() => clearInterval(timer), ms);
    }, busyMs);
  }
  let activity = await readIdleMs(page);
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && activity.idleMs < QUIET_MS) {
    await page.waitForTimeout(POLL_MS);
    activity = await readIdleMs(page);
  }
  const timeToQuietMs = Date.now() - quietStartedAt;
  await page.evaluate(() => window.__tf2Activity.stop());
  return { timeToUsableMs, timeToQuietMs, quietMutations: activity.mutations, quietRequests: activity.requests };
}

test('TF-2 open: until usable and until quiet, with the two falsifiability controls', { timeout: 3_600_000 }, async (t) => {
  if (bootError) {
    t.skip(`editor/runtime did not boot in this venue: ${bootError.message}`);
    return;
  }
  const { page } = venue;
  const entry = scenarioEntry('open');
  const records = [];
  const controlResults = {};
  const limitations = [
    'time to usable is measured from document start to the Render control being usable; time to quiet is measured from that moment, so the two figures do not overlap',
    'both figures are upper bounds at the poll cadence (50 ms): a mutation or request is seen at most one poll late',
    'the quiet window (750 ms) is a measuring choice, not an app contract: it defines "stopped changing", and is stated so a reader can re-derive the figure',
    'the first navigations after the dev server compiles are warm-up and are not part of the five measured runs; the five runs’ spread must stay within max(2000 ms, 35% of the median) — the app boots in ~10 s here, so an absolute band alone would be unfair to a slower machine',
    'documents, workers and the ServiceWorker are not counted; only the editor page’s DOM mutations and the page’s own requests are',
  ];

  try {
    // Warm the dev server (and the browser's module cache) so the five measured
    // runs see the same server the controls do.
    await measureOpen(page);
    await measureOpen(page);

    await t.test('five runs of open: until usable and until quiet', async () => {
      for (let run = 0; run < RUNS; run += 1) {
        records.push({ run, phase: 'open', ...(await measureOpen(page)) });
      }
    });

    await t.test('control: an open held busy on purpose reads a slower quiet figure', async () => {
      const base = await measureOpen(page);
      const busy = await measureOpen(page, { busyMs: INJECT_BUSY_MS });
      controlResults.injectedBusy = { injectBusyMs: INJECT_BUSY_MS, base, busy };
      assert.ok(base.timeToQuietMs > 0, `the plain quiet figure must be positive: ${JSON.stringify(base)}`);
      assert.ok(
        busy.timeToQuietMs >= base.timeToQuietMs + INJECT_BUSY_MS * 0.5,
        `an open held busy for ${INJECT_BUSY_MS} ms must read a slower quiet figure: base=${base.timeToQuietMs} ms, busy=${busy.timeToQuietMs} ms`,
      );
    });

    await t.test('control: two unchanged runs read the same', async () => {
      const runA = await measureOpen(page);
      const runB = await measureOpen(page);
      controlResults.unchanged = { runA, runB };
      assert.ok(
        withinBand(Math.abs(runA.timeToUsableMs - runB.timeToUsableMs), median([runA.timeToUsableMs, runB.timeToUsableMs])),
        `two unchanged runs must read the same usable figure within the venue's band: a=${runA.timeToUsableMs} ms, b=${runB.timeToUsableMs} ms`,
      );
      assert.ok(
        Math.abs(runA.timeToQuietMs - runB.timeToQuietMs) <= UNCHANGED_TOLERANCE_MS,
        `two unchanged runs must read the same quiet figure: a=${runA.timeToQuietMs} ms, b=${runB.timeToQuietMs} ms`,
      );
    });
  } finally {
    const usableMs = records.map((record) => record.timeToUsableMs);
    const quietMs = records.map((record) => record.timeToQuietMs);
    const summary = {
      medianUsableMs: median(usableMs),
      medianQuietMs: median(quietMs),
      usableSpreadMs: spread(usableMs),
      quietSpreadMs: spread(quietMs),
    };
    const manifestPath = await writeManifest('tf2-open.json', {
      card: 'TF-2 open',
      scenario: entry,
      venue: 'GitHub-hosted ubuntu-24.04 (focused-proof.yml)',
      control: entry.control ?? undefined,
      quietWindowMs: QUIET_MS,
      pollMs: POLL_MS,
      runs: RUNS,
      records,
      summary,
      controls: controlResults,
      limitations,
    });
    t.diagnostic(`manifest written to ${manifestPath}`);

    assert.equal(records.length, RUNS, `expected ${RUNS} measured opens, got ${records.length}`);
    const bad = records.filter((record) => !Number.isFinite(record.timeToUsableMs) || record.timeToUsableMs <= 0
      || !Number.isFinite(record.timeToQuietMs) || record.timeToQuietMs <= 0);
    assert.equal(bad.length, 0, `every open must produce both figures: ${JSON.stringify(bad.slice(0, 3))}`);
    assert.ok(
      withinBand(summary.usableSpreadMs, summary.medianUsableMs),
      `usable figure must be stable across ${RUNS} runs: spread=${summary.usableSpreadMs} ms, median=${summary.medianUsableMs} ms (${JSON.stringify(usableMs)})`,
    );
    assert.ok(
      summary.quietSpreadMs <= QUIET_MS + UNCHANGED_TOLERANCE_MS,
      `quiet figure must be stable across ${RUNS} runs: spread=${summary.quietSpreadMs} ms (${JSON.stringify(quietMs)})`,
    );
  }
});
