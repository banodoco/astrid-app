/**
 * Measure production builds without capturing video or running other suites.
 * Serve the branch at PLAYWRIGHT_BASE_URL and optionally serve main at BASELINE_URL.
 * One JSON object per sample. Scroll counts are rAF, not compositor frames.
 */
import { chromium } from '@playwright/test';

const target = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000';
const baseline = process.env.BASELINE_URL;
const quick = process.argv.includes('--quick');
const chapters = { extend: 19_200, generate: 16_100, edit: 28_200, vision: 2_100 };

function installObservers() {
  performance.setResourceTimingBufferSize(2000);
  const data = (window.journeyMetrics = { tasks: [], lcp: 0, paints: [], messages: [], samples: [] });
  new PerformanceObserver((list) => {
    data.tasks.push(...list.getEntries().map(({ startTime, duration }) => [startTime, duration]));
  }).observe({ type: 'longtask', buffered: true });
  new PerformanceObserver((list) => {
    data.lcp = list.getEntries().at(-1).startTime;
  }).observe({ type: 'largest-contentful-paint', buffered: true });

  // The sky allows only one job in flight. Separate its worker round trip
  // from publishing the result across the layered canvases on the UI thread.
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options);
      this.sky = String(url).includes('journeyRaster.worker');
      if (this.sky) {
        this.addEventListener('message', () => {
          if (this.sent) data.messages.push([this.sent, performance.now() - this.sent]);
        });
      }
    }
    postMessage(...args) {
      if (this.sky) this.sent = performance.now();
      return super.postMessage(...args);
    }
  };
  const getContext = HTMLCanvasElement.prototype.getContext;
  const putImageData = CanvasRenderingContext2D.prototype.putImageData;
  let start;
  HTMLCanvasElement.prototype.getContext = function (...args) {
    // A twinkle can update the stars alone. Group all the writes from
    // this synchronous paint, whichever layer changes first.
    if (this.dataset.layer && start === undefined) {
      start = performance.now();
      queueMicrotask(() => { start = undefined; });
    }
    return getContext.apply(this, args);
  };
  CanvasRenderingContext2D.prototype.putImageData = function (...args) {
    const result = putImageData.apply(this, args);
    if (this.canvas.dataset.layer && start !== undefined) {
      if (data.paints.at(-1)?.[0] !== start) data.paints.push([start, 0]);
      data.paints.at(-1)[1] = performance.now() - start;
    }
    return result;
  };
  setInterval(() => {
    const stage = document.querySelector('.j-stage');
    const videos = Array.from(document.querySelectorAll('video'));
    data.samples.push({
      time: performance.now(),
      playing: videos.filter((v) => !v.paused && !v.ended).length,
      videoElements: videos.length,
      stageVideos: stage?.querySelectorAll('video').length ?? 0,
      stageCanvases: stage?.querySelectorAll('canvas').length ?? 0,
      heap: performance.memory?.usedJSHeapSize ?? 0,
    });
  }, 350);
}

function readWindow(interval) {
  const data = window.journeyMetrics;
  const { start, time } = typeof interval === 'number' ? { start: interval, time: 0 } : interval;
  const inside = (rows) => rows.filter(([time]) => time >= start).map(([, value]) => value);
  const p95 = (values) => +(values.sort((a, b) => a - b)[Math.floor(values.length * 0.95)] ?? 0).toFixed(1);
  const tasks = inside(data.tasks);
  const work = inside(data.messages);
  const paints = inside(data.paints);
  const samples = data.samples.filter((row) => row.time >= start);
  const peak = (key) => Math.max(0, ...samples.map((row) => row[key]));
  const resources = performance.getEntriesByType('resource').filter((r) => r.startTime >= start);
  return {
    duration: Math.round(performance.now() - start),
    long: Math.max(0, ...tasks),
    tasks: tasks.length,
    worker: work.length,
    workerP95: p95(work),
    paints: paints.length,
    scrollPaints: data.paints.filter(([at]) => at >= start && at < start + time).length,
    rasterP95: p95(paints),
    bytes: resources.reduce((sum, r) => sum + r.encodedBodySize, 0),
    transfer: resources.reduce((sum, r) => sum + r.transferSize, 0),
    largest: resources
      .filter((r) => r.encodedBodySize && new URL(r.name).origin === location.origin)
      .sort((a, b) => b.encodedBodySize - a.encodedBodySize)
      .slice(0, 5)
      .map((r) => [new URL(r.name).pathname.split('/').at(-1), r.encodedBodySize]),
    scoreRequests: resources.filter((r) => r.name.includes('light-study.mp3')).length,
    playing: peak('playing'),
    videoElements: peak('videoElements'),
    video: peak('stageVideos'),
    webgl: peak('stageCanvases'),
    heap: peak('heap'),
    step: document.querySelector('main')?.dataset.journeyStep,
  };
}

// The page sees the small worker entry. Its deferred Three.js import is
// recorded in the worker's own Resource Timing buffer, only in Extend.
async function includeSceneImport(page, data) {
  const worker = page.workers().find((entry) => entry.url().includes('structureView.worker'));
  if (!worker) return;
  const modules = await worker.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .filter((entry) => entry.name.includes('/StructureViewScene-'))
      .map((entry) => [new URL(entry.name).pathname.split('/').at(-1), entry.encodedBodySize, entry.transferSize]),
  );
  for (const [name, encoded, transfer] of modules) {
    if (data.largest.some(([file]) => file === name)) continue;
    data.bytes += encoded;
    data.transfer += transfer;
    data.largest.push([name, encoded]);
  }
  data.largest = data.largest.sort((a, b) => b[1] - a[1]).slice(0, 5);
}

async function scroll(id) {
  const start = performance.now();
  const from = scrollY;
  const distance = document.getElementById(id).getBoundingClientRect().top;
  const intervals = [];
  let last = start;
  await new Promise((resolve) => {
    function tick(time) {
      const progress = Math.min(1, Math.max(0, (time - start) / 1800));
      if (time > last) intervals.push(time - last);
      last = time;
      scrollTo(0, from + progress * distance);
      if (progress === 1) resolve();
      else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
  intervals.sort((a, b) => a - b);
  return {
    start,
    frames: intervals.length,
    p95: Math.round(intervals[Math.floor(intervals.length * 0.95)]),
    slow: intervals.filter((t) => t > 25).length,
    time: Math.round(performance.now() - start),
    missed: intervals.reduce((n, dt) => n + Math.max(0, Math.round(dt / (1000 / 60)) - 1), 0),
  };
}

function cost(before, after) {
  const keys = ['TaskDuration', 'ScriptDuration', 'RecalcStyleDuration', 'LayoutDuration'];
  return Object.fromEntries(keys.map((key) => [key, Math.round((after[key] - before[key]) * 1000)]));
}

async function run(browser, url, w, height, rate, original = false) {
  const page = await browser.newPage({
    viewport: { width: w, height },
    isMobile: w < 600,
    hasTouch: w < 600,
    timezoneId: 'UTC',
    reducedMotion: 'no-preference',
  });
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  const stats = async () => {
    const { metrics } = await session.send('Performance.getMetrics');
    return Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
  };
  await page.addInitScript(installObservers);
  await page.goto(url + '/home', { waitUntil: 'domcontentloaded' });
  await page.locator('.astrid-editor-stage[data-revealed=true]').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(1700);
  const hero = await page.evaluate(() => ({
    lcp: Math.round(window.journeyMetrics.lcp),
    fcp: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0),
    js: performance
      .getEntriesByType('resource')
      .filter((r) => r.name.split('?')[0].endsWith('.js'))
      .reduce((n, r) => n + r.encodedBodySize, 0),
  }));
  console.log(
    JSON.stringify({
      baseline: original,
      w,
      rate: 1,
      id: 'hero',
      ...hero,
      ...(await page.evaluate(readWindow, 0)),
    }),
  );
  if (!original) {
    // Apply the CPU throttle to the journey only. Lighthouse independently
    // measures cold-load blocking time without these observers.
    await session.send('Emulation.setCPUThrottlingRate', { rate });
    for (const [id, dwell] of Object.entries(chapters)) {
      const before = await stats();
      const frameStats = await page.evaluate(scroll, id);
      await page.waitForTimeout(quick ? 3400 : dwell);
      const data = await page.evaluate(readWindow, frameStats);
      const demo = await stats();
      if (id === 'extend') await includeSceneImport(page, data);
      let ambient;
      if (!quick && rate === 1 && id !== 'vision') {
        const ready = await page.evaluate(() => performance.now());
        await page.waitForTimeout(20_000);
        ambient = { ...cost(demo, await stats()), ...(await page.evaluate(readWindow, ready)) };
      }
      console.log(JSON.stringify({ w, rate, id, ...frameStats, ...data, ...cost(before, demo), ambient }));
    }
  }
  await page.close();
}

const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  args: ['--enable-precise-memory-info'],
});
try {
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    if (baseline) await run(browser, baseline, width, height, 1, true);
    for (const rate of [1, 4]) await run(browser, target, width, height, rate);
  }
} finally {
  await browser.close();
}
