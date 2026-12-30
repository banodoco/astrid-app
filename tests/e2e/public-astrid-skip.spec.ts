import { expect, test } from '@playwright/test';

test.describe('desktop Vision boundary', () => {
  test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

  test('a fast jump keeps the parked stack and retiring Beat-sync panel outside Vision', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
    const root = page.locator('.astrid-public-site');
    await expect(root.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 45_000 });
    for (const from of ['tour-start', 'edit']) {
      if (from === 'edit') {
        await page.locator('#edit').evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
        await expect(root).toHaveAttribute('data-journey', '3');
        await expect(root).toHaveAttribute('data-journey-settled', 'true');
        await expect(root.locator('.j-rhythm')).toBeInViewport();
      }

      // IntersectionObserver accounts for clipping. Bounding rectangles
      // still follow the parked cards below the end of their sticky track.
      const sample = await root.evaluate(async (el, source) => {
        const selector = source === 'edit' ? '.j-rhythm' : '.j-agent, .j-runtime';
        const seen = new Set<string>();
        const leaks = new Set<string>();
        const vision = el.querySelector('#vision')!;
        const watch = new IntersectionObserver(entries => {
          if (vision.getBoundingClientRect().top > 1) return;
          for (const entry of entries) {
            seen.add(entry.target.classList[0]);
            if (entry.intersectionRect.height > 1) leaks.add(entry.target.classList[0]);
          }
        });
        const observe = () => el.querySelectorAll('.j-stage :is(' + selector + ')').forEach(node => watch.observe(node));
        const changes = new MutationObserver(observe);
        changes.observe(el.querySelector('.j-stage')!, { childList: true, subtree: true });
        vision.scrollIntoView({ behavior: 'instant' });
        observe();
        await new Promise(resolve => setTimeout(resolve, 1250));
        changes.disconnect();
        watch.disconnect();
        return { seen: [...seen], leaks: [...leaks] };
      }, from);
      await expect(root).toHaveAttribute('data-journey', '5');
      expect(sample.seen.length).toBe(from === 'edit' ? 1 : 2);
      expect(sample.leaks).toEqual([]);
      await expect(root.locator('#vision h2')).toBeInViewport();
    }
    await page.locator('#extend').evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
    await expect(root).toHaveAttribute('data-journey', '4');
    await expect(root.locator('.j-runtime')).toBeInViewport();
    await expect(root.locator('.j-agent')).toBeInViewport();
  });
});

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
