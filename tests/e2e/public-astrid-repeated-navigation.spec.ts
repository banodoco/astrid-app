import { expect, test } from '@playwright/test';

test.use({
  isMobile: true,
  hasTouch: true,
  viewport: { width: 390, height: 844 },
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
  const landed = async (id: string, section: string) => {
    await expect(page).toHaveURL(new RegExp('#' + id + '$'));
    await expect(site).toHaveAttribute('data-journey', section);
    await expect
      .poll(() => page.locator('#' + id).evaluate((el) => Math.abs(el.getBoundingClientRect().top)))
      .toBeLessThan(2);
  };
  await down.tap();
  await landed('generate', '2');
  await up.tap();
  await landed('tour-start', '1');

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
        return height > 24 && el.closest('a')?.contains(hit);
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
  await landed('generate', '2');
  await page.goBack();
  await landed('tour-start', '1');
  await down.tap();
  await landed('generate', '2');
});
