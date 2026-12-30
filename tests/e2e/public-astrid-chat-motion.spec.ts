import { expect, test } from '@playwright/test';

test('the Agent conversation keeps a single avatar on the round trip', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const sizes = isMobile ? [[820, 1042], [1180, 690], [820, 1042, 1180, 690]] : [[1440, 900]];
  for (const [width, height, rotatedWidth, rotatedHeight] of sizes) {
    await page.setViewportSize({ width, height });
    await page.goto('/home?experience=agent', { waitUntil: 'domcontentloaded' });
    const site = page.locator('.astrid-public-site');
    await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    const avatar = site.locator('.astrid-chat-surface [data-conversation-presentation] img').first();
    await expect(avatar).toBeVisible();
    await expect(site.locator('.astrid-callouts > article')).toHaveCount(3);
    await page.evaluate(() => document.fonts.ready);

    // Check both the old plate and the corner control on the same frames.
    // Looking only at the two resting poses missed both a second chat
    // flattening into the timeline and a gap in the avatar on return.
    await site.evaluate((root) => {
      const hero = root.querySelector('.astrid-chat-surface')!;
      const face = hero.querySelector('[data-conversation-presentation] img')!;
      const button = root.querySelector('.j-chat-avatar')!;
      const frame = root.querySelector('.j-chat-frame')!;
      const inbox = root.querySelector('.j-inbox')!;
      let left = false;
      function sample() {
        const away = root.getAttribute('data-journey') !== '1';
        if (away) left = true;
        const real = getComputedStyle(face).visibility === 'visible' && Number(getComputedStyle(hero).opacity) > 0;
        const flying = getComputedStyle(button).visibility === 'visible' && Number(getComputedStyle(inbox).opacity) > 0;
        if (!real && !flying) root.setAttribute('data-test-chat-gap', 'true');
        if (flying) {
          const pic = button.getBoundingClientRect();
          const box = frame.getBoundingClientRect();
          if (pic.left + pic.width / 2 < box.left || pic.top + pic.height / 2 < box.top ||
              pic.left + pic.width / 2 > box.right || pic.top + pic.height / 2 > box.bottom)
            root.setAttribute('data-test-lost-icon', 'true');
          const target = face.getBoundingClientRect();
          if (real && Math.hypot(pic.left - target.left, pic.top - target.top) > 32)
            root.setAttribute('data-test-second-chat', 'true');
        }
        if (left && !away && !flying && real) {
          root.setAttribute('data-test-chat-returned', 'true');
          return;
        }
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });

    if (isMobile) await page.getByRole('link', { name: /Next chapter/ }).tap();
    else await page.mouse.wheel(0, height);
    await expect(site).toHaveAttribute('data-journey', '2');
    await expect(site).toHaveAttribute('data-journey-settled', 'true');
    const messenger = site.locator('.j-messenger');
    await expect(messenger).toHaveAttribute('data-open', String(!isMobile));
    await expect(messenger.locator('.j-chat-avatar')).toBeInViewport();
    if (isMobile) {
      if (rotatedWidth) {
        await page.setViewportSize({ width: rotatedWidth, height: rotatedHeight });
        await expect(site.locator('.j-rooms')).toHaveCSS('width', rotatedWidth + 'px');
      }
      await expect.poll(() => messenger.locator('.j-chat-frame').evaluate((el) => {
        const face = el.querySelector('.j-chat-avatar')!.getBoundingClientRect();
        const frame = el.getBoundingClientRect();
        return Math.abs(frame.width - face.width) + Math.abs(frame.height - face.height);
      })).toBeLessThan(1);
      await page.getByRole('link', { name: /Previous chapter/ }).tap();
    } else await page.mouse.wheel(0, -height);
    await expect(site).toHaveAttribute('data-journey', '1');
    await expect(site).toHaveAttribute('data-test-chat-returned', 'true');
    expect(await site.getAttribute('data-test-chat-gap')).toBeNull();
    expect(await site.getAttribute('data-test-lost-icon')).toBeNull();
    expect(await site.getAttribute('data-test-second-chat')).toBeNull();
  }
});
