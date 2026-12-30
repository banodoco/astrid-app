import { expect, test } from '@playwright/test';

test('the Agent conversation keeps a single avatar on the round trip', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const sizes = isMobile ? [[390, 844], [820, 1042], [1180, 690], [820, 1042, 1180, 690]] : [[1440, 900]];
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
      const profile = button.querySelector('img')!;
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
          if (getComputedStyle(profile).content.includes('mink-front'))
            root.setAttribute('data-test-front-facing', 'true');
          const pic = button.getBoundingClientRect();
          const box = frame.getBoundingClientRect();
          if (pic.left + pic.width / 2 < box.left || pic.top + pic.height / 2 < box.top ||
              pic.left + pic.width / 2 > box.right || pic.top + pic.height / 2 > box.bottom)
            root.setAttribute('data-test-lost-icon', 'true');
          // A phone scales the actual card to a button. Its tiny header
          // portrait is inside the disc, not a second full-size avatar.
          const target = innerWidth <= 640 ? hero.getBoundingClientRect() : face.getBoundingClientRect();
          const dx = pic.left + pic.width / 2 - target.left - target.width / 2;
          const dy = pic.top + pic.height / 2 - target.top - target.height / 2;
          if (real && Math.hypot(dx, dy) > 32 && !root.hasAttribute('data-test-second-chat')) {
            root.setAttribute('data-test-second-chat', JSON.stringify({
              width: innerWidth, height: innerHeight, away, dx, dy,
              card: hero.getBoundingClientRect().width, frame: box.width,
              opacity: [getComputedStyle(hero).opacity, getComputedStyle(inbox).opacity],
            }));
          }
        }
        if (left && !away && !flying && real && hero.getBoundingClientRect().width > 200) {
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
        if (innerWidth <= 640) {
          // The phone clips the frame to its lower-right corner.
          if (!getComputedStyle(el).clipPath.startsWith('inset(')) return Infinity;
          return Math.abs(frame.right - face.right) + Math.abs(frame.bottom - face.bottom);
        }
        return Math.abs(frame.width - face.width) + Math.abs(frame.height - face.height);
      })).toBeLessThan(1);
      await page.getByRole('link', { name: /Previous chapter/ }).tap();
    } else await page.mouse.wheel(0, -height);
    await expect(site).toHaveAttribute('data-journey', '1');
    await expect(site).toHaveAttribute('data-test-chat-returned', 'true');
    await expect(site.locator('.astrid-callouts > article').last()).toBeInViewport();
    expect(await site.getAttribute('data-test-chat-gap')).toBeNull();
    expect(await site.getAttribute('data-test-lost-icon')).toBeNull();
    expect(await site.getAttribute('data-test-second-chat')).toBeNull();
    expect(await site.getAttribute('data-test-front-facing')).toBeNull();
  }
});

test('the phone launcher stays where the Agent window lands', async ({ isMobile, page }) => {
  test.skip(!isMobile, 'Only the phone folds the window into the editor corner');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent', { waitUntil: 'domcontentloaded' });
  const site = page.locator('.astrid-public-site');
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  await page.evaluate(() => document.fonts.ready);
  await site.locator('.astrid-minimize').tap();
  await expect(site).toHaveAttribute('data-audience', 'app');
  const drift = await site.evaluate(async (root) => {
    const launcher = root.querySelector('.astrid-agent-launcher')!;
    const points = [];
    const start = performance.now();
    while (performance.now() - start < 1150) {
      await new Promise(requestAnimationFrame);
      if (root.hasAttribute('data-phone-fold') || getComputedStyle(launcher).visibility === 'hidden') continue;
      const rect = launcher.getBoundingClientRect();
      points.push([rect.left + rect.width / 2, rect.top + rect.height / 2]);
    }
    if (points.length < 2) throw new Error('The launcher never settled');
    const [x, y] = points.at(-1)!;
    return Math.max(...points.map(([a, b]) => Math.hypot(a - x, b - y)));
  });
  expect(drift).toBeLessThan(2);
});
