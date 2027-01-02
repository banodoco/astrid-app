/*
 * Plan 86 / TF-4.4 follow-up — the measuring half's own cost, and the proof that
 * cutting it did not buy the reduction with falsifiability.
 *
 * The Lead ruling `R19-TI-86-TF44-PROBE-VENUE` (banodoco/astrid-dev#4076,
 * comment 8262118080) authorised one bounded `$0` probe-cost reduction before
 * TF-5, on the honest finding that the seek probe paid ~631 ms per capture and
 * that its own noise control read 1178 ms / 1702 ms against D1's 300 ms budget.
 *
 * The reduction, in `playhead-seek-probe.mjs`: `matchPixels` now polls with
 * `bitmapRmse` — the preview's own bitmap compared against an independently
 * decoded reference picture inside the page — instead of taking a full-page PNG
 * capture, decoding it and the reference through two `ffmpeg` spawns and writing
 * a file, on every poll. The reference picture is decoded once per page; the
 * capture the probe has always taken is still taken, once, to confirm a match,
 * and a second bitmap read after it must still match.
 *
 * What this file proves, on the same CPU-only venue (`$0`, no GPU, no network):
 *   - cost: the per-poll read is a small fraction of the per-capture cost it
 *     replaces, measured on the same frame, in the same run, so the comparison
 *     is one host against itself;
 *   - falsifiability, unchanged: the reader still separates the frame that is
 *     shown from a wrong reference picture and from a stale frame, and the
 *     screenshot capture agrees with it on every verdict;
 *   - noise: two unchanged seeks read the same inside D1's 300 ms budget, five
 *     times, with the floor and the spread reported as they came out.
 *
 * Run alone on GitHub-hosted ubuntu-24.04 by `.github/workflows/focused-proof.yml`
 * as `node --test --reporter=junit scripts/perf/tf44-probe-cost.test.mjs`.
 *
 * Measuring half: this file and `playhead-seek-probe.mjs` change measuring tools
 * only, never the product, and never an existing test's assertions.
 */
import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { join } from 'node:path';
import { declaredSkipIf } from '../quality/declared-skip.mjs';
import {
  FPS, MEDIA_SELECTOR, median, makeArtifactsDir, makeReference, openVenue,
  rmse, rulerMap, seekByRuler, spread, writeManifest, REPO_ROOT,
} from './tf2-harness.mjs';
import { bitmapRmse, bitmapSize, installReference, probeSeek } from './playhead-seek-probe.mjs';

const IMAGE_THRESHOLD = Number(process.env.TF44_IMAGE_RMSE_THRESHOLD ?? 0.25);
/** How many unchanged-seek pairs are run; the ruling asks for five. */
const RUNS = Number(process.env.TF44_RUNS ?? 5);
/** How many reads each cost sample takes, so a single slow read cannot set the figure. */
const CAPTURES = Number(process.env.TF44_CAPTURES ?? 10);
/**
 * D1's budget, in ms. The two unchanged runs of one pair must read inside it, or
 * a 300 ms seek cannot be told from this host's noise — which is the finding the
 * ruling was written on.
 */
const NOISE_BUDGET_MS = Number(process.env.TF44_NOISE_BUDGET_MS ?? 300);
/** The control timeline's two image clips, and the frame inside each that is not a no-op for the other. */
const HERO_TIME = 1.0;
const DETAIL_TIME = 7.0;

/** Wall-clock milliseconds, taken around one awaited read. */
async function timed(read) {
  const startedAt = performance.now();
  const value = await read();
  return { ms: performance.now() - startedAt, value };
}

/** The median and spread of a run of samples, rounded to 0.1 ms. */
function summarise(samples) {
  return { samples: samples.map((value) => Number(value.toFixed(1))), medianMs: median(samples), spreadMs: spread(samples) };
}

let venue = null;
let bootError = null;
let artifactsDir = null;
let references = null;

before(async () => {
  try {
    artifactsDir = await makeArtifactsDir('tf44-probe-cost-');
    venue = await openVenue();
    references = {
      hero: await makeReference('ffmpeg', join(REPO_ROOT, 'public', 'example-image1.jpg'), join(artifactsDir, 'reference-example-image1.png')),
      detail: await makeReference('ffmpeg', join(REPO_ROOT, 'public', 'example-image2.jpg'), join(artifactsDir, 'reference-example-image2.png')),
    };
  } catch (error) {
    bootError = error;
  }
});

after(async () => {
  await venue?.close().catch(() => {});
});

test('TF-4.4 probe cost: a bitmap poll replaces the per-capture screenshot, and the reference-picture check still rejects a wrong or stale frame', { timeout: 3_600_000 }, async (t) => {
  if (bootError) {
    if (declaredSkipIf(t, 'perf-editor-venue-unavailable')) return;
    throw bootError;
  }
  const { page } = venue;
  const media = page.locator(MEDIA_SELECTOR).first();
  const cost = {};
  const falsifiability = {};
  const noise = [];
  const limitations = [
    'the venue is the App\'s development server plus the fake Runtime on a CPU-only host ($0, no GPU, no network); it is not the compiled editor',
    'the probes here run under the dispatch single-runner lock, so a figure read here is not a figure read on a contended host',
    'inputToPixelMatchMs is stamped on the page clock at the bitmap read that matched; screenshotConfirmedMs records the capture that then agreed with it, so the capture\'s own cost is visible and is not counted into the figure',
    'the capture is still taken once per matched seek, so the wall-clock cost of a seek is the bitmap polls plus one capture, while the reported figure is the bitmap poll',
    'the probe\'s seek keeps its own 350 ms settle (the source probe\'s cadence), which is in every figure and is not part of the capture cost this change reduces',
  ];

  try {
    await t.test('cost: a poll is a bitmap read, not a capture', async () => {
      await seekByRuler(page, await rulerMap(page), HERO_TIME);
      const size = await bitmapSize(page, MEDIA_SELECTOR);
      await installReference(page, { referenceImage: references.hero, id: `${references.hero}@${size.width}x${size.height}`, width: size.width, height: size.height });
      cost.frame = size;

      // The read the probe now polls with, and the capture it used to pay for on
      // every poll — the element screenshot, the two `ffmpeg` decodes and the byte
      // loop `rmse` runs over them — both read against the picture the editor is
      // showing, so the two samples differ only in how the frame is read.
      const bitmap = [];
      const capture = [];
      for (let i = 0; i < CAPTURES; i += 1) {
        bitmap.push((await timed(() => bitmapRmse(page, { id: `${references.hero}@${size.width}x${size.height}` }))).ms);
        capture.push((await timed(async () => {
          const path = join(artifactsDir, `cost-${i}.png`);
          await media.screenshot({ path, animations: 'disabled' });
          return rmse('ffmpeg', path, references.hero);
        })).ms);
      }
      cost.bitmapPoll = summarise(bitmap);
      cost.fullCapture = summarise(capture);
      cost.reductionFactor = Number((cost.fullCapture.medianMs / cost.bitmapPoll.medianMs).toFixed(1));

      assert.ok(
        cost.bitmapPoll.medianMs * 4 <= cost.fullCapture.medianMs,
        `a bitmap poll must cost at most a quarter of the capture it replaces: bitmap=${cost.bitmapPoll.medianMs} ms, capture=${cost.fullCapture.medianMs} ms`,
      );
    });

    await t.test('falsifiability: a wrong reference and a stale frame are both rejected, and the capture agrees', async () => {
      const size = await bitmapSize(page, MEDIA_SELECTOR);
      const idOf = async (referencePath) => {
        const id = `${referencePath}@${size.width}x${size.height}`;
        await installReference(page, { referenceImage: referencePath, id, width: size.width, height: size.height });
        return id;
      };
      const heroId = await idOf(references.hero);
      const detailId = await idOf(references.detail);

      // The frame the editor shows, read both ways.
      await seekByRuler(page, await rulerMap(page), HERO_TIME);
      const shot = join(artifactsDir, 'falsifiability-hero.png');
      await media.screenshot({ path: shot, animations: 'disabled' });
      falsifiability.hero = {
        time: HERO_TIME,
        bitmapAgainstShown: await bitmapRmse(page, { id: heroId }),
        bitmapAgainstWrong: await bitmapRmse(page, { id: detailId }),
        screenshotAgainstShown: await rmse('ffmpeg', shot, references.hero),
        screenshotAgainstWrong: await rmse('ffmpeg', shot, references.detail),
      };

      // A frame the editor has left behind: the reader is asked for the picture
      // the previous position showed, which is what a stale preview would draw.
      await seekByRuler(page, await rulerMap(page), DETAIL_TIME);
      falsifiability.stale = {
        time: DETAIL_TIME,
        bitmapAgainstHero: await bitmapRmse(page, { id: heroId }),
        bitmapAgainstDetail: await bitmapRmse(page, { id: detailId }),
      };

      const { hero, stale } = falsifiability;
      assert.ok(hero.bitmapAgainstShown < IMAGE_THRESHOLD, `the shown frame must match its own reference: ${hero.bitmapAgainstShown}`);
      assert.ok(hero.bitmapAgainstWrong >= IMAGE_THRESHOLD, `a wrong reference must be rejected by the bitmap reader: ${hero.bitmapAgainstWrong}`);
      assert.ok(hero.screenshotAgainstShown < IMAGE_THRESHOLD, `the shown frame must match its own reference through the capture too: ${hero.screenshotAgainstShown}`);
      assert.ok(hero.screenshotAgainstWrong >= IMAGE_THRESHOLD, `a wrong reference must be rejected by the capture too: ${hero.screenshotAgainstWrong}`);
      assert.ok(stale.bitmapAgainstHero >= IMAGE_THRESHOLD, `a frame the editor has left behind must not read as the hero: ${stale.bitmapAgainstHero}`);
      assert.ok(stale.bitmapAgainstDetail < IMAGE_THRESHOLD, `the frame the editor moved to must match its own reference: ${stale.bitmapAgainstDetail}`);
      assert.equal(
        hero.bitmapAgainstShown < IMAGE_THRESHOLD,
        hero.screenshotAgainstShown < IMAGE_THRESHOLD,
        `the bitmap reader and the capture must agree on the shown frame: bitmap=${hero.bitmapAgainstShown}, capture=${hero.screenshotAgainstShown}`,
      );
      assert.equal(
        hero.bitmapAgainstWrong >= IMAGE_THRESHOLD,
        hero.screenshotAgainstWrong >= IMAGE_THRESHOLD,
        `the bitmap reader and the capture must agree on the wrong reference: bitmap=${hero.bitmapAgainstWrong}, capture=${hero.screenshotAgainstWrong}`,
      );
    });

    await t.test(`noise control: ${RUNS} unchanged pairs read the same inside D1's ${NOISE_BUDGET_MS} ms`, async () => {
      for (let run = 0; run < RUNS; run += 1) {
        await seekByRuler(page, await rulerMap(page), DETAIL_TIME);
        const a = await probeSeek(page, {
          targetTime: HERO_TIME, referencePath: references.hero, wrongReferencePath: references.detail,
          label: `noise-a-${run}`, threshold: IMAGE_THRESHOLD, artifactsDir,
        });
        await seekByRuler(page, await rulerMap(page), DETAIL_TIME);
        const b = await probeSeek(page, {
          targetTime: HERO_TIME, referencePath: references.hero, wrongReferencePath: references.detail,
          label: `noise-b-${run}`, threshold: IMAGE_THRESHOLD, artifactsDir,
        });
        assert.equal(a.matched, true, `unchanged run A did not show the right frame: ${JSON.stringify(a)}`);
        assert.equal(b.matched, true, `unchanged run B did not show the right frame: ${JSON.stringify(b)}`);
        assert.equal(Math.round(a.observedTime * FPS), Math.round(b.observedTime * FPS), 'two unchanged runs must land on the same frame');
        assert.ok(a.wrongRmse === null || a.wrongRmse > a.rmse, `run A did not reject the wrong reference: ${JSON.stringify(a)}`);
        assert.ok(b.wrongRmse === null || b.wrongRmse > b.rmse, `run B did not reject the wrong reference: ${JSON.stringify(b)}`);
        noise.push({
          run,
          aMs: a.inputToPixelMatchMs,
          bMs: b.inputToPixelMatchMs,
          deltaMs: Number(Math.abs(a.inputToPixelMatchMs - b.inputToPixelMatchMs).toFixed(1)),
          framedMs: Number((a.screenshotConfirmedMs - a.inputToPixelMatchMs).toFixed(1)),
          bitmapRmseValue: a.bitmapRmseValue,
          afterCaptureRmse: a.afterCaptureRmse,
          rmse: a.rmse,
        });
      }
      const worst = noise.reduce((max, pair) => Math.max(max, pair.deltaMs), 0);
      assert.ok(
        worst <= NOISE_BUDGET_MS,
        `two unchanged seeks must read the same inside ${NOISE_BUDGET_MS} ms, or a seek at that budget cannot be resolved on this host: worst=${worst} ms, pairs=${JSON.stringify(noise)}`,
      );
    });
  } finally {
    const pairs = noise;
    const manifest = {
      card: 'TF-4.4 follow-up — the probe\'s own per-capture cost',
      ruling: 'R19-TI-86-TF44-PROBE-VENUE (banodoco/astrid-dev#4076#issuecomment-8262118080)',
      venue: 'GitHub-hosted ubuntu-24.04 (focused-proof.yml)',
      runs: RUNS,
      capturesPerSample: CAPTURES,
      imageThreshold: IMAGE_THRESHOLD,
      noiseBudgetMs: NOISE_BUDGET_MS,
      cost,
      falsifiability,
      noise,
      noiseSummary: {
        aMs: pairs.map((pair) => pair.aMs),
        bMs: pairs.map((pair) => pair.bMs),
        worstDeltaMs: pairs.length ? Math.max(...pairs.map((pair) => pair.deltaMs)) : null,
        floorMs: pairs.length ? Math.min(...pairs.flatMap((pair) => [pair.aMs, pair.bMs])) : null,
        medianMs: pairs.length ? median(pairs.flatMap((pair) => [pair.aMs, pair.bMs])) : null,
        resolvesD1: pairs.length ? Math.max(...pairs.map((pair) => pair.deltaMs)) <= NOISE_BUDGET_MS : null,
      },
      limitations,
    };
    const path = await writeManifest('tf44-probe-cost.json', manifest);
    t.diagnostic(`manifest written to ${path}`);
    // The manifest stays on the runner; the JUnit report is what the workflow
    // uploads, so the figures travel in it too (node's junit reporter writes a
    // diagnostic as a comment into the report it leaves behind).
    t.diagnostic(`TF-4.4 probe cost: ${JSON.stringify(cost)}; falsifiability ${JSON.stringify(falsifiability)}; noise ${JSON.stringify(manifest.noiseSummary)}`);
  }
});
