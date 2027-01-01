import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, contextOptions: { reducedMotion: 'reduce' }, deviceScaleFactor: 1 });

test('compact Split View shows the illustration inside every opened card', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1042 });
  await page.goto('/home?experience=app');
  const site = page.locator('.astrid-public-site');
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  await page.setViewportSize({ width: 590, height: 820 });
  for (const audience of ['app', 'agent']) {
    if (audience === 'agent') await site.getByRole('button', { name: 'Switch to Agent' }).tap();
    const notes = site.locator(`.astrid-callouts[data-audience="${audience}"] article[data-compact]`);
    await expect(notes).toHaveCount(3);
    for (const note of await notes.all()) {
      const toggle = note.getByRole('button', { name: /Details about/ });
      await toggle.tap();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(note.locator('.astrid-callout-preview')).toBeInViewport({ ratio: .99 });
      await expect(note.locator('.astrid-callout-link')).toBeVisible();
      await toggle.tap();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    }
  }
  await page.setViewportSize({ width: 820, height: 1042 });
  await expect(site.locator('.astrid-callouts article[data-compact]')).toHaveCount(0);
  await expect(site.locator('.astrid-callouts article .astrid-callout-preview:visible')).toHaveCount(3);
});

test('tablet wires wind in before cards cross the editor and reconnect on the new side', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 820, height: 1042 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent', { waitUntil: 'domcontentloaded' });
  const site = page.locator('.astrid-public-site');
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  const cards = site.locator('.astrid-callouts');
  const toggle = site.locator('.astrid-audience-switch');
  const connected = () => expect.poll(() => cards.evaluate(root =>
    [...root.querySelectorAll<SVGPathElement>('path[data-callout]')].filter(path =>
      path.dataset.connectorTarget === path.dataset.callout &&
      Number(getComputedStyle(path.parentElement!).opacity) === 1 &&
      parseFloat(getComputedStyle(path).strokeDashoffset) === 0 &&
      path.getTotalLength() > 5 &&
      path.parentElement!.querySelector('[data-tip="landed"]')
    ).length)).toBe(3);

  for (const [width, height] of [[820, 1042], [1180, 690]]) {
    await page.setViewportSize({ width, height });
    await connected();
    for (const audience of ['App', 'Agent']) {
      await cards.evaluate((root, target) => {
        root.removeAttribute('data-retracted');
        root.removeAttribute('data-wire-error');
        // Inspect the SVG after each write. Sampling a separate frame loop can
        // pair a new card position with the previous frame's wire on WebKit.
        const trace = new MutationObserver(() => {
          if (root.getAttribute('data-audience') !== target) return;
          const paths = [...root.querySelectorAll<SVGPathElement>('path[data-callout]')];
          if (paths.length !== 3) return;
          const visible = paths.find(path =>
            Number(getComputedStyle(path.parentElement!).opacity) > 0 && path.getTotalLength() > 1);
          if (!visible) root.setAttribute('data-retracted', 'true');
          const crossing = [...root.querySelectorAll('[data-layout-moving]')].some(card =>
            card.getAnimations().some(animation => {
              const progress = animation.effect?.getComputedTiming().progress;
              return progress != null && progress > .02 && progress < .97;
            }));
          if (crossing && visible) root.setAttribute('data-wire-error', visible.dataset.callout!);
          if (paths.every(path => path.dataset.connectorTarget === path.dataset.callout)) trace.disconnect();
        });
        trace.observe(root, { subtree: true, attributes: true, attributeFilter: ['d', 'data-connector-target'] });
      }, audience.toLowerCase());
      await toggle.getByRole('button', { name: audience, exact: true }).tap();
      await expect(cards).toHaveAttribute('data-audience', audience.toLowerCase());
      await connected();
      expect(await cards.getAttribute('data-retracted'), `${width} × ${height} to ${audience}`).toBe('true');
      expect(await cards.getAttribute('data-wire-error'), `${width} × ${height} to ${audience}`).toBeNull();
    }
    // Interrupt a crossing. No hidden wire should flash back at full length.
    await toggle.getByRole('button', { name: 'App', exact: true }).tap();
    await expect(cards.locator('g[opacity="0"] > path[data-callout]')).toHaveCount(3);
    await toggle.getByRole('button', { name: 'Agent', exact: true }).tap();
    await expect(cards).toHaveAttribute('data-audience', 'agent');
    await connected();
  }
});

test('tablet cards keep their illustrations, explanations and primary panels visible', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('/home?experience=app');
  const site = page.locator('.astrid-public-site');
  await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  await page.evaluate(() => document.fonts.ready);
  const cards = site.locator('.astrid-callouts > article');
  const toggle = site.locator('.astrid-audience-switch');

  for (const audience of ['app', 'agent']) {
    if (audience === 'agent') await toggle.getByRole('button', { name: 'Agent' }).tap();
    await expect(site.locator('.astrid-callouts')).toHaveAttribute('data-audience', audience);
    await expect(cards).toHaveCount(3);
    // Include both Split View and the viewport left when Safari's controls are open.
    for (const [width, height] of [
      [744, 1031], [768, 780], [768, 922], [768, 1024], [820, 775], [820, 1042],
      [820, 1078], [820, 1180], [834, 1194], [1024, 1366],
      [1024, 609], [1024, 768], [1133, 642], [1180, 690], [1180, 820], [1366, 1024],
    ]) {
      await page.setViewportSize({ width, height });
      if (audience === 'app') {
        await expect.poll(() => site.evaluate(root => {
          const player = root.querySelector('.astrid-player-surface')!.getBoundingClientRect();
          const inspector = root.querySelector('.astrid-inspector-surface')!.getBoundingClientRect();
          return player.width > 0 && player.right < inspector.left;
        }), `Player and inspector sit side by side at ${width}×${height}`).toBe(true);
        const inspector = site.locator('.astrid-inspector-surface [data-clip-inspector-read-only]');
        await expect.poll(() => inspector.evaluate(el => {
          const viewport = el.parentElement!.getBoundingClientRect();
          const parts = el.querySelectorAll(':scope > :first-child .truncate, [role="tablist"] > [role="tab"]');
          return [...parts].filter(part => {
            const box = part.getBoundingClientRect();
            return box.height >= 15 && box.width > 0 && box.top >= viewport.top && box.bottom <= viewport.bottom &&
              box.left >= viewport.left && box.right <= viewport.right && part.scrollWidth <= part.clientWidth + 1;
          }).map(part => part.textContent);
        }), `Complete clip header and controls at ${width}×${height}`).toEqual([
          'First light', 'Effects', 'Timing', 'Position', 'Audio',
        ]);
      }
      await expect.poll(() => cards.evaluateAll((articles) => {
        const top = document.querySelector('.astrid-brand')!.getBoundingClientRect().bottom;
        const bottom = document.querySelector('.j-page-rule')!.getBoundingClientRect().top;
        const editor = document.querySelector('.astrid-editor-stage')!.getBoundingClientRect();
        return articles.filter(article => {
          const box = article.getBoundingClientRect();
          const picture = article.querySelector('.astrid-callout-preview, .astrid-integration-logos');
          if (!picture) return true;
          const body = article.querySelector('p')!;
          const image = picture.getBoundingClientRect();
          const link = article.querySelector('a')!;
          const hit = document.elementFromPoint(image.left + image.width / 2, image.top + image.height / 2);
          const inside = [picture, link, body].every(part => {
            const rect = part.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && rect.left >= box.left && rect.right <= box.right &&
              rect.top >= box.top && rect.bottom <= box.bottom;
          });
          const overlap = (other: DOMRect) => Math.min(box.right, other.right) - Math.max(box.left, other.left) > 2 &&
            Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top) > 2;
          const audience = article.closest('.astrid-callouts')!.getAttribute('data-audience');
          const inset = Math.min(box.right, editor.right) - Math.max(box.left, editor.left);
          const detached = innerWidth > innerHeight && inset < (audience === 'app' ? 28 : 60);
          // In Agent mode the chat is the primary surface; the editor recedes behind it.
          const panels = audience === 'app'
            ? ['.astrid-player-surface', '.astrid-inspector-surface', '.astrid-timeline-surface']
            : ['.astrid-chat-surface'];
          const coversPanel = panels.some(selector => overlap(document.querySelector(selector)!.getBoundingClientRect()));
          const coversCard = articles.some(other => other !== article && overlap(other.getBoundingClientRect()));
          return detached || !inside || !body.textContent?.trim() || image.height < 32 || !link.contains(hit) ||
            coversPanel || coversCard || box.left < 0 || box.right > innerWidth || box.top < top || box.bottom > bottom;
        }).map(article => article.getAttribute('data-callout'));
      }), `${audience} cards detached, missing or obscured at ${width}×${height}`).toEqual([]);
      expect(await page.evaluate(() => scrollY)).toBe(0);
    }
  }
  await toggle.getByRole('button', { name: 'App' }).tap();
  await expect(site.locator('.astrid-callouts')).toHaveAttribute('data-audience', 'app');
});
