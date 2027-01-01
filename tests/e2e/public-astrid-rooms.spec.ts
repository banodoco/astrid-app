import { expect, test } from '@playwright/test';
import { visionFixture } from '../fixtures/public-vision';

const visionScript = /\/PublicAstridVision(?:-[\w-]+\.js|\.tsx)(?:\?.*)?$/;
const homeScript = /\/PublicAstridShell(?:-[\w-]+\.js|\.tsx)(?:\?.*)?$/;
const editorScript = /\/(?:preview-editor-[\da-f]+\.js|PublicAstridMountedEditor\.tsx)(?:\?.*)?$/;

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/vision-published/vision.json', route => route.fulfill({ json: visionFixture() }));
});

test('direct Vision waits for a Home visit to request the shell and editor, even with repeated taps', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', request => scripts.push(request.url()));
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route(homeScript, async route => { await hold; await route.continue(); });
  await page.goto('/vision', { waitUntil: 'domcontentloaded' });
  const brand = page.locator('.astrid-vision-brand');
  await expect(brand).toBeVisible();
  expect(scripts.some(url => homeScript.test(url) || editorScript.test(url))).toBe(false);
  const historyLength = await page.evaluate(() => history.length);
  try {
    const loading = page.waitForRequest(homeScript);
    await brand.click();
    await loading;
    await brand.click();
    expect(await page.evaluate(() => history.length)).toBe(historyLength + 1);
  } finally { release(); }
  await expect(page.locator('.astrid-public-site')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/vision$/);
  await expect(brand).toBeVisible();
});

test('a late failed Vision import after Back cannot reload the active editor', async ({ page }) => {
  let documents = 0;
  let requests = 0;
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++;
    if (visionScript.test(request.url())) requests++;
  });
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route(visionScript, async route => {
    await hold;
    await route.fulfill({ status: 404, contentType: 'text/plain', body: 'Unavailable' });
  });
  await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
  const stage = page.locator('.astrid-editor-stage');
  await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 30_000 });
  expect(requests).toBe(0);
  const original = await stage.evaluateHandle(element => element);
  const failed = page.waitForResponse(visionScript);
  try {
    const loading = page.waitForRequest(visionScript);
    await page.locator('.astrid-beta').first().click();
    await loading;
    await page.goBack();
    await expect(page).toHaveURL(/\/home\?experience=app$/);
  } finally { release(); }
  // A rejected module preload can end as a failed request without emitting
  // requestfinished. Join the browser's module map and wait for its rejection.
  const response = await failed;
  expect(response.status()).toBe(404);
  await page.evaluate(async url => {
    await import(url).catch(() => undefined);
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }, response.url());
  expect(await original.evaluate(element => element.isConnected)).toBe(true);
  await expect(stage).toBeVisible();
  expect(documents).toBe(1);
});
