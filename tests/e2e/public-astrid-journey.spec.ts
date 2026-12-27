import { expect, test, type Page } from '@playwright/test';
import { fixJourneyTime } from './support/journeyTime';
import { visionFixture } from '../fixtures/public-vision';

// Allow the cold editor to load and one complete, real-time generation sequence to run.
test.describe.configure({ timeout: 100_000 });

async function go(page: Page, id: string, section: number, via: 'scroll' | 'fragment' = 'scroll') {
  if (via === 'fragment') {
    await page.evaluate((target) => {
      location.hash = target;
    }, id);
    await expect(page).toHaveURL(new RegExp('#' + id + '$'));
  } else {
    await page.locator('#' + id).evaluate((el) => el.scrollIntoView({ behavior: 'instant' }));
  }
  await expect(page.locator('.astrid-public-site')).toHaveAttribute('data-journey', String(section));
  await expect(page.locator('[data-journey-timeline]')).toHaveAttribute(
    'data-journey-timeline',
    String(section),
  );
}
const main = '.astrid-public-site';

async function expectWorkflowRoute(page: Page) {
  await expect(page.locator('.j-window .j-extension-title small')).toContainText('Community workflow');
  await expect(page.locator('.j-window .j-extension-title small')).toBeVisible();
  await expect(page.locator('.j-runtime b')).toHaveText('Audio analysis');
  // Compare screen coordinates, not percentages of the untilted plates.
  await expect
    .poll(() =>
      page.locator('.j-analysis-route path').evaluate((node) => {
        const wire = node as SVGPathElement;
        const gap = (selector: string, distance: number) => {
          const pin = document.querySelector(selector)!.getBoundingClientRect();
          const point = wire.getPointAtLength(distance).matrixTransform(wire.getScreenCTM()!);
          return Math.hypot(pin.left - point.x, pin.top - point.y);
        };
        return Math.max(gap('.j-model-slot i', 0), gap('.j-workflow-slot i', wire.getTotalLength()));
      }),
    )
    .toBeLessThan(1.25);
}

test('the phone request opens the example it names even on a return visit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent');
  const root = page.locator(main);
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const question = 'Add a 3D view of the edit.';
  const send = page.getByRole('link', { name: question, exact: true });
  await expect(send).toBeVisible();
  expect((await send.boundingBox())!.height).toBeGreaterThanOrEqual(43.9);
  await expect(page.getByRole('textbox', { name: 'Message Astrid' })).toHaveCount(0);
  // Measure the rendered type. The conversation and editor are scaled
  // together on phones, and the line to the lower label must go around
  // both the result and the new action.
  const layout = await send.evaluate((link) => {
    const stage = link.closest('.astrid-editor-stage')!;
    const reply = stage.querySelector<HTMLElement>('.astrid-scripted-conversation .justify-start .text-sm')!;
    const type =
      (parseFloat(getComputedStyle(reply).fontSize) * reply.getBoundingClientRect().height) /
      reply.offsetHeight;
    const wire = stage.querySelector<SVGPathElement>('path[data-callout="tools"]')!;
    const length = wire.getTotalLength(),
      matrix = wire.getScreenCTM()!;
    const boxes = [link, stage.querySelector('.astrid-example-result')!].map((element) =>
      element.getBoundingClientRect(),
    );
    for (let i = 0; i < length; i += 2) {
      const { x, y } = wire.getPointAtLength(i).matrixTransform(matrix);
      if (boxes.some((box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom))
        return { type, crosses: true };
    }
    return { type, crosses: false };
  });
  expect(layout.type).toBeGreaterThan(11);
  expect(layout.crosses).toBe(false);
  const title = page.locator('#extend .j-request');
  await page.evaluate(() => {
    window.addEventListener('animationstart', (event) => {
      if (
        event.animationName === 'j-send-request' &&
        event.target instanceof Element &&
        event.target.matches('#extend .j-request')
      ) {
        event.target.setAttribute('data-received', '');
      }
    });
  });
  await send.click();
  await expect(page).toHaveURL(/#extend$/);
  await expect(title).toHaveAttribute('data-received', '');
  await expect(title).toContainText(question);
  await expect(page.locator('#example-0')).toHaveAttribute('aria-selected', 'true');
  await expect(root).toHaveAttribute('data-journey-playing', 'true');
  await go(page, 'edit', 4);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(send).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const count = await page.evaluate(() => history.length);
  await send.focus();
  await send.press('Enter');
  await expect(root).toHaveAttribute('data-journey', '2');
  await expect(root).toHaveAttribute('data-journey-playing', 'false');
  await expect(page.locator('#example-0')).toHaveAttribute('aria-selected', 'true');
  await expect(title).toContainText(question);
  await expect(page.locator('#extend .j-controls > button').first()).toBeFocused();
  expect(await title.evaluate((el) => el.getAnimations().map((anim) => anim.playState))).not.toContain(
    'running',
  );
  // A swipe to the top left the earlier fragment in the address bar.
  // Back should return to this use of the prompt.
  await expect.poll(() => page.evaluate(() => history.length)).toBe(count + 1);
  await page.goBack();
  await expect(root).toHaveAttribute('data-journey', '1');
  await expect(send).toBeInViewport();
  // Forward restores the same example without a new send gesture.
  await page.goForward();
  await expect(root).toHaveAttribute('data-journey', '2');
  await expect(page.locator('#example-0')).toHaveAttribute('aria-selected', 'true');
  await expect(title).not.toHaveAttribute('data-sent');
  await page.goBack();
  await expect(root).toHaveAttribute('data-journey', '1');
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(root).toHaveAttribute('data-journey', '1');
  await expect(send).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Message Astrid' })).toBeVisible();
});

test('a short phone hands off the visible request from the end of its opening scroll', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent');
  const root = page.locator(main);
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const send = page.getByRole('link', { name: 'Add a 3D view of the edit.' });
  await expect(send).toBeVisible();
  // Check the first rendered position, before the words begin to move.
  // The hero is taller than the viewport and scrolls under the header.
  await send.evaluate((link) => {
    const site = link.closest('main')!;
    const measurement = new MutationObserver(() => {
      if (site.dataset.journey !== '2') return;
      measurement.disconnect();
      const from = link.firstElementChild!.getBoundingClientRect();
      const to = site.querySelector('#extend .j-request span:last-child')!.getBoundingClientRect();
      site.dataset.handoffError = String(
        Math.hypot(
          from.left - to.left + (from.width - to.width) / 2,
          from.top - to.top + (from.height - to.height) / 2,
        ),
      );
    });
    measurement.observe(site, { attributes: true, attributeFilter: ['data-journey'] });
  });
  await send.click();
  await expect(root).toHaveAttribute('data-journey', '2');
  await expect(root).toHaveAttribute('data-handoff-error', /\d/);
  expect(Number(await root.getAttribute('data-handoff-error'))).toBeLessThan(2);
  // Only a settled first visit counts toward the ordinary scroll-back state.
  await expect(root).toHaveAttribute('data-journey-settled', 'true');
  await page.goBack();
  await expect(root).toHaveAttribute('data-journey', '1');
  await expect(send).toBeInViewport();

  // Interrupt a second request before the handoff. Its old departure
  // point must never be used by a later scroll in App.
  await send.evaluate(
    (link) =>
      new Promise<void>((done) => {
        window.addEventListener('scroll', function interrupt() {
          if (window.scrollY <= 0) return;
          window.removeEventListener('scroll', interrupt);
          window.scrollTo({ top: 0, behavior: 'instant' });
          done();
        });
        (link as HTMLElement).click();
      }),
  );
  await expect(page).toHaveURL(/#extend$/);
  await page.locator('.astrid-audience-switch [data-audience="app"]').evaluate((button) => {
    (button as HTMLElement).click();
  });
  await expect(root).toHaveAttribute('data-audience', 'app');
  await expect(root).toHaveAttribute('data-journey', '1');
  await expect(root).not.toHaveAttribute('data-phone-fold');
  await go(page, 'extend', 2);
  expect(await root.getAttribute('data-journey-step')).toBe('2');
  await expect(page.locator('#extend .j-request')).not.toHaveAttribute('data-sent');
});

test('a direct return from Vision brings the phone switch back in reach with its heading', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=app#vision');
  const root = page.locator(main);
  await expect(root).toHaveAttribute('data-journey', '5', { timeout: 60000 });
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const button = root.locator('.astrid-audience-switch button[data-audience="agent"]').first();
  const result = await button.evaluate(async (control) => {
    const site = control.closest('main')!;
    const bar = control.closest('.astrid-audience-switch')!;
    const title = site.querySelector('h1')!;
    const start = performance.now();
    let missed = 0;
    let visible = 0;
    scrollTo({ top: 0, behavior: 'instant' });
    do {
      await new Promise<void>((done) => requestAnimationFrame(() => done()));
      if (site.dataset.journey !== '1') continue;
      const rect = control.getBoundingClientRect();
      if (rect.bottom > innerHeight || rect.top < 0) continue;
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      visible++;
      if (!control.contains(document.elementFromPoint(x, y))) missed++;
      if (visible >= 3 && !bar.getAnimations().length) break;
    } while (performance.now() - start < 5000);
    const transition = (el: Element) => getComputedStyle(el).transitionProperty;
    return { visible, missed, switchMove: transition(bar), titleMove: transition(title) };
  });
  expect(result.visible).toBeGreaterThan(0);
  expect(result.missed).toBe(0);
  expect(result.switchMove).toContain('translate');
  expect(result.titleMove).toContain('translate');
  await button.click();
  await expect(root).toHaveAttribute('data-audience', 'agent');
});

test('the first press can be reversed while the desktop editor is still moving', async ({ page }) => {
  await page.setViewportSize({ width: 1160, height: 768 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=app');
  const site = page.locator(main);
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const control = (mode: string) => site.locator('.astrid-audience-switch [data-audience="' + mode + '"]');
  await control('agent').click();
  await expect(site).toHaveAttribute('data-audience', 'agent');
  // A locator click waits for an overlay to clear. Aim at the visible App
  // button right now, as a second physical press would.
  const point = await control('app').evaluate(async (button) => {
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
    const r = button.getBoundingClientRect();
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    return { x, y, receives: button.contains(document.elementFromPoint(x, y)) };
  });
  expect(point.receives).toBe(true);
  await page.mouse.click(point.x, point.y);
  await expect(site).toHaveAttribute('data-audience', 'app');
  await expect(control('app')).toHaveAttribute('aria-pressed', 'true');
  await expect(page).not.toHaveURL(/experience=agent/);
  const play = site.locator('.astrid-preview-transport-outlet button[aria-label="Play"]');
  await expect(play).toBeEnabled();
  await play.focus();
  await expect(play).toBeFocused();
});

test('phone playback keeps its frame and the reduced-motion hero fits after returning', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  const stage = page.locator('.astrid-editor-stage');
  await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const play = stage.locator('.astrid-preview-transport-outlet button[aria-label="Play"]');
  // Jump, Play and the balancing spacer share the player's original
  // touch sizes. Narrowing only the buttons moved Play off centre.
  const geometry = await play.evaluate((control) => {
    const row = control.parentElement!;
    const preview = control.closest('.astrid-editor-stage')!.querySelector('.astrid-player-surface')!;
    const center = (node: Element) => {
      const { x, width } = node.getBoundingClientRect();
      return x + width / 2;
    };
    const squares = Array.from(row.querySelectorAll('button'), (button) => {
      const { width, height } = button.getBoundingClientRect();
      return Math.min(width, height) >= 44 && Math.abs(width - height) < 1;
    });
    return { squares, offset: Math.abs(center(control) - center(preview)) };
  });
  expect(geometry.squares).toEqual([true, true]);
  expect(geometry.offset).toBeLessThan(1);
  const frame = stage.locator('.astrid-player-surface [data-preview-decoded-frame="true"]').first();
  await play.click();
  await expect
    .poll(async () => Number(await frame.getAttribute('data-preview-presented-frame')))
    .toBeGreaterThan(5);
  // A visibility transition inside the original player used to leave its
  // controls over the rearranged panels for the first few frames.
  const visibility = await page.locator('#extend').evaluate(async (chapter) => {
    const site = chapter.closest('main')!;
    chapter.scrollIntoView({ behavior: 'instant' });
    for (let frame = 0; frame < 12; frame++) {
      await new Promise(requestAnimationFrame);
      if (site.dataset.journey === '2') {
        return getComputedStyle(site.querySelector('.astrid-preview-transport button')!).visibility;
      }
    }
    return 'did not enter Extend';
  });
  expect(visibility).toBe('hidden');
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true');
  await expect(play).toBeAttached();
  // The decoder can still be drawing the last requested frame at pause.
  // Read the playhead in timeline coordinates, independent of the stack's
  // perspective and the different zoom levels in the hero and the edit.
  const playheadFrame = (reference: 'music' | 'light-study-01') =>
    stage.locator(`[data-action-id="${reference}"]`).evaluate(
      (clip, seconds) => {
        const timeline = clip.closest('.astrid-timeline-surface')!;
        const head = timeline.querySelector('[data-testid="timeline-playhead"]')!;
        const position = new DOMMatrixReadOnly(getComputedStyle(head).transform).m41;
        const { left, width } = getComputedStyle(clip);
        return Math.round(((position - parseFloat(left)) / parseFloat(width)) * seconds * 30);
      },
      reference === 'music' ? 28 : 8,
    );
  const held = await playheadFrame('music');
  expect(held).toBeGreaterThan(5);
  await expect(frame).toHaveAttribute('data-preview-presented-frame', String(held));
  await page.getByRole('tab', { name: 'Beat-sync' }).click();
  await expectWorkflowRoute(page);
  await page.getByRole('tab', { name: 'New model' }).click();
  await expect(page.locator('.j-window .j-extension-title small')).toHaveText(/Example/);
  await expect(page.locator('.j-window .j-extension-title small')).toBeVisible();
  const gap = await page.locator('.j-model-route span').evaluate((option) => {
    const tabs = document.querySelectorAll(
      '.astrid-inspector-surface [role="tablist"].grid-cols-4 [role="tab"]',
    );
    const words = document.createRange();
    words.selectNodeContents(tabs[tabs.length - 1]);
    return option.getBoundingClientRect().left - words.getBoundingClientRect().right;
  });
  // Make room for the incoming model without covering the Audio label.
  expect(gap).toBeGreaterThan(3);
  await go(page, 'edit', 4);
  await expect(page.locator('.astrid-timeline-surface [data-action-id^="lake-"]')).toHaveCount(5);
  expect(await playheadFrame('music')).toBe(held);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(play).toBeVisible();
  await expect(stage.locator('[data-action-id="music"]')).toHaveCount(0);
  await expect.poll(() => playheadFrame('light-study-01')).toBe(held);
  await expect(frame).toHaveAttribute('data-preview-presented-frame', String(held));
  for (const audience of ['App', 'Agent']) {
    await page.getByRole('button', { name: audience, exact: true }).click();
    const geometry = await stage.evaluate((el, mode) => {
      const rect = el.getBoundingClientRect();
      const panel = el.querySelector(mode === 'App' ? '.astrid-player-surface' : '.astrid-chat-surface')!;
      const bounds = panel.getBoundingClientRect();
      const line = document.createRange();
      line.selectNode(document.querySelector('h1')!.firstChild!);
      return {
        left: bounds.left - rect.left,
        right: rect.right - bounds.right,
        height: bounds.height,
        lines: line.getClientRects().length,
      };
    }, audience);
    expect(geometry.lines).toBe(1);
    // Percentage division in the phone flex basis once collapsed the
    // editor to its border, leaving the controls on top of each other.
    expect(geometry.height).toBeGreaterThan(100);
    expect(geometry.left).toBeGreaterThan(0);
    expect(Math.abs(geometry.left - geometry.right)).toBeLessThan(2);
  }
});

test('returning from scrolled Vision reveals Home without mixing the two pages of type', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route(
    'https://raw.githubusercontent.com/banodoco/astrid-dev/vision-published/vision.json',
    (route) => route.fulfill({ json: visionFixture() }),
  );
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const html = page.locator('html');
  await page.getByRole('link', { name: 'Vision', exact: true }).first().click();
  await expect(page.locator('.astrid-vision')).toBeVisible();
  await expect(page.locator('.astrid-vision-principles > li').first()).toBeAttached();
  await expect(html).not.toHaveAttribute('data-astrid-page-transition');
  await page.evaluate(() => window.scrollTo({ top: 1400, behavior: 'instant' }));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(500);
  // Sample the real capture before the browser discards the pseudo-elements.
  const supported = await page.evaluate(() => {
    if (!document.startViewTransition) return false;
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = ((update: () => void) => {
      const root = document.documentElement;
      const snapshot = (selector: string) =>
        getComputedStyle(document.querySelector(selector)!).viewTransitionName;
      root.dataset.departMink = snapshot('.astrid-vision-brand img');
      const transition = start(update);
      void transition.ready.then(
        () => {
          const frame = getComputedStyle(root, '::view-transition-new(root)');
          root.dataset.returnMink = snapshot('.astrid-brand-mink:not(.astrid-brand-mink-glint)');
          root.dataset.returnBeta = snapshot('.astrid-beta');
          root.dataset.returnLinks = snapshot('.astrid-hero-note .astrid-social-links');
          root.dataset.returnClip = frame.clipPath;
          root.dataset.returnOpacity = frame.opacity;
        },
        () => {},
      );
      return transition;
    }) as typeof document.startViewTransition;
    return true;
  });
  // Keep the sticky link in place while the header condenses.
  const brand = page.getByRole('link', { name: 'Astrid home', exact: true });
  await expect(brand.locator('img')).toBeInViewport();
  await brand.evaluate((link) => (link as HTMLElement).click());
  await expect(page.locator('.astrid-vision')).toHaveCount(0);
  await expect(html).not.toHaveAttribute('data-astrid-page-transition');
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  if (supported) {
    await expect(html).toHaveAttribute('data-return-clip', /^inset\(/);
    await expect(html).toHaveAttribute('data-return-opacity', '1');
    const phone = await page.evaluate(() => matchMedia('(max-width: 640px)').matches);
    expect(await html.getAttribute('data-depart-mink')).toBe('astrid-brand-mink');
    expect(await html.getAttribute('data-return-mink')).toBe('astrid-brand-mink');
    expect(await html.getAttribute('data-return-beta')).toBe('astrid-brand-beta');
    expect(await html.getAttribute('data-return-links')).toBe(phone ? 'astrid-home-links' : 'none');
  }
});

test('one live editor carries the edit through jumps, manual steps and the Vision round trip', async ({
  page,
  browserName,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home?experience=agent#generate');
  const root = page.locator('[data-astrid-editor-root]');
  await expect(root).toHaveCount(1, { timeout: 60000 });
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const editor = await root.elementHandle();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '3');
  const sources = page.locator('.astrid-timeline-surface [data-action-id^="lake-"]');
  await expect(sources).toHaveCount(5);
  // A clip can be present at the right coordinates but still have a blank
  // thumbnail. Match each wide poster to the source box that carries it.
  const sourcePosters = await sources.evaluateAll((clips) =>
    clips.map((clip) => {
      const id = clip.getAttribute('data-action-id');
      const poster = getComputedStyle(clip, '::after').backgroundImage;
      return poster.includes(`/astrid/journey/${id}-wide.webp`) ? id : null;
    }),
  );
  expect(sourcePosters).toEqual(['lake-01', 'lake-02', 'lake-03', 'lake-04', 'lake-05']);
  const footer = root.getByTestId('timeline-footer-row');
  await expect(footer).toBeHidden();
  await expect(page.locator('.j-shot video')).toHaveCount(0);
  await go(page, 'extend', 2);
  await expect(sources).toHaveCount(0);
  const model = page.getByRole('tab', { name: 'New model' });
  await model.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: '3D view' })).toBeFocused();
  await expect(page.locator('.j-view svg')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expectWorkflowRoute(page);
  await page.keyboard.press('End');
  await expect(model).toHaveAttribute('aria-selected', 'true');
  if (browserName === 'chromium') {
    // When the system replaces the orange fill, selection must still be
    // distinguishable from focus, and follow the arrow key to a new tab.
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' });
    await expect(model).toHaveCSS('text-decoration-line', 'underline');
    await page.keyboard.press('ArrowLeft');
    const beat = page.getByRole('tab', { name: 'Beat-sync' });
    await expect(beat).toBeFocused();
    await expect(beat).toHaveCSS('outline-style', 'solid');
    await expect(beat).toHaveCSS('text-decoration-line', 'underline');
    await expect(model).toHaveCSS('text-decoration-line', 'none');
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'none' });
  }
  await go(page, 'edit', 4);
  await expect(sources).toHaveCount(5);
  await expect(sources.last()).toHaveCSS('opacity', '0.55');
  await expect(footer).toBeHidden();
  await expect(page.locator('.j-history')).toContainText('extended A quiet finish');
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '6');
  // A real gesture may span a slide change on a slower phone. Check that the
  // slide shown when Pause takes effect survives the next 1.6 s deadline.
  await page.getByRole('button', { name: /Show the steps · Create/ }).click();
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', /^[0-5]$/);
  await page.locator('#edit').getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.locator(main)).toHaveAttribute('data-journey-paused', 'true');
  const heldStep = await page.locator(main).getAttribute('data-journey-step');
  expect(heldStep).toMatch(/^[0-5]$/);
  await page.waitForTimeout(2100);
  expect(await page.locator(main).getAttribute('data-journey-step')).toBe(heldStep);
  await go(page, 'vision', 5);
  await page.getByRole('link', { name: /Read the full vision/ }).click();
  await expect(page.locator('.astrid-vision')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/home\?experience=agent#generate$/);
  await expect(page.locator('#vision')).toBeInViewport({ ratio: 0.8 });
  await expect(page.locator(main)).toHaveAttribute('data-journey', '5');
  await expect(page.getByRole('link', { name: /Read the full vision/ })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  const previous =
    (page.viewportSize()?.width ?? 0) < 1100
      ? page.getByRole('link', { name: /Next chapter/ })
      : page.locator('#edit summary');
  await expect(previous).toBeFocused();
  await expect(previous).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator(main)).toHaveAttribute('data-journey', '4');
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expect(sources).toHaveCount(0);
  await expect(footer).toBeVisible();
  await expect(page.locator('.astrid-timeline-surface [data-action-id="music"]')).toHaveCount(0);
  expect(await editor?.evaluate((el) => el.isConnected)).toBe(true);
  await expect(page.locator(main)).toHaveAttribute('data-audience', 'agent');
});

test('fast scroll, reverse and replay cannot leak a late animation into a different section', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-revealed', 'true', {
    timeout: 60000,
  });
  const surfaces = await page.locator('.astrid-editor-surfaces .astrid-surface').elementHandles();
  expect(surfaces).toHaveLength(4);
  await go(page, 'extend', 2);
  // The hero shots carry the transition. Only new clips get an entrance.
  const original = page.locator('.astrid-timeline-surface [data-action-id^="light-study-"]');
  await expect(original).toHaveCount(3);
  expect(
    await original.evaluateAll((clips) => clips.map((clip) => getComputedStyle(clip).animationName)),
  ).not.toContain('astrid-clip-arrive');
  await go(page, 'edit', 4);
  await go(page, 'generate', 3);
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '7');
  await expect(page.locator('.j-shot video')).toHaveCount(1);
  const offset = () =>
    page.locator('#generate').evaluate((chapter) => {
      const top = (selector: string) => chapter.querySelector(selector)!.getBoundingClientRect().top;
      return top('.j-controls > button') - top('.j-dialog');
    });
  await page.getByRole('button', { name: /Replay · Generate/ }).click();
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '0');
  await expect(page.locator('#generate .j-memory')).toContainText('LTX-Video is ready');
  const beforeCloud = await offset();
  await expect(page.locator('.j-shot video')).toHaveCount(0);
  const downloads: string[] = [];
  page.on('request', (request) => {
    if (/\/lake-0\d\.mp4$/.test(request.url())) downloads.push(request.url());
  });
  await expect(page.locator('.j-shot[data-landed=true]')).toHaveCount(5, {
    timeout: 24000,
  });
  await expect(page.locator('.astrid-timeline-surface [data-action-id^="lake-"]')).toHaveCount(5);
  await expect(page.locator('#generate .j-memory')).toContainText('Make them vertical.');
  await expect(page.locator('#generate .j-memory')).toContainText('Reframed to 9:16.');
  expect(Math.abs((await offset()) - beforeCloud)).toBeLessThan(1);
  if ((page.viewportSize()?.width ?? 0) < 1100) {
    await expect(page.locator('#generate .j-example')).toContainText('Simulated results');
    await expect(page.locator('.j-machines')).toContainText('Flux.1 dev');
    await expect(page.locator('.j-machines')).toContainText('Wan 2.2');
  } else {
    await expect(page.locator('.j-readouts:visible .j-sample:visible')).toHaveText(['Example', 'Example']);
  }
  // The fifth shot rolls into the first again without another download.
  await expect
    .poll(
      () =>
        page.evaluate(
          () => document.querySelector<HTMLVideoElement>('.j-shot[data-shot="1"] video')?.currentTime ?? 0,
        ),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0.1);
  expect(downloads).toHaveLength(5);
  expect(new Set(downloads).size).toBe(5);
  await go(page, 'edit', 4);
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '6');
  await expect(page.locator('.j-edit-actors')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('.j-shot video')).toHaveCount(0);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expect(page.locator(main)).not.toHaveAttribute('data-astrid-direct-entry');
  for (const surface of surfaces) {
    expect(await surface.evaluate((el) => el.isConnected)).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('a reduced-motion Edit link waits for the real clips before anchoring its annotations', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home#edit');
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '6');
  await expect(page.locator('.j-edit-actors')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await expect(page.locator('.j-crossfade')).toBeVisible();
  const gap = await page.locator('[data-action-id="light-study-03"]').evaluate((clip) => {
    const edge = document.querySelector('.j-crossfade')!.getBoundingClientRect().right;
    return Math.abs(clip.getBoundingClientRect().left - edge);
  });
  expect(gap).toBeLessThan(1.5);
  // Passing shapes has to stay distinct from A quiet finish. Its first,
  // middle and last stills share a footprint derived from the native row.
  const strip = await page.locator('[data-action-id="light-study-02"]').evaluate((clip) => {
    const stills = getComputedStyle(clip, '::after');
    const height = parseFloat(stills.height);
    return {
      inset: parseFloat(stills.getPropertyValue('--j-row-height')) - height,
      frames: new Set(stills.backgroundImage.match(/url\([^)]*\)/g)).size,
      adaptive: CSS.supports('width', 'round(down, 100%, 1px)'),
    };
  });
  expect(strip.inset).toBe(29);
  expect(strip.frames).toBe(strip.adaptive ? 3 : 1);
});

test.describe('live trim playback', () => {
  // Exercise the real 520 ms transition at CSS resolution. At 3× scale
  // software WebKit can deliver transitionrun after the trim has finished.
  test.use({ deviceScaleFactor: 1 });

  test('Pause holds the live trim and the pointer at the same instant', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    // Trigger the actual control from the transition event. A round trip to
    // the test runner can be longer than the entire trim on a busy machine.
    await page.addInitScript(() => {
      function pauseTrim(event: TransitionEvent) {
        if (
          event.propertyName !== 'width' ||
          !(event.target instanceof HTMLElement) ||
          event.target.dataset.actionId !== 'light-study-01' ||
          document.querySelector('main')?.dataset.journeyStep !== '1'
        )
          return;
        document.removeEventListener('transitionrun', pauseTrim, true);
        document.querySelector<HTMLButtonElement>('#edit .j-controls > button:nth-child(2)')?.click();
      }
      document.addEventListener('transitionrun', pauseTrim, true);
    });
    await page.goto('/home#edit');
    await expect(page.locator(main)).toHaveAttribute('data-journey-paused', 'true', { timeout: 60_000 });
    const clip = page.locator('.astrid-timeline-surface [data-action-id="light-study-01"]');
    const measure = () =>
      clip.evaluate((el) => {
        const hand = document.querySelector('.j-hand')!;
        const trim = el
          .getAnimations()
          .find((a) => 'transitionProperty' in a && a.transitionProperty === 'width');
        // A pause can still be pending in the compositor when playState
        // changes. Wait for the press and the clip to finish pausing.
        const pointerAnimations = hand.getAnimations({ subtree: true });
        return {
          width: parseFloat(getComputedStyle(el).width),
          destination: parseFloat(el.style.width),
          pointer: hand.querySelector('.j-pointer')!.getBoundingClientRect().left,
          error: Math.abs(hand.getBoundingClientRect().left - el.getBoundingClientRect().right),
          held:
            trim?.playState === 'paused' &&
            !trim.pending &&
            pointerAnimations.every((a) => a.playState !== 'running' && !a.pending),
        };
      });
    await expect.poll(async () => (await measure()).held).toBe(true);
    const first = await measure();
    await page.waitForTimeout(720);
    const last = await measure();
    expect(last.width).toBeCloseTo(first.width, 1);
    expect(last.pointer).toBeCloseTo(first.pointer, 1);
    expect(first.error).toBeLessThan(0.5);
    expect(last.error).toBeLessThan(0.5);
    expect(last.width).toBeGreaterThan(last.destination);
    const history = page.locator('.j-history');
    const reply = page.locator('#edit .j-reply');
    await expect(history).toContainText('Light study · 3 clips');
    await expect(reply).toBeHidden();

    // A real pause often lands at time zero. Scrub only the paused clip to
    // two interior frames to expose any independent clock on the pointer.
    const seek = async (ms: number) => {
      await clip.evaluate(async (el, at) => {
        const trim = el
          .getAnimations()
          .find((a) => 'transitionProperty' in a && a.transitionProperty === 'width');
        if (!trim) throw new Error('Missing trim transition');
        trim.currentTime = at;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      }, ms);
      return measure();
    };
    const early = await seek(48);
    const middle = await seek(260);
    expect(early.width - middle.width).toBeGreaterThan(1);
    expect(early.error).toBeLessThan(0.5);
    expect(middle.error).toBeLessThan(0.5);
    await page.locator('#edit').getByRole('button', { name: 'Resume', exact: true }).click();
    await expect.poll(async () => (await measure()).width).toBeCloseTo(first.destination, 1);
    await expect(history).toContainText('You · trimmed First light');
    await expect(history).toContainText('Astrid · moved two shots left');
    await expect(reply).toHaveText(/Closed the gap. That’s 26s of video/);
    await expect(reply).toBeVisible();
    const opening = await clip.boundingBox();
    const next = await page.locator('[data-action-id="light-study-02"]').boundingBox();
    expect(Math.abs(next!.x - (opening!.x + opening!.width))).toBeLessThan(1);
  });

  test('the three live seams land one beat at a time and pause on the same clock', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home#edit');
    await page.waitForFunction(
      () => {
        if (!document.querySelector('.j-snip')) return false;
        const clips = document.querySelectorAll('[data-action-id^="light-study-0"]');
        if (clips.length !== 3 || ![...clips].every((el) => el.getAnimations().length)) return false;
        document.querySelector<HTMLButtonElement>('#edit .j-controls > button:nth-child(2)')!.click();
        return true;
      },
      undefined,
      { timeout: 60_000 },
    );
    await expect(page.locator(main)).toHaveAttribute('data-journey-paused', 'true');
    const result = await page.locator('.astrid-timeline-surface').evaluate(async (timeline) => {
      const clips = [1, 2, 3].map((n) =>
        timeline.querySelector('[data-action-id="light-study-0' + n + '"]')!,
      );
      const edits = clips.map((el) => el.getAnimations()[0]);
      const snip = document.querySelector('.j-snip')!.getAnimations()[0];
      await Promise.all([...edits, snip].map((a) => a.ready));
      const drift = edits.map((a) => Math.abs(Number(a.currentTime) - Number(snip.currentTime)));
      const music = timeline.querySelector('[data-action-id="music"]')!.getBoundingClientRect();

      // Sample actual clip boxes in the rests between the three gestures.
      const frames = [100, 600, 1100, 1520].map((ms) => {
        for (const edit of edits) edit.currentTime = ms;
        const boxes = clips.map((el) => el.getBoundingClientRect());
        const edges = boxes.map((b) => (28 * (b.right - music.left)) / music.width);
        const gaps = boxes.slice(1).map((b, i) => Math.abs(b.left - boxes[i].right));
        return { edges, gaps };
      });
      return { drift, frames };
    });
    expect(Math.max(...result.drift)).toBeLessThan(2);
    for (const [i, frame] of result.frames.entries()) {
      expect(Math.max(...frame.gaps)).toBeLessThan(0.1);
      const expected = [i > 0 ? 7 : 6, i > 1 ? 19 : 18, i > 2 ? 27 : 26];
      frame.edges.forEach((value, j) => expect(value).toBeCloseTo(expected[j], 1));
    }
  });

  test('the film strip starts every forward and reverse move where it was last drawn', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home#extend');
    const site = page.locator(main);
    await expect(site).toHaveAttribute('data-journey', '2');
    await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
    const panel = await page.locator('.astrid-timeline-surface').elementHandle();
    for (const id of ['generate', 'edit', 'generate', 'extend']) {
      const first = await panel!.evaluate(async (timeline, destination) => {
        const site = timeline.closest<HTMLElement>('[data-journey]')!;
        const stage = site.querySelector('.j-stage')!;
        const read = () => {
          const box = timeline.getBoundingClientRect();
          const anchor = stage.getBoundingClientRect();
          return [box.x - anchor.x, box.y - anchor.y, box.width, box.height];
        };
        // Measuring in a later animation frame could miss a discontinuity
        // when the edit and the sources change their native row heights.
        const target = document.getElementById(destination)!;
        const before = read();
        const after = await new Promise<number[]>((resolve, reject) => {
          const timer = window.setTimeout(() => {
            observe.disconnect();
            reject(new Error('Chapter did not change'));
          }, 5000);
          const observe = new MutationObserver(() => {
            observe.disconnect();
            window.clearTimeout(timer);
            resolve(read());
          });
          observe.observe(site, { attributes: true, attributeFilter: ['data-journey'] });
          target.scrollIntoView({ behavior: 'instant' });
        });
        return { before, after, same: timeline.isConnected };
      }, id);
      expect(first.same).toBe(true);
      expect(first.before[2]).toBeGreaterThan(100);
      for (let i = 0; i < 4; i++) {
        expect(Math.abs(first.after[i] - first.before[i]), id + ' first frame, component ' + i).toBeLessThan(
          1.5,
        );
      }
      await expect(site).toHaveAttribute('data-journey-settled', 'true');
    }
  });

  test('a phone rotation refits the live edit without replaying the panel transition', async ({ page }) => {
    const portrait = { width: 390, height: 844 };
    await page.setViewportSize(portrait);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home#edit');
    const root = page.locator(main);
    await expect(root).toHaveAttribute('data-journey-settled', 'true', {
      timeout: 60_000,
    });
    await page.locator('#edit').getByRole('button', { name: 'Pause', exact: true }).click();
    await expect(root).toHaveAttribute('data-journey-paused', 'true');
    const step = await root.getAttribute('data-journey-step');
    const timeline = page.locator('.astrid-timeline-surface');
    await expect(page.locator('.j-edit-actors')).toHaveAttribute('data-ready', 'true');
    for (const viewport of [
      { width: 844, height: 390 },
      // The stage reaches its minimum height. A height-only resize then
      // changes the pinned origin without resizing the timeline or stage.
      { width: 844, height: 256 },
      { width: 844, height: 280 },
      portrait,
      { width: 390, height: 760 },
      { width: 320, height: 568 },
    ]) {
      await page.setViewportSize(viewport);
      await expect
        .poll(() => page.evaluate(() => ({ width: innerWidth, height: innerHeight })))
        .toEqual(viewport);
      // Check the reflow itself. Waiting for the 1080 ms transition to end
      // would miss a cropped panel or a cut marker moving without its clip.
      const bounds = await timeline.evaluate(async (panel) => {
        const actor = document.querySelector<HTMLElement>('.j-edit-actors')!;
        let overflow = 0;
        let error = 0;
        for (let frame = 0; frame < 4; frame++) {
          // Read after the browser has delivered this frame's resize observations.
          await new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done, 0)));
          const stage = document.querySelector('.j-stage')!.getBoundingClientRect();
          const box = panel.getBoundingClientRect();
          const last = panel.querySelector('[data-action-id="light-study-03"]')!.getBoundingClientRect();
          const lake = panel.querySelector('[data-action-id="lake-05"]')!.getBoundingClientRect();
          const edge =
            actor.getBoundingClientRect().left + parseFloat(actor.style.getPropertyValue('--edit-last'));
          overflow = Math.max(
            overflow,
            stage.left - box.left,
            stage.top - box.top,
            box.right - stage.right,
            box.bottom - stage.bottom,
            lake.right - box.right,
          );
          error = Math.max(error, Math.abs(edge - last.right));
        }
        return { overflow, error };
      });
      const size = `${viewport.width} × ${viewport.height}`;
      expect(bounds.overflow, `Timeline overflow at ${size}`).toBeLessThan(1);
      expect(bounds.error, `Clip marker offset at ${size}`).toBeLessThan(1);
      await expect(root).toHaveAttribute('data-journey-step', step!);
    }
  });
});

test.describe('chapter reading palette', () => {
  test.use({ timezoneId: 'UTC' });

  // Keep the chapter, sky frame and time together. The sky can paint a bright
  // patch behind settled text even though the paper and ink alone pass.
  const scenes = [
    {
      title: 'the moving clouds behind Edit preserve the contrast of the description',
      time: '06:30',
      frame: 27,
      chapter: '4',
      selector: '#edit .j-deck',
    },
    {
      title: 'the small demo label in Extend stays legible at dusk',
      time: '17:45',
      frame: 1,
      chapter: '2',
      selector: '#extend .j-example',
    },
  ];
  for (const { title, time, frame, chapter, selector } of scenes) {
    test(title, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await fixJourneyTime(page, `2026-10-20T${time}:00Z`);
      await page.goto('/home');
      await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
        timeout: 60000,
      });
      await page.evaluate((position) => {
        const top = (id: string) => document.getElementById(id)!.getBoundingClientRect().top + scrollY;
        scrollTo(0, top('extend') + ((top('vision') - top('extend')) * position) / 48);
      }, frame);
      await expect(page.locator(main)).toHaveAttribute('data-journey', chapter);
      await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true');
      const text = page.locator(selector);
      await expect(text).toBeInViewport({ ratio: 0.99 });
      // Keep the text in layout and sample the actual composited sky behind it.
      const sky = await text.screenshot({
        scale: 'css',
        style: `${selector} { opacity: 0 !important }`,
      });
      const minimum = await text.evaluate(async (el, png) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        function luminance(rgb: Uint8ClampedArray, start: number) {
          return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
            const v = rgb[start + i] / 255;
            return sum + weight * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
          }, 0.05);
        }
        ctx.fillStyle = getComputedStyle(el).color;
        ctx.fillRect(0, 0, 1, 1);
        const fg = luminance(ctx.getImageData(0, 0, 1, 1).data, 0);
        ctx.drawImage(image, 0, 0);
        const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
        let worst = Infinity;
        for (let i = 0; i < pixels.length; i += 4) {
          const bg = luminance(pixels, i);
          worst = Math.min(worst, Math.max(bg / fg, fg / bg));
        }
        return worst;
      }, sky.toString('base64'));
      expect(minimum).toBeGreaterThanOrEqual(4.5);
    });
  }

  test('the heading and its label stay legible through dusk in both directions', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await fixJourneyTime(page);
    // Measure a normal scroll through the chapters. With an initial fragment,
    // WebKit can restore its anchor before the first frame of a scripted scroll.
    await page.goto('/home');
    await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60000,
    });
    await go(page, 'generate', 3);
    await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });

    for (const id of ['edit', 'generate']) {
      const sample = await page.locator('#' + id).evaluate(async (chapter) => {
        const paper = chapter.closest('main')!;
        const heading = chapter.querySelector('h2')!;
        const label = chapter.querySelector('.j-eyebrow')!;
        // Resolve the browser's interpolated color (which may be OKLab) to sRGB.
        const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
        function luminance(color: string) {
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          const pixel = ctx.getImageData(0, 0, 1, 1).data;
          return [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
            const v = pixel[i] / 255;
            return sum + weight * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
          }, 0.05);
        }
        const initial = luminance(getComputedStyle(paper).backgroundColor);
        const theme = paper.dataset.theme;
        let firstChapter: string | undefined;
        let largestDifference = 0;
        let minimum = Infinity;
        let frames = 0;
        const start = performance.now();
        chapter.scrollIntoView({ behavior: 'instant' });
        do {
          await new Promise(requestAnimationFrame);
          frames++;
          // A fast palette update used to leave the previous panels on
          // screen for one or more frames under the new reading colors.
          if (paper.dataset.theme !== theme) firstChapter ??= paper.dataset.journey;
          const bg = luminance(getComputedStyle(paper).backgroundColor);
          // The timeline should change from light to dark on the same
          // frame as the paper behind the story, including on the way back.
          const row = paper.querySelector('[data-timeline-row-layout="managed"]')!;
          const track = luminance(getComputedStyle(row).backgroundColor);
          largestDifference = Math.max(largestDifference, Math.abs(bg - track));
          for (const el of [heading, label]) {
            const fg = luminance(getComputedStyle(el).color);
            minimum = Math.min(minimum, Math.max(bg / fg, fg / bg));
          }
          if (Math.abs(bg - initial) > 0.5 && paper.getAnimations().length === 0) {
            return { switched: true, minimum, firstChapter, largestDifference };
          }
          // Full-density WebKit without a hardware GPU can take seconds to
          // present a frame. Keep sampling until the actual transition ends.
        } while (performance.now() - start < 20_000);
        // Distinguish a missed scroll from a long frame or an unfinished fade.
        return {
          switched: false,
          firstChapter,
          largestDifference,
          minimum,
          frames,
          initial,
          final: luminance(getComputedStyle(paper).backgroundColor),
          section: paper.dataset.journey,
          scrollY,
          targetTop: chapter.getBoundingClientRect().top,
          animations: paper.getAnimations().map((a) => a.playState),
        };
      });
      expect(sample.switched, id + ' ' + JSON.stringify(sample)).toBe(true);
      expect(sample.firstChapter, id).toBe(id === 'edit' ? '4' : '3');
      expect(sample.minimum, id).toBeGreaterThanOrEqual(4.5);
      expect(sample.largestDifference, id).toBeLessThan(0.35);
    }
  });
});

test('keyboard traversal reaches each transcript and returns to the hero', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-revealed', 'true', {
    timeout: 60000,
  });
  // A settled hero can still have raised a resize loop during the first layout.
  expect((await page.pageErrors()).map((error) => error.message)).toEqual([]);
  const first = page.getByRole('tab', { name: '3D view' });
  await page.keyboard.press('Tab');
  if ((page.viewportSize()?.width ?? 0) < 1100) {
    // Each compact page exposes its own controls and a persistent pair
    // of chapter links. Other pages can only be reached by navigation.
    const discover = page.locator('.j-discover');
    await discover.focus();
    await expect(discover).toBeFocused();
    await page.keyboard.press('Enter');
    const site = page.locator(main);
    const nav = page.getByRole('navigation', { name: 'Chapters' });
    await expect(site).toHaveAttribute('data-journey', '2');
    await first.focus();
    await expect(first).toBeFocused();
    await expect(page.locator('.astrid-audience-switch')).toHaveJSProperty('inert', true);
    for (const [chapter, id] of [
      [2, 'extend'],
      [3, 'generate'],
      [4, 'edit'],
    ] as const) {
      await expect(site).toHaveAttribute('data-journey', String(chapter));
      const origin = await page.evaluate(() => scrollY);
      const replay = page.locator('#' + id + ' .j-controls > button');
      if (chapter === 2) await page.keyboard.press('Tab');
      else await replay.focus();
      await expect(replay).toBeFocused();
      await expect(replay).toBeInViewport({ ratio: 0.99 });
      await page.keyboard.press('Tab');
      const summary = page.locator('#' + id + ' summary');
      await expect(summary).toBeFocused();
      await page.keyboard.press('Enter');
      const transcript = page.locator('#' + id + ' details');
      await expect(transcript).toHaveJSProperty('open', true);
      await page.keyboard.press('Tab');
      const close = transcript.getByRole('button', { name: 'Close transcript' });
      await expect(close).toBeFocused();
      const sheet = transcript.locator('.j-transcript');
      if (await sheet.evaluate((el) => el.scrollHeight > el.clientHeight + 1)) {
        await page.keyboard.press('PageDown');
        await expect.poll(() => sheet.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
        await expect(close).toBeInViewport({ ratio: 0.99 });
        expect(await page.evaluate(() => scrollY)).toBe(origin);
      }
      await page.keyboard.press('Escape');
      await expect(transcript).toHaveJSProperty('open', false);
      await expect(summary).toBeFocused();
      expect(await page.evaluate(() => scrollY)).toBe(origin);
      await page.keyboard.press('Tab');
      await expect(nav.getByRole('link', { name: /Previous chapter/ })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(nav.getByRole('link', { name: /Next chapter/ })).toBeFocused();
      await page.keyboard.press('Enter');
    }
    await expect(site).toHaveAttribute('data-journey', '5');
    await expect(page.locator('#vision a')).toBeInViewport();
    await page.locator('#vision a').focus();
    await page.keyboard.press('Shift+Tab');
    await expect(site).toHaveAttribute('data-journey', '4');
    await page.locator('.j-home-link').focus();
    await page.keyboard.press('Enter');
    await expect(site).toHaveAttribute('data-journey', '1');
    await expect(page.locator('.astrid-audience-switch')).toHaveJSProperty('inert', false);
    return;
  }
  await first.focus();
  await expect(first).toBeFocused();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '2');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  const audience = page.locator('.astrid-audience-switch');
  await expect(audience).toHaveJSProperty('inert', true);
  await audience
    .locator('button')
    .first()
    .evaluate((el) => el.focus({ preventScroll: true }));
  await expect(first).toBeFocused();
  for (const id of ['extend', 'generate', 'edit']) {
    await page.keyboard.press('Tab');
    await expect(page.locator('#' + id + ' .j-controls > button')).toBeFocused();
    await page.keyboard.press('Tab');
    const summary = page.locator('#' + id + ' summary');
    await expect(summary).toBeFocused();
    await page.keyboard.press('Enter');
    const transcript = page.locator('#' + id + ' details');
    await expect(transcript).toHaveJSProperty('open', true);
    await page.keyboard.press('Enter');
    await expect(transcript).toHaveJSProperty('open', false);
  }
  await page.keyboard.press('Tab');
  await expect(page.locator('#vision a')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('#edit summary')).toBeFocused();
  // Reach the skip link through the chapter controls without relying on a
  // platform-specific scroll shortcut. Select the chapter buttons directly.
  // A closed transcript can still contain hidden audio controls until toggle fires.
  for (const selector of [
    '#edit .j-controls > button',
    '#generate summary',
    '#generate .j-controls > button',
    '#extend summary',
    '#extend .j-controls > button',
    '#extend [aria-selected="true"]',
    '.j-home-link',
  ]) {
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator(selector)).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expect(audience).toHaveJSProperty('inert', false);
  await expect(page.getByRole('navigation', { name: 'Explore Astrid' })).toBeVisible();
});

test('rejects motion on preference change and only resumes by request', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home#generate');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-revealed', 'true', {
    timeout: 60000,
  });
  await expect(page.locator(main)).toHaveAttribute('data-journey', '3');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '7');
  await expect(page.locator('.j-shot video')).toHaveCount(0);
  await page
    .locator('#generate')
    .getByRole('button', { name: /Show the steps/ })
    .click();
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '0');
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '1');
  const controls = page.locator('#generate .j-controls');
  await controls.getByRole('button', { name: 'Pause' }).press('Enter');
  await expect(page.locator(main)).toHaveAttribute('data-journey-paused', 'true');
  await expect(page.locator('.j-shot video')).toHaveCount(0);
  await controls.getByRole('button', { name: 'Resume' }).press('Enter');
  // The slideshow ends and removes the focused Pause button.
  await expect(controls.getByRole('button', { name: /Show the steps/ })).toBeFocused({ timeout: 20_000 });
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '7');
});

async function expectGridAtWindowBottom(page: Page) {
  // The hero can be taller than the window. Pinning its top on the way
  // into Extend used to move the timeline by as much as a whole screen.
  await expect
    .poll(() =>
      page
        .locator('.astrid-landing-grid')
        .evaluate((grid) => Math.abs(grid.getBoundingClientRect().bottom - innerHeight)),
    )
    .toBeLessThan(2);
}

test('a display cutout leaves room for both the installation log and the edit history', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 606 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home#extend');
  const root = page.locator(main);
  await expect(root).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  // Supply the same safe area in each engine, independent of its emulated device.
  await page.addStyleTag({
    content: `
      @media (orientation: portrait) { .astrid-public-site[data-journey] { --j-safe-top: 50px; } }
      @media (orientation: landscape) { .astrid-public-site[data-journey] { --j-safe-edge: 59px; } }
    `,
  });
  const box = (selector: string) =>
    page.locator(selector).evaluate((el) => {
      const { top, bottom, left, right, height } = el.getBoundingClientRect();
      return { top, bottom, left, right, height };
    });
  await expect.poll(async () => (await box('.j-stage')).top).toBeGreaterThanOrEqual(50);
  await expect(page.locator('.astrid-editor-stage')).toHaveCSS('box-shadow', 'none');
  const last = await box('.j-install-log span:last-child');
  expect(last.height).toBeGreaterThan(0);
  expect(last.bottom).toBeLessThan((await box('.j-window .j-stamp')).top);
  await go(page, 'edit', 4);
  await expect(page.locator('.j-edit-actors')).toHaveAttribute('data-ready', 'true');
  await expect.poll(async () => (await box('.j-history')).top).toBeGreaterThanOrEqual(50);
  await expect
    .poll(async () => (await box('.j-history')).top - (await box('.astrid-timeline-surface')).bottom)
    .toBeGreaterThan(2);

  await page.setViewportSize({ width: 852, height: 393 });
  // Wait for the director to re-anchor the edit before asking to go Home.
  // WebKit can deliver the resize event after the viewport has changed.
  await expect.poll(async () => Math.abs((await box('#edit')).top)).toBeLessThan(2);
  await expect(root).toHaveAttribute('data-journey', '4');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(root).toHaveAttribute('data-journey', '1');
  expect((await box('.astrid-brand')).left).toBeGreaterThanOrEqual(59);
  expect((await box('.astrid-audience-switch')).right).toBeLessThanOrEqual(852 - 59);
});

test('a shallow desktop can reach the hero actions and see the entire edit', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const end = await page
    .locator('.astrid-landing-grid')
    .evaluate((grid) => (grid as HTMLElement).offsetHeight - innerHeight);
  expect(end).toBeGreaterThan(0);
  await page.evaluate((y) => scrollTo(0, y), end);
  await expectGridAtWindowBottom(page);
  await expect(page.locator('.astrid-hero-actions')).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await go(page, 'extend', 2);
  await expectGridAtWindowBottom(page);
  await expect(page.locator('.j-window')).toBeInViewport({ ratio: 0.99 });
  await go(page, 'generate', 3);
  await expect(page.locator('.astrid-timeline-surface')).toBeInViewport({ ratio: 0.99 });
  await go(page, 'edit', 4);
  await expect(page.locator('.j-caption')).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator('.j-history')).toBeInViewport({ ratio: 0.99 });
  await go(page, 'vision', 5);
  await expect(page.locator('.j-lookup')).toBeInViewport({ ratio: 0.99 });
  await page.evaluate((y) => scrollTo(0, y), end);
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expectGridAtWindowBottom(page);
  await expect(page.locator('.astrid-hero-actions')).toBeInViewport({ ratio: 0.99 });

  // After a resize and return to Extend, WebKit could paint an opaque film
  // thumbnail over the entire sky. Neither disc spans this wide a canvas.
  const sky = page.locator('.astrid-sky canvas[data-layer="sky"]');
  const columns = () => sky.evaluate((el: HTMLCanvasElement) => el.width);
  const original = await columns();
  await page.setViewportSize({ width: 1440, height: 480 });
  await page.evaluate(() => scrollTo(0, 0));
  await expect.poll(columns).toBeGreaterThan(original);
  await go(page, 'extend', 2);
  await page.getByRole('tab', { name: 'New model' }).click();
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true');
  const transparent = await sky.evaluate((canvas: HTMLCanvasElement) => {
    const { width, height } = canvas;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
    let empty = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] === 0) empty++;
    return empty / (width * height);
  });
  expect(transparent).toBeGreaterThan(0.05);
});

test('a small landscape phone leaves room for the film, Agent and the installation result', async ({
  page,
}) => {
  const viewport = { width: 640, height: 360 };
  await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  const grid = page.locator('.astrid-landing-grid');
  await expect(grid.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const height = await grid.evaluate((el) => (el as HTMLElement).offsetHeight);
  expect(height).toBeGreaterThan(viewport.height);
  const panelHeight = (selector: string) =>
    grid.locator(selector).evaluate((el) => el.getBoundingClientRect().height);
  expect(await panelHeight('.astrid-player-surface')).toBeGreaterThan(100);
  await page.evaluate((y) => scrollTo(0, y), height - viewport.height);
  await expect(grid.locator('.astrid-hero-actions')).toBeInViewport({ ratio: 0.95 });
  await expect(grid.getByRole('button', { name: 'Play', exact: true })).toBeInViewport();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await grid.getByRole('button', { name: 'Agent', exact: true }).click();
  await expect.poll(() => panelHeight('.astrid-chat-surface')).toBeGreaterThan(100);
  await go(page, 'extend', 2);
  await expectGridAtWindowBottom(page);
  await page.getByRole('tab', { name: 'New model' }).click();
  const result = page.locator(".j-stack[data-example='2'] .j-window .j-stamp");
  await expect(result).toBeInViewport({ ratio: 0.99 });
  expect(
    await result.evaluate((el) => {
      const box = el.closest('.j-window')!.getBoundingClientRect();
      const stamp = el.getBoundingClientRect();
      return stamp.top >= box.top && stamp.bottom <= box.bottom;
    }),
  ).toBe(true);
  await page.evaluate(() => scrollTo(0, 0));
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
});

test('a short landscape hero scrolls naturally and its Agent panels stay sharp', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  const grid = page.locator('.astrid-landing-grid');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-revealed', 'true', {
    timeout: 60000,
  });
  const agent = grid.getByRole('button', { name: 'Agent', exact: true });
  await expect(agent).toBeInViewport();
  await agent.click();
  await expect(page.locator(main)).toHaveAttribute('data-audience', 'agent');
  const height = await grid.evaluate((el) => (el as HTMLElement).offsetHeight);
  expect(height).toBeGreaterThan(390);
  await page.evaluate((h) => scrollTo(0, h - 390), height);
  await expect(page.locator('.astrid-editor-stage')).toBeInViewport();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expectGridAtWindowBottom(page);
  await go(page, 'extend', 2);
  await expectGridAtWindowBottom(page);
  await expect(page.locator('.astrid-chat-surface')).toHaveCSS('opacity', '1');
  const bounds = await page.evaluate(() => {
    const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const label = rect('.j-agent'),
      chat = rect('.astrid-chat-surface');
    return [
      Math.abs(label.left - chat.left),
      Math.abs(label.top - chat.top),
      rect('#extend .j-eyebrow').top - rect('.j-stage').bottom,
    ];
  });
  expect(bounds[0]).toBeLessThan(3);
  expect(bounds[1]).toBeLessThan(3);
  expect(bounds[2]).toBeGreaterThan(0);
  await go(page, 'edit', 4);
  await expect(page.locator('.astrid-timeline-surface')).toHaveCSS('filter', 'none');
  await expect(page.locator('.j-stage')).toBeInViewport({ ratio: 0.99 });
});

test('the transcript and chapter arrows survive motion and layout changes', async ({ page }) => {
  const phone = { width: 390, height: 844 };
  await page.setViewportSize(phone);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const edit = await openEditTranscript(page);
  const close = edit.getByRole('button', { name: 'Close transcript' });
  await expect(close).toBeInViewport({ ratio: 0.99 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // A transform on the toolbar used to cut off the entire fixed sheet.
  const hidden = await close.evaluate(async (button) => {
    const sheet = button.closest('.j-transcript')!;
    const start = performance.now();
    let missed = 0;
    do {
      await new Promise<void>((done) => requestAnimationFrame(() => done()));
      const { x, y, width, height } = button.getBoundingClientRect();
      if (
        Math.abs(sheet.getBoundingClientRect().bottom - innerHeight) > 1 ||
        !button.contains(document.elementFromPoint(x + width / 2, y + height / 2))
      )
        missed++;
    } while (performance.now() - start < 800);
    return missed;
  });
  expect(hidden).toBe(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page
    .locator('#vision')
    .evaluate((vision) =>
      scrollBy({ top: vision.getBoundingClientRect().top - innerHeight * 0.87, behavior: 'instant' }),
    );
  await expect(edit.locator('summary')).not.toBeInViewport();
  await expect(close).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(edit.locator('summary')).toBeFocused();
  await expect(edit.locator('summary')).toBeInViewport({ ratio: 0.99 });

  // An earlier desktop disclosure should not hide the current phone note.
  await page.setViewportSize({ width: 1440, height: 900 });
  await go(page, 'extend', 2);
  await page.locator('#extend summary').click();
  await expect(page.locator('#extend details')).toHaveJSProperty('open', true);
  await go(page, 'generate', 3);
  await page.setViewportSize(phone);
  await expect(page.locator(main)).toHaveAttribute('data-journey', '3');
  await expect(page.locator('#extend details')).toHaveJSProperty('open', false);
  await expect(page.locator('#generate h2')).toBeVisible();
  await expect(page.getByRole('link', { name: /Next chapter/ })).toBeInViewport({ ratio: 0.99 });
});

test('enlarged phone text keeps the whole transcript, picture and navigation reachable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home#edit');
  const root = page.locator(main);
  const edit = page.locator('#edit');
  const pane = edit.locator('.j-copy');
  await expect(root).toHaveAttribute('data-journey', '4', { timeout: 60000 });
  await expect(root).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  await expect(pane).not.toHaveAttribute('tabindex', '0');
  await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));
  await expect(pane).toHaveAttribute('tabindex', '0');
  await expect(edit.locator('h2')).toBeInViewport({ ratio: 0.99 });
  const start = await page.evaluate(() => window.scrollY);
  await pane.focus();
  await page.keyboard.press('End');
  await expect(edit.locator('summary')).toBeInViewport({ ratio: 0.99 });
  await edit.locator('summary').press('Enter');
  await expect(edit.locator('.j-soundtrack')).toBeVisible();
  await expect(edit.locator('.j-log-head')).toBeInViewport();
  await pane.evaluate((node) => (node.scrollTop = node.scrollHeight));
  await expect(edit.locator('.j-log-head button')).toBeInViewport({ ratio: 0.99 });
  expect(await pane.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThan(2);
  await expect(page.locator('.j-stage')).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByRole('link', { name: /Next chapter/ })).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press('Escape');
  await expect(edit.locator('summary')).toBeFocused();
  await expect(edit.locator('summary')).toBeInViewport({ ratio: 0.99 });
  await expect(root).toHaveAttribute('data-journey', '4');
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - start)).toBeLessThan(2);
  await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
  await expect(pane).not.toHaveAttribute('tabindex', '0');
  await expect(edit.locator('h2')).toBeInViewport({ ratio: 0.99 });
});

test('rotating a paused phone keeps the reply on the same frame as the lake pictures', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home#generate');
  const root = page.locator(main);
  const generate = page.locator('#generate');
  await expect(root).toHaveAttribute('data-journey', '3', { timeout: 60000 });
  await expect(root).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  await generate.getByRole('button', { name: /Replay/ }).click();
  const fifth = page.locator('.j-shot[data-shot="5"] .j-frame');
  const reply = generate.locator('.j-reply p');
  // Pause between two prints at a paint boundary, without the round trip
  // to the test driver letting the fifth frame finish on a slow device.
  await page.waitForFunction(() => {
    const fifth = document.querySelector('.j-shot[data-shot="5"] .j-frame');
    const print = fifth?.getAnimations().find((a) => 'animationName' in a && a.animationName === 'j-print');
    if (!print || Number(print.currentTime) < 730) return false;
    document.querySelector<HTMLButtonElement>('#generate [title="Pause"]')?.click();
    return true;
  });
  await expect(root).toHaveAttribute('data-journey-paused', 'true');
  await expect(reply).toBeHidden();
  const held = () =>
    fifth.evaluate((el) => {
      const print = el.getAnimations().find((a) => 'animationName' in a && a.animationName === 'j-print');
      return [print?.playState, print?.effect?.getComputedTiming().progress];
    });
  await expect.poll(held).toEqual(['paused', 0]);
  // The hero lives below the portrait editor and above the landscape editor.
  // Its headline and button must never travel through the shot between them.
  async function rotate(width: number, height: number) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
    const crossed = await root.evaluate(async (el) => {
      const controls = el.querySelectorAll(
        '.astrid-hero-copy h1, .astrid-audience-switch, .astrid-hero-actions',
      );
      const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
      const start = await frame();
      while ((await frame()) - start < 400) {
        for (const control of controls) {
          const box = control.getBoundingClientRect();
          if (box.height && box.bottom > 0 && box.top < innerHeight) return control.className || control.id;
        }
      }
      return null;
    });
    expect(crossed).toBeNull();
    await expect.poll(held).toEqual(['paused', 0]);
  }
  await rotate(844, 390);
  // The pending line and the reply share this horizontal space. A fresh
  // animation would finish the answer while its fifth picture was hidden.
  await expect(generate.locator('.j-thinking')).toBeVisible();
  await expect
    .poll(() => reply.evaluate((p) => p.getAnimations().some((a) => a.playState === 'paused')))
    .toBe(true);
  await expect(reply).toBeHidden();
  await rotate(390, 844);
  await generate.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(reply).toBeVisible();
  await expect(reply).toHaveText('Here are five wide shots.');
  await expect(fifth).toHaveCSS('clip-path', 'none');
});

test('a tab hidden during rotation keeps its paused cut and transcript', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  await go(page, 'edit', 4);
  const root = page.locator(main);
  const edit = page.locator('#edit');
  await edit.locator('summary').click();
  const cut = edit.getByRole('button', { name: /Beat-sync.*19 s/ });
  await cut.click();
  await expect(cut).toHaveAttribute('aria-pressed', 'true');
  await expect(root).toHaveAttribute('data-journey-step', '4');
  const previous = await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    return window.scrollY;
  });
  await expect(root).toHaveAttribute('data-astrid-visual-active', 'false');
  await page.setViewportSize({ width: 390, height: 844 });
  // A background tab can retain the old landscape pixel offset.
  await page.evaluate(async (top) => {
    window.scrollTo({ top, behavior: 'instant' });
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
  }, previous);
  await expect(root).toHaveAttribute('data-astrid-visual-active', 'true');
  await expect.poll(() => edit.evaluate((el) => Math.abs(el.getBoundingClientRect().top))).toBeLessThan(2);
  await expect(root).toHaveAttribute('data-journey', '4');
  await expect(root).toHaveAttribute('data-journey-step', '4');
  await expect(root).toHaveAttribute('data-journey-paused', 'true');
  await expect(edit.locator('details')).toHaveJSProperty('open', true);
  await expect(cut).toHaveAttribute('aria-pressed', 'true');
});

test('a paused edit and its five sources fit after rotating the phone both ways', async ({ page }) => {
  const upright = { width: 390, height: 844 };
  await page.setViewportSize(upright);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home?experience=agent#edit');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const root = page.locator(main);
  const edit = page.locator('#edit');
  await expect(root).toHaveAttribute('data-journey', '4');
  await edit.getByRole('button', { name: /Show the steps/ }).click();
  await edit.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(root).toHaveAttribute('data-journey-paused', 'true');
  const step = await root.getAttribute('data-journey-step');
  expect(step).toMatch(/^[0-5]$/);
  const source = page.locator('.astrid-timeline-surface [data-action-id="lake-05"]');
  await expect(source).toBeAttached();
  const handle = await source.elementHandle();
  // Settled bounds miss a whole frame where the timeline fits the stage
  // but the stage has moved offscreen with the old scroll position.
  const visibility = await page.locator('.astrid-timeline-surface').evaluateHandle((strip) => {
    const misses: number[] = [];
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.intersectionRatio === 0) misses.push(entry.boundingClientRect.top);
      }
    });
    observer.observe(strip);
    return { observer, misses };
  });
  for (const viewport of [{ width: 844, height: 390 }, upright, { width: 1440, height: 900 }, upright]) {
    await page.setViewportSize(viewport);
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(viewport.width);
    // Both the editor layout and the row scale must respond to the new size.
    await expect
      .poll(() =>
        source.evaluate((el) => {
          const timeline = el.closest('.astrid-timeline-surface')!;
          const music = timeline.querySelector('[data-action-id="music"]')!.getBoundingClientRect();
          // Five 5-second sources end 3 seconds before the score. That gap
          // grows with the editor, so check the same instant at every width.
          const expected = music.left + (music.width * 25) / 28;
          const end = el.getBoundingClientRect().right;
          const room = timeline.getBoundingClientRect().right - music.right;
          return room >= 0 && room < 12 && Math.abs(end - expected) < 1;
        }),
      )
      .toBe(true);
    await expect(root).toHaveAttribute('data-journey', '4');
    await expect(root).toHaveAttribute('data-journey-step', step!);
    await expect(root).toHaveAttribute('data-journey-paused', 'true');
    expect(await handle!.evaluate((el) => el.isConnected)).toBe(true);
    await expect(page.locator('.j-stage')).toBeInViewport({ ratio: 0.99 });
  }
  const missed = await visibility.evaluate(({ observer, misses }) => {
    observer.disconnect();
    return misses;
  });
  await visibility.dispose();
  expect(missed).toEqual([]);
  await go(page, 'vision', 5);
  const vision = page.locator('#vision');
  for (const viewport of [{ width: 844, height: 390 }, upright]) {
    await page.setViewportSize(viewport);
    await expect.poll(() => vision.evaluate((el) => el.clientHeight)).toBe(viewport.height);
    await expect(vision.getByRole('link')).toBeInViewport({ ratio: 1 });
    await expect(vision.getByRole('heading')).toBeInViewport({ ratio: 1 });
    await expect(root).toHaveAttribute('data-journey', '5');
  }
});

test('a direct chapter link lets the first Page Down move away from the focused tab', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home#extend');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-revealed', 'true', {
    timeout: 60_000,
  });
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true');
  await page.getByRole('tab', { name: '3D view' }).click();
  const before = await page.evaluate(() => scrollY);
  await page.keyboard.press('PageDown');
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before + 300);
  await expect(page).toHaveURL(/#extend$/);
});

test('the first animated reply leaves chapter navigation responsive to touch', async ({ page, hasTouch }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home#extend');
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  // A nested activity animation once allowed timers to keep running but
  // stopped frame delivery and input. Exercise the real pointer path.
  const next = page.getByRole('link', { name: /Next chapter/ });
  if (hasTouch) await next.tap({ timeout: 8000 });
  else await next.click({ timeout: 8000 });
  await expect(page).toHaveURL(/#generate$/);
  await expect(page.locator(main)).toHaveAttribute('data-journey', '3');
  await expect(page.locator('.j-lakes')).toBeInViewport();
});

test('closing the transcript gives the chapter arrows back to the reader', async ({ page, hasTouch }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home#extend');
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });

  const hit = async (selector: string) => {
    const target = page.locator(selector);
    // WebKit's automatic scroll-into-view can move the page beneath a
    // sticky sheet. Tap the actual button at its visible resting position.
    await expect(target).toBeInViewport({ ratio: 0.99 });
    await expect
      .poll(() =>
        target.evaluate((button) => {
          const sheet = button.closest('.j-transcript');
          if (sheet && sheet.getBoundingClientRect().bottom > innerHeight + 1) return false;
          const { left, top, width, height } = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
        }),
      )
      .toBe(true);
    const box = (await target.boundingBox())!;
    const pointer = hasTouch
      ? page.touchscreen.tap.bind(page.touchscreen)
      : page.mouse.click.bind(page.mouse);
    await pointer(box.x + box.width / 2, box.y + box.height / 2);
  };
  await hit('#extend summary');
  await hit('#extend .j-log-head button');
  await expect(page.locator('#extend summary')).toBeFocused();
  await expect(page.locator('#extend .j-transcript')).not.toHaveAttribute('inert', '');
  await hit('.j-page-links a:last-child');
  await expect(page.locator(main)).toHaveAttribute('data-journey', '3');
  await hit('.j-page-links a:last-child');
  await expect(page.locator(main)).toHaveAttribute('data-journey', '4');
  await hit('#edit summary');
  await hit('#edit .j-cuts button:first-child');
  // Touching a native control can leave focus at the document in WebKit.
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press('Escape');
  await expect(page.locator('#edit summary')).toBeFocused();
  await expect(page.locator('#edit .j-cuts')).toHaveCount(0);
  await hit('.j-page-links a:first-of-type');
  await expect(page.locator(main)).toHaveAttribute('data-journey', '3');
});

test('chapter links return to the page visible after a free scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const home = '/home?experience=agent&ref=history';
  await page.goto(home + '#extend');
  const here = async (id: string, section: number) => {
    await expect(page).toHaveURL(home + '#' + id);
    await expect(page.locator(main)).toHaveAttribute('data-journey', String(section));
  };
  await here('extend', 2);
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  const next = page.getByRole('link', { name: /Next chapter/ });
  // The second swipe starts with the destination already in the address bar.
  for (const stale of ['extend', 'edit']) {
    const before = await page.evaluate(() => {
      history.replaceState({ ...history.state, marker: 'retained' }, '');
      return history.length;
    });
    await go(page, 'generate', 3);
    await expect(page).toHaveURL(home + '#' + stale);
    expect(await page.evaluate(() => history.length)).toBe(before);
    if (stale === 'extend') await next.click();
    else await next.press('Enter');
    await here('edit', 4);
    expect(await page.evaluate(() => history.length)).toBe(before + 1);
    await page.goBack();
    await here('generate', 3);
    expect(await page.evaluate(() => history.state)).toMatchObject({ marker: 'retained' });
    await page.goForward();
    await here('edit', 4);
  }
  await go(page, 'extend', 2);
  await page.getByRole('link', { name: /Previous chapter/ }).click();
  await here('tour-start', 1);
  await page.goBack();
  await here('extend', 2);
  await page.goForward();
  await here('tour-start', 1);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});

test('same-page browser history returns from the first chapter to the hero', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1', {
    timeout: 60000,
  });
  await page.evaluate(() => {
    location.hash = 'extend';
  });
  await expect(page.locator(main)).toHaveAttribute('data-journey', '2');
  await page.goBack();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await page.goForward();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '2');
});

async function openEditChapter(page: Page) {
  await page.goto('/home#edit');
  // The compact transcript and desktop column share the same live timeline.
  await expect(page.locator(main)).toHaveAttribute('data-journey', '4', { timeout: 60_000 });
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-revealed', 'true', {
    timeout: 60000,
  });
  const edit = page.locator('#edit');
  await expect(edit.locator('audio')).toHaveCount(0);
  await expect(edit.locator('summary')).toHaveText('Transcript & score');
  return edit;
}

async function openEditTranscript(page: Page) {
  const edit = await openEditChapter(page);
  await edit.locator('summary').click();
  await expect(edit.locator('details')).toHaveJSProperty('open', true);
  await expect(edit.getByRole('button', { name: /Play from start/ })).toBeVisible();
  return edit;
}

test('the soundtrack is opt-in and stops when the edit leaves the screen', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const soundtrackRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/astrid/journey/light-study.mp3')
      soundtrackRequests.push(request.resourceType());
  });
  const edit = await openEditTranscript(page);
  const audio = edit.locator('audio');
  await expect(audio).toHaveJSProperty('paused', true);
  await expect(audio).not.toHaveAttribute('src');
  expect(soundtrackRequests).toEqual([]);
  await expect(edit.locator('.j-soundtrack')).toContainText('cuts at 7 and 19 seconds');
  await expect(edit.locator('.j-soundtrack')).toContainText('first 9 seconds of the middle shot at 0.6×');
  await expect(edit.locator('.j-soundtrack')).toContainText('second cut to 22 seconds');
  await edit.getByRole('button', { name: /beat at 19 seconds/ }).click();
  await expect.poll(() => soundtrackRequests.length).toBeGreaterThan(0);
  // WebKit classifies native audio as "other". Neither engine should fetch the
  // file through script to extract a waveform.
  expect(soundtrackRequests.every((type) => type === 'media' || type === 'other')).toBe(true);
  await expect(audio).toBeVisible();
  await expect(audio).toHaveJSProperty('paused', false);
  await expect.poll(() => audio.evaluate((el) => (el as HTMLAudioElement).duration)).toBeCloseTo(28, 0);
  await expect
    .poll(() => audio.evaluate((el) => (el as HTMLAudioElement).currentTime))
    .toBeGreaterThanOrEqual(18);
  const track = await audio.elementHandle();
  await go(page, 'vision', 5);
  await expect.poll(() => track!.evaluate((el) => (el as HTMLAudioElement).paused)).toBe(true);
  if ((page.viewportSize()?.width ?? 0) < 1100)
    await expect(edit.locator('details')).toHaveJSProperty('open', false);
});

test('compare the edits on one live timeline without moving its sources or loading the score', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const edit = await openEditTranscript(page);
  const pictures = page.locator('.astrid-timeline-surface [data-action-id^="lake-"]');
  await expect(pictures).toHaveCount(5);
  const original = await pictures.elementHandles();
  const timeline = page.locator('.astrid-timeline-surface');
  const times = () =>
    timeline.evaluate((el) => {
      const box = (id: string) => el.querySelector(`[data-action-id="${id}"]`)!.getBoundingClientRect();
      const music = box('music');
      return [1, 2, 3].map((i) =>
        Number(((28 * (box('light-study-0' + i).right - music.left)) / music.width).toFixed(1)),
      );
    });
  const pair = edit.getByRole('group', { name: 'Show an edit on the timeline' });
  const beat = pair.getByRole('button', { name: /Beat-sync/ });
  const slower = pair.getByRole('button', { name: /Slowed/ });
  for (const [choice, edges] of [
    [beat, [7, 19, 27]],
    [slower, [7, 22, 28]],
    [beat, [7, 19, 27]],
  ] as const) {
    await choice.click();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(times).toEqual(edges);
    await expect(page.locator('.j-history')).toContainText('synced all 3 shots');
    await expect(page.locator('.j-crossfade')).toHaveCount(choice === beat ? 0 : 1);
    await expect(edit.locator('audio')).not.toHaveAttribute('src');
    for (const source of original) expect(await source.evaluate((el) => el.isConnected)).toBe(true);
  }
});

test('the score hands a keyboard cue to the native transport and follows a paused seek', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const edit = await openEditChapter(page);
  const audio = edit.locator('audio');
  const head = page.locator('.j-score-head');
  const cue = edit.getByRole('button', { name: /beat at 19 seconds/ });
  // Request focus as soon as the cue mounts. WebKit could still hide the
  // open sheet for a frame, leaving Enter on the disclosure instead.
  await edit.locator('details').evaluate((details) => {
    const observer = new MutationObserver(() => {
      const firstCue = details.querySelector<HTMLButtonElement>('button[aria-label*="beat at 19 seconds"]');
      if (!firstCue) return;
      observer.disconnect();
      firstCue.focus();
    });
    observer.observe(details, { childList: true, subtree: true });
  });
  await edit.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(cue).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(audio).toBeFocused();
  await expect(audio).toHaveJSProperty('paused', false);
  await expect(head).toBeVisible();
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(18.25);
  await page.keyboard.press('Space');
  await expect(audio).toHaveJSProperty('paused', true);
  await audio.evaluate((el: HTMLAudioElement) => {
    el.currentTime = 22;
  });
  await expect
    .poll(() => head.evaluate((el: HTMLElement) => Number(el.style.getPropertyValue('--played'))))
    .toBeCloseTo(22 / 28, 3);
  await expect(audio).toHaveJSProperty('paused', true);
  await expect(head).toBeVisible();
  await page.keyboard.press('Space');
  await expect(audio).toHaveJSProperty('paused', false);
  await expect
    .poll(() => head.evaluate((el: HTMLElement) => Number(el.style.getPropertyValue('--played'))))
    .toBeGreaterThan(22.25 / 28);
  await expect(head).toBeVisible();
  await edit.locator('summary').click();
  await expect(audio).toHaveCount(0);
  await expect(head).toBeHidden();
});

test('the phone can hear and scrub the three seconds between cuts without altering the edit', async ({
  page,
  hasTouch,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const edit = await openEditTranscript(page);
  const audio = edit.locator('audio');
  const range = edit.getByRole('slider', { name: /scrub the score/ });
  await expect(range).toHaveCount(0);
  const slower = edit.getByRole('button', { name: /Slowed/ });
  await expect(slower).toBeInViewport({ ratio: 0.99 });
  await slower.click();
  await edit.getByRole('button', { name: /beat at 19 seconds/ }).click();
  await expect(audio).toHaveJSProperty('paused', false);
  await expect(range).toBeVisible();
  expect((await range.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await range.focus();
  for (const [key, seconds] of [
    ['End', 22],
    ['Home', 19],
    ['ArrowRight', 19.1],
  ] as const) {
    await page.keyboard.press(key);
    await expect(audio).toHaveJSProperty('paused', true);
    await expect
      .poll(() => audio.evaluate((player: HTMLAudioElement) => player.currentTime))
      .toBeCloseTo(seconds, 1);
    await expect(slower).toHaveAttribute('aria-pressed', 'true');
    await expect(range).toBeFocused();
  }
  // While the score plays outside 19–22 s the handle is parked on one
  // end. Tapping that same endpoint must still seek, without changing
  // the slower picture selected above.
  for (const [cue, seconds] of [
    [7, 19],
    [27, 22],
  ] as const) {
    await edit.getByRole('button', { name: 'Play from just before the beat at ' + cue + ' seconds' }).click();
    await expect.poll(async () => Number(await range.inputValue())).toBe(seconds);
    const endpoint = edit.getByRole('button', { name: 'Pause at ' + seconds + ' seconds' });
    const target = await endpoint.boundingBox();
    expect(Math.min(target!.height, target!.width)).toBeGreaterThanOrEqual(44);
    if (hasTouch) await endpoint.tap();
    else await endpoint.click();
    await expect(audio).toHaveJSProperty('paused', true);
    await expect
      .poll(() => audio.evaluate((player: HTMLAudioElement) => player.currentTime))
      .toBeCloseTo(seconds, 1);
    await expect(slower).toHaveAttribute('aria-pressed', 'true');
  }
  await page.keyboard.press('Escape');
  await expect(edit.locator('summary')).toBeFocused();
  await expect(audio).toHaveCount(0);
  await expect(page.locator(main)).toHaveAttribute('data-journey', '4');
});

test('a failed soundtrack request can be retried without leaving the transcript', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const score = '**/astrid/journey/light-study.mp3';
  await page.route(score, (route) => route.fulfill({ status: 503, body: 'Temporarily unavailable' }));
  const edit = await openEditTranscript(page);
  await edit.getByRole('button', { name: /Play from start/ }).click();
  const message = edit.getByRole('status');
  await expect(message).toContainText('Audio unavailable');
  await expect(message).toContainText('7, 19 and 27 seconds');
  await page.unroute(score);
  const retry = edit.getByRole('button', { name: /Retry from start/ });
  await retry.click();
  const audio = edit.locator('audio');
  await expect(audio).toHaveJSProperty('paused', false);
  await expect(message).toHaveCount(0);
  await expect(retry).toHaveCount(0);
  expect(await audio.evaluate((el) => (el as HTMLAudioElement).currentTime)).toBeLessThan(3);
  await edit.getByRole('button', { name: /beat at 7 seconds/ }).click();
  await expect
    .poll(() => audio.evaluate((el) => (el as HTMLAudioElement).currentTime))
    .toBeGreaterThanOrEqual(6);
  await edit.locator('summary').click();
  await expect(edit.locator('audio')).toHaveCount(0);
});

test('bringing a phone control into view keeps the example in place', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home#extend');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const shifts = await page.evaluate(() => {
    const controls = [
      '#extend [role="tab"]',
      '#extend .j-controls > button',
      '#extend summary',
      '.j-page-links a',
    ];
    // Model the scroll assistance used by keyboard and touch clients.
    return controls.flatMap((selector) => {
      const item = document.querySelector(selector)!;
      const start = scrollY;
      return (['start', 'end', 'center', 'nearest'] as const).map((block) => {
        item.scrollIntoView({ block, behavior: 'instant' });
        const distance = Math.abs(scrollY - start);
        scrollTo({ top: start, behavior: 'instant' });
        return { selector, block, distance };
      });
    });
  });
  expect(shifts.filter(({ block, distance }) => distance > (block === 'nearest' ? 1 : 9))).toEqual([]);
  await page.getByRole('tab', { name: '3D view' }).click();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '2');
  await expect(page.getByRole('tab', { name: '3D view' })).toHaveAttribute('aria-selected', 'true');
});

test('3D starts once per chapter and releases the surface when leaving', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const sceneFiles: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (/\/StructureViewScene[-.]/.test(url.pathname) && !url.searchParams.has('raw')) {
      sceneFiles.push(url.pathname);
    }
  });
  // An engine without WebGL2 must be allowed to keep the static view. An
  // empty panel, a failed module or a stuck worker must not pass as one.
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
      apply(target, canvas, args) {
        const context = Reflect.apply(target, canvas, args);
        const view = canvas.closest('.j-view');
        if (view && args[0] === 'webgl2' && !context) view.dataset.noWebgl = 'true';
        return context;
      },
    });
  });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-revealed', 'true', {
    timeout: 60_000,
  });
  expect(sceneFiles).toHaveLength(0);
  await go(page, 'extend', 2, 'fragment');
  await page.getByRole('tab', { name: '3D view' }).click();
  const view = page.locator('.j-view');
  await expect
    .poll(
      () =>
        view.evaluate((el) => {
          const canvas = el.querySelector('canvas');
          const still = el.querySelector('svg');
          if (!still || still.querySelectorAll('image').length !== 3) return false;
          if (el.hasAttribute('data-no-webgl')) return !canvas && getComputedStyle(still).opacity === '1';
          return (
            !!canvas && getComputedStyle(canvas).opacity === '1' && getComputedStyle(still).opacity === '0'
          );
        }),
      { timeout: 18_000 },
    )
    .toBe(true);
  if (await view.getAttribute('data-no-webgl')) expect(sceneFiles).toHaveLength(0);
  else expect(sceneFiles.length).toBeLessThanOrEqual(1);
  await go(page, 'edit', 4, 'fragment');
  await expect(view).toHaveCount(0);
  await expect
    .poll(() => page.workers().some((worker) => worker.url().includes('structureView.worker')))
    .toBe(false);
});

test('the example stays readable without WebGL or lake video downloads', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    // Block both the offscreen renderer and its main-thread fallback.
    window.Worker = new Proxy(window.Worker, {
      construct(target, args) {
        if (String(args[0]).includes('structureView.worker')) {
          throw new DOMException('Worker unavailable', 'SecurityError');
        }
        return Reflect.construct(target, args);
      },
    });
    HTMLCanvasElement.prototype.getContext = new Proxy(HTMLCanvasElement.prototype.getContext, {
      apply(target, canvas, args) {
        const view = canvas.closest('.j-view');
        if (view && String(args[0]).startsWith('webgl')) {
          view.dataset.graphicsBlocked = 'true';
          return null;
        }
        return Reflect.apply(target, canvas, args);
      },
    });
  });
  const unavailable = new Set<string>();
  await page.route('**/astrid/journey/lake-*.mp4', (route) => {
    unavailable.add(route.request().url());
    return route.fulfill({ status: 503, body: 'Temporarily unavailable' });
  });
  await page.goto('/home#extend');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-revealed', 'true', {
    timeout: 60000,
  });
  await page.getByRole('tab', { name: '3D view' }).click();
  const view = page.locator('.j-view');
  await expect(view).toHaveAttribute('data-graphics-blocked', 'true');
  await expect(view.locator('canvas')).toHaveCount(0);
  await expect(view.locator('svg')).toHaveCSS('opacity', '1');
  await expect(view.locator('svg image')).toHaveCount(3);
  // Follow the chapter links throughout this visit. With the original
  // #extend still in the URL, WebKit can restore it over a scripted jump
  // immediately after the tab receives focus.
  await go(page, 'generate', 3, 'fragment');
  await expect.poll(() => unavailable.size, { timeout: 30_000 }).toBe(5);
  await expect(page.locator('.j-shot[data-landed=true]')).toHaveCount(5);
  await expect(page.locator('.j-shot video')).toHaveCount(0);
  const posters = page.locator('.j-image img[src$=".webp"]:nth-child(2)');
  await expect(posters).toHaveCount(5);
  expect(
    await posters.evaluateAll((images) =>
      images.every((image) => (image as HTMLImageElement).naturalWidth > 0),
    ),
  ).toBe(true);
  await go(page, 'edit', 4, 'fragment');
  await expect(page.locator('.astrid-timeline-surface [data-action-id^="lake-"]')).toHaveCount(5);
});

test('the five lake previews survive missing stills and recover on return', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const blocked = new Set<string>();
  const stills = /\/astrid\/journey\/lake-\d\d(?:-wide)?\.webp(?:\?.*)?$/;
  let partialRecovery = false;
  await page.route(stills, (route) => {
    const { pathname } = new URL(route.request().url());
    if (partialRecovery && !pathname.endsWith('lake-02-wide.webp')) return route.continue();
    blocked.add(pathname);
    return route.fulfill({ status: 503, body: 'Temporarily unavailable' });
  });
  // A direct visit renders the gallery before it has an editor. Hold the
  // separate editor module and its stylesheet until the backups have decoded.
  const lazyEditor = /\/PublicAstridMountedEditor(?:\.tsx|-[\w-]+\.(?:js|css))(?:\?.*)?$/;
  let releaseEditor!: () => void;
  let waiting = false;
  const gate = new Promise<void>((resolve) => {
    releaseEditor = resolve;
  });
  await page.route(lazyEditor, async (route) => {
    waiting = true;
    await gate;
    await route.continue();
  });
  await page.goto('/home#generate', { waitUntil: 'domcontentloaded' });
  const shots = page.locator('.j-shot .j-image');
  const originals = shots.locator('img:not(.j-shot-mink)');
  await expect(shots).toHaveCount(5, { timeout: 60000 });
  await expect.poll(() => blocked.size).toBe(10);
  await expect.poll(() => waiting).toBe(true);
  // There must be a different decodable landscape behind each missing
  // image. Check the real fallback bytes, including the timeline's row.
  await expect(shots.locator('img:not(.j-shot-mink):visible')).toHaveCount(0);
  const pictures = await shots.evaluateAll((items) =>
    items.map((item) => getComputedStyle(item).backgroundImage),
  );
  expect(new Set(pictures).size).toBe(5);
  // Vite serves source assets at their own URLs. The built site must
  // include the fallbacks in the stylesheet, with no second request.
  const dev = (await page.locator('script[src*="/@vite/client"]').count()) > 0;
  pictures.forEach((picture, i) => {
    if (dev) expect(picture).toContain(`/journey/lake-previews/0${i + 1}.webp?inline`);
    else expect(picture).toContain('data:image/webp');
  });
  expect(
    await page.evaluate(
      async (images) =>
        Promise.all(
          images.map(async (url) => {
            const image = new Image();
            image.src = url.slice(4, -1).replace(/["']/g, '');
            await image.decode();
            return image.naturalWidth;
          }),
        ),
      pictures,
    ),
  ).toEqual([160, 160, 160, 160, 160]);
  releaseEditor();
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });

  await go(page, 'edit', 4, 'fragment');
  const sources = page.locator('.astrid-timeline-surface [data-action-id^="lake-"]');
  await expect(sources).toHaveCount(5);
  const row = await sources.evaluateAll((items) =>
    items.map((item) => {
      const { backgroundImage, backgroundRepeat } = getComputedStyle(item, '::after');
      return { backgroundImage, backgroundRepeat };
    }),
  );
  row.forEach(({ backgroundImage, backgroundRepeat }, i) => {
    expect(backgroundImage).toContain(pictures[i]);
    // The full-size poster must cover the preview without tiling its edges.
    expect(new Set(backgroundRepeat.split(/[,\s]+/))).toEqual(new Set(['no-repeat']));
  });

  const loaded = () =>
    originals.evaluateAll(
      (images) =>
        images.filter((img) => !img.hasAttribute('hidden') && (img as HTMLImageElement).naturalWidth > 0)
          .length,
    );

  // One landscape is still unavailable. On the next visit only that
  // image should need another cache key, even if the timeline uses it.
  partialRecovery = true;
  await go(page, 'generate', 3, 'fragment');
  await expect.poll(loaded).toBe(9);
  await expect(shots.locator('img[hidden][src$="lake-02-wide.webp?retry=1"]')).toHaveCount(1);

  await go(page, 'edit', 4, 'fragment');
  await page.unroute(stills);
  await go(page, 'generate', 3, 'fragment');
  await expect.poll(loaded).toBe(10);
  await expect(shots.locator('img[src$="?retry=1"]')).toHaveCount(9);
  await expect(shots.locator('img[src$="lake-02-wide.webp?retry=2"]')).toHaveCount(1);
});

test('stacked chapters keep one request, editor, reply and explanation in view at the same time', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home#generate', { waitUntil: 'domcontentloaded' });
  const site = page.locator(main);
  await expect(site).toHaveAttribute('data-journey', '3');
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);

  const editor = await page.locator('[data-astrid-editor-root]').elementHandle();
  const next = page.getByRole('link', { name: /Next chapter/ });
  const previous = page.getByRole('link', { name: /Previous chapter/ });
  const verify = async (id: string) => {
    const anchor = page.locator('#' + id);
    await expect(page.locator('.j-note:visible')).toHaveCount(1);
    await expect(anchor.locator('h2')).toBeInViewport({ ratio: 0.99 });
    await expect(anchor.locator('summary')).toBeInViewport({ ratio: 0.99 });
    await expect(next).toBeInViewport({ ratio: 0.99 });
    const result = await anchor.evaluate((chapter) => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const bounds = (selector: string) => chapter.querySelector(selector)!.getBoundingClientRect();
      const stage = rect('.j-stage'),
        bar = rect('.j-page-rule'),
        request = bounds('.j-request'),
        answer = bounds('.j-reply'),
        title = bounds('h2'),
        description = bounds('.j-deck'),
        controls = bounds('.j-controls');
      const detail = rect(
        chapter.id === 'extend' ? '.j-tabs' : chapter.id === 'generate' ? '.j-machines' : '.j-history',
      );
      return {
        order: [
          controls.top,
          request.top - controls.bottom,
          stage.top - request.bottom,
          answer.top - stage.bottom,
          detail.top - answer.bottom,
          bar.top - detail.bottom,
          title.top - bar.bottom,
          description.top - title.bottom,
          innerHeight - description.bottom,
        ],
        line: bar.top,
        button: rect('.j-page-links a:last-child').top,
        stage: stage.top,
      };
    });
    for (const delta of result.order) expect(delta, JSON.stringify(result.order)).toBeGreaterThanOrEqual(-1);
    expect(await editor!.evaluate((el) => el.isConnected)).toBe(true);
    return result;
  };
  const still = await verify('generate');
  await expect(page.locator('#edit summary')).toBeHidden();
  // A partial gesture does not change the pinned page or expose controls
  // for a chapter the real editor has not yet reached.
  await page
    .locator('#edit')
    .evaluate((el) => scrollBy({ top: el.getBoundingClientRect().top - 200, behavior: 'instant' }));
  await expect(site).toHaveAttribute('data-journey', '3');
  const held = await verify('generate');
  expect(held.line).toBe(still.line);
  expect(held.button).toBe(still.button);
  expect(held.stage).toBe(still.stage);
  await next.click();
  await expect(site).toHaveAttribute('data-journey', '4');
  await expect(page.locator('[data-journey-timeline]')).toHaveAttribute('data-journey-timeline', '4');
  const edited = await verify('edit');
  expect(edited.line).toBe(still.line);
  expect(edited.button).toBe(still.button);
  expect(edited.stage).toBe(still.stage);
  await previous.click();
  await expect(site).toHaveAttribute('data-journey', '3');
  await previous.click();
  await expect(site).toHaveAttribute('data-journey', '2');
  const initial = await verify('extend');
  expect(initial.button).toBe(still.button);
  await page.setViewportSize({ width: 320, height: 568 });
  await go(page, 'generate', 3);
  await verify('generate');
  for (const image of await page.locator('.j-shot .j-image').all()) {
    expect((await image.boundingBox())!.height).toBeGreaterThan(45);
  }
  await go(page, 'edit', 4);
  await verify('edit');
  await expect(page.locator('.j-history p:visible')).toHaveCount(2);
  await page.setViewportSize({ width: 1024, height: 1366 });
  await go(page, 'generate', 3);
  await page
    .locator('#edit')
    .evaluate((chapter) => scrollBy({ top: chapter.getBoundingClientRect().top - 180, behavior: 'instant' }));
  await expect(site).toHaveAttribute('data-journey', '3');
  await expect(page.locator('#edit summary')).toBeHidden();
  await next.click();
  await expect(site).toHaveAttribute('data-journey', '4');
  const summary = page.locator('#edit summary');
  await summary.click();
  await expect(page.locator('#edit details')).toHaveAttribute('open', '');
  await expect(summary).toBeInViewport({ ratio: 0.99 });
  // Rotate with the transcript open. Its controls remain at the top
  // while the editor and dialogue move side by side.
  await page.keyboard.press('Tab');
  await summary.focus();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(summary).toBeFocused();
  await expect(summary).toBeInViewport({ ratio: 0.99 });
  await expect(site).toHaveAttribute('data-journey', '4');
  await page.keyboard.press('Escape');
  await expect(page.locator('#edit details')).not.toHaveAttribute('open', '');
  await expect(summary).toBeFocused();
});

test('the last phone arrow releases the editor into Vision and Back returns to the paused example', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent#edit');
  const root = page.locator(main);
  await expect(root).toHaveAttribute('data-journey', '4');
  await expect(root).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  const pause = page.locator('#edit button[aria-label^="Pause"]');
  await pause.click();
  await expect(root).toHaveAttribute('data-journey-paused', 'true');
  const before = await root.getAttribute('data-journey-step');
  const link = page.getByRole('link', { name: /Next chapter/ });
  await expect(link).toHaveAttribute('href', '#vision');
  const count = await page.evaluate(() => history.length);
  await link.click();
  await expect(page).toHaveURL(/#vision$/);
  await expect(root).toHaveAttribute('data-journey', '5');
  await expect
    .poll(() => page.locator('#vision').evaluate((el) => Math.abs(el.getBoundingClientRect().top)))
    .toBeLessThan(2);
  await expect.poll(() => page.evaluate(() => history.length)).toBe(count + 1);
  await page.goBack();
  await expect(page).toHaveURL(/#edit$/);
  await expect(root).toHaveAttribute('data-journey', '4');
  await expect(root).toHaveAttribute('data-journey-paused', 'true');
  expect(await root.getAttribute('data-journey-step')).toBe(before);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await link.press('Enter');
  await expect(root).toHaveAttribute('data-journey', '5');
  await expect(page).toHaveURL(/#vision$/);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe('auto');
});

test('the phone keeps the words, controls and keyboard focus together during a switch', async ({
  page,
  browserName,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=app');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const phrase = page.locator('.astrid-subtitle-variant[data-active="true"] button');
  const state = page.locator(main);
  const title = page.locator('.astrid-hero-subtitle');
  const role = (mode: string) => page.locator('.astrid-audience-switch [data-audience="' + mode + '"]');
  const before = await title.boundingBox();
  await phrase.focus();
  await page.keyboard.press('Enter');
  await expect(state).toHaveAttribute('data-audience', 'agent');
  const frames = await page.evaluate(async () => {
    const samples = [];
    const start = performance.now();
    while (performance.now() - start < 3000) {
      const article = document.querySelector<HTMLElement>('article[data-layout-moving]');
      const sentence = document.querySelector('.astrid-subtitle-variant[data-active="true"]')!;
      const opacity = Number(getComputedStyle(sentence).opacity);
      const buttons = [...document.querySelectorAll('.astrid-callouts > article[data-compact]')].map(
        (card) => {
          const live = card.querySelector(':scope > .astrid-callout-content')!;
          const label = live.querySelector('button > span')!;
          const target = live.querySelector('button')!;
          const b = target.getBoundingClientRect();
          const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
          return (
            target.contains(hit) &&
            Number(getComputedStyle(live).opacity) === 1 &&
            Number(getComputedStyle(label).opacity) === 1
          );
        },
      );
      const wire = document.querySelector<SVGPathElement>('path[data-callout="tools"]')!;
      const visible = Number(getComputedStyle(wire.parentElement!).opacity) === 1;
      const label = document.querySelector('article[data-callout="tools"]')!.getBoundingClientRect();
      const length = wire.getTotalLength();
      const matrix = wire.getScreenCTM()!;
      const cards = [...document.querySelectorAll('.astrid-next, .astrid-example-result')].map((e) =>
        e.getBoundingClientRect(),
      );
      const crosses = Array.from({ length: 17 }, (_, i) => i / 16).some((t) => {
        const { x, y } = wire.getPointAtLength(t * length).matrixTransform(matrix);
        return (
          (x > label.left + 10 && x < label.right - 10 && y > label.top + 6 && y < label.bottom - 6) ||
          cards.some((r) => x > r.left && x < r.right && y > r.top && y < r.bottom)
        );
      });
      samples.push({ opacity, buttons, visible, crosses });
      if (!article && wire.dataset.connectorTarget === 'tools') break;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    return samples;
  });
  expect(
    frames.filter(
      (f) =>
        f.opacity !== 1 || !f.visible || f.crosses || f.buttons.length !== 3 || f.buttons.some((v) => !v),
    ),
  ).toEqual([]);
  await expect(phrase).toBeFocused();
  await expect(phrase).toHaveText('editor-powered');
  expect(await title.boundingBox()).toEqual(before);
  await role('app').focus();
  await page.keyboard.press('Space');
  await expect(state).toHaveAttribute('data-audience', 'app');
  await expect(role('app')).toBeFocused();
  await expect(phrase).toHaveText('agent-powered');
  await expect(state).not.toHaveAttribute('data-phone-fold', '');
  await expect(page.locator('.astrid-callout-outgoing')).toHaveCount(0);
  await expect(role('app')).toBeFocused();
  await expect(role('app')).toHaveAccessibleName('App');
  await expect(role('agent')).toHaveAccessibleName('Agent');

  // Moving focus ahead of a press must leave the visible selection on App.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const unselected = await role('agent').evaluate((node) => getComputedStyle(node).backgroundColor);
  await page.keyboard.press('Tab');
  await expect(role('agent')).toBeFocused();
  await expect(role('agent')).toHaveCSS('background-color', unselected);
  await expect(role('agent')).toHaveCSS('outline-style', 'solid');
  await expect(role('app')).toHaveAttribute('aria-pressed', 'true');
  if (browserName === 'chromium') {
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' });
    await expect(role('app')).toHaveCSS('text-decoration-line', 'underline');
    await expect(role('agent')).toHaveCSS('text-decoration-line', 'none');
    await page.keyboard.press('Enter');
    await expect(role('agent')).toHaveCSS('text-decoration-line', 'underline');
    await expect(role('app')).toHaveCSS('text-decoration-line', 'none');
  }

  // A wide, short phone moves the timeline inward. Leave enough room for
  // the launcher and aim at its outer edge before it becomes the reply.
  await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'none' });
  await role('app').focus();
  await page.keyboard.press('Enter');
  await page.setViewportSize({ width: 640, height: 360 });
  await expect(state).toHaveAttribute('data-audience', 'app');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const curve = document.querySelector<SVGPathElement>('path[data-callout="models"]');
        const matrix = curve?.getScreenCTM();
        const label = document
          .querySelector('.astrid-callout[data-callout="models"]')
          ?.getBoundingClientRect();
        const launcher = document.querySelector('[data-astrid-agent-launcher]')?.getBoundingClientRect();
        if (!curve || !matrix || !label || !launcher) return null;
        const tip = curve.getPointAtLength(curve.getTotalLength()).matrixTransform(matrix);
        return {
          separate: launcher.left - label.right >= 22,
          onEdge:
            Math.abs(launcher.left - tip.x) < 1 && Math.abs(launcher.top + launcher.height / 2 - tip.y) < 1,
        };
      }),
    )
    .toEqual({ separate: true, onEdge: true });
});

test('the opening phone editor reveals a live picture with solid ink', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const stage = document.querySelector('.astrid-editor-stage[data-revealed="true"]');
      if (!stage) return;
      const agent = stage.getAttribute('data-audience') === 'agent';
      const action = stage.querySelector(agent ? '.astrid-next' : '.astrid-preview-transport-outlet button');
      const screen = stage.querySelector(agent ? '.astrid-chat-surface' : '.astrid-player-surface');
      const assembly = stage.querySelector('.astrid-editor-tilt');
      const labels = [...stage.querySelectorAll('.astrid-callout-toggle')];
      if (!action || !screen || !assembly || labels.length !== 3) return;
      observer.disconnect();
      const hit = (element: Element) => {
        const { left, top, width, height } = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
      };
      // Inspect a real moment before the moving edge has cleared the phone.
      // Keep clicks on the buttons, including at the far end of the card.
      const moving = stage
        .getAnimations({ subtree: true })
        .filter((motion) => motion instanceof CSSAnimation && motion.animationName.startsWith('astrid-'));
      moving.forEach((motion) => {
        motion.pause();
        motion.currentTime = 120;
      });
      const pose = {
        ink: Number(getComputedStyle(screen).opacity),
        opening: getComputedStyle(assembly).maskImage !== 'none',
        action: hit(action),
        labels: labels.every(hit),
      };
      Object.assign(window, { firstPose: pose });
      moving.forEach((motion) => motion.play());
    });
    observer.observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-revealed'],
    });
  });
  for (const audience of ['app', 'agent']) {
    await page.goto(audience === 'app' ? '/home' : '/home?experience=agent');
    const pose = await page.waitForFunction(() => (window as Window & { firstPose?: object }).firstPose);
    expect
      .soft(await pose.jsonValue(), audience)
      .toEqual({ ink: 1, opening: true, action: true, labels: true });
    await expect(page.locator('.astrid-editor-tilt')).toHaveCSS('mask-image', 'none');
  }
});

test('a tap near a phone note never switches the whole page to App', async ({ page, hasTouch }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home?experience=agent');
  const stage = page.locator('.astrid-editor-stage');
  await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 60000 });
  const button = stage.locator('article[data-callout="tools"] .astrid-callout-toggle');
  const background = await stage.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const x = rect.left + 6;
    const y = rect.top + rect.height / 2;
    const target = document.elementFromPoint(x, y);
    if (!el.contains(target) || target?.closest('a, button, .astrid-callout, .astrid-chat-surface')) {
      throw new Error('Expected to touch the receded editor');
    }
    return { x, y };
  });
  const edges = () =>
    button.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [-21.5, 21.5].map((dy) =>
        el.contains(document.elementFromPoint(r.right - 16, r.top + r.height / 2 + dy)),
      );
    });
  expect.soft(await edges()).toEqual([true, true]);
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  expect.soft(await edges()).toEqual([true, true]);
  const copy = stage.locator('article[data-callout="tools"] p');
  await copy.click();
  await expect(stage).toHaveAttribute('data-audience', 'agent');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  if (hasTouch) {
    // A mobile browser can move the click to a nearby close button
    // even if the tap lands in the middle of a line of type.
    const line = (await copy.boundingBox())!;
    await page.touchscreen.tap(Math.round(line.x + line.width / 2), Math.round(line.y + line.height / 2));
  }
  await expect(stage).toHaveAttribute('data-audience', 'agent');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  // The first background tap closes the note. Only a second tap brings
  // the editor forward. Dragging a finger to scroll generates no click.
  const touch = () => page.mouse.click(background.x, background.y);
  await touch();
  await expect(stage).toHaveAttribute('data-audience', 'agent');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await touch();
  await expect(stage).toHaveAttribute('data-audience', 'app');
});

test('phone notes make room for both speakers and keep the close button under the finger', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const control = (id: string) => page.locator(`article[data-callout="${id}"] .astrid-callout-toggle`);
  const tools = control('tools');
  const box = (await tools.boundingBox())!;
  const tap = () => page.mouse.click(box.x + box.width - 16, box.y + box.height / 2);
  const request = page.locator('.astrid-next');
  const positions = () =>
    page.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const card = rect('.astrid-callout[data-open="true"]');
      const chat = rect('.astrid-chat-surface');
      const button = rect('article[data-callout="tools"] .astrid-callout-toggle');
      const words = [...document.querySelectorAll('.astrid-callout .astrid-integration-logos span')].map(
        (node) => node.getBoundingClientRect(),
      );
      return {
        y: button.y,
        separate: card.bottom < chat.top || chat.bottom < card.top,
        legible: words.length === 4 && words.slice(1).every((word, i) => word.left > words[i].right),
      };
    });

  await tap();
  await expect(tools).toHaveAttribute('aria-expanded', 'true');
  await expect(request).toBeHidden();
  await expect.poll(positions).toEqual({ y: box.y, separate: true, legible: true });
  await tap();
  await expect(tools).toHaveAttribute('aria-expanded', 'false');
  await expect(request).toBeVisible();

  await tools.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'ComfyUI on GitHub' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tools).toBeFocused();
  await expect(tools).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Tab');
  await expect(control('workflows')).toBeFocused();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const id of ['workflows', 'community']) {
    await control(id).focus();
    await page.keyboard.press('Enter');
    await expect(control(id)).toHaveAttribute('aria-expanded', 'true');
    await expect.poll(async () => (await positions()).separate).toBe(true);
    await page.keyboard.press('Tab');
    await expect(control(id)).toHaveAttribute('aria-expanded', 'false');
    await expect(request).toBeVisible();
  }

  // Jump directly from an open note to the other view. The heading
  // should still be attached to the bottom edge on the first new frame.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await tools.focus();
  await page.keyboard.press('Enter');
  await expect(request).toBeHidden();
  // Swiping away with a note open should carry this shortened exchange
  // into the stack. A full-size footer would cover the folding note.
  const leaving = await request.evaluate(async (link) => {
    const site = link.closest('.astrid-public-site')!;
    const chat = site.querySelector('.astrid-chat-surface')!;
    const height = chat.getBoundingClientRect().height;
    return new Promise<{ delta: number; footer: string }>((resolve) => {
      const observer = new MutationObserver(() => {
        if (site.getAttribute('data-journey') !== '2') return;
        observer.disconnect();
        resolve({
          delta: Math.abs(chat.getBoundingClientRect().height - height),
          footer: getComputedStyle(link).visibility,
        });
      });
      observer.observe(site, { attributes: true, attributeFilter: ['data-journey'] });
      document.getElementById('extend')!.scrollIntoView({ behavior: 'instant' });
    });
  });
  expect(leaving.footer).toBe('hidden');
  expect(leaving.delta).toBeLessThan(1);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expect(tools).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(positions).toEqual({ y: box.y, separate: true, legible: true });
  await expect(request).toBeHidden();

  const handoff = await tools.evaluate(async (button) => {
    const bottom = button.getBoundingClientRect().bottom;
    const chat = document.querySelector('.astrid-chat-surface')!;
    const start = chat.getBoundingClientRect().top;
    document.querySelector<HTMLButtonElement>('.astrid-audience-switch [data-audience="app"]')!.click();
    // Read the first committed pose. A busy browser can already be
    // halfway to the launcher by the next animation frame.
    await Promise.resolve();
    const next = document.querySelector('article[data-callout="models"] .astrid-callout-toggle')!;
    return {
      drift: Math.abs(next.getBoundingClientRect().bottom - bottom),
      start: Math.abs(chat.getBoundingClientRect().top - start),
    };
  });
  expect(handoff.drift).toBeLessThan(1);
  expect(handoff.start).toBeLessThan(0.5);
  await expect(page.locator('.astrid-callout-outgoing')).toHaveCount(0);
  await expect(page.locator('.astrid-callout-body[inert]')).toHaveCount(3);
});
