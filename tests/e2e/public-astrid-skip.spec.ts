import { expect, test } from '@playwright/test';

test('a fast scroll skips intermediate examples and a reversal keeps the live gallery', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=app');
  const site = page.locator('.astrid-public-site');
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });

  // Cross each trigger over several real paints. One instant jump would
  // miss a tray or edit that mounted and disappeared during the gesture.
  const sweep = (...stops: string[]) =>
    site.evaluate(async (root, ids) => {
      const seen = new Set<string>();
      const observer = new MutationObserver((changes) => {
        for (const change of changes) if (change.oldValue) seen.add(change.oldValue);
      });
      observer.observe(root, { attributeFilter: ['data-journey'], attributeOldValue: true });
      const paint = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      try {
        for (const id of ids) {
          const start = scrollY;
          const distance = document.getElementById(id)!.getBoundingClientRect().top;
          const frames = Math.ceil(Math.abs(distance) / (innerHeight * 0.25));
          for (let i = 1; i <= frames; i++) {
            await paint();
            scrollTo({ top: start + distance * i / frames, behavior: 'instant' });
          }
        }
        for (let i = 0; i < 5; i++) await paint();
        seen.add(root.getAttribute('data-journey')!);
        return [...seen];
      } finally {
        observer.disconnect();
      }
    }, stops);

  const crossed = await sweep('extend');
  await expect(site).toHaveAttribute('data-journey', '4');
  expect(crossed).not.toContain('2');
  expect(crossed).not.toContain('3');
  await expect(site).toHaveAttribute('data-journey-settled', 'true');
  await site.getByRole('tab', { name: 'Agent', exact: true }).click();
  await expect(site).toHaveAttribute('data-journey-step', '1');

  const jump = (id: string) => page.locator('#' + id).evaluate((el) => el.scrollIntoView({ behavior: 'instant' }));
  await jump('generate');
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(site).toHaveAttribute('data-journey-settled', 'true');
  const gallery = await site.locator('.j-tray').elementHandle();
  expect(await sweep('extend', 'generate')).toEqual(['2']);
  expect(await gallery!.evaluate((tray) => tray.isConnected)).toBe(true);

  await jump('vision');
  await expect(site).toHaveAttribute('data-journey', '5');
  await jump('extend');
  await expect(site).toHaveAttribute('data-journey', '4');
  await expect(site).toHaveAttribute('data-journey-step', '1');
  await expect(site.locator('.j-thread')).not.toContainText('Pulse amber beads');
});
