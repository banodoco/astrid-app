import { expect, test } from '@playwright/test';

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
