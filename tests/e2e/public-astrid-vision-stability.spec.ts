import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { PublicVisionContent } from '../../src/pages/Home/publicVisionContent';
import { roadmapVisionFixture } from '../fixtures/public-vision';
import { displayedSubject } from './support/visionCopy';

const FEED = 'https://raw.githubusercontent.com/banodoco/astrid-dev/vision-published/vision.json';
const folder = 'test-results/vision-captures';
test.use({ hasTouch: true, isMobile: true });

// R306.1: the vendored Living Planet iframe (public/living-planet/) runs its
// WebGL loop on the host thread in WebKit and starves the frame and timer traces
// these non-planet specs measure. Hold the embed for the whole spec and release
// it afterwards; the planet has its own dedicated coverage.
let releaseLivingPlanet: (() => void) | undefined;
async function holdLivingPlanet(page: Page) {
  const gate = new Promise<void>(resolve => { releaseLivingPlanet = resolve; });
  await page.route('**/living-planet/**', async route => { await gate; await route.continue().catch(() => undefined); });
}
test.beforeEach(async ({ page }) => { await holdLivingPlanet(page); });
test.afterEach(() => { releaseLivingPlanet?.(); releaseLivingPlanet = undefined; });

// Observe actual animation frames. A DOM mutation alone can report every
// canvas resize even when they all happened before the next visible paint.
async function watchPlanetReveal(page: Page) {
  return page.evaluateHandle(() => {
    const widths: number[][] = [];
    let prior: HTMLCanvasElement | null = null;
    const frame = () => {
      const canvas = document.querySelector<HTMLCanvasElement>('.planet-denoise[data-preview] > canvas');
      if (canvas && !document.documentElement.dataset.astridPageTransition &&
          !canvas.closest('.astrid-vision[hidden]')) {
        if (canvas !== prior) widths.push([]);
        const sizes = widths[widths.length - 1];
        if (sizes[sizes.length - 1] !== canvas.width) sizes.push(canvas.width);
        prior = canvas;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return widths;
  });
}

function expectDenoise(widths: number[]) {
  expect(widths.length).toBeGreaterThanOrEqual(5);
  expect(widths[0]).toBeLessThan(65);
  expect(widths).toEqual([...widths].sort((a, b) => a - b));
  expect(widths[widths.length - 1]).toBe(104);
}

test.describe('desktop Vision', () => {
  test.use({ hasTouch: false, isMobile: false });

  for (const entry of ['badge', 'finale'] as const) {
    test(`the Vision header stays above the moving globe from the ${entry}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 910 });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.route(FEED, route => route.fulfill({ json: roadmapVisionFixture() }));
      await page.goto(entry === 'badge' ? '/home?experience=app' : '/home#vision', { waitUntil: 'domcontentloaded' });
      // The DOM z-index is correct even when a separately captured planet covers the links.
      const capture = await page.evaluateHandle(() => {
        if (!document.startViewTransition) return null;
        const layers: Record<string, number> = {};
        const start = document.startViewTransition.bind(document);
        document.startViewTransition = ((update: () => void) => {
          const transition = start(update);
          void transition.ready.then(() => {
            for (const selector of ['.planet-stage', '.astrid-vision-bar', '.astrid-vision-brand img']) {
              const name = getComputedStyle(document.querySelector(selector)!).viewTransitionName;
              const group = getComputedStyle(document.documentElement, `::view-transition-group(${name})`);
              layers[selector] = parseInt(group.zIndex, 10) || 0;
            }
          }, () => {});
          return transition;
        }) as typeof document.startViewTransition;
        return layers;
      });
      if (entry === 'badge') await page.locator('.astrid-beta').first().click();
      else await page.getByRole('link', { name: 'Read the full vision' }).click();
      await expect(page.locator('.astrid-vision-bar')).toBeVisible();
      await expect(page.locator('html')).not.toHaveAttribute('data-astrid-page-transition');
      const layers = await capture.jsonValue();
      if (layers) {
        expect(layers['.astrid-vision-bar']).toBeGreaterThan(layers['.planet-stage']);
        expect(layers['.astrid-vision-brand img']).toBeGreaterThan(layers['.astrid-vision-bar']);
      } else {
        await expect(page.locator('.astrid-vision-bar')).toHaveCSS('opacity', '1');
        await expect(page.locator('.astrid-vision-brand')).toBeVisible();
      }
    });
  }

  test('a fast renderer cannot spend the denoise inside the Home transition', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.route(FEED, route => route.fulfill({ json: roadmapVisionFixture() }));
    // Reply immediately to the embed's resume message, without a GPU build.
    // Software Chromium exercises the real compact engine on the same path.
    await page.route('**/living-planet/index.html*', route => route.fulfill({
      contentType: 'text/html',
      body: `<script>
        addEventListener('message', ({ data }) => {
          if (data.type !== 'living-planet:set-paused' || data.paused) return;
          document.documentElement.dataset.drawn = '';
          parent.postMessage({ type: 'living-planet:ready' }, location.origin);
        });
      </script>`,
    }));
    await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
    const trace = await watchPlanetReveal(page);
    await page.locator('.astrid-beta').first().click();
    await expect(page.locator('.astrid-vision-planet[data-live]')).toBeVisible({ timeout: 12_000 });
    await expect(page.locator('.planet-denoise')).toHaveCount(0);
    const reveals = await trace.jsonValue();
    expect(reveals).toHaveLength(1);
    expectDenoise(reveals[0]);
  });

  test('the loading grid and manifesto hold the settled planet frame on a cold desktop visit', async ({ page }) => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/*living-planet-poster*.png*', async route => {
      await pending;
      await route.continue();
    });
    const data = roadmapVisionFixture();
    data.vision.title = 'A tool to unlock the artistic potential of the open-source AI community';
    data.vision.introMarkdown = 'Astrid aims to help individuals and the community as a whole pursue artistic work beyond what they thought possible.';
    await page.route('**/vision.json*', async route => {
      await pending;
      await route.fulfill({ json: data });
    });
    await page.setViewportSize({ width: 1728, height: 975 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const measure = () => page.evaluate(() => [
      '.planet-stage', '.planet-denoise canvas', '.astrid-vision-hero-copy', '#astrid-vision-title',
    ].map(selector => {
      const { x, y, width, height } = document.querySelector(selector)!.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    }));
    const poster = page.locator('.planet-denoise');
    try {
      await page.goto('/vision', { waitUntil: 'domcontentloaded' });
      await expect(poster).toHaveAttribute('data-painted');
      await expect(poster).not.toHaveAttribute('data-armed');
      await page.evaluate(() => document.fonts.ready);
      const loading = await measure();
      expect(loading[0]).toEqual(loading[1]);
      release();
      await expect(poster).toHaveAttribute('data-armed');
      await expect(page.locator('.astrid-vision-section-head').first()).toBeAttached();
      expect(await measure()).toEqual(loading);
    } finally {
      release();
    }
  });

  test('the island fills the hero beside the copy with and without laptop browser chrome', async ({ page }) => {
    await page.route(FEED, route => route.fulfill({ json: roadmapVisionFixture() }));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1728, height: 975 });
    await page.goto('/vision', { waitUntil: 'domcontentloaded' });
    const stage = page.locator('.planet-stage');
    await expect(stage.locator('.planet-denoise[data-painted]')).toBeVisible();
    for (const height of [975, 1117]) {
      await page.setViewportSize({ width: 1728, height });
      const island = await stage.evaluate(node => {
        // The transparent 1800 × 1600 film includes a separate balloon above the island.
        const frame = node.getBoundingClientRect();
        const scale = frame.width / 1800;
        const copy = document.querySelector('.astrid-vision-hero-copy')!.getBoundingClientRect();
        return {
          width: (1468 - 353) * scale,
          center: frame.left + (1468 + 353) / 2 * scale,
          gap: frame.left + 353 * scale - copy.right,
          bottom: frame.top + 1397 * scale,
        };
      });
      expect(island.width).toBeGreaterThan(1050);
      expect(island.width).toBeLessThan(1070);
      expect(Math.abs(island.center - 1135)).toBeLessThan(3);
      expect(island.gap).toBeGreaterThan(27);
      expect(island.bottom).toBeLessThan(height);
    }
  });
});

test('mobile Vision stays readable when scroll reveals never arrive', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route(FEED, route => route.fulfill({ json: roadmapVisionFixture() }));
  await page.addInitScript(() => {
    window.IntersectionObserver = class extends IntersectionObserver {
      observe(target: Element) {
        if (!target.hasAttribute('data-reveal')) super.observe(target);
      }
    };
  });
  await page.goto('/vision', { waitUntil: 'domcontentloaded' });
  const chapters = page.locator('.astrid-vision [data-reveal]');
  await expect(chapters).toHaveCount(12);
  // Even the chapters below the fold are ready without a reveal callback.
  // The principle cards also have a separate observer for their animated sigils.
  await expect(page.locator('.astrid-vision [data-reveal][data-shown]')).toHaveCount(12);
  for (const section of ['.astrid-vision-principles', '.astrid-vision-standards-list',
    '.astrid-vision-roadmap', '.astrid-vision-contribute-copy']) {
    const target = page.locator(section);
    await target.scrollIntoViewIfNeeded();
    await expect(target).toBeInViewport();
  }
  // Playwright's visibility check alone passes even for fully transparent text.
  expect(await chapters.evaluateAll(nodes => nodes.filter(node => getComputedStyle(node).opacity !== '1')
    .map(node => node.textContent?.slice(0, 40)))).toEqual([]);
});

const mobileGlobe = '.astrid-vision-planet[data-live] canvas.planet-mobile';

async function visitGlobe(page: Page, reducedMotion: 'reduce' | 'no-preference') {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion });
  await page.route(FEED, route => route.fulfill({ json: roadmapVisionFixture() }));
  await page.goto('/vision', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.astrid-vision-planet')).toBeInViewport({ ratio: 0.99 });
}

// The poster can look convincing even if the engine never drew. Sample real
// WebGL output after the poster has gone, including after scrolling back.
async function expectGlobePixels(page: Page) {
  await expect(page.locator(mobileGlobe)).toBeVisible({ timeout: 12_000 });
  await expect(page.locator('.planet-denoise')).toHaveCount(0);
  await expect.poll(() => page.locator(mobileGlobe).evaluate((node: HTMLCanvasElement) => {
    const gl = node.getContext('webgl2');
    if (!gl || gl.isContextLost()) return false;
    const pixel = new Uint8Array(4);
    gl.readPixels(Math.floor(node.width / 2), Math.floor(node.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return pixel[3] === 255 && pixel[0] + pixel[1] + pixel[2] > 0;
  })).toBe(true);
}

test('the first sky on Home, Vision and return has a moon and backdrop before the next frame', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.setFixedTime(await page.evaluate(() => new Date(2026, 6, 14, 0, 8).getTime()));
  await page.route(FEED, route => route.fulfill({ json: roadmapVisionFixture() }));
  // Sample once in the mount microtask. Polling a canvas after navigation
  // would also accept the late worker paint that used to cause the pop.
  await page.addInitScript(() => {
    const firstSkies: boolean[] = [];
    Object.assign(window, { firstSkies });
    const seen = new WeakSet<Element>();
    const observer = new MutationObserver(() => {
      const sky = document.querySelector('.astrid-vision:not([hidden]) .astrid-sky, .astrid-public-site[data-astrid-lifecycle="active"] .astrid-sky');
      if (!sky || seen.has(sky)) return;
      seen.add(sky);
      const painted = [...sky.querySelectorAll('canvas')].filter(canvas =>
        canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
          .data.some((value, i) => i % 4 === 3 && value > 0),
      );
      firstSkies.push(painted.some(canvas => canvas.dataset.layer === 'sky') && painted.length > 1);
      if (firstSkies.length === 3) observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
  await page.locator('.astrid-beta').first().tap();
  await page.locator('.astrid-vision-brand').first().tap();
  await expect(page.locator('.astrid-beta').first()).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, 'firstSkies'))).toEqual([true, true, true]);
});

test('a pending mobile visit resolves on re-entry and a ready globe stays ready', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route(FEED, route => route.fulfill({ json: roadmapVisionFixture() }));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/mobile-planet(?:-[\w-]+)?\.bin(?:\?.*)?$/, async route => {
    await gate;
    await route.continue();
  });
  await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
  const badge = page.locator('.astrid-beta').first();
  const back = page.locator('.astrid-vision-brand').first();
  const surface = page.locator('.planet-denoise[data-preview] > canvas');
  try {
    await badge.tap();
    await expect(surface).toBeVisible();
    await back.tap();
    await expect(badge).toBeVisible();
  } finally { release(); }

  const trace = await watchPlanetReveal(page);
  await badge.tap();
  await expectGlobePixels(page);
  const visits = await trace.jsonValue();
  expect(visits).toHaveLength(1);
  expectDenoise(visits[0]);
  await page.locator(mobileGlobe).press('Home');
  await expect(page.locator(mobileGlobe)).toHaveAttribute('aria-valuetext', '00:00');
  await back.tap();
  await expect(badge).toBeVisible();
  await badge.tap();
  await expectGlobePixels(page);
  await expect(page.locator(mobileGlobe)).toHaveAttribute('aria-valuetext', '00:00');
  expect(await trace.jsonValue()).toEqual(visits);
});

test('the mobile globe stays in place from the Home transition through the first local-time draw', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.setFixedTime(await page.evaluate(() => new Date(2026, 6, 14, 0, 5).getTime()));
  await page.route(FEED, route => route.fulfill({ json: roadmapVisionFixture() }));
  // Hold the geometry to observe the frame that a slow connection exposes.
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/mobile-planet(?:-[\w-]+)?\.bin(?:\?.*)?$/, async route => {
    await gate;
    await route.continue();
  });
  const stage = page.locator('.astrid-vision-planet .planet-stage');
  await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
  const firstPaint = await page.evaluateHandle(() => {
    const opacity: string[] = [];
    function frame() {
      const bar = document.querySelector('.astrid-vision:not([hidden]) .astrid-vision-bar');
      if (!bar) return requestAnimationFrame(frame);
      opacity.push(getComputedStyle(bar).opacity, getComputedStyle(bar.querySelector('.astrid-vision-brand')!).opacity);
    }
    requestAnimationFrame(frame);
    return opacity;
  });
  const trace = await watchPlanetReveal(page);
  const initial = await (async () => {
    try {
      await page.locator('.astrid-beta').first().tap();
      await expect(stage.locator('.planet-denoise[data-preview] > canvas')).toBeVisible();
      await expect.poll(() => firstPaint.jsonValue()).toEqual(['1', '1']);
      await expect(stage.locator('.planet-denoise img')).toHaveCount(0);
      // Hold the mesh beyond the old preview deadline. Grain can move, but
      // the detail sequence must still be available when the GPU is ready.
      await expect.poll(() => stage.locator('.planet-grain').evaluate(node =>
        Number(node.getAnimations()[0]?.currentTime))).toBeGreaterThan(1200);
      expect(await trace.jsonValue()).toEqual([[44]]);
      return await stage.boundingBox();
    } finally { release(); }
  })();
  await expectGlobePixels(page);
  expectDenoise((await trace.jsonValue())[0]);
  await expect(page.locator(mobileGlobe)).toHaveAttribute('aria-valuetext', '00:05');
  expect(await stage.boundingBox()).toEqual(initial);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('a timed Vision link keeps the artist on the planet without a popup', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route(FEED, route => route.fulfill({ json: roadmapVisionFixture() }));
  await page.goto('/vision?sky=00:08', { waitUntil: 'domcontentloaded' });
  await expectGlobePixels(page);
  const globe = page.locator(mobileGlobe);
  await expect(globe).toHaveAttribute('aria-valuetext', '00:08');
  await expect(page.getByRole('group', { name: 'Sky time preview' })).toHaveCount(0);
  // The open wall of the cottage faces the camera at this hour.
  const box = (await globe.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width * .677, box.y + box.height * .48);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await globe.press('Enter');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await globe.press('ArrowRight');
  await expect(globe).toHaveAttribute('aria-valuetext', '01:08');
});

async function swipeGlobe(page: Page, y: number, path: number[][]) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 265, y }] });
  for (const [dx, dy] of path) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 265 - dx, y: y - dy }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

test('the mobile globe draws in 3D on arrival and keeps the selected hour across rotation', async ({ page, browserName }) => {
  await visitGlobe(page, 'no-preference');
  await expectGlobePixels(page);
  await expect(page.locator('.planet-explore')).toHaveCount(0);
  const position = await page.evaluate(() => {
    const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const planet = rect('.astrid-vision-planet');
    const copy = rect('.astrid-vision-hero-copy');
    return { top: planet.top, gap: copy.top - planet.bottom, visible: copy.top < innerHeight };
  });
  expect(position.top).toBeGreaterThanOrEqual(0);
  expect(position.gap).toBeGreaterThan(0);
  expect(position.visible).toBe(true);
  await expect(page.locator('.astrid-vision-planet iframe')).toHaveCount(0);
  const scene = page.locator(mobileGlobe);
  const before = await scene.getAttribute('aria-valuetext');
  const box = (await scene.boundingBox())!;
  const y = Math.round(box.y + box.height * .55);
  if (browserName === 'chromium') {
    // Turn first, then curve sharply upwards before continuing the turn.
    await swipeGlobe(page, y, [[7, 2], [9, 14], [12, 45], [22, 76], [78, 112], [108, 126]]);
  } else {
    await page.mouse.move(265, y);
    await page.mouse.down();
    await page.mouse.move(145, y, { steps: 4 });
    await page.mouse.up();
  }
  await expect(scene).not.toHaveAttribute('aria-valuetext', before!);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await scene.press('Home');
  await expect(scene).toHaveAttribute('aria-valuetext', '00:00');
  await scene.press('ArrowLeft');
  await expect(scene).toHaveAttribute('aria-valuetext', '23:00');
  await page.locator('.astrid-vision-standards-list').scrollIntoViewIfNeeded();
  await expect(scene).not.toBeInViewport();
  await expect(scene).toHaveAttribute('aria-valuetext', '23:00');
  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator('.astrid-vision-planet').scrollIntoViewIfNeeded();
  await expectGlobePixels(page);
  await expect(scene).toHaveAttribute('aria-valuetext', '23:00');
});

test('the mobile globe retains a painted frame during a viewport resize', async ({ page }) => {
  await visitGlobe(page, 'no-preference');
  await expectGlobePixels(page);
  const scene = page.locator(mobileGlobe);
  await scene.evaluate((canvas: HTMLCanvasElement) => {
    const gl = canvas.getContext('webgl2')!;
    const observer = new ResizeObserver(() => {
      if (innerWidth !== 320) return;
      const pixel = new Uint8Array(4);
      gl.readPixels(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      canvas.dataset.resizeAlpha = String(pixel[3]);
      observer.disconnect();
    });
    observer.observe(canvas);
  });
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(scene).toHaveAttribute('data-resize-alpha', '255');
  await expectGlobePixels(page);
});

test('the mobile globe stays still during a vertical scroll with reduced motion', async ({ page, browserName }) => {
  await visitGlobe(page, 'reduce');
  await expect(page.locator('.planet-explore')).toHaveCount(0);
  await expectGlobePixels(page);
  await page.locator(mobileGlobe).press('Home');
  await expect(page.locator(mobileGlobe)).toHaveAttribute('aria-valuetext', '00:00');
  if (browserName === 'chromium') {
    await swipeGlobe(page, 320, [[3, 24], [4, 56], [8, 89], [10, 115], [29, 132]]);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(50);
    await expect(page.locator(mobileGlobe)).toHaveAttribute('aria-valuetext', '00:00');
  }
});

test('the mobile globe keeps its still if WebGL context creation fails', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
      apply(original, canvas, args) {
        if (args[0] === 'webgl2') return null;
        return Reflect.apply(original, canvas, args);
      },
    });
  });
  await visitGlobe(page, 'no-preference');
  await expect(page.locator('.planet-denoise[data-painted]')).toBeVisible();
  await expect(page.locator('.planet-explore, .planet-mobile')).toHaveCount(0);
});

async function live(page: Page) {
  const response = await page.request.get(FEED);
  expect(response.ok()).toBeTruthy();
  const feed = await response.json() as PublicVisionContent;
  await page.route(FEED, route => route.fulfill({ json: feed }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const feedLoaded = page.waitForResponse(response => response.url() === FEED);
  await page.goto('/vision', { waitUntil: 'domcontentloaded' });
  await feedLoaded;
  await expect(page.locator('.astrid-vision-principles > li')).toHaveCount(4);
  await page.evaluate(() => document.fonts.ready);
  return feed;
}

test('mobile sky keeps its raster size when browser controls change innerHeight', async ({ page }, info) => {
  const feed = await live(page);
  const canvases = page.locator('.astrid-vision .astrid-sky canvas');
  // A canvas defaults to 300×150 before paint; buffer height alone is not readiness.
  await expect.poll(() => canvases.evaluateAll(nodes => nodes.length === 4 && nodes.every(node => {
    const canvas = node as HTMLCanvasElement;
    return canvas.style.width !== '' && canvas.style.height !== '';
  }))).toBe(true);
  const dimensions = () => canvases.evaluateAll(nodes => nodes.map(node => {
    const canvas = node as HTMLCanvasElement;
    return { width: canvas.width, height: canvas.height, cssWidth: canvas.style.width, cssHeight: canvas.style.height };
  }));
  const initial = await dimensions();
  await page.evaluate(() => {
    (window as typeof window & { __heightDescriptor?: PropertyDescriptor }).__heightDescriptor = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  });
  const samples = [];
  for (const height of [650, 780, 700, 844]) {
    await page.evaluate(height => new Promise<void>(resolve => {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
      window.dispatchEvent(new Event('resize'));
      window.visualViewport?.dispatchEvent(new Event('resize'));
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }), height);
    const sample = await dimensions(); samples.push({ innerHeight: height, canvases: sample });
    expect(sample).toEqual(initial);
  }
  await page.evaluate(() => {
    const descriptor = (window as typeof window & { __heightDescriptor?: PropertyDescriptor }).__heightDescriptor;
    if (descriptor) Object.defineProperty(window, 'innerHeight', descriptor);
  });
  // Embedded iOS browsers can resize their actual frame as well as innerHeight.
  for (const height of [680, 844]) {
    await page.setViewportSize({ width: 390, height });
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    expect(await dimensions()).toEqual(initial);
  }
  // A real orientation/layout-width change still gets a newly sized scene.
  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(async () => (await dimensions())[0].width).not.toBe(initial[0].width);
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/stable-sky-${info.project.name}.json`, JSON.stringify({ source: feed.source, initial, samples }, null, 2));
});

test('partially visible first-row pillars show on arrival without scrolling', async ({ page }, info) => {
  const feed = await live(page);
  const card = page.locator('.astrid-vision-principles > li').first();
  const top = (await card.boundingBox())!.y;
  // Put a small but clearly visible part of the card above the browser edge.
  // This used to be in the observer's excluded bottom 8% until the user scrolled.
  const height = Math.ceil(top + 32);
  expect(height).toBeGreaterThan(300);
  await page.setViewportSize({ width: 390, height });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(card).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
  const visibleCards = () => page.locator('.astrid-vision-principles > li').evaluateAll(nodes => nodes
    .filter(node => node.getBoundingClientRect().top < window.innerHeight && node.getBoundingClientRect().bottom > 0)
    .map(node => ({ shown: node.hasAttribute('data-shown'), opacity: getComputedStyle(node).opacity })));
  await expect.poll(async () => {
    const visible = await visibleCards();
    return visible.length > 0 && visible.every(node => node.shown && node.opacity === '1');
  }).toBe(true);
  const visible = await visibleCards();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  mkdirSync(folder, { recursive: true });
  await page.screenshot({ path: `${folder}/real-arrival-pillars-${info.project.name}.png` });
  writeFileSync(`${folder}/arrival-pillars-${info.project.name}.json`, JSON.stringify({ source: feed.source, height, visible }, null, 2));
});

test('deep-scrolled catalogs open once with no internal reveal or vertical slide', async ({ page }, info) => {
  const feed = await live(page);
  await page.evaluate(() => {
    type Sample = { y: number; height: number; scroll: number; rowY: number; rowOpacity: string; rowTranslate: string; rowPositions: number[] };
    const state = window as typeof window & { __catalogOpenings: Sample[][] };
    state.__catalogOpenings = [];
    const original = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = function () {
      const samples: Sample[] = [];
      state.__catalogOpenings.push(samples);
      original.call(this);
      const sample = () => {
        if (!this.open) return;
        const b = this.getBoundingClientRect();
        const row = this.querySelector('.astrid-vision-part, .astrid-vision-project-row')!;
        const style = getComputedStyle(row);
        samples.push({ y: b.y, height: b.height, scroll: this.querySelector('.astrid-vision-details-scroll')!.scrollTop,
          rowY: row.getBoundingClientRect().y - b.y, rowOpacity: style.opacity, rowTranslate: style.translate,
          rowPositions: [...this.querySelectorAll('.astrid-vision-part, .astrid-vision-project-row')].slice(0, 3).map(item => item.getBoundingClientRect().y - b.y) });
        if (samples.length < 18) requestAnimationFrame(sample);
      };
      sample();
    };
  });
  mkdirSync(folder, { recursive: true });
  for (const [index, name] of ['See all gaps', 'See all projects', 'See all gaps', 'See all projects'].entries()) {
    const opener = page.getByRole('button', { name, exact: true });
    await opener.scrollIntoViewIfNeeded();
    await opener.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCSS('opacity', '1');
    await expect.poll(() => page.evaluate(index => (window as typeof window & {
      __catalogOpenings: unknown[][] }).__catalogOpenings[index]?.length ?? 0, index)).toBe(18);
    const samples = await page.evaluate(index => (window as typeof window & { __catalogOpenings: {
      y: number; height: number; scroll: number; rowY: number; rowOpacity: string; rowTranslate: string; rowPositions: number[] }[][] }).__catalogOpenings[index], index);
    expect(Math.max(...samples.map(s => s.y)) - Math.min(...samples.map(s => s.y))).toBeLessThan(2);
    expect(Math.max(...samples.map(s => s.rowY)) - Math.min(...samples.map(s => s.rowY))).toBeLessThan(2);
    for (let row = 0; row < samples[0].rowPositions.length; row += 1) {
      const positions = samples.map(s => s.rowPositions[row]);
      expect(Math.max(...positions) - Math.min(...positions)).toBeLessThan(2);
    }
    expect(samples.every(s => s.scroll === 0 && s.rowOpacity === '1' && ['none', '0px', '0px 0px'].includes(s.rowTranslate))).toBe(true);
    await expect(dialog.locator('[data-reveal]')).toHaveCount(0);
    if (index < 2) await page.screenshot({ path: `${folder}/real-stable-catalog-${index}-${info.project.name}.png` });
    await dialog.getByRole('button', { name: 'Close details', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.dataset.astridScrollLockY)).toBeUndefined();
  }
  const openings = await page.evaluate(() => (window as typeof window & { __catalogOpenings: unknown[] }).__catalogOpenings);
  expect(openings).toHaveLength(4);
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/catalog-stability-${info.project.name}.json`, JSON.stringify({ source: feed.source, openings }, null, 2));
});

test('bottom mink sparks animate in view without an entrance and pause when hidden', async ({ page }, info) => {
  const feed = await live(page);
  const visual = page.locator('.astrid-vision-tinkerer');
  const sparks = visual.locator('.astrid-vision-sparks');
  await visual.scrollIntoViewIfNeeded();
  await expect(sparks).toHaveCSS('animation-name', 'astrid-vision-sparks');
  await expect(sparks).toHaveCSS('animation-play-state', 'running');
  const sample = () => sparks.evaluate(node => {
    const crop = node.parentElement!;
    const width = node.getBoundingClientRect().width;
    const frame = -new DOMMatrix(getComputedStyle(node).transform).m41 / width * 44;
    return { frame, cropWidth: crop.getBoundingClientRect().width, width, overflow: getComputedStyle(crop).overflowX };
  });
  const first = await sample();
  expect(first.overflow).toBe('hidden');
  expect(first.width / 44).toBeCloseTo(first.cropWidth, 1);
  expect(first.frame).toBeCloseTo(Math.round(first.frame), 2);
  await expect.poll(async () => Math.round((await sample()).frame)).not.toBe(Math.round(first.frame));
  expect(await visual.evaluate(node => {
    for (let element: Element | null = node; element; element = element.parentElement) {
      if (element.hasAttribute('data-reveal') || getComputedStyle(element).opacity !== '1') return false;
    }
    return true;
  })).toBe(true);
  mkdirSync(folder, { recursive: true });
  await visual.screenshot({ path: `${folder}/real-working-mink-${info.project.name}.png` });
  await page.getByRole('button', { name: 'See all gaps', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(sparks).toHaveCSS('animation-play-state', 'paused');
  await page.keyboard.press('Escape');
  await expect(sparks).toHaveCSS('animation-play-state', 'running');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(sparks).toHaveCSS('display', 'none');
  await expect(sparks).toHaveCSS('animation-play-state', 'paused');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(sparks).toHaveCSS('animation-play-state', 'paused');
  writeFileSync(`${folder}/working-mink-${info.project.name}.json`, JSON.stringify({ source: feed.source, sampledFrame: first }));
});

test('latest wording, quiet empty previews, straight faded underline and optical sigil offsets', async ({ page }, info) => {
  const feed = await live(page);
  await expect(page.locator('#astrid-vision-north-star-title')).toHaveText('What we’re building');
  const underline = page.locator('#astrid-vision-title .pixel-underline');
  await expect(underline.locator('path')).toHaveAttribute('d', 'M1 7H99');
  await expect(underline.locator('path')).toHaveAttribute('stroke-linecap', 'square');
  await expect(underline.locator('svg')).toHaveCSS('opacity', '0.55');
  const controls = page.locator('[data-principle="in-the-creators-control"]');
  const wrangling = page.locator('[data-principle="eliminate-needless-technical-wrangling"]');
  for (const card of [controls, wrangling]) {
    const delta = await card.evaluate(node => {
      const frame = node.querySelector('.astrid-vision-principle-sigil')!.getBoundingClientRect();
      const art = node.querySelector('.astrid-vision-sigil-art')!.getBoundingClientRect();
      return { x: art.x - frame.x, y: art.y - frame.y, height: art.height - frame.height };
    });
    expect(delta.x).toBeGreaterThan(5);
    expect(Math.abs(delta.y)).toBeLessThan(1);
    expect(Math.abs(delta.height)).toBeLessThan(1);
  }
  mkdirSync(folder, { recursive: true });
  await page.locator('.astrid-vision-manifesto').screenshot({ path: `${folder}/real-straight-underline-${info.project.name}.png` });
  await page.locator('.astrid-vision-standards').screenshot({ path: `${folder}/real-optical-sigils-${info.project.name}.png` });
  for (const subject of feed.pillars) {
    await page.getByRole('button', { name: 'Explore ' + displayedSubject(subject).title + ': gaps and projects', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveCSS('opacity', '1');
    await expect(dialog.locator('.astrid-vision-details-eyebrow')).toHaveText('What we’re building');
    await expect(dialog.getByText('No project yet', { exact: true })).toHaveCount(0);
    await expect(dialog.getByText('No current projects linked yet.', { exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Close details' }).click();
    await expect(dialog).toHaveCount(0);
  }
});

test('the mobile manifesto keeps its repository credit in the opening view', async ({ page }) => {
  await page.route(FEED, route => route.fulfill({ json: roadmapVisionFixture() }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/vision');
  await page.evaluate(() => document.fonts.ready);
  for (const viewport of [{ width: 375, height: 667 }, { width: 393, height: 722 }, { width: 393, height: 852 }]) {
    await page.setViewportSize(viewport);
    await expect(page.locator('.astrid-vision-source-attribution')).toBeInViewport({ ratio: 0.99 });
    await expect(page.locator('.astrid-vision-planet')).toBeInViewport({ ratio: 0.99 });
    expect(await page.evaluate(() => scrollY)).toBe(0);
  }
});
