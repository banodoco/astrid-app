import { expect, test } from '@playwright/test';

test.describe('first clip before editor download', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('plays and scrubs the first clip while the editor is held, then carries playback into the timeline', async ({ page }) => {
    const script = /\/(?:assets\/preview-editor-[\da-f]+\.js|PublicAstridMountedEditor\.tsx)(?:\?.*)?$/;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route(script, async route => {
      await pending;
      await route.continue().catch(() => undefined);
    });
    let requests = 0;
    page.on('request', request => {
      if (request.url().includes('/astrid/light-study/first-light.mp4')) requests++;
    });
    const stage = page.locator('.astrid-editor-stage');
    const early = stage.locator('[data-opening-preview]');
    const clip = early.locator('video');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    try {
      await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
      await expect(early).toBeVisible({timeout: 10_000});
      await expect(stage).toHaveAttribute('data-revealed', 'false');
      await early.getByRole('button', {name: 'Play first clip'}).tap();
      await expect.poll(() => clip.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.1);
      await early.getByRole('button', {name: 'Pause first clip'}).tap();
      const seek = early.getByRole('slider');
      await seek.press('Home');
      await seek.press('ArrowRight');
      await expect.poll(() => clip.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
      await early.getByRole('button', {name: 'Play first clip'}).tap();
      await expect.poll(() => clip.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(1.1);
    } finally { release(); }

    await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 30_000 });
    await expect(early).toHaveCount(0);
    const controls = stage.locator('.astrid-preview-transport-outlet');
    await expect(controls.getByRole('button', {name: 'Pause', exact: true})).toBeVisible();
    await expect.poll(() => stage.locator('[data-preview-presented-frame]').first()
      .evaluate(el => Number(el.getAttribute('data-preview-presented-frame')))).toBeGreaterThan(33);
    await controls.getByRole('button', {name: 'Pause', exact: true}).tap();
    expect(requests).toEqual(1);
  });

  test('keeps a paused keyboard seek and returns focus to the full player', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 940 });
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route(/\/(?:assets\/preview-editor-[\da-f]+\.js|PublicAstridMountedEditor\.tsx)(?:\?.*)?$/, async route => {
      await pending;
      await route.continue().catch(() => undefined);
    });
    const stage = page.locator('.astrid-editor-stage');
    const early = stage.locator('[data-opening-preview]');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    try {
      await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
      await expect(early).toBeVisible({ timeout: 15_000 });
      const seek = early.getByRole('slider');
      await seek.press('Home');
      await seek.press('ArrowRight');
      await seek.press('ArrowRight');
      await expect(seek).toBeFocused();
      await expect.poll(() => early.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(0.2, 1);
    } finally { release(); }

    await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 30_000 });
    await expect(stage.locator('.astrid-preview-transport-outlet').getByRole('button', { name: 'Play', exact: true })).toBeFocused();
    await expect.poll(() => stage.locator('[data-preview-presented-frame]').first()
      .evaluate(el => Number(el.getAttribute('data-preview-presented-frame')))).toBeGreaterThan(3);
  });
});

test('leaving the running first clip for Vision stops it and keeps a single transfer on return', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const script = /\/(?:assets\/preview-editor-[\da-f]+\.js|PublicAstridMountedEditor\.tsx)(?:\?.*)?$/;
  await page.route(script, async route => {
    await pending;
    await route.continue().catch(() => undefined);
  });
  let requests = 0;
  page.on('request', request => {
    if (request.url().includes('/astrid/light-study/first-light.mp4')) requests++;
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const stage = page.locator('.astrid-editor-stage');
  const early = stage.locator('[data-opening-preview]');
  try {
    await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
    await expect(early).toBeVisible({ timeout: 15_000 });
    await early.getByRole('button', { name: 'Play first clip' }).click();
    const clip = await early.locator('video').evaluateHandle(video => video as HTMLVideoElement);
    await expect.poll(() => clip.evaluate(video => video.currentTime)).toBeGreaterThan(0.1);
    await page.locator('.astrid-beta').first().click();
    await expect(page.locator('.astrid-vision')).toBeVisible();
    await expect.poll(() => clip.evaluate(video => video.paused)).toBe(true);
    await expect(page.locator('[data-astrid-editor-root]')).toHaveCount(0);
    expect(requests).toEqual(1);
  } finally { release(); }

  await page.goBack();
  await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 30_000 });
  await expect(stage.locator('.astrid-preview-transport-outlet').getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  expect(requests).toEqual(1);
});
