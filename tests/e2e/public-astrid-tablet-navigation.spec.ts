import { expect, test } from '@playwright/test';
import { verticalTouch } from './support/verticalTouch';

const portrait = { width: 820, height: 1078 };
test.use({ hasTouch: true, isMobile: true, viewport: portrait, contextOptions: { reducedMotion: 'no-preference' } });

test('tablet rotation fits a portrait visual viewport before landscape layout catches up', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 1042 });
  await page.goto('/home#extend');
  const site = page.locator('.astrid-public-site');
  await expect(site).toHaveAttribute('data-journey', '4', { timeout: 60_000 });
  const resizeVisualFrame = (width: number, scale = 1) => page.evaluate(([width, scale]) => {
    const viewport = window.visualViewport!;
    Object.defineProperties(viewport, {
      width: { configurable: true, value: width },
      height: { configurable: true, value: 1042 / scale },
      scale: { configurable: true, value: scale },
    });
    viewport.dispatchEvent(new Event('resize'));
  }, [width, scale]);
  await resizeVisualFrame(820);
  for (const selector of ['.j-rooms', '.j-page-rule', '.j-stage', '.j-chapter[data-present=true] .j-note']) {
    await expect.poll(() => site.locator(selector).evaluate(el => {
      const { left, right } = el.getBoundingClientRect();
      return left >= -1 && right <= 821 && Math.abs((left + right) / 2 - 410) < 2;
    }), selector).toBe(true);
  }
  const next = page.getByRole('link', { name: /Next chapter/ });
  await expect.poll(() => next.evaluate(el => el.getBoundingClientRect().right)).toBeLessThan(820);
  await resizeVisualFrame(410, 2);
  await expect(site.locator('.j-rooms')).toHaveCSS('width', '820px');
  await resizeVisualFrame(820);
  await next.tap();
  await expect(site).toHaveAttribute('data-journey', '5');
  await resizeVisualFrame(1180);
  await expect(site.locator('.j-rooms')).toHaveCSS('width', '1180px');
});

test('tablet releases take one chapter step in either orientation and preserve history', async ({ page, browserName }) => {
  await page.goto('/home#extend');
  const site = page.locator('.astrid-public-site');
  await expect(site).toHaveAttribute('data-chapter-deck', '', { timeout: 60_000 });
  await expect(site).toHaveAttribute('data-journey', '4');
  const landed = async (id: string, section: string) => {
    await expect(page).toHaveURL('/home#' + id);
    await expect(site).toHaveAttribute('data-journey', section);
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await expect.poll(() => site.locator(section === '5' ? '.j-finale' : '.j-track')
      .evaluate((el) => Math.abs(el.getBoundingClientRect().top))).toBeLessThan(2);
  };
  const start = await page.evaluate(() => history.length);
  // A short directional release and a long release each advance exactly one stop.
  await verticalTouch(page, browserName, 6, [600, 580, 563]);
  await landed('vision', '5');
  await verticalTouch(page, browserName, 814, [250, 450, 650, 850]);
  await landed('extend', '4');
  await page.getByRole('link', { name: /Previous chapter/ }).tap();
  await landed('edit', '3');
  expect(await page.evaluate(() => history.length)).toBe(start + 3);
  await page.goBack();
  await landed('extend', '4');
  await page.goForward();
  await landed('edit', '3');

  await page.setViewportSize({ width: 1180, height: 718 });
  await landed('edit', '3');
  await expect(site).toHaveAttribute('data-chapter-deck', '');
  await verticalTouch(page, browserName, 1174, [450, 430, 413]);
  await landed('extend', '4');
  await verticalTouch(page, browserName, 6, [450, 430, 413]);
  await landed('vision', '5');
  await expect(page.getByRole('link', { name: /Read the full vision/ })).toBeInViewport();
  await verticalTouch(page, browserName, 6, [220, 240, 257]);
  await landed('extend', '4');
  await page.setViewportSize(portrait);
  await landed('extend', '4');
  await page.keyboard.press('PageUp');
  await landed('edit', '3');
});
