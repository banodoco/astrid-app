import { expect, test } from '@playwright/test';

test.use({ isMobile: false, hasTouch: false, viewport: { width: 1440, height: 900 } });

test('the gallery emerges intact from behind the desktop editor and returns to the same ruler', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });

  // Sample the actual CSS transition at known fractions. A slow compositor
  // can skip a whole interval between two independent browser requests.
  const sample = (opening: boolean) =>
    page.evaluate(async (opening) => {
      // Capture the translation as the tray changes role. On a slow
      // frame WebKit can deliver both ends before the next paint.
      const selector = `[data-leaving="${!opening}"] .j-lakes`;
      const { tray, move } = await new Promise<{ tray: HTMLElement; move: Animation }>((resolve, reject) => {
        const stage = document.querySelector('.j-stage')!;
        const inspect = () => {
          const tray = stage.querySelector<HTMLElement>(selector);
          const move = tray?.getAnimations().find(
            animation => animation instanceof CSSTransition && animation.transitionProperty === 'translate',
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
      const { duration, delay = 0 } = move.effect!.getTiming();
      const depth = tray.getAnimations().find(
        a => a instanceof CSSTransition && a.transitionProperty === 'scale',
      )!;
      depth.pause();
      const top = tray.closest('.j-stage')!.getBoundingClientRect().top;
      const frames = [0, 0.4, 1].map((fraction) => {
        move.currentTime = depth.currentTime = delay + fraction * Number(duration);
        const box = tray.getBoundingClientRect();
        return {
          width: box.width, height: box.height, top: box.top - top, edge: box.bottom - top,
          clip: getComputedStyle(tray).clipPath, opacity: getComputedStyle(tray).opacity,
          begins: delay, finishes: delay + Number(duration),
          ink: getComputedStyle(tray.firstElementChild!).opacity,
        };
      });
      move.finish();
      depth.finish();
      return opening ? frames : frames.reverse();
    }, opening);

  for (const opening of [true, false]) {
    const [closed, mid, open] = await sample(opening);
    expect(open.height).toBeGreaterThan(100);
    expect(open.width).toBeGreaterThan(500);
    for (const frame of [closed, mid, open]) {
      expect(frame.height).toBeGreaterThan(open.height * 0.85);
      expect(frame.width / frame.height).toBeCloseTo(open.width / open.height, 2);
      expect(frame.clip).toBe('none');
      expect(frame.opacity).toBe('1');
      expect(frame.ink).toBe('1');
    }
    expect(closed.top).toBeGreaterThan(open.edge);
    expect(mid.top).toBeLessThan(closed.top);
    expect(mid.top).toBeGreaterThan(open.top);
    if (opening) {
      expect(mid.begins).toBeLessThan(500);
      expect(mid.finishes).toBeLessThan(1000);
      await expect(page.locator('.astrid-public-site')).toHaveAttribute('data-journey-settled', 'true');
      const ruler = await page.locator('.astrid-timeline-surface').evaluate((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        const origin = document.querySelector('.j-stage')!.getBoundingClientRect().top;
        return { top: top - origin, bottom: bottom - origin };
      });
      expect(closed.top).toBeGreaterThan(ruler.top);
      expect(closed.edge).toBeLessThan(ruler.bottom);
      // The gallery and the ruler are separated by the 1.8% panel gap.
      const stage = await page.locator('.j-stage').evaluate(el => el.getBoundingClientRect().height);
      expect(Math.abs(open.edge + 0.018 * stage - ruler.top)).toBeLessThan(2);
    }
  }
});

for (const phone of [false, true]) {
  test.describe(phone ? 'phone' : 'desktop', () => {
    test.use({
      isMobile: phone, hasTouch: phone,
      viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    });

    test('the gallery tucks under the film while Beat-sync travels to and from the right', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.goto('/home?experience=app#generate', { waitUntil: 'domcontentloaded' });
      const site = page.locator('.astrid-public-site');
      await expect(site).toHaveAttribute('data-journey', '2');
      await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
      for (const destination of ['edit', 'generate']) {
        const motion = await site.evaluate(async (root, destination) => {
          const stage = root.querySelector('.j-stage')!;
          const moves = new Map<string, { from: number; to: number; duration: number }>();
          // The plate waits for the last lift. Sample each transition as
          // soon as it exists, restoring its actual clock before painting.
          const inspect = (name: string) => {
            if (moves.has(name)) return;
            const panel = stage.querySelector<HTMLElement>(name);
            const move = panel?.getAnimations().find(
              a => a instanceof CSSTransition && a.transitionProperty === 'translate',
            );
            if (!panel || !move?.effect) return;
            const { delay = 0, duration } = move.effect.getTiming();
            const score = name === '.j-rhythm';
            const depth = panel.getAnimations().find(a => a instanceof CSSTransition && a.transitionProperty === 'scale');
            const time = move.currentTime;
            move.pause();
            depth?.pause();
            const positions = [0, 0.5, 1].map(fraction => {
              move.currentTime = delay + Number(duration) * fraction;
              if (depth) depth.currentTime = move.currentTime;
              const box = panel.getBoundingClientRect();
              const style = getComputedStyle(panel);
              if (style.clipPath !== 'none' || style.opacity !== '1' ||
                Math.abs(box.width / panel.offsetWidth - box.height / panel.offsetHeight) > 0.02 ||
                box.width < panel.offsetWidth * (score ? 0.99 : 0.7)) {
                throw new Error(name + ' lost part of its frame');
              }
              return score ? box.left : box.top - stage.getBoundingClientRect().top;
            });
            move.currentTime = time;
            if (depth) {
              depth.currentTime = time;
              depth.play();
            }
            move.play();
            const [a, b, c] = destination === 'edit' ? positions : positions.reverse();
            if (!(score ? a > b && b > c : a < b && b < c)) throw new Error('Wrong direction for ' + name);
            moves.set(name, { from: a, to: c, duration: Number(duration) });
          };
          // A mutation can precede style calculation, especially when the
          // last print leaves. transitionrun observes the actual CSS move
          // even if no later attribute change happens to wake the observer.
          let observer: MutationObserver | undefined;
          let onTransitionRun: (() => void) | undefined;
          try {
            await new Promise<void>((resolve, reject) => {
              const timeout = setTimeout(() => reject(new Error('Missing move to ' + destination +
                ', captured ' + [...moves.keys()].join(', '))), 6000);
              const inspectMoves = () => {
                if (stage.getAttribute('data-splice') !== destination) return;
                try {
                  inspect('.j-rhythm');
                  inspect('.j-lakes');
                  if (moves.size === 2) {
                    clearTimeout(timeout);
                    resolve();
                  }
                } catch (error) {
                  clearTimeout(timeout);
                  reject(error);
                }
              };
              observer = new MutationObserver(inspectMoves);
              onTransitionRun = inspectMoves;
              observer.observe(stage, { subtree: true, attributeFilter: ['data-splice', 'data-departed', 'data-skipped'] });
              stage.addEventListener('transitionrun', onTransitionRun);
              location.hash = destination;
            });
          } finally {
            observer?.disconnect();
            if (onTransitionRun) stage.removeEventListener('transitionrun', onTransitionRun);
          }
          return { score: moves.get('.j-rhythm')!, tray: moves.get('.j-lakes')! };
        }, destination);
        expect(motion.tray.to - motion.tray.from).toBeGreaterThan(100);
        expect(motion.score.from).toBeGreaterThan(page.viewportSize()!.width);
        expect(motion.score.to).toBeLessThan(page.viewportSize()!.width / 2);
        if (destination === 'edit') expect(motion.score.duration).toBeGreaterThanOrEqual(1000);
        await expect(site.locator('.j-stage')).not.toHaveAttribute('data-splice', destination);
        await expect(site).toHaveAttribute('data-journey-settled', 'true');
        if (destination === 'edit') {
          const ruler = await site.evaluate(root => root.querySelector('.astrid-timeline-surface')!.getBoundingClientRect().top -
            root.querySelector('.j-stage')!.getBoundingClientRect().top);
          expect(motion.tray.to).toBeGreaterThan(ruler);
        }
      }
    });
  });
}

test.describe('tablet', () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 1180, height: 691 } });

  test('Beat-sync keeps the same label and waveform as it lands from either chapter', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home?experience=app#generate', { waitUntil: 'domcontentloaded' });
    const site = page.locator('.astrid-public-site');
    const score = () => site.locator('.j-rhythm').evaluate(panel => {
      // Read panel-local geometry so the translation itself is free to move.
      const label = panel.querySelector('strong')!;
      const wave = panel.querySelector<HTMLElement>('.j-edit-score')!;
      return {
        label: label.offsetWidth, left: wave.offsetLeft,
        width: wave.offsetWidth, height: wave.offsetHeight,
      };
    });
    for (const chapter of ['2', '4']) {
      if (chapter === '4') {
        await page.setViewportSize({ width: 820, height: 1042 });
        await page.evaluate(() => { location.hash = 'extend'; });
      }
      await expect(site).toHaveAttribute('data-journey', chapter);
      await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
      await page.evaluate(() => { location.hash = 'edit'; });
      await expect(site).toHaveAttribute('data-journey', '3');
      await expect(site).toHaveAttribute('data-journey-settled', 'false');
      const entering = await score();
      await expect(site).toHaveAttribute('data-journey-settled', 'true');
      expect(await score()).toEqual(entering);
      const music = await site.locator('.astrid-timeline-surface [data-action-id="music"]')
        .evaluate(slot => slot.getBoundingClientRect().width);
      expect(Math.abs(entering.width - music)).toBeLessThan(2);
    }
  });
});
