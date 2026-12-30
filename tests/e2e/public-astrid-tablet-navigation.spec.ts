import { expect, test } from '@playwright/test';
import { verticalTouch } from './support/verticalTouch';

const portrait = { width: 820, height: 1078 };
test.use({ hasTouch: true, isMobile: true, viewport: portrait, contextOptions: { reducedMotion: 'no-preference' } });

test('a swipe into Vision releases the sheet and a quick reversal keeps both arrows live', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000);
  await page.goto('/home#extend');
  const site = page.locator('.astrid-public-site');
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  await expect(site).toHaveAttribute('data-journey', '4');
  const center = async (label: RegExp) => {
    const box = (await page.getByRole('link', { name: label }).boundingBox())!;
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  };
  const up = await center(/Previous chapter/);
  const down = await center(/Next chapter/);
  const drag = (x: number, ys: number[]) => verticalTouch(page, browserName, x, ys);
  const anchor = async (id: string) => {
    await expect(page).toHaveURL('/home#' + id);
    await expect.poll(() => page.locator('#' + id).evaluate((el) => Math.abs(el.getBoundingClientRect().top)))
      .toBeLessThan(2);
  };

  // Hold the sheet mid-exit so the reversal always interrupts the
  // animation, even if a slow browser cannot deliver a second swipe in time.
  await site.evaluate((root) => {
    const observer = new MutationObserver(() => {
      if (root.getAttribute('data-journey') !== '5') return;
      observer.disconnect();
      for (const animation of root.getAnimations({ subtree: true })) {
        if (animation.id !== 'vision-turn') continue;
        animation.pause();
        animation.currentTime = Number(animation.effect!.getTiming().duration) * 0.18;
      }
    });
    observer.observe(root, { attributeFilter: ['data-journey'] });
  });
  const start = await page.evaluate(() => history.length);
  await drag(down.x, [down.y, down.y - 42, down.y - 118]);
  await anchor('vision');
  await expect.poll(() => page.locator('.j-page-links').evaluate((links) => {
    const pin = document.querySelector('.j-messenger-pin')!.getBoundingClientRect();
    const rule = links.querySelector('.j-page-rule')!.getBoundingClientRect();
    const copy = document.querySelector('#extend .j-note')!.getBoundingClientRect();
    return rule.top > 0 && pin.bottom < innerHeight - 120 && Math.abs(copy.top - rule.top) < 2
      && Math.abs(copy.bottom - pin.bottom) < 2;
  })).toBe(true);
  await drag(128, [220, 240, 257]);
  // Use the pre-swipe coordinates. A locator would wait for movement to
  // end. This 18px drift is entirely inside the 52px Previous target.
  await drag(up.x, [up.y, up.y - 18]);
  await anchor('edit');
  await page.touchscreen.tap(down.x, down.y);
  await anchor('extend');
  expect(await page.evaluate(() => history.length)).toBe(start + 4);
  await page.setViewportSize({ width: 1180, height: 718 });
  await anchor('extend');
  const landscapeUp = await center(/Previous chapter/);
  // The same short flick must clear the threshold in both orientations.
  // Swiping on a Vision link should turn the chapter without following it.
  await drag(128, [257, 237, 220]);
  await anchor('vision');
  await expect(page.getByRole('link', { name: /Read the full vision/ })).toBeInViewport();
  const cta = await center(/Read the full vision/);
  await drag(cta.x, [cta.y, cta.y + 20, cta.y + 37]);
  await page.touchscreen.tap(landscapeUp.x, landscapeUp.y);
  await anchor('edit');
  expect(await page.evaluate(() => history.length)).toBe(start + 7);
  await page.setViewportSize(portrait);
  await anchor('edit');
  await page.touchscreen.tap(down.x, down.y);
  await anchor('extend');
});
