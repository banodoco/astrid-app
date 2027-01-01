/*
 * Plan 86 / TF-2 "The other scenarios" — adding a file: until it appears, and
 * until its thumbnail and waveform show. Focused proof.
 *
 * The gesture is Plan 77's own file drop, reused: `fileDrop` dispatches one real
 * DataTransfer through dragenter → dragover → drop, the way
 * `scripts/save-loop/drops.mjs`'s `dispatchFileDrop` does. A dropped image (its
 * thumbnail) and a dropped audio file (its waveform) are added to a fresh empty
 * row of the small control (the seeded demo timeline), over the same venue as
 * TF-1/TF-2.1/TF-2.2 (the App's dev server plus the fake Runtime).
 *
 * Three measures, all on the control and all from the App's own DOM:
 *   - until it appears: the drop → a new clip id on the timeline;
 *   - until its thumbnail shows: the dropped image's `<img data-loaded>` inside
 *     its own clip (`ClipAction.tsx:635-651`), set on the image's load event;
 *   - until its waveform shows: the dropped audio's
 *     `[data-testid="timeline-audio-waveform"]` (`WaveformOverlay.tsx:39`).
 *
 * Falsifiability, in TF-2.1's style: the drop is shown to add clips that were not
 * there before, and a run that does NOT drop reads no new clips at all — the
 * figure cannot come from a build that ignored the drop.
 *
 * CONDITIONAL, like `export`. A landed drop needs the Runtime to serve the
 * dropped file's own bytes. This venue's Runtime does not: the fake Runtime has
 * no media route, and its fallback answers the App's own
 * `GET /v1/projects/demo-project-id/media-selection` with HTTP 404 `not_found`
 * (`src/test/fakeRuntimeRouter.ts`: "It serves no timeline document"; its last
 * line is `No fake route for ${url.pathname}`). The App then shows its own
 * `uploading-*` placeholder with no thumbnail and no waveform. When the venue
 * refuses that route — asked directly, at run time — the run is RECORDED as the
 * named stand-in the card allows, quoting the refusal; on a venue that serves it
 * the same file runs as a real measure and its assertions are unchanged.
 *
 * Run alone on GitHub-hosted ubuntu-24.04 by `.github/workflows/focused-proof.yml`
 * as `node --test --reporter=junit scripts/perf/tf2-add-file.test.mjs`.
 *
 * Measuring half: this file changes measuring tools only, never the product, and
 * never an existing test's assertions.
 */
import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { declaredSkipIf } from '../quality/declared-skip.mjs';
import {
  ADD_VIDEO_ROW, beginInput, clipIds, fileDrop, isRefused, median, openVenue, pollUntil,
  probeMediaSelectionRoute, REPO_ROOT, spread, undo, writeManifest,
} from './tf2-harness.mjs';
import { scenarioEntry } from './tf2-scenarios.mjs';

/** The seeded image the drop carries; the App decodes it, so its bytes must be a real JPEG. */
const IMAGE_FILE = { name: 'tf2-drop.jpg', type: 'image/jpeg', path: join(REPO_ROOT, 'public', 'example-image1.jpg') };
/** The seeded audio the drop carries; the App decodes it for the waveform. */
const AUDIO_FILE = { name: 'tf2-drop.wav', type: 'audio/wav', path: join(REPO_ROOT, 'public', 'audio-reactive-colour-tone.wav') };
/** The five measured runs. */
const RUNS = Number(process.env.TF2_ADD_RUNS ?? 5);
/** How long a drop's three arrivals may take before the run fails. */
const ARRIVE_TIMEOUT_MS = Number(process.env.TF2_ADD_TIMEOUT_MS ?? 30_000);
/** The poll cadence for all three arrivals; each figure is an upper bound at this granularity. */
const POLL_MS = Number(process.env.TF2_ADD_POLL_MS ?? 50);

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

/** The centre of the last (bottom-most) timeline row, scrolled into view, or null. */
function lastRowPoint(page) {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-row-id]')];
    const row = rows[rows.length - 1];
    if (!row) return null;
    row.scrollIntoView({ block: 'center', inline: 'nearest' });
    const rect = row.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return { x: rect.left + rect.width * 0.5, y: rect.top + rect.height / 2 };
  });
}

/** The clips whose subtree carries a decoded thumbnail / a waveform, among `before`-excluded ids. */
function newClipState(page, before) {
  return page.evaluate((known) => {
    const clipFor = (id) => `.clip-action[data-clip-id="${String(id).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"]`;
    const ids = [...new Set([...document.querySelectorAll('.clip-action[data-clip-id]')]
      .map((element) => element.getAttribute('data-clip-id')).filter(Boolean))];
    const added = ids.filter((id) => !known.includes(id));
    const withThumb = added.filter((id) => document.querySelector(`${clipFor(id)} img[data-loaded]`) !== null);
    const withWave = added.filter((id) => document.querySelector(`${clipFor(id)} [data-testid="timeline-audio-waveform"]`) !== null);
    return { added, withThumb, withWave };
  }, before);
}

/** One run: add a fresh row, drop the image and audio, and time all three arrivals. */
async function measureAdd(page) {
  const before = await clipIds(page);
  const point = await lastRowPoint(page);
  if (!point) throw new Error('no timeline row to drop onto');
  const files = [IMAGE_FILE, AUDIO_FILE].map((file) => ({ name: file.name, type: file.type, bytes: readFileSync(file.path) }));

  const inputStartedAt = await beginInput(page);
  await fileDrop(page, point, files);

  const appeared = await pollUntil(
    () => newClipState(page, before),
    (state) => state.added.length >= 2,
    { timeoutMs: ARRIVE_TIMEOUT_MS, pollMs: POLL_MS },
  );
  const untilAppearsMs = await page.evaluate((startedAt) => performance.now() - startedAt, inputStartedAt);

  const thumb = await pollUntil(
    () => newClipState(page, before),
    (state) => state.withThumb.length >= 1,
    { timeoutMs: ARRIVE_TIMEOUT_MS, pollMs: POLL_MS },
  );
  const untilThumbnailMs = await page.evaluate((startedAt) => performance.now() - startedAt, inputStartedAt);

  const wave = await pollUntil(
    () => newClipState(page, before),
    (state) => state.withWave.length >= 1,
    { timeoutMs: ARRIVE_TIMEOUT_MS, pollMs: POLL_MS },
  );
  const untilWaveformMs = await page.evaluate((startedAt) => performance.now() - startedAt, inputStartedAt);

  return {
    beforeIds: before,
    addedIds: appeared.added,
    untilAppearsMs,
    thumbnailClipIds: thumb.withThumb,
    untilThumbnailMs,
    waveformClipIds: wave.withWave,
    untilWaveformMs,
  };
}

/** Undo the drop's clips so the next run starts from the pristine control. */
async function removeAdded(page, added) {
  for (let step = 0; step < added.length + 1; step += 1) {
    const current = await clipIds(page);
    if (added.every((id) => !current.includes(id))) return true;
    await undo(page);
    await page.waitForTimeout(250);
  }
  const finalIds = await clipIds(page);
  return added.every((id) => !finalIds.includes(id));
}

test('TF-2 add-file: until it appears, until its thumbnail and waveform show, with the no-drop control', { timeout: 3_600_000 }, async (t) => {
  if (bootError) {
    if (declaredSkipIf(t, 'perf-editor-venue-unavailable')) return;
    throw bootError;
  }
  const { page } = venue;
  const entry = scenarioEntry('add-file');
  const records = [];
  const controlResults = {};
  const limitations = [
    'each arrival is measured from the drop, on the page clock, and is an upper bound at the poll cadence (50 ms)',
    'the drop carries one JPEG (public/example-image1.jpg) and one WAV (public/audio-reactive-colour-tone.wav); the App decodes both, so a codec the bundled Chromium lacks would show as a timeout, not a number',
    'the control is the seeded demo timeline; a fresh empty row is added (the toolbar\'s + Video) so the drop lands clear of the seeded clips, and the drop is undone between runs',
    'the thumbnail figure is the dropped image\'s own load event (`img[data-loaded]`); the waveform figure is the audio\'s rendered overlay — neither is a paint time',
    'the compiled editor and the heavy project are not exercised by this venue (TF-0/TF-3); this is the development server on the control',
  ];

  /** The venue's answer on the App's media route, and which half of the card this run is. */
  let mediaRoute = null;
  let standIn = false;

  try {
    await page.locator(ADD_VIDEO_ROW).first().click();
    await page.waitForTimeout(300);

    // Asked at run time, of the venue itself: can it serve a dropped file's bytes?
    mediaRoute = await probeMediaSelectionRoute(venue.env);
    standIn = isRefused(mediaRoute);

    await t.test('five runs of a drop: until it appears, thumbnail, waveform', async () => {
      for (let run = 0; run < RUNS; run += 1) {
        const since = venue.runtime.entries.length;
        const record = await measureAdd(page);
        record.run = run;
        record.kind = standIn ? 'stand-in' : 'measure';
        record.venueRefusals = venue.runtime.entries.slice(since).filter((entryRow) => entryRow.status >= 400);
        record.removed = await removeAdded(page, record.addedIds);
        records.push(record);
      }
    });


    await t.test('control: a run with no drop adds no clips', async () => {
      const before = await clipIds(page);
      const point = await lastRowPoint(page);
      void point;
      await page.waitForTimeout(1_000);
      const after = await clipIds(page);
      controlResults.noDrop = { before, after };
      assert.deepEqual([...after].sort(), [...before].sort(), 'without a drop the timeline must keep exactly its clips');
    });
  } finally {
    const ranAs = records.length > 0 && records.every((record) => record.kind === 'stand-in') ? 'stand-in' : 'measure';
    const appears = records.map((record) => record.untilAppearsMs);
    const thumbs = records.map((record) => record.untilThumbnailMs);
    const waves = records.map((record) => record.untilWaveformMs);
    const summary = {
      medianAppearsMs: median(appears),
      appearsSpreadMs: spread(appears),
      medianThumbnailMs: ranAs === 'stand-in' ? null : median(thumbs),
      thumbnailSpreadMs: ranAs === 'stand-in' ? null : spread(thumbs),
      medianWaveformMs: ranAs === 'stand-in' ? null : median(waves),
      waveformSpreadMs: ranAs === 'stand-in' ? null : spread(waves),
    };
    if (ranAs === 'stand-in') {
      summary.note = 'stand-in: the thumbnail/waveform figures are the poll ceiling (ARRIVE_TIMEOUT_MS), not arrival times; even "until it appears" times the App\'s own optimistic uploading-* placeholder';
      summary.pollCeilingMs = ARRIVE_TIMEOUT_MS;
    }
    const manifestPath = await writeManifest('tf2-add-file.json', {
      card: 'TF-2 add-file',
      scenario: entry,
      kind: entry.kind,
      ranAs,
      measures: entry.measures,
      standInFor: ranAs === 'stand-in' ? entry.standInFor : undefined,
      venueProbe: { mediaSelection: mediaRoute },
      venue: 'GitHub-hosted ubuntu-24.04 (focused-proof.yml)',
      control: { project: 'demo-project-id', timeline: 'demo-timeline', image: IMAGE_FILE.name, audio: AUDIO_FILE.name },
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
    t.diagnostic(`TF-2 add-file ${ranAs}: until it appears ${JSON.stringify(appears)} ms (median ${summary.medianAppearsMs}, spread ${summary.appearsSpreadMs}); thumbnail ${JSON.stringify(thumbs)} ms (median ${summary.medianThumbnailMs}); waveform ${JSON.stringify(waves)} ms (median ${summary.medianWaveformMs}); venue media probe HTTP ${mediaRoute?.status ?? 'none'}; controls ${JSON.stringify(controlResults)}`);

    assert.equal(records.length, RUNS, `expected ${RUNS} measured adds, got ${records.length}`);
    const noAppear = records.filter((record) => !(record.addedIds.length >= 2));
    assert.equal(noAppear.length, 0, `${noAppear.length} drop(s) did not add both clips: ${JSON.stringify(noAppear.map((record) => record.addedIds))}`);

    if (ranAs === 'measure') {
      // The venue serves the media route: this must be a real thumbnail/waveform measure.
      const noThumb = records.filter((record) => !(record.thumbnailClipIds.length >= 1));
      assert.equal(noThumb.length, 0, `${noThumb.length} drop(s) never showed the image thumbnail`);
      const noWave = records.filter((record) => !(record.waveformClipIds.length >= 1));
      assert.equal(noWave.length, 0, `${noWave.length} drop(s) never showed the audio waveform`);
    } else {
      // Recorded stand-in: the venue's own refusal must be quoted, and no run may
      // claim an arrival — a thumbnail here would contradict the refusal above.
      assert.ok(isRefused(mediaRoute), `the stand-in must quote the venue refusing ${mediaRoute.path}: ${JSON.stringify(mediaRoute)}`);
      assert.ok(mediaRoute.detail && mediaRoute.detail.length > 0, `the refusal must carry the Runtime's own message: ${JSON.stringify(mediaRoute)}`);
      const arrived = records.filter((record) => record.thumbnailClipIds.length > 0 || record.waveformClipIds.length > 0);
      assert.equal(arrived.length, 0, `${arrived.length} drop(s) showed a thumbnail/waveform although the venue refuses ${mediaRoute.path} with HTTP ${mediaRoute.status}: this venue cannot be both`);
    }
  }
});
