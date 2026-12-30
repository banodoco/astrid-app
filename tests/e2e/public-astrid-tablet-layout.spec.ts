import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2 });

test('portrait pins both edges and keeps the mode buttons tappable during a slow opening and rotation', async ({ page }) => {
  test.setTimeout(120_000);
  let mount!: () => void;
  let decode!: () => void;
  const editor = new Promise<void>(resolve => { mount = resolve; });
  const film = new Promise<void>(resolve => { decode = resolve; });
  await page.route(/\/(?:preview-editor-[\da-f]+\.js|PublicAstridMountedEditor(?:\.tsx|-[\w-]+\.js))(?:\?.*)?$/, async route => {
    await editor;
    await route.continue().catch(() => undefined);
  });
  await page.route('**/astrid/light-study/first-light.mp4', async route => {
    await film;
    await route.continue().catch(() => undefined);
  });

  const root = page.locator('.astrid-public-site');
  const stage = root.locator('.astrid-editor-stage');
  const toggle = root.locator('.astrid-audience-switch');
  const next = root.locator('.j-page-links a:last-child');
  const fits = () => root.evaluate(site => {
    const box = (selector: string) => site.querySelector(selector)!.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    const full = (b: DOMRect) => Math.abs(b.left) < 1 && Math.abs(b.right - width) < 1;
    const inside = (b: DOMRect) => b.width > 0 && b.left >= 0 && b.right <= width && b.bottom <= innerHeight;
    return document.documentElement.scrollWidth === width && scrollX === 0 &&
      full(box('.astrid-landing-grid')) && full(box('.j-page-rule')) &&
      inside(box('.astrid-editor-stage')) && inside(box('.j-page-links a:last-child'));
  });
  try {
    await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
    await expect(stage).toHaveAttribute('data-revealed', 'false');
    await expect.poll(fits).toBe(true);
    const panes = stage.locator('.astrid-editor-surfaces');
    await expect.poll(() => panes.evaluate(el => ['::before', '::after'].every(
      part => getComputedStyle(el, part).content !== 'none',
    ))).toBe(true);
    mount();
    await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 45_000 });
    await expect(stage).toHaveAttribute('data-astrid-media-ready', 'false');
    await expect.poll(() => panes.evaluate(el => ['::before', '::after'].every(
      part => getComputedStyle(el, part).content === 'none',
    ))).toBe(true);

    // In the old layout the heading intercepted these taps despite both
    // controls having in-bounds rectangles. Exercise the actual touch path.
    await toggle.getByRole('button', { name: 'Agent' }).tap();
    await expect(root).toHaveAttribute('data-audience', 'agent');
    await expect(stage.locator('[data-astrid-mink-circle]')).toBeHidden();
    for (const [width, height] of [[1180, 718], [768, 1024], [834, 1194], [1024, 1366], [820, 1078]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(fits).toBe(true);
      await expect(toggle).toBeInViewport({ ratio: 1 });
    }
    await toggle.getByRole('button', { name: 'App' }).tap();
    await expect(root).toHaveAttribute('data-audience', 'app');
    await next.tap();
    await expect(root).toHaveAttribute('data-journey', '2');
    await expect(stage.locator('[data-astrid-mink-circle]')).toBeHidden();
    await expect(root.locator('#generate-title')).toBeInViewport({ ratio: 1 });
    await expect.poll(fits).toBe(true);
  } finally {
    mount();
    decode();
  }
});
