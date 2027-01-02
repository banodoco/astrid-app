import { expect, test } from '@playwright/test';

test('a late Home bundle waits to mount its player until the visitor returns from Vision', async ({ page }) => {
  const editor = /\/(?:assets\/preview-editor-[\da-f]+\.js|PublicAstridMountedEditor\.tsx)(?:\?.*)?$/;
  const film: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/astrid/light-study/first-light.mp4')) film.push(request.url());
  });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(editor, async route => {
    await held;
    await route.continue();
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const requested = page.waitForRequest(editor);
  // Depart on the first frame, before the monitor's loading grace period.
  // Waiting for a round trip to the test process on a busy machine can
  // otherwise leave Home visible long enough to start the early player.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const link = document.querySelector<HTMLAnchorElement>('.astrid-beta');
      if (!link) return;
      observer.disconnect();
      requestAnimationFrame(() => link.click());
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  try {
    await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
    await requested;
    await expect(page.locator('.astrid-vision')).toBeVisible();
  } finally {
    release();
  }
  // Join the browser's module map and let Suspense commit any pending work.
  await page.evaluate(async url => {
    await import(url);
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }, (await requested).url());
  const mounted = page.locator('[data-astrid-editor-root]');
  await expect(mounted).toHaveCount(0);
  expect(film).toHaveLength(0);
  await page.goBack();
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 30_000 });
  const original = await mounted.evaluateHandle(element => element);
  await page.locator('.astrid-beta').first().click();
  await expect(page.locator('.astrid-vision')).toBeVisible();
  expect(await original.evaluate(element => element.isConnected)).toBe(true);
});

test('a missing editor payload keeps the chapter and loads the shared timeline without a reload', async ({ page }) => {
  test.setTimeout(60_000);
  let documents = 0;
  let missed = 0;
  const scripts: string[] = [];
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++;
    if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname);
  });
  await page.route(/\/assets\/preview-editor-[\da-f]+\.js(?:\?.*)?$/, route => {
    missed++;
    return route.fulfill({ status: 404, contentType: 'text/html', body: 'No longer available' });
  });
  await page.goto('/home#generate', { waitUntil: 'domcontentloaded' });
  const stage = page.locator('.astrid-editor-stage');
  await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 45_000 });
  await expect(stage.locator('.astrid-timeline-surface')).toBeVisible();
  await expect(stage.locator('.astrid-editor-load-failure')).toHaveCount(0);
  await expect(page.locator('main.astrid-public-site')).toHaveAttribute('data-journey', '2');
  await expect(page).toHaveURL(/#generate$/);
  expect(documents).toBe(1);
  // Dev uses the original modules directly. On a production build they
  // are the recovery path, and the missing request must have happened.
  if (!await page.locator('script[src*="/@vite/client"]').count()) {
    expect(missed).toBeGreaterThan(0);
  }
  expect(scripts.some(name => /\/PublicAstridMountedEditor(?:\.tsx|-[\w-]+\.js)$/.test(name))).toBe(true);
  expect(scripts.some(name => /\/public-example(?:\.ts|-[\w-]+\.js)$/.test(name))).toBe(true);
});

test('native Home playback needs no WebCodecs download', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', request => {
    if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname);
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
  const stage = page.locator('.astrid-editor-stage');
  await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 30_000 });
  await expect(stage).toHaveAttribute('data-astrid-media-ready', 'true', { timeout: 30_000 });
  const native = await page.evaluate(() => document.createElement('video').canPlayType('video/mp4; codecs="avc1.64001f"'));
  if (native && await page.locator('meta[name="astrid-editor"]').count()) {
    expect(scripts.some(name => name.includes('/preview-editor-'))).toBe(true);
    expect(scripts.filter(name => /\/(preview-decoder|vendor-media-input|remotion-media)-/.test(name))).toEqual([]);
  }
});

test('a missing Home decoder retries in place with a fresh module URL', async ({ page }) => {
  test.setTimeout(60_000);
  // Exercise the non-native policy even on devices that prefer their own
  // H.264 decoder. Keep actual media decoding and frame presentation intact.
  await page.addInitScript(() => {
    const probe = HTMLMediaElement.prototype.canPlayType;
    HTMLMediaElement.prototype.canPlayType = function (type) {
      return type === 'video/mp4; codecs="avc1.64001f"' ? '' : probe.call(this, type);
    };
    if (typeof VideoColorSpace !== 'undefined') {
      window.VideoColorSpace = new Proxy(VideoColorSpace, {
        construct(target, args) {
          if (args[0]?.primaries === 'unspecified') throw new TypeError('Unsupported color space');
          return Reflect.construct(target, args);
        },
      });
    }
  });
  const attempts: string[] = [];
  let openingRequests = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/astrid/light-study/first-light.mp4') openingRequests++;
  });
  await page.route(/\/assets\/preview-decoder-[a-f0-9]+\.js(?:\?.*)?$/, route => {
    attempts.push(route.request().url());
    return attempts.length === 1
      ? route.fulfill({ status: 404, contentType: 'text/html', body: 'Missing decoder' })
      : route.continue();
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
  const stage = page.locator('.astrid-editor-stage');
  await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 30_000 });
  const timeline = await stage.locator('.astrid-timeline-surface').evaluateHandle(element => element);
  const transport = stage.locator('.astrid-preview-transport-outlet');
  // Development and unpacked hosts use the regular synchronous media imports.
  const packed = await page.locator('meta[name="astrid-editor"]').count();
  if (packed) {
    const retry = transport.getByRole('button', { name: 'Retry video', exact: true });
    await expect(retry).toBeEnabled({ timeout: 10_000 });
    await retry.click();
  }
  await expect(stage).toHaveAttribute('data-astrid-media-ready', 'true', { timeout: 20_000 });
  await transport.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => Number(await stage.locator('[data-preview-presented-frame]').first()
    .getAttribute('data-preview-presented-frame')), { timeout: 15_000 }).toBeGreaterThan(5);
  await transport.getByRole('button', { name: 'Pause', exact: true }).click();
  expect(await timeline.evaluate(element => element.isConnected)).toBe(true);
  if (packed) {
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).not.toBe(attempts[0]);
    expect(openingRequests).toBe(1);
  }
});
