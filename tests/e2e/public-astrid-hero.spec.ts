import { expect, test, type Locator, type Page } from '@playwright/test';
import { fixJourneyTime } from './support/journeyTime';

const question = 'Animate this lake with Minimax H3.';

// Use the rendered coordinates on this sticky page. Auto-scrolling a
// target to the viewport center can also advance the chapter.
async function pointAt(page: Page, target: Locator) {
  await expect(target).toBeInViewport();
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
}

async function open(page: Page, url = '/home?experience=app') {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
}

test.beforeEach(async ({ page }) => {
  await fixJourneyTime(page);
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('the first hero layout has its opening fonts before the editor loads', async ({ page }) => {
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector('.astrid-hero-subtitle')) return;
      observer.disconnect();
      const faces = Array.from(document.fonts)
        .map(face => [face.family.replace(/["']/g, ''), face.status]);
      document.documentElement.dataset.initialFonts = JSON.stringify(Object.fromEntries(faces));
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
  const root = page.locator('html[data-initial-fonts]');
  const fonts = JSON.parse((await root.getAttribute('data-initial-fonts'))!);
  expect(fonts['Inter Intro']).toBe('loaded');
  expect(fonts['Departure Mono Cue']).toBe('loaded');
  // Only the hosted theme defines this headline font.
  if ('Bosch Intro' in fonts) expect(fonts['Bosch Intro']).toBe('loaded');
});

test('a stalled hosted headline font cannot block the Home controls', async ({ page }) => {
  await page.addInitScript(() => {
    const load = document.fonts.load.bind(document.fonts);
    document.fonts.load = (font, text) => {
      if (!font.includes('Bosch Intro')) return load(font, text);
      document.documentElement.dataset.headlinePending = 'true';
      return new Promise<FontFace[]>(() => {});
    };
  });
  await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-headline-pending', 'true');
  await expect(page.locator('.astrid-hero-subtitle')).toBeVisible();
  await page.locator('.astrid-audience-switch').getByRole('button', { name: 'Agent', exact: true }).click();
  await expect(page.locator('.astrid-public-site')).toHaveAttribute('data-audience', 'agent');
});

test('the hero ignores retired comparison links and keeps the selected presentation', async ({ page }) => {
  await open(page, '/home?experience=app&hero=experiments&mix=&type=compare');
  await page.keyboard.press('h');
  await page.keyboard.press('o');
  await expect(page.locator('#astrid-type-tester, [data-hx], .hx-panel')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Hero experiments' })).toHaveCount(0);
  const clip = page.locator('.clip-action[data-clip-id="light-study-01"]');
  await expect(clip.locator('img')).toHaveCount(1);
  await expect(clip.locator('.truncate')).toBeHidden();
  const inspector = page.locator('.astrid-inspector-surface [data-clip-inspector-read-only]');
  await expect(inspector).toContainText('First light');
  await expect(inspector.getByText('Read only', { exact: true })).toBeHidden();
  await page.locator('.clip-action[data-clip-id="light-study-02"]').click();
  await expect(inspector).toContainText('Passing shapes');
  await expect(inspector.getByText('Read only', { exact: true })).toBeHidden();
  const app = page.locator('[data-card-audience="app"]');
  await expect(app.locator('h2')).toHaveText([
    'Run models locally', 'Live-code visuals', 'Agentic editing',
  ]);
  const heights = (side: string) => page.locator('[data-card-audience="' + side + '"] .astrid-callout-preview')
    .evaluateAll(previews => previews.map(preview => preview.clientHeight));
  const originals = await heights('app');
  expect(Math.min(...originals)).toBeGreaterThan(70);
  await page.locator('.astrid-audience-switch').getByRole('button', { name: 'Agent', exact: true }).click();
  await expect.poll(() => heights('agent')).toEqual(originals);
  await expect(page.locator('[data-card-audience="agent"] h2')).toContainText(['Reusable workstreams']);
});

test('App cards connect to the Astrid launcher and the top of the second clip and morph by position', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page);
  const slots = page.locator('article[data-callout]');
  await expect(page.locator('.astrid-callout-connectors [data-tip="landed"]')).toHaveCount(3);
  const nodes = await slots.elementHandles();
  const ids = () => Promise.all(nodes.map(node => node.getAttribute('data-callout')));
  expect(await ids()).toEqual(['models', 'effects', 'timeline']);
  const checkPins = () => expect.poll(() => page.evaluate(() => {
    const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const gutter = document.querySelector('.astrid-timeline-surface [data-track-label]')!.parentElement!.getBoundingClientRect();
    const launcher = rect('[data-astrid-agent-launcher]');
    const card = rect('article[data-callout="models"]');
    const second = rect('.clip-action[data-clip-id="light-study-02"]');
    const models = rect('.astrid-callout-dot-end[data-callout="models"]');
    const cable = document.querySelector<SVGPathElement>('path[data-callout="models"]')!;
    const origin = cable.getPointAtLength(0).matrixTransform(cable.getScreenCTM()!);
    const edit = rect('.astrid-callout-dot-end[data-callout="timeline"]');
    const editingCard = rect('article[data-callout="timeline"]');
    const line = document.querySelector<SVGPathElement>('path[data-callout="timeline"]')!;
    const point = (distance: number) => line.getPointAtLength(distance).matrixTransform(line.getScreenCTM()!);
    const start = point(0);
    const leaving = point(6);
    const arriving = point(line.getTotalLength() - 6);
    return {
      centered: Math.abs(origin.x - card.right) < 1 && Math.abs(origin.y - card.top - card.height / 2) < 1,
      icon: Math.abs(models.left + models.width / 2 - launcher.left) < 2
        && Math.abs(models.top + models.height / 2 - (launcher.top + launcher.height / 2)) < 2,
      editing: Math.abs(edit.left + edit.width / 2 - (second.left + second.width / 2)) < 2
        && Math.abs(edit.top + edit.height / 2 - second.top) < 2,
      routing: Math.abs(start.x - editingCard.left) < 2 && Math.abs(start.y - (editingCard.top + editingCard.height / 2)) < 2
        && leaving.x < start.x - 5 && Math.abs(leaving.y - start.y) < 1
        && arriving.y < second.top - 4 && Math.abs(arriving.x - (second.left + second.width / 2)) < 2,
      positions: Math.abs(card.left - (gutter.left + gutter.width / 2)) < 2
        && card.right < launcher.left && editingCard.bottom < second.top,
    };
  })).toEqual({ centered: true, icon: true, editing: true, routing: true, positions: true });
  await checkPins();
  const modelsCard = page.locator('article[data-callout="models"]');
  await pointAt(page, modelsCard.locator('h2'));
  await expect(modelsCard.locator('p')).toHaveCSS('opacity', '1');
  await checkPins();
  await page.mouse.move(10, 10);
  await expect(modelsCard.locator('p')).toBeHidden();
  await checkPins();
  const toggle = page.locator('.astrid-audience-switch');
  const outgoing = await toggle.getByRole('button', { name: 'Agent', exact: true }).evaluate(async button => {
    (button as HTMLButtonElement).click();
    await new Promise(requestAnimationFrame);
    return [...document.querySelectorAll('article[data-callout] .astrid-callout-outgoing h2')]
      .map(title => title.textContent?.trim());
  });
  expect(outgoing).toEqual(['Live-code visuals', 'Agentic editing', 'Run models locally']);
  await expect.poll(ids).toEqual(['community', 'tools', 'workflows']);
  const workstreams = page.locator('article[data-callout="workflows"]');
  const checkWorkstreams = () => expect.poll(() => workstreams.evaluate(el => {
    const box = el.getBoundingClientRect();
    const wire = document.querySelector<SVGPathElement>('path[data-callout="workflows"]')!;
    const start = wire.getPointAtLength(0).matrixTransform(wire.getScreenCTM()!);
    return Math.hypot(start.x - box.right, start.y - box.top - box.height / 2);
  })).toBeLessThan(1);
  await expect(page.locator('.astrid-callout-connectors [data-tip="landed"]')).toHaveCount(3);
  await checkWorkstreams();
  await pointAt(page, workstreams.locator('h2'));
  await expect(workstreams.locator('p')).toHaveCSS('opacity', '1');
  await checkWorkstreams();
  await toggle.getByRole('button', { name: 'App', exact: true }).click();
  await expect.poll(ids).toEqual(['models', 'effects', 'timeline']);
  await checkPins();
});

test('the phone models note centers below the timeline and stays plugged in while open', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const note = page.locator('article[data-callout="models"]');
  const toggle = note.getByRole('button', { name: 'Details about Run models locally' });
  for (const [width, height] of [[390, 844], [320, 568], [430, 932]]) {
    await page.setViewportSize({ width, height });
    const check = () => expect.poll(() => note.evaluate(el => {
      const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const card = el.getBoundingClientRect();
      const frame = rect('.astrid-editor-stage');
      const strip = rect('.astrid-timeline-surface');
      const toggle = rect('article[data-callout="models"] button');
      const icon = rect('[data-astrid-agent-launcher]');
      const wire = document.querySelector<SVGPathElement>('path[data-callout="models"]')!;
      const point = (at: number) => wire.getPointAtLength(at).matrixTransform(wire.getScreenCTM()!);
      const start = point(0);
      const end = point(wire.getTotalLength());
      const dx = end.x - (icon.left + icon.width / 2);
      const dy = end.y - (icon.top + icon.height / 2);
      return {
        fits: Math.abs(card.width - Math.min(innerWidth * .735, 297, frame.width - 92)) < 1 && card.right < icon.left,
        centered: Math.abs(card.left + card.right - frame.left - frame.right) < 3 &&
          Math.abs(toggle.top + toggle.bottom - strip.bottom - frame.bottom) < 4,
        attached: Math.abs(start.x - card.right) < 1 && Math.abs(start.y - card.top - card.height / 2) < 1,
        rim: dx < 0 && dy > 0 && Math.abs(dx + dy) < 1 && Math.abs(Math.hypot(dx, dy) - icon.width / 2) < 1,
      };
    }), { message: 'Phone card and connector at ' + width }).toEqual({
      fits: true, centered: true, attached: true, rim: true,
    });
    await check();
    await toggle.click();
    await expect(note.locator('.astrid-render-scene')).toBeVisible();
    await expect.poll(() => note.evaluate(el =>
      el.querySelector('.astrid-render-scene')!.getBoundingClientRect().width /
        el.querySelector('.astrid-callout-preview')!.getBoundingClientRect().width,
    )).toBeGreaterThan(.88);
    await check();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const app = await note.boundingBox();
    const change = page.locator('.astrid-audience-phrase');
    await change.click();
    const tools = page.locator('article[data-callout="tools"]');
    await expect(tools).toBeVisible();
    await expect.poll(() => tools.boundingBox()).toEqual(app);
    await change.click();
    await expect(note).toBeVisible();
  }
});

test('the hero keeps the verb with open models across both modes', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  for (const [width, height] of [[1440, 900], [1180, 690], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    const subtitle = page.locator('.astrid-hero-subtitle');
    const change = subtitle.locator('.astrid-audience-phrase');
    for (const verb of ['powered', 'embedded']) {
      await expect(subtitle.locator('[data-pixels="verb"]')).toHaveText(verb);
      await expect.poll(() => subtitle.evaluate(copy => {
        const line = (selector: string) => copy.querySelector(selector)!.getBoundingClientRect().top;
        const verbTop = line('[data-pixels="verb"]');
        return Math.abs(line('.astrid-subtitle-shared') - verbTop) < 1 &&
          line('[data-pixels="ending"]') > verbTop + 10;
      })).toBe(true);
      await change.click();
    }
  }
});

test('Shared knowledge shows one person first and fills the second outline in place', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page);
  const pause = await page.addStyleTag({ content: '.astrid-beat-delivery * { animation-play-state: paused !important; }' });
  await page.locator('.astrid-audience-switch [data-audience="agent"]').click();
  const card = page.locator('article[data-callout="community"]');
  const users = card.locator('.astrid-beat-user');
  await expect(users).toHaveCount(2);
  await expect(users.first()).toHaveCSS('opacity', '1');
  await expect(card.locator('.astrid-beat-slot circle')).toBeVisible();
  await expect(users.last()).toHaveCSS('opacity', '0');
  const joining = card.locator('.astrid-beat-delivery[data-joining]');
  const timing = await joining.evaluate(el => {
    const [wire] = el.querySelector('.astrid-beat-share')!.getAnimations();
    const [person] = el.querySelector('.astrid-beat-user')!.getAnimations();
    return [wire.effect!.getComputedTiming().endTime, person.effect!.getTiming().delay];
  });
  expect(Number(timing[1])).toBeCloseTo(Number(timing[0]));
  await pause.evaluate(el => el.remove());
  await expect(users.last()).toHaveCSS('opacity', '1');
  await expect(users.last()).toHaveCSS('transform', 'none');
});

test('the pinned wordmark leaves the sky clear while the headline passes', async ({ page }) => {
  await open(page);
  const home = page.locator('.j-home-link');
  const heading = page.locator('#astrid-hero-title');
  await page.mouse.move(560, 40);
  await page.mouse.down();
  try {
    const top = (await heading.boundingBox())!.y;
    await page.evaluate(y => window.scrollTo({ top: y, behavior: 'instant' }), top);
    await expect(home).toBeVisible();
    await expect.poll(() => home.evaluate(el => getComputedStyle(el, '::before').backdropFilter)).toBe('none');
    await expect(heading).not.toHaveCSS('mask-image', 'none');
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await expect(home).toBeHidden();
    await expect(heading).toHaveCSS('mask-image', 'none');
  } finally {
    await page.mouse.up();
  }
});

test('the hero keeps the single thumbnail through the Light study handoff', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page);
  const first = page.locator('.clip-action[data-clip-id="light-study-01"]');
  await expect(first.locator('.truncate')).toBeHidden();
  await expect(first.locator('img')).toBeVisible();
  // Sample the old row even after the URL and the chapter have changed.
  const passage = await first.evaluate(async clip => {
    const root = clip.closest('.astrid-public-site')!;
    const track = root.querySelector('[data-track-label] .truncate')!;
    const ink = () => getComputedStyle(track).webkitTextFillColor;
    const original = ink();
    let moving = false;
    let continuous = true;
    location.hash = 'generate';
    const deadline = performance.now() + 6000;
    while (clip.isConnected && performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      if (!clip.isConnected || root.getAttribute('data-journey') !== '2') continue;
      moving = true;
      continuous &&= getComputedStyle(clip, '::before').backgroundImage === 'none'
        && getComputedStyle(clip.querySelector('.truncate')!).visibility === 'hidden'
        && clip.querySelector('img')!.getBoundingClientRect().width > 0
        && ink() === original;
    }
    return { moving, continuous, departed: !clip.isConnected };
  });
  expect(passage).toEqual({ moving: true, continuous: true, departed: true });
  await expect(page.locator('[data-action-id="lake-01"]')).toHaveCount(1);
  await page.evaluate(() => { location.hash = 'tour-start'; });
  await expect(first.locator('img')).toBeVisible();
  await expect(first.locator('.truncate')).toBeHidden();
});

test('the hero expands descriptions in place on hover and keyboard focus', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page);
  const card = page.locator('article[data-callout="timeline"]');
  const caption = card.locator('p');
  await expect(page.locator('.astrid-callout-connectors [data-tip="landed"]')).toHaveCount(3);
  await expect(caption).toBeHidden();
  await pointAt(page, card.locator('h2'));
  await expect(caption).toHaveCSS('opacity', '1');
  expect(await caption.evaluate(el => parseFloat(getComputedStyle(el).transitionDuration))).toBeGreaterThan(.3);
  await page.mouse.move(10, 10);
  await expect(caption).toBeHidden();
  await card.getByRole('link').focus();
  await expect(caption).toHaveCSS('opacity', '1');
});

test('the hero chat restores the prompt, reply, heading and request as one reading surface', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page, '/home?experience=agent');
  const chat = page.locator('.astrid-chat-surface');
  const heading = chat.locator('.j-chat-heading strong');
  const prompt = chat.locator('.j-prompt');
  const request = chat.getByRole('link', { name: question });
  const ink = () => chat.locator('.j-prompt > span:last-child,.j-bubble > span:last-child,.astrid-next > span:first-child')
    .evaluateAll(elements => elements.map(el => getComputedStyle(el).opacity));
  const background = () => prompt.evaluate(el => getComputedStyle(el).backgroundColor);
  const muted = await background();
  await expect(heading).toHaveCSS('opacity', '0.8');
  await expect.poll(ink).toEqual(['0.62', '0.62', '0.62']);
  await pointAt(page, prompt);
  await expect.poll(ink).toEqual(['1', '1', '1']);
  await expect(heading).toHaveCSS('opacity', '1');
  await expect.poll(background).not.toBe(muted);
  await pointAt(page, request);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect.poll(ink).toEqual(['1', '1', '1']);
  await page.mouse.move(10, 10);
  await expect.poll(ink).toEqual(['0.62', '0.62', '0.62']);
  await expect.poll(background).toBe(muted);
  await chat.getByRole('button', { name: /final shot/ }).focus();
  await page.keyboard.press('Tab');
  await expect(request).toBeFocused();
  await expect.poll(ink).toEqual(['1', '1', '1']);
  await request.press('Enter');
  const root = page.locator('.astrid-public-site');
  await expect(root).toHaveAttribute('data-journey', '4');
  await expect(page.locator('#example-0')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.j-exchange[data-current=true]')).toContainText(question);
  await expect(page.locator('.j-composer .j-draft')).toHaveCount(0);
  await page.goBack();
  await expect(root).toHaveAttribute('data-journey', '1');
  await expect(request).toBeInViewport();
});

test('the hero leaves the preview still with reduced motion and sends by click', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, '/home?experience=agent');
  const chat = page.locator('.astrid-chat-surface');
  await pointAt(page, chat.locator('.j-prompt'));
  await expect(chat.locator('.j-chat-heading strong')).toHaveCSS('opacity', '1');
  await expect(chat.getByRole('button', { name: 'Play final shot' })).toBeVisible();
  await chat.getByRole('link', { name: question }).click();
  await expect(page.locator('.astrid-public-site')).toHaveAttribute('data-journey', '4');
  await expect(page.locator('.j-exchange[data-current=true]')).toContainText(question);
});
