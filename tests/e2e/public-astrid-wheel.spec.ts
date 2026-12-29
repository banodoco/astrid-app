import { expect, test } from '@playwright/test';

test.use({ isMobile: false, hasTouch: false, viewport: { width: 1440, height: 900 } });

test('desktop wheel gestures over the App preview move the page and leave zoom to the browser', async ({ page }) => {
  await page.goto('/home?experience=app');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  const timeline = page.locator('.astrid-timeline-surface .timeline-scroll');
  const inspector = page.locator('.astrid-inspector-surface [role="tabpanel"] > .overflow-auto:visible');
  const pageY = () => page.evaluate(() => window.scrollY);

  // Locator.hover() can scroll a transformed sticky panel into view and
  // start the next chapter before the first wheel event. Move in place.
  for (const target of [timeline, inspector, page.locator('.astrid-player-surface')]) {
    await expect(target).toBeInViewport();
    const point = await target.evaluate((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x: Math.floor(x + width / 2), y: Math.floor(y + height / 2) };
    });
    await page.mouse.move(point.x, point.y);
    expect(await pageY()).toBe(0);
    const top = await target.evaluate((node) => node.scrollTop);
    for (const delta of [40, -40]) {
      expect(await target.evaluate((node, { x, y }) => node.contains(document.elementFromPoint(x, y)), point)).toBe(true);
      await page.mouse.wheel(4, delta);
      await expect.poll(pageY).toBe(delta > 0 ? 40 : 0);
      expect(await target.evaluate((node) => node.scrollTop)).toBe(top);
    }
  }

  for (const key of ['ctrlKey', 'metaKey']) {
    const allowed = await timeline.evaluate((node, modifier) =>
      node.dispatchEvent(new WheelEvent('wheel', {
        bubbles: true, cancelable: true, deltaY: -30, [modifier]: true,
      })), key);
    expect(allowed).toBe(true);
  }
});
