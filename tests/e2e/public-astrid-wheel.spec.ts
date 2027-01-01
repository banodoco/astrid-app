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
    expect(await target.evaluate((node, { x, y }) => node.contains(document.elementFromPoint(x, y)), point)).toBe(true);
    // Observe the actual native displacement, even on a slow paint where
    // polling would see only the return to the opening.
    await page.evaluate(() => {
      delete document.body.dataset.scrolled;
      window.addEventListener('scroll', () => { document.body.dataset.scrolled = String(scrollY); }, { once: true });
    });
    await page.mouse.wheel(4, 40);
    await expect(page.locator('body')).toHaveAttribute('data-scrolled', '40');
    await page.mouse.wheel(4, -40);
    await expect.poll(pageY).toBe(0);
    expect(await target.evaluate((node) => node.scrollTop)).toBe(top);
  }

  for (const key of ['ctrlKey', 'metaKey']) {
    const allowed = await timeline.evaluate((node, modifier) =>
      node.dispatchEvent(new WheelEvent('wheel', {
        bubbles: true, cancelable: true, deltaY: -30, [modifier]: true,
      })), key);
    expect(allowed).toBe(true);
  }
});

test('desktop release carries the scroll into a chapter and recenters a small nudge', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  const centers = await page.locator('.j-story .j-note').evaluateAll(nodes =>
    nodes.map(node => {
      const box = node.getBoundingClientRect();
      return Math.round(scrollY + box.top + (box.height - innerHeight) / 2);
    }),
  );
  expect(centers).toHaveLength(3);
  const position = () => page.evaluate(() => scrollY);
  const waitForPosition = (y: number) => expect.poll(async () => Math.abs(await position() - y)).toBeLessThanOrEqual(1);
  const moveTo = async (y: number) => page.mouse.wheel(0, y - await position());
  await page.mouse.move(160, 450);
  for (const center of centers) {
    await moveTo(center - 280);
    await waitForPosition(center);
    // A short nudge can scroll freely but must not strand the reader.
    await page.mouse.wheel(0, 52);
    await page.waitForTimeout(500);
    await waitForPosition(center);
  }
  const vision = await page.locator('#vision').evaluate(el =>
    Math.min(scrollY + el.getBoundingClientRect().top, document.documentElement.scrollHeight - innerHeight),
  );
  // The text can already be in the scene with over half a screen left.
  await moveTo(vision - 512);
  await waitForPosition(vision);
  await page.mouse.wheel(0, -120);
  await page.waitForTimeout(500);
  await waitForPosition(vision);
  await moveTo(centers[1] + 250);
  await waitForPosition(centers[1]);
  await moveTo(245);
  await waitForPosition(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await moveTo(centers[0] + 90);
  await waitForPosition(centers[0] + 90);
  await page.waitForTimeout(500);
  expect(Math.abs(await position() - (centers[0] + 90))).toBeLessThanOrEqual(1);
});

test('the example that opens also owns the desktop wheel landing in either direction', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  const stops = await page.evaluate(() => [
    0,
    ...Array.from(document.querySelectorAll('.j-story .j-note'), node => {
      const box = node.getBoundingClientRect();
      return scrollY + box.top + (box.height - innerHeight) / 2;
    }),
    Math.min(scrollY + document.querySelector('#vision')!.getBoundingClientRect().top,
      document.documentElement.scrollHeight - innerHeight),
  ]);
  expect(stops).toHaveLength(5);
  await page.mouse.move(160, 450);
  const settle = async (delta: number, section: number) => {
    await page.mouse.wheel(0, delta);
    await expect.poll(() => page.evaluate(([number, stop]) =>
      Number(document.querySelector('main[data-journey]')?.getAttribute('data-journey')) === number &&
      Math.abs(scrollY - stop) <= 1, [section, stops[section - 1]]),
    { message: 'align example and heading for section ' + section }).toBe(true);
  };
  // Each tick opens the example while its heading is still outside
  // the old attraction radius. No follow-up input should be needed.
  await settle(108, 2);
  await settle(279, 3);
  await settle(279, 4);
  await settle(486, 5);
  await settle(-690, 4);
  await settle(-435, 3);
  await settle(-435, 2);
  await settle(-495, 1);
  // One flick can pass the first example altogether.
  await settle(1098, 3);
  // Release before the visual handoff, including the long gap from
  // Vision. Each used to leave the page parked between two headings.
  await settle(171, 4);
  await settle(405, 5);
  await settle(-459, 4);
  await settle(-324, 3);
  await settle(-297, 2);
  await settle(-297, 1);
});
