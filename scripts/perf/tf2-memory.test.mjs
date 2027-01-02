/*
 * Plan 86 / TF-2 "The other scenarios" — ten minutes of editing: memory.
 * Focused proof.
 *
 * One sustained edit loop on the small control (the seeded demo timeline) over
 * the same venue as TF-1/TF-2.1/TF-2.2 (the App's dev server plus the fake
 * Runtime). The loop is Plan 77's own clip drag, reused (`dragClipBy`), carried
 * back and forth so the timeline ends each iteration where it began while the
 * editor keeps committing and the history keeps growing — an honest stand-in for
 * ten minutes of editing, as the card names it.
 *
 * The figure is the JS heap over time, read from Chrome DevTools Protocol
 * (`Performance.getMetrics`' `JSHeapUsedSize`) with a forced GC
 * (`HeapProfiler.collectGarbage`) before every sample, so the number is retained
 * heap, not garbage awaiting collection. It is sampled every `TF2_MEMORY_SAMPLE_MS`
 * (default 30 000 ms) for `TF2_MEMORY_EDIT_MS` (default 600 000 ms = ten minutes),
 * and the growth is reported as a least-squares slope (MB per minute) over the
 * samples after a warm-up, plus the first-to-last growth.
 *
 * Memory is the card's single sustained run, not five short ones: the "stable
 * result" it reports is the slope across the run's own samples, and the manifest
 * says so. The bound the proof asserts is `TF2_MEMORY_MAX_MB_PER_MIN` (default
 * 8), a stated measuring choice, not an app contract.
 *
 * Run alone on GitHub-hosted ubuntu-24.04 by `.github/workflows/focused-proof.yml`
 * as `node --test --reporter=junit scripts/perf/tf2-memory.test.mjs`.
 *
 * Measuring half: this file changes measuring tools only, never the product, and
 * never an existing test's assertions.
 */
import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { declaredSkipIf } from '../quality/declared-skip.mjs';
import {
  dragClipBy, median, openVenue, performanceMetric, seekByRuler,
  rulerMap, writeManifest,
} from './tf2-harness.mjs';
import { scenarioEntry } from './tf2-scenarios.mjs';

/** The clip the edit loop drags. */
const EDIT_CLIP = process.env.TF2_MEMORY_CLIP ?? 'clip-hero';
/** How far (CSS px) each half of the loop carries the clip. */
const DRAG_PX = Number(process.env.TF2_MEMORY_DRAG_PX ?? 40);
/** The sustained loop's length (the card's ten minutes). */
const EDIT_MS = Number(process.env.TF2_MEMORY_EDIT_MS ?? 600_000);
/** How often the heap is sampled (with a forced GC). */
const SAMPLE_MS = Number(process.env.TF2_MEMORY_SAMPLE_MS ?? 30_000);
/** How many leading samples are warm-up and excluded from the slope. */
const WARMUP_SAMPLES = Number(process.env.TF2_MEMORY_WARMUP_SAMPLES ?? 2);
/** The stated bound on retained-heap growth, in MB per minute, after warm-up. */
const MAX_MB_PER_MIN = Number(process.env.TF2_MEMORY_MAX_MB_PER_MIN ?? 8);
const MB = 1024 * 1024;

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

/** The heap used, in bytes, after a forced GC. */
async function sampleHeap(cdp) {
  await cdp.send('HeapProfiler.collectGarbage');
  return performanceMetric(cdp, 'JSHeapUsedSize');
}

/**
 * One net-zero edit: carry the clip out and back by the movement the App's own
 * DOM shows, so the control ends where the iteration began even if the App
 * clamps a gesture. The venue's Runtime refuses every commit, so the editor's
 * own undo is a no-op here and cannot be the way back.
 */
async function oneEdit(page) {
  const out = await dragClipBy(page, EDIT_CLIP, { dx: DRAG_PX, steps: 4 });
  if (out.movedBy === null) return false;
  await dragClipBy(page, EDIT_CLIP, { dx: -out.movedBy, steps: 4 });
  return true;
}

/** Least-squares slope of `points` (`{ x, y }`) as y units per x unit; null when there are too few. */
function slope(points) {
  if (points.length < 2) return null;
  const n = points.length;
  const sumX = points.reduce((sum, point) => sum + point.x, 0);
  const sumY = points.reduce((sum, point) => sum + point.y, 0);
  const sumXY = points.reduce((sum, point) => sum + point.x * point.y, 0);
  const sumXX = points.reduce((sum, point) => sum + point.x * point.x, 0);
  const denom = n * sumXX - sumX * sumX;
  if (denom === 0) return null;
  return (n * sumXY - sumX * sumY) / denom;
}

test('TF-2 memory: heap over ten minutes of an edit loop, sampled with forced GC', { timeout: 3_600_000 }, async (t) => {
  if (bootError) {
    if (declaredSkipIf(t, 'perf-editor-venue-unavailable')) return;
    throw bootError;
  }
  const { page, context } = venue;
  const entry = scenarioEntry('memory');
  const cdp = await context.newCDPSession(page);
  const limitations = [
    'memory is the card\'s single sustained run, not five short ones; the "stable result" is the slope across the run\'s own samples, and this manifest says so',
    'the figure is JSHeapUsedSize after a forced GC (HeapProfiler.collectGarbage), so it is retained heap, not garbage awaiting collection',
    'the edit loop is a net-zero clip drag carried out and back; it keeps the editor committing and the history growing without changing the control',
    `the bound asserted (${MAX_MB_PER_MIN} MB/min after ${WARMUP_SAMPLES} warm-up samples) is a stated measuring choice, not an app contract`,
    'the compiled editor and the heavy project are not exercised by this venue (TF-0/TF-3); this is the development server on the control',
  ];

  const samples = [];
  let edits = 0;
  try {
    await cdp.send('Performance.enable');
    await cdp.send('HeapProfiler.enable');
    await seekByRuler(page, await rulerMap(page), 1.0);
    await page.waitForTimeout(500);

    const start = Date.now();
    let nextSampleAt = start;
    samples.push({ ms: 0, heapBytes: await sampleHeap(cdp), edits });
    nextSampleAt = start + SAMPLE_MS;
    while (Date.now() - start < EDIT_MS) {
      if (await oneEdit(page)) edits += 1;
      if (Date.now() >= nextSampleAt) {
        samples.push({ ms: Date.now() - start, heapBytes: await sampleHeap(cdp), edits });
        nextSampleAt = Date.now() + SAMPLE_MS;
      }
    }
    samples.push({ ms: Date.now() - start, heapBytes: await sampleHeap(cdp), edits });
  } finally {
    const measured = samples.slice(WARMUP_SAMPLES);
    const points = measured.map((sample) => ({ x: sample.ms / 60_000, y: sample.heapBytes / MB }));
    const heapSlopeMbPerMin = slope(points);
    const first = measured[0]?.heapBytes ?? samples[0]?.heapBytes ?? null;
    const last = measured[measured.length - 1]?.heapBytes ?? null;
    const growthMb = first !== null && last !== null ? Number(((last - first) / MB).toFixed(2)) : null;
    const heaps = samples.map((sample) => sample.heapBytes / MB);
    const summary = {
      samples: samples.length,
      edits,
      heapSlopeMbPerMin: heapSlopeMbPerMin === null ? null : Number(heapSlopeMbPerMin.toFixed(3)),
      growthMb,
      minHeapMb: heaps.length ? Number(Math.min(...heaps).toFixed(2)) : null,
      medianHeapMb: median(heaps),
      maxHeapMb: heaps.length ? Number(Math.max(...heaps).toFixed(2)) : null,
    };
    const manifestPath = await writeManifest('tf2-memory.json', {
      card: 'TF-2 memory',
      scenario: entry,
      kind: entry.kind,
      measures: entry.measures,
      venue: 'GitHub-hosted ubuntu-24.04 (focused-proof.yml)',
      control: { project: 'demo-project-id', timeline: 'demo-timeline', clip: EDIT_CLIP, dragPx: DRAG_PX },
      editMs: EDIT_MS,
      sampleMs: SAMPLE_MS,
      warmupSamples: WARMUP_SAMPLES,
      maxMbPerMin: MAX_MB_PER_MIN,
      samples: samples.map((sample) => ({ ms: sample.ms, heapMb: Number((sample.heapBytes / MB).toFixed(2)), edits: sample.edits })),
      summary,
      limitations,
    });
    t.diagnostic(`manifest written to ${manifestPath}`);
    // The manifest stays on the runner; the JUnit report is what the workflow
    // uploads, so the figures travel in it too (node's junit reporter writes a
    // diagnostic as a comment into the report it leaves behind).
    t.diagnostic(`TF-2 memory: ${summary.samples} samples, ${summary.edits} edits over ${EDIT_MS} ms; net heap growth ${summary.growthMb} MB, slope ${summary.heapSlopeMbPerMin} MB/min against the ${MAX_MB_PER_MIN} MB/min bound; heap MB min/median/max ${summary.minHeapMb}/${summary.medianHeapMb}/${summary.maxHeapMb}`);

    assert.ok(samples.length >= WARMUP_SAMPLES + 2, `memory run collected too few samples: ${samples.length}`);
    assert.ok(edits > 0, `the edit loop performed no edits over ${EDIT_MS} ms`);
    assert.ok(growthMb !== null, 'the memory run recorded no heap growth');
    assert.ok(
      heapSlopeMbPerMin !== null && heapSlopeMbPerMin <= MAX_MB_PER_MIN,
      `retained heap must not keep growing past ${MAX_MB_PER_MIN} MB/min: slope=${heapSlopeMbPerMin} MB/min over ${measured.length} samples (growth=${growthMb} MB)`,
    );
  }
});
