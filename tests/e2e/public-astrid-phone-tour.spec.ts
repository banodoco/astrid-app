import { expect, test } from '@playwright/test';

test.use({
  viewport: { width: 375, height: 667 },
  isMobile: true,
  hasTouch: true,
  storageState: { cookies: [], origins: [] },
});

test('each phone explanation opens below its result and moves above it for Details', async ({ page }) => {
  test.setTimeout(110_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  await page.getByRole('link', { name: /^Visit demo/ }).tap({ timeout: 45_000 });
  await expect(page).toHaveURL(/\/tools\/video-editor$/);

  // The actual first-run editor supplies all four results. Wait for the
  // overlay's arrival rather than sending Next while it is still moving.
  const card = page.locator('[data-editor-tour-card-host] section');
  const details = card.locator('[data-editor-tour-details-tab]');
  const primary = card.getByRole('button').last();
  const measured = () =>
    page.evaluate(() => {
      const host = document.querySelector('[data-editor-tour-card-host] section')!.getBoundingClientRect();
      const rings = [...document.querySelectorAll('[data-editor-tour-ring][data-open]')]
        .map((node) => node.getBoundingClientRect());
      const first = Math.min(...rings.map((r) => r.top));
      const last = Math.max(...rings.map((r) => r.bottom));
      if (!rings.length || host.bottom > innerHeight || host.top < 0 || last > innerHeight || first < 0) return 'clipped';
      if (host.top > last) return 'below';
      if (host.bottom < first && host.top < 24) return 'above';
      return 'overlap';
    });
  const results: string[] = [];
  for (let i = 0; i < 9; i++) {
    const beat = await page.waitForFunction(() => {
      const tour = (window as Window & {
        __astridEditorTour?: { getEditorTourState(): { ready: { arrived: boolean; chat: boolean }; beat: string } };
      }).__astridEditorTour?.getEditorTourState();
      if (!tour?.ready.arrived || (tour.beat === 'compose' && !tour.ready.chat)) return false;
      return tour.beat;
    }, null, { timeout: 30_000 }).then((handle) => handle.jsonValue());
    if (beat === 'land' || beat === 'gallery') {
      results.push(beat);
      await expect(details).toHaveAttribute('aria-expanded', 'false');
      await expect.poll(measured).toBe('below');
      await expect(primary).toBeInViewport({ ratio: 0.99 });
      await details.tap();
      await expect(details).toHaveAttribute('aria-expanded', 'true');
      await expect.poll(measured).toBe('above');
      await details.tap();
      await expect.poll(measured).toBe('below');
    }
    if (beat === 'compose') await page.locator('[data-editor-tour="chat-send"]').tap();
    else await primary.tap();
    await page.waitForFunction((previous) => {
      const info = (window as Window & {
        __astridEditorTour?: { getEditorTourState(): { beat: string } };
      }).__astridEditorTour;
      return info?.getEditorTourState().beat !== previous;
    }, beat);
  }
  expect(results).toEqual(['land', 'land', 'gallery', 'land']);
});
