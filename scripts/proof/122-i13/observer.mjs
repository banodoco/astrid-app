import { test as base } from '@playwright/test';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const feedURL = 'https://raw.githubusercontent.com/banodoco/astrid-dev/vision-published/vision.json';
const maxSamples = 160;

// Browser-side projection. No raw target text, URL, attributes, headers, keys,
// coordinates, console interception, event synthesis or product state writes.
function installObserver() {
  if (window !== window.top || window.__i13ProofInstalledV1) return;
  Object.defineProperty(window, '__i13ProofInstalledV1', { value: true });
  const emitted = new Map();
  function targetKind(target) {
    if (!(target instanceof Element)) return 'outside';
    if (target.closest('.astrid-roadmap-detail-body, [aria-label="Roadmap details"], [aria-label="Release details"]')) return 'details';
    if (target.closest('.astrid-roadmap-group')) return 'group';
    if (target.closest('.astrid-roadmap-release')) return 'release';
    if (target.closest('.astrid-roadmap-milestone')) return 'milestone';
    return target.closest('#astrid-vision-roadmap') ? 'roadmap-other' : 'outside';
  }
  function project(kind, target = 'none', pointer = 'none', trusted = false) {
    const key = kind + ':' + target;
    const count = emitted.get(key) || 0;
    if (count >= 5) return;
    emitted.set(key, count + 1);
    const media = q => matchMedia(q).matches;
    const details = document.querySelector('[aria-label="Roadmap details"]');
    const visible = !!details && details.getClientRects().length > 0
      && getComputedStyle(details).visibility === 'visible';
    const value = {
      kind, target, pointer, trusted,
      document: location.protocol === 'about:' ? 'blank' : 'page',
      width: innerWidth, height: innerHeight, touchPoints: navigator.maxTouchPoints,
      phoneWidth: media('(max-width: 760px)'),
      hover: media('(hover: hover)'), fine: media('(pointer: fine)'),
      coarse: media('(pointer: coarse)'),
      anyHover: media('(any-hover: hover)'), anyFine: media('(any-pointer: fine)'),
      anyCoarse: media('(any-pointer: coarse)'),
      combined: media('(any-hover: hover) and (any-pointer: fine)'),
      detailsPresent: !!details, detailsVisible: visible,
    };
    if (typeof window.__i13ProofRecordV1 !== 'function') return;
    return window.__i13ProofRecordV1(value).catch(() => {});
  }
  Object.defineProperty(window, '__i13ProofFinalV1', { value: () => project('final') });
  addEventListener('DOMContentLoaded', () => project('loaded'), { once: true, passive: true });
  addEventListener('resize', () => project('resize'), { passive: true });
  // Keep the original enter/move projections literal. Touch taps need their
  // own native event classes, not fabricated movement or renamed samples.
  const seen = new WeakSet();
  for (const kind of ['pointerenter', 'pointermove', 'pointerdown', 'pointerup', 'pointercancel',
    'touchstart', 'touchend', 'touchcancel']) {
    const observe = event => {
      if (seen.has(event)) return;
      seen.add(event);
      const target = targetKind(event.target);
      const pointer = kind.startsWith('touch')
        ? (typeof TouchEvent !== 'undefined' && event instanceof TouchEvent ? 'touch' : 'other')
        : ['mouse', 'touch', 'pen'].includes(event.pointerType) ? event.pointerType : 'other';
      const key = kind + ':' + target;
      if ((emitted.get(key) || 0) >= 5) return;
      const trusted = event.isTrusted;
      project(kind, target, pointer, trusted);
      requestAnimationFrame(() => project('after-' + kind, target, pointer, trusted));
    };
    // Two passive capture surfaces, deduplicated by native event identity.
    // This retains the existing window listener and adds document coverage.
    window.addEventListener(kind, observe, { capture: true, passive: true });
    document.addEventListener(kind, observe, { capture: true, passive: true });
  }
  return project('initial');
}

const kinds = ['initial', 'loaded', 'resize', 'pointerenter', 'pointermove', 'after-pointerenter', 'after-pointermove', 'final',
  'pointerdown', 'pointerup', 'pointercancel', 'after-pointerdown', 'after-pointerup', 'after-pointercancel',
  'touchstart', 'touchend', 'touchcancel', 'after-touchstart', 'after-touchend', 'after-touchcancel'];
const targets = ['none', 'outside', 'details', 'group', 'release', 'milestone', 'roadmap-other'];
const pointers = ['none', 'mouse', 'touch', 'pen', 'other'];
const booleanKeys = ['trusted', 'phoneWidth', 'hover', 'fine', 'coarse', 'anyHover', 'anyFine', 'anyCoarse', 'combined', 'detailsPresent', 'detailsVisible'];
function safeProjection(value) {
  if (!value || !kinds.includes(value.kind) || !targets.includes(value.target)
      || !pointers.includes(value.pointer) || !['blank', 'page'].includes(value.document)) return null;
  const result = { kind: value.kind, target: value.target, pointer: value.pointer, document: value.document };
  for (const key of ['width', 'height', 'touchPoints']) {
    if (!Number.isInteger(value[key]) || value[key] < 0 || value[key] > 32768) return null;
    result[key] = value[key];
  }
  for (const key of booleanKeys) {
    if (typeof value[key] !== 'boolean') return null;
    result[key] = value[key];
  }
  return result;
}

export const test = base.extend({
  i13Observation: [async ({ page }, use, info) => {
    const samples = [], feeds = [], pending = [], errors = [];
    let invalid = 0, dropped = 0, responseCount = 0;
    const initialViewport = page.viewportSize();
    const responseListener = response => {
      if (response.url() !== feedURL) return;
      responseCount += 1;
      if (responseCount > 4) return;
      pending.push((async () => {
        try {
          const raw = await response.body();
          const value = JSON.parse(raw.toString('utf8'));
          const revision = value.source?.revision;
          const roadmap = value.roadmap;
          if (!/^[a-f0-9]{40}$/.test(revision || '') || value.schemaVersion !== 1
              || !Array.isArray(roadmap) || roadmap.length > 100) {
            errors.push('feed-shape'); return;
          }
          feeds.push({
            status: response.status(), revision, schemaVersion: 1,
            bodySha256: createHash('sha256').update(raw).digest('hex'),
            canonicalSha256: createHash('sha256').update(JSON.stringify(value)).digest('hex'),
            roadmapCount: roadmap.length,
            releaseCounts: roadmap.map(m => Array.isArray(m.releases) ? m.releases.length : -1),
          });
        } catch { errors.push('feed-observation'); }
      })());
    };
    page.on('response', responseListener);
    try {
      await page.exposeBinding('__i13ProofRecordV1', (source, value) => {
        if (source.frame !== page.mainFrame()) return;
        const projection = safeProjection(value);
        if (!projection) { invalid += 1; return; }
        if (samples.length >= maxSamples) { dropped += 1; return; }
        samples.push(projection);
      });
      await page.addInitScript(installObserver);
      await page.evaluate(installObserver);
    } catch { errors.push('observer-install'); }
    try {
      // The unchanged original test executes without an assertion override.
      await use();
    } finally {
      page.off('response', responseListener);
      try { await page.evaluate(() => window.__i13ProofFinalV1?.()); }
      catch { errors.push('observer-final'); }
      // Do not wait indefinitely on a failed network observation.
      let timer;
      const complete = await Promise.race([
        Promise.allSettled(pending).then(() => true),
        new Promise(resolve => { timer = setTimeout(() => resolve(false), 2000); }),
      ]);
      clearTimeout(timer);
      if (!complete) errors.push('feed-observation-timeout');
      const path = info.outputPath('i13-pointer-feed.json');
      try {
        writeFileSync(path, JSON.stringify({
          project: info.project.name, title: info.title, retry: info.retry,
          initialViewport, finalViewport: page.viewportSize(),
          samples, feeds, responseCount, invalid, dropped, errors,
        }, null, 2));
        await info.attach('i13-pointer-feed', { path, contentType: 'application/json' });
      } catch {
        // Preserve the original test result. The independent census fails closed
        // if the expected attachment is absent or not readable.
      }
    }
  }, { auto: true }],
});
