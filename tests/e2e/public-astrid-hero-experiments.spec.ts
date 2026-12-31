import { expect, test, type Page } from '@playwright/test';
import { fixJourneyTime } from './support/journeyTime';

async function open(page: Page, url = '/home?hero=experiments&experience=app') {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
    timeout: 60_000,
  });
  return page.getByRole('dialog', { name: 'Hero experiments' });
}

test.beforeEach(async ({ page }) => {
  await fixJourneyTime(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

test('hero experiments open on the homepage default and stay scoped to the first chapter', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const site = page.locator('.astrid-public-site');
  const panel = await open(page, '/home');
  await expect(panel).toHaveCount(0);
  await expect(site).toHaveAttribute('data-hx', /timeline-Single/);
  const homepage = await site.getAttribute('data-hx');
  await expect(site.locator('.clip-action[data-clip-id="light-study-01"] .truncate')).toBeHidden();
  await open(page);
  const preset = (name: string) => panel.getByRole('button', { name, exact: true });
  await expect(preset('Subdued')).toHaveAttribute('aria-pressed', 'true');
  await expect(site).toHaveAttribute('data-hx', homepage!);
  await expect(panel.getByLabel('Text opacity')).toHaveValue('45');
  const note = site.locator('article[data-callout="timeline"]');
  await expect(note.locator('p')).toBeHidden();
  await note.hover();
  await expect(note.locator('p')).toBeVisible();
  await preset('Illustrative').click();
  await panel.getByLabel('Text treatment').selectOption('Blurred');
  await expect(site).toHaveAttribute('data-hx', /type-Blurred/);
  await page.keyboard.press('h');
  await expect(panel).toBeHidden();
  await page.keyboard.down('o');
  await expect(site).toHaveAttribute('data-hx', /type-Normal timeline-Labels/);
  await page.keyboard.up('o');
  await expect(site).toHaveAttribute('data-hx', /type-Blurred timeline-Thumbnails/);
  await page.keyboard.press('h');
  await preset('Interaction').click();
  await panel.getByRole('switch', { name: /Restore full/ }).click();
  await panel.getByRole('switch', { name: /Dim cards/ }).click();
  await site.locator('.astrid-player-surface').hover();
  await expect(site).toHaveAttribute('data-hx', /type-Normal timeline-Labels.*dim/);
  await preset('Cards').click();
  await panel.getByRole('switch', { name: 'All cards' }).click();
  await expect(note).toBeHidden();
  await page.evaluate(() => { location.hash = 'generate'; });
  await expect(site).toHaveAttribute('data-journey', '2');
  await expect(panel).toHaveCount(0);
  await expect(site.locator('[data-action-id="lake-01"]')).toHaveCount(1);
  await expect(site.locator('[data-track-label] .truncate').first()).toHaveCSS('text-shadow', 'none');
});

test('hero experiments preserve links to the original hero', async ({ page }) => {
  const panel = await open(page, '/home?hero=experiments&mix=');
  await expect(panel.getByRole('button', { name: 'Authentic' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.clip-action[data-clip-id="light-study-01"] .truncate')).toBeVisible();
});

test('hero experiments keep the single thumbnail through the Light study handoff', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const panel = await open(page);
  await panel.getByRole('button', { name: 'Subdued' }).click();
  const first = page.locator('.clip-action[data-clip-id="light-study-01"]');
  await expect(first.locator('.truncate')).toBeHidden();
  await expect(first.locator('img')).toBeVisible();
  await panel.getByRole('button', { name: 'Hide hero experiments' }).click();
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

test('hero experiments show equally tall artwork in the App and Agent cards', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 910 });
  const panel = await open(page);
  await panel.getByRole('button', { name: 'Subdued' }).click();
  const heights = (side: string) => page.locator('[data-card-audience="' + side + '"] .astrid-callout-preview')
    .evaluateAll(previews => previews.map(preview => preview.clientHeight));
  const app = await heights('app');
  expect(app).toHaveLength(3);
  expect(Math.min(...app)).toBeGreaterThan(70);
  await expect(page.locator('[data-card-audience="app"] h2')).toHaveText([
    'Agent-powered editing', 'Live-code visuals', 'Run models locally',
  ]);
  await panel.getByRole('button', { name: 'Agent', exact: true }).click();
  await expect.poll(() => heights('agent')).toEqual(app);
});

test.describe('phone', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('hero experiments share the Agent layout and keep the playable result inside the thread', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: (text: string) => { document.documentElement.dataset.link = text; } },
      });
    });
    const panel = await open(page);
    const press = (name: string) => panel.getByRole('button', { name, exact: true }).tap();
    await press('Subdued');
    await press('Agent');
    const chat = page.locator('.astrid-chat-surface');
    await expect(chat.locator('.j-prompt')).toContainText('Arrange these three light studies');
    await expect(chat.locator('.j-bubble')).toContainText('8, 12 and 8 seconds');
    await expect(panel.getByLabel('Conversation')).toHaveValue('Current');
    await expect(panel.getByLabel('Text opacity')).toHaveValue('62');
    for (const bubble of ['.j-prompt', '.j-bubble']) {
      await expect(chat.locator(bubble + ' > span:last-child')).toHaveCSS('opacity', '0.62');
    }
    const output = chat.getByRole('button', { name: 'Play final shot' });
    await expect(output).toBeInViewport({ ratio: 0.99 });
    const large = await output.boundingBox();
    expect(large!.height).toBeGreaterThan(70);
    await panel.getByLabel('Conversation').selectOption('Short');
    await expect(chat.locator('.j-prompt')).toContainText('Let the ending breathe a little.');
    await press('Illustrative');
    await expect(chat.locator('.j-prompt')).toContainText('Hold the ending.');
    await panel.getByLabel('Bubble colour').selectOption('Neutral');
    await expect.poll(async () => (await output.boundingBox())?.height).toBeGreaterThan(large!.height);
    await press('Copy a link to this mix');
    const link = await page.locator('html').getAttribute('data-link');
    expect(link).toContain('experience=agent');
    await open(page, link!);
    await expect(panel.getByLabel('Bubble colour')).toHaveValue('Neutral');
    await expect(panel.getByLabel('Output preview')).toHaveValue('Dominant');
    await expect(output).toBeInViewport({ ratio: 0.99 });
    await press('Authentic');
    await expect(output).toHaveCount(0);
    await expect(chat.locator('.astrid-example-result')).toBeVisible();
  });
});
