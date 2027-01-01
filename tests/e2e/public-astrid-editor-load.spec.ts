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
  try {
    await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
    await requested;
    await page.locator('.astrid-beta').first().click();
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
