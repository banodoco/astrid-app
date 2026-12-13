// TS-19a evidence: screenshot EVERY Output-only preview index in headless Chrome
// (real TimelineRenderer through the phase-2 Player harness), waiting for the
// explicit bt709 paint of the active clip to be ready before each shot.
// Usage: node capture.mjs [first] [last] [outDir]
import { chromium } from 'playwright-core';
import { mkdir } from 'node:fs/promises';
import { startMediaServer } from './media-server.mjs';

const FIRST = Number(process.argv[2] ?? 0);
const LAST = Number(process.argv[3] ?? 1268);
const OUT = process.argv[4] ?? new URL('../shots', import.meta.url).pathname;
await mkdir(OUT, { recursive: true });
const media = await startMediaServer();

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 300)));
await page.goto('http://127.0.0.1:5199/TS19-PHASE7-EVIDENCE/n9/capture-scaled/harness.html', { waitUntil: 'domcontentloaded', timeout: 120_000 });
await page.waitForFunction(() => window.__ts19?.ready === true, null, { timeout: 120_000 });
const comp = page.locator('.__remotion-player').first();
await comp.waitFor({ state: 'visible', timeout: 60_000 });

const pad = (n) => String(n).padStart(4, '0');
const t0 = Date.now();
let done = 0;
let pending = 0;
let slow = 0;
for (let frame = FIRST; frame <= LAST; frame++) {
  const tFrame = Date.now();
    // Every explicit-paint canvas that is on screen must have been painted for the
    // frame now showing. `data-preview-explicit-paint-frame` is relative to the
    // clip's Sequence, so the harness tracks each canvas's state across the seek:
    // a canvas must have repainted since the seek, or be a clip that was pre-mounted
    // (hidden by Remotion until its first frame) and already painted for frame 0.
    await page.evaluate(() => {
      const paints = [...document.querySelectorAll('canvas[data-preview-explicit-paint]')];
      const unhidden = (el) => {
        for (let node = el; node; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (style.visibility === 'hidden' || style.display === 'none' || (node !== el && style.opacity === '0')) return false;
        }
        return true;
      };
      window.__ts19paints = paints.map((el) => ({ el, frame: el.dataset.previewExplicitPaintFrame, unhidden: unhidden(el) }));
    });
  await page.evaluate((f) => window.__ts19.seekFrame(f), frame);
  let ready = false;
  try {
    await page.waitForFunction((f) => window.__ts19?.getFrame() === f, frame, { timeout: 15_000 });
    ready = await page.waitForFunction((f) => {
      return window.__ts19paints.every(({ el, frame: before, unhidden }) => {
        if (!el.isConnected) return true; // its clip is no longer mounted
        return el.dataset.previewExplicitPaint === 'ready' && (el.dataset.previewExplicitPaintFrame !== before || (unhidden === false && el.dataset.previewExplicitPaintFrame === '0'));
      });
    }, frame, { timeout: 8_000 }).then(() => true).catch(() => false);
    if (!ready) pending++;
    if (!ready && slow < 40) console.log('PENDING', JSON.stringify(await page.evaluate(() => (window.__ts19paints ?? []).map(({ el, frame: before, unhidden }) => ({ before, now: el.dataset.previewExplicitPaintFrame, state: el.dataset.previewExplicitPaint, unhidden, connected: el.isConnected })))));
    await page.waitForTimeout(300);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  } catch {
    await page.waitForTimeout(1000);
  }
  await comp.screenshot({ path: `${OUT}/frame-${pad(frame)}.png`, animations: 'disabled' });
  done++;
  const frameMs = Date.now() - tFrame;
  if (frameMs > 3000) {
    slow++;
    console.log(`SLOW frame=${frame} ms=${frameMs} ready=${ready}`);
  }
  if (done % 100 === 0) console.log(`progress ${done} elapsed=${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
console.log(`DONE shots=${done} first=${FIRST} last=${LAST} explicit_paint_pending=${pending} slow_frames=${slow} elapsed=${((Date.now() - t0) / 1000).toFixed(1)}s per_frame=${(((Date.now() - t0) / done) / 1000).toFixed(3)}s`);
await browser.close();
media.close();
