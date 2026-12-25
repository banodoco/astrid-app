import { expect, test, type Page } from '@playwright/test';
import { fixJourneyTime } from './support/journeyTime';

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

test('phone playback keeps its frame and the reduced-motion hero fits after returning', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  const stage = page.locator('.astrid-editor-stage');
  await expect(stage).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60000,
  });
  const play = stage.locator('.astrid-preview-transport-outlet button[aria-label="Play"]');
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
  // The hero shots carry the transition. Only newly added clips may fade in.
  const original = page.locator('.astrid-timeline-surface [data-action-id^="light-study-"]');
  await expect(original).toHaveCount(3);
  expect(
    await original.evaluateAll((clips) => clips.map((clip) => getComputedStyle(clip).animationName)),
  ).not.toContain('astrid-clip-arrive');
  await go(page, 'edit', 4);
  await go(page, 'generate', 3);
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '7');
  await expect(page.locator('.j-shot video')).toHaveCount(1);
  await page.getByRole('button', { name: /Replay · Generate/ }).click();
  await expect(page.locator(main)).toHaveAttribute('data-journey-step', '0');
  await expect(page.locator('.j-shot video')).toHaveCount(0);
  const downloads: string[] = [];
  page.on('request', (request) => {
    if (/\/lake-0\d\.mp4$/.test(request.url())) downloads.push(request.url());
  });
  await expect(page.locator('.j-shot[data-landed=true]')).toHaveCount(5, {
    timeout: 24000,
  });
  await expect(page.locator('.astrid-timeline-surface [data-action-id^="lake-"]')).toHaveCount(5);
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

  test('the moving clouds behind Edit preserve the contrast of the description', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await fixJourneyTime(page, '2026-10-20T06:30:00Z');
    await page.goto('/home');
    await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60000,
    });
    // At this point in the dawn trip the chapter has switched to light ink
    // but the sky is still painting a sunlit cloud behind the paragraph.
    await page.evaluate(() => {
      const top = (id: string) => document.getElementById(id)!.getBoundingClientRect().top + scrollY;
      scrollTo(0, top('extend') + ((top('vision') - top('extend')) * 27) / 48);
    });
    await expect(page.locator(main)).toHaveAttribute('data-journey', '4');
    await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true');
    const description = page.locator('#edit .j-deck');
    await expect(description).toBeInViewport({ ratio: 0.99 });
    // Keep the text in layout and sample the actual composited sky behind it.
    const sky = await description.screenshot({
      scale: 'css',
      style: '#edit .j-deck { opacity: 0 !important }',
    });
    const minimum = await description.evaluate(async (el, png) => {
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
          for (const el of [heading, label]) {
            const fg = luminance(getComputedStyle(el).color);
            minimum = Math.min(minimum, Math.max(bg / fg, fg / bg));
          }
          if (Math.abs(bg - initial) > 0.5 && paper.getAnimations().length === 0) {
            return { switched: true, minimum, firstChapter };
          }
          // Full-density WebKit without a hardware GPU can take seconds to
          // present a frame. Keep sampling until the actual transition ends.
        } while (performance.now() - start < 20_000);
        // Distinguish a missed scroll from a long frame or an unfinished fade.
        return {
          switched: false,
          firstChapter,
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
    }
  });
});

test('keyboard traversal reaches each transcript and returns to the hero', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/home');
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-revealed', 'true', {
    timeout: 60000,
  });
  const first = page.getByRole('tab', { name: '3D view' });
  await page.keyboard.press('Tab');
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
  await page.locator('#generate').getByRole('button', { name: 'Pause' }).click();
  await expect(page.locator(main)).toHaveAttribute('data-journey-paused', 'true');
  await expect(page.locator('.j-shot video')).toHaveCount(0);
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
  for (const viewport of [{ width: 844, height: 390 }, upright]) {
    await page.setViewportSize(viewport);
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(viewport.width);
    // Both the editor layout and the row scale must respond to the new size.
    await expect
      .poll(() =>
        source.evaluate((el) => {
          const end = el.getBoundingClientRect().right;
          const edge = el.closest('.astrid-timeline-surface')!.getBoundingClientRect().right;
          return end <= edge && end > edge - 70;
        }),
      )
      .toBe(true);
    await expect(root).toHaveAttribute('data-journey', '4');
    await expect(root).toHaveAttribute('data-journey-step', step!);
    await expect(root).toHaveAttribute('data-journey-paused', 'true');
    expect(await handle!.evaluate((el) => el.isConnected)).toBe(true);
    await expect(page.locator('.j-stage')).toBeInViewport({ ratio: 0.99 });
  }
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

async function openEditTranscript(page: Page) {
  await page.goto('/home#edit');
  // On a short phone the link lands above the controls. Wait for the
  // editor layout before scrolling the transcript into reach.
  await expect(page.locator(main)).toHaveAttribute('data-journey', '4', { timeout: 60_000 });
  await expect(page.locator(main)).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-revealed', 'true', {
    timeout: 60000,
  });
  const edit = page.locator('#edit');
  await expect(edit.locator('audio')).toHaveCount(0);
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
  await go(page, 'vision', 5);
  await expect(audio).toHaveJSProperty('paused', true);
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
  await edit.getByRole('button', { name: /beat at 7 seconds/ }).click();
  await expect(edit.locator('audio')).toHaveJSProperty('paused', false);
  await expect(message).toHaveCount(0);
  await edit.locator('summary').click();
  await expect(edit.locator('audio')).toHaveCount(0);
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
