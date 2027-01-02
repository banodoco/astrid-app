import { expect, test } from '@playwright/test';
import { verticalTouch } from './support/verticalTouch';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, contextOptions: { reducedMotion: 'no-preference' } });

test('a vertical swipe at either edge takes one arrow step without first scrolling the document', async ({
  page, browserName,
}) => {
  await page.goto('/home#generate');
  const site = page.locator('.astrid-public-site');
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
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

test('the two rooms travel together and a moving arrow remains the hit target', async ({ page }) => {
  await page.goto('/home#extend');
  const site = page.locator('.astrid-public-site');
  const rooms = site.locator('.j-rooms');
  await expect(site).toHaveAttribute('data-chapter-deck', '', { timeout: 60_000 });
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 60_000 });
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });

  // Capture the real CSS transition as soon as the state changes. Pausing it
  // lets a slow test worker inspect an actual compositor midpoint reliably.
  const pauseTurn = (destination: string, action: 'next' | 'back') => site.evaluate(
    (root, { destination, action }) => new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Deck transition did not start')), 5000);
      const observer = new MutationObserver(() => {
        if (root.getAttribute('data-journey') !== destination) return;
        observer.disconnect();
        // The next animation frame can already be past the 560ms turn
        // on a busy WebKit worker. Resolve the style on the commit itself.
        const deck = root.querySelector('.j-rooms')!;
        getComputedStyle(deck).getPropertyValue('translate');
        const turn = deck.getAnimations().find((animation) =>
          animation instanceof CSSTransition && animation.transitionProperty === 'translate');
        clearTimeout(timer);
        if (!turn) { reject(new Error('Missing translate transition to ' + destination)); return; }
        turn.pause();
        turn.currentTime = Number(turn.effect!.getTiming().duration) * 0.5;
        resolve();
      });
      observer.observe(root, { attributeFilter: ['data-journey'] });
      if (action === 'next') root.querySelector<HTMLAnchorElement>('.j-page-links a:last-of-type')!.click();
      else history.back();
    }), { destination, action });
  const geometry = () => rooms.evaluate((deck) => {
    const rect = (selector: string) => deck.querySelector(selector)!.getBoundingClientRect();
    const track = rect('.j-track');
    const finale = rect('.j-finale');
    const arrow = rect('.j-page-links a:first-of-type');
    return { track: track.top, finale: finale.top, arrowX: arrow.x + arrow.width / 2,
      arrowY: arrow.y + arrow.height / 2, gap: finale.top - track.top, scroll: scrollY };
  });

  await pauseTurn('5', 'next');
  const layers = await rooms.evaluate((deck) => {
    const turn = deck.getAnimations().find((animation) =>
      animation instanceof CSSTransition && animation.transitionProperty === 'translate')!;
    const selectors = ['.j-track', '.j-stage', '#extend .j-note', '.j-page-rule',
      '.j-page-links a:first-of-type', '.j-messenger-pin', '.j-finale', '#j-vision-title', '.j-finale-social'];
    const sample = (fraction: number) => {
      turn.currentTime = Number(turn.effect!.getTiming().duration) * fraction;
      return selectors.map((selector) => deck.querySelector(selector)!.getBoundingClientRect().top);
    };
    const start = sample(0.2), end = sample(0.8);
    sample(0.5);
    return { start, end, selectors };
  });
  const travel = layers.end[0] - layers.start[0];
  expect(travel).toBeLessThan(-100);
  for (const [index, selector] of layers.selectors.entries()) {
    expect(Math.abs(layers.end[index] - layers.start[index] - travel), selector).toBeLessThan(2);
  }
  const out = await geometry();
  expect(out.track).toBeLessThan(-10);
  expect(out.finale).toBeGreaterThan(10);
  expect(out.gap).toBeCloseTo(844, 0);
  expect(out.scroll).toBe(0);
  await rooms.evaluate((deck) => deck.getAnimations().forEach((animation) => animation.finish()));
  await expect(page).toHaveURL('/home#vision');

  await pauseTurn('4', 'back');
  const before = await geometry();
  expect(before.track).toBeLessThan(-10);
  expect(before.finale).toBeGreaterThan(10);
  expect(before.gap).toBeCloseTo(844, 0);
  // The target must be where its circle is painted, not at its eventual
  // stationary position. Preserve the transition object to detect a restart.
  const hit = await rooms.evaluate((deck) => {
    const arrow = deck.querySelector('.j-page-links a:first-of-type')!;
    const face = arrow.querySelector('.j-arrow-face')!.getBoundingClientRect();
    const x = face.x + face.width / 2, y = face.y + face.height / 2;
    const turn = deck.getAnimations().find((animation) =>
      animation instanceof CSSTransition && animation.transitionProperty === 'translate')!;
    (deck as HTMLElement & { testTurn?: Animation }).testTurn = turn;
    return { x, y, hit: arrow.contains(document.elementFromPoint(x, y)) };
  });
  expect(hit.hit).toBe(true);
  expect(hit.x).toBeCloseTo(before.arrowX, 0);
  expect(hit.y).toBeCloseTo(before.arrowY, 0);
  await page.touchscreen.tap(hit.x, hit.y);
  await expect(site).toHaveAttribute('data-journey', '3');
  await expect(page).toHaveURL('/home#edit');
  const after = await geometry();
  expect(Math.abs(after.track - before.track)).toBeLessThan(2);
  expect(Math.abs(after.finale - before.finale)).toBeLessThan(2);
  expect(after.scroll).toBe(0);
  expect(await rooms.evaluate((deck) => {
    const turn = (deck as HTMLElement & { testTurn?: Animation }).testTurn;
    return !!turn && deck.getAnimations().includes(turn) && turn.playState === 'paused';
  })).toBe(true);
  await rooms.evaluate((deck) => deck.getAnimations().forEach((animation) => animation.play()));
  await expect.poll(() => geometry().then((frame) => Math.abs(frame.track))).toBeLessThan(2);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});

test('a held swipe leaves both rooms still and a cancelled contact preserves the chapter', async ({ page }) => {
  await page.goto('/home#extend');
  const site = page.locator('.astrid-public-site');
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
  const before = await page.evaluate(() => history.length);
  const samples = await site.evaluate((root) => {
    const target = root.querySelector('#extend .j-note')!;
    const touch = (type: string, y: number) => {
      const finger = { clientX: 115, clientY: y, identifier: 1 };
      target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        touches: type === 'touchcancel' ? [] : [finger], changedTouches: [finger],
      }));
    };
    const frame = () => ({ track: root.querySelector('.j-track')!.getBoundingClientRect().top,
      vision: root.querySelector('#vision')!.getBoundingClientRect().top,
      chapter: root.getAttribute('data-journey'), scroll: scrollY });
    const initial = frame();
    touch('touchstart', 650);
    const frames = [550, 170, 355].map((y) => { touch('touchmove', y); return frame(); });
    touch('touchcancel', 355);
    return { initial, frames, cancelled: frame() };
  });
  for (const frame of [...samples.frames, samples.cancelled]) {
    expect(frame.chapter).toBe('4');
    expect(frame.scroll).toBe(0);
    expect(Math.abs(frame.track - samples.initial.track)).toBeLessThan(1);
    expect(Math.abs(frame.vision - samples.initial.vision)).toBeLessThan(1);
  }
  await expect(page).toHaveURL('/home#extend');
  expect(await page.evaluate(() => history.length)).toBe(before);
});

test('short and reversed contacts roll back; edge releases stop at the first and last chapters', async ({ page, browserName }) => {
  await page.goto('/home#generate');
  const site = page.locator('.astrid-public-site');
  await expect(site).toHaveAttribute('data-chapter-deck', '', { timeout: 60_000 });
  const count = await page.evaluate(() => history.length);
  await verticalTouch(page, browserName, 6, [520, 510, 500]);
  await verticalTouch(page, browserName, 384, [520, 400, 510]);
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(page).toHaveURL('/home#generate');
  expect(await page.evaluate(() => history.length)).toBe(count);
  expect(await page.evaluate(() => scrollY)).toBe(0);

  await verticalTouch(page, browserName, 6, [300, 330, 337]);
  await expect(site).toHaveAttribute('data-journey', '1');
  const first = await page.evaluate(() => history.length);
  await verticalTouch(page, browserName, 384, [300, 500, 700]);
  await expect(site).toHaveAttribute('data-journey', '1');
  expect(await page.evaluate(() => history.length)).toBe(first);
  await page.goto('/home#vision');
  await expect(site).toHaveAttribute('data-journey', '5');
  const last = await page.evaluate(() => history.length);
  await verticalTouch(page, browserName, 6, [600, 400, 200]);
  await expect(site).toHaveAttribute('data-journey', '5');
  expect(await page.evaluate(() => history.length)).toBe(last);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});
