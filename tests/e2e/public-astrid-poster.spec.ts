import { expect, test } from '@playwright/test';
import { fixJourneyTime } from './support/journeyTime';

test('the opening poster hands off directly to the picture on a slow night load', async ({ page, isMobile }) => {
  await fixJourneyTime(page, '2026-03-20T23:00:00Z');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/astrid/light-study/first-light.mp4', async route => {
    await waiting;
    await route.continue().catch(() => undefined);
  });

  // Sampling just the settled state misses the opaque loading layer that
  // used to show for a single frame between the poster and the live film.
  await page.addInitScript(() => {
    const sample = () => {
      const stage = document.querySelector<HTMLElement>('.astrid-editor-stage');
      const surface = stage?.querySelector('.astrid-player-surface > div');
      if (stage?.dataset.revealed === 'true' && surface) {
        const poster = getComputedStyle(surface, '::after').backgroundImage !== 'none';
        const cover = surface.querySelector('[data-testid="preview-first-frame-cover"]');
        if (poster && !stage.dataset.testSawPoster) stage.dataset.testSawPoster = 'yes';
        if (!poster && cover && Number(getComputedStyle(cover).opacity) > 0) stage.dataset.testSawBlink = 'yes';
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  const stage = page.locator('.astrid-editor-stage');
  const play = stage.getByRole('button', { name: 'Play', exact: true });
  try {
    await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
    await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 45_000 });
    await expect(stage).toHaveAttribute('data-test-saw-poster', 'yes');
    await expect(stage).toHaveAttribute('data-astrid-media-ready', 'false');
    await expect(play).toBeInViewport();
  } finally {
    release();
  }
  // Hit the visible control directly. Scrolling a sticky player into
  // view before clicking it can advance the journey in Chromium.
  const box = await play.boundingBox();
  if (!box) throw new Error('The playback control disappeared during handoff');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (isMobile) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await expect(stage).toHaveAttribute('data-astrid-media-ready', 'true', { timeout: 15_000 });
  await expect.poll(() => stage.locator('.astrid-player-surface > div').first().evaluate(
    el => getComputedStyle(el, '::after').backgroundImage,
  )).toBe('none');
  await expect.poll(() => stage.locator('[data-preview-presented-frame]').first().evaluate(
    el => Number(el.getAttribute('data-preview-presented-frame')),
  )).toBeGreaterThan(5);
  await expect(stage).not.toHaveAttribute('data-test-saw-blink');
  await expect(stage.getByTestId('preview-first-frame-cover')).toHaveCount(0);
});

test('the mobile monitor holds its own frame through Generate, before and after Play', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
  const site = page.locator('.astrid-public-site');
  const host = site.locator('.astrid-player-surface > div').first();
  const play = site.getByRole('button', { name: 'Play', exact: true });
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 45_000 });
  const step = async (direction: 'Next' | 'Previous') => {
    await site.getByRole('link', { name: new RegExp(direction + ' chapter') }).click();
    await expect(site).toHaveAttribute('data-journey', direction === 'Next' ? '2' : '1');
    if (direction === 'Next') await expect(site).toHaveAttribute('data-journey-settled', 'true');
    else await play.click({ trial: true });
  };
  const opening = () => host.evaluate(el => getComputedStyle(el, '::after').backgroundImage);
  const poster = await opening();
  expect(poster).toContain('url(');
  await step('Next');
  expect(await opening()).toBe(poster);
  await step('Previous');
  expect(await opening()).toBe(poster);

  await play.click();
  await expect.poll(() => host.locator('[data-preview-presented-frame]').first().evaluate(
    el => Number(el.getAttribute('data-preview-presented-frame')),
  )).toBeGreaterThan(3);
  await expect.poll(opening).toBe('none');
  await step('Next');
  const still = host.locator(':scope > .astrid-frame-hold');
  await expect(still).toHaveCount(1);
  const frame = await still.getAttribute('data-frame');
  expect(Number(frame)).toBeGreaterThan(0);
  // Force the last offscreen decode to race the pause. Even a newer
  // marker must not release the still over a discarded backing surface.
  const marker = host.locator('[data-preview-presented-frame]').first();
  const pausedFrame = await marker.evaluate((el, captured) => {
    const film = el.parentElement!.querySelector<HTMLElement>('canvas, video')!;
    const previous = el.getAttribute('data-preview-presented-frame')!;
    film.style.opacity = '0';
    el.setAttribute('data-preview-presented-frame', String(Number(captured) + 1));
    return previous;
  }, frame);
  await step('Previous');
  await expect(still).toBeVisible();
  await expect(still).toHaveAttribute('data-frame', frame!);
  await expect(still).toHaveCSS('pointer-events', 'none');
  // The opening film has a bright cream backdrop. A cleared or black
  // backing store can pass visibility and geometry checks on its own.
  expect(await still.evaluate((node: HTMLCanvasElement) => {
    const pixel = node.getContext('2d')!.getImageData(20, 20, 1, 1).data;
    return pixel[3] === 255 && pixel[0] + pixel[1] + pixel[2] > 300;
  })).toBe(true);
  await marker.evaluate((el, paused) => {
    el.setAttribute('data-preview-presented-frame', paused);
    el.parentElement!.querySelector<HTMLElement>('canvas, video')!.style.removeProperty('opacity');
  }, pausedFrame);
  await play.click();
  await expect(still).toHaveCount(0);
  await expect.poll(opening).toBe('none');
});

test.describe('desktop editor', () => {
  test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

  for (const audience of ['app', 'agent']) {
    test(`desktop ${audience} reserves each visible pane before downloading the editor`, async ({ page }) => {
      let mount!: () => void;
      const waiting = new Promise<void>(resolve => { mount = resolve; });
      await page.route(/\/(?:preview-editor-[\da-f]+\.js|PublicAstridMountedEditor(?:\.tsx|-[\w-]+\.js))(?:\?.*)?$/, async route => {
        await waiting;
        await route.continue().catch(() => undefined);
      });
      const stage = page.locator('.astrid-editor-stage');
      const masks = stage.locator('.astrid-pane-skeleton:visible');
      const panes = ['player', 'inspector', 'timeline'];
      if (audience === 'agent') panes.push('chat');
      const boxes = () => stage.evaluate((el, names) => names.flatMap(name => {
        const box = el.querySelector('.astrid-' + name + '-surface')!.getBoundingClientRect();
        return [box.x, box.y, box.width, box.height];
      }), panes);
      let before: number[];
      try {
        await page.goto('/home?experience=' + audience, { waitUntil: 'domcontentloaded' });
        await expect(stage).toHaveAttribute('data-revealed', 'false');
        await expect(masks).toHaveCount(panes.length);
        for (const pane of panes) {
          const mask = stage.locator('.astrid-' + pane + '-surface .astrid-pane-skeleton');
          await expect(mask).toBeInViewport();
          await expect(mask).toHaveAttribute('aria-hidden', 'true');
          await expect(mask).toHaveCSS('pointer-events', 'none');
        }
        before = await boxes();
      } finally {
        mount();
      }
      await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 45_000 });
      await expect(masks).toHaveCount(0);
      const after = await boxes();
      expect(Math.max(...after.map((value, i) => Math.abs(value - before[i])))).toBeLessThan(2);
    });
  }

  test('the first player frame keeps the same width and framing through a delayed Agent decode', async ({ page }) => {
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/astrid/light-study/first-light.mp4', async route => {
      await waiting;
      await route.continue().catch(() => undefined);
    });
    const stage = page.locator('.astrid-editor-stage');
    const film = stage.locator('.astrid-player-surface .__remotion-player').first();
    let before;
    try {
      await page.goto('/home?experience=agent', { waitUntil: 'domcontentloaded' });
      await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 45_000 });
      await expect(stage).toHaveAttribute('data-astrid-media-ready', 'false');
      before = await film.boundingBox();
      const fit = await stage.locator('.astrid-player-surface > div').first().evaluate(el => {
        const style = getComputedStyle(el, '::after');
        return { fit: style.backgroundSize, repeat: style.backgroundRepeat, position: style.backgroundPosition };
      });
      expect(fit).toEqual({ fit: 'contain', repeat: 'no-repeat', position: '50% 50%' });
    } finally {
      release();
    }
    await expect(stage).toHaveAttribute('data-astrid-media-ready', 'true', { timeout: 15_000 });
    const after = await film.boundingBox();
    if (!before || !after) throw new Error('Film missing during handoff');
    expect(Math.abs(after.width - before.width)).toBeLessThan(1);
    expect(Math.abs(after.height - before.height)).toBeLessThan(1);
  });
});

test('the reserved monitor reveals the opening shot together with its controls, tracks and labels', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  let mount!: () => void;
  let decode!: () => void;
  const editor = new Promise<void>(resolve => { mount = resolve; });
  const film = new Promise<void>(resolve => { decode = resolve; });
  await page.route(/\/(?:preview-editor-[\da-f]+\.js|PublicAstridMountedEditor(?:\.tsx|-[\w-]+\.js))(?:\?.*)?$/, async route => {
    await editor;
    await route.continue().catch(() => undefined);
  });
  await page.route('**/astrid/light-study/first-light.mp4', async route => {
    await film;
    await route.continue().catch(() => undefined);
  });

  // Sampling the outer box alone misses a change of scale inside it. Measure
  // both edges of the orange ball in the same scanline of the actual page.
  const stage = page.locator('.astrid-editor-stage');
  const monitor = stage.locator('.astrid-player-surface');
  try {
    await page.goto('/home', { waitUntil: 'domcontentloaded' });
    await expect(monitor).toBeInViewport();
    await expect(stage).toHaveAttribute('data-revealed', 'false');
    const box = (await monitor.boundingBox())!;
    const clip = { x: box.x, y: box.y + box.height / 2, width: box.width, height: 1 };
    const edges = async () => {
      const strip = await page.screenshot({ clip, scale: 'css' });
      return page.evaluate(async (png) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        const { data } = ctx.getImageData(0, 0, canvas.width, 1);
        const orange = [];
        for (let x = 0; x < canvas.width; x++) {
          const i = x * 4;
          if (data[i] > 145 && data[i] - data[i + 2] > 80) orange.push(x);
        }
        return [orange[0] ?? -1, orange.at(-1) ?? -1];
      }, strip.toString('base64'));
    };
    // The loading shell has the final size, but no isolated picture.
    await expect(monitor.locator(':scope > div').first()).toBeHidden();
    const skeleton = stage.locator('.astrid-phone-skeleton');
    const phone = await page.evaluate(() => matchMedia('(max-width: 640px)').matches);
    if (phone) {
      await expect(skeleton).toBeVisible();
      await expect(skeleton).toHaveAttribute('aria-hidden', 'true');
      await expect(skeleton.locator('.astrid-ghost-chip')).toHaveCount(3);
      for (const part of ['tabs', 'track', 'launcher']) {
        await expect(skeleton.locator(`.astrid-ghost-${part}`)).toBeVisible();
      }
    } else {
      await expect(skeleton).toBeHidden();
    }
    await stage.evaluate(el => {
      const probe = () => {
        if (el.getAttribute('data-revealed') !== 'true') return requestAnimationFrame(probe);
        const ready = (sel: string) => {
          const node = el.querySelector(sel);
          return !!node?.getBoundingClientRect().width && getComputedStyle(node).visibility === 'visible';
        };
        el.setAttribute('data-first-frame', String(
          ready('.astrid-player-surface > div')
          && ready('.astrid-preview-transport-outlet .astrid-preview-transport button')
          && ready('.astrid-timeline-surface .timeline-scroll')
          && ready('.astrid-inspector-surface')
          && [...el.querySelectorAll('.astrid-callout[data-compact]')].every(label => getComputedStyle(label).opacity === '1')
        ));
      };
      probe();
    });
    mount();
    await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', { timeout: 45_000 });
    await expect(stage).toHaveAttribute('data-astrid-media-ready', 'false');
    await expect(stage).toHaveAttribute('data-first-frame', 'true');
    await expect(skeleton).toBeHidden();
    const shown = (await monitor.boundingBox())!;
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      expect(Math.abs(shown[key] - box[key])).toBeLessThan(2);
    }
    const initial = await edges();
    expect(initial[0]).toBeGreaterThan(0);
    expect(initial[1] - initial[0]).toBeGreaterThan(box.width / 5);
    decode();
    await expect(stage).toHaveAttribute('data-astrid-media-ready', 'true', { timeout: 15_000 });
    const current = await edges();
    expect(Math.abs(current[0] - initial[0])).toBeLessThanOrEqual(2);
    expect(Math.abs(current[1] - initial[1])).toBeLessThanOrEqual(2);
    // A native video has a slightly different colour profile in WebKit.
    // Wait for a real advance before exchanging the two paused pictures.
    const picture = monitor.locator(':scope > div').first();
    await expect(picture).not.toHaveAttribute('data-astrid-advanced', '');
    expect(await picture.evaluate(el => getComputedStyle(el, '::after').backgroundImage)).toContain('url(');
  } finally {
    mount();
    decode();
  }
});
