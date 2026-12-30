import { expect, test } from '@playwright/test';

test('Edit lends its timeline to the stack and the request reaches the example before Runtime', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=app#edit', { waitUntil: 'domcontentloaded' });
  const site = page.locator('.astrid-public-site');
  await expect(site).toHaveAttribute('data-journey', '3');
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
  const strip = await site.locator('.astrid-timeline-surface').elementHandle();
  const handoff = await site.evaluate(async root => {
    const score = root.querySelector('.j-rhythm')!;
    if (root.hasAttribute('data-chapter-deck')) location.hash = 'extend';
    else root.querySelector('#extend')!.scrollIntoView({ behavior: 'instant' });
    // Inspect the browser's three actual cues on one paint. This also
    // catches losing the outgoing panel before it has travelled offscreen.
    const start = performance.now();
    while (performance.now() - start < 4000) {
      await new Promise(requestAnimationFrame);
      const stage = root.querySelector('.j-stage[data-fan]');
      if (!stage) continue;
      const timing = (selector: string, name: string) => {
        const animation = stage.querySelector(selector)?.getAnimations()
          .find(a => a instanceof CSSAnimation && a.animationName === name);
        const timing = animation?.effect?.getTiming();
        const start = timing?.delay ?? 0;
        return timing && { start, end: start + Number(timing.duration) };
      };
      const chat = timing('.j-incoming path', 'j-plug-in');
      const example = timing('.j-layer-card', 'j-unfold-example') ?? timing('.j-layer-scene', 'j-load-example');
      const output = timing('.j-outgoing path', 'j-plug-in');
      if (chat && example && output) return { retained: score.isConnected, chat, example, output };
    }
    throw new Error('The chat, example and output did not share the transition.');
  });
  expect(handoff.retained).toBe(true);
  expect(handoff.chat.start).toBeGreaterThan(0);
  expect(Math.abs(handoff.example.start - handoff.chat.end)).toBeLessThan(2);
  expect(handoff.chat.end - handoff.chat.start).toBeGreaterThan(400);
  expect(handoff.output.end - handoff.output.start).toBeGreaterThan(600);
  expect(handoff.output.start - handoff.example.end).toBeCloseTo(120, 0);
  await expect(site.locator('.j-cable')).toHaveAttribute('data-positioned', '');
  await expect(site.locator('.j-layer-card')).toBeInViewport();
  await expect(site).toHaveAttribute('data-journey-settled', 'true');
  await site.locator('#edit').evaluate(el => {
    if (el.closest('[data-chapter-deck]')) location.hash = el.id;
    else el.scrollIntoView({ behavior: 'instant' });
  });
  await expect(site).toHaveAttribute('data-journey', '3');
  await expect(site).toHaveAttribute('data-journey-settled', 'true');
  expect(await strip!.evaluate(el => el.isConnected && el === document.querySelector('.astrid-timeline-surface'))).toBe(true);
  await expect(site.locator('.j-rhythm')).toBeVisible();
  await expect(site.locator('.j-stack')).toHaveCount(0);
});

test('returning to a pinned example restarts the wire and keeps the sheet intact mid-reversal', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=app#extend', { waitUntil: 'domcontentloaded' });
  const site = page.locator('.astrid-public-site');
  await expect(site).toHaveAttribute('data-journey', '4');
  await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
  await site.locator('#example-2').click();
  const wire = site.locator('.j-stack[data-layer="2"] .j-cable');
  await expect(wire).toHaveAttribute('data-direct', 'true');
  await expect(wire).not.toHaveAttribute('data-routing');
  for (const quick of [true, false]) {
    const start = await site.evaluate(async (root, quick) => {
      const first = root.querySelector('.j-layer-card')!;
      const until = async (test: () => boolean) => {
        const deadline = performance.now() + 5000;
        while (!test()) {
          if (performance.now() > deadline) throw new Error('Chapter did not change');
          await new Promise(requestAnimationFrame);
        }
      };
      if (root.hasAttribute('data-chapter-deck')) location.hash = 'edit';
      else root.querySelector('#edit')!.scrollIntoView({ behavior: 'instant' });
      await until(() => root.getAttribute('data-journey') === '3' && (quick || !first.isConnected));
      const film = root.querySelector('.astrid-timeline-surface')!.getBoundingClientRect();
      if (root.hasAttribute('data-chapter-deck')) location.hash = 'extend';
      else root.querySelector('#extend')!.scrollIntoView({ behavior: 'instant' });
      await until(() => root.getAttribute('data-journey') === '4' && !!root.querySelector('.j-cable[data-arriving]'));
      const sheet = root.querySelector('.j-layer-card')!;
      const output = root.querySelector('.j-outgoing path')!;
      const box = sheet.getBoundingClientRect();
      const dock = sheet.parentElement!.getBoundingClientRect();
      return {
        retained: sheet === first,
        full: Math.abs(box.width - dock.width) < 1 && Math.abs(box.height - dock.height) < 1,
        tucked: box.top >= film.top && box.bottom <= film.bottom && box.left >= film.left && box.right <= film.right,
        clip: getComputedStyle(sheet).clipPath,
        retracted: Number.parseFloat(getComputedStyle(output).strokeDashoffset),
      };
    }, quick);
    expect(start.retained).toBe(quick);
    expect(start.full).toBe(true);
    expect(start.clip).toBe('none');
    if (!quick) expect(start.tucked).toBe(true);
    expect(start.retracted).toBe(1);
    await expect(wire).not.toHaveAttribute('data-routing');
  }
});

test('one App portrait opens without rewrapping and returns while the three wires reconnect', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
  const site = page.locator('.astrid-public-site');
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  await expect(site.locator('.astrid-agent-launcher')).toBeVisible();
  const departure = await site.evaluate(async root => {
    const launcher = root.querySelector('.astrid-agent-launcher')!;
    const frame = root.querySelector('.j-chat-frame')!;
    const thread = frame.querySelector('.j-thread')!;
    const portrait = frame.querySelector('.j-chat-avatar img')!;
    const anchor = launcher.getBoundingClientRect();
    const initial = portrait.getBoundingClientRect();
    const offset = Math.hypot(
      anchor.left + anchor.width / 2 - initial.left - initial.width / 2,
      anchor.top + anchor.height / 2 - initial.top - initial.height / 2,
    );
    const widths = new Set([thread.clientWidth]);
    const generate = root.querySelector('#generate')!;
    if (root.hasAttribute('data-chapter-deck')) location.hash = generate.id;
    else generate.scrollIntoView({ behavior: 'instant' });
    const start = performance.now();
    const missing: { chapter: string | null; visibility: string; size: number }[] = [];
    let moving = false;
    while (performance.now() - start < 3000) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      widths.add(thread.clientWidth);
      const { visibility } = getComputedStyle(portrait);
      const size = portrait.getBoundingClientRect().width;
      if (!portrait.isConnected || visibility !== 'visible' || size < 30 || frame.querySelector('.j-thread') !== thread)
        missing.push({ chapter: root.getAttribute('data-journey'), visibility, size });
      moving ||= frame.getAnimations().some(a => 'transitionProperty' in a && a.transitionProperty === 'transform');
      if (root.getAttribute('data-journey') === '2' && root.getAttribute('data-journey-settled') === 'true') break;
    }
    return { offset, missing, moving, widths: [...widths], open: !!frame.closest('[data-open="true"]') };
  });
  expect(departure.offset).toBeLessThan(2);
  expect(departure.missing).toEqual([]);
  expect(departure.widths).toHaveLength(1);
  if (departure.open) expect(departure.moving).toBe(true);
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(site).toHaveAttribute('data-journey-settled', 'true');
  if (!departure.open) {
    // Keep the tap target on the visible disc even on a wide tablet.
    const button = site.locator('.j-chat-heading');
    await expect.poll(() => button.evaluate(el =>
      Math.abs(el.clientWidth - el.querySelector('.j-chat-avatar')!.clientWidth))).toBeLessThan(2);
  }
  const result = await site.evaluate(async root => {
    const launcher = root.querySelector('.astrid-agent-launcher')!;
    const avatar = root.querySelector('.j-chat-avatar')!;
    const reconnecting = new Set<Element>();
    const started = (event: Event) => {
      if ((event as AnimationEvent).animationName === 'astrid-connector-draw' &&
          event.target instanceof Element && event.target.matches('.astrid-callout-connectors path')) {
        reconnecting.add(event.target);
      }
    };
    root.addEventListener('animationstart', started);
    const visible = (el: Element) => getComputedStyle(el).visibility === 'visible';
    const start = performance.now();
    if (root.hasAttribute('data-chapter-deck')) location.hash = 'tour-start';
    else window.scrollTo({ top: 0, behavior: 'instant' });
    let missing = false;
    let arrived = false;
    let offset = Infinity;
    while (performance.now() - start < 4500) {
      // The launcher follows the editor in its own frame callback. Read
      // the painted placement after that callback, including on slow WebKit.
      await new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      if (root.getAttribute('data-journey') !== '1') continue;
      if (!visible(avatar) || !avatar.isConnected) missing = true;
      if (!arrived && visible(launcher) && !root.querySelector('.j-messenger[data-returning]')) {
        const a = avatar.getBoundingClientRect();
        const b = launcher.getBoundingClientRect();
        offset = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width));
        arrived = true;
      }
      if (arrived && reconnecting.size === 3) break;
    }
    root.removeEventListener('animationstart', started);
    return { missing, offset, wires: reconnecting.size };
  });
  expect(result.missing).toBe(false);
  expect(result.wires).toBe(3);
  expect(result.offset).toBeLessThan(4);
});

test.describe('desktop editor', () => {
  test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 900 } });

  test('the example centres beside the stack when chat closes and returns above it on reopen', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home?experience=app#extend', { waitUntil: 'domcontentloaded' });
    const site = page.locator('.astrid-public-site');
    await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
    await site.locator('#example-1').click();
    await expect(site.locator('.j-stack')).toHaveAttribute('data-highlight', '1');
    await expect(site.locator('.j-cable')).toHaveAttribute('data-routing', 'true');
    await expect(site.locator('.j-cable')).not.toHaveAttribute('data-routing');
    const measure = () => site.evaluate(root => {
      const box = (selector: string) => root.querySelector(selector)!.getBoundingClientRect();
      const stack = box('.j-stack');
      const card = box('.j-work');
      const chat = box('.j-chat-heading');
      const wire = box('.j-cable');
      const socket = (selector: string) => wire.top + Number(root.querySelector(selector)!.getAttribute('cy'));
      return {
        top: card.top,
        centre: Math.abs(card.top + card.height / 2 - stack.top - stack.height / 2),
        gap: chat.top - card.bottom,
        error: Math.max(
          Math.abs(socket('.j-incoming circle:first-of-type') - chat.top),
          Math.abs(socket('.j-incoming circle:last-of-type') - card.bottom),
          Math.abs(socket('.j-outgoing circle:first-of-type') - card.top - card.height * 0.53),
        ),
      };
    });
    const open = await measure();
    expect(open.centre).toBeGreaterThan(80);
    const toggle = site.locator('.j-chat-heading');
    await toggle.click();
    await expect.poll(async () => (await measure()).centre).toBeLessThan(1);
    await expect.poll(async () => (await measure()).error).toBeLessThan(2);
    expect((await measure()).gap).toBeGreaterThan(0);
    await toggle.click();
    await expect.poll(async () => Math.abs((await measure()).top - open.top)).toBeLessThan(1);
    await expect.poll(async () => (await measure()).error).toBeLessThan(2);
  });

  test('every desktop audience change lands three fresh rings, even after returning home', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
    const site = page.locator('.astrid-public-site');
    await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    await site.evaluate(root => {
      root.addEventListener('animationstart', event => {
        if ((event as AnimationEvent).animationName === 'astrid-reconnect-ring' &&
            event.target instanceof SVGCircleElement) event.target.setAttribute('data-test-ring', 'yes');
      });
    });
    for (const audience of ['Agent', 'App', 'Agent', 'App']) {
      await site.evaluate(root => root.querySelectorAll('[data-test-ring]').forEach(el => el.removeAttribute('data-test-ring')));
      await site.getByRole('button', { name: audience, exact: true }).click();
      await expect(site.locator('circle[data-test-ring]')).toHaveCount(3);
      if (audience === 'Agent') {
        await site.locator('#generate').evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
        await expect(site).toHaveAttribute('data-journey', '2');
        await expect(site).toHaveAttribute('data-journey-settled', 'true');
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await expect(site).toHaveAttribute('data-journey', '1');
        await expect(site.locator('.astrid-callout-dot-end[data-tip="landed"]')).toHaveCount(3);
      }
    }
  });
});

test.describe('phone layer examples', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('the layer labels slide from their own plates after landing and tuck back on return', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home?experience=app#edit', { waitUntil: 'domcontentloaded' });
    const site = page.locator('.astrid-public-site');
    await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
    const sample = (opening: boolean) => site.evaluate(async (root, opening) => {
      const target = opening ? 'extend' : 'edit';
      const stage = root.querySelector('.j-stage')!;
      const plates = ['.j-runtime', '.j-agent', '.astrid-timeline-surface', '.astrid-inspector-surface', '.astrid-player-surface'];
      // WebKit can paint after the entire return. Catch the style change
      // before the next frame and sample the five transitions together.
      const labels = await new Promise<NodeListOf<Element>>((resolve, reject) => {
        const observer = new MutationObserver(() => {
          const tags = stage.querySelectorAll(`[data-leaving="${!opening}"] .j-layer-button span`);
          if (!stage.hasAttribute('data-fan') || !tags.length) return;
          observer.disconnect();
          clearTimeout(timeout);
          resolve(tags);
        });
        const timeout = setTimeout(() => {
          observer.disconnect();
          reject(new Error('Missing layer labels on the way to ' + target));
        }, 5000);
        observer.observe(stage, { subtree: true, childList: true, attributeFilter: ['data-fan', 'data-leaving'] });
        if (root.hasAttribute('data-chapter-deck')) location.hash = target;
        else root.querySelector('#' + target)!.scrollIntoView({ behavior: 'instant' });
      });
      return Array.from(labels, (label, i) => {
        const panel = root.querySelector(plates[i])!;
        const moves = (el: Element) => el.getAnimations().filter(a => a instanceof CSSTransition);
        const slide = moves(label).find(a => a.transitionProperty === 'translate')!;
        const landing = moves(panel).find(a => ['transform', 'translate'].includes(a.transitionProperty))!;
        if (!slide?.effect || !landing?.effect) throw new Error(`Missing ${label.textContent} move to ${target}`);
        const { delay = 0, duration } = slide.effect.getTiming();
        const motions = [...moves(label), ...moves(panel)].map(move => ({ move, time: move.currentTime }));
        motions.forEach(({ move }) => move.pause());
        const at = (time: number) => {
          motions.forEach(({ move }) => { move.currentTime = time; });
          const tag = label.getBoundingClientRect();
          const face = panel.getBoundingClientRect();
          return {
            hidden: getComputedStyle(label).visibility === 'hidden',
            left: tag.left,
            inside: tag.left > face.left && tag.right < face.right && tag.top > face.top && tag.bottom < face.bottom,
          };
        };
        const first = at(Math.max(0, delay - 1));
        const dock = at(opening ? delay + 1 : 200);
        const end = at(delay + Number(duration));
        motions.forEach(({ move, time }) => { move.currentTime = time; move.play(); });
        return { first, dock, end, delay, landed: Number(landing.effect!.getComputedTiming().endTime) };
      });
    }, opening);
    for (const opening of [true, false]) {
      const labels = await sample(opening);
      expect(labels).toHaveLength(5);
      if (opening) expect(new Set(labels.map(tag => tag.delay)).size).toBe(5);
      for (const { first, dock, end, delay, landed } of labels) {
        expect(first.hidden).toBe(opening);
        expect(dock.hidden).toBe(!opening);
        expect(end.hidden).toBe(!opening);
        if (opening) {
          expect(delay).toBeGreaterThanOrEqual(landed);
          expect(dock.inside).toBe(true);
          expect(end.left).toBeLessThan(dock.left);
        } else {
          expect(end.left).toBeGreaterThan(first.left);
        }
      }
      await expect(site).toHaveAttribute('data-journey-settled', 'true');
    }
  });

  test('mobile shows the framed request and loading dots before the first cable lands', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home#edit');
    const site = page.locator('.astrid-public-site');
    await expect(site).toHaveAttribute('data-journey-settled', 'true', { timeout: 60_000 });
    const start = await site.evaluate(async root => {
      if (root.hasAttribute('data-chapter-deck')) location.hash = 'extend';
      else root.querySelector('#extend')!.scrollIntoView({ behavior: 'instant' });
      const limit = performance.now() + 4000;
      while (performance.now() < limit) {
        await new Promise(requestAnimationFrame);
        const frame = root.querySelector('.j-layer-card');
        if (!frame) continue;
        const wait = frame.querySelector('.j-layer-wait')!;
        const box = frame.getBoundingClientRect();
        const bounds = frame.parentElement!.getBoundingClientRect();
        const dots = Array.from(wait.children).filter(el => el.getBoundingClientRect().width > 0);
        return {
          full: Math.abs(box.width - bounds.width) < 1 && Math.abs(box.height - bounds.height) < 1,
          waiting: getComputedStyle(wait).visibility === 'visible' && Number(getComputedStyle(wait).opacity) > 0,
          highlighted: frame.closest('.j-stack')!.hasAttribute('data-highlight'),
          dots: dots.length,
          title: frame.querySelector('.j-layer-title strong')?.textContent,
        };
      }
      throw new Error('Missing layer card');
    });
    expect(start).toEqual({ full: true, waiting: true, highlighted: false, dots: 3, title: 'Image to video' });
    await expect(site.locator('.j-cable')).not.toHaveAttribute('data-routing');
    await expect(site.locator('.j-stack')).toHaveAttribute('data-highlight', '0');
    await expect(site.locator('.j-layer-wait')).toBeHidden();
    await expect(site.locator('.j-layer-media .j-nodes')).toBeVisible();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await site.locator('#example-2').tap();
    await expect(site.locator('.j-stack')).toHaveAttribute('data-layer', '2');
    await expect(site.locator('.j-layer-wait')).toBeHidden();
    await expect(site.locator('.j-layer-card')).toBeVisible();
  });

  test('mobile keeps the tool frame and both sides of the request loop when changing layers', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/home#extend', { waitUntil: 'domcontentloaded' });
    const stack = page.locator('.j-stack');
    const wire = stack.locator('.j-cable');
    await expect(wire).toHaveAttribute('data-positioned', '', { timeout: 60_000 });
    await expect(wire).not.toHaveAttribute('data-routing');
    const card = await stack.locator('.j-layer-card').elementHandle();
    if (!card) throw new Error('Missing example frame');
    // Sample the frame through withdrawal, the new request and its return.
    await card.evaluate(el => {
      const start = el.getBoundingClientRect();
      const sample = () => {
        const area = el.getBoundingClientRect();
        if (area.width < start.width - 1 || area.height < start.height - 1) el.setAttribute('data-test-collapsed', '');
        if (el.isConnected && !el.hasAttribute('data-test-done')) requestAnimationFrame(sample);
      };
      sample();
    });
    for (const layer of [1, 2, 3, 4, 0]) {
      await stack.locator('#example-' + layer).tap();
      // The visitor's destination lights before the old card withdraws.
      // Its result must still wait for the cable to make contact.
      const plate = ['.j-runtime', '.j-agent', '.astrid-timeline-surface', '.astrid-inspector-surface', '.astrid-player-surface'][layer];
      await expect(stack).toHaveAttribute('data-highlight', String(layer));
      await expect(page.locator(plate)).toHaveCSS('outline-color', 'rgb(255, 122, 46)');
      await expect(wire).toHaveAttribute('data-routing', 'true');
      await expect(stack).toHaveAttribute('data-layer', String(layer));
      await expect(wire).not.toHaveAttribute('data-routing');
      const result = await wire.evaluate((el, index) => {
        const frame = el.parentElement!.querySelector('.j-layer-card')!.getBoundingClientRect();
        const label = document.getElementById('example-' + index)!.getBoundingClientRect();
        const [up, down] = el.querySelectorAll('g');
        const visible = (g: Element) => getComputedStyle(g).visibility === 'visible' &&
          Number(getComputedStyle(g).opacity) > 0 && parseFloat(getComputedStyle(g.querySelector('path')!).strokeDashoffset) === 0;
        const socket = (selector: string) => {
          const { x, y, width, height } = el.querySelector(selector)!.getBoundingClientRect();
          return { x: x + width / 2, y: y + height / 2 };
        };
        return {
          both: visible(up) && visible(down),
          right: Math.abs(socket('.j-incoming circle:last-of-type').x - frame.right),
          left: Math.abs(socket('.j-outgoing circle:first-of-type').x - frame.left),
          label: Math.abs(socket('.j-outgoing circle:last-of-type').y - label.top - label.height / 2),
          gap: socket('.j-outgoing circle:last-of-type').x - socket('.j-outgoing polyline').x,
        };
      }, layer);
      expect(result.both).toBe(true);
      expect(result.gap).toBeGreaterThan(11);
      expect(Math.max(result.right, result.left, result.label)).toBeLessThan(2);
    }
    expect(await card.evaluate(el => {
      el.setAttribute('data-test-done', '');
      return el.isConnected && !el.hasAttribute('data-test-collapsed');
    })).toBe(true);
  });
});
