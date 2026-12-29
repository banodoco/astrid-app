import { expect, test } from '@playwright/test';

test('Edit lends its timeline to the stack and the request reaches the example before Runtime', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=app#edit', { waitUntil: 'domcontentloaded' });
  const site = page.locator('.astrid-public-site');
  await expect(site).toHaveAttribute('data-journey', '3');
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
  const strip = await site.locator('.astrid-timeline-surface').elementHandle();
  const handoff = await site.evaluate(async root => {
    const score = root.querySelector('.j-rhythm')!;
    root.querySelector('#extend')!.scrollIntoView({ behavior: 'instant' });
    // Inspect the browser's three actual cues on one paint. This also
    // catches losing the outgoing panel before it has moved behind the film.
    const start = performance.now();
    while (performance.now() - start < 4000) {
      await new Promise(requestAnimationFrame);
      const stage = root.querySelector('.j-stage[data-fan]');
      if (!stage) continue;
      const timing = (selector: string, name: string) => {
        const animation = stage.querySelector(selector)?.getAnimations()
          .find(a => a instanceof CSSAnimation && a.animationName === name);
        const timing = animation?.effect?.getTiming();
        return timing && { start: timing.delay, end: timing.delay + Number(timing.duration) };
      };
      const chat = timing('.j-incoming path', 'j-plug-in');
      const example = timing('.j-layer-card', 'j-unfold-example');
      const output = timing('.j-outgoing path', 'j-plug-in');
      if (chat && example && output) return { retained: score.isConnected, chat, example, output };
    }
    throw new Error('The chat, example and output did not share the transition.');
  });
  expect(handoff.retained).toBe(true);
  expect(handoff.chat.start).toBeGreaterThan(0);
  expect(Math.abs(handoff.example.start - handoff.chat.end)).toBeLessThan(2);
  expect(handoff.output.start).toBeGreaterThan(handoff.example.start);
  expect(Math.abs(handoff.example.end - handoff.output.start)).toBeLessThan(60);
  await expect(site.locator('.j-cable')).toHaveAttribute('data-positioned', '');
  await expect(site.locator('.j-layer-card')).toBeInViewport();
  await expect(site).toHaveAttribute('data-journey-settled', 'true');
  await site.locator('#edit').evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
  await expect(site).toHaveAttribute('data-journey', '3');
  await expect(site).toHaveAttribute('data-journey-settled', 'true');
  expect(await strip!.evaluate(el => el.isConnected && el === document.querySelector('.astrid-timeline-surface'))).toBe(true);
  await expect(site.locator('.j-rhythm')).toBeVisible();
  await expect(site.locator('.j-stack')).toHaveCount(0);
});
