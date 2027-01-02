import { expect, test } from '@playwright/test';

const titles = ['Introduction', 'Unlock Open Models', 'Create with agents', 'Customize everything', 'The vision'];

test.use({ hasTouch: true, isMobile: true, viewport: { width: 393, height: 681 }, deviceScaleFactor: 1 });
test.setTimeout(75_000);

test('the chapter picker closes before jumping, keeps history and returns from Vision', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=app#generate');
  const site = page.locator('.astrid-public-site');
  const toggle = site.getByRole('button', { name: /^Chapters,/ });
  const menu = page.getByRole('dialog', { name: 'Jump to chapter' });
  await expect(site).toHaveAttribute('data-journey', '2', { timeout: 30_000 });
  await expect(toggle).toHaveAccessibleName(/2 of 5, Unlock Open Models/);
  await toggle.tap();
  await expect(menu.getByRole('navigation').getByRole('button')).toHaveCount(5);
  await expect(menu.locator('[aria-current="step"]')).toHaveText('02Unlock Open Models');
  await expect(menu.locator('[aria-current="step"]')).toBeFocused();
  await expect(menu.locator('nav button span:last-child')).toHaveText(titles);
  await expect(menu.locator('nav svg')).toHaveCount(0);
  // Activate the marks again in the very same frame as the choice. Even
  // on a slow renderer the pending jump must not fire behind the reopened list.
  await expect(menu).toHaveCSS('opacity', '1');
  await menu.evaluate((dialog) => {
    const key = document.querySelector('.j-chapter-trigger')!.getBoundingClientRect();
    dialog.querySelector<HTMLButtonElement>('button[value="4"]')!.click();
    dialog.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        clientX: key.left + key.width / 2,
        clientY: key.top + key.height / 2,
      }),
    );
  });
  await expect(menu.locator('[aria-current="step"]')).toBeFocused();
  await expect(menu).toHaveCSS('opacity', '1');
  await expect(site).toHaveAttribute('data-journey', '2');
  await menu.getByRole('button', { name: /Customize everything/ }).tap();
  await expect(menu).toBeHidden();
  await expect(site).toHaveAttribute('data-journey', '4');
  await expect(page).toHaveURL(/#extend$/);
  await page.goBack();
  await expect(site).toHaveAttribute('data-journey', '2');
  await toggle.tap();
  await menu.getByRole('button', { name: /The vision/ }).tap();
  await expect(menu).toBeHidden();
  await expect(toggle).toHaveAccessibleName(/5 of 5, The vision/);
  await toggle.tap();
  await menu.getByRole('button', { name: /Introduction/ }).tap();
  await expect(menu).toBeHidden();
  await expect(site).toHaveAttribute('data-journey', '1');
  await expect(page).toHaveURL(/#tour-start$/);
});

test('chapter navigation fits phones and tablets and supports keys, outside taps and reduced motion', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home?experience=app');
  const site = page.locator('.astrid-public-site');
  const toggle = site.getByRole('button', { name: /^Chapters,/ });
  const menu = page.getByRole('dialog', { name: 'Jump to chapter' });
  await expect(toggle).toHaveAccessibleName(/1 of 5, Introduction/);
  await page.evaluate(() => document.fonts.ready);
  for (const [width, height] of [
    [320, 568],
    [393, 681],
    [820, 1078],
    [1180, 718],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(site.locator('.astrid-audience-switch')).toBeHidden();
    await expect(toggle).toBeInViewport({ ratio: 1 });
    await expect
      .poll(
        () =>
          toggle.evaluate((button) => {
            const rail = button.firstElementChild!.getBoundingClientRect();
            const last = document
              .querySelector('.j-page-links a:last-child .j-arrow-face')!
              .getBoundingClientRect();
            const range = new Range();
            range.selectNodeContents(
              document.querySelector(innerWidth > innerHeight ? '.j-sheet .astrid-hero-subtitle' : '.j-sheet h1')!,
            );
            return (
              button.offsetHeight >= 44 &&
              button.offsetWidth >= 44 &&
              [...range.getClientRects()].every((r) => r.right < rail.left || r.top > rail.bottom) &&
              Math.abs(rail.right - last.right) < 1
            );
          }),
        { message: width + '×' + height },
      )
      .toBe(true);
    await toggle.tap();
    await expect(menu).toBeInViewport({ ratio: 1 });
    await expect(menu).toHaveCSS('transition-duration', '0s');
    expect(
      await menu
        .locator('nav button')
        .evaluateAll((rows) =>
          rows.every(
            (row) =>
              row.clientHeight >= 44 &&
              row.scrollWidth <= row.clientWidth &&
              row.lastElementChild!.clientHeight < 28,
          ),
        ),
    ).toBe(true);
    await menu.getByRole('button', { name: /Introduction/ }).tap();
    await expect(menu).toBeHidden();
  }
  await toggle.tap();
  await page.touchscreen.tap(6, 6);
  await expect(menu).toBeHidden();
  await toggle.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await expect(menu.getByRole('button', { name: /The vision/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(toggle).toHaveAccessibleName(/2 of 5, Unlock Open Models/);
  await expect(toggle).toBeFocused();
});
