import { expect, test } from '@playwright/test';

const portrait = { width: 820, height: 1078 };
test.use({ hasTouch: true, isMobile: true, viewport: portrait, reducedMotion: 'no-preference' });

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
  const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  const drag = async (x: number, ys: number[]) => {
    if (cdp) {
      for (const [i, y] of ys.entries()) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: i === 0 ? 'touchStart' : 'touchMove',
          touchPoints: [{ x, y }],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return;
    }
    // WebKit exposes atomic taps only. Send the contact path to the
    // element at the given coordinates, then tap real screen positions.
    await page.evaluate(({ x, ys }) => {
      const target = document.elementFromPoint(x, ys[0])!;
      for (const [i, y] of [...ys, ys[ys.length - 1]].entries()) {
        const finger = { clientX: x, clientY: y, identifier: 1 };
        const type = i === 0 ? 'touchstart' : i === ys.length ? 'touchend' : 'touchmove';
        target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
          touches: type === 'touchend' ? [] : [finger], changedTouches: [finger],
        }));
      }
    }, { x, ys });
  };
  const anchor = async (id: string) => {
    await expect(page).toHaveURL('/home#' + id);
    await expect.poll(() => page.locator('#' + id).evaluate((el) => Math.abs(el.getBoundingClientRect().top)))
      .toBeLessThan(2);
  };

  // Hold the sheet mid-exit so the reversal always interrupts the
  // animation, even if a slow browser cannot deliver a second swipe in time.
  await page.locator('.j-page-range.j-pocket').evaluate((pin) => {
    pin.addEventListener('animationstart', (event) => {
      if (event.target !== pin) return;
      for (const node of [pin, document.querySelector('#extend .j-page-range')!]) {
        for (const animation of node.getAnimations()) {
          animation.pause();
          animation.currentTime = Number(animation.effect!.getTiming().duration) / 2;
        }
      }
    });
  });
  const start = await page.evaluate(() => history.length);
  await drag(down.x, [down.y, down.y - 42, down.y - 118]);
  await anchor('vision');
  await expect.poll(() => page.locator('.j-page-links').evaluate((links) => {
    const box = links.getBoundingClientRect();
    const rule = links.querySelector('.j-page-rule')!.getBoundingClientRect();
    const copy = document.querySelector('#extend .j-note')!.getBoundingClientRect();
    return rule.top < innerHeight && rule.top > box.top + 10 && Math.abs(copy.top - rule.top) < 2;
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
