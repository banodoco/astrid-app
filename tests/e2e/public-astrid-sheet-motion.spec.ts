import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' });

test('the chapter bar glides and fades as one sheet into Vision and back', async ({ page }) => {
  await page.goto('/home#extend');
  const site = page.locator('.astrid-public-site');
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  await expect(site).toHaveAttribute('data-journey', '4');
  const rest = await site.locator('.j-page-rule').evaluate((rule) => rule.getBoundingClientRect().top);

  // Seek both layers together. Even a dropped frame on a busy WebKit
  // worker must not hide a missing fade or an early release of the pin.
  const sample = async (direction: 'out' | 'back') => site.evaluate((root, direction) => {
    const paper = root.querySelector('#extend .j-page-range')!;
    const controls = root.querySelector('.j-page-range.j-pocket')!;
    const top = (selector: string) => root.querySelector(selector)!.getBoundingClientRect().top;
    const opacity = (node: Element) => Number(getComputedStyle(node).opacity);
    return new Promise<{ rule: number; copy: number; ink: number; links: number }[]>((resolve) => {
      const observer = new MutationObserver(() => {
        if (root.getAttribute('data-journey') !== (direction === 'out' ? '5' : '4')) return;
        observer.disconnect();
        const animations = [...paper.getAnimations(), ...controls.getAnimations()];
        const frames = [0.2, 0.5, 0.8].map((fraction) => {
          for (const animation of animations) {
            animation.pause();
            animation.currentTime = fraction * Number(animation.effect!.getTiming().duration);
          }
          return {
            rule: top('.j-page-rule'),
            copy: top('#extend .j-note'),
            ink: opacity(paper),
            links: opacity(controls),
          };
        });
        for (const animation of animations) animation.finish();
        resolve(frames);
      });
      observer.observe(root, { attributeFilter: ['data-journey'] });
      if (direction === 'out') controls.querySelector<HTMLAnchorElement>('a:last-of-type')!.click();
      else history.back();
    });
  }, direction);

  const out = await sample('out');
  await expect(site.locator('.j-page-rule')).not.toBeInViewport();
  const back = await sample('back');
  for (const frames of [out, back]) {
    for (const frame of frames) {
      expect(Math.abs(frame.copy - frame.rule)).toBeLessThan(2);
      expect(Math.abs(frame.ink - frame.links)).toBeLessThan(0.02);
      expect(frame.rule).toBeGreaterThanOrEqual(rest - 1);
      expect(frame.rule).toBeLessThan(844);
    }
    expect(frames[1].ink).toBeGreaterThan(0.1);
    expect(frames[1].ink).toBeLessThan(0.99);
  }
  expect(out[2].rule - out[0].rule).toBeGreaterThan(20);
  expect(out[0].ink - out[2].ink).toBeGreaterThan(0.5);
  expect(back[0].rule - back[2].rule).toBeGreaterThan(15);
  expect(back[2].ink - back[0].ink).toBeGreaterThan(0.15);
  await expect(site.locator('.j-page-links a:last-of-type')).toBeInViewport({ ratio: 1 });
});
