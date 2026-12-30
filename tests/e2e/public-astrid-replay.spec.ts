import { expect, test, type Page } from '@playwright/test';
import { fixJourneyTime } from './support/journeyTime';

test.use({ timezoneId: 'UTC', deviceScaleFactor: 1 });

// The scrolled-away phone header stays mounted for the reverse transition.
// Playwright's role selector includes inert elements in that retained subtree.
const mink = (page: Page) => page.getByRole('button', { name: 'Watch a day go by' })
  .and(page.locator('button:not([inert] *)'));
async function move(page: Page, id: string, section: number) {
  await page.locator('#' + id).evaluate(node => {
    if (node.closest('[data-chapter-deck]')) location.hash = node.id;
    else node.scrollIntoView({ behavior: 'instant' });
  });
  await expect(page.locator('.astrid-public-site')).toHaveAttribute('data-journey', String(section));
}

test('the mink plays the day in place through a chapter change and from the closing sky', async ({ page, isMobile, browserName }) => {
  test.setTimeout(90_000);
  await page.setViewportSize(isMobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await fixJourneyTime(page, '2026-03-20T12:00:00Z');
  await page.goto('/home?experience=app');
  const home = page.locator('.astrid-public-site');
  const day = mink(page);
  await expect(day).toBeInViewport();
  const original = await day.elementHandle();
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 25_000,
  });
  for (const [id, index] of [['generate', 2], ['edit', 3], ['extend', 4], ['vision', 5]] as const) {
    await move(page, id, index);
    await expect(day).toBeInViewport({ ratio: 0.99 });
    if (!isMobile) expect(await day.evaluate((node, start) => node === start, original)).toBe(true);
    if (index === 2 || index === 4) continue;
    const before = await page.evaluate(() => scrollY);
    await expect(home).toHaveAttribute('data-theme', 'light');
    if (isMobile) await day.tap();
    else await day.click();
    await expect(home).toHaveAttribute('data-theme', 'dark', { timeout: 8500 });
    expect(Math.abs(await page.evaluate(() => scrollY) - before)).toBeLessThan(2);
    if (index === 3) await move(page, 'extend', 4);
    await expect(home).toHaveAttribute('data-theme', 'light', { timeout: 8500 });
    await expect(page.locator('.astrid-brand-mink-button')).toHaveAttribute('data-pose', 'profile');
    await expect(home).toHaveAttribute('data-journey', String(index === 3 ? 4 : 5));
  }
  // The Linux WebKit runner advertises an Apple GPU while rendering the
  // desktop iframe on the CPU. Exercise the poster route for this return.
  // Phone WebGL draws and the full-motion journey above stay enabled.
  if (!isMobile && browserName === 'webkit') await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('link', { name: 'Read the full vision' }).click();
  await expect(page.locator('.astrid-vision')).toBeVisible();
  await expect(day).toHaveCount(0);
  await page.getByRole('link', { name: 'Astrid home', exact: true }).click();
  await expect(home).toHaveAttribute('data-astrid-lifecycle', 'active');
  await expect(page.locator('.astrid-brand-mink-button')).toHaveAttribute('data-pose', 'profile');
});

test('the closing social links match the hero and clear the actions without a footer mascot', async ({ page, isMobile }) => {
  const sizes = isMobile ? [[390, 844], [320, 568], [844, 390], [744, 1133], [1366, 1024]] :
    [[1728, 975], [1100, 580], [1440, 820]];
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home?experience=app');
  const links = (scope: string) => page.locator(scope + ' .astrid-social-links a').evaluateAll(nodes =>
    nodes.map(node => [node.getAttribute('aria-label'), node.getAttribute('href')]));
  await expect(page.locator('#vision .astrid-social-links a')).toHaveCount(3);
  expect(await links('#vision')).toEqual(await links('.astrid-hero-note'));
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await move(page, 'vision', 5);
    await expect.poll(() => page.locator('#vision').evaluate(panel => {
      const row = panel.querySelector('.astrid-social-links')!;
      const box = row.getBoundingClientRect();
      return Math.abs(box.left + box.width / 2 - innerWidth / 2) < 1 &&
        box.top > panel.querySelector('.j-finale-actions')!.getBoundingClientRect().bottom &&
        !panel.querySelector('.j-lookup, .j-star') &&
        box.bottom <= innerHeight && Array.from(row.querySelectorAll('a')).every(node => {
          const r = node.getBoundingClientRect();
          return r.width >= 44 && r.height >= 44 && node.contains(document.elementFromPoint(r.x + 22, r.y + 22));
        });
    }), width + '×' + height).toBe(true);
  }
});
