import { expect, test } from '@playwright/test';
import { verticalTouch } from './support/verticalTouch';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, contextOptions: { reducedMotion: 'no-preference' } });

test('a vertical swipe at either edge takes one arrow step without first scrolling the document', async ({
  page, browserName,
}) => {
  await page.goto('/home#generate');
  const site = page.locator('.astrid-public-site');
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(site).toHaveAttribute('data-journey-settled', 'true');
  await expect(site).toHaveCSS('touch-action', 'pan-x pinch-zoom');
  for (const x of [6, 384]) {
    const start = await page.evaluate(() => {
      document.addEventListener('touchend', () => {
        document.documentElement.dataset.beforeRelease = String(scrollY);
      }, { capture: true, once: true });
      return { y: scrollY, count: history.length };
    });
    await verticalTouch(page, browserName, x, [520, 488, 428, 360, 304]);
    await expect(site).toHaveAttribute('data-journey', '3');
    await expect(page.locator('html')).toHaveAttribute('data-before-release', String(start.y));
    await expect(page).toHaveURL('/home#edit');
    await site.locator('.j-page-links a:first-of-type').tap();
    await expect(site).toHaveAttribute('data-journey', '2');
    await expect(page).toHaveURL('/home#generate');
    expect(await page.evaluate(() => history.length)).toBe(start.count + 2);
  }
});

test('each arrow, its painted circle and its tap area have the same centre', async ({ page }) => {
  await page.goto('/home#edit');
  const site = page.locator('.astrid-public-site');
  await expect(site).toHaveAttribute('data-journey', '3');
  for (const viewport of [{ width: 375, height: 667 }, { width: 820, height: 1078 }]) {
    await page.setViewportSize(viewport);
    const links = site.locator('.j-page-links a');
    await expect(links).toHaveCount(2);
    await expect.poll(() => links.evaluateAll((arrows) => arrows.every((arrow) => {
      const box = arrow.getBoundingClientRect();
      const face = arrow.querySelector('.j-arrow-face')!;
      const circle = getComputedStyle(face, '::before');
      const svg = face.querySelector('svg')!.getBoundingClientRect();
      const painted = face.getBoundingClientRect();
      return box.width >= 44 && box.height >= 44 && svg.width > 0
        && Math.abs(painted.left + parseFloat(circle.left) + parseFloat(circle.width) / 2 - (svg.x + svg.width / 2)) < 0.5
        && Math.abs(painted.top + parseFloat(circle.top) + parseFloat(circle.height) / 2 - (svg.y + svg.height / 2)) < 0.5
        && Math.abs(box.x + box.width / 2 - (svg.x + svg.width / 2)) < 0.5
        && Math.abs(box.y + box.height / 2 - (svg.y + svg.height / 2)) < 0.5;
    }))).toBe(true);
  }
});

test('the editor, chapter bar and Vision travel together in both directions', async ({ page }) => {
  await page.goto('/home#extend');
  const site = page.locator('.astrid-public-site');
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  await expect(site).toHaveAttribute('data-journey', '4');
  await expect(site.locator('#extend-title')).toHaveAccessibleName('A creative tool you adapt live.');

  // Seek the real layers together. A slow worker can miss the middle of
  // a transition entirely if we only sample after a fixed timeout.
  const sample = async (direction: 'out' | 'back') => site.evaluate((root, direction) => {
    const top = (selector: string) => root.querySelector(selector)!.getBoundingClientRect().top;
    function frame() {
      return {
        paper: top('#extend .j-note'),
        rule: top('.j-page-rule'),
        arrow: top('.j-arrow-face'),
        editor: top('.j-stage'),
        chat: top('.j-messenger-pin'),
        vision: top('#j-vision-title'),
        social: top('#vision .j-finale-social'),
        opacity: getComputedStyle(root.querySelector('#extend .j-page-range')!).opacity,
        anchor: top(direction === 'out' ? '#vision' : '#extend'),
      };
    }
    return new Promise<ReturnType<typeof frame>[]>((resolve) => {
      const observer = new MutationObserver(() => {
        if (root.getAttribute('data-journey') !== (direction === 'out' ? '5' : '4')) return;
        observer.disconnect();
        const turns = root.getAnimations({ subtree: true }).filter(({ id }) => id === 'vision-turn');
        const frames = [0, 0.2, 0.5, 0.8].map((fraction) => {
          for (const turn of turns) {
            turn.pause();
            turn.currentTime = fraction * Number(turn.effect!.getTiming().duration);
          }
          return frame();
        });
        for (const turn of turns) turn.finish();
        resolve(frames);
      });
      observer.observe(root, { attributeFilter: ['data-journey'] });
      if (direction === 'out') root.querySelector<HTMLAnchorElement>('.j-page-links a:last-of-type')!.click();
      else history.back();
    });
  }, direction);

  const out = await sample('out');
  await expect(site.locator('.j-page-rule')).not.toBeInViewport();
  const back = await sample('back');
  for (const frames of [out, back]) {
    const sign = frames === out ? -1 : 1;
    const origin = frames[0];
    for (const [i, frame] of frames.entries()) {
      const travel = frame.paper - origin.paper;
      expect(Math.abs(frame.anchor)).toBeLessThan(2);
      expect(frame.opacity).toBe('1');
      expect(Math.abs(frame.paper - frame.rule)).toBeLessThan(2);
      for (const part of ['editor', 'chat', 'arrow', 'vision', 'social'] as const) {
        expect(Math.abs(frame[part] - origin[part] - travel), part).toBeLessThan(2);
      }
      if (i) expect(sign * (frame.paper - frames[i - 1].paper)).toBeGreaterThan(0);
    }
    expect(sign * (frames[3].paper - origin.paper)).toBeGreaterThan(844 * 0.85);
  }
  expect(out[0].vision).toBeGreaterThan(844);
  expect(back[0].paper).toBeLessThan(0);
  await expect(site.locator('.j-page-links a:last-of-type')).toBeInViewport({ ratio: 1 });
});

test('a held swipe lifts both scenes with the finger and a cancelled drag restores the chapter', async ({ page }) => {
  await page.goto('/home#extend');
  const site = page.locator('.astrid-public-site');
  await expect(site).toHaveAttribute('data-journey', '4');
  const before = await page.evaluate(() => history.length);
  const samples = await site.evaluate((root) => {
    const target = root.querySelector('#extend .j-note')!;
    const touch = (type: string, y: number) => {
      const finger = { clientX: 115, clientY: y, identifier: 1 };
      target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        touches: type === 'touchcancel' ? [] : [finger], changedTouches: [finger],
      }));
    };
    touch('touchstart', 650);
    const frames = [550, 170, 355].map((y) => {
      touch('touchmove', y);
      return {
        paper: target.getBoundingClientRect().bottom,
        vision: root.querySelector('#j-vision-title')!.getBoundingClientRect().top,
        chapter: root.getAttribute('data-journey'),
      };
    });
    touch('touchcancel', 355);
    return frames;
  });
  for (const [i, offset] of [100, 480, 295].entries()) {
    expect(samples[i].chapter).toBe('4');
    expect(Math.abs(samples[i].paper - (844 - offset))).toBeLessThan(2);
    expect(Math.abs(samples[i].vision - samples[0].vision + offset - 100)).toBeLessThan(2);
  }
  expect(samples[1].vision).toBeLessThan(844);
  await expect.poll(() => site.locator('#extend .j-note').evaluate((node) =>
    Math.abs(node.getBoundingClientRect().bottom - innerHeight))).toBeLessThan(2);
  await expect(page).toHaveURL('/home#extend');
  expect(await page.evaluate(() => history.length)).toBe(before);
});
