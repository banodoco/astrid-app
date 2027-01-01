import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

test('Amber orbit appears over the lake on a phone even without decoded video', async ({ page }) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route('**/astrid/**/*.mp4', (route) => route.fulfill({ status: 503, body: 'Video unavailable' }));
  await page.goto('/home#extend', { waitUntil: 'domcontentloaded' });
  const stage = page.locator('.astrid-editor-stage');
  await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 60_000 });
  await expect(page.locator('main[data-journey="4"]')).toHaveAttribute('data-journey-settled', 'true');
  await page.getByRole('tab', { name: 'Preview', exact: true }).tap();
  await expect(page.locator('.j-orbit')).toBeVisible();
  const preview = stage.locator('.astrid-player-surface .j-orbit-film');
  const wire = page.locator('.j-stack[data-layer="4"] .j-cable');
  await expect(wire).toHaveAttribute('data-routing', 'true');
  await expect(preview).toHaveCount(0);
  await expect(preview.locator('canvas')).toBeVisible();
  await expect(wire).not.toHaveAttribute('data-routing');
  await preview.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)).then(() => {}));
  await expect(stage).toHaveAttribute('data-astrid-media-ready', 'false');

  // A poster can cover a visible, fully painted canvas. Inspect the composited
  // plate, inset from the orange selection border and the connector socket.
  const box = (await preview.boundingBox())!;
  const image = await page.screenshot({
    clip: { x: box.x + 10, y: box.y + 6, width: box.width - 20, height: box.height - 12 },
    scale: 'css',
  });
  const amber = await page.evaluate(async (png) => {
    const picture = new Image();
    picture.src = 'data:image/png;base64,' + png;
    await picture.decode();
    const sample = document.createElement('canvas');
    sample.width = picture.width;
    sample.height = picture.height;
    const ctx = sample.getContext('2d')!;
    ctx.drawImage(picture, 0, 0);
    const { data } = ctx.getImageData(0, 0, sample.width, sample.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 220 && data[i + 1] > 96 && data[i + 1] < 198 && data[i + 2] < 76) count++;
    }
    return count;
  }, image.toString('base64'));
  expect(amber).toBeGreaterThan(50);
});
