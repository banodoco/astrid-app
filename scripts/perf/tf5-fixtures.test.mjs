/*
 * Plan 86 / TF-5 "Measured again" — the three fixtures, one gate.
 *
 * The owner's ruling (31 Dec 2026, `plans/86-the-timeline-feels-fast/tasks.md:29`):
 *
 *   "Every scenario re-run after the fixes, beside TF-3's figures, in the same way. … **Three fixtures,
 *    one gate:** (1) the **8-clip, 943 KB legacy inline-world scene with 7 revisions** from
 *    `releases/19/evidence/2026-12-31-live-scene-save-failure.md`; (2) the **ordinary 300-clip and
 *    616-clip workload at several history depths**; (3) the **ref-only equivalent** (Plan 145 `TH-3a`).
 *    All three run under **concurrent polls and imports**. … **plus WAL backlog and oldest-reader-age
 *    assertions taken in the same run** — there is no separate WAL compaction project."
 *
 * What this file is
 * -----------------
 *
 * One `node --test` file, one venue boot, one fresh page per run, and one concurrency rig running
 * throughout each run: the App's own read routes polled from the page, and real file drops dispatched at
 * the timeline (the `scripts/save-loop/drops.mjs` gesture, through the shared harness).
 *
 * Per run it takes: **open** (until usable, until quiet), **the App's own history reads** — the two
 * poll-shaped reads its provider makes, and the full paginated walk of `commits` and
 * `composition-revisions` that a timeline opened at depth does, which is the read Plan 77's 616-clip seed
 * died on — a **ruler seek**, and the **edit's wire cost**: the bytes the App actually puts on its
 * `commitTimeline` route for one move, with the App's own save state beside it. Fixtures (1) and (3) are
 * the same scene twice, which is the incident's own before/after: the mechanism was that a delete's
 * `doc.patch` body carried the whole 949 KB clip row twice, over the Runtime's 1 MiB `TIMELINE_BODY_BYTES`
 * ceiling, so the edit could not be sent at all. The gate measures that body on the App's own wire, so
 * the two fixtures' figures are directly comparable and neither is a stand-in.
 *
 * Venue, and what the venue cannot carry
 * --------------------------------------
 *
 * The fixtures run where TF-3 ran them: the App's development server (`npm run dev -- --mode test`)
 * plus the **fake Runtime** (`tests/e2e/fake-runtime/launch.mjs --serve`), driven by Playwright's
 * bundled Chromium, on this host. That is what makes the figures comparable beside TF-3's.
 *
 * **WAL backlog** and **oldest-reader age** are properties of the Runtime's *store*, and the App's fake
 * Runtime has no store: no SQLite, no WAL, no reader snapshots. The Runtime does carry them — its realm
 * is SQLite in WAL mode, admitted by `runtime_protocol/store.py` — but it exposes no counter of its own
 * (there is no `wal_backlog`, `wal_frames` or `oldest_reader` symbol in the checkout), and the
 * `timeline_commit_timing` line Plan 75 names carries `reader_check`/`store_write` **stage times**, not
 * either measure. So the gap is closed by `tf5-runtime-store-probe.py`, which creates a **disposable**
 * realm through the Runtime's own store module and reads both measures off it.
 *
 * Which Runtime that is, in order: an explicit `TF5_RUNTIME_CHECKOUT`; the **pin the App manifest
 * declares** (`public/install-manifest.json`'s `runtime.sha`), fetched read-only at exactly that SHA
 * into a temp directory — the Runtime the release is about, and reachable from a hosted runner, which is
 * why the hosted venue carries this measure too and not a stand-in; a local checkout left by another
 * lane; or nothing, in which case the scenario keeps its **named stand-in, says so, and is not counted
 * as met** — the owner's own rule (`inputs.md#owner-decisions`) for a venue that cannot carry a measure.
 * The row records which route was taken, the SHA it resolved to, and the pin it was measured against.
 *
 * `scripts/save-loop/run.sh` is the repository's real-Runtime harness and is the other venue this could
 * have been taken on; its README records 13 min 21 s for a 300-clip fixture and about 67 min for 616
 * clips, 25 GiB of free space and an install from committed pins, so it is not this gate's venue. It is
 * named here rather than silently skipped.
 *
 * D1 (`inputs.md#owner-decisions`) is stated per row, and a figure is only ever compared with the D1
 * time it belongs to. Nothing here changes the product, and no existing test's assertions are touched.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { declaredSkipIf } from '../quality/declared-skip.mjs';

import { chromium } from 'playwright';

import {
  boot,
  BROWSER_ARGS,
  dragClipBy,
  EDITOR_PATH,
  fileDrop,
  installEditorProfile,
  installRuntimeReadShims,
  median,
  mimeForPath,
  PREVIEW,
  probeMediaSelectionRoute,
  PROJECT_ID,
  rowPoint,
  rulerMap,
  seekByRuler,
  spread,
  TIMELINE_SLUG,
  venueLabel,
  watchRuntimeResponses,
  writeManifest,
} from './tf2-harness.mjs';
import {
  TF5_CLIP_COUNTS,
  TF5_HISTORY_DEPTHS,
  TF5_INLINE_HTML_BYTES,
  TF5_SCENE_CLIP_ID,
  TF5_SCENE_ROW_BYTES,
  TF5_SEEDS,
  tf5FixtureFor,
} from '../../tests/e2e/fake-runtime/tf5-fixtures.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** How many times each fixture is driven. The card's own method is five. */
const RUNS = Number(process.env.TF5_RUNS ?? 3);
/** Fixtures to drive, comma-separated, in order. Default: fixture (1), fixture (3), then the workload. */
const SEEDS = (process.env.TF5_SEEDS ?? TF5_SEEDS.join(',')).split(',').map((seed) => seed.trim()).filter(Boolean);
/** The quiet window: usable → no DOM mutation and no in-flight request for this long. */
const QUIET_MS = Number(process.env.TF5_QUIET_MS ?? 750);
/** How long an open may take before the run is a named failure rather than a number. */
const OPEN_TIMEOUT_MS = Number(process.env.TF5_OPEN_TIMEOUT_MS ?? 180_000);
/** How often the rig imports a real file, and how often it polls the App's own read routes. */
const IMPORT_EVERY_MS = Number(process.env.TF5_IMPORT_EVERY_MS ?? 1_500);
const POLL_EVERY_MS = Number(process.env.TF5_POLL_EVERY_MS ?? 400);
/** How far the edit's drag carries its clip, in CSS pixels. */
const DRAG_PX = Number(process.env.TF5_DRAG_PX ?? 40);
/** The Runtime's own body ceiling, quoted by the incident record (`TIMELINE_BODY_BYTES`). */
const TIMELINE_BODY_BYTES = 1024 * 1024;
/** How long the App may take to put one edit on its own commit route before the run says it never did. */
const COMMIT_TIMEOUT_MS = Number(process.env.TF5_COMMIT_TIMEOUT_MS ?? 15_000);
/** How long a seek may take to land on the App's own clock before the run is a named failure. */
const SEEK_TIMEOUT_MS = Number(process.env.TF5_SEEK_TIMEOUT_MS ?? 5_000);
/** Where a measured seek starts from: away from its target, so the seek is a real move. */
const PARK_AWAY_TIME = Number(process.env.TF5_PARK_TIME ?? 1.5);
/** The Runtime repository the App manifest's pin is fetched from (`TF5_RUNTIME_URL` overrides). */
const RUNTIME_URL = process.env.TF5_RUNTIME_URL ?? 'https://github.com/banodoco/astrid-runtime.git';
/** Where the WAL / oldest-reader probe's astrid-runtime checkout may be, in order. */
const RUNTIME_CHECKOUTS = [
  '/home/ec2-user/work/ti-runtime',
  '/home/ec2-user/astrid/wt-rt75',
];
/** The routes the App's own provider polls (`RuntimeConnectionProvider.tsx`, `POLL_INTERVAL_MS`). */
const POLL_PATHS = [
  `/api/runtime/v1/projects/${PROJECT_ID}/timelines/${TIMELINE_SLUG}`,
  `/api/runtime/v1/projects/${PROJECT_ID}/timelines/${TIMELINE_SLUG}/commits?limit=1`,
  `/api/runtime/v1/projects/${PROJECT_ID}/timelines/${TIMELINE_SLUG}/composition-revisions?limit=1`,
];

/** The asset the rig drops, a real image from the repository's own `public/`. */
const DROP_ASSET = { path: join(REPO_ROOT, 'public', 'example-image1.jpg'), name: 'example-image1.jpg' };

/**
 * D1's per-scenario times, as `inputs.md#owner-decisions` records them, beside TF-3's figure. The gate
 * states each row against the time that belongs to it and never invents one.
 */
const D1 = {
  open: { usableMs: 3_000, quietMs: 1_000, tf3UsableMs: 13_240, tf3QuietMs: 2_060 },
  seek: { alreadySeenMs: 300, notYetLoadedMs: 1_000, tf3RepeatedMs: 1_050, tf3FirstMs: 980 },
};

let venue = null;
let bootError = null;

test('TF-5 three fixtures: one gate', { timeout: 10_800_000 }, async (t) => {
  let mediaRoute = null;
  const records = [];
  try {
    venue = await boot();
  } catch (error) {
    bootError = error;
  }
  if (bootError) {
    if (declaredSkipIf(t, 'perf-editor-venue-unavailable')) return;
    throw bootError;
  }

  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined, args: BROWSER_ARGS });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });

  try {
    try {
      mediaRoute = await probeMediaSelectionRoute(venue);
    } catch (error) {
      mediaRoute = { status: null, detail: `the venue did not answer the media route: ${error.message}` };
    }

    await t.test('the three fixtures, each run under concurrent polls and imports', async () => {
      for (const seed of SEEDS) {
        const fixture = tf5FixtureFor(seed);
        assert.ok(fixture, `no TF-5 fixture for seed ${seed}`);
        // eslint-disable-next-line no-await-in-loop — one fixture at a time is this venue's own rule
        records.push(await driveFixture(t, context, seed, fixture));
      }
    });

    await t.test('WAL backlog and oldest-reader age, read off a real astrid-runtime store', async (t2) => {
      const row = await measureRuntimeStore();
      records.push(row);
      if (row.status === 'measured') {
        t2.diagnostic(`TF-5 WAL: venued ${row.venue.head} (${row.venue.journal_mode}, sqlite ${row.venue.sqlite}, autocheckpoint ${row.venue.wal_autocheckpoint_pages} pages); WAL idle ${row.wal.idle_bytes} B -> ${row.wal.while_reader_open_bytes} B with the reader open (backlog ${row.wal.pinned_bytes} B, ${row.wal.backlog_frames} frames); checkpoint with the reader ${JSON.stringify(row.wal.checkpoint_while_reader_open)}, a second pass ${JSON.stringify(row.wal.checkpoint_while_reader_open_again)}; after release ${JSON.stringify(row.wal.checkpoint_after_reader_released)}; oldest reader ${row.oldest_reader.open_ms} ms`);
        assert.ok(row.wal.while_reader_open_bytes > row.wal.idle_bytes, `the WAL must grow while a reader is pinned: ${JSON.stringify(row.wal)}`);
        assert.ok(row.wal.backlog_frames > 0, `the reader must hold frames the checkpoint has not moved: ${JSON.stringify(row.wal)}`);
        assert.ok(row.oldest_reader.open_ms >= row.oldest_reader.requested_hold_ms, `the oldest reader's age is the time it really stayed open: ${JSON.stringify(row.oldest_reader)}`);
        assert.ok(row.oldest_reader.pinned_frames > 0, `the reader must pin WAL frames: ${JSON.stringify(row.oldest_reader)}`);
        assert.equal(row.oldest_reader.passive_checkpoint_cannot_complete, true, `a passive checkpoint cannot complete while the reader is pinned: ${JSON.stringify(row.wal.checkpoint_while_reader_open)}`);
        assert.equal(row.oldest_reader.a_second_passive_checkpoint_makes_no_progress, true, `a second passive checkpoint must move nothing, so the reader is the blocker: ${JSON.stringify([row.wal.checkpoint_while_reader_open, row.wal.checkpoint_while_reader_open_again])}`);
        assert.equal(row.oldest_reader.releasing_it_lets_a_checkpoint_complete, true, `releasing the reader must let the checkpoint through: ${JSON.stringify(row.wal.checkpoint_after_reader_released)}`);
      } else {
        // A named stand-in is a reading too: it must quote what it asked and what it got.
        assert.ok(row.reason && row.reason.length > 0, `an unavailable venue must state its reason: ${JSON.stringify(row)}`);
        t2.diagnostic(`TF-5 WAL: NOT COUNTED AS MET — stand-in, ${row.reason}`);
      }
    });
  } finally {
    const manifestPath = await writeManifest('tf5-fixtures.json', {
      card: 'TF-5 measured again — three fixtures, one gate',
      ruling: 'owner, 31 Dec 2026 (plans/86-the-timeline-feels-fast/tasks.md:29; inputs.md#owner-decisions)',
      venue: venueLabel(),
      appVenue: `${new URL(venue.editorUrl).origin}/tools/video-editor + fake Runtime`,
      d1: D1,
      runs: RUNS,
      seeds: SEEDS,
      fixtureBytes: {
        inlineHtmlBytes: TF5_INLINE_HTML_BYTES,
        sceneRowBytes: TF5_SCENE_ROW_BYTES,
        clipCounts: TF5_CLIP_COUNTS,
        historyDepths: TF5_HISTORY_DEPTHS,
        runtimeBodyCeilingBytes: TIMELINE_BODY_BYTES,
      },
      concurrency: { pollPaths: POLL_PATHS, pollEveryMs: POLL_EVERY_MS, importEveryMs: IMPORT_EVERY_MS, imports: 'real file drops (scripts/save-loop/drops.mjs gesture), through the shared harness' },
      venueProbe: { mediaSelection: mediaRoute },
      records,
      limitations: [
        "the fixtures run on the App's development server plus the fake Runtime, the venue TF-3 measured on; the compiled editor and the installed stack are TF-0/R20 and Plan 77's save-loop, and are not exercised here",
        "the WAL backlog and oldest-reader-age measures are taken on the Runtime's own store module, in a disposable realm; the App's fake Runtime carries neither measure and the Runtime exposes no counter of its own for them",
        `a drop is a real file drop, but the fake Runtime serves no media route (probe: ${mediaRoute?.status ?? 'none'}), so an import's own acceptance is the venue's answer, never a faked success`,
        "the edit figure is the bytes the App puts on its commit route, not a save latency; the seek figure is the App's own data-current-time, not the frame-pixel proof TF-1 owns",
        "the history walk is taken against the App's development server and the fake Runtime, so its figures are that venue's; the Runtime's own `list_timeline_commits` cost is what Plan 77's save-loop venues measure and is not measured here",
        "the figures are taken on this host with whatever else is running on it, so they are comparable between the runs of this gate and with TF-3's, and not a claim about an idle machine",
      ],
    });
    t.diagnostic(`TF-5 manifest: ${manifestPath}`);
    // The manifest stays on the runner; the JUnit report is what the workflow uploads, so every
    // fixture's figures travel in it too (node's junit reporter writes a diagnostic into the report).
    for (const row of records) t.diagnostic(`TF-5 row ${row.fixture ?? row.scenario}: ${JSON.stringify(row.summary ?? row.status)}`);
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
    await venue?.close().catch(() => {});
  }
});

/* ---------------------------------------------------------------------------
 * The concurrency rig: the App's own read routes polled from the page, and real
 * file drops at the timeline, both running while a fixture is measured.
 * ------------------------------------------------------------------------- */

/**
 * Start the rig on `page`. Polls are asked from the page itself, through the App's own dev-server
 * proxy, so they take the path a poll the App makes takes. Imports are dispatched with the shared
 * harness's `fileDrop` — the same gesture `scripts/save-loop/drops.mjs` uses. Every failure is counted
 * and kept, so a rig that quietly stopped reads as a stopped rig rather than as clean runs.
 */
function startRig(page, { dropPoint, imageBytes }) {
  const state = {
    polls: 0, pollFailures: 0, pollStatuses: {}, pollLatencyMs: [],
    imports: 0, importFailures: 0, importErrors: [], stopped: false,
  };
  let pollIndex = 0;
  let importIndex = 0;
  const pollTimer = setInterval(() => {
    if (state.stopped) return;
    const path = POLL_PATHS[pollIndex % POLL_PATHS.length];
    pollIndex += 1;
    const startedAt = Date.now();
    page.evaluate(async (url) => {
      const response = await fetch(url, { cache: 'no-store' });
      await response.arrayBuffer();
      return { status: response.status };
    }, path).then((answer) => {
      state.polls += 1;
      state.pollStatuses[answer.status] = (state.pollStatuses[answer.status] ?? 0) + 1;
      state.pollLatencyMs.push(Date.now() - startedAt);
    }).catch(() => {
      state.pollFailures += 1;
      state.pollStatuses.error = (state.pollStatuses.error ?? 0) + 1;
    });
  }, POLL_EVERY_MS);
  const importTimer = setInterval(() => {
    if (state.stopped || !dropPoint) return;
    const name = `tf5-import-${importIndex}.jpg`;
    importIndex += 1;
    fileDrop(page, dropPoint, [{ name, type: mimeForPath(name), bytes: imageBytes }]).then(() => {
      state.imports += 1;
    }).catch((error) => {
      state.importFailures += 1;
      if (state.importErrors.length < 5) state.importErrors.push(String(error.message ?? error));
    });
  }, IMPORT_EVERY_MS);
  return {
    async stop() {
      state.stopped = true;
      clearInterval(pollTimer);
      clearInterval(importTimer);
      // Let the calls already in flight settle before the page moves on.
      await page.waitForTimeout(300).catch(() => {});
      return {
        polls: state.polls,
        pollFailures: state.pollFailures,
        pollStatuses: state.pollStatuses,
        medianPollMs: median(state.pollLatencyMs),
        imports: state.imports,
        importFailures: state.importFailures,
        importErrors: state.importErrors,
      };
    },
  };
}

/** A point on the timeline's last row, where a drop lands clear of the fixture's own clips. */
async function importDropPoint(page) {
  const rowId = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-row-id]')];
    return rows.length ? rows[rows.length - 1].getAttribute('data-row-id') : null;
  });
  if (!rowId) return null;
  const point = await rowPoint(page, rowId);
  return point ? { x: point.x, y: point.y } : null;
}

/* ---------------------------------------------------------------------------
 * Per-fixture measures.
 * ------------------------------------------------------------------------- */

/** The page-clock milliseconds since the last mutation or fetch, and the counts so far. */
function readActivity(page) {
  return page.evaluate(() => ({
    idleMs: performance.now() - window.__tf5Activity.last,
    mutations: window.__tf5Activity.mutations,
    requests: window.__tf5Activity.requests,
  }));
}

/** Watch DOM mutations and every fetch on the page's own clock, so "quiet" is one page reading. */
function startActivity(page) {
  return page.evaluate(() => {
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
    window.__tf5Activity = state;
  });
}

/** One open: navigate fresh, wait until the Render control is usable, then until the editor is quiet. */
async function openFixture(page, editorUrl) {
  await installEditorProfile(page);
  // A page that created a new context is not the foreground tab, and Chromium throttles `rAF` — which
  // the App's clock and its own render loop both run on — so the run is brought to the front first.
  await page.bringToFront();
  const navStartedAt = Date.now();
  await page.goto(editorUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForFunction(() => {
    const runtime = window.__ASTRID_APP_LOCAL_TEST__;
    return Boolean(runtime?.enabled && Array.isArray(runtime.diagnostics?.runtime));
  }, undefined, { timeout: OPEN_TIMEOUT_MS });
  await page.getByRole('button', { name: 'Render', exact: true }).waitFor({ state: 'visible', timeout: OPEN_TIMEOUT_MS });
  const usableAt = Date.now();
  // The App's own clock is recorded from here on, so a seek's arrival is read from the App, not polled.
  await startClockRecorder(page);
  await startActivity(page);
  let activity = await readActivity(page);
  const deadline = Date.now() + OPEN_TIMEOUT_MS;
  while (Date.now() < deadline && activity.idleMs < QUIET_MS) {
    await page.waitForTimeout(50);
    activity = await readActivity(page);
  }
  const timeToQuietMs = Date.now() - usableAt;
  await page.evaluate(() => window.__tf5Activity.stop());
  return { timeToUsableMs: usableAt - navStartedAt, timeToQuietMs, mutations: activity.mutations, requests: activity.requests };
}

/**
 * The App's own history read, timed from the page: the two poll-shaped reads the App's provider makes
 * (`limit=1`, exactly as they were), and then the **whole paginated walk** of both routes that the App
 * does when a timeline's history is opened. The walk is the read Plan 77's 616-clip seed died on
 * (`list_timeline_commits` did not answer within 300 s), so its page count and its total are stated
 * rather than assumed, and the total is checked against the fixture's declared depth.
 */
function readHistory(page, expectedDepth) {
  return page.evaluate(async ({ projectId, timelineSlug, expected }) => {
    const read = async (url) => {
      const startedAt = performance.now();
      const response = await fetch(url, { cache: 'no-store' });
      const body = await response.json();
      return {
        ms: performance.now() - startedAt,
        status: response.status,
        items: Array.isArray(body.items) ? body.items.length : null,
        more: body.next_cursor !== null && body.next_cursor !== undefined,
        head: body.head ?? null,
      };
    };
    const walk = async (collection) => {
      const startedAt = performance.now();
      let cursor = null;
      let items = 0;
      let pages = 0;
      let status = null;
      do {
        const url = `${collection}?limit=100${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`;
        const response = await fetch(url, { cache: 'no-store' });
        status = response.status;
        const body = await response.json();
        items += Array.isArray(body.items) ? body.items.length : 0;
        pages += 1;
        cursor = body.next_cursor ?? null;
      } while (cursor !== null && pages < 100);
      return { ms: performance.now() - startedAt, status, pages, items, cursor, expected };
    };
    const base = `/api/runtime/v1/projects/${projectId}/timelines/${timelineSlug}`;
    return {
      expectedDepth: expected,
      commits: await read(`${base}/commits?limit=1`),
      revisions: await read(`${base}/composition-revisions?limit=1`),
      walk: {
        commits: await walk(`${base}/commits`),
        revisions: await walk(`${base}/composition-revisions`),
      },
    };
  }, { projectId: PROJECT_ID, timelineSlug: TIMELINE_SLUG, expected: expectedDepth });
}

/**
 * Watch the App's own clock (`data-current-time`) on one animation frame loop, recording every
 * transition with the page clock. Started once per run, so a seek's arrival is read from the App's own
 * position rather than from a poll: the figure is input → the App's own clock reaching the target.
 */
function startClockRecorder(page) {
  return page.evaluate((selector) => {
    const marks = [];
    let element = null;
    let last = null;
    const tick = () => {
      // The App lays the timeline out after boot and can replace the surface element, so a captured
      // reference is re-read whenever it goes away — otherwise the recorder stops without saying so.
      if (!element || !element.isConnected) element = document.querySelector(selector);
      const value = Number(element?.getAttribute('data-current-time'));
      if (Number.isFinite(value) && value !== last) {
        marks.push({ t: performance.now(), value });
        last = value;
      }
      window.__tf5Clock.raf = requestAnimationFrame(tick);
    };
    window.__tf5Clock = { marks, raf: 0, startedAt: performance.now() };
    tick();
  }, PREVIEW);
}

/**
 * One ruler seek, in the shape TF-1 and TF-2's seek scenarios use: park on the target (so the point is
 * one the editor has already shown), park away, then take the measured seek and read when the App's own
 * clock arrived. D1's 300 ms is the time for an **already-seen** point, which is what this measures; its
 * 1 s bound is for a point not yet loaded, and this row does not claim that one.
 *
 * The arrival is waited for up to `SEEK_TIMEOUT_MS`, and a seek that never arrives is a **named failure**
 * for that run (with the marks that were recorded beside it) rather than a `null` figure nobody notices.
 */
async function seekTo(page, targetTime) {
  const map = await rulerMap(page);
  await seekByRuler(page, map, targetTime);
  await seekByRuler(page, map, PARK_AWAY_TIME);
  await page.waitForTimeout(250);
  const startedAt = await page.evaluate(() => performance.now());
  await seekByRuler(page, map, targetTime);
  const deadline = Date.now() + SEEK_TIMEOUT_MS;
  let arrival = null;
  for (;;) {
    arrival = await page.evaluate(({ from, target, tolerance }) => (
      window.__tf5Clock.marks.find((mark) => mark.t >= from && Math.abs(mark.value - target) <= tolerance) ?? null
    ), { from: startedAt, target: targetTime, tolerance: 1 / 30 });
    if (arrival || Date.now() >= deadline) break;
    await page.waitForTimeout(50);
  }
  const marks = await page.evaluate((from) => window.__tf5Clock.marks.filter((mark) => mark.t >= from).slice(0, 40), startedAt);
  return {
    targetTime,
    untilSeekMs: arrival ? Math.round(arrival.t - startedAt) : null,
    observedTime: arrival ? arrival.value : null,
    reached: Boolean(arrival),
    waitedMs: SEEK_TIMEOUT_MS,
    marks: arrival ? undefined : marks,
  };
}

/** The App's own verdict on the edit: the save badge and the save bar, when either is on screen. */
function readSaveState(page) {
  return page.evaluate(() => {
    const badge = document.querySelector('[data-timeline-save-status]');
    const bar = document.querySelector('[data-save-bar]');
    return {
      status: badge?.getAttribute('data-timeline-save-status') ?? null,
      bar: bar?.getAttribute('data-save-bar') ?? null,
      barText: bar?.textContent?.slice(0, 160) ?? null,
    };
  });
}

/**
 * One edit, and the bytes the App puts on its own commit route while making it. The App debounces its
 * own durability, so the wait is until the request is on the wire — or `COMMIT_TIMEOUT_MS`, in which case
 * the row says so and carries the App's own save state, which is where a local refusal shows up.
 */
async function editAndMeasureWire(page, clipId, runtime) {
  const before = runtime.entries.length;
  const saveBefore = await readSaveState(page);
  const startedAt = Date.now();
  const gesture = await dragClipBy(page, clipId, { dx: DRAG_PX, steps: 12 });
  let sent = [];
  const deadline = startedAt + COMMIT_TIMEOUT_MS;
  for (;;) {
    sent = runtime.entries
      .slice(before)
      .filter((entry) => entry.method === 'POST' && entry.path.includes('/commit'));
    if (sent.length || Date.now() >= deadline) break;
    await page.waitForTimeout(100);
  }
  const bodies = sent.map((entry) => entry.bodyBytes ?? 0);
  return {
    clipId,
    movedBy: gesture.movedBy,
    commits: sent.length,
    untilCommitMs: sent.length ? Date.now() - startedAt : null,
    commitTimeoutMs: COMMIT_TIMEOUT_MS,
    commitPaths: [...new Set(sent.map((entry) => entry.path))],
    statuses: sent.map((entry) => entry.status),
    wireBytes: bodies.length ? Math.max(...bodies) : 0,
    wireBytesAll: bodies,
    overRuntimeCeiling: bodies.some((bytes) => bytes > TIMELINE_BODY_BYTES),
    saveBefore,
    saveAfter: await readSaveState(page),
  };
}



/** The clip a fixture's edit moves: the scene's own clip when the fixture has one, else the first. */
function editTargetFor(fixture) {
  const scene = fixture.config.clips.find((clip) => clip.id === TF5_SCENE_CLIP_ID);
  return (scene ?? fixture.config.clips[0]).id;
}

/**
 * Drive one fixture: `RUNS` fresh opens, each under the rig, each with the four measures taken. The row
 * is written even when a figure never arrives, so a fixture that could not be opened is reported by
 * name instead of vanishing.
 */
async function driveFixture(t, context, seed, fixture) {
  const row = { fixture: seed, seed, declared: fixture.tf5, kind: 'measure', runs_requested: RUNS, runs_measured: [] };
  for (let run = 0; run < RUNS; run += 1) {
    const reset = await fetch(`${venue.fakeOrigin}/__test/reset`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${venue.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ seed }),
    });
    assert.equal(reset.status, 200, `the venue would not reset to ${seed}: HTTP ${reset.status}`);
    const resetBody = await reset.json();
    assert.equal(resetBody.seed, seed, `the venue reset to a different seed than ${seed}: ${JSON.stringify(resetBody)}`);
    row.epoch = resetBody.epoch;

    const page = await context.newPage();
    try {
      await installRuntimeReadShims(page);
      const runtime = watchRuntimeResponses(page, { bodies: true });
      const opened = await openFixture(page, `${new URL(venue.editorUrl).origin}${EDITOR_PATH}`);
      const history = await readHistory(page, fixture.tf5.historyDepth);
      const seek = await seekTo(page, 3);

      // The rig runs from here to the end of the run's work, so the edit is taken while the venue is
      // being polled and imported into.
      const dropPoint = (await importDropPoint(page)) ?? null;
      const rig = startRig(page, { dropPoint, imageBytes: readFileSync(DROP_ASSET.path) });
      await page.waitForTimeout(1_000);
      const edit = await editAndMeasureWire(page, editTargetFor(fixture), runtime);
      const rigTotals = await rig.stop();

      row.runs_measured.push({ run, ...opened, history, seek, edit, rig: rigTotals });
      t.diagnostic(`TF-5 ${seed} run ${run}: usable ${opened.timeToUsableMs} ms (D1 ${D1.open.usableMs} / TF-3 ${D1.open.tf3UsableMs}), quiet ${opened.timeToQuietMs} ms (D1 ${D1.open.quietMs} / TF-3 ${D1.open.tf3QuietMs}); history poll ${history.commits.items}c/${history.revisions.items}r in ${history.commits.ms.toFixed(1)}/${history.revisions.ms.toFixed(1)} ms, walk ${history.walk.commits.pages}+${history.walk.revisions.pages} pages ${history.walk.commits.items}c/${history.walk.revisions.items}r of ${history.expectedDepth} in ${history.walk.commits.ms.toFixed(1)}+${history.walk.revisions.ms.toFixed(1)} ms; seek ${seek.untilSeekMs} ms reached=${seek.reached}; edit movedBy ${edit.movedBy}, ${edit.commits} commit(s) of ${edit.wireBytes} B (ceiling ${TIMELINE_BODY_BYTES}) after ${edit.untilCommitMs} ms, save ${JSON.stringify(edit.saveBefore.status)}→${JSON.stringify(edit.saveAfter.status)}${edit.saveAfter.bar ? `/${edit.saveAfter.bar}` : ''}; rig ${rigTotals.polls} polls (${rigTotals.pollFailures} failed, median ${rigTotals.medianPollMs} ms), ${rigTotals.imports} imports (${rigTotals.importFailures} failed)`);
      assert.ok(opened.timeToUsableMs > 0, `${seed} run ${run} recorded no usable figure`);
      // A seek that never lands is a named failure for the run, not a missing figure: the App's own
      // clock is the surface under test, and a null here would otherwise read as "no number taken".
      assert.equal(seek.reached, true, `${seed} run ${run}: the App's own clock never reached ${seek.targetTime} s within ${SEEK_TIMEOUT_MS} ms; marks since the seek: ${JSON.stringify(seek.marks)}`);
      // The walk is what the fixture is for at depth: it must read back every declared revision.
      for (const collection of ['commits', 'revisions']) {
        assert.equal(history.walk[collection].items, fixture.tf5.historyDepth, `${seed} run ${run}: the ${collection} walk read ${history.walk[collection].items} of ${fixture.tf5.historyDepth} declared`);
      }
    } finally {
      await page.close().catch(() => {});
    }
  }
  row.summary = summarise(row.runs_measured);
  row.claims = claimsFor(row);
  return row;
}

/** The figures a fixture's runs agree on, and which of D1's times each one meets. */
function summarise(runs) {
  const usable = runs.map((run) => run.timeToUsableMs);
  const quiet = runs.map((run) => run.timeToQuietMs);
  const seeks = runs.map((run) => run.seek.untilSeekMs);
  const wire = runs.map((run) => run.edit.wireBytes);
  const commits = runs.map((run) => run.edit.commits);
  const commitMs = runs.map((run) => run.edit.untilCommitMs).filter((value) => value !== null);
  const walkMs = runs.map((run) => run.history.walk.commits.ms + run.history.walk.revisions.ms);
  const walkPages = runs.map((run) => run.history.walk.commits.pages + run.history.walk.revisions.pages);
  const walkItems = runs.map((run) => run.history.walk.commits.items + run.history.walk.revisions.items);
  return {
    runs: runs.length,
    expectedDepth: runs[0]?.history.expectedDepth ?? null,
    medianUsableMs: median(usable),
    usableSpreadMs: spread(usable),
    medianQuietMs: median(quiet),
    quietSpreadMs: spread(quiet),
    medianSeekMs: median(seeks),
    seeksReached: runs.filter((run) => run.seek.reached).length,
    history: {
      readCommitsMs: median(runs.map((run) => run.history.commits.ms)),
      readRevisionsMs: median(runs.map((run) => run.history.revisions.ms)),
      walkMs: median(walkMs),
      walkPages: median(walkPages),
      walkItems: median(walkItems),
      walkItemsExpected: runs.length ? runs[0].history.expectedDepth * 2 : null,
      walkComplete: runs.every((run) => run.history.walk.commits.items === run.history.expectedDepth
        && run.history.walk.revisions.items === run.history.expectedDepth),
    },
    edit: {
      commits,
      commitsSent: commits.filter((count) => count > 0).length,
      medianUntilCommitMs: commitMs.length ? median(commitMs) : null,
      movedBy: runs.map((run) => run.edit.movedBy),
      medianWireBytes: median(wire),
      maxWireBytes: wire.length ? Math.max(...wire) : null,
      overRuntimeCeiling: runs.map((run) => run.edit.overRuntimeCeiling),
      saveStatusAfter: [...new Set(runs.map((run) => run.edit.saveAfter.status))],
      saveBarAfter: [...new Set(runs.map((run) => run.edit.saveAfter.bar))],
    },
    medianPollMs: median(runs.flatMap((run) => run.rig.medianPollMs === null ? [] : [run.rig.medianPollMs])),
    totalPolls: runs.reduce((total, run) => total + run.rig.polls, 0),
    totalImports: runs.reduce((total, run) => total + run.rig.imports, 0),
    d1: {
      usable: { timeMs: D1.open.usableMs, figureMs: median(usable), met: usable.every((value) => value <= D1.open.usableMs), tf3Ms: D1.open.tf3UsableMs },
      quiet: { timeMs: D1.open.quietMs, figureMs: median(quiet), met: quiet.every((value) => value <= D1.open.quietMs), tf3Ms: D1.open.tf3QuietMs },
      seek: { timeMs: D1.seek.alreadySeenMs, figureMs: median(seeks), met: seeks.every((value) => value <= D1.seek.alreadySeenMs), upperBoundMs: D1.seek.notYetLoadedMs, tf3Ms: D1.seek.tf3RepeatedMs },
    },
  };
}

/** What this fixture's row does and does not claim, written down beside its figures. */
function claimsFor(row) {
  const claims = [];
  const d1 = row.summary.d1;
  claims.push(`open until usable ${d1.usable.figureMs} ms ${d1.usable.met ? 'meets' : 'misses'} D1's ${d1.usable.timeMs} ms (TF-3 ${d1.usable.tf3Ms} ms)`);
  claims.push(`open until quiet ${d1.quiet.figureMs} ms ${d1.quiet.met ? 'meets' : 'misses'} D1's ${d1.quiet.timeMs} ms (TF-3 ${d1.quiet.tf3Ms} ms)`);
  claims.push(`ruler seek ${d1.seek.figureMs} ms ${d1.seek.met ? 'meets' : 'misses'} D1's ${d1.seek.timeMs} ms for an already-seen point (TF-3 ${d1.seek.tf3Ms} ms); D1's ${d1.seek.upperBoundMs} ms bound is for a point not yet loaded, which this seek is not`);
  claims.push(`the App's own history reads answered ${row.summary.history.readCommitsMs} ms (one commit) and ${row.summary.history.readRevisionsMs} ms (one revision) in the median run, and the full walk read ${row.summary.history.walkItemsExpected / 2 === row.summary.expectedDepth ? `${row.summary.history.walkItems} of ${row.summary.history.walkItemsExpected}` : `${row.summary.history.walkItems}`} rows over ${row.summary.history.walkPages} pages in ${row.summary.history.walkMs} ms; D1 sets no time for either`);
  claims.push(`the edit moved its clip ${JSON.stringify(row.summary.edit.movedBy)} px; the App put ${row.summary.edit.commitsSent}/${row.summary.runs} run(s) on its commit route, median ${row.summary.edit.medianUntilCommitMs} ms after the gesture, with a largest body of ${row.summary.edit.maxWireBytes} B (the Runtime's ceiling is ${TIMELINE_BODY_BYTES} B${row.summary.edit.overRuntimeCeiling.some(Boolean) ? ', which this fixture exceeds' : ''}); neither figure is a save latency and D1 sets no time for them`);
  return claims;
}


/* ---------------------------------------------------------------------------
 * WAL backlog and oldest-reader age, on the Runtime's own store.
 * ------------------------------------------------------------------------- */

/** The Runtime pin the App manifest declares: the Runtime users are running, and a release-19 row's own. */
function runtimePin() {
  try {
    const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'public', 'install-manifest.json'), 'utf8'));
    const sha = manifest?.runtime?.sha;
    return /^[0-9a-f]{40}$/.test(String(sha ?? '')) ? sha : null;
  } catch {
    return null;
  }
}

/**
 * The checkout the store measure is taken on, in order of authority: an explicit `TF5_RUNTIME_CHECKOUT`;
 * the App manifest's **pinned** Runtime, fetched read-only at exactly that SHA (the Runtime the release
 * is about, and the one a hosted runner can reach); a local checkout left by another lane
 * (`RUNTIME_CHECKOUTS`); or nothing, which is the **named stand-in**.
 */
async function resolveRuntimeStore() {
  const candidates = [];
  const tried = [];
  const bought = [];
  const usable = (candidate) => existsSync(join(candidate.path, 'runtime_protocol', 'store.py'));
  if (process.env.TF5_RUNTIME_CHECKOUT) {
    candidates.push({ path: process.env.TF5_RUNTIME_CHECKOUT, via: 'TF5_RUNTIME_CHECKOUT' });
  }
  const pin = runtimePin();
  if (pin) {
    const dir = mkdtempSync(join(tmpdir(), `tf5-runtime-${pin.slice(0, 12)}-`));
    bought.push(dir);
    try {
      await execFileAsync('git', ['init', '--quiet', dir], { timeout: 60_000 });
      await execFileAsync('git', ['-C', dir, 'fetch', '--quiet', '--depth=1', RUNTIME_URL, pin], { timeout: 180_000 });
      await execFileAsync('git', ['-C', dir, 'checkout', '--quiet', '--detach', 'FETCH_HEAD'], { timeout: 60_000 });
      candidates.push({ path: dir, via: `pinned ${pin}, fetched read-only`, fetched: true, pin });
    } catch (error) {
      tried.push(`the pinned Runtime ${pin} could not be fetched: ${String(error.message ?? error).split('\n')[0]}`);
    }
  } else {
    tried.push('the App manifest carries no Runtime pin');
  }
  for (const path of RUNTIME_CHECKOUTS) candidates.push({ path, via: 'local checkout' });
  const found = candidates.find(usable);
  if (!found) {
    tried.push(`no candidate carried runtime_protocol/store.py: ${JSON.stringify(candidates.map((candidate) => candidate.path))}`);
  }
  // A fetched checkout is only needed until the probe has read the store; the probe reports its own
  // head, so it is removed afterwards (`release`), never before the read.
  const release = () => {
    if (process.env.TF5_KEEP_RUNTIME_CHECKOUT) return;
    for (const dir of bought) rmSync(dir, { recursive: true, force: true });
  };
  return found ? { ...found, tried, release } : { path: null, via: null, tried, release };
}

/**
 * Run the Runtime-store probe and read its answer back. Where no checkout can be had this is a **named
 * stand-in**: it says what it looked for and what it found, and is **not counted as met**.
 */
async function measureRuntimeStore() {
  const probe = join(REPO_ROOT, 'scripts', 'perf', 'tf5-runtime-store-probe.py');
  const store = await resolveRuntimeStore();
  const base = {
    scenario: 'wal-backlog-and-oldest-reader-age',
    probe,
    venue: { kind: 'astrid-runtime store', checkout: store.path, via: store.via, pin: runtimePin() },
    attempts: store.tried,
    checkoutCandidates: RUNTIME_CHECKOUTS,
    countsAsMet: false,
    d1: null,
    note: 'WAL backlog and oldest-reader age are store properties; D1 sets no time for them',
  };
  try {
    if (!store.path) {
      return { ...base, status: 'unavailable', reason: `no astrid-runtime checkout carries runtime_protocol/store.py; ${store.tried.join('; ')}` };
    }
    const { stdout } = await execFileAsync('python3', [probe, '--checkout', store.path], { timeout: 300_000, maxBuffer: 8 * 1024 * 1024 });
    const answer = JSON.parse(stdout);
    return { ...base, ...answer, venue: { ...answer.venue, via: store.via, pin: runtimePin() }, countsAsMet: answer.status === 'measured' };
  } catch (error) {
    return { ...base, status: 'unavailable', reason: `the probe did not run: ${error.message}` };
  } finally {
    store.release();
  }
}
