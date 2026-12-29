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
    root.querySelector('#extend')!.scrollIntoView({ behavior: 'instant' });
    // Inspect the browser's three actual cues on one paint. This also
    // catches losing the outgoing panel before it has moved behind the film.
    const start = performance.now();
    while (performance.now() - start < 4000) {
      await new Promise(requestAnimationFrame);
      const stage = root.querySelector('.j-stage[data-fan]');
      if (!stage) continue;
      const timing = (selector: string, name: string) => {
        const animation = stage.querySelector(selector)?.getAnimations()
          .find(a => a instanceof CSSAnimation && a.animationName === name);
        const timing = animation?.effect?.getTiming();
        return timing && { start: timing.delay, end: timing.delay + Number(timing.duration) };
      };
      const chat = timing('.j-incoming path', 'j-plug-in');
      const example = timing('.j-layer-card', 'j-unfold-example');
      const output = timing('.j-outgoing path', 'j-plug-in');
      if (chat && example && output) return { retained: score.isConnected, chat, example, output };
    }
    throw new Error('The chat, example and output did not share the transition.');
  });
  expect(handoff.retained).toBe(true);
  expect(handoff.chat.start).toBeGreaterThan(0);
  expect(Math.abs(handoff.example.start - handoff.chat.end)).toBeLessThan(2);
  expect(handoff.output.start).toBeGreaterThan(handoff.example.start);
  expect(Math.abs(handoff.example.end - handoff.output.start)).toBeLessThan(60);
  await expect(site.locator('.j-cable')).toHaveAttribute('data-positioned', '');
  await expect(site.locator('.j-layer-card')).toBeInViewport();
  await expect(site).toHaveAttribute('data-journey-settled', 'true');
  await site.locator('#edit').evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
  await expect(site).toHaveAttribute('data-journey', '3');
  await expect(site).toHaveAttribute('data-journey-settled', 'true');
  expect(await strip!.evaluate(el => el.isConnected && el === document.querySelector('.astrid-timeline-surface'))).toBe(true);
  await expect(site.locator('.j-rhythm')).toBeVisible();
  await expect(site.locator('.j-stack')).toHaveCount(0);
});

test('returning to a pinned example restarts the wire before the sheet, even mid-reversal', async ({ page }) => {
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
      root.querySelector('#edit')!.scrollIntoView({ behavior: 'instant' });
      await until(() => root.getAttribute('data-journey') === '3' && (quick || !first.isConnected));
      root.querySelector('#extend')!.scrollIntoView({ behavior: 'instant' });
      await until(() => root.getAttribute('data-journey') === '4' && !!root.querySelector('.j-cable[data-arriving]'));
      const sheet = root.querySelector('.j-layer-card')!;
      const output = root.querySelector('.j-outgoing path')!;
      return {
        retained: sheet === first,
        hidden: sheet.getBoundingClientRect().width < 2,
        retracted: Number.parseFloat(getComputedStyle(output).strokeDashoffset),
      };
    }, quick);
    expect(start).toEqual({ retained: quick, hidden: true, retracted: 1 });
    await expect(wire).not.toHaveAttribute('data-routing');
  }
});

test('returning home trades one full-size chat icon for the other while the three wires reconnect', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
  const site = page.locator('.astrid-public-site');
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  await expect(site.locator('.astrid-agent-launcher')).toBeVisible();
  await site.locator('#generate').evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(site).toHaveAttribute('data-journey-settled', 'true');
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
    window.scrollTo({ top: 0, behavior: 'instant' });
    let missing = false;
    let arrived = false;
    let offset = Infinity;
    while (performance.now() - start < 4500) {
      // The launcher follows the editor in its own frame callback. Read
      // the painted placement after that callback, including on slow WebKit.
      await new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      if (root.getAttribute('data-journey') !== '1') continue;
      if (!visible(launcher) && !visible(avatar)) missing = true;
      if (!arrived && visible(launcher)) {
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
