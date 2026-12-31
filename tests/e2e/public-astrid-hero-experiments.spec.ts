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

test('hero experiments are opt-in, reversible and scoped to the first chapter', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const site = page.locator('.astrid-public-site');
  const panel = await open(page, '/home');
  await expect(panel).toHaveCount(0);
  await expect(site).not.toHaveAttribute('data-hx');
  await open(page);
  const preset = (name: string) => panel.getByRole('button', { name, exact: true });
  await expect(preset('Authentic')).toHaveAttribute('aria-pressed', 'true');
  await preset('Subdued').click();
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
  await expect(site).not.toHaveAttribute('data-hx');
  await expect(panel).toHaveCount(0);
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
    await expect(chat.locator('.j-prompt')).toContainText('Let the ending breathe a little.');
    const output = chat.getByRole('button', { name: 'Play final shot' });
    await expect(output).toBeInViewport({ ratio: 0.99 });
    const short = await output.boundingBox();
    expect(short!.height).toBeGreaterThan(70);
    await press('Illustrative');
    await expect(chat.locator('.j-prompt')).toContainText('Hold the ending.');
    await panel.getByLabel('Bubble colour').selectOption('Neutral');
    await expect.poll(async () => (await output.boundingBox())?.height).toBeGreaterThan(short!.height);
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
