import { expect, test } from '@playwright/test';

test.use({ hasTouch: true, isMobile: true, reducedMotion: 'reduce', deviceScaleFactor: 1 });

test('portrait tablets show the illustration and explanation for every App and Agent card', async ({ page }) => {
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
    // Include the smaller viewport left when Safari's controls are open.
    for (const [width, height] of [[744, 1031], [768, 922], [768, 1024], [820, 1078], [820, 1180], [834, 1194], [1024, 1366]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => cards.evaluateAll((articles) => {
        const top = document.querySelector('.astrid-brand')!.getBoundingClientRect().bottom;
        const bottom = document.querySelector('.j-page-rule')!.getBoundingClientRect().top;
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
          return !inside || !body.textContent?.trim() || image.height < 32 || !link.contains(hit) ||
            box.left < 0 || box.right > innerWidth || box.top < top || box.bottom > bottom;
        }).map(article => article.getAttribute('data-callout'));
      }), `${audience} cards with missing or obscured content at ${width}×${height}`).toEqual([]);
    }
  }
  await toggle.getByRole('button', { name: 'App' }).tap();
  await expect(site.locator('.astrid-callouts')).toHaveAttribute('data-audience', 'app');
});
