import { expect, test } from '@playwright/test';

for (const [view, width, height] of [
  ['desktop', 1440, 900],
  ['phone', 390, 844],
] as const) {
  test('the preview and inspector rise from behind the Generate strip on ' + view, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home?experience=app#generate');
    const site = page.locator('.astrid-public-site');
    await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
    await expect(site.locator('.astrid-player-surface')).toHaveCSS('visibility', 'hidden');
    const frames = await site.evaluate(async (root) => {
      const strip = root.querySelector('.astrid-timeline-surface')!;
      const panels = ['player', 'inspector'].map((name) => root.querySelector('.astrid-' + name + '-surface')!);
      const before = strip.getBoundingClientRect();
      await new Promise<void>((resolve) => {
        const observer = new MutationObserver(() => {
          observer.disconnect();
          resolve();
        });
        observer.observe(root, { attributes: true, attributeFilter: ['data-journey'] });
        window.scrollTo({ top: 0, behavior: 'instant' });
      });

      // Step the actual transitions together so even a slow browser can
      // distinguish a travelling panel from a hidden one that pops in.
      const moving = [strip, ...panels, strip.parentElement!].flatMap((node) => node.getAnimations());
      const sample = (ms: number) => {
        for (const animation of moving) {
          animation.pause();
          animation.currentTime = ms;
        }
        const box = strip.getBoundingClientRect();
        return {
          height: box.height,
          top: box.top,
          panels: panels.map((panel) => {
            const rect = panel.getBoundingClientRect();
            const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
            return {
              y: rect.y + rect.height / 2,
              visible: panel.isConnected && getComputedStyle(panel).visibility === 'visible',
              covered: strip.contains(top),
            };
          }),
        };
      };
      return { before: before.height, start: sample(0), middle: sample(385), end: sample(1000) };
    });
    expect(Math.abs(frames.start.height - frames.before)).toBeLessThan(2);
    for (const [index, panel] of frames.middle.panels.entries()) {
      expect(frames.start.panels[index].covered).toBe(true);
      expect(panel.visible).toBe(true);
      expect(panel.y).toBeLessThan(frames.middle.top);
      expect(panel.y).toBeGreaterThan(frames.end.panels[index].y + 10);
    }
  });
}
