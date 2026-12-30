import { expect, test, type Page } from '@playwright/test';

test.use({
  isMobile: true,
  hasTouch: true,
  viewport: { width: 390, height: 844 },
});

async function landed(page: Page, id: string, section: string) {
  await expect(page).toHaveURL(new RegExp('#' + id + '$'));
  await expect(page.locator('.astrid-public-site')).toHaveAttribute('data-journey', section);
  // The fragment can change before the browser finishes snapping.
  await expect
    .poll(() =>
      page.locator('#' + id).evaluate(async (el) => {
        let error = 0;
        for (let frame = 0; frame < 3; frame++) {
          await new Promise(requestAnimationFrame);
          error = Math.max(error, Math.abs(el.getBoundingClientRect().top));
        }
        return error;
      }),
    )
    .toBeLessThan(2);
}

test('a second contact during a flick back to the hero keeps the next chapter links usable', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Needs native touch movement between press and release');
  await page.setViewportSize({ width: 393, height: 792 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  const cdp = await page.context().newCDPSession(page);
  const up = page.getByRole('link', { name: /Previous chapter/ });
  const down = page.getByRole('link', { name: /Next chapter/ });
  const site = page.locator('.astrid-public-site');
  // Flick into Generate, then touch the same part of the sheet twice.
  // The disabled Up target may be gone by the time the second tap hits.
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 50, y: 586 }] });
  for (let i = 1; i <= 6; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: 50, y: Math.round(586 - 388 * i / 6) }],
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(site).toHaveAttribute('data-journey', '2');
  const box = (await up.boundingBox())!;
  const tap = () => page.touchscreen.tap(Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2));
  await tap();
  await tap();
  await landed(page, 'tour-start', '1');
  await down.tap();
  await landed(page, 'generate', '2');
  await up.tap();
  await landed(page, 'tour-start', '1');
});

test('the Open-source tools arrow survives a toolbar resize on a return visit', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent');
  const site = page.locator('.astrid-public-site');
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  const down = page.getByRole('link', { name: /Next chapter/ });
  const up = page.getByRole('link', { name: /Previous chapter/ });
  await down.tap();
  await landed(page, 'generate', '2');
  await up.tap();
  await landed(page, 'tour-start', '1');

  const card = site.locator('article[data-callout="tools"]');
  await card.locator('.astrid-callout-toggle').tap();
  await expect(card).toHaveAttribute('data-open', 'true');
  const arrow = card.locator('.astrid-callout-destination');
  // Measuring the icon directly avoids scrolling a child of the sticky
  // editor into view, which would move the chapter behind it.
  await expect
    .poll(() =>
      arrow.evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        const hit = document.elementFromPoint(x + width / 2, y + height / 2);
        // The small arrow and the sentence together form one full-size link.
        const link = el.closest('a');
        return height > 0 && !!link && link.getBoundingClientRect().height >= 44 && link.contains(hit);
      }),
    )
    .toBe(true);
  const box = (await arrow.boundingBox())!;
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  const shorter = { width: 390, height: 716 };
  if (browserName === 'chromium') {
    // When the toolbar moves the card away from a stationary thumb,
    // touchend still targets the link but the browser can click the editor.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await page.setViewportSize(shorter);
    await expect.poll(async () => (await arrow.boundingBox())!.y).toBeLessThan(box.y - 44);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    // WebKit exposes atomic taps only. Resize immediately after release.
    await page.touchscreen.tap(x, y);
    await page.setViewportSize(shorter);
  }
  await landed(page, 'generate', '2');
  await page.goBack();
  await landed(page, 'tour-start', '1');
  await down.tap();
  await landed(page, 'generate', '2');
});

test('a press on the returning chapter bar survives a resize after reading Vision', async ({
  page,
  browserName,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 714 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home#extend');
  const site = page.locator('.astrid-public-site');
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
  const up = page.getByRole('link', { name: /Previous chapter/ });
  const down = page.getByRole('link', { name: /Next chapter/ });
  const box = (await up.boundingBox())!;
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  await down.tap();
  await landed(page, 'vision', '5');
  await page.locator('#vision a[href="/vision"]').tap();
  await expect(site).toHaveAttribute('data-astrid-lifecycle', 'retained');
  await expect(page.locator('html')).not.toHaveAttribute('data-astrid-page-transition');

  // Skip the finale. Tap the returning bar as soon as the chapter is in
  // place. A locator would wait for the full-page snapshot to disappear.
  await page.evaluate(() => history.go(-2));
  await page.waitForSelector('.astrid-public-site[data-astrid-lifecycle="active"][data-journey="4"]');
  if (cdp) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(async () => (await up.boundingBox())!.y).toBeGreaterThan(box.y + 44);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.touchscreen.tap(x, y);
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await landed(page, 'edit', '3');
  await down.tap();
  await landed(page, 'extend', '4');
  await up.tap();
  await landed(page, 'edit', '3');
});
