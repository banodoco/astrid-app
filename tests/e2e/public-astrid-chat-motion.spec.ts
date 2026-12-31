import { expect, test } from '@playwright/test';

test('the Agent conversation keeps one frame and one text layout on the return trip', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const sizes = isMobile ? [[390, 844], [820, 1042], [1180, 690], [820, 1042, 1180, 690]] : [[1440, 900]];
  for (const [width, height, rotatedWidth, rotatedHeight] of sizes) {
    await page.setViewportSize({ width, height });
    await page.goto('/home?experience=agent', { waitUntil: 'domcontentloaded' });
    const site = page.locator('.astrid-public-site');
    await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    const avatar = site.locator('.astrid-chat-surface [data-conversation-presentation] img').first();
    await expect(avatar).toBeVisible();
    await expect(site.locator('.astrid-callouts > article')).toHaveCount(3);
    await page.evaluate(() => document.fonts.ready);
    const composer = site.getByRole('textbox', { name: 'Message Astrid' });
    if (!isMobile) {
      await composer.fill('Keep the final shot still');
      await composer.blur();
    }

    // Track DOM identity as well as geometry. Two similarly sized windows
    // can otherwise crossfade at the endpoint without failing this test.
    await site.evaluate((root) => {
      const frame = root.querySelector('.j-chat-frame')!;
      const face = frame.querySelector('[data-conversation-presentation] img')!;
      const button = frame.querySelector('.j-chat-avatar')!;
      const thread = frame.querySelector('.j-thread')!;
      const script = frame.querySelector('.astrid-scripted-conversation')!;
      const prompt = thread.querySelector('[data-opening] .j-prompt')!;
      const reply = thread.querySelector('[data-opening] .j-bubble')!;
      const project = thread.querySelector('.astrid-example-result')!;
      const elements = [prompt, reply, project, project.querySelector('img')!, face, frame.querySelector('.j-chat-heading')!,
        frame.querySelector('.astrid-composer-field')!, frame.querySelector('input')!];
      const typography = () => [prompt, reply].map(node => {
        const style = getComputedStyle(node);
        return [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight, style.letterSpacing].join('/');
      }).join('|');
      const originalType = typography();
      const originalWidth = innerWidth;
      const readingWidth = script.clientWidth;
      const widths = new Set<number>();
      let left = false;
      function sample() {
        const away = root.getAttribute('data-journey') !== '1';
        if (away) left = true;
        if (root.querySelectorAll('.j-chat-frame').length !== 1 ||
            root.querySelector('.j-chat-frame') !== frame ||
            !frame.contains(script) || !frame.contains(thread) || !button.contains(face) ||
            !thread.contains(project) || !project.textContent?.includes('Light study') ||
            elements.some(el => !frame.contains(el)) || frame.querySelectorAll('[role=log]').length !== 1)
          root.setAttribute('data-test-replaced-chat', 'true');
        const owner = away ? '.j-inbox' : '.astrid-chat-surface';
        if (!frame.closest(owner) || !frame.getClientRects().length ||
            getComputedStyle(frame).visibility !== 'visible' || !Number(getComputedStyle(frame).opacity))
          root.setAttribute('data-test-chat-gap', 'true');
        const pic = (away ? button : face).getBoundingClientRect();
        const box = frame.getBoundingClientRect();
        if (frame.hasAttribute('data-launcher')) {
          const direction = away ? 'data-test-flew-out' : 'data-test-flew-home';
          if (away && Math.abs(script.clientWidth - readingWidth) > 1)
            root.setAttribute('data-test-reflow', `${readingWidth} → ${script.clientWidth}`);
          // WebKit can coalesce the entire middle of a flight into one
          // paint. Inspect the actual animation on the moving frame in
          // its local coordinates before the editor applies perspective.
          if (!root.hasAttribute(direction)) {
            const keys = frame.getAnimations().flatMap(animation =>
              (animation.effect as KeyframeEffect).getKeyframes().filter(key => key.clipPath));
            // Both directions use one continuous trip. Reaching the
            // closed mask before the final key makes the icon slide again.
            if (keys.length === 2 && keys[0].clipPath !== keys[1].clipPath) {
              if (away) {
                const mask = String(keys[1].clipPath);
                const inset = mask.match(/inset\(0px ([\d.]+)px ([\d.]+)px 0px round ([\d.]+)px/);
                const width = frame.clientWidth - Number(inset?.[1]);
                const height = frame.clientHeight - Number(inset?.[2]);
                if (!inset || width > 58 || width < 36 || Math.abs(width - height) > 3 ||
                    Number(inset?.[3]) < width / 2 - 1)
                  root.setAttribute('data-test-loose-window', JSON.stringify({ away, mask, width, height }));
              }
              root.setAttribute(direction, 'true');
            }
          }
        }
        // A request sent in flight is invisible to someone who looks at
        // the conversation as the new chapter lands.
        if (away && root.getAttribute('data-journey-settled') === 'true' &&
            !frame.hasAttribute('data-travelling') && frame.querySelector('.j-draft')?.textContent?.startsWith('Give me five'))
          root.setAttribute('data-test-visible-draft', 'true');
        if (!pic.width || pic.left + pic.width / 2 < box.left || pic.top + pic.height / 2 < box.top ||
            pic.left + pic.width / 2 > box.right || pic.top + pic.height / 2 > box.bottom)
          root.setAttribute('data-test-lost-icon', 'true');
        if (getComputedStyle(button.querySelector('img')!).content.includes('mink-front'))
          root.setAttribute('data-test-front-facing', 'true');
        if (innerWidth === originalWidth && typography() !== originalType)
          root.setAttribute('data-test-retyped', typography());
        // A persistent outer frame can still conceal a swap of its
        // contents. The same turn must be laid out and fully painted.
        if (frame.querySelectorAll('.j-chat-heading').length !== 1 ||
            frame.querySelectorAll('.astrid-example-result').length !== 1)
          root.setAttribute('data-test-double-heading', 'true');
        if (frame.hasAttribute('data-travelling') && !frame.hasAttribute('data-launcher')) {
          for (const el of [script, thread, prompt, reply, project]) {
            const style = getComputedStyle(el);
            if (style.visibility !== 'visible' || Number(style.opacity) < .99 || !el.getClientRects().length)
              root.setAttribute('data-test-hidden-turn', el.className);
          }
        }
        if (left && !away) {
          widths.add(script.clientWidth);
          if (!frame.hasAttribute('data-travelling') && box.width > 200) {
            root.setAttribute('data-test-return-layouts', String(widths.size));
            return;
          }
        }
        requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    });

    if (isMobile) await page.getByRole('link', { name: /Next chapter/ }).tap();
    else await page.mouse.wheel(0, height);
    await expect(site).toHaveAttribute('data-journey', '2');
    await expect(site).toHaveAttribute('data-journey-settled', 'true');
    const messenger = site.locator('.j-messenger');
    await expect(messenger).toHaveAttribute('data-open', String(!isMobile));
    await expect(messenger.locator('.j-chat-avatar')).toBeInViewport();
    if (isMobile) {
      if (rotatedWidth) {
        await page.setViewportSize({ width: rotatedWidth, height: rotatedHeight });
        await expect(site.locator('.j-rooms')).toHaveCSS('width', rotatedWidth + 'px');
      }
      await expect.poll(() => messenger.locator('.j-chat-frame').evaluate((el) => {
        const face = el.querySelector('.j-chat-avatar')!.getBoundingClientRect();
        const frame = el.getBoundingClientRect();
        // The Agent frame clips from its header corner, keeping the
        // text at a fixed width all the way down to the portrait.
        if (el.hasAttribute('data-travelling') || !getComputedStyle(el).clipPath.startsWith('inset('))
          return Infinity;
        return Math.abs(frame.left - face.left) + Math.abs(frame.top - face.top);
      })).toBeLessThan(1);
      await page.getByRole('link', { name: /Previous chapter/ }).tap();
    } else {
      await expect(site).toHaveAttribute('data-test-visible-draft', 'true');
      await expect(messenger.getByRole('article', { name: 'Light study project' })).toBeInViewport();
      await expect(messenger.locator('.j-exchange[data-current="true"]')).toContainText('Give me five views of the lake');
      await page.mouse.wheel(0, -height);
    }
    await expect(site).toHaveAttribute('data-journey', '1');
    await expect(site).toHaveAttribute('data-test-return-layouts', '1');
    await expect(site.locator('.j-thread .j-exchange')).toHaveCount(1);
    // WebKit's intersection ratio includes the editor's perspective
    // transform. Measure the actual message edges against the scrollport.
    await expect(site.locator('.j-exchange[data-opening] .j-prompt')).toBeInViewport();
    await expect(site.getByRole('article', { name: 'Light study project' })).toBeInViewport();
    await expect.poll(() => site.locator('.j-thread').evaluate((el) => {
      const area = el.getBoundingClientRect();
      const request = el.querySelector('.j-prompt')!.getBoundingClientRect();
      const project = el.querySelector('.astrid-example-result')!.getBoundingClientRect();
      return Math.max(Math.abs(el.scrollTop), area.top - request.top, project.bottom - area.bottom);
    })).toBeLessThan(1.5);
    if (isMobile) {
      expect(await site.getAttribute('data-test-reflow')).toBeNull();
      expect(await site.getAttribute('data-test-loose-window')).toBeNull();
      expect(await site.getAttribute('data-test-flew-out')).toBe('true');
      expect(await site.getAttribute('data-test-flew-home')).toBe('true');
    }
    if (!isMobile) await expect(composer).toHaveValue('Keep the final shot still');
    await expect(site.locator('.astrid-callouts > article').last()).toBeInViewport();
    expect(await site.getAttribute('data-test-chat-gap')).toBeNull();
    expect(await site.getAttribute('data-test-lost-icon')).toBeNull();
    expect(await site.getAttribute('data-test-replaced-chat')).toBeNull();
    expect(await site.getAttribute('data-test-front-facing')).toBeNull();
    expect(await site.getAttribute('data-test-double-heading')).toBeNull();
    expect(await site.getAttribute('data-test-retyped')).toBeNull();
    expect(await site.getAttribute('data-test-hidden-turn')).toBeNull();
  }
});

test('the phone launcher stays where the Agent window lands', async ({ isMobile, page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent', { waitUntil: 'domcontentloaded' });
  const site = page.locator('.astrid-public-site');
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  await page.evaluate(() => document.fonts.ready);
  const minimize = site.locator('.astrid-minimize');
  if (isMobile) await minimize.tap();
  else await minimize.click();
  await expect(site).toHaveAttribute('data-audience', 'app');
  const drift = await site.evaluate(async (root) => {
    const launcher = root.querySelector('.astrid-agent-launcher')!;
    const points = [];
    const start = performance.now();
    // Sample at least two settled paints even when WebKit coalesces
    // frames while the old editor tears down its animated layers.
    while (performance.now() - start < 1150 || (points.length < 2 && performance.now() - start < 2300)) {
      await new Promise(requestAnimationFrame);
      if (root.hasAttribute('data-phone-fold') || getComputedStyle(launcher).visibility === 'hidden') continue;
      const rect = launcher.getBoundingClientRect();
      points.push([rect.left + rect.width / 2, rect.top + rect.height / 2]);
    }
    if (points.length < 2) throw new Error('The launcher never settled');
    const [x, y] = points.at(-1)!;
    return Math.max(...points.map(([a, b]) => Math.hypot(a - x, b - y)));
  });
  expect(drift).toBeLessThan(2);
});

test('the desktop Agent portrait stays solid until the launcher takes over', async ({ isMobile, page }) => {
  test.skip(isMobile, 'The touch layout folds the frame directly into the launcher.');
  await page.setViewportSize({ width: 1440, height: 760 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent', { waitUntil: 'domcontentloaded' });
  const site = page.locator('.astrid-public-site');
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  const result = await site.evaluate(async (root) => {
    const host = root.querySelector('.astrid-chat-surface')!;
    const frame = host.querySelector('.j-chat-frame')!;
    const start = performance.now();
    let folded = false;
    root.querySelector<HTMLButtonElement>('.astrid-minimize')!.click();
    while (performance.now() - start < 4000) {
      await new Promise(requestAnimationFrame);
      if (root.getAttribute('data-audience') !== 'app') continue;
      if (!host.contains(frame)) {
        const messenger = frame.closest('.j-messenger');
        return { folded, visible: !!messenger && getComputedStyle(messenger).visibility === 'visible' &&
          Number(getComputedStyle(messenger).opacity) === 1 };
      }
      // A slow frame can skip the last 16% of the transition. Check
      // for a pending fade on the owner as well as its current paint.
      const style = getComputedStyle(host);
      const portrait = getComputedStyle(host, '::before');
      if (portrait.visibility !== 'visible' || portrait.backgroundImage === 'none') return 'lost portrait';
      const fading = host.getAnimations().some(animation =>
        (animation.effect as KeyframeEffect).getKeyframes().some(key => key.opacity === '0'));
      if (fading || style.visibility !== 'visible' || Number(style.opacity) < .99) return 'blink';
      folded = true;
    }
    return 'frame never arrived';
  });
  expect(result).toEqual({ folded: true, visible: true });
  await expect(site.locator('.j-inbox .j-chat-avatar')).toBeInViewport();
});
