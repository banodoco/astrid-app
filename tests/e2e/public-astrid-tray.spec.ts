import { expect, test } from '@playwright/test';

test.use({ isMobile: false, hasTouch: false, viewport: { width: 1440, height: 900 } });

test('the desktop gallery unfolds from the timeline and folds back to its ruler', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });

  // Sample the actual CSS transition at known fractions. A slow compositor
  // can skip a whole interval between two independent browser requests.
  const sample = (opening: boolean) =>
    page.evaluate(async (opening) => {
      // On a slow frame WebKit can deliver both ends of the 325 ms
      // return between animation frames. Capture the scale transition
      // as the tray changes role, before the next paint.
      const selector = `[data-leaving="${!opening}"] .j-lakes`;
      const { tray, move } = await new Promise<{ tray: HTMLElement; move: Animation }>((resolve, reject) => {
        const stage = document.querySelector('.j-stage')!;
        const inspect = () => {
          const tray = stage.querySelector<HTMLElement>(selector);
          const move = tray?.getAnimations().find(
            animation => animation instanceof CSSTransition && animation.transitionProperty === 'scale',
          );
          if (!tray || !move?.effect) return;
          move.pause();
          clearTimeout(timeout);
          observer.disconnect();
          stage.removeEventListener('transitionrun', inspect);
          resolve({ tray, move });
        };
        const observer = new MutationObserver(inspect);
        const timeout = setTimeout(() => {
          observer.disconnect();
          stage.removeEventListener('transitionrun', inspect);
          reject(new Error(`Missing gallery transition on ${opening ? 'open' : 'return'}`));
        }, 5000);
        observer.observe(stage, { subtree: true, childList: true, attributeFilter: ['data-leaving'] });
        stage.addEventListener('transitionrun', inspect);
        if (opening) document.getElementById('generate')!.scrollIntoView({ behavior: 'instant' });
        else window.scrollTo({ top: 0, behavior: 'instant' });
      });
      const { duration, delay } = move.effect!.getTiming();
      const top = tray.closest('.j-stage')!.getBoundingClientRect().top;
      const frames = [0, 0.4, 1].map((fraction) => {
        move.currentTime = delay + fraction * Number(duration);
        const box = tray.getBoundingClientRect();
        return {
          height: box.height, bottom: box.bottom - top, clip: getComputedStyle(tray).clipPath,
          begins: delay, finishes: delay + Number(duration),
          ink: getComputedStyle(tray.firstElementChild!).opacity,
        };
      });
      move.finish();
      return opening ? frames : frames.reverse();
    }, opening);

  for (const opening of [true, false]) {
    const [closed, mid, open] = await sample(opening);
    expect(closed.height).toBeLessThan(1);
    expect(mid.height).toBeGreaterThan(1);
    expect(mid.height).toBeLessThan(open.height);
    expect(mid.clip).toBe('none');
    expect(closed.bottom - open.bottom).toBeGreaterThan(0);
    expect(closed.bottom - open.bottom).toBeLessThan(16);
    if (opening) {
      // Catch the moving ruler and bring the text up with the tray.
      expect(mid.begins).toBeLessThan(500);
      expect(mid.finishes).toBeLessThan(1000);
      expect(mid.ink).toBe('1');
      await expect(page.locator('.astrid-public-site')).toHaveAttribute('data-journey-settled', 'true');
      const ruler = await page.locator('.astrid-timeline-surface').evaluate(
        (el) => el.getBoundingClientRect().top - document.querySelector('.j-stage')!.getBoundingClientRect().top,
      );
      expect(Math.abs(closed.bottom - ruler)).toBeLessThan(2);
    }
  }
});
