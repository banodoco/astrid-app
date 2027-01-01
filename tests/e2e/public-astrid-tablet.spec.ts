import { expect, test } from '@playwright/test';
import { roadmapVisionFixture } from '../fixtures/public-vision';

const tablets = [[744, 1133], [768, 1024], [820, 1180], [834, 1194], [1024, 1366]];
test.use({ deviceScaleFactor: 1, reducedMotion: 'reduce' });

test.describe('tablet touch layout', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('the opening leaves room above the action in split view and after rotation', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1078 });
    await page.goto('/home?experience=app');
    const site = page.locator('.astrid-public-site');
    await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    await page.evaluate(() => document.fonts.ready);
    for (const audience of ['app', 'agent']) {
      if (audience === 'agent') await site.locator('.astrid-audience-phrase').tap();
      await expect(site).toHaveAttribute('data-audience', audience);
      for (const [width, height] of [[500, 380], [540, 960], [850, 628], [1180, 718], [820, 1078]]) {
        await page.setViewportSize({ width, height });
        await expect.poll(() => site.evaluate(root => {
          const text = root.querySelector('.j-sheet .astrid-hero-subtitle')!;
          const copy = text.getBoundingClientRect();
          const action = root.querySelector('.j-sheet .astrid-button')!.getBoundingClientRect();
          const line = parseFloat(getComputedStyle(text).lineHeight);
          return Math.abs(copy.height - 2 * line) < 1 && text.scrollWidth <= text.clientWidth &&
            action.top - copy.bottom >= (innerHeight < 540 ? 8 : 12);
        }), { message: audience + ' ' + width + '×' + height }).toBe(true);
      }
    }
  });

  test('the same chapter controls fit both audiences and survive rotation through the tour', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 744, height: 1031 });
    await page.goto('/home?experience=app');
    const site = page.locator('.astrid-public-site');
    await expect(site.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
      timeout: 60_000,
    });
    const next = site.locator('.j-page-links a:last-child');
    const toggle = site.locator('.astrid-audience-switch');
    for (const [short, long] of tablets) {
      // Model the available height with browser controls open in both orientations.
      for (const [width, height] of [[short, long - 102], [long, short - 102]]) {
        await page.setViewportSize({ width, height });
        await expect(toggle).toBeInViewport({ ratio: 1 });
        await expect(next).toBeInViewport({ ratio: 1 });
        await expect(site.locator('.j-discover')).toBeHidden();
        const fits = await site.evaluate((root) => {
          const box = (s: string) => root.querySelector(s)!.getBoundingClientRect();
          const edge = box('.j-page-rule').top;
          const controls = [box('.astrid-hero-actions'), box('.astrid-audience-switch'), box('.j-page-links a:last-child')];
          return document.documentElement.scrollWidth <= innerWidth &&
            box('.astrid-editor-stage').bottom < edge &&
            controls.every((r, i) => r.top >= edge && r.bottom <= innerHeight && controls.slice(i + 1).every(
              (b) => r.right <= b.left || b.right <= r.left || r.bottom <= b.top || b.bottom <= r.top,
            ));
        });
        expect(fits, width + '×' + height).toBe(true);
      }
    }
    await toggle.getByRole('button', { name: 'Agent' }).tap();
    await expect(site).toHaveAttribute('data-audience', 'agent');
    // Measure the expanded conversation after it leaves the corner launcher.
    await expect.poll(() => site.evaluate((root) => {
      const card = root.querySelector('.astrid-chat-surface')!.getBoundingClientRect();
      const messages = root.querySelector('[data-conversation-presentation] > div:nth-child(2)')!;
      return card.left >= 0 && card.right <= innerWidth && card.top >= 0 &&
        card.bottom < root.querySelector('.j-page-rule')!.getBoundingClientRect().top &&
        messages.clientHeight > 0 && messages.scrollHeight <= messages.clientHeight + 1;
    })).toBe(true);
    for (const [i, id] of ['generate', 'edit', 'extend'].entries()) {
      await next.tap();
      await expect(site).toHaveAttribute('data-journey', String(i + 2));
      await page.setViewportSize(i % 2 ? { width: 1133, height: 642 } : { width: 820, height: 1180 });
      await expect(site.locator('#' + id + '-title')).toBeInViewport({ ratio: 0.99 });
      await expect(next).toBeInViewport({ ratio: 1 });
      await expect.poll(() => site.evaluate((root, chapter) => {
        const box = (s: string) => root.querySelector(s)!.getBoundingClientRect();
        const title = box('#' + chapter + ' h2');
        const copy = box('#' + chapter + ' .j-deck');
        const above = Math.min(title.top, copy.top) - box('.j-page-rule').bottom;
        const below = box('.j-page-links a:last-child .j-arrow-face').top - Math.max(title.bottom, copy.bottom);
        return Math.min(above, below) >= 12 && Math.abs(above - below) < 4;
      }, id)).toBe(true);
    }
    await next.tap();
    await expect(site.locator('.j-finale-actions')).toBeInViewport({ ratio: 1 });
  });

  test('portrait keeps the island above the copy and gives the roadmap labels separate space', async ({ page }) => {
    await page.route('**/vision.json', route => route.fulfill({ json: roadmapVisionFixture() }));
    await page.goto('/vision', { waitUntil: 'domcontentloaded' });
    const planet = page.locator('.astrid-vision-planet');
    await expect(planet).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    for (const [width, long] of tablets) {
      await page.setViewportSize({ width, height: long - 102 });
      await expect(page.locator('.astrid-vision-hero-copy h1')).toBeInViewport({ ratio: 1 });
      expect(await planet.evaluate((node) => {
        const island = node.getBoundingClientRect();
        const title = document.querySelector('.astrid-vision-hero-copy')!.getBoundingClientRect();
        return island.bottom <= title.top && island.height > innerHeight * 0.48;
      })).toBe(true);
    }
    await page.setViewportSize({ width: 744, height: 1133 });
    const roadmap = page.locator('.astrid-vision-roadmap');
    await expect(roadmap.locator('.astrid-roadmap-origin')).toBeVisible();
    const [origin, first] = await roadmap.locator('.astrid-roadmap-focus').evaluateAll((labels) =>
      labels.slice(0, 2).map(label => Array.from(label.children, span => span.getBoundingClientRect())));
    expect(Math.max(...origin.map(box => box.right))).toBeLessThan(Math.min(...first.map(box => box.left)));
  });
});

test.describe('desktop pointer', () => {
  test.use({ hasTouch: false, isMobile: false, viewport: { width: 1180, height: 718 } });

  test('the same landscape dimensions still show the desktop introduction', async ({ page }) => {
    await page.goto('/home');
    await expect(page.locator('.j-discover')).toBeInViewport({ timeout: 30_000 });
    await expect(page.locator('.j-page-links')).toBeHidden();
  });
});
