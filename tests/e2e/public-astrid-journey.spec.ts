import { expect, test, type Page } from '@playwright/test';
import { fixJourneyTime } from './support/journeyTime';
import { visionFixture } from '../fixtures/public-vision';

// Allow the cold editor to load and one complete, real-time generation sequence to run.
test.describe.configure({ timeout: 100_000 });

async function go(page: Page, id: string, section: number, via: 'scroll' | 'fragment' | 'PageUp' = 'scroll') {
  if (via === 'fragment') {
    await page.evaluate((target) => {
      location.hash = target;
    }, id);
    await expect(page).toHaveURL(new RegExp('#' + id + '$'));
  } else if (via === 'PageUp') {
    await page.keyboard.press('PageUp');
    // The deck's first four chapters share one room; desktop retains anchors.
    const deck = await page.locator('.astrid-public-site').evaluate((el) => el.hasAttribute('data-chapter-deck'));
    await expect
      .poll(() => page.locator(deck ? (section === 5 ? '.j-finale' : '.j-track') : '#' + id)
        .evaluate((el) => Math.abs(el.getBoundingClientRect().top)))
      .toBeLessThan(1.5);
  } else if (await page.locator('.astrid-public-site').evaluate((el) => el.hasAttribute('data-chapter-deck'))) {
    await page.evaluate((target) => { location.hash = target; }, id);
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

const currentPrompt = '.j-exchange[data-current="true"] .j-prompt';
const currentReply = '.j-exchange[data-current="true"] .j-bubble';
const conversationButton = '.j-chat-heading';

for (const desktop of [true, false]) {
  test(`hero cards open the pictured example on ${desktop ? 'desktop' : 'mobile'}`, async ({ page }) => {
    await page.setViewportSize(desktop ? { width: 1440, height: 900 } : { width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: desktop ? 'no-preference' : 'reduce' });
    await page.goto('/home');
    const site = page.locator(main);
    await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60000,
    });
    await expect(site.locator('.astrid-audience-switch')).toBeVisible({ visible: desktop });
    const cases = [
      ['timeline', 'edit', 3, desktop ? 0 : 2],
      ['effects', 'extend', 4, 4],
      ['models', 'generate', 2, 0],
      ['community', 'extend', 4, 2],
      ['tools', 'generate', 2, 0],
      ['workflows', 'edit', 3, 3],
    ] as const;
    for (const [name, id, chapter, step] of cases) {
      if (name === 'community') {
        await site.getByRole('button', { name: desktop ? 'Agent' : 'Switch to Agent', exact: true }).click();
        await expect(site).toHaveAttribute('data-audience', 'agent');
      }
      const card = site.locator(`article[data-callout="${name}"]`);
      if (!desktop) {
        const toggle = card.getByRole('button', { name: /Details about/ });
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(card.getByRole('link', { name: /, go to / })).toHaveCount(0);
        await toggle.tap();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(card.locator('.astrid-callout-body p')).toBeVisible();
        await expect(card.locator(name === 'tools' ? '.astrid-integration-logos' : '.astrid-callout-preview')).toBeInViewport({ ratio: 0.99 });
        if (name === 'community') await expect(card.locator('.astrid-beat-pin')).toHaveCount(3);
        if (name === 'workflows') {
          const results = card.locator('.astrid-workflow-result image');
          await expect(results).toHaveCount(2);
          for (const result of await results.all()) await expect(result).toBeVisible();
        }
      }
      const link = card.getByRole('link', { name: /, go to / });
      await expect(link.locator('svg, .astrid-callout-destination')).toHaveCount(0);
      await expect(link).toHaveAttribute('href', '#' + id);
      if (name === 'models') await link.press('Enter');
      else if (desktop) await link.click();
      else await link.tap();
      await expect(page).toHaveURL(new RegExp('#' + id + '$'));
      await expect(site).toHaveAttribute('data-journey', String(chapter));
      await expect(site).toHaveAttribute('data-journey-step', String(step));
      await expect(site.locator('#' + id + '-title')).toBeInViewport();
      if (name === 'models') await expect(site.locator('#generate-title')).toBeFocused();
      if (name === 'timeline') {
        await expect(site.locator('.j-thread')).not.toContainText('Animate this lake with Minimax H3.');
        await expect(site.locator('.j-thread')).not.toContainText('Give me five views of the lake');
      }
      await page.goBack();
      await expect(site).toHaveAttribute('data-journey', '1');
      await expect(site.locator('h1')).toBeInViewport();
    }
  });
}

test('the desktop scroll cue stays below Visit demo in both modes and reaches Generate', async ({ page }) => {
  await page.setViewportSize({ width: 1728, height: 975 });
  await page.goto('/home?experience=app');
  const stage = page.locator('.astrid-editor-stage');
  await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 60_000 });
  const cue = page.getByRole('link', { name: 'Scroll to explore' });
  const checkCue = async () => {
    await expect(cue).toBeInViewport({ ratio: 1 });
    await expect.poll(() => cue.evaluate((node) => {
      const link = node.getBoundingClientRect();
      const demo = document.querySelector('.astrid-hero-cta .astrid-button')!.getBoundingClientRect();
      const socials = document.querySelector('.astrid-hero-note .astrid-social-links')!.getBoundingClientRect();
      const title = document.querySelector('#astrid-hero-title')!;
      const x = link.x + link.width / 2;
      return {
        below: link.top >= demo.bottom && link.top - demo.bottom <= 8 && link.bottom <= socials.top,
        centered: Math.abs(x - demo.left - demo.width / 2) <= 1,
        lines: Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight)),
        usable: node.contains(document.elementFromPoint(x, link.y + link.height / 2)),
      };
    })).toEqual({ below: true, centered: true, lines: 3, usable: true });
  };
  for (const [width, height] of [[1728, 975], [1728, 1117], [1920, 1080], [1440, 800], [1280, 720], [1440, 580]]) {
    await page.setViewportSize({ width, height });
    await checkCue();
  }
  const appBox = await cue.boundingBox();
  await page.locator('.astrid-audience-switch [data-audience="agent"]').click();
  await checkCue();
  await expect.poll(() => cue.boundingBox()).toEqual(appBox);
  await cue.click();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '2');
  await expect(page.locator('#generate-title')).toBeInViewport({ ratio: 1 });
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true');
  await page.locator('#vision').evaluate((node) => node.scrollIntoView({ behavior: 'instant' }));
  const buttons = page.locator('.j-finale-actions a');
  await expect(buttons).toHaveText(['Check out the live demo', 'Read the full vision']);
  const [demo, vision] = await buttons.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()));
  expect(vision.left).toBeGreaterThan(demo.right);
  expect(vision.height).toBe(demo.height);
});

test('a stale fragment and a double click each leave exactly one way back to the hero', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home#generate');
  const site = page.locator(main);
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(site).toHaveAttribute('data-journey', '1');
  const start = await page.evaluate(() => history.length);
  await site.locator('.j-discover').click();
  await expect(site).toHaveAttribute('data-journey-scene', 'generate');
  expect(await page.evaluate(() => history.length)).toBe(start + 1);
  await page.goBack();
  await expect(site).toHaveAttribute('data-journey', '1');
  await expect(page).toHaveURL(/#tour-start$/);
  const link = site.locator('article[data-callout="timeline"] .astrid-callout-link');
  await link.dblclick({ delay: 35 });
  await expect(site).toHaveAttribute('data-journey-scene', 'edit');
  await expect(page).toHaveURL(/#edit$/);
  // The card replaces the old Forward entry. A second click must not push another.
  expect(await page.evaluate(() => history.length)).toBe(start + 1);
  await page.goBack();
  await expect(site).toHaveAttribute('data-journey', '1');
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});

test('opening the mobile conversation consumes its first badge immediately', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/home');
  const launcher = page.locator('.astrid-agent-launcher');
  await expect(launcher).toHaveAttribute('aria-description', '1 unread message', { timeout: 60000 });
  await expect(page.locator('.j-unread')).toBeVisible();
  await expect(page.locator('.j-unread')).toHaveText('1');
  await launcher.tap();
  await expect(page.locator(main)).toHaveAttribute('data-audience', 'agent');
  await expect(page.locator('.j-unread')).toHaveCount(0);
  await page.locator('.astrid-minimize').tap();
  await expect(launcher).not.toHaveAttribute('aria-description');
  await expect(launcher).toHaveAccessibleName('Open Agent');
  await expect(page.locator('.j-unread')).toHaveCount(0);
});

async function openConversation(page: Page) {
  const button = page.locator(conversationButton);
  if ((await button.getAttribute('aria-expanded')) === 'false') await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.j-thread')).not.toHaveAttribute('inert');
}

async function changeVisibility(page: Page, hidden: boolean) {
  await page.evaluate((sleeping) => {
    if (sleeping) Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    else Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await expect(page.locator(main)).toHaveAttribute('data-journey-paused', String(hidden));
}

const layerNames = ['Runtime', 'Agent', 'Timeline', 'Panels', 'Preview'];
function layers(page: Page) {
  return page.getByRole('tablist', { name: 'Editor layers' });
}
async function expectLayer(page: Page, index: number) {
  const name = layerNames[index];
  await expect(layers(page).getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true');
  const panel = page.getByRole('tabpanel', { name, exact: true });
  const titles = ['Image to video', 'Color picker', 'Beat markers', '3D timeline', 'Amber orbit'];
  const visuals = ['.j-nodes img', '.j-color-tool', '.j-strip', '.j-layer-view svg', '.j-orbit'];
  await expect(panel.locator('.j-layer-title strong')).toHaveText(titles[index]);
  await expect(panel.locator('.j-layer-title small')).toHaveText('0' + (index + 1) + ' / 05');
  await expect(panel.locator(visuals[index])).toBeInViewport();
}

test('the phone request opens the example it names even on a return visit', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent');
  const root = page.locator(main);
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const question = 'Animate this lake with Minimax H3.';
  const send = page.getByRole('link', { name: question, exact: true });
  await expect(send).toBeVisible();
  expect((await send.boundingBox())!.height).toBeGreaterThanOrEqual(43.9);
  await expect(page.getByRole('textbox', { name: 'Message Astrid' })).toHaveCount(0);
  // Measure the rendered type. The conversation and editor are scaled
  // together on phones, and the line to the lower label must go around
  // both the result and the new action.
  const layout = await send.evaluate((link) => {
    const stage = link.closest('.astrid-editor-stage')!;
    const reply = stage.querySelector<HTMLElement>('.astrid-scripted-conversation [data-opening] .j-bubble')!;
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
  const title = page.locator(currentPrompt);
  await page.evaluate(() => {
    window.addEventListener('animationstart', (event) => {
      if (
        event.animationName === 'j-send-request' &&
        event.target instanceof Element &&
        event.target.matches('.j-sending')
      ) {
        document
          .querySelector('.j-exchange[data-current="true"] .j-prompt')!
          .setAttribute('data-received', '');
      }
    });
  });
  await send.click();
  await expect(page).toHaveURL(/#extend$/);
  await expect(title).toHaveAttribute('data-received', '');
  await expect(page.locator(conversationButton)).toHaveAttribute('aria-expanded', 'true');
  await expect(title).toContainText(question);
  await expect(page.locator('#example-0')).toHaveAttribute('aria-selected', 'true');
  await expect(root).toHaveAttribute('data-journey-playing', 'true');
  await go(page, 'edit', 3);
  await go(page, 'tour-start', 1);
  await expect(send).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const count = await page.evaluate(() => history.length);
  await send.focus();
  await send.press('Enter');
  await expect(root).toHaveAttribute('data-journey', '4');
  await expect(root).toHaveAttribute('data-journey-playing', 'false');
  await expect(page.locator('#example-0')).toHaveAttribute('aria-selected', 'true');
  await expect(title).toContainText(question);
  await expect(page.locator(conversationButton)).toBeFocused();
  expect(await title.evaluate((el) => el.getAnimations().map((anim) => anim.playState))).not.toContain(
    'running',
  );
  // Back should return to this visit to the opening prompt.
  await expect.poll(() => page.evaluate(() => history.length)).toBe(count + 1);
  await page.goBack();
  await expect(root).toHaveAttribute('data-journey', '1');
  await expect(send).toBeInViewport();
  // Forward restores the same example without a new send gesture.
  await page.goForward();
  await expect(root).toHaveAttribute('data-journey', '4');
  await expect(page.locator('#example-0')).toHaveAttribute('aria-selected', 'true');
  await expect(title).not.toHaveAttribute('data-sent');
  await page.goBack();
  await expect(root).toHaveAttribute('data-journey', '1');
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(root).toHaveAttribute('data-journey', '1');
  await expect(send).toBeInViewport();
  await expect(page.getByRole('textbox', { name: 'Message Astrid' })).toHaveCount(0);
});

test('a short phone hands off the visible request from the end of its opening scroll', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 360 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent');
  const root = page.locator(main);
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const send = page.getByRole('link', { name: 'Animate this lake with Minimax H3.' });
  await expect(send).toBeVisible();
  // Capture the pressed words before the tall opening hands off its
  // local scroll area. Its off-screen layout changes on the next commit.
  await send.evaluate((link) => {
    const site = link.closest('main')!;
    let from: DOMRect;
    link.addEventListener('pointerdown', () => {
      from = link.firstElementChild!.getBoundingClientRect();
    }, { once: true });
    const measurement = new MutationObserver(() => {
      if (site.dataset.journey !== '4') return;
      measurement.disconnect();
      const to = site.querySelector('.j-sending span:last-child')!.getBoundingClientRect();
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
  await expect(root).toHaveAttribute('data-journey', '4');
  await expect(root).toHaveAttribute('data-handoff-error', /\d/);
  expect(Number(await root.getAttribute('data-handoff-error'))).toBeLessThan(2);
  // Finishing the send must not arm a future, unrelated App scroll.
  await expect(root).toHaveAttribute('data-journey-settled', 'true');
  await page.goBack();
  await expect(root).toHaveAttribute('data-journey', '1');
  await expect(send).toBeInViewport();

  // A second request and return must not leave a stale send in App.
  await send.click();
  await expect(root).toHaveAttribute('data-journey', '4');
  await page.goBack();
  await expect(root).toHaveAttribute('data-journey', '1');
  await page.locator('.astrid-minimize').click();
  await expect(root).toHaveAttribute('data-audience', 'app');
  await go(page, 'extend', 4);
  await expect(page.locator('.j-sending')).toHaveCount(0);
  await expect(page.locator(currentPrompt)).not.toHaveAttribute('data-sent');
});

test('a direct return from Vision brings the inline phone action back in reach with its heading', async ({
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
  const button = root.locator('.astrid-audience-phrase');
  const result = await button.evaluate(async (control) => {
    const site = control.closest('main')!;
    const bar = control.closest('.astrid-hero-subtitle')!;
    const title = site.querySelector('h1')!;
    const sheet = bar.closest('.j-sheet')!;
    const edge = site.querySelector('.j-page-rule')!;
    const start = performance.now();
    let missed = 0;
    let visible = 0;
    let drift = 0;
    let offset: number | undefined;
    // The phone deck keeps the document at scrollY=0 even in Vision.
    if (site.hasAttribute('data-chapter-deck')) location.hash = 'tour-start';
    else scrollTo({ top: 0, behavior: 'instant' });
    do {
      await new Promise<void>((done) => requestAnimationFrame(() => done()));
      if (site.dataset.journey !== '1') continue;
      const rect = control.getBoundingClientRect();
      if (rect.bottom > innerHeight || rect.top < 0) continue;
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      // The title and subtitle travel on one clipped sheet. Until the center
      // crosses the paper edge the editor above it owns that point.
      if (y < edge.getBoundingClientRect().top) continue;
      const gap = bar.getBoundingClientRect().top - title.getBoundingClientRect().top;
      offset ??= gap;
      drift = Math.max(drift, Math.abs(gap - offset));
      visible++;
      if (!control.contains(document.elementFromPoint(x, y))) missed++;
      if (visible >= 3 && !sheet.closest('[data-sheet-moving]')) break;
    } while (performance.now() - start < 5000);
    return { visible, missed, drift, offset: sheet.getBoundingClientRect().top - edge.getBoundingClientRect().top };
  });
  expect(result.visible).toBeGreaterThanOrEqual(3);
  expect(result.missed).toBe(0);
  expect(result.drift).toBeLessThan(1);
  expect(Math.abs(result.offset)).toBeLessThan(1);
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

test('a phone can return from Extend and use the editor before the first frame arrives', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/astrid/light-study/first-light.mp4', async (route) => {
    await held;
    await route.continue();
  });
  const stage = page.locator('.astrid-editor-stage');
  const play = stage.getByRole('button', { name: 'Play', exact: true });
  const picture = stage.locator('.astrid-player-surface > div').first();
  const cover = () => picture.evaluate((el) => getComputedStyle(el, '::after').backgroundImage);
  try {
    await page.goto('/home#extend', { waitUntil: 'domcontentloaded' });
    await expect(page.locator(main)).toHaveAttribute('data-journey', '4', { timeout: 60000 });
    await expect(stage).toHaveAttribute('data-journey-ready', 'true', { timeout: 60000 });
    await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled');
    // The phone deck keeps the document at scrollY=0 in every chapter.
    await page.keyboard.press('Home');
    await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
    await expect(stage).toHaveAttribute('data-astrid-media-ready', 'false');
    await expect(stage.locator('.astrid-editor-load-failure')).toHaveCount(0);
    await expect(stage.locator('.astrid-timeline-surface')).toBeVisible();
    await expect.poll(cover).toContain('url(');
    await play.click({ trial: true });
  } finally {
    release();
  }
  await play.click();
  await expect(stage).toHaveAttribute('data-astrid-media-ready', 'true', { timeout: 15000 });
  await expect.poll(cover).toBe('none');
  await expect
    .poll(async () =>
      Number(
        await stage
          .locator('[data-preview-presented-frame]')
          .first()
          .getAttribute('data-preview-presented-frame'),
      ),
    )
    .toBeGreaterThan(5);
  await expect(stage).toHaveAttribute('data-astrid-readiness-attempt', '0');
});

test('a failed phone preview retries just the clip and keeps the editor mounted', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const firstClip = '**/astrid/light-study/first-light.mp4';
  await page.route(firstClip, (route) => route.fulfill({ status: 404, body: 'Missing clip' }));
  await page.goto('/home', { waitUntil: 'domcontentloaded' });
  const stage = page.locator('.astrid-editor-stage');
  await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 60000 });
  const retry = stage.getByRole('button', { name: 'Retry video' });
  await expect(retry).toBeVisible({ timeout: 15000 });
  await expect(stage).toHaveAttribute('data-astrid-media-ready', 'false');
  const timeline = await stage.locator('.astrid-timeline-surface').elementHandle();
  await page.unroute(firstClip);
  await retry.click();
  await expect(stage).toHaveAttribute('data-astrid-media-ready', 'true', { timeout: 15000 });
  await expect(stage.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  expect(await timeline!.evaluate((node) => node.isConnected)).toBe(true);
  await expect(stage).toHaveAttribute('data-astrid-readiness-attempt', '0');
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
    const monitor = preview.getBoundingClientRect();
    return {
      squares,
      offset: Math.abs(center(control) - center(preview)),
      framing: monitor.width / monitor.height,
      filmOffset: Math.abs(center(preview.firstElementChild!) - center(preview)),
      stageOffset: Math.abs(center(preview) - innerWidth / 2),
    };
  });
  expect(geometry.squares).toEqual([true, true]);
  expect(geometry.offset).toBeLessThan(1);
  expect(geometry.framing).toBeCloseTo(4 / 3, 2);
  expect(geometry.filmOffset).toBeLessThan(1);
  expect(geometry.stageOffset).toBeLessThan(1);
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
      if (site.dataset.journey === '4') {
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
  const tabs = layers(page).getByRole('tab');
  await expect(tabs).toHaveText(layerNames);
  for (const [index, name] of layerNames.entries()) {
    await layers(page).getByRole('tab', { name, exact: true }).click();
    await expectLayer(page, index);
    expect(await playheadFrame('music')).toBe(held);
  }
  await go(page, 'edit', 3);
  await expect(page.locator('.astrid-timeline-surface [data-action-id^="lake-"]')).toHaveCount(5);
  expect(await playheadFrame('music')).toBe(held);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(play).toBeVisible();
  await expect(stage.locator('[data-action-id="music"]')).toHaveCount(0);
  await expect.poll(() => playheadFrame('light-study-01')).toBe(held);
  await expect(frame).toHaveAttribute('data-preview-presented-frame', String(held));
  for (const audience of ['App', 'Agent']) {
    if (audience === 'Agent') await page.getByRole('button', { name: 'Switch to Agent' }).click();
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

test('the mobile film and its frame return together from Generate without a zoom overshoot', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home#generate');
  const site = page.locator(main);
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  const samples = await site.evaluate(async (root) => {
    const panel = root.querySelector('.astrid-player-surface')!;
    const film = panel.querySelector(':scope > div')!;
    const gallery = root.querySelector('.j-lakes')!;
    const illustration = gallery.closest('.j-illustration')!;
    const timeline = root.querySelector('.astrid-timeline-surface')!;
    const sample = () => {
      const box = panel.getBoundingClientRect();
      const picture = film.getBoundingClientRect();
      // The card now travels behind a fixed viewport. Its layout box
      // continues past the film even after the last visible pixel is gone.
      // WebKit's IntersectionObserver ignores clip-path, so include the
      // actual bottom inset when testing the painted portion on both engines.
      const clip = getComputedStyle(illustration).clipPath.match(/^inset\(\S+ \S+ ([\d.]+)%/);
      const frame = illustration.getBoundingClientRect();
      const edge = clip ? frame.bottom - frame.height * Number(clip[1]) / 100 : Infinity;
      const card = gallery.getBoundingClientRect();
      return {
        overhang: gallery.isConnected && getComputedStyle(gallery).visibility === 'visible' && card.top < edge
          ? Math.min(card.bottom, edge) - timeline.getBoundingClientRect().bottom
          : 0,
        ratio: picture.width / box.width,
        center: Math.abs(box.left + box.width / 2 - picture.left - picture.width / 2),
        width: picture.width,
      };
    };
    root.querySelector<HTMLAnchorElement>('.j-page-links a')!.click();
    const frames = [];
    const start = performance.now();
    do {
      await new Promise(requestAnimationFrame);
      frames.push(sample());
    } while (performance.now() - start < 1050);
    return frames;
  });
  await expect(site).toHaveAttribute('data-journey', '1');
  const last = samples[samples.length - 1];
  for (const sample of samples) {
    expect(sample.overhang).toBeLessThan(2);
    expect(sample.center).toBeLessThan(1);
    expect(Math.abs(sample.ratio - last.ratio)).toBeLessThan(0.025);
    expect(sample.width).toBeLessThanOrEqual(last.width + 2);
  }
});

test('the mobile gallery passes behind the returning Agent chat while the waveform slides sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent#generate');
  const site = page.locator(main);
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  await expect(site.locator('[data-action-id="music"]')).toBeVisible();
  const result = await site.evaluate((root) => {
    const gallery = root.querySelector('.j-lakes')!.closest('.j-stage')!;
    const chat = root.querySelector('.astrid-chat-surface')!;
    const editor = chat.closest('.astrid-editor-stage')!;
    const music = editor.querySelector('[data-action-id="music"]')!;
    // Sample at the commit so even a busy phone observes the exchange
    // before the gallery clears the ruler and releases its layer.
    return new Promise<{ chatAbove: boolean; waveform: string; sameChat: boolean } | null>((resolve) => {
      const observer = new MutationObserver(() => {
        if (root.getAttribute('data-journey') !== '1' || !gallery.querySelector('[data-at-ruler]')) return;
        const slide = music.getAnimations().find((animation) => !('animationName' in animation));
        if (!slide) return;
        observer.disconnect();
        clearTimeout(timeout);
        resolve({
          chatAbove: Number(getComputedStyle(editor).zIndex) > Number(getComputedStyle(gallery).zIndex),
          waveform: getComputedStyle(music).visibility,
          sameChat: chat === root.querySelector('.astrid-chat-surface'),
        });
      });
      const timeout = setTimeout(() => { observer.disconnect(); resolve(null); }, 3000);
      observer.observe(root, { attributes: true, subtree: true, attributeFilter: ['data-journey', 'data-at-ruler'] });
      root.querySelector<HTMLAnchorElement>('.j-page-links a')!.click();
    });
  });
  expect(result).toEqual({ chatAbove: true, waveform: 'visible', sameChat: true });
  await expect(site.locator('[data-action-id="music"], .j-lakes')).toHaveCount(0);
  await expect(site.locator('.astrid-chat-surface')).toBeVisible();
});

test('the opening folds intact under the ruler and reels each cable into its own card', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=app');
  const site = page.locator(main);
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 60000 });
  await expect(site.locator('.astrid-callout-connectors [data-tip="landed"]')).toHaveCount(3);
  const sample = await site.evaluate(async (root) => {
    const inspector = root.querySelector<HTMLElement>('.astrid-inspector-surface')!;
    const content = inspector.querySelector<HTMLElement>('.astrid-inspector-panel-frame')!;
    const player = root.querySelector<HTMLElement>('.astrid-player-surface')!;
    const strip = root.querySelector<HTMLElement>('.astrid-timeline-surface')!;
    const box = () => [content.offsetWidth, content.offsetHeight, getComputedStyle(content).scale];
    const before = box();
    const frame = () => new Promise(requestAnimationFrame);
    root.querySelector('#generate')!.scrollIntoView({ behavior: 'instant' });
    const start = performance.now();
    while (root.getAttribute('data-journey') !== '2' && performance.now() - start < 3000) await frame();
    // Sample the actual CSS transitions, even on a runner which skips paints.
    const moves = root.querySelector('.astrid-editor-stage')!.getAnimations({ subtree: true })
      .filter(move => move.effect?.getTiming().iterations !== Infinity);
    try {
      for (const move of moves) {
        move.playbackRate = 0;
        move.currentTime = 155;
      }
      await frame();
      await frame();
      const cables = Array.from(root.querySelectorAll<SVGPathElement>('.astrid-callout-connectors path[data-callout]'), path => {
        const card = root.querySelector('article[data-callout="' + path.dataset.callout + '"]')!.getBoundingClientRect();
        const pin = path.getPointAtLength(0).matrixTransform(path.getScreenCTM()!);
        const x = Math.max(card.left, Math.min(card.right, pin.x));
        const y = Math.max(card.top, Math.min(card.bottom, pin.y));
        return { gap: Math.hypot(pin.x - x, pin.y - y), reeled: parseFloat(getComputedStyle(path).strokeDashoffset) };
      });
      for (const move of moves) move.currentTime = 315;
      await frame();
      const layers = [inspector, player, strip].map(el => Number(getComputedStyle(el).zIndex));
      return {
        before, during: box(), cables, layers,
        stacking: getComputedStyle(player.parentElement!).transformStyle,
        overlap: player.getBoundingClientRect().bottom - strip.getBoundingClientRect().top,
      };
    } finally {
      for (const move of moves) move.playbackRate = 1;
    }
  });
  expect(sample.during).toEqual(sample.before);
  expect(sample.overlap).toBeGreaterThan(0);
  expect(sample.stacking).toBe('flat');
  expect(sample.layers[0]).toBeLessThan(sample.layers[1]);
  expect(sample.layers[1]).toBeLessThan(sample.layers[2]);
  expect(sample.cables).toHaveLength(3);
  for (const cable of sample.cables) {
    expect(cable.reeled).toBeGreaterThan(0);
    expect(cable.reeled).toBeLessThan(1);
    expect(cable.gap).toBeLessThan(1);
  }
});

test('the Agent timeline stays solid until the gallery slides behind it on the way home', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent#generate');
  const site = page.locator(main);
  await expect(site).toHaveAttribute('data-audience', 'agent');
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  const result = await site.evaluate(async (root) => {
    const gallery = root.querySelector('.j-lakes')!;
    const strip = root.querySelector('.astrid-timeline-surface')!;
    // Sample the real transitions at the DOM commit. A busy WebKit
    // renderer can skip past the entire slide before the next paint.
    const motion = (el: Element, property: string) => el.getAnimations().find(
      (a) => 'transitionProperty' in a && a.transitionProperty === property,
    )?.effect?.getComputedTiming();
    return new Promise<{ dock: number; fade: number } | null>((resolve) => {
      const observer = new MutationObserver(() => {
        if (root.getAttribute('data-journey') !== '1') return;
        const slide = motion(gallery, 'translate');
        const dim = motion(strip, 'opacity');
        if (typeof slide?.endTime !== 'number' || typeof dim?.delay !== 'number') return;
        observer.disconnect();
        clearTimeout(timeout);
        resolve({ dock: slide.endTime, fade: dim.delay });
      });
      const timeout = setTimeout(() => {
        observer.disconnect();
        resolve(null);
      }, 3000);
      observer.observe(root, { attributes: true, attributeFilter: ['data-journey'] });
      window.scrollTo({ top: 0, behavior: 'instant' });
    });
  });
  expect(result).not.toBeNull();
  expect(result!.fade).toBeGreaterThanOrEqual(result!.dock);
  await expect(site).toHaveAttribute('data-journey', '1');
  await expect(site.locator('.j-lakes')).toHaveCount(0);
  await expect.poll(() => site.locator('.astrid-timeline-surface').evaluate(
    (el) => Number(getComputedStyle(el).opacity),
  )).toBeLessThan(1);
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
  // Keep the globe connected across trips without leaving Vision visible or focusable.
  await expect(page.locator('.astrid-vision')).toHaveAttribute('inert');
  await expect(page.locator('.astrid-vision')).toHaveAttribute('hidden');
  await expect(page.locator('.astrid-vision')).toBeHidden();
  await expect(html).not.toHaveAttribute('data-astrid-page-transition');
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  const direct = await page.evaluate(() => matchMedia('(pointer: coarse), (max-width: 1099px)').matches);
  if (direct) {
    await expect(html).not.toHaveAttribute('data-depart-mink');
    // While the incoming heading eases into place, the actual controls
    // are already available to a finger anywhere inside the visible bar.
    const controls = ['.astrid-beta'];
    if (await page.evaluate(() => innerWidth < 1100)) controls.push('.j-page-links a:last-of-type');
    for (const selector of controls) {
      const live = await page.locator(selector).evaluate((link) => {
        const { x, y, width, height } = link.getBoundingClientRect();
        return link.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      });
      expect(live).toBe(true);
    }
  } else if (supported) {
    await expect(html).toHaveAttribute('data-return-clip', /^inset\(/);
    await expect(html).toHaveAttribute('data-return-opacity', '1');
    expect(await html.getAttribute('data-depart-mink')).toBe('astrid-brand-mink');
    expect(await html.getAttribute('data-return-mink')).toBe('astrid-brand-mink');
    expect(await html.getAttribute('data-return-beta')).toBe('astrid-brand-beta');
    expect(await html.getAttribute('data-return-links')).toBe('none');
  }
});

test('the closing sky disc travels to the Vision globe and back to the same keyboard link', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.route('**/vision.json', (route) => route.fulfill({ json: visionFixture() }));
  await page.goto('/home#vision');
  const read = page.getByRole('link', { name: 'Read the full vision' });
  await expect(page.locator('#vision[data-peak]')).toBeInViewport({ timeout: 60000 });
  await expect(page.locator('.astrid-sky-disc')).toHaveCSS('--disc-size', /[1-9]\d+px/);
  await expect(page.locator('#vision .j-lookup, #vision .j-star')).toHaveCount(0);
  const html = page.locator('html');
  const supported = await page.evaluate(() => {
    if (!document.startViewTransition) return false;
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = ((update: () => void) => {
      const root = document.documentElement;
      const entering = root.dataset.astridPageTransition === 'vision';
      const name = (selector: string) => getComputedStyle(document.querySelector(selector)!).viewTransitionName;
      const from = name(entering ? '.astrid-sky-disc' : '.planet-stage');
      const transition = start(update);
      void transition.ready.then(
        () => {
          const to = name(entering ? '.planet-stage' : '.astrid-sky-disc');
          root.dataset[entering ? 'worldIn' : 'worldOut'] = [from, to].join('/');
        },
        () => {},
      );
      return transition;
    }) as typeof document.startViewTransition;
    return true;
  });
  await read.press('Enter');
  await expect(page.locator('.astrid-vision')).toBeVisible();
  await expect(html).not.toHaveAttribute('data-astrid-page-transition');
  await page.getByRole('link', { name: 'Astrid home', exact: true }).press('Enter');
  await expect(page.locator(main)).toHaveAttribute('data-astrid-lifecycle', 'active');
  await expect(html).not.toHaveAttribute('data-astrid-page-transition');
  await expect(read).toBeFocused();
  await expect(read).toBeInViewport();
  await expect(page.locator('#vision')).toHaveAttribute('data-peak');
  const direct = await page.evaluate(() => matchMedia('(pointer: coarse), (max-width: 1099px)').matches);
  if (direct) {
    await expect(html).not.toHaveAttribute('data-world-in');
    await expect(html).not.toHaveAttribute('data-world-out');
    await expect(page.locator('.astrid-vision[hidden] .planet-stage')).toBeAttached();
  } else if (supported) {
    for (const direction of ['in', 'out']) {
      await expect(html).toHaveAttribute('data-world-' + direction, 'astrid-vision-world/astrid-vision-world');
    }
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
  await expect(page.locator(main)).toHaveAttribute('data-journey', '2');
  const sources = page.locator('.astrid-timeline-surface [data-action-id^="lake-"]');
  await expect(sources).toHaveCount(5);
  // A clip can be present at the right coordinates but still have a blank
  // thumbnail. Match each wide poster to the source box that carries it.
  const sourcePosters = await sources.evaluateAll((clips) =>
    clips.map((clip) => {
      const id = clip.getAttribute('data-action-id');
      const poster = getComputedStyle(clip).getPropertyValue('--j-shot');
      return poster.includes(`/astrid/journey/${id}-wide.webp`) ? id : null;
    }),
  );
  expect(sourcePosters).toEqual(['lake-01', 'lake-02', 'lake-03', 'lake-04', 'lake-05']);
  const footer = root.getByTestId('timeline-footer-row');
  await expect(footer).toBeHidden();
  await expect(page.locator('.j-shot video')).toHaveCount(0);
  await go(page, 'extend', 4);
  await expect(sources).toHaveCount(5);
  const tabs = layers(page).getByRole('tab');
  await expect(tabs).toHaveText(layerNames);
  await expect(layers(page)).toHaveAttribute('aria-orientation', 'vertical');
  const preview = tabs.last();
  await preview.focus();
  // The stack climbs from Runtime at the bottom to Preview at the top.
  for (const index of [0, 1, 2, 3]) {
    await page.keyboard.press('ArrowUp');
    await expect(tabs.nth(index)).toBeFocused();
    await expectLayer(page, index);
  }
  await page.keyboard.press('End');
  await expectLayer(page, 4);
  if (browserName === 'chromium') {
    // When the system replaces the orange fill, selection must still be
    // distinguishable from focus, and follow the arrow key to a new tab.
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' });
    await expect(preview).toHaveCSS('text-decoration-line', 'underline');
    await page.keyboard.press('ArrowDown');
    const panels = tabs.nth(3);
    await expect(panels).toBeFocused();
    await expect(panels).toHaveCSS('outline-style', 'solid');
    await expect(panels).toHaveCSS('text-decoration-line', 'underline');
    await expect(preview).toHaveCSS('text-decoration-line', 'none');
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'none' });
  }
  await go(page, 'edit', 3);
  await expect(sources).toHaveCount(5);
  await expect(sources.last()).toHaveCSS('opacity', '1');
  await expect(footer).toBeHidden();
  await expect(page.locator('.j-rhythm small')).toHaveText('3 downbeats');
  await expect(page.locator('.j-edit-score span')).toHaveText(['7 s', '11 s', '15 s']);
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '6');
  // Reduced motion holds the finished edit with no playback controls.
  await expect(page.locator(currentReply)).toContainText('Each 4s shot now lasts 8s.');
  await page.waitForTimeout(2100);
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '6');
  await go(page, 'vision', 5);
  await page.getByRole('link', { name: /Read the full vision/ }).click();
  await expect(page.locator('.astrid-vision')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/home\?experience=agent#generate$/);
  await expect(page.locator('#vision')).toBeInViewport({ ratio: 0.8 });
  await expect(page.locator(main)).toHaveAttribute('data-journey', '5');
  await expect(page.getByRole('link', { name: /Read the full vision/ })).toBeFocused();
  // On wide screens the demo precedes the vision link in reading order.
  if ((page.viewportSize()?.width ?? 0) > 640) {
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('link', { name: 'Check out the live demo' })).toBeFocused();
  }
  await page.keyboard.press('Shift+Tab');
  const previous = page.locator((page.viewportSize()?.width ?? 0) < 1100 ? conversationButton : '.j-thread');
  await expect(previous).toBeFocused();
  await expect(previous).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator(main)).toHaveAttribute('data-journey', '4');
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expect(sources).toHaveCount(0);
  await expect(footer).toBeHidden();
  await expect(root.locator('[data-action-id="light-study-01"]')).toHaveCount(1);
  await expect(page.locator('.astrid-timeline-surface [data-action-id="music"]')).toHaveCount(0);
  expect(await editor?.evaluate((el) => el.isConnected)).toBe(true);
  await expect(page.locator(main)).toHaveAttribute('data-audience', 'agent');
});

test('fast and reverse scrolling cannot leak a late animation into a different section', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-revealed', 'true', {
    timeout: 60000,
  });
  const surfaces = await page.locator('.astrid-editor-surfaces .astrid-surface').elementHandles();
  expect(surfaces).toHaveLength(4);
  await go(page, 'extend', 4);
  // Layer changes retain the five edited shots without replaying clip entrances.
  const original = page.locator('.astrid-timeline-surface [data-action-id^="lake-"]');
  await expect(original).toHaveCount(5);
  expect(
    await original.evaluateAll((clips) => clips.map((clip) => getComputedStyle(clip).animationName)),
  ).not.toContain('astrid-clip-arrive');
  await go(page, 'generate', 2);
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '0');
  const offset = () => page.locator('.j-inbox').evaluate((el) => el.getBoundingClientRect().top);
  // The messenger glides to its generation position after the chapter
  // changes. Compare the same resting position before and after the films.
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true');
  const beforeVideo = await offset();
  await expect(page.locator('.j-shot video')).toHaveCount(0);
  const track = page.locator('.j-render-track');
  await expect(track).toHaveAttribute('aria-label', 'Gallery');
  await expect(page.locator('.j-render-engine')).toContainText('Ideogram');
  const downloads: string[] = [];
  page.on('request', (request) => {
    if (/\/lake-0\d\.mp4$/.test(request.url())) downloads.push(request.url());
  });
  await expect(page.locator('.j-shot[data-landed=true]')).toHaveCount(5, {
    timeout: 32000,
  });
  await expect(page.locator('.astrid-timeline-surface [data-action-id^="lake-"]')).toHaveCount(5);
  await expect(page.locator('.j-thread')).toContainText('Make them vertical.');
  await expect(page.locator('.j-thread')).toContainText('Reframed to 9:16.');
  expect(Math.abs((await offset()) - beforeVideo)).toBeLessThan(1);
  await expect(page.locator('.j-render-engine')).toContainText('Minimax H3');
  await expect(track).toHaveAttribute('aria-valuetext', '5 stills, 5 videos');
  await expect(track).toHaveAttribute('aria-valuenow', '10');
  await expect(page.locator('.j-render-count')).toHaveText('Gallery 10/10');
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
  await go(page, 'edit', 3);
  const leaving = await page.locator(main).getAttribute('data-journey-step');
  await go(page, 'generate', 2);
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '7');
  await go(page, 'edit', 3);
  // A reversal returns to the cut we saw, even when it has barely begun.
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', leaving!);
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

test('picture and music labels fill their own track through the edit and resize', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home#generate');
  const site = page.locator(main);
  const headers = site.locator('.astrid-timeline-surface [data-track-label]');
  await expect(site).toHaveAttribute('data-journey', '2', { timeout: 60_000 });
  await expect(headers).toHaveCount(2, { timeout: 60_000 });
  async function checkRows() {
    await expect.poll(() => headers.evaluateAll(labels => labels.map(header => {
      const row = header.closest('[data-sortable-id]')!;
      const clip = row.querySelector('[data-action-id]')!;
      const icon = header.querySelector('svg')!;
      const mid = (node: Element) => {
        const { top, bottom } = node.getBoundingClientRect();
        return (top + bottom) / 2;
      };
      return {
        label: header.querySelector('.truncate')?.textContent,
        fills: header.clientHeight === row.clientHeight && header.clientHeight > 36,
        aligned: Math.abs(mid(icon) - mid(clip)) < 1.5,
        ownDivider: getComputedStyle(header).borderBottomWidth,
      };
    }))).toEqual(['Light study', 'Music'].map(label => ({
      label, fills: true, aligned: true, ownDivider: '0px',
    })));
  }
  await checkRows();
  const pictureHeight = () => headers.first().evaluate((header) => header.getBoundingClientRect().height);
  const empty = await pictureHeight();
  await go(page, 'edit', 3);
  await checkRows();
  await expect.poll(pictureHeight).toBeGreaterThan(1.7 * empty);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(site).toHaveAttribute('data-journey', '3');
  await checkRows();
  // The desktop scroll preserved the original #generate fragment. Assigning
  // it again cannot fire hashchange. Use the actual phone control after resize.
  await site.getByRole('link', { name: /Previous chapter/ }).click();
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(site.locator('[data-journey-timeline]')).toHaveAttribute('data-journey-timeline', '2');
  await checkRows();
  const gallery = site.locator('.j-lakes');
  const featured = gallery.locator('[data-featured="true"] .j-image');
  await expect(featured).toBeVisible();
  await expect(gallery.locator('.j-proof:visible')).toHaveCount(5);
  const monitor = (await featured.boundingBox())!;
  const proofs = (await gallery.locator('.j-proof').first().boundingBox())!;
  expect(monitor.y + monitor.height).toBeLessThan(proofs.y);
  expect(monitor.height).toBeGreaterThan(3 * await pictureHeight());
});

test('waiting shots show a frame until their own exposure, including the phone thumbnails', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=app#generate', { waitUntil: 'domcontentloaded' });
  const shots = page.locator('.j-lakes .j-shot');
  await expect(shots).toHaveCount(5);
  const first = shots.first();
  await expect(first.locator('.j-empty-frame')).toHaveCount(0);
  await expect(first.locator('.j-grain')).toHaveCSS('animation-delay', '0s');
  const frames = await shots.evaluateAll((items) => {
    // Sample on either side of the actual per-shot animation delay.
    // Avoid a race with the editor download or the OS paint cadence.
    return items.slice(1).map(shot => [...shot.querySelectorAll('.j-empty-frame')].flatMap(slot => {
      const [wait] = slot.getAnimations();
      if (!wait) return [];
      wait.pause();
      const start = Number(wait.effect!.getTiming().delay);
      wait.currentTime = start - 1;
      const before = getComputedStyle(slot).opacity;
      wait.currentTime = start + 2;
      return [{ before, after: getComputedStyle(slot).opacity, start }];
    }));
  });
  const starts = frames.map(([frame]) => frame.start);
  expect(new Set(starts).size).toBe(4);
  for (const [i, slots] of frames.entries()) {
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) expect(slot).toEqual({ before: '1', after: '0', start: starts[i] });
    if (i) expect(starts[i]).toBeGreaterThan(starts[i - 1]);
  }
});

test('the sound and picture lanes keep their edges when the mobile strip changes size', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home#generate');
  const film = page.locator('.astrid-timeline-surface');
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
  await expect(film.locator('[data-action-id="music"]')).toBeVisible();

  for (const direction of ['last', 'first']) {
    const shift = await film.evaluate(async (strip, arrow) => {
      const edges = () => Array.from(strip.querySelectorAll('[data-editor-tour-track]'), row => {
        const rect = row.getBoundingClientRect();
        return [rect.top, rect.bottom];
      }).flat();
      const before = edges();
      document.querySelector<HTMLElement>('.j-page-links a:' + arrow + '-of-type')!.click();
      // Inspect the initial pose of the real transition. Sampling at wall
      // time also measures how far a slow browser travelled between frames.
      for (let frame = 0; frame < 60; frame++) {
        await new Promise(requestAnimationFrame);
        if (!strip.getAnimations().some(a => (a as CSSTransition).transitionProperty === 'transform')) continue;
        const motion = strip.getAnimations({ subtree: true }).filter(a =>
          ['transform', 'translate', 'scale'].includes((a as CSSTransition).transitionProperty));
        motion.forEach(a => { a.currentTime = 0; });
        const after = edges();
        motion.forEach(a => a.finish());
        return before.map((px, i) => Math.abs(px - after[i]));
      }
      throw new Error('The film did not expand or contract');
    }, direction);
    expect(shift).toHaveLength(4);
    expect(Math.max(...shift)).toBeLessThan(3);
    await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 10_000 });
  }
});

test('each lake shot leaves Gallery before exposing its own editable cell', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home#generate');
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  await expect(page.locator('.j-shot')).toHaveCount(5);
  const transfers = await page.evaluate(async () => {
    const cells = Array.from(document.querySelectorAll('.astrid-timeline-surface [data-action-id^="lake-"]'));
    const seen = new Set<string>();
    const landed = new Set<string>();
    // The film opens around the proofs. A poster must never chase its
    // slot to the bottom of the screen and ride back up on the music.
    const center = (node: Element) => {
      const rect = node.getBoundingClientRect();
      return rect.top + rect.height / 2;
    };
    const paths = Array.from(document.querySelectorAll('.j-proof'), proof => [center(proof)]);
    const errors: string[] = [];
    let featured: Element | null = null;
    const start = performance.now();
    document.querySelector<HTMLElement>('.j-page-links a:last-of-type')!.click();
    // Inspect the same paint on both surfaces. A separate Playwright call for
    // either end could see the next frame and miss a duplicated picture.
    while (performance.now() - start < 5000 && landed.size < 5) {
      await new Promise(requestAnimationFrame);
      // A slow frame can both reveal the last poster and retire the carrier.
      // Measure the persistent editor cells through that paint, including
      // the identity of the visible poster, even after the tray unmounts.
      const carrier = document.querySelector('.j-source-prints[data-ready]');
      if (!carrier && !seen.size) continue;
      if (carrier) {
        // A hidden frame can still paint over the monitor if a departing
        // image overrides its visibility. Check the actual posters too.
        featured ??= document.querySelector('.j-shot[data-featured="true"]');
        const visible = [...document.querySelectorAll('.j-shot .j-image > img:first-child')]
          .filter(image => getComputedStyle(image).visibility === 'visible');
        if (visible.length !== 1 || visible[0].closest('.j-shot') !== featured) {
          errors.push('The enlarged image changed during the transfer');
        }
      }
      for (const [i, cell] of cells.entries()) {
        const n = String(i + 1);
        const print = carrier?.querySelector('[data-print="' + n + '"]');
        const source = document.querySelector('[data-shot="' + n + '"] .j-image');
        const inTray = !!source && !source.hasAttribute('data-departed');
        const flying = !!print && print.getBoundingClientRect().width > 0;
        const poster = getComputedStyle(cell, '::after');
        const inRow = poster.visibility === 'visible' && poster.backgroundImage.includes('lake-0' + n + '-wide.webp');
        if (Number(inTray) + Number(flying) + Number(inRow) !== 1) errors.push(n);
        if (flying) {
          seen.add(n);
          paths[i].push(center(print));
        }
        if (inRow) landed.add(n);
      }
    }
    for (const [i, path] of paths.entries()) {
      const end = center(cells[i]);
      const excursion = Math.max(
        Math.max(...path) - Math.max(path[0], end),
        Math.min(path[0], end) - Math.min(...path),
      );
      if (excursion > 3) errors.push('shot ' + (i + 1) + ' overshot by ' + excursion.toFixed(1) + 'px');
    }
    return { seen: [...seen], landed: [...landed], errors, preserved: cells.every((el) => el.isConnected) };
  });
  const all = ['1', '2', '3', '4', '5'];
  expect(transfers).toEqual({ seen: all, landed: all, errors: [], preserved: true });
  await expect(page.locator('.j-source-prints')).toHaveCount(0);
  await expect(page.locator('[data-action-id="lake-01"]')).toBeVisible();
  // Back to an unfinished diffusion: the five editor clips clear in
  // place. No fully formed images should fly up over the new batch.
  await go(page, 'generate', 2);
  await expect(page.locator('.j-lakes[data-generating="true"]')).toBeVisible();
  await expect(page.locator('.j-source-prints')).toHaveCount(0);
  await expect(page.locator('[data-action-id="lake-01"]')).toHaveCSS('background-image', 'none');
  await expect(page.locator('[data-action-id^="light-study-"]')).toHaveCount(0);
});

test('a reduced-motion Edit link waits for the real clips before anchoring its annotations', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home#edit');
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '6');
  await expect(page.locator('.j-edit-actors')).toHaveAttribute('data-ready', 'true', { timeout: 60_000 });
  await expect(page.locator('.j-crossfade')).toBeVisible();
  const gap = await page.locator('[data-action-id="lake-05"]').evaluate((clip) => {
    const edge = document.querySelector('.j-crossfade')!.getBoundingClientRect().right;
    return Math.abs(clip.getBoundingClientRect().left - edge);
  });
  expect(gap).toBeLessThan(1.5);
  const row = page.locator('.astrid-timeline-surface');
  const shots = row.locator('[data-action-id^="lake-"]');
  await expect(shots).toHaveCount(5);
  await expect(row.locator('[data-action-id^="light-study-"]')).toHaveCount(0);
  const music = await row.locator('[data-action-id="music"]').boundingBox();
  for (const [i, shot] of (await shots.all()).entries()) {
    const poster = await shot.evaluate((el) => getComputedStyle(el, '::after').backgroundImage);
    expect(poster).toContain('/astrid/journey/lake-0' + (i + 1) + '-wide.webp');
    const box = (await shot.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(music!.y + 1);
  }
  expect(await page.locator('.j-edit-actors img').count()).toBe(0);
});

test.describe('live trim playback', () => {
  // Exercise the real 520 ms transition at CSS resolution. At 3× scale
  // software WebKit can deliver transitionrun after the trim has finished.
  test.use({ deviceScaleFactor: 1 });

  test('hiding the page holds the live trim and pointer at the same instant', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    // Background the document at transitionrun. A round trip to the test
    // runner can take longer than the entire trim on a busy machine.
    await page.addInitScript(() => {
      function pauseTrim(event: TransitionEvent) {
        if (
          event.propertyName !== 'width' ||
          !(event.target instanceof HTMLElement) ||
          event.target.dataset.actionId !== 'lake-01' ||
          document.querySelector('main')?.dataset.journeyStep !== '1'
        )
          return;
        document.removeEventListener('transitionrun', pauseTrim, true);
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }
      document.addEventListener('transitionrun', pauseTrim, true);
    });
    await page.goto('/home#edit');
    await expect(page.locator(main)).toHaveAttribute('data-journey-paused', 'true', { timeout: 60_000 });
    const clip = page.locator('.astrid-timeline-surface [data-action-id="lake-01"]');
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
    await expect(page.locator('.j-history')).toHaveCount(0);
    // Follow this specific exchange. The next prompt starts typing just
    // 170 ms after delivery, sooner than a slow browser can poll again.
    const reply = page.locator('.j-exchange').filter({ hasText: 'Close the gap.' }).locator('.j-bubble');
    await expect(page.locator('.j-project')).toContainText('Light study');
    await expect(reply).toContainText('Closing the gap');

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
    await changeVisibility(page, false);
    await expect.poll(async () => (await measure()).width).toBeCloseTo(first.destination, 1);
    await expect(page.locator('.j-edit')).toHaveAttribute('data-edit', '2');
    await expect(reply).toHaveText(/Closed the gap. That’s 23s of video/);
    await expect(reply).toHaveAttribute('data-pending', 'false');
    const opening = await clip.boundingBox();
    const next = await page.locator('[data-action-id="lake-02"]').boundingBox();
    expect(Math.abs(next!.x - (opening!.x + opening!.width))).toBeLessThan(1);
  });

  test('the three live seams land one beat at a time and pause on the same clock', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home#edit');
    await page.waitForFunction(
      () => {
        if (!document.querySelector('.j-agent-cursor.j-cut-pass')) return false;
        const clips = document.querySelectorAll('[data-action-id^="lake-0"]:not([data-action-id="lake-01"])');
        if (clips.length !== 4 || ![...clips].every((el) => el.getAnimations().length)) return false;
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        return true;
      },
      undefined,
      { timeout: 60_000 },
    );
    await expect(page.locator(main)).toHaveAttribute('data-journey-paused', 'true');
    const result = await page.locator('.astrid-timeline-surface').evaluate(async (timeline) => {
      const clips = [2, 3, 4, 5].map((n) =>
        timeline.querySelector('[data-action-id="lake-0' + n + '"]')!,
      );
      const edits = clips.map((el) => el.getAnimations()[0]);
      const snip = document.querySelector('.j-agent-cursor.j-cut-pass')!.getAnimations()[0];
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
      const expected = [i > 0 ? 7 : 8, i > 1 ? 11 : 13, i > 2 ? 15 : 18, i > 2 ? 20 : 23];
      frame.edges.forEach((value, j) => expect(value).toBeCloseTo(expected[j], 1));
    }
  });

  for (const [view, width, height] of [
    ['phone', 390, 844],
    ['desktop', 1440, 900],
  ] as const) {
    test(
      'the film strip starts every forward and reverse move where it was last drawn on ' + view,
      async ({ page }) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.goto('/home#extend');
        const site = page.locator(main);
        await expect(site).toHaveAttribute('data-journey', '4');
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
            // A sticky desktop editor can move an entire chapter in page
            // coordinates without moving a pixel on screen. Check the centre
            // throughout the transition, relative to the stage it belongs to.
            const centre = (box: number[]) => box[1] + box[3] / 2;
            const path = [centre(before), centre(after)];
            while (site.dataset.journeySettled !== 'true') {
              await new Promise(requestAnimationFrame);
              path.push(centre(read()));
            }
            return { before, after, path, same: timeline.isConnected };
          }, id);
          expect(first.same).toBe(true);
          expect(first.before[2]).toBeGreaterThan(100);
          for (let i = 0; i < 4; i++) {
            expect(
              Math.abs(first.after[i] - first.before[i]),
              id + ' first frame, component ' + i,
            ).toBeLessThan(1.5);
          }
          const ends = [first.path[0], first.path[first.path.length - 1]];
          expect(Math.min(...first.path), id + ' upper edge of path').toBeGreaterThan(
            Math.min(...ends) - 1.5,
          );
          expect(Math.max(...first.path), id + ' lower edge of path').toBeLessThan(Math.max(...ends) + 1.5);
        }
      },
    );
  }

  test('a phone rotation refits the live edit without replaying the panel transition', async ({ page }) => {
    const portrait = { width: 390, height: 844 };
    await page.setViewportSize(portrait);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/home#edit');
    const root = page.locator(main);
    await expect(root).toHaveAttribute('data-journey-settled', 'true', {
      timeout: 60_000,
    });
    await expect(page.locator(conversationButton)).toHaveAttribute('aria-expanded', 'false');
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
          const last = panel.querySelector('[data-action-id="lake-05"]')!.getBoundingClientRect();
          const edge =
            actor.getBoundingClientRect().left + parseFloat(actor.style.getPropertyValue('--edit-last'));
          overflow = Math.max(
            overflow,
            stage.left - box.left,
            stage.top - box.top,
            box.right - stage.right,
            box.bottom - stage.bottom,
            last.right - box.right,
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
      frame: 14,
      chapter: '3',
      selector: '#edit .j-deck',
    },
    {
      title: 'the small chapter label in Extend stays legible at dusk',
      time: '17:45',
      frame: 27,
      chapter: '4',
      selector: '#extend .j-eyebrow',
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
        scrollTo(0, top('generate') + ((top('vision') - top('generate')) * position) / 48);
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

  test('the heading and its label stay legible in both directions without shifting local time', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await fixJourneyTime(page);
    // Measure a normal scroll through the chapters. With an initial fragment,
    // WebKit can restore its anchor before the first frame of a scripted scroll.
    await page.goto('/home');
    await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60000,
    });
    await go(page, 'generate', 2);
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
          // The local clock owns both the editor and the sky at every stop.
          if (paper.dataset.theme !== theme) firstChapter ??= paper.dataset.journey;
          const bg = luminance(getComputedStyle(paper).backgroundColor);
          const row = paper.querySelector('[data-timeline-row-layout="managed"]')!;
          const track = luminance(getComputedStyle(row).backgroundColor);
          largestDifference = Math.max(largestDifference, Math.abs(bg - track));
          for (const el of [heading, label]) {
            const fg = luminance(getComputedStyle(el).color);
            minimum = Math.min(minimum, Math.max(bg / fg, fg / bg));
          }
          if (Math.abs(bg - initial) > 0.01) firstChapter ??= paper.dataset.journey;
        } while (performance.now() - start < 600 || frames < 3);
        return { firstChapter, minimum, largestDifference, section: paper.dataset.journey };
      });
      expect(sample.firstChapter, id).toBeUndefined();
      expect(sample.section, id).toBe(id === 'edit' ? '3' : '2');
      expect(sample.minimum, id).toBeGreaterThanOrEqual(4.5);
      expect(sample.largestDifference, id).toBeLessThan(0.35);
    }
  });
});

test('keyboard traversal reaches the conversation, minimizes it and returns home', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  expect((await page.pageErrors()).map((error) => error.message)).toEqual([]);
  const pocket = (page.viewportSize()?.width ?? 0) < 1100;
  const site = page.locator(main);
  const discover = page.locator(pocket ? '.j-page-links a:last-child' : '.j-discover');
  await page.keyboard.press('Tab');
  await discover.focus();
  await expect(discover).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(site).toHaveAttribute('data-journey', '2');
  await go(page, 'extend', 4);
  const first = page.getByRole('tab', { name: 'Runtime' });
  await first.focus();
  await expect(first).toBeFocused();
  const header = page.locator(conversationButton);
  const thread = page.locator('.j-thread');
  const y = await page.evaluate(() => scrollY);
  // The tabs now live on the editor, before the story’s skip link.
  await page.keyboard.press('Tab');
  await expect(page.locator('.j-home-link')).toBeFocused();
  if (pocket) {
    await expect(page.locator('.j-intro')).toHaveJSProperty('inert', true);
    for (const direction of [/Previous chapter/, /Next chapter/]) {
      await page.keyboard.press('Tab');
      await expect(page.getByRole('link', { name: direction })).toBeFocused();
    }
  }
  await page.keyboard.press('Tab');
  await expect(header).toBeFocused();
  await expect(header).toHaveAttribute('aria-expanded', String(!pocket));
  if (pocket) {
    await expect(thread).toHaveAttribute('inert');
    await page.keyboard.press('Enter');
  }
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab');
  await expect(thread).toBeFocused();
  await expect(thread).not.toHaveAttribute('inert');
  await expect(thread).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press('Escape');
  await expect(header).toBeFocused();
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  expect(Math.abs((await page.evaluate(() => scrollY)) - y)).toBeLessThan(2);
  await page.keyboard.press('Tab');
  const demo = page.getByRole('link', { name: 'Check out the live demo' });
  const vision = page.getByRole('link', { name: 'Read the full vision' });
  const phone = (page.viewportSize()?.width ?? 0) <= 640;
  const [firstAction, secondAction] = phone ? [vision, demo] : [demo, vision];
  await expect(firstAction).toBeFocused();
  await expect(site).toHaveAttribute('data-journey', '5');
  await page.keyboard.press('Tab');
  await expect(secondAction).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(firstAction).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(header).toBeFocused();
  await expect(site).toHaveAttribute('data-journey', '4');
  await page.locator('.j-home-link').focus();
  await page.keyboard.press('Enter');
  await expect(site).toHaveAttribute('data-journey', '1');
  await expect(page.locator('.j-intro')).toHaveJSProperty('inert', false);
  await expect(page.locator('.j-messenger-track')).toHaveAttribute('inert');
});

test.describe('desktop scroll and editor geometry', () => {
  // A 1440px desktop page at phone density asks a software WebKit renderer
  // to paint nearly twelve million pixels per frame. Measure CSS pixels at
  // desktop density here. The touch tests exercise the device scale.
  test.use({ deviceScaleFactor: 1, hasTouch: false, isMobile: false });

  test('short desktop windows leave the whole first track visible below the ruler', async ({ page }) => {
    await page.setViewportSize({ width: 1728, height: 650 });
    await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
    const panel = page.locator('.astrid-timeline-surface');
    await expect(panel.locator('[data-action-id="light-study-01"]')).toBeVisible({ timeout: 60_000 });
    for (const [width, height] of [[1728, 650], [1280, 520], [1512, 850]]) {
      await page.setViewportSize({ width, height });
      await expect(panel.getByTestId('timeline-footer-row')).toBeHidden();
      await expect.poll(() => panel.evaluate(surface => {
        // The whole row is wider than its viewport. Its perspective
        // bounds include a distant corner outside the visible edit.
        const lane = surface.querySelector('.timeline-scroll')!;
        const box = lane.getBoundingClientRect();
        const clip = lane.querySelector('[data-action-id="light-study-01"]')!.getBoundingClientRect();
        return Math.max(lane.scrollHeight - lane.clientHeight, box.top - clip.top, clip.bottom - box.bottom);
      })).toBeLessThan(2);
    }
  });

  test('the release number stays beside the pinned mark and returns to the same edit', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route('**/vision.json', (route) => route.fulfill({ json: visionFixture() }));
    await page.goto('/home');
    await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60000,
    });
    const tag = page.locator('.astrid-beta');
    const original = await tag.elementHandle();
    await expect(tag).toHaveAccessibleName('Vision');
    await expect(tag.locator('.astrid-beta-tag')).toHaveText('0.1.2');
    for (const [width, height] of [[1440, 900], [1100, 580], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      await go(page, 'edit', 3);
      await expect(page.locator(main)).toHaveAttribute('data-brand-pinned');
      await expect(tag).toBeInViewport({ ratio: 1 });
      const mark = (await page.locator('.j-home-link').boundingBox())!;
      const badge = (await tag.boundingBox())!;
      expect(Math.abs(badge.x - mark.x - mark.width - 6)).toBeLessThan(2);
      expect(Math.abs(badge.y - mark.y - 5)).toBeLessThan(2);
      await tag.click({ trial: true });
    }
    await tag.click();
    await expect(page.locator('.astrid-vision')).toBeVisible();
    await page.getByRole('link', { name: 'Astrid home', exact: true }).click();
    await expect(page.locator(main)).toHaveAttribute('data-astrid-lifecycle', 'active');
    await expect(page.locator(main)).toHaveAttribute('data-journey', '3');
    await expect(tag).toBeInViewport();
    expect(await tag.evaluate((link, before) => link === before, original)).toBe(true);
    await page.locator('.j-home-link').click();
    await expect(page.locator(main)).not.toHaveAttribute('data-brand-pinned');
    await expect(tag).toBeInViewport();
  });

  test('the desktop editor recenters when chat is minimized and restores its overlap on reopen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/home#generate');
    await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60000,
    });
    const header = page.locator(conversationButton);
    for (const [width, height] of [[1440, 900], [1100, 580], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      for (const [id, section, panel] of [
        ['generate', 2, '.j-lakes'],
        ['edit', 3, '.j-rhythm'],
      ] as const) {
        await go(page, id, section);
        await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true');
        if (section === 3) {
          // Measure the actual projected flags, not the width of the SVG box.
          const error = () =>
            page.locator('.j-edit-score .j-beat').evaluateAll((flags) => {
              const music = document.querySelector('[data-action-id="music"]')!.getBoundingClientRect();
              if (flags.length !== 3 || !music.width) return Infinity;
              return Math.max(
                ...flags.map((flag, i) => {
                  const x = (flag as SVGGraphicsElement).getScreenCTM()!.e;
                  return Math.abs(x - music.left - (music.width * [7, 11, 15][i]) / 28);
                }),
              );
            });
          await expect.poll(error).toBeLessThan(2);
        }
        const measure = () =>
          page.evaluate((selector) => {
            const box = (query: string) => document.querySelector(query)!.getBoundingClientRect();
            const top = box(selector).top;
            const timeline = box('.astrid-timeline-surface');
            const chat = box('.j-chat-frame');
            const icon = box('.j-chat-heading');
            return {
              top,
              editorCenter: (top + timeline.bottom) / 2,
              groupCenter: (top + chat.bottom) / 2,
              exposed: chat.bottom - timeline.bottom,
              overlapError: timeline.bottom - chat.top - chat.height * 0.7,
              corner: Math.abs(icon.bottom - timeline.bottom),
              lastShotClear: box('[data-action-id="lake-05"]').bottom <= chat.top,
              trayClear: !document.querySelector('.j-lakes') || box('.j-lakes').bottom <= chat.top,
            };
          }, panel);
        await expect.poll(async () => Math.abs((await measure()).groupCenter - height / 2)).toBeLessThan(2);
        const open = await measure();
        expect(Math.abs(open.overlapError)).toBeLessThan(2);
        expect(open.lastShotClear).toBe(true);
        expect(open.trayClear).toBe(true);
        await header.click();
        await expect(header).toHaveAttribute('aria-expanded', 'false');
        const closed = await measure();
        expect(Math.abs(closed.editorCenter - height / 2)).toBeLessThan(2);
        expect(Math.abs(closed.top - open.top - open.exposed / 2)).toBeLessThan(2);
        expect(closed.corner).toBeLessThan(16);
        await openConversation(page);
        expect(Math.abs((await measure()).top - open.top)).toBeLessThan(1);
      }
    }
  });

  test('minimizing from Agent keeps the thread visible inside the shrinking frame', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home?experience=agent#edit');
    await expect(page.locator(main)).toHaveAttribute('data-journey', '3', { timeout: 60000 });
    await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
    await expect(page.locator(main)).toHaveAttribute('data-audience', 'agent');
    const header = page.locator(conversationButton);
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('.j-thread')).toBeVisible();
    const midway = await header.evaluate(async (button) => {
      (button as HTMLButtonElement).click();
      await Promise.resolve();
      const thread = document.querySelector('.j-thread')!;
      for (const transition of thread.getAnimations()) {
        if (transition instanceof CSSTransition) transition.currentTime = 140;
      }
      return [button.getAttribute('aria-expanded'), getComputedStyle(thread).visibility];
    });
    expect(midway).toEqual(['false', 'visible']);
    await expect(page.locator('.j-thread')).toBeHidden();
    await openConversation(page);
  });

  test('the desktop request connects to a layer, then releases all five sources clear of chat', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await fixJourneyTime(page, '2026-10-20T12:30:00Z');
    await page.goto('/home');
    await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60000,
    });
    // The draft now starts while chat is moving. Watch from the first
    // frame so that measuring the header cannot miss the short typing phase.
    await Promise.all([
      page.waitForFunction(() =>
        document.querySelector('[data-journey="4"] .j-draft') &&
        document.querySelector('.j-exchange[data-current=true][data-request-phase=typing]'),
        undefined, { timeout: 5000 }),
      go(page, 'extend', 4),
    ]);
    const output = page.locator('.j-work');
    const brand = page.getByRole('link', { name: 'Back to Astrid', exact: true });
    await expect(brand).toBeInViewport();
    await expect(brand).toHaveAttribute('href', '#tour-start');
    const mark = (await brand.boundingBox())!;
    const column = (await page.locator('#extend').boundingBox())!;
    const day = (await page.getByRole('button', { name: 'Watch a day go by' }).boundingBox())!;
    expect(Math.abs(day.x - column.x)).toBeLessThan(2);
    expect(Math.abs(mark.x - day.x - day.width - 12)).toBeLessThan(2);
    expect(mark.y).toBeLessThan(50);
    await expect(page.locator('.astrid-brand-name')).toBeHidden();
    const messenger = page.locator('.j-messenger');
    await expect(page.locator('.j-exchange[data-current=true]')).toHaveAttribute(
      'data-request-phase',
      'working',
    );
    await expect(page.locator('.j-cable[data-positioned][data-incoming]')).toHaveCount(1);
    await expect(page.locator(currentReply)).toContainText('Here’s a five-second clip');
    const card = (await output.boundingBox())!;
    const chat = (await messenger.boundingBox())!;
    const connections = await page.locator('.j-cable').evaluate((svg) => {
      const endpoints = (selector: string) => {
        const path = svg.querySelector<SVGPathElement>(selector)!;
        const origin = svg.getBoundingClientRect();
        return [0, path.getTotalLength()].map((distance) => {
          const point = path.getPointAtLength(distance);
          return { x: origin.left + point.x, y: origin.top + point.y };
        });
      };
      return { input: endpoints('.j-incoming path'), output: endpoints('.j-outgoing path') };
    });
    const [fromChat, intoWork] = connections.input;
    const [fromWork, intoStack] = connections.output;
    expect(Math.abs(fromChat.y - chat.y)).toBeLessThan(3);
    expect(Math.abs(intoWork.y - card.y - card.height)).toBeLessThan(2);
    expect(fromChat.y).toBeGreaterThan(intoWork.y);
    expect(Math.abs(fromWork.x - card.x)).toBeLessThan(2);
    expect(intoStack.x).toBeLessThan(fromWork.x);
    const runtime = (await page.locator('.j-runtime').boundingBox())!;
    expect(intoStack.y).toBeGreaterThan(runtime.y);
    expect(intoStack.y).toBeLessThan(runtime.y + runtime.height);
    expect(Math.abs(card.x - chat.x)).toBeLessThan(2);
    expect(chat.y - card.y - card.height).toBeGreaterThan(0);
    expect(chat.y - card.y - card.height).toBeLessThan(60);
    expect(Math.abs((card.y + chat.y + chat.height) / 2 - 450)).toBeLessThan(2);
    await layers(page).getByRole('tab', { name: 'Preview', exact: true }).click();
    await expect(page.locator('.astrid-player-surface .j-orbit-film')).toBeVisible();
    await expect(page.locator('.j-agent .j-tool-slot')).toContainText('Color picker');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await go(page, 'generate', 2);
    const clips = page.locator('.astrid-timeline-surface [data-action-id^="lake-"]');
    await expect(clips).toHaveCount(5);
    await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true');
    for (const width of [1440, 1100]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 580 });
      await expect(brand).toBeInViewport();
      await expect
        .poll(async () => {
          const [clip, inbox] = await Promise.all([clips.last().boundingBox(), messenger.boundingBox()]);
          // The messenger hangs below the picture lane and overlaps Music.
          return inbox && clip && inbox.x + inbox.width <= width && clip.y + clip.height <= inbox.y;
        })
        .toBe(true);
    }
    await go(page, 'vision', 5);
    await brand.click();
    await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
    await expect(page.locator('.astrid-brand-name')).toBeInViewport();
    await expect(brand).toBeHidden();
  });

  test('the tool and chat stay separated as the last example scrolls away', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1728, height: 975 });
    await page.goto('/home?experience=app#extend');
    await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    await layers(page).getByRole('tab', { name: 'Preview', exact: true }).click();
    for (const height of [975, 714, 480]) {
      await page.setViewportSize({ width: 1728, height });
      await expect(page.locator('.j-stack[data-layer="4"]')).toBeVisible();
      const positions = await page.evaluate(async () => {
        const bounds = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const start = scrollY + bounds('#extend').top - innerHeight * .11;
        const frames = [];
        // Cross the sticky release point in both directions. At rest
        // the gap also looked correct when only the chat moved first.
        for (const delta of [0, .18, .24, .33, .42, .32, .2, 0]) {
          window.scrollTo({ top: start + innerHeight * delta, behavior: 'instant' });
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const output = bounds('.j-work');
          const chat = bounds('.j-messenger');
          frames.push({ gap: chat.top - output.bottom, top: output.top });
        }
        return frames;
      });
      const gaps = positions.map(({ gap }) => gap);
      expect(Math.min(...gaps)).toBeGreaterThan(20);
      expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(2);
      expect(Math.min(...positions.map(({ top }) => top))).toBeLessThan(positions[0].top - 35);
    }
  });

  test('the hero and chapter anchors follow every pixel while only the words ease through centre', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home');
    await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60000,
    });
    const track = await page.locator(main).evaluate(async (site) => {
      const nodes = [
        '.astrid-brand',
        'h1',
        '.astrid-hero-actions',
        '#generate .j-note',
        '#edit .j-note',
      ].map((s) => site.querySelector(s)!);
      const words = [...site.querySelectorAll('#generate .j-note > *')];
      const stage = site.querySelector('.astrid-editor-stage')!;
      const supported = CSS.supports('animation-timeline: view()') &&
        CSS.supports('animation-range: cover calc(50% - 180px) cover calc(50% + 180px)');
      const sample = () => {
        const editor = stage.getBoundingClientRect();
        return {
          scroll: scrollY,
          words: words.map((el) => el.getBoundingClientRect().top + scrollY),
          chapter: site.getAttribute('data-journey'),
          ink: nodes.map((n) => {
            const b = n.getBoundingClientRect();
            return [b.x, b.y + scrollY, b.width, b.height, Number(getComputedStyle(n).opacity)];
          }),
          editor: [editor.x, editor.y, editor.width, editor.height],
          intact: nodes.every((el) => el.isConnected) && stage.isConnected,
        };
      };
      const samples = [sample()];
      // Cross both chapter thresholds slowly, pause partway and reverse.
      const note = nodes[3].getBoundingClientRect();
      const center = Math.round(note.top + (note.height - innerHeight) / 2);
      for (const y of [
        26, 77, 89, 90, 92, 118, 229, 345, 455, 545, center - 60, center, center + 60,
        1100, center + 60, center, center - 60, 431, 216, 51, 37, 35, 13, 0,
      ]) {
        window.scrollTo({ top: y, behavior: 'instant' });
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        if (Math.abs(scrollY - y) > 1) throw Error('A chapter took over the scroll at ' + y);
        samples.push(sample());
      }
      return { samples, center, supported };
    });
    const first = track.samples[0];
    const positions = (s: typeof first) => [...s.ink.flat(), ...s.editor];
    expect(track.samples.at(-1)?.chapter).toBe('1');
    expect(track.samples.some((sample) => sample.chapter === '2')).toBe(true);
    for (const sample of track.samples) {
      expect(sample.intact).toBe(true);
      const delta = Math.max(
        ...positions(sample).map((value, index) => Math.abs(value - positions(first)[index])),
      );
      expect(delta, 'displacement at scroll position ' + sample.scroll).toBeLessThan(0.75);
      const distance = track.center - sample.scroll;
      const offset = sample.words[0] - first.words[0];
      for (const [i, y] of sample.words.entries()) {
        expect(Math.abs(y - first.words[i] - offset)).toBeLessThan(0.75);
      }
      if (track.supported && Math.abs(distance) === 60) {
        expect(Math.abs(distance + offset)).toBeLessThan(50);
        expect(Math.abs(offset)).toBeLessThan(22);
      } else if (!track.supported || Math.abs(distance) >= 180 || distance === 0) {
        expect(Math.abs(offset)).toBeLessThan(0.75);
      }
    }
    // Both pieces of copy occupy the same vertical flow at the midpoint.
    const middle = track.samples.find((sample) => sample.scroll === 455)!;
    const actions = middle.ink[2],
      chapter = middle.ink[3];
    expect(actions[1] + actions[3] - middle.scroll).toBeGreaterThan(0);
    expect(chapter[1] - middle.scroll).toBeLessThan(900);
    expect(chapter[1]).toBeGreaterThan(actions[1] + actions[3]);
  });
});

test('changing the motion preference settles the example and preserves the conversation', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home#generate');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-revealed', 'true', {
    timeout: 60000,
  });
  await expect(page.locator(main)).toHaveAttribute('data-journey', '2');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '7');
  await expect(page.locator('.j-shot video')).toHaveCount(0);
  await openConversation(page);
  await expect(page.locator(currentReply)).toContainText('Your gallery has 5 stills and 5 vertical clips.');
  const node = await page.locator('.j-thread').elementHandle();
  await page.locator(conversationButton).click();
  await expect(page.locator('.j-messenger')).toHaveAttribute('data-open', 'false');
  expect(
    await page.locator('.j-messenger').evaluate((el) => el.getAnimations({ subtree: true }).length),
  ).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '7');
  await expect(page.locator(conversationButton)).toHaveAttribute('aria-expanded', 'false');
  expect(await node?.evaluate((el) => el.isConnected)).toBe(true);
});

async function expectGridAtWindowBottom(page: Page) {
  // The hero can be taller than the window. Pinning its top on the way
  // into Extend used to move the timeline by as much as a whole screen.
  await expect
    .poll(() =>
      page
        .locator((page.viewportSize()?.width ?? 0) < 1100 ? '.astrid-landing-grid' : '.astrid-showcase')
        .evaluate((grid) =>
          // Desktop reserves a smaller margin on shallow windows.
          Math.abs(grid.getBoundingClientRect().bottom +
            (innerWidth < 1100 ? 0 : parseFloat(getComputedStyle(grid).marginBottom)) - innerHeight),
        ),
    )
    .toBeLessThan(2);
}

test('a display cutout leaves room for the active layer and the project heading', async ({ page }) => {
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
  await page.getByRole('tab', { name: 'Runtime' }).click();
  const last = await box('.j-nodes img');
  expect(last.height).toBeGreaterThan(0);
  expect(last.bottom).toBeLessThan((await box('.j-layer-card')).bottom);
  await go(page, 'edit', 3);
  await expect(page.locator('.j-edit-actors')).toHaveAttribute('data-ready', 'true');
  await expect.poll(async () => (await box('.j-project')).top).toBeGreaterThanOrEqual(50);
  await expect
    .poll(async () => (await box('.astrid-timeline-surface')).top - (await box('.j-project')).bottom)
    .toBeGreaterThan(2);

  await page.setViewportSize({ width: 852, height: 393 });
  // Wait for the director to re-anchor the edit before asking to go Home.
  // WebKit can deliver the resize event after the viewport has changed.
  await expect.poll(async () => Math.abs((await box('#edit')).top)).toBeLessThan(2);
  await expect(root).toHaveAttribute('data-journey', '3');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await expect(root).toHaveAttribute('data-journey', '1');
  expect((await box('.astrid-brand')).left).toBeGreaterThanOrEqual(59);
  await expect(page.locator('.astrid-audience-switch')).toBeHidden();
  expect((await box('.j-page-links a:last-child')).right).toBeLessThanOrEqual(852 - 59);
});

test('a shallow desktop can reach the hero actions and see the entire edit', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 480 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const end = await page
    .locator('.j-intro')
    .evaluate((grid) => (grid as HTMLElement).offsetHeight - innerHeight);
  expect(end).toBeGreaterThan(0);
  await page.evaluate((y) => scrollTo(0, y), end);
  await expectGridAtWindowBottom(page);
  await expect(page.locator('.astrid-hero-actions')).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await go(page, 'extend', 4);
  await expectGridAtWindowBottom(page);
  await expect(page.locator('.j-layer-card')).toBeInViewport({ ratio: 0.99 });
  await go(page, 'generate', 2);
  await expect(page.locator('.astrid-timeline-surface')).toBeInViewport({ ratio: 0.99 });
  await go(page, 'edit', 3);
  await expect(page.locator('.astrid-timeline-surface')).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator('.j-rhythm')).toBeInViewport({ ratio: 0.99 });
  await go(page, 'vision', 5);
  await expect(page.locator('.j-finale-social')).toBeInViewport({ ratio: 0.99 });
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
  await go(page, 'extend', 4);
  await page.getByRole('tab', { name: 'Runtime' }).click();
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

test('a small landscape phone leaves room for the film, Agent and the ComfyUI result', async ({ page }) => {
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
  // Scroll the opening's own track on touch devices and the page on desktop.
  await grid.locator('.j-sheet').scrollIntoViewIfNeeded();
  await expect(grid.locator('.astrid-hero-actions')).toBeInViewport({ ratio: 0.95 });
  await expect(grid.getByRole('button', { name: 'Play', exact: true })).toBeInViewport();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await grid.locator('.astrid-agent-launcher').click();
  await expect.poll(() => panelHeight('.astrid-chat-surface')).toBeGreaterThan(100);
  await go(page, 'extend', 4);
  await expectGridAtWindowBottom(page);
  await page.getByRole('tab', { name: 'Runtime' }).click();
  const result = page.locator(".j-stack[data-layer='0'] .j-layer-card .j-nodes img");
  await expect(result).toBeInViewport({ ratio: 0.99 });
  expect(
    await result.evaluate((el) => {
      const box = el.closest('.j-layer-card')!.getBoundingClientRect();
      const stamp = el.getBoundingClientRect();
      return stamp.top >= box.top && stamp.bottom <= box.bottom;
    }),
  ).toBe(true);
  await go(page, 'tour-start', 1);
});

test('a short landscape hero scrolls naturally and its Agent panels stay sharp', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  const grid = page.locator('.astrid-landing-grid');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-revealed', 'true', {
    timeout: 60000,
  });
  const agent = grid.locator('.astrid-agent-launcher');
  // The tall opening has its own reading surface inside the fixed deck.
  await page.locator('.j-track').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(agent).toBeInViewport();
  await agent.click();
  await expect(page.locator(main)).toHaveAttribute('data-audience', 'agent');
  const height = await grid.evaluate((el) => (el as HTMLElement).offsetHeight);
  expect(height).toBeGreaterThan(390);
  await expect.poll(() => page.locator('.j-track').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await expect(page.locator('.astrid-editor-stage')).toBeInViewport();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expectGridAtWindowBottom(page);
  await go(page, 'extend', 4);
  await expectGridAtWindowBottom(page);
  // Extend paints the Agent layer over the opening's hidden chat surface.
  // Check the visible layer and keep checking that both boxes line up.
  await expect(page.locator('.j-agent')).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator('.j-agent')).toHaveCSS('opacity', '1');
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
  await go(page, 'edit', 3);
  await expect(page.locator('.astrid-timeline-surface')).toHaveCSS('filter', 'none');
  await expect(page.locator('.j-stage')).toBeInViewport({ ratio: 0.99 });
});

test('one thread rewinds future prompts and unread totals through reversals and rotations', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const header = page.locator(conversationButton);
  const unread = page.locator('.j-unread');
  const thread = page.locator('.j-thread');
  const original = await thread.elementHandle();
  await go(page, 'extend', 4);
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await expect(thread).toHaveAttribute('inert');
  await expect(unread).toHaveText('2');
  await expect(header).toHaveAttribute('aria-description', '2 unread messages');
  await page.locator('#example-0').click();
  await expect(unread).toHaveText('2');
  await page.locator('#example-2').click();
  await expect(unread).toHaveText('3');
  await openConversation(page);
  await expect(unread).toHaveCount(0);
  await expect(page.locator(currentPrompt)).toContainText('Mark the downbeats');
  const minimize = async () => {
    await header.click();
    await expect(header).toHaveAttribute('aria-expanded', 'false');
  };
  await minimize();
  await go(page, 'generate', 2);
  await expect(unread).toHaveText('1');
  await go(page, 'edit', 3);
  await expect(unread).toHaveText('2');
  await go(page, 'generate', 2);
  await expect(unread).toHaveText('1');
  await openConversation(page);
  await expect(page.locator(currentReply)).toContainText('Your gallery has 5 stills and 5 vertical clips.');
  const requests = page.locator('.j-exchange .j-prompt');
  await expect(requests).toHaveCount(2);
  await expect(thread).not.toContainText('Slow the last two lake shots');
  await expect(thread).not.toContainText('Mark the downbeats');
  await go(page, 'edit', 3);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator(currentReply)).toBeInViewport({ ratio: 0.99 });
  await minimize();
  await page.setViewportSize({ width: 1440, height: 900 });
  // Wait for the desktop anchor to take over from the phone's chapter
  // deck before asking the document to scroll to the next chapter.
  await expect(page.locator(main)).not.toHaveAttribute('data-chapter-deck');
  await expect.poll(() => page.locator('#edit').evaluate((el) =>
    Math.abs(el.getBoundingClientRect().top))).toBeLessThan(1.5);
  // WebKit can report the new viewport one frame before its svh units
  // update. Let the director confirm the restored anchor on the next paint.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await go(page, 'extend', 4);
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expect(page.locator('.j-unread')).toHaveCount(0);
  await go(page, 'edit', 3);
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await openConversation(page);
  // The hero cleared the earlier trip. A direct jump to Edit includes
  // only the opening and the edit the viewer is looking at.
  await expect(requests).toHaveCount(2);
  await expect(requests.last()).toContainText('Slow the last two lake shots');
  await expect(thread).not.toContainText('Minimax H3');
  expect(await original?.evaluate((el) => el.isConnected)).toBe(true);
});

test('the opening inbox only counts its own message, even after several chapter visits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const button = page.locator('[data-astrid-agent-launcher]');
  const history = page.getByRole('button', { name: 'All messages' });
  const suggestion = page.getByRole('link', { name: 'Animate this lake with Minimax H3.' });
  const unread = page.locator('.j-unread');
  const log = page.locator('.j-thread');
  await expect(unread).toHaveText('1');
  for (const [section, name] of [
    [4, 'extend'],
    [2, 'generate'],
    [3, 'edit'],
    [2, 'generate'],
    [4, 'extend'],
    [2, 'generate'],
  ] as const) {
    await go(page, name, section);
  }
  await expect(page.locator('.j-unread')).toHaveText('2');
  const latest = 'Use Minimax H3 to ripple the water';
  await expect(log).toContainText(latest);
  await page.getByRole('link', { name: /Previous chapter/ }).tap();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expect(unread).toBeVisible();
  await expect(unread).toHaveText('1');
  await expect(button).toHaveAttribute('aria-description', '1 unread message');
  await button.tap();
  await expect(page.locator(main)).toHaveAttribute('data-audience', 'agent');
  await expect(suggestion).toBeInViewport();
  await expect(log).not.toHaveAttribute('inert');
  await expect(log.locator('.j-exchange')).toHaveCount(1);
  await expect(log).not.toContainText(latest);
  await expect(history).toHaveCount(0);
  await page.locator('.astrid-minimize').tap();
  await expect(unread).toHaveCount(0);
  await go(page, 'generate', 2);
  await expect(page.locator('.j-unread')).toHaveText('1');
  await openConversation(page);
  await expect(log).toContainText(latest);
  await expect(page.locator('.j-unread')).toHaveCount(0);
  await page.getByRole('link', { name: /Previous chapter/ }).tap();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expect(unread).toHaveCount(0);
  await button.tap();
  await expect(suggestion).toBeInViewport();
  await expect(history).toHaveCount(0);
});

test('enlarged phone text keeps the conversation, picture and navigation reachable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home#edit');
  const root = page.locator(main);
  const edit = page.locator('#edit');
  const pane = edit.locator('.j-copy');
  await expect(root).toHaveAttribute('data-journey', '3', { timeout: 60000 });
  await expect(root).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  await expect(pane).not.toHaveAttribute('tabindex', '0');
  await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));
  await expect(pane).toHaveAttribute('tabindex', '0');
  await expect(edit.locator('h2')).toBeInViewport({ ratio: 0.99 });
  const start = await page.evaluate(() => window.scrollY);
  await pane.focus();
  await page.keyboard.press('End');
  await expect(edit.locator('.j-deck')).toBeInViewport({ ratio: 0.99 });
  expect(await pane.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThan(2);
  await expect(page.locator('.j-stage')).toBeInViewport({ ratio: 0.99 });
  const button = page.locator(conversationButton);
  await button.press('Enter');
  const thread = page.locator('.j-thread');
  await expect(thread).toBeVisible();
  expect(await thread.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2);
  await thread.focus();
  await page.keyboard.press('Home');
  await expect.poll(() => thread.evaluate((el) => el.scrollTop)).toBeLessThan(2);
  await page.keyboard.press('End');
  await expect
    .poll(() => thread.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
    .toBeLessThan(2);
  await expect(page.getByRole('link', { name: /Next chapter/ })).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(root).toHaveAttribute('data-journey', '3');
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - start)).toBeLessThan(2);
  await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
  await expect(pane).not.toHaveAttribute('tabindex', '0');
  await expect(edit.locator('h2')).toBeInViewport({ ratio: 0.99 });
});

test.describe('phone conversation scrolling', () => {
  // Playwright's mobile WebKit driver cannot send wheel input. Use the same
  // phone layout with a native wheel on all engines.
  test.use({ isMobile: false, viewport: { width: 390, height: 844 } });

  test('keeps gestures inside short and overflowing threads and anchors the latest reply', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/home#extend');
    await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
    await openConversation(page);
    const thread = page.locator('.j-thread');
    const start = await page.evaluate(() => scrollY);
    const inset = () =>
      thread.evaluate((el) => {
        const last = el.querySelector('.j-exchange:last-child .j-bubble')!;
        return el.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom;
      });
    const wheel = async (target: string, delta: number) => {
      await page.locator(target).hover();
      await page.mouse.wheel(0, delta);
      // Wheel dispatch returns before the browser applies a native scroll.
      await page.waitForTimeout(150);
      expect(await page.evaluate(() => scrollY)).toBe(start);
      await expect(page.locator(main)).toHaveAttribute('data-journey', '4');
    };
    expect(await thread.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThan(2);
    const gap = await inset();
    expect(gap).toBeGreaterThan(0);
    await wheel('.j-thread', 600);
    await wheel(conversationButton, -600);
    // The expanded messenger sits above the tabs at this width.
    await page.locator(conversationButton).click();
    await page.locator('#example-1').click();
    await page.locator('#example-2').click();
    await openConversation(page);
    await expect.poll(() => thread.evaluate((el) => el.scrollTop)).toBeGreaterThan(32);
    await expect.poll(async () => Math.abs((await inset()) - gap)).toBeLessThan(1);
    await wheel('.j-thread', 600);
    await wheel('.j-thread', -600);
    await expect(thread).toHaveAttribute('data-reading-history');
    await wheel('.j-thread', -600);
    await wheel('.j-thread', 600);
    await expect(thread).not.toHaveAttribute('data-reading-history');
  });
});

test.describe('reading chat with a pointing device', () => {
  // Synthetic hover after touch is deliberately ignored on touch-only
  // devices. Exercise a real hover at the narrow layout with a mouse.
  test.use({ hasTouch: false, isMobile: false });

  test('crossing the previous bottom leaves later replies unread until they are seen', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/home#extend');
    await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
    await page.locator('#example-1').click();
    await page.locator('#example-2').click();
    await openConversation(page);
    const thread = page.locator('.j-thread');
    const header = page.locator(conversationButton);
    await expect.poll(() => thread.evaluate((el) => el.scrollTop)).toBeGreaterThan(32);
    await thread.hover();
    const oldBottom = await thread.evaluate((el) => {
      const top = el.scrollTop;
      el.scrollTop = 0;
      return top;
    });
    await expect(thread).toHaveAttribute('data-reading-history');
    // Advance inside this chapter without taking the pointer off the log.
    await page.locator('#example-3').evaluate((tab: HTMLElement) => tab.click());
    await page.locator('#example-4').evaluate((tab: HTMLElement) => tab.click());
    await expect(header).toHaveAttribute('aria-description', '2 unread messages');
    const remaining = await thread.evaluate(async (el, y) => {
      el.scrollTop = y;
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return el.scrollHeight - el.clientHeight - el.scrollTop;
    }, oldBottom);
    expect(remaining).toBeGreaterThan(32);
    await expect(thread).toHaveAttribute('data-reading-history');
    await expect(header).toHaveAttribute('aria-description', '2 unread messages');
    await thread.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(thread).not.toHaveAttribute('data-reading-history');
    await expect(header).not.toHaveAttribute('aria-description');
    await header.click();
    await expect(page.locator('.j-unread')).toHaveCount(0);
  });

  test('reading earlier messages keeps scrollback still as the example changes', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/home#extend');
    await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
    await page.locator('#example-1').click();
    await page.locator('#example-0').click();
    await openConversation(page);
    await page.locator('#example-2').evaluate((tab: HTMLElement) => tab.click());
    const thread = page.locator('.j-thread');
    await expect.poll(() => thread.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
    await thread.hover();
    await thread.evaluate((el) => (el.scrollTop = 5));
    await expect(thread).toHaveAttribute('data-reading-history');
    const first = page.locator('.j-exchange').first();
    const before = await first.boundingBox();
    await page.locator('#example-3').evaluate((tab: HTMLElement) => tab.click());
    await expect(thread).toHaveAttribute('data-reading-history');
    expect(Math.abs((await first.boundingBox())!.y - before!.y)).toBeLessThan(1.5);
    await page.mouse.move(2, 2);
    await expect(thread).not.toHaveAttribute('data-reading-history');
    const remaining = () => thread.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
    await expect.poll(remaining).toBeLessThan(2);
    await go(page, 'generate', 2);
    await expect(thread.locator('.j-exchange')).toHaveCount(2);
    await expect(thread.locator('.j-exchange:last-child')).toHaveAttribute('data-current', 'true');
    await expect.poll(remaining).toBeLessThan(2);
    await expect(page.locator(currentPrompt)).toBeInViewport({ ratio: 0.99 });
    await expect(page.locator(currentReply)).toBeInViewport({ ratio: 0.99 });
  });
});

test('a tab hidden during rotation keeps its edit and open conversation', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  await go(page, 'edit', 3);
  const root = page.locator(main);
  const edit = page.locator('#edit');
  await openConversation(page);
  await expect(root).toHaveAttribute('data-journey-step', '6');
  const turn = await page.locator(currentReply).elementHandle();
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
  await expect(root).toHaveAttribute('data-journey', '3');
  await expect(root).toHaveAttribute('data-journey-step', '6');
  await expect(page.locator(conversationButton)).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator(currentReply)).toBeInViewport({ ratio: 0.99 });
  expect(await turn?.evaluate((el) => el.isConnected)).toBe(true);
});

test('a settled edit and all five sources fit after rotating the phone both ways', async ({ page }) => {
  const upright = { width: 390, height: 844 };
  await page.setViewportSize(upright);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home?experience=agent#edit');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const root = page.locator(main);

  await expect(root).toHaveAttribute('data-journey', '3');
  const step = await root.getAttribute('data-journey-step');
  expect(step).toBe('6');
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
          // Extending the last lake shot fills the score exactly.
          const expected = music.right;
          const end = el.getBoundingClientRect().right;
          const room = timeline.getBoundingClientRect().right - music.right;
          return room >= 0 && room < 12 && Math.abs(end - expected) < 1;
        }),
      )
      .toBe(true);
    await expect(root).toHaveAttribute('data-journey', '3');
    await expect(root).toHaveAttribute('data-journey-step', step!);
    await expect(page.locator(conversationButton)).toHaveAttribute(
      'aria-expanded',
      String(viewport.width >= 1100),
    );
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
    for (const name of ['Read the full vision', 'Check out the live demo']) {
      await expect(vision.getByRole('link', { name })).toBeInViewport({ ratio: 1 });
    }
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
  await page.getByRole('tab', { name: 'Panels' }).click();
  const before = await page.evaluate(() => scrollY);
  await page.keyboard.press('PageDown');
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before + 300);
  await expect(page).toHaveURL(/#extend$/);
});

test('the first animated reply leaves chapter navigation responsive to touch', async ({ page, hasTouch }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home#generate');
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  // A nested activity animation once allowed timers to keep running but
  // stopped frame delivery and input. Exercise the real pointer path.
  const next = page.getByRole('link', { name: /Next chapter/ });
  if (hasTouch) await next.tap({ timeout: 8000 });
  else await next.click({ timeout: 8000 });
  await expect(page).toHaveURL(/#edit$/);
  await expect(page.locator(main)).toHaveAttribute('data-journey', '3');
  await expect(page.locator('.j-edit')).toBeInViewport();
});

test.describe('phone chapter links', () => {
  test.use({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    contextOptions: { reducedMotion: 'no-preference' },
    timezoneId: 'UTC',
  });

  test('a quick reversal reaches the previous chapter while the panels are moving', async ({ page }) => {
    await fixJourneyTime(page);
    await page.goto('/home#generate');
    const site = page.locator(main);
    await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
    // Reuse the same finger positions. Locator.tap would wait for a moving
    // link or an obstructing view transition and miss the dropped tap.
    const center = async (label: RegExp) => {
      const box = (await page.getByRole('link', { name: label }).boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    const up = await center(/Previous chapter/);
    const down = await center(/Next chapter/);
    const tap = async ({ x, y }: typeof up, chapter: number) => {
      await page.touchscreen.tap(x, y);
      await expect(site).toHaveAttribute('data-journey', String(chapter), { timeout: 8_000 });
    };
    await tap(up, 1);
    await tap(down, 2);
    await tap(up, 1);
    await tap(down, 2);
    await tap(down, 3);
    await tap(down, 4);
    await tap(up, 3);
    await tap(up, 2);
    await expect(page).toHaveURL(/#generate$/);
  });
});

test('the chapter arrows stay tappable while the overlay is open and closed', async ({ page, hasTouch }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home#extend');
  const site = page.locator(main);
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
  const header = page.locator(conversationButton);
  const up = page.getByRole('link', { name: /Previous chapter/ });
  const down = page.getByRole('link', { name: /Next chapter/ });
  const press = (target: typeof header) =>
    hasTouch ? target.tap({ timeout: 8000 }) : target.click({ timeout: 8000 });
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  const position = await down.boundingBox();
  await press(header);
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  await press(up);
  await expect(site).toHaveAttribute('data-journey', '3');
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  await expect(site).toHaveAttribute('data-journey-settled', 'true');
  await page.setViewportSize({ width: 844, height: 390 });
  await press(down);
  await expect(page).toHaveURL(/#extend$/);
  await expect(site).toHaveAttribute('data-journey', '4');
  await page.locator('#example-2').click({ timeout: 8000 });
  await expect(page.locator('#example-2')).toHaveAttribute('aria-selected', 'true');
  await press(header);
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => Math.abs((await down.boundingBox())!.y - position!.y)).toBeLessThan(1.5);
  await expect(up).toHaveAttribute('href', '#edit');
  await press(up);
  await expect(page).toHaveURL(/#edit$/);
  await expect(site).toHaveAttribute('data-journey', '3');
  await expect(header).toHaveAttribute('aria-expanded', 'false');
});

test('chapter links return to the page visible after a free scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const home = '/home?experience=agent&ref=history';
  await page.goto(home + '#generate');
  const here = async (id: string, section: number) => {
    await expect(page).toHaveURL(home + '#' + id);
    await expect(page.locator(main)).toHaveAttribute('data-journey', String(section));
  };
  await here('generate', 2);
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  const next = page.getByRole('link', { name: /Next chapter/ });
  // After Forward, use real input to interrupt the browser's snap correction.
  // A scripted scroll during those frames looks just like a stale snap.
  for (const stale of ['generate', 'extend']) {
    const before = await page.evaluate(() => {
      history.replaceState({ ...history.state, marker: 'retained' }, '');
      return history.length;
    });
    await go(page, 'edit', 3, stale === 'generate' ? 'scroll' : 'PageUp');
    await expect(page).toHaveURL(home + '#' + stale);
    expect(await page.evaluate(() => history.length)).toBe(before);
    if (stale === 'generate') await next.click();
    else await next.press('Enter');
    await here('extend', 4);
    expect(await page.evaluate(() => history.length)).toBe(before + 1);
    await page.goBack();
    await here('edit', 3);
    expect(await page.evaluate(() => history.state)).toMatchObject({ marker: 'retained' });
    await page.goForward();
    await here('extend', 4);
  }
  await go(page, 'edit', 3, 'PageUp');
  await go(page, 'generate', 2, 'PageUp');
  await page.getByRole('link', { name: /Previous chapter/ }).click();
  await here('tour-start', 1);
  await page.goBack();
  await here('generate', 2);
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
    location.hash = 'generate';
  });
  await expect(page.locator(main)).toHaveAttribute('data-journey', '2');
  await page.goBack();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await page.goForward();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '2');
});

test('the story follows the score without a transport or a soundtrack download', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const audio: string[] = [];
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/astrid/journey/light-study.mp3') audio.push(req.url());
  });
  await page.goto('/home#extend');
  const site = page.locator(main);
  await expect(site).toHaveAttribute('data-journey', '4');
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  const track = page.locator('[data-action-id="music"]');
  const flags = () => track.evaluate((el) => getComputedStyle(el, '::before').visibility);
  await expect.poll(flags).toBe('hidden');
  await layers(page).getByRole('tab', { name: 'Agent' }).click();
  await expectLayer(page, 1);
  await expect(page.locator('.j-layer-scene .j-color-swatch')).toHaveCount(5);
  await expect(page.locator('#j-example-result')).toContainText('Color picker');
  await expect.poll(flags).toBe('hidden');
  await layers(page).getByRole('tab', { name: 'Timeline' }).click();
  await expectLayer(page, 2);
  await expect(page.locator('.j-strip i')).toHaveCount(3);
  await expect.poll(flags).toBe('visible');
  await go(page, 'generate', 2);
  await go(page, 'edit', 3);
  await expect.poll(flags).toBe('visible');
  await openConversation(page);
  await expect(page.locator('.j-thread')).toHaveAttribute('role', 'log');
  await expect(
    page.locator('.j-story, .j-messenger-track').locator('summary,audio,.j-controls,.j-score'),
  ).toHaveCount(0);
  await expect(page.locator('.j-story')).not.toContainText(
    /Replay|Pause|Transcript|Scripted demo|Simulated result/,
  );
  await expect(page.locator('.j-history')).toHaveCount(0);
  await expect(page.locator('.j-edit')).toHaveAttribute('data-edit', '6');
  await expect(page.locator('.j-caption')).toHaveCount(0);
  expect(audio).toEqual([]);
});

test('the hero editing callout and cable leave the launcher clear on tablets', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  await page.evaluate(() => document.fonts.ready);
  const icon = page.locator('[data-astrid-agent-launcher]');
  const note = page.locator('article[data-callout="timeline"]');
  for (const [width, height] of [
    [820, 1180],
    [1024, 768],
    [844, 390],
    [641, 600],
  ]) {
    await page.setViewportSize({ width, height });
    // Wait for the responsive layout to settle before bringing the launcher
    // into the short landscape viewport. WebKit can still have the old box
    // on the first frame after setViewportSize.
    await icon.scrollIntoViewIfNeeded();
    await expect(note).toBeVisible();
    await expect
      .poll(
        () =>
          icon.evaluate((el) => {
            const b = el.getBoundingClientRect();
            const c = document.querySelector('article[data-callout="timeline"]')!.getBoundingClientRect();
            const line = document.querySelector<SVGPathElement>('path[data-callout="timeline"]')!;
            const models = document.querySelector('article[data-callout="models"]')!.getBoundingClientRect();
            const cable = document.querySelector<SVGPathElement>('path[data-callout="models"]')!;
            const origin = cable.getPointAtLength(0).matrixTransform(cable.getScreenCTM()!);
            const pin = document.querySelector('.astrid-callout-dot-end[data-callout="models"]')!.getBoundingClientRect();
            const gutter = document.querySelector('.astrid-timeline-surface [data-track-label]')!.parentElement!.getBoundingClientRect();
            if (Math.abs(models.left - (gutter.left + gutter.width / 2)) > 2
              || Math.abs(origin.x - models.right) > 1
              || Math.abs(origin.y - models.top - models.height / 2) > 1
              || Math.abs(pin.left + pin.width / 2 - b.left) > 2
              || Math.abs(pin.top + pin.height / 2 - (b.top + b.height / 2)) > 2)
              return -1;
            if (!el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)))
              return -1;
            const clip = document.querySelector('.clip-action[data-clip-id="light-study-02"]')!.getBoundingClientRect();
            const start = line.getPointAtLength(0).matrixTransform(line.getScreenCTM()!);
            const end = line.getPointAtLength(line.getTotalLength()).matrixTransform(line.getScreenCTM()!);
            if (Math.abs(start.x - c.left) > 2 || Math.abs(end.y - clip.top) > 2) return -1;
            return Math.min(c.left - models.right, b.top - c.bottom, clip.top - c.bottom, line.getTotalLength());
          }),
        { message: width + ' × ' + height },
      )
      .toBeGreaterThan(7.5);
  }
  await icon.click();
  await expect(page.locator(main)).toHaveAttribute('data-audience', 'agent');
});

test('a tall desktop keeps the selected tool on both sides of the next chapter', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1440 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home#extend');
  await expect(page.locator(main)).toHaveAttribute('data-journey', '4', { timeout: 60000 });
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  await layers(page).getByRole('tab', { name: 'Agent' }).click();
  await expectLayer(page, 1);
  await go(page, 'generate', 2);
  // The tabs live on the editor surface and leave with it. The selected
  // tool stays in the conversation and returns with the same layer.
  await expect(layers(page)).toHaveCount(0);
  await expect(page.locator('.j-thread')).toContainText('Saved Color picker');
  await go(page, 'extend', 4);
  await expectLayer(page, 1);
  await expect(page.locator('.j-stack')).toHaveAttribute('data-layer', '1');
  await expect(page.locator(currentPrompt)).toContainText('Save a tool that finds a shot’s colors.');
  await expect(page.locator('.j-thread')).not.toContainText('Mark the downbeats');
});

test('the first arrow stays put and keyboard Back finds the opening even with a stale hash', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const next = page.getByRole('link', { name: /Next chapter/ });
  await expect(next).toHaveAttribute('href', '#generate');
  await expect(next).toBeInViewport({ ratio: 0.99 });
  const previous = page.getByRole('link', { name: /Previous chapter/ });
  await expect(previous).toBeVisible();
  await expect(previous).toBeDisabled();
  await expect(previous).not.toHaveAttribute('href');
  const button = await next.elementHandle();
  const first = (await next.boundingBox())!;
  const demo = (await page.locator('.j-sheet .astrid-button').boundingBox())!;
  expect(844 - Math.max(demo.y + demo.height, first.y + first.height)).toBeGreaterThanOrEqual(20);
  expect(Math.abs(demo.y + demo.height / 2 - (first.y + first.height / 2))).toBeLessThan(1.5);
  await next.press('Enter');
  await expect(page.locator(main)).toHaveAttribute('data-journey', '2');
  await expect(page).toHaveURL(/#generate$/);
  await expect(next).toHaveAttribute('href', '#edit');
  expect(await button!.evaluate((el) => el.isConnected)).toBe(true);
  const after = (await next.boundingBox())!;
  expect(Math.hypot(first.x - after.x, first.y - after.y)).toBeLessThan(1.5);
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expect(page).toHaveURL(/#generate$/);
  await next.press('Enter');
  await expect(page.locator(main)).toHaveAttribute('data-journey', '2');
  await page.goBack();
  await expect(page.locator(main)).toHaveAttribute('data-journey', '1');
  await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(1);
});

test('bringing a phone control into view keeps the example in place', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home#extend');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  await expect(layers(page).getByRole('tab')).toHaveText(layerNames);
  const shifts = await page.evaluate(() => {
    const controls = [...document.querySelectorAll('.j-layer-button, .j-chat-heading, .j-page-links a')];
    // Model the scroll assistance used by keyboard and touch clients.
    return controls.flatMap((item) => {
      const name = item.getAttribute('aria-label') ?? item.textContent;
      const start = scrollY;
      return (['start', 'end', 'center', 'nearest'] as const).map((block) => {
        item.scrollIntoView({ block, behavior: 'instant' });
        const distance = Math.abs(scrollY - start);
        scrollTo({ top: start, behavior: 'instant' });
        return { name, block, distance };
      });
    });
  });
  expect(shifts.filter(({ block, distance }) => distance > (block === 'nearest' ? 1 : 9))).toEqual([]);
  await layers(page).getByRole('tab', { name: 'Panels' }).click();
  await expectLayer(page, 3);
  await expect(page.locator(main)).toHaveAttribute('data-journey', '4');
});

test('a pinned Runtime reconnects the workflow and loops without advancing or resending', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home#extend');
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
  await layers(page).getByRole('tab', { name: 'Panels' }).tap();
  await expectLayer(page, 3);
  await layers(page).getByRole('tab', { name: 'Runtime' }).tap();
  await expectLayer(page, 0);
  const stack = page.locator('.j-stack[data-runtime="repeat"]');
  const graph = stack.locator('.j-graph');
  const job = stack.locator('.j-job');
  const sent = page.locator('.j-thread .j-prompt');
  await expect(graph).toHaveCSS('visibility', 'visible');
  const count = await sent.count();
  const original = await graph.elementHandle();
  // The receiving sockets must stay solid and stationary as the
  // line draws. A five-pixel dot can't afford a fractional hop.
  const sockets = () => graph.evaluate(node => ['.j-ratio', '.j-decode'].map((selector, i) => {
    const style = getComputedStyle(node.querySelector(selector)!, i ? '::before' : '::after');
    return [style.animationName, style.scale, style.backgroundColor];
  }));
  const ports = await sockets();
  expect(ports.every(([name, scale]) => name === 'none' && scale === 'none')).toBe(true);
  expect(ports[0][2]).toBe(ports[1][2]);
  await expect(stack.locator('.j-ratio-cable')).toHaveCSS('stroke-dashoffset', '0px', { timeout: 5500 });
  expect(await sockets()).toEqual(ports);
  await expect(graph).toHaveCSS('visibility', 'hidden', { timeout: 5500 });
  await expect(job).toContainText('Wan2GP');
  await expect(stack.locator('.j-manifest')).toContainText('Minimax H3');
  await expect(stack.locator('.j-runtime')).not.toContainText('Cloud');
  await expect(stack.locator('.j-runtime-model')).toHaveCSS('visibility', 'hidden');
  await expect.poll(() => original!.evaluate(el => el.isConnected), { timeout: 10000 }).toBe(false);
  await expect(graph).toHaveCSS('visibility', 'visible');
  await expect(stack.locator('.j-runtime-model')).toHaveCSS('visibility', 'visible');
  await expect(sent).toHaveCount(count);
  await expectLayer(page, 0);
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
        const view = canvas.closest('.j-layer-view');
        if (view && args[0] === 'webgl2' && !context) view.dataset.noWebgl = 'true';
        return context;
      },
    });
  });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-revealed', 'true', {
    timeout: 60_000,
  });
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  expect(sceneFiles).toHaveLength(0);
  await go(page, 'extend', 4, 'fragment');
  // The tabs move with the editor. Wait until it has folded into place
  // so activating Panels doesn't scroll the opening back into view.
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true');
  await layers(page).getByRole('tab', { name: 'Panels' }).click();
  await expectLayer(page, 3);
  const view = page.locator('.j-layer-view');
  await expect
    .poll(
      () =>
        view.evaluate((el) => {
          const canvas = el.querySelector('canvas');
          const still = el.querySelector('svg');
          if (!still || still.querySelectorAll('image').length !== 5) return false;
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
  await go(page, 'edit', 3, 'fragment');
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
        const view = canvas.closest('.j-layer-view');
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
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
  await layers(page).getByRole('tab', { name: 'Panels' }).click();
  await expectLayer(page, 3);
  const view = page.locator('.j-layer-view');
  await expect(view).toHaveAttribute('data-graphics-blocked', 'true');
  await expect(view.locator('canvas')).toHaveCount(0);
  await expect(view.locator('svg')).toHaveCSS('opacity', '1');
  await expect(view.locator('svg image')).toHaveCount(5);
  // Follow the chapter links throughout this visit. With the original
  // #extend still in the URL, WebKit can restore it over a scripted jump
  // immediately after the tab receives focus.
  await go(page, 'generate', 2, 'fragment');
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
  await go(page, 'edit', 3, 'fragment');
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
  const originals = shots.locator('img');
  await expect(shots).toHaveCount(5, { timeout: 60000 });
  await expect.poll(() => blocked.size).toBe(10);
  await expect.poll(() => waiting).toBe(true);
  // There must be a different decodable landscape behind each missing
  // image. Check the real fallback bytes, including the timeline's row.
  await expect(shots.locator('img:visible')).toHaveCount(0);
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

  await go(page, 'edit', 3, 'fragment');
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
  await go(page, 'generate', 2, 'fragment');
  await expect.poll(loaded).toBe(9);
  await expect(shots.locator('img[hidden][src$="lake-02-wide.webp?retry=1"]')).toHaveCount(1);

  await go(page, 'edit', 3, 'fragment');
  await page.unroute(stills);
  await go(page, 'generate', 2, 'fragment');
  await expect.poll(loaded).toBe(10);
  await expect(shots.locator('img[src$="?retry=1"]')).toHaveCount(9);
  await expect(shots.locator('img[src$="lake-02-wide.webp?retry=2"]')).toHaveCount(1);
});

test('the divider follows the paper and the next arrow stays pinned through both turns', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const result = await page.evaluate(async () => {
    await document.fonts.ready;
    const site = document.querySelector<HTMLElement>('.astrid-public-site')!;
    const grid = site.querySelector('.astrid-landing-grid')!;
    const ink = Array.from(site.querySelectorAll('.j-sheet, .j-note'));
    const rule = site.querySelector('.j-page-rule')!;
    const arrow = site.querySelector<HTMLAnchorElement>('.j-page-links a:last-child')!;
    const previous = site.querySelector<HTMLAnchorElement>('.j-page-links a:first-of-type')!;
    const openingEdge = rule.getBoundingClientRect().top;
    const chapterEdge = site.querySelector('#generate .j-note')!.getBoundingClientRect().top;
    const pin = arrow.getBoundingClientRect();
    let drift = 0,
      uncovered = 0,
      overlap = 0;
    const chapters = [];
    const sample = () => {
      const paper = getComputedStyle(grid, '::after');
      const edge = rule.getBoundingClientRect().top;
      const bottom = grid.getBoundingClientRect().bottom;
      const button = arrow.getBoundingClientRect();
      if (paper.opacity !== '1' || paper.visibility === 'hidden' || paper.display === 'none')
        throw Error('The paper disappeared');
      drift = Math.max(
        drift,
        Math.abs(bottom - parseFloat(paper.height) - edge),
        openingEdge - edge,
        edge - chapterEdge,
        Math.abs(button.left - pin.left),
        Math.abs(button.top - pin.top),
      );
      // The visible parts of both groups of type must fill one sheet.
      // An incoming paragraph should never collide with the previous one.
      const pieces = ink
        .filter((el) => getComputedStyle(el).visibility === 'visible')
        .map((el) => el.getBoundingClientRect())
        .filter((box) => box.bottom > edge && box.top < bottom)
        .sort((a, b) => a.top - b.top);
      let cursor = edge;
      for (const box of pieces) {
        overlap = Math.max(overlap, cursor - Math.max(box.top, edge));
        uncovered = Math.max(uncovered, box.top - cursor);
        cursor = Math.max(cursor, box.bottom);
      }
      uncovered = Math.max(uncovered, bottom - cursor);
    };
    sample();
    // Mobile chapters occupy the same viewport. Follow their actual
    // controls, then repeat with each turn interrupted before it ends.
    const route = [arrow, arrow, previous, previous];
    for (const [i, target] of [...route, ...route].entries()) {
      const duration = i >= route.length && i < route.length * 2 - 1 ? 155 : 1050;
      target.click();
      const start = performance.now();
      // On a busy WebKit compositor the first callback alone can consume
      // the sample window. Inspect both frames even in that case.
      let frames = 0;
      do {
        await new Promise(requestAnimationFrame);
        sample();
        frames++;
      } while (frames < 2 || performance.now() - start < duration);
      chapters.push(site.dataset.journey);
    }
    return {
      connected: arrow.isConnected && rule.isConnected,
      drift, uncovered, overlap, chapters,
      gained: chapterEdge - openingEdge,
    };
  });
  expect(result.connected).toBe(true);
  expect(result.gained).toBeGreaterThan(20);
  expect(result.chapters).toEqual(['2', '3', '2', '1', '2', '3', '2', '1']);
  expect(result.drift).toBeLessThan(1.5);
  expect(result.uncovered).toBeLessThan(2);
  expect(result.overlap).toBeLessThan(2);
});

test('the example, the floating conversation and the chapter note share a steady mobile layout', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home#generate', { waitUntil: 'domcontentloaded' });
  const site = page.locator(main);
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);

  const editor = await page.locator('[data-astrid-editor-root]').elementHandle();
  const next = page.getByRole('link', { name: /Next chapter/ });
  const previous = page.getByRole('link', { name: /Previous chapter/ });
  const verify = async (id: string) => {
    const anchor = page.locator('#' + id);
    await expect(page.locator('.j-note:visible')).toHaveCount(1);
    await expect(anchor.locator('h2')).toBeInViewport({ ratio: 0.99 });
    await expect(page.locator(conversationButton)).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator(conversationButton)).toBeInViewport({ ratio: 0.99 });
    await expect(next).toBeInViewport({ ratio: 0.99 });
    const result = await anchor.evaluate((chapter) => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const bounds = (selector: string) => chapter.querySelector(selector)!.getBoundingClientRect();
      const stage = rect('.j-stage'),
        bar = rect('.j-page-rule'),
        icon = rect('.j-chat-heading'),
        example = rect(chapter.id === 'extend' ? '.j-runtime' : '.astrid-timeline-surface'),
        title = bounds('h2'),
        description = bounds('.j-deck');
      const detail = rect(
        chapter.id === 'extend' ? '.j-layer-card' : chapter.id === 'generate' ? '.j-lakes' : '.j-project',
      );
      const lower = chapter.id === 'extend' ? rect('.j-layer-list') : example;
      return {
        order: [
          detail.top,
          detail.top - stage.top,
          lower.top - detail.bottom,
          icon.top - detail.bottom,
          Math.min(example.bottom, icon.bottom) - Math.max(example.top, icon.top) - 8,
          Math.min(example.right, icon.right) - Math.max(example.left, icon.left) - 8,
          bar.top - icon.bottom - 6,
          title.top - bar.bottom,
          description.top - title.bottom,
          rect('.j-page-links a:last-child').top - description.bottom,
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
  await expect(page.locator('#edit .j-note')).toBeHidden();
  // A partial gesture does not change the pinned page or expose controls
  // for a chapter the real editor has not yet reached.
  await page
    .locator('#edit')
    .evaluate((el) =>
      scrollTo({ top: scrollY + el.getBoundingClientRect().top - innerHeight * 0.67, behavior: 'instant' }),
    );
  await expect(site).toHaveAttribute('data-journey', '2');
  const held = await verify('generate');
  expect(held.line).toBe(still.line);
  expect(held.button).toBe(still.button);
  expect(held.stage).toBe(still.stage);
  await next.click();
  await expect(site).toHaveAttribute('data-journey', '3');
  await expect(page.locator('[data-journey-timeline]')).toHaveAttribute('data-journey-timeline', '3');
  const edited = await verify('edit');
  expect(edited.line).toBe(still.line);
  expect(edited.button).toBe(still.button);
  expect(edited.stage).toBe(still.stage);
  await next.click();
  await expect(site).toHaveAttribute('data-journey', '4');
  const initial = await verify('extend');
  expect(initial.button).toBe(still.button);
  expect(initial.line).toBe(still.line);
  const stack = page.locator('.j-stack');
  const parked = await stack.boundingBox();
  const tabs = layers(page).getByRole('tab');
  await expect(tabs).toHaveText(layerNames);
  let previousTop = parked!.y + parked!.height;
  for (const [index, name] of layerNames.entries()) {
    const tab = layers(page).getByRole('tab', { name, exact: true });
    const row = (await tab.boundingBox())!;
    expect(row.y + row.height).toBeLessThanOrEqual(previousTop + 1);
    expect(row.y).toBeGreaterThanOrEqual(parked!.y - 1);
    previousTop = row.y;
    await tab.click();
    await expectLayer(page, index);
    const card = (await page.locator('.j-layer-card').boundingBox())!;
    expect(card.y).toBeGreaterThanOrEqual(0);
    expect(card.y + card.height).toBeLessThanOrEqual(parked!.y + 1);
    expect(await stack.boundingBox()).toEqual(parked);
  }
  await expect(page.locator('.astrid-player-surface .j-orbit-film')).toBeVisible();
  expect(Math.abs(parked!.y + parked!.height / 2 - 844 / 2)).toBeLessThan(24);
  // Navigate with the actual chapter buttons. WebKit can restore its
  // previous snap target over scrollIntoView during a viewport change.
  await page.setViewportSize({ width: 320, height: 568 });
  await previous.click();
  await expect(site).toHaveAttribute('data-journey', '3');
  await previous.click();
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(page.locator('[data-journey-timeline]')).toHaveAttribute('data-journey-timeline', '2');
  await verify('generate');
  const timelineBottom = () =>
    page.locator('.astrid-timeline-surface').evaluate((el) => el.getBoundingClientRect().bottom);
  const generateBottom = await timelineBottom();
  for (const image of await page.locator('.j-shot .j-image').all()) {
    expect((await image.boundingBox())!.height).toBeGreaterThan(45);
  }
  await go(page, 'edit', 3);
  await verify('edit');
  await expect(page.locator('.j-project')).toContainText('Beat-sync · 7 / 11 / 15 s');
  await expect(page.locator('.j-rhythm')).toBeInViewport({ ratio: 0.99 });
  await expect.poll(async () => Math.abs((await timelineBottom()) - generateBottom)).toBeLessThan(2);
  await expect(page.locator('.j-caption')).toHaveCount(0);
  await page.setViewportSize({ width: 1024, height: 1366 });
  await previous.click();
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(page.locator('[data-journey-timeline]')).toHaveAttribute('data-journey-timeline', '2');
  await page.locator('#edit').evaluate((chapter) =>
    scrollTo({
      top: scrollY + chapter.getBoundingClientRect().top - innerHeight * 0.67,
      behavior: 'instant',
    }),
  );
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(page.locator('#edit .j-note')).toBeHidden();
  await next.click();
  await expect(site).toHaveAttribute('data-journey', '3');
  const stage = page.locator('.j-stage');
  const before = await stage.boundingBox();
  const header = page.locator(conversationButton);
  await openConversation(page);
  await expect(page.locator('.j-thread')).toBeInViewport({ ratio: 0.99 });
  expect(await stage.boundingBox()).toEqual(before);
  const panel = await page.locator('.j-thread').boundingBox();
  expect(panel!.y).toBeLessThan(before!.y + before!.height);
  expect(panel!.y + panel!.height).toBeGreaterThan(before!.y);
  // A rotation keeps the open conversation and keyboard focus.
  await header.focus();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(header).toBeFocused();
  await expect(header).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator('.j-thread')).toBeInViewport({ ratio: 0.99 });
  await expect(site).toHaveAttribute('data-journey', '3');
  await page.keyboard.press('Escape');
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await expect(header).toBeFocused();
});

test('the last phone arrow releases into Vision and Back preserves the minimized chat', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent#extend');
  const root = page.locator(main);
  await expect(root).toHaveAttribute('data-journey', '4');
  await expect(root).toHaveAttribute('data-journey-settled', 'true', { timeout: 60000 });
  const header = page.locator(conversationButton);
  await openConversation(page);
  await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'false');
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
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  const read = page.getByRole('link', { name: 'Read the full vision' });
  const demo = page.getByRole('link', { name: 'Check out the live demo' });
  await expect(read).toHaveAttribute('href', '/vision');
  await expect(read.locator('span')).toHaveCSS('text-decoration-line', 'underline');
  await expect(demo).toHaveAttribute('href', '/tools/video-editor');
  // The orange button needs dark ink at every hour.
  await expect(demo).toHaveCSS('color', 'rgb(36, 25, 14)');
  await demo.click({ trial: true });
  await page.goBack();
  await expect(page).toHaveURL(/#extend$/);
  await expect(root).toHaveAttribute('data-journey', '4');
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await link.press('Enter');
  await expect(root).toHaveAttribute('data-journey', '5');
  await expect(page).toHaveURL(/#vision$/);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe('auto');
});

test('only the changing phrases dissolve, even when the audience switch is interrupted', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=app');
  const phrase = page.locator('.astrid-audience-phrase');
  await expect(phrase).toBeVisible();
  const interrupted = await phrase.evaluate(async (button: HTMLButtonElement) => {
    const copy = button.closest('p')!;
    const fragments = Array.from(copy.querySelectorAll('[data-pixels]'));
    button.click();
    await Promise.resolve();
    const dissolving = fragments.map((part) => {
      const player = part.getAnimations()[0];
      if (!player) return false;
      player.pause();
      player.currentTime = Number(player.effect!.getTiming().duration) / 2;
      return getComputedStyle(part).maskImage !== 'none';
    });
    const shared = copy.querySelector('.astrid-subtitle-shared')!.getAnimations({ subtree: true }).length;
    button.click();
    return { dissolving, shared };
  });
  expect(interrupted).toEqual({ dissolving: [true, true, true], shared: 0 });
  await expect(phrase).toHaveAccessibleName('Switch to Agent');
  await expect(phrase).toHaveText('creative agent');
  await expect.poll(() => phrase.evaluate((button) => button.closest('p')!.getAnimations({ subtree: true }).length)).toBe(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await phrase.click();
  await expect(phrase).toHaveText('video editor');
  expect(await phrase.evaluate((button) => button.closest('p')!.getAnimations({ subtree: true }).length)).toBe(0);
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
  const phrase = page.locator('.astrid-audience-phrase');
  const state = page.locator(main);
  const title = page.locator('.astrid-hero-subtitle');
  await expect(page.locator('.astrid-audience-switch')).toBeHidden();
  const before = await title.boundingBox();
  const cta = page.locator('.j-sheet .astrid-hero-cta');
  const initialCTA = await cta.boundingBox();
  expect(initialCTA).not.toBeNull();
  await phrase.focus();
  await page.keyboard.press('Enter');
  await expect(state).toHaveAttribute('data-audience', 'agent');
  const frames = await page.evaluate(async () => {
    const samples = [];
    const start = performance.now();
    while (performance.now() - start < 3000) {
      const article = document.querySelector<HTMLElement>('article[data-layout-moving]');
      const sentence = document.querySelector('.astrid-subtitle-shared')!;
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
  await expect(phrase).toHaveText('video editor');
  expect(await cta.boundingBox()).toEqual(initialCTA);
  expect(await title.boundingBox()).toEqual(before);
  await page.keyboard.press('Space');
  await expect(state).toHaveAttribute('data-audience', 'app');
  await expect(phrase).toBeFocused();
  await expect(phrase).toHaveText('creative agent');
  expect(await cta.boundingBox()).toEqual(initialCTA);
  await expect(state).not.toHaveAttribute('data-phone-fold', '');
  await expect(page.locator('.astrid-callout-outgoing')).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  if (browserName === 'chromium') await page.emulateMedia({ forcedColors: 'active' });
  const launcher = page.locator('.astrid-agent-launcher');
  await launcher.focus();
  await expect(launcher).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(state).toHaveAttribute('data-audience', 'agent');
  // The launcher hands focus to the conversation on the next frame.
  // Verify that handoff before moving focus to its minimize button.
  await expect(page.locator('.astrid-scripted-conversation')).toBeFocused();
  const minimize = page.locator('.astrid-minimize');
  await minimize.focus();
  await expect(minimize).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(launcher).toBeFocused();
  await expect(page.locator('.j-unread')).toHaveCount(0);

  // A wide, short phone moves the timeline inward. Leave enough room for
  // the launcher and aim at its lower-left rim before it becomes the reply.
  await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'none' });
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
        const inset = (1 - Math.SQRT1_2) / 2;
        return {
          separate: launcher.left - label.right >= 22,
          onEdge:
            Math.abs(launcher.left + launcher.width * inset - tip.x) < 1 &&
            Math.abs(launcher.bottom - launcher.height * inset - tip.y) < 1,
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
      // Phone labels stay visible throughout the three connection beats.
      const moving = stage
        .getAnimations({ subtree: true })
        .filter((motion) => motion instanceof CSSAnimation && motion.animationName.startsWith('astrid-'));
      moving.forEach((motion) => motion.pause());
      const at = (time: number) => {
        moving.forEach((motion) => { motion.currentTime = time; });
        return [...stage.querySelectorAll<HTMLElement>('article.astrid-callout')]
          .filter((card) => Number(getComputedStyle(card).opacity) > .99)
          .map((card) => card.dataset.callout).sort();
      };
      const start = at(0);
      const pose = {
        ink: Number(getComputedStyle(screen).opacity),
        mask: getComputedStyle(assembly).maskImage,
        action: hit(action),
        labels: labels.every(hit),
        beats: [start, at(810), at(1490), at(2170)],
      };
      at(0);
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
    const order = audience === 'app' ? ['effects', 'timeline', 'models'] : ['community', 'workflows', 'tools'];
    expect.soft(await pose.jsonValue(), audience).toEqual({
      ink: 1,
      mask: 'none',
      action: true,
      labels: true,
      beats: [0, 1, 2, 3].map(() => [...order].sort()),
    });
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
  // The sentence is now a chapter link. The illustration above it
  // is the non-interactive part of the expanded card.
  const illustration = stage.locator('article[data-callout="tools"] .astrid-integration-logos');
  await illustration.click();
  await expect(stage).toHaveAttribute('data-audience', 'agent');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  if (hasTouch) {
    const art = (await illustration.boundingBox())!;
    await page.touchscreen.tap(Math.round(art.x + art.width / 2), Math.round(art.y + art.height / 2));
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

test('phone notes show previews without shifting the chat, composer or close button', async ({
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
  // Readiness means the editor is usable. The card still has its own
  // entrance, so use its landed rectangle as the disclosure baseline.
  await tools.evaluate(async button => {
    const arrivals = button.closest('article')!.getAnimations()
      .filter(a => a instanceof CSSAnimation && a.animationName === 'astrid-callout-in');
    await Promise.all(arrivals.map(a => a.finished));
  });
  const box = (await tools.boundingBox())!;
  const tap = () => page.mouse.click(box.x + box.width - 16, box.y + box.height / 2);
  const request = page.locator('.astrid-next');
  const chatBox = (await page.locator('.astrid-chat-surface').boundingBox())!;
  const requestBox = (await request.boundingBox())!;
  const stable = async () => {
    await expect(request).toBeVisible();
    await expect.poll(() => page.locator('.astrid-chat-surface').boundingBox()).toEqual(chatBox);
    await expect.poll(() => request.boundingBox()).toEqual(requestBox);
  };
  const positions = () =>
    page.evaluate(() => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const card = '.astrid-callout[data-open="true"]';
      const preview = rect(card + ' :is(.astrid-callout-preview, .astrid-integration-logos)');
      const arrow = rect(card + ' .astrid-callout-link');
      const hit = document.elementFromPoint(arrow.x + arrow.width / 2, arrow.y + arrow.height / 2);
      const button = rect('article[data-callout="tools"] .astrid-callout-toggle');
      const logos = [...document.querySelectorAll('.astrid-callout .astrid-integration-logos img')].map(
        (node) => node.getBoundingClientRect(),
      );
      return {
        y: button.y,
        preview: preview.height >= 30 && preview.width >= 90 && rect(card).height >= preview.height + 80,
        link: !!hit?.closest('.astrid-callout-link'),
        legible: logos.length === 4 && logos.slice(1).every((logo, i) =>
          logo.left > logos[i].right && Math.abs(logo.top - logos[i].top) < 1),
      };
    });

  await tap();
  await expect(tools).toHaveAttribute('aria-expanded', 'true');
  await stable();
  await expect.poll(positions).toEqual({ y: box.y, preview: true, link: true, legible: true });
  const toolCard = page.locator('article[data-callout="tools"]');
  await expect(toolCard.locator('.astrid-callout-prints')).toHaveCount(0);
  await expect(toolCard.locator('p')).toHaveCSS('text-align', 'left');
  await tap();
  await expect(tools).toHaveAttribute('aria-expanded', 'false');
  await expect(request).toBeVisible();

  await tools.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  await expect(toolCard.getByRole('link')).toBeFocused();
  await expect(toolCard.getByRole('link')).toHaveAttribute('href', '#generate');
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
    await expect.poll(positions).toMatchObject({ preview: true, link: true });
    await stable();
    await page.keyboard.press('Tab');
    await expect(page.locator(`article[data-callout="${id}"] .astrid-callout-link`)).toBeFocused();
    await expect(control(id)).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Tab');
    await expect(control(id)).toHaveAttribute('aria-expanded', 'false');
    await expect(request).toBeVisible();
  }

  // Jump directly from an open note to the other view. The heading
  // should still be attached to the bottom edge on the first new frame.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await tools.focus();
  await page.keyboard.press('Enter');
  await stable();
  // The card retains both its height and its composer as the note folds away.
  const leaving = await request.evaluate(async (link) => {
    const site = link.closest('.astrid-public-site')!;
    const chat = site.querySelector('.j-chat-frame')!;
    const composer = link.closest('form')!;
    const height = chat.getBoundingClientRect().height;
    return new Promise<{ delta: number; footer: string }>((resolve) => {
      const observer = new MutationObserver(() => {
        if (site.getAttribute('data-journey') !== '4') return;
        observer.disconnect();
        // The same chat moves to the dock. Its opening mask preserves
        // the visible height while the suggestion leaves the composer.
        const mask = getComputedStyle(chat).clipPath.match(/^inset\(0px [\d.]+px ([\d.]+)px/);
        resolve({
          delta: Math.abs(chat.getBoundingClientRect().height - Number(mask?.[1]) - height),
          footer: getComputedStyle(composer).visibility,
        });
      });
      observer.observe(site, { attributes: true, attributeFilter: ['data-journey'] });
      // Phone chapters share one scroll position. Follow the same
      // fragment navigation as a card link to observe the handoff.
      location.hash = 'extend';
    });
  });
  expect(leaving.footer).toBe('visible');
  expect(leaving.delta).toBeLessThan(1);
  await go(page, 'tour-start', 1);
  await expect(tools).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(positions).toEqual({ y: box.y, preview: true, link: true, legible: true });
  await stable();
  await expect(page.locator('.astrid-chat-surface .j-chat-frame:not([data-launcher])')).toBeVisible();

  const handoff = await tools.evaluate(async (button) => {
    const bottom = button.getBoundingClientRect().bottom;
    const chat = document.querySelector('.j-chat-frame')!;
    const start = chat.getBoundingClientRect().top;
    document.querySelector<HTMLButtonElement>('.astrid-minimize')!.click();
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

test.describe('phone toolbar', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  async function phoneInsets(page: Page, browserName: string, source: 'bottom' | 'bottomMax') {
    const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    if (cdp) {
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: {
        bottom: source === 'bottom' ? 34 : 0,
        bottomMax: source === 'bottomMax' ? 34 : 0,
      } });
    } else {
      // WebKit exposes no native inset override. Supply the two browser
      // measurements before the app mounts, leaving the held values,
      // layout and resize listeners under the site's control.
      await page.addInitScript(() => {
        document.addEventListener('readystatechange', () => {
          const style = document.createElement('style');
          style.textContent = `
            .astrid-public-site[data-journey] {
              --j-browser-inset: var(--test-inset, 34px) !important;
              --j-browser-svh: var(--test-svh, 1svh) !important;
            }`;
          document.head.append(style);
        }, { once: true });
      });
    }
    return {
      async clear() {
        if (cdp) await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 0, bottomMax: 0 } });
        else await page.evaluate(() => document.documentElement.style.setProperty('--test-inset', '0px'));
        await expect(page.locator(main)).toHaveCSS('--j-browser-inset', '0px');
      },
      async reviseToolbar(difference: number) {
        if (cdp) await cdp.send('Emulation.setSmallViewportHeightDifferenceOverride', { difference });
        else await page.evaluate(delta => {
          document.documentElement.style.setProperty('--test-svh', `calc(1svh - ${delta / 100}px)`);
        }, difference);
      },
    };
  }

  test('a landscape phone stops at the bottom of the opening sheet', async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/home?experience=app');
    await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    for (const [width, height] of [[568, 320], [640, 360], [844, 390]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => page.locator('.j-track').evaluate(track => {
        track.scrollTop = track.scrollHeight;
        const sheet = track.querySelector('.j-sheet')!.getBoundingClientRect();
        return Math.abs(sheet.bottom - innerHeight);
      })).toBeLessThan(1);
      await expect(page.locator('.astrid-agent-launcher')).toBeInViewport();
      await expect(page.locator('.j-sheet .astrid-button')).toBeInViewport({ ratio: 1 });
    }
  });

  test('switching the phone subtitle keeps three lines and restores the opening edge', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 682 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home?experience=app');
    const site = page.locator(main);
    await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    const phrase = site.locator('.astrid-audience-phrase');
    const edge = () => site.locator('.j-page-rule').evaluate(el => el.getBoundingClientRect().top);
    const actionGap = () => site.evaluate(el => {
      const box = (selector: string) => el.querySelector(selector)!.getBoundingClientRect();
      return box('.j-sheet .astrid-button').top - box('.j-sheet .astrid-hero-subtitle').bottom;
    });
    const initial = await edge();
    expect(await actionGap()).toBeGreaterThanOrEqual(12);
    // Sample resizes during the dissolve, including while the opening is hidden.
    const sizes = await site.evaluateHandle(el => {
      const copy = el.querySelector('.astrid-hero-subtitle')!;
      const sheet = el.querySelector('.j-sheet')!;
      const line = parseFloat(getComputedStyle(copy).lineHeight);
      const height = sheet.getBoundingClientRect().height;
      let drift = 0;
      const observer = new ResizeObserver(() => {
        drift = Math.max(drift, Math.abs(copy.getBoundingClientRect().height - 3 * line),
          Math.abs(sheet.getBoundingClientRect().height - height));
      });
      observer.observe(copy);
      observer.observe(sheet);
      return () => { observer.disconnect(); return drift; };
    });
    await phrase.tap();
    await expect(phrase).toHaveText('video editor');
    expect(await actionGap()).toBeGreaterThanOrEqual(12);
    // Exercise the narrowest intrinsic width the grid can assign during a refit.
    await page.addStyleTag({ content: '.j-sheet .astrid-hero-subtitle { inline-size: min-content; }' });
    await page.getByRole('link', { name: /Next chapter/ }).tap();
    await expect(site).toHaveAttribute('data-journey', '2');
    await expect.poll(edge).toBeGreaterThan(initial + 20);
    await expect(site.locator('.j-track')).not.toHaveAttribute('data-sheet-moving', '');
    const arrowGap = await site.evaluate(el =>
      el.querySelector('.j-page-links .j-arrow-face')!.getBoundingClientRect().top -
      el.querySelector('#generate .j-deck')!.getBoundingClientRect().bottom,
    );
    expect(arrowGap).toBeGreaterThanOrEqual(11);
    expect(Math.abs(arrowGap - await actionGap())).toBeLessThan(4);
    await page.getByRole('link', { name: /Previous chapter/ }).tap();
    await expect(site).toHaveAttribute('data-journey', '1');
    await expect.poll(async () => Math.abs(await edge() - initial)).toBeLessThan(1);
    await phrase.tap();
    await expect(phrase).toHaveText('creative agent');
    expect(await sizes.evaluate(stop => stop())).toBeLessThan(1);
  });

  test('a rewrapped opening leaves the shorter chapter footer and its editor unchanged', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 654 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home?experience=agent');
    const site = page.locator(main);
    await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    await page.evaluate(async () => {
      await document.fonts.ready;
      window.addEventListener('error', event => {
        if (event.message?.includes('ResizeObserver loop')) document.documentElement.dataset.footerResizeLoop = 'true';
      });
    });
    const geometry = () => site.evaluate((el) => {
      const box = (selector: string) => el.querySelector(selector)!.getBoundingClientRect();
      const sheet = box('.j-sheet');
      const rule = box('.j-page-rule');
      const note = box('#generate .j-note');
      const top = el.dataset.journey === '1' ? sheet.top : note.top;
      return {
        height: sheet.height,
        noteHeight: note.height,
        mismatch: Math.abs(top - rule.top),
        clearance: box('.j-sheet h1').top - rule.bottom,
        editorGap: note.top - box('.j-stage').bottom,
        arrow: box('.j-page-links a:last-of-type').top,
      };
    });
    const initial = await geometry();
    expect(initial.height - initial.noteHeight).toBeGreaterThan(20);
    expect(initial.editorGap).toBeGreaterThan(10);
    expect(initial.editorGap).toBeLessThan(24);
    // Simulate the opening sentence wrapping further with different fonts.
    const wrap = await page.addStyleTag({ content: `
      .j-sheet .astrid-hero-subtitle::after {
        content: ""; display: block; height: 2lh;
      }
    ` });
    await expect.poll(async () => (await geometry()).height).toBeGreaterThan(initial.height + 8);
    for (const [chapter, action] of [['1', null], ['2', /Next chapter/], ['1', /Previous chapter/]] as const) {
      if (action) await page.getByRole('link', { name: action }).tap();
      await expect(site).toHaveAttribute('data-journey', chapter);
      await expect(site.locator('.j-track')).not.toHaveAttribute('data-sheet-moving', '');
      await expect.poll(async () => (await geometry()).mismatch).toBeLessThan(1);
      const frame = await geometry();
      expect(Math.abs(frame.noteHeight - initial.noteHeight)).toBeLessThan(1);
      expect(Math.abs(frame.editorGap - initial.editorGap)).toBeLessThan(1);
      expect(Math.abs(frame.arrow - initial.arrow)).toBeLessThan(1);
      if (chapter === '1') expect(frame.clearance).toBeGreaterThan(7);
    }
    await wrap.evaluate(style => style.parentNode!.removeChild(style));
    await expect.poll(async () => Math.abs((await geometry()).height - initial.height)).toBeLessThan(1);
    await expect.poll(async () => (await geometry()).mismatch).toBeLessThan(1);
    expect(await page.evaluate(() => document.documentElement.dataset.footerResizeLoop)).toBeUndefined();
  });

  test('the opening copy travels back onto the sheet and rests at its first painted position', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 654 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home?experience=agent&type=compare&panel=closed');
    const site = page.locator(main);
    await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    const first = await site.evaluate(async (el) => {
      await document.fonts.ready;
      return el.querySelector('.j-sheet h1')!.getBoundingClientRect().top;
    });
    await page.getByRole('link', { name: /Next chapter/ }).tap();
    await expect(site).toHaveAttribute('data-journey', '2');
    await expect(site.locator('#generate .j-note')).toBeVisible();
    await expect(site.locator('.j-sheet')).toBeHidden();

    const result = await site.evaluate(async (el) => {
      const title = el.querySelector('.j-sheet h1')!;
      const edge = el.querySelector('.j-page-rule')!;
      const positions = new Set<number>();
      const start = performance.now();
      el.querySelector<HTMLAnchorElement>('.j-page-links a:first-of-type')!.click();
      // A transition event or an aligned end position is insufficient:
      // WebKit can deliver start and end before painting any movement.
      while (performance.now() - start < 8000) {
        await new Promise(requestAnimationFrame);
        if (el.dataset.journey !== '1' || getComputedStyle(title).visibility !== 'visible') continue;
        const rect = title.getBoundingClientRect();
        const top = edge.getBoundingClientRect().top;
        if (rect.top < top && rect.top > top - 160) positions.add(Math.round(rect.top));
        if (rect.top > top && !el.querySelector('[data-sheet-moving]')) break;
      }
      return { positions: positions.size, top: title.getBoundingClientRect().top };
    });
    expect(result.positions).toBeGreaterThanOrEqual(2);
    expect(Math.abs(result.top - first)).toBeLessThan(1);
  });

  test('the opening footer holds its first painted layout while the editor loads', async ({ page }) => {
    // At this height the summary can wrap onto an extra line while the
    // action row stays put. Check both edges of the copy as well as the bar.
    await page.setViewportSize({ width: 393, height: 659 });
    await page.addInitScript(() => {
      const selectors = ['.j-sheet', '.j-sheet h1', '.j-sheet .astrid-hero-subtitle', '.j-sheet .astrid-button', '.j-page-links a:last-of-type'];
      let first: number[] | undefined;
      let worst = 0;
      function sample() {
        const elements = selectors.map(selector => document.querySelector(selector)?.getBoundingClientRect());
        if (elements.every(box => box && box.height > 0)) {
          const positions = elements.flatMap(box => [innerHeight - box!.top, innerHeight - box!.bottom]);
          // A fallback font can move the painted glyphs even when the
          // heading's grid box never changes height or position.
          const text = document.createRange();
          text.selectNodeContents(document.querySelector('.j-sheet h1')!.firstChild!);
          const glyphs = text.getBoundingClientRect();
          positions.push(innerHeight - glyphs.top, glyphs.width);
          first ??= positions;
          for (let i = 0; i < first.length; i++) worst = Math.max(worst, Math.abs(positions[i] - first[i]));
          if (document.fonts.status === 'loaded' && document.querySelector('.astrid-editor-stage[data-astrid-readiness="settled"]')) {
            document.documentElement.dataset.footerDrift = String(worst);
            return;
          }
        }
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });
    const check = () => expect.poll(() => page.evaluate(() => Number(document.documentElement.dataset.footerDrift)),
      { timeout: 60_000 }).toBeLessThan(1.5);
    await page.goto('/home', { waitUntil: 'domcontentloaded' });
    await check();
    await page.goto('/home?experience=agent&type=compare&panel=closed', { waitUntil: 'domcontentloaded' });
    await check();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await check();
  });

  test('a one-pixel toolbar resize cannot switch the opening to a different footer', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 700 });
    await page.goto('/home?experience=app&type=compare&panel=closed', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    await page.evaluate(() => document.fonts.ready);
    const positions = () => page.evaluate(() => [
      '.j-page-rule', '.j-sheet h1', '.j-sheet .astrid-hero-subtitle', '.j-sheet .astrid-button', '.j-page-links a:last-of-type',
    ].map(selector => {
      const box = document.querySelector(selector)!.getBoundingClientRect();
      return [box.left, innerHeight - box.top, box.height];
    }).flat());
    const before = await positions();
    for (const height of [701, 700]) {
      await page.setViewportSize({ width: 393, height });
      await expect.poll(async () => Math.max(...(await positions()).map((n, i) => Math.abs(n - before[i])))).toBeLessThan(1.5);
    }
    await expect(page.locator('.j-sheet .astrid-hero-subtitle')).toHaveCSS('filter', 'none');
  });

  test('a transient home indicator inset cannot drop the sheet during first load', async ({ page, browserName }) => {
    await page.setViewportSize({ width: 393, height: 654 });
    const insets = await phoneInsets(page, browserName, 'bottom');
    await page.goto('/home?experience=agent&type=compare&panel=closed', { waitUntil: 'domcontentloaded' });
    const sheet = page.locator('.j-sheet');
    await expect(sheet).toHaveCSS('padding-bottom', '34px');
    await page.evaluate(() => document.fonts.ready);
    const y = () => sheet.evaluate(el => el.getBoundingClientRect().top);
    const before = await y();
    await insets.clear();
    await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    await expect(sheet).toHaveCSS('padding-bottom', '34px');
    expect(Math.abs(await y() - before)).toBeLessThan(1);
    // A genuinely different layout must not keep the old phone's inset.
    await page.setViewportSize({ width: 844, height: 390 });
    await page.setViewportSize({ width: 390, height: 670 });
    await expect.poll(() => sheet.evaluate(el => parseFloat(getComputedStyle(el).paddingBottom))).toBeLessThan(15);
  });

  test('the opening stays still as the browser revises its inset and toolbar estimates', async ({ page, browserName }) => {
    await page.setViewportSize({ width: 393, height: 744 });
    const insets = await phoneInsets(page, browserName, 'bottomMax');
    await page.addInitScript(() => {
      const positions = ['.j-page-rule', '.j-sheet h1', '.j-sheet .astrid-button', '.j-page-links a:last-of-type'];
      let first: number[] | undefined;
      let drift = 0;
      function sample() {
        const tops = positions.map(s => document.querySelector(s)?.getBoundingClientRect().top ?? 0);
        if (tops.every(y => y > 0) && document.querySelector('[data-chapter-deck]')) {
          first ??= tops;
          for (let i = 0; i < tops.length; i++) drift = Math.max(drift, Math.abs(tops[i] - first[i]));
          document.documentElement.dataset.openingDrift = String(drift);
        }
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });
    await page.goto('/home?experience=app&type=compare&panel=closed', { waitUntil: 'domcontentloaded' });
    const sheet = page.locator('.j-sheet');
    await expect(sheet).toHaveCSS('padding-bottom', '34px');
    await expect(page.locator('html')).toHaveAttribute('data-opening-drift', '0');
    await insets.clear();
    await page.setViewportSize({ width: 394, height: 744 });
    await expect(sheet).toHaveCSS('padding-bottom', '34px');
    await page.setViewportSize({ width: 393, height: 744 });
    // The small viewport can be reported late with no change to the
    // actual visible window. Neither the type nor the editor should jump.
    const stage = page.locator('.j-stage');
    const before = (await stage.boundingBox())!.height;
    await insets.reviseToolbar(125);
    await expect.poll(() => page.locator(main).evaluate(el =>
      Number.parseFloat(getComputedStyle(el).getPropertyValue('--j-browser-svh')),
    )).toBeCloseTo(6.19, 1);
    await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    // Rebind the director as a tab returning to the foreground would.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(sheet).toHaveCSS('padding-bottom', '34px');
    expect(Math.abs((await stage.boundingBox())!.height - before)).toBeLessThan(1);
    expect(Number(await page.locator('html').getAttribute('data-opening-drift'))).toBeLessThan(1);
  });

  test('the phone editor and chapter sheet keep their size as the toolbar retracts', async ({ page, browserName }) => {
    // Chromium can vary the dynamic and small viewports independently.
    // WebKit exposes a single viewport, so also check a real resize out
    // and back, including a press at the larger size.
    const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    const toolbar = async (hidden: boolean) => {
      const difference = hidden ? 96 : 0;
      await cdp?.send('Emulation.setSmallViewportHeightDifferenceOverride', { difference });
      await cdp?.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: hidden ? 34 : 0, bottomMax: 34 } });
      await page.setViewportSize({ width: 390, height: 664 + difference });
    };
    await toolbar(false);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home');
    const site = page.locator(main);
    await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    const sizes = () =>
      site.evaluate((el) => {
        const box = (selector: string) => el.querySelector(selector)!.getBoundingClientRect();
        return {
          editor: box('.astrid-editor-stage').height,
          example: box('.j-stage').height,
          sheet: innerHeight - box('.j-page-rule').top,
          note: box('#generate .j-note').height,
          arrow: innerHeight - box('.j-page-links a:last-of-type').bottom,
        };
      });
    const initial = await sizes();
    expect(initial.note).toBeLessThan(initial.sheet - 20);
    await toolbar(true);
    if (cdp) {
      await expect.poll(sizes).toEqual(initial);
      expect(initial.arrow).toBeGreaterThanOrEqual(34);
    } else {
      await expect.poll(async () => (await sizes()).editor).toBeGreaterThan(initial.editor);
      expect((await sizes()).arrow).toBeGreaterThan(0);
    }
    await page.getByRole('link', { name: /Next chapter/ }).tap();
    await expect(site).toHaveAttribute('data-journey', '2');
    await expect(site.locator('.j-track')).not.toHaveAttribute('data-sheet-moving', '');
    const chapter = { ...initial, sheet: initial.note };
    if (cdp) await expect.poll(sizes).toEqual(chapter);
    await toolbar(false);
    await expect.poll(sizes).toEqual(chapter);
    await expect
      .poll(() => page.locator('#generate').evaluate((el) => Math.abs(el.getBoundingClientRect().top)))
      .toBeLessThan(2);
    await page.getByRole('link', { name: /Previous chapter/ }).tap();
    await expect(site).toHaveAttribute('data-journey', '1');
    await expect.poll(sizes).toEqual(initial);
  });
});

test('Vision fills the phone as the toolbar retracts and a refresh restores the bottom bar', async ({
  page,
  browserName,
  isMobile,
}) => {
  await page.setViewportSize({ width: 390, height: 704 });
  await page.goto('/home#vision');
  const site = page.locator(main);
  const finale = page.locator('#vision');
  await expect(site).toHaveAttribute('data-journey', '5');
  await expect(site).toHaveAttribute('data-chapter-deck', '');

  // Mobile Chromium can hold 100svh steady while the visible viewport grows.
  if (browserName === 'chromium' && isMobile) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setSmallViewportHeightDifferenceOverride', { difference: 140 });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      finale.evaluate((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return Math.max(Math.abs(top), Math.abs(bottom - innerHeight));
      }),
    )
    .toBeLessThan(2);
  await expect(finale.locator('.j-finale-actions')).toBeInViewport({ ratio: 1 });
  const next = page.getByRole('link', { name: /Next chapter/ });
  await expect(next).not.toBeInViewport();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(site).toHaveAttribute('data-journey', '1', { timeout: 60000 });
  await expect(next).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      site.evaluate((el) => {
        const top = (selector: string) => el.querySelector(selector)!.getBoundingClientRect().top;
        return Math.abs(top('.j-page-rule') - top('.j-sheet'));
      }),
    )
    .toBeLessThan(2);
});

test.describe('mobile chapter gestures', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, contextOptions: { reducedMotion: 'reduce' } });

  test('a tap after Vision survives the toolbar moving the arrow away', async ({ page, browserName }) => {
    await page.goto('/home');
    const site = page.locator(main);
    await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    await page.locator('.astrid-beta').tap();
    await page.locator('.astrid-vision-brand').tap();
    await expect(site).toHaveAttribute('data-astrid-lifecycle', 'active');
    const next = page.getByRole('link', { name: /Next chapter/ });
    await next.tap();
    await expect(site).toHaveAttribute('data-journey', '2');
    await next.tap();
    await expect(site).toHaveAttribute('data-journey', '3');

    const up = page.getByRole('link', { name: /Previous chapter/ });
    const shorter = { width: 390, height: 744 };
    if (browserName === 'chromium') {
      const box = (await up.boundingBox())!;
      const x = Math.round(box.x + box.width / 2);
      const y = Math.round(box.y + box.height / 2);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await page.setViewportSize(shorter);
      // This drift alone would still generate a click. With the old
      // contact below the viewport, only the touch release reaches the link.
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - 12, y }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      // Playwright exposes only atomic taps on WebKit.
      await page.setViewportSize(shorter);
      await up.tap();
    }
    await expect(page).toHaveURL('/home#generate');
    await expect(site).toHaveAttribute('data-journey', '2');
    await expect
      .poll(() => page.locator('.j-track').evaluate((el) => Math.abs(el.getBoundingClientRect().top)))
      .toBeLessThan(2);
  });

  test('chapter taps, direct fragments and reload follow deck state', async ({ page, browserName }) => {
    await page.goto('/home#edit');
    const site = page.locator(main);
    await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
    const center = async (label: RegExp) => {
      const box = (await page.getByRole('link', { name: label }).boundingBox())!;
      return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
    };
    const up = await center(/Previous chapter/);
    const down = await center(/Next chapter/);
    const landed = async (id: string, section: string) => {
      await expect(page).toHaveURL('/home#' + id);
      // Check the room's final position across several subsequent paints.
      await expect
        .poll(() =>
          page.locator(section === '5' ? '.j-finale' : '.j-track').evaluate(async (el) => {
            let distance = 0;
            for (let i = 0; i < 5; i++) {
              await new Promise(requestAnimationFrame);
              distance = Math.max(distance, Math.abs(el.getBoundingClientRect().top));
            }
            return distance;
          }),
        )
        .toBeLessThan(2);
      await expect(site).toHaveAttribute('data-journey', section);
    };

    const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    const swipe = async (direction: 1 | -1) => {
      if (!cdp) return page.keyboard.press(direction === 1 ? 'PageDown' : 'PageUp');
      const start = direction === 1 ? 600 : 160;
      for (let i = 0; i <= 5; i++) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: i === 0 ? 'touchStart' : 'touchMove',
          touchPoints: [{ x: 50, y: start - direction * i * 100 }],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    // A real flick leaves compositor momentum after the next tap.
    await swipe(1);
    await expect(site).toHaveAttribute('data-journey', '4');
    await page.touchscreen.tap(up.x, up.y);
    await landed('edit', '3');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(site).toHaveAttribute('data-journey', '1', { timeout: 60_000 });
    await expect(page).toHaveURL('/home');
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await go(page, 'edit', 3, 'fragment');
    await landed('edit', '3');
    if (cdp) {
      // This release inside the button produces a native click in Chromium.
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [down] });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: down.x - 12, y: down.y }],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else await page.touchscreen.tap(down.x, down.y);
    await landed('extend', '4');
    await page.touchscreen.tap(up.x, up.y);
    await landed('edit', '3');

    await swipe(-1);
    await landed('generate', '2');
    await page.getByRole('link', { name: /Next chapter/ }).tap();
    await landed('edit', '3');
    await page.goBack();
    await landed('generate', '2');
    await page.goForward();
    await landed('edit', '3');
    await page.setViewportSize({ width: 390, height: 744 });
    await landed('edit', '3');
  });
});

test.describe('mobile chapter returns', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, contextOptions: { reducedMotion: 'no-preference' } });

  test('a short swipe out of Vision lands the bar before the very next tap', async ({ page, browserName }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home#extend');
    const site = page.locator(main);
    await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    const center = async (label: RegExp) => {
      const box = (await page.getByRole('link', { name: label }).boundingBox())!;
      return [box.x + box.width / 2, box.y + box.height / 2] as const;
    };
    const up = await center(/Previous chapter/);
    const down = await center(/Next chapter/);
    const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
    await page.touchscreen.tap(...down);
    for (const [button, destination] of [[down, 'vision'], [up, 'edit']] as const) {
      await expect(site).toHaveAttribute('data-journey', '5');
      const before = await page.evaluate(() => history.length);
      if (cdp) {
        for (const y of [170, 214, 275, 322]) {
          await cdp.send('Input.dispatchTouchEvent', {
            type: y === 170 ? 'touchStart' : 'touchMove',
            touchPoints: [{ x: 65, y }],
          });
        }
        await page.waitForTimeout(140);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        // The WebKit driver only exposes taps. Supply the contact path
        // to the page and use a real touch on the returning arrow.
        await page.locator('#vision').evaluate((node) => {
          for (const [type, y] of [['touchstart', 170], ['touchmove', 240], ['touchend', 322]] as const) {
            const finger = { clientX: 65, clientY: y, identifier: 1 };
            const event = new Event(type, { bubbles: true, cancelable: true });
            node.dispatchEvent(Object.assign(event, {
              touches: type === 'touchend' ? [] : [finger], changedTouches: [finger],
            }));
          }
        });
      }
      await expect(site).toHaveAttribute('data-journey', '4');
      const arrow = page.getByRole('link', { name: button === up ? /Previous chapter/ : /Next chapter/ });
      await arrow.tap();
      await expect(page).toHaveURL('/home#' + destination);
      await expect(site).toHaveAttribute('data-journey', destination === 'edit' ? '3' : '5');
      expect(await page.evaluate(() => history.length)).toBe(before + 2);
    }
    await page.goBack();
    await expect(page).toHaveURL('/home#extend');
    await expect(site).toHaveAttribute('data-journey', '4');
    await page.getByRole('link', { name: /Previous chapter/ }).tap();
    await expect(page).toHaveURL('/home#edit');
  });

  test('the returning chapter bar accepts a tap and Back can skip the finale', async ({ page }) => {
    await page.goto('/home');
    const site = page.locator(main);
    await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    const next = page.getByRole('link', { name: /Next chapter/ });
    const down = (await next.boundingBox())!;
    await page.locator('.astrid-beta').tap();
    await page.locator('.astrid-vision-brand').tap();
    await expect(site).toHaveAttribute('data-astrid-lifecycle', 'active');
    // Do not wait for the full-document snapshot to disappear. A real user
    // can press the arrow as soon as the incoming controls are on screen.
    await page.touchscreen.tap(down.x + down.width / 2, down.y + down.height / 2);
    await expect(page).toHaveURL('/home#generate');
    await expect(site).toHaveAttribute('data-journey', '2');
    await next.tap();
    await expect(site).toHaveAttribute('data-journey', '3');
    await next.tap();
    await expect(site).toHaveAttribute('data-journey', '4');
    await next.tap();
    await expect(site).toHaveAttribute('data-journey', '5');
    await page.locator('#vision a[href="/vision"]').tap();
    await expect(site).toHaveAttribute('data-astrid-lifecycle', 'retained');
    await page.evaluate(() => history.go(-2));
    await expect(page).toHaveURL('/home#extend');
    await expect(site).toHaveAttribute('data-journey', '4');
    await expect(next).toBeInViewport({ ratio: 1 });
    await page.getByRole('link', { name: /Previous chapter/ }).tap();
    await expect(site).toHaveAttribute('data-journey', '3');
    await expect(page).toHaveURL('/home#edit');
  });
});

test.describe('mobile chapter press during momentum', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, contextOptions: { reducedMotion: 'reduce' } });

  test('a held arrow follows the destination at contact through a native fling', async ({
    page,
    browserName,
  }) => {
    await page.goto('/home#edit');
    const site = page.locator(main);
    await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
    const next = page.getByRole('link', { name: /Next chapter/ });
    const box = (await next.boundingBox())!;
    await next.evaluate((link) => {
      link.addEventListener('touchstart', () =>
        link.setAttribute('data-pressed', link.getAttribute('href')!),
      );
    });
    if (browserName === 'chromium') {
      const cdp = await page.context().newCDPSession(page);
      for (let i = 0; i <= 5; i++) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: i === 0 ? 'touchStart' : 'touchMove',
          touchPoints: [{ x: 50, y: 160 + i * 56 }],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
      });
      // The pinned link can change while the thumb is still in contact.
      await page.waitForTimeout(200);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      // WebKit exposes only an atomic tap. Interrupt a native scroll
      // with the same button and check its actual destination at contact.
      await page.keyboard.press('PageUp');
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    }
    const pressed = (await next.getAttribute('data-pressed'))!;
    expect(['#extend', '#edit']).toContain(pressed);
    await expect(page).toHaveURL('/home' + pressed);
    await expect
      .poll(() => page.locator(pressed).evaluate((el) => Math.abs(el.getBoundingClientRect().top)))
      .toBeLessThan(2);
    await expect(site).toHaveAttribute('data-journey', pressed === '#extend' ? '4' : '3');
  });
});

test('all three chapter labels share the arrow baseline on a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent');
  const site = page.locator(main);
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  const centers = [];
  for (const chapter of [2, 3, 4]) {
    const down = site.locator('.j-page-links a:last-of-type');
    await down.click();
    await expect(site).toHaveAttribute('data-journey', String(chapter));
    await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 10_000 });
    const label = site.locator('.j-page-index > span').nth(chapter - 2);
    await expect(label).toHaveText(['Unlock Open Models', 'Create with agents', 'Customize everything'][chapter - 2]);
    await expect(site.locator('.j-page-links img')).toHaveCount(0);
    const offset = await label.evaluate((node) => {
      const center = (el: Element) => {
        const rect = el.getBoundingClientRect();
        return rect.top + rect.height / 2;
      };
      return center(node) - center(document.querySelector('.j-page-links a:last-of-type')!);
    });
    expect(Math.abs(offset)).toBeLessThan(1);
    centers.push(offset);
  }
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(0.25);
});

test.describe('hero thumbnail entrances', () => {
  test.use({ hasTouch: true });

  for (const phone of [false, true]) {
    test(`each hero thumbnail runs once on ${phone ? 'disclosure' : 'arrival'}`, async ({ page }) => {
      await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.addInitScript(() => {
        document.addEventListener('animationstart', (event) => {
          const el = event.target;
          if (!(el instanceof Element) || !event.animationName.startsWith('astrid-preview-')) return;
          const card = el.closest<HTMLElement>('article[data-callout]');
          if (card && el.closest('.astrid-callout-content')) {
            card.dataset.previewStarts = [...(card.dataset.previewStarts?.split(' ') ?? []), event.animationName].join(' ');
          }
        });
      });
      await page.goto('/home?experience=app');
      const site = page.locator(main);
      await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
        timeout: 60_000,
      });
      for (const [name, cue, count] of [
        ['timeline', 'trim', 1], ['effects', 'pulse', 1], ['models', 'shot', 1],
        ['community', 'cue', 3], ['workflows', 'patch', 2], ['tools', 'pop', 4],
      ] as const) {
        if (name === 'community') {
          await site.getByRole('button', { name: phone ? 'Switch to Agent' : 'Agent', exact: true }).click();
        }
        const card = site.locator('article[data-callout="' + name + '"]');
        const button = card.locator(':scope > .astrid-callout-content .astrid-callout-toggle');
        const starts = async () => (await card.getAttribute('data-preview-starts'))
          ?.split(' ').filter((value) => value === 'astrid-preview-' + cue).length ?? 0;
        if (phone) {
          expect(await starts()).toBe(0);
          await button.tap();
        }
        await expect.poll(starts).toBe(count);
        if (phone) {
          await button.tap();
          if (name === 'tools') {
            await button.tap();
            await expect.poll(starts).toBe(count * 2);
          }
        } else {
          await card.hover();
          await expect.poll(() => card.evaluate((node) =>
            node.getAnimations({ subtree: true }).filter((animation) =>
              animation instanceof CSSAnimation && animation.animationName.startsWith('astrid-preview-')
            ).length
          )).toBe(0);
          expect(await starts()).toBe(count);
        }
      }
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect.poll(() => site.locator('.astrid-callouts').evaluate((node) =>
        node.getAnimations({ subtree: true }).filter((animation) =>
          animation instanceof CSSAnimation && animation.animationName.startsWith('astrid-preview-')
        ).length
      )).toBe(0);
    });
  }
});

test.describe('desktop hero responses', () => {
  test.use({ hasTouch: false, isMobile: false, deviceScaleFactor: 1, viewport: { width: 1440, height: 900 } });

  test('each illustration responds to hover and keyboard focus, with one destination per card', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home?experience=app');
    await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    await page.evaluate(() => {
      document.addEventListener('animationstart', (event) => {
        if (!(event.target instanceof Element) || !event.animationName.startsWith('astrid-inspect-')) return;
        const card = event.target.closest<HTMLElement>('article[data-callout]');
        if (card) card.dataset.responses = [card.dataset.responses, event.animationName].join(' ');
      });
    });
    // The discover link immediately follows the three cards in both views.
    // Traverse back from there with real key presses. A script focus after
    // a pointer visit does not necessarily request a visible focus ring.
    const groups = [
      [['models', 'feed', 1], ['effects', 'comet', 1], ['timeline', 'scrub', 1]],
      [['workflows', 'route', 2], ['tools', 'pair', 4], ['community', 'sweep', 1]],
    ] as const;
    for (const [index, group] of groups.entries()) {
      if (index === 1) await page.getByRole('button', { name: 'Agent', exact: true }).click();
      const cards = group.map(([name, action, instances]) => {
        const card = page.locator(`article[data-callout="${name}"]`);
        const link = card.getByRole('link');
        const count = async () => (await card.getAttribute('data-responses'))
          ?.split(' ').filter((value) => value === 'astrid-inspect-' + action).length ?? 0;
        return { name, card, link, count, instances };
      });
      for (const { name, card, link, count, instances } of cards) {
        await expect(link).toHaveCount(1);
        await link.hover();
        await expect.poll(count).toBe(instances);
        if (name === 'models') {
          await expect(card.locator('.astrid-render-source canvas[data-ready]')).toHaveCount(1);
        }
        if (name === 'timeline') {
          await expect(card.locator('.astrid-edit-pointer svg')).toHaveCount(2);
          await expect(card.locator('.astrid-callout-preview')).toHaveText('');
        }
        await page.mouse.move(1, 1);
        await expect(link).toHaveCSS('--inspect-animation', 'none');
      }
      await page.locator('.j-discover').focus();
      for (const { link, count, instances } of cards) {
        await page.keyboard.press('Shift+Tab');
        await expect(link).toBeFocused();
        await expect.poll(count).toBe(2 * instances);
      }
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const logos = page.locator('.astrid-integration-logos');
    const icon = logos.locator('img').first();
    const box = (await icon.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await expect(logos.locator('a')).toHaveCount(0);
    await expect(logos).toHaveText('');
    await expect(logos.getByRole('img')).toHaveCount(4);
    await expect(logos.locator('..').getByRole('link')).toHaveCSS('--inspect-animation', 'none');
    await page.mouse.click(x, y);
    await expect(page).toHaveURL(/#generate$/);
  });

  test('letting go during development keeps the new picture and the next hover advances the gallery', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home?experience=app');
    const card = page.locator('article[data-callout="models"]');
    const gallery = card.locator('.astrid-render-gallery');
    const pictures = () => gallery.locator('img:visible').evaluateAll(nodes =>
      nodes.map(node => (node as HTMLImageElement).src));
    const source = card.locator('.astrid-render-source img');
    const idle = async () => {
      await expect.poll(() => gallery.evaluate(node => node.getAnimations({ subtree: true }).length)).toBe(0);
    };
    await expect(card.locator('canvas[data-ready]')).toBeAttached({ timeout: 60_000 });
    await idle();
    const before = await pictures();
    expect(before).toHaveLength(6);
    await card.hover();
    await expect.poll(() => source.evaluate(node => (node as HTMLImageElement).src)).not.toBe(before[0]);
    const incoming = await source.evaluate(node => (node as HTMLImageElement).src);
    await page.mouse.move(1, 1);
    await idle();
    expect(await pictures()).toEqual([incoming, ...before.slice(0, 5)]);
    await card.hover();
    await expect.poll(() => source.evaluate(node => (node as HTMLImageElement).src)).not.toBe(incoming);
    await expect.poll(async () => (await pictures())[2]).toBe(incoming);
    await page.mouse.move(1, 1);
    await idle();
    expect((await pictures()).slice(2, 4)).toEqual([incoming, before[0]]);
  });
});

test('scrolling up removes later turns without changing the user bubble color', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home?experience=agent');
  const root = page.locator(main);
  await expect(root.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const thread = page.locator('.j-thread');
  const opening = await thread.locator('[data-opening]').elementHandle();
  const assertColors = async (count: number) => {
    const prompts = thread.locator('.j-prompt');
    await expect(prompts).toHaveCount(count);
    const colors = await prompts.evaluateAll((items) => items.map((item) => {
      const { color, backgroundColor } = getComputedStyle(item);
      return [color, backgroundColor].join('/');
    }));
    expect(new Set(colors).size).toBe(1);
  };
  await go(page, 'generate', 2);
  await go(page, 'edit', 3);
  await go(page, 'extend', 4);
  await assertColors(4);
  await go(page, 'edit', 3);
  await assertColors(3);
  await expect(thread).not.toContainText('Animate this lake with Minimax H3.');
  await go(page, 'generate', 2);
  await assertColors(2);
  await expect(thread).not.toContainText('Slow the last two lake shots');
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await expect(root).toHaveAttribute('data-journey', '1');
  await assertColors(1);
  expect(await opening?.evaluate((node) => node.isConnected)).toBe(true);
  await expect(thread.locator('.astrid-example-result')).toBeInViewport({ ratio: 0.99 });
});
