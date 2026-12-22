import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { roadmapVisionFixture } from '../fixtures/public-vision';
import { skipWhen } from './support/declaredSkip';
import type { PublicVisionContent } from '../../src/pages/Home/publicVisionContent';

const FEED = 'https://raw.githubusercontent.com/banodoco/astrid-dev/vision-published/vision.json';
const folder = 'test-results/vision-captures';
const details = (page: Page) => page.getByRole('region', { name: 'Roadmap details' });
const releaseDetails = (page: Page) => page.getByRole('region', { name: 'Release details', exact: true });

async function expectWithinViewport(page: Page, selector: ReturnType<Page['locator']>) {
  const rect = await selector.boundingBox();
  expect(rect).not.toBeNull();
  const viewport = page.viewportSize()!;
  expect(rect!.x).toBeGreaterThanOrEqual(0);
  expect(rect!.y).toBeGreaterThanOrEqual(0);
  expect(rect!.x + rect!.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(rect!.y + rect!.height).toBeLessThanOrEqual(viewport.height + 1);
}

// VisionRoadmap reveals details on hover only while the device can hover
// (`(any-hover: hover) and (any-pointer: fine)`, see canHover in VisionRoadmap.tsx).
// Touch profiles reveal the same details by tap, which is what a click exercises.
const hoverRevealAvailable = (page: Page) => page.evaluate(() =>
  window.matchMedia('(any-hover: hover) and (any-pointer: fine)').matches);

async function showRoadmap(page: Page, feed: PublicVisionContent) {
  await page.route(FEED, route => route.fulfill({ json: feed }));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/vision', { waitUntil: 'domcontentloaded' });
  const roadmap = page.locator('#astrid-vision-roadmap');
  await expect(roadmap).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await roadmap.scrollIntoViewIfNeeded();
  return roadmap;
}

// Hover-only arbitration (pointer leave, wheel over the card) is desktop-pointer
// behaviour: these 1440px cases drop the project's touch profile, as
// public-astrid-vision-entry.spec.ts does for desktop-sized windows. Touch reveal is
// covered by the phone and tablet cases below.
test.describe('desktop hover details', () => {
  test.use({ isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

  test('releases lead into their milestone, with compact hover and keyboard details', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const roadmap = await showRoadmap(page, roadmapVisionFixture());
    // Release 18's Vision rework (4bb381494) folded Pillars + Principles into one "Goals"
    // chapter inside a new `.astrid-vision-chapters` wrapper, so `#astrid-vision-standards`
    // is no longer a sibling section. Keep the guarantee that the roadmap follows the
    // "What guides us" chapter by asserting on the chapter itself.
    expect(await roadmap.evaluate(element =>
      element.previousElementSibling?.querySelector('#astrid-vision-standards-title')?.textContent)).toBe('What guides us');
    await expect(page.getByRole('navigation', { name: 'Vision page sections' }).getByRole('link', { name: /Roadmap$/ }))
      .toHaveAttribute('href', '#astrid-vision-roadmap');
    await expect(roadmap.locator('.astrid-roadmap-version')).toHaveText(['0.0', '0.1', '0.2', '0.3', '0.4', '0.5', '0.6', '0.7', '0.8', '0.9', '1.0']);
    const group = roadmap.getByRole('button', { name: '5 releases toward 0.1' });
    const first = roadmap.getByRole('button', { name: 'Version 0.1: Dependable foundations' });
    const second = roadmap.getByRole('button', { name: 'Version 0.2: Proven and fast' });
    const r17 = roadmap.getByRole('button', { name: /^Release 17:/ });
    const r18 = roadmap.getByRole('button', { name: /^Release 18:/ });
    const center = async (target: ReturnType<Page['locator']>) => {
      const box = await target.boundingBox();
      return box!.x + box!.width / 2;
    };
    expect(await center(roadmap.locator('.astrid-roadmap-origin'))).toBeLessThan(await center(group));
    expect(await center(group)).toBeLessThan(await center(first));
    expect(await center(first)).toBeLessThan(await center(r17));
    expect(await center(r17)).toBeLessThan(await center(r18));
    expect(await center(r18)).toBeLessThan(await center(second));
    await expect(details(page)).toHaveCount(0);
    await expect(roadmap.getByRole('button', { name: /^Release 12:/ })).toHaveCount(0);
    await expect(roadmap.locator('.astrid-roadmap-milestone .astrid-roadmap-focus > span')).toHaveCount(20);
    await expect(roadmap.locator('.astrid-roadmap-footer')).toHaveCount(0);
    await expect(roadmap.locator('.astrid-roadmap-sigil')).toHaveCount(11);
    await expect(roadmap.locator('.astrid-roadmap-stage')).toContainText('0.0 → 0.1');
    await expect(roadmap.locator('.astrid-roadmap-stage')).not.toContainText('is next');
    await expect(roadmap.locator('.astrid-roadmap-interval[data-current-interval]')).toHaveAttribute('data-version', '0.1');
    await expect(first.locator('.astrid-roadmap-focus')).toHaveCSS('font-weight', '700');
    await expect(roadmap.locator('.astrid-roadmap-origin .astrid-roadmap-focus')).toHaveCSS('font-weight', '400');
    await expect(second.locator('.astrid-roadmap-target-count')).toBeVisible();
    await expect(second.locator('.astrid-roadmap-target-count')).toContainText('1');
    await expect(second.locator('.astrid-roadmap-release-count')).not.toBeVisible();
    const interval = roadmap.locator('.astrid-roadmap-interval').first();
    expect(await interval.evaluate(el => [getComputedStyle(el, '::before').left, getComputedStyle(el, '::before').right])).toEqual(['0px', '0px']);
    expect(await roadmap.locator('.astrid-vision-section-head').evaluate(el => getComputedStyle(el).borderBottomWidth)).toBe('0px');
    expect(await roadmap.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');

    await group.hover();
    await expect(details(page).getByRole('heading', { name: '5 releases' })).toBeVisible();
    expect(await roadmap.evaluate(el => Number(getComputedStyle(el).zIndex))).toBeGreaterThan(await page.locator('#astrid-vision-contribute').evaluate(el => Number(getComputedStyle(el).zIndex)));
    expect(await details(page).evaluate(el => {
      const rect = el.getBoundingClientRect();
      const x = Math.min(window.innerWidth - 1, rect.left + rect.width / 2);
      const y = Math.min(window.innerHeight - 1, rect.top + 16);
      return el.contains(document.elementFromPoint(x, y));
    })).toBe(true);
    await expect(details(page).locator('.astrid-roadmap-release-copy > span:first-child')).toHaveText([
      'R12 — Release 12 outcome', 'R13 — Release 13 outcome', 'R14 — Release 14 outcome',
      'R15 — Release 15 outcome', 'R16 — Release 16 outcome',
    ]);
    await expect(details(page).locator('.astrid-roadmap-release-row a')).toHaveCount(0);
    await expect(details(page).locator('.astrid-roadmap-release-chevron')).toHaveCount(5);
    await expectWithinViewport(page, details(page));
    await details(page).getByRole('button', { name: /^R16 / }).hover();
    await expect(releaseDetails(page)).toBeVisible();
    await expect(releaseDetails(page)).toContainText('The intended release highlight.');
    await expect(releaseDetails(page).getByRole('link', { name: /Read release brief/ })).toHaveAttribute('href', /\/releases\/16\.md$/);
    await expect(releaseDetails(page).getByRole('button', { name: 'Back' })).toHaveCount(0);
    await expectWithinViewport(page, releaseDetails(page));
    await releaseDetails(page).getByRole('link', { name: /Read release brief/ }).hover();
    await expect(releaseDetails(page)).toBeVisible();
    await expect(details(page)).toBeVisible();
    await page.mouse.move(1, 1);
    await expect(releaseDetails(page)).toHaveCount(0);
    await expect(details(page)).toHaveCount(0);

    await first.hover();
    await expect(details(page).getByRole('heading', { name: 'How we will prove it' })).toBeVisible();
    await expectWithinViewport(page, details(page));
    await expect(details(page)).toContainText('The intended creative outcome for 0.1.');
    await expect(details(page).getByRole('heading', { name: 'Dependable foundations' })).toBeVisible();
    const strategy = details(page).getByRole('link', { name: 'Read milestone in strategy' });
    await expect(strategy).toHaveAttribute('href', /strategy\.md#version-01$/);
    const panelBox = (await details(page).boundingBox())!;
    const linkBox = (await strategy.boundingBox())!;
    const closeBox = (await details(page).getByRole('button', { name: 'Close roadmap details' }).boundingBox())!;
    expect(Math.abs(panelBox.x + panelBox.width - linkBox.x - linkBox.width)).toBeLessThan(3);
    expect(Math.abs(panelBox.y + panelBox.height - linkBox.y - linkBox.height)).toBeLessThan(3);
    expect(Math.abs(panelBox.x + panelBox.width - closeBox.x - closeBox.width)).toBeLessThan(3);
    expect(Math.abs(panelBox.y - closeBox.y)).toBeLessThan(3);
    await page.keyboard.press('Escape');
    await expect(details(page)).toHaveCount(0);

    // The full lower milestone cell is a hit target, not only the plus icon.
    const secondBox = await second.boundingBox();
    await second.hover({ position: { x: 8, y: secondBox!.height - 10 } });
    await expect(details(page).getByRole('heading', { name: 'Proven and fast' })).toBeVisible();
    await expectWithinViewport(page, details(page));
    await page.mouse.move(1, 1);
    await expect(details(page)).toHaveCount(0);

    await r17.focus();
    await page.keyboard.press('Enter');
    await expect(details(page)).toContainText('The intended release highlight.');
    await expect(details(page).getByRole('link', { name: /Read release brief/ })).toHaveAttribute('href', /\/releases\/17\.md$/);
    await page.keyboard.press('Escape');
    await expect(r17).toBeFocused();
    await expect(details(page)).toHaveCount(0);
  });

  test('scrolling a long release list stays stable when release hover details change', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const feed = roadmapVisionFixture();
    const milestone = feed.roadmap![0];
    const baseRelease = milestone.releases[0];
    // A larger historical group exercises overflow, independently of today's feed size.
    milestone.releases = Array.from({ length: 20 }, (_, i) => ({
      ...baseRelease, number: i + 1, title: 'Historical release ' + (i + 1),
      githubUrl: baseRelease.githubUrl.replace(/\d+\.md$/, (i + 1) + '.md'),
    }));
    feed.roadmap![1].releases = feed.roadmap![1].releases.map((release, i) => ({
      ...release, number: 21 + i,
      githubUrl: release.githubUrl.replace(/\d+\.md$/, (21 + i) + '.md'),
    }));
    const roadmap = await showRoadmap(page, feed);
    await roadmap.getByRole('button', { name: '20 releases toward 0.1' }).hover();
    const list = details(page).locator('.astrid-roadmap-detail-body');
    await expect(list).toBeVisible();
    expect(await list.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    await list.hover();
    await page.mouse.wheel(0, 180);
    await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    // Wait for the wheel/hover arbitration window before deliberately hovering a row.
    await page.waitForTimeout(220);
    const position = await list.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const rows = [...el.querySelectorAll<HTMLButtonElement>('.astrid-roadmap-release-open')];
      const row = rows.find(item => {
        const r = item.getBoundingClientRect();
        return r.top >= rect.top + 10 && r.bottom <= rect.bottom - 10;
      })!;
      const r = row.getBoundingClientRect();
      return { x: r.left + 20, y: r.top + r.height / 2, scroll: el.scrollTop };
    });
    await page.mouse.move(position.x - 18, position.y);
    await page.mouse.move(position.x, position.y);
    await expect(releaseDetails(page)).toBeVisible();
    expect(await list.evaluate(el => el.scrollTop)).toBeCloseTo(position.scroll, 0);
    await page.mouse.wheel(0, 100);
    await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(position.scroll);
    await expect(list).toBeVisible();
    await expect(releaseDetails(page)).toHaveCount(0);
  });
});

test('phone roadmap follows the vertical page flow and opens details by tap', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const roadmap = await showRoadmap(page, roadmapVisionFixture());
  const scroll = roadmap.locator('.astrid-roadmap-scroll');
  expect(await scroll.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  const cards = roadmap.locator('.astrid-roadmap-milestone');
  await expect(cards).toHaveCount(10);
  const boxes = await cards.evaluateAll(elements => elements.map(el => {
    const rect = el.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom, height: rect.height };
  }));
  expect(boxes.every((box, index) => !index || box.top >= boxes[index - 1].bottom)).toBe(true);
  expect(Math.max(...boxes.slice(1).map((box, index) => box.top - boxes[index].bottom))).toBeLessThan(10);
  expect(boxes.reduce((sum, box) => sum + box.height, 0)).toBeLessThan(900);
  await expect(details(page)).toHaveCount(0);
  const card = cards.first();
  await expect(card).toHaveCSS('border-radius', '8px');
  await expect(card.locator('.astrid-roadmap-release-count')).toHaveText('5 releases');
  await expect(cards.nth(1).locator('.astrid-roadmap-release-count')).toHaveText('2 releases');
  await expect(cards.nth(1).locator('.astrid-roadmap-target-count')).toContainText('1');
  await expect(roadmap.getByRole('button', { name: '5 releases toward 0.1' })).toHaveCount(0);
  await expect(roadmap.getByRole('button', { name: /^Release 17:/ })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await card.click();
  await expect(details(page)).toBeVisible();
  await expectWithinViewport(page, details(page));
  await details(page).getByRole('button', { name: /^R16 / }).click();
  await expect(releaseDetails(page)).toBeVisible();
  await expect(details(page)).not.toBeVisible();
  await expectWithinViewport(page, releaseDetails(page));
  await expect(releaseDetails(page).getByRole('button', { name: 'Back' })).toHaveCount(0);
  await releaseDetails(page).getByRole('button', { name: 'Close release details' }).click();
  await expect(details(page)).toBeVisible();
  await details(page).getByRole('button', { name: 'Close roadmap details' }).click();
  await expect(details(page)).toHaveCount(0);
  await roadmap.getByRole('button', { name: /^Version 1.0:/ }).scrollIntoViewIfNeeded();
  await expect(roadmap.getByRole('button', { name: /^Version 1.0:/ })).toBeInViewport();
  await expect(details(page)).toHaveCount(0);
});

test('tablet exposes an explicit horizontal scroll control and keeps cards inside the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 768 });
  const roadmap = await showRoadmap(page, roadmapVisionFixture());
  const range = roadmap.getByRole('slider', { name: 'Scroll roadmap horizontally' });
  await expect(range).toBeVisible();
  const expectedThumb = await roadmap.locator('.astrid-roadmap-scroll').evaluate(el => 100 * el.clientWidth / el.scrollWidth);
  const actualThumb = await range.evaluate(el => Number.parseFloat(el.style.getPropertyValue('--scroll-thumb')));
  expect(actualThumb).toBeCloseTo(expectedThumb, 4);
  expect(actualThumb).toBeGreaterThan(50);
  await range.focus();
  await page.keyboard.press('End');
  await expect.poll(() => roadmap.locator('.astrid-roadmap-scroll').evaluate(el => Math.abs(el.scrollWidth - el.clientWidth - el.scrollLeft))).toBeLessThan(2);
  await page.keyboard.press('Home');
  await expect.poll(() => roadmap.locator('.astrid-roadmap-scroll').evaluate(el => el.scrollLeft)).toBeLessThan(2);
  const group = roadmap.getByRole('button', { name: '5 releases toward 0.1' });
  if (await hoverRevealAvailable(page)) await group.hover();
  else await group.click();
  await expectWithinViewport(page, details(page));
});

// Separate captures so a failed assertion in one state never withholds the others.
for (const state of ['rest', 'release-group', 'release-drilldown', 'milestone', 'individual-release', 'future-milestone', 'tablet-rest',
  'phone-rest', 'phone-release-group', 'phone-release-drilldown', 'phone-milestone', 'phone-individual-release', 'phone-future'] as const) {
  test('capture real Vision roadmap: ' + state, async ({ page }, info) => {
    const file = process.env.PUBLIC_VISION_FEED_FILE;
    // The live feed has no version with 2 or fewer releases (0.2 grew to 3), so it renders no individual release; use the fixture, whose 0.2 has exactly two (QG-3, qualifier ruling).
    const feed = state === 'individual-release' ? roadmapVisionFixture() : file ? JSON.parse(readFileSync(file, 'utf8')) as PublicVisionContent
      : await (await page.request.get(FEED)).json() as PublicVisionContent;
    process.env.ASTRID_PUBLIC_VISION_ROADMAP_FEED = feed.roadmap ? 'available' : 'missing';
    skipWhen('public-vision-roadmap-feed-missing');
    const phone = state.startsWith('phone-');
    await page.setViewportSize(phone ? { width: 390, height: 844 } : state === 'tablet-rest' ? { width: 900, height: 900 } : { width: 1440, height: 1000 });
    const roadmap = await showRoadmap(page, feed);
    mkdirSync(folder, { recursive: true });
    const prefix = 'roadmap-' + info.project.name;
    writeFileSync(folder + '/' + prefix + '-source.json', JSON.stringify(feed.source, null, 2));
    await roadmap.evaluate((element, offset) => window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top - offset), phone ? 100 : 180);
    // The timeline renders individual release marks only for milestones with at most
    // two releases; larger groups render one group button instead. When the real
    // feed has no such milestone, capture the individual release through its group.
    const milestones = feed.roadmap!;
    const hasIndividualRelease = milestones.some(milestone => milestone.releases.length > 0 && milestone.releases.length <= 2);
    const groupedMilestone = milestones[1]?.releases.length > 2 ? milestones[1]
      : milestones.find(milestone => milestone.releases.length > 2);
    const individualViaGroup = !phone && state === 'individual-release' && !hasIndividualRelease && groupedMilestone !== undefined;
    const tap = phone || !(await hoverRevealAvailable(page));
    const target = state.endsWith('release-group') || state.endsWith('release-drilldown') ? roadmap.locator(phone ? '.astrid-roadmap-milestone' : '.astrid-roadmap-group').first()
      : individualViaGroup ? roadmap.getByRole('button', { name: groupedMilestone!.releases.length + ' releases toward ' + groupedMilestone!.version })
      : state.endsWith('individual-release') ? roadmap.locator(phone ? '.astrid-roadmap-milestone' : '.astrid-roadmap-release').nth(phone ? 1 : 0)
      : state.endsWith('future-milestone') || state.endsWith('future') ? roadmap.locator('.astrid-roadmap-milestone').last()
      : state.endsWith('milestone') ? roadmap.locator('.astrid-roadmap-milestone').first() : null;
    if (target) {
      await target.scrollIntoViewIfNeeded();
      if (tap) await target.click();
      else await target.hover();
      await expect(details(page)).toBeVisible();
      if (state.endsWith('release-drilldown') || (phone && state.endsWith('individual-release')) || individualViaGroup) {
        const row = details(page).getByRole('button', { name: phone && state.endsWith('individual-release') ? /^R17 /
          : individualViaGroup ? new RegExp('^R' + groupedMilestone!.releases[0].number + ' ') : /^R16 / });
        if (tap) await row.click();
        else await row.hover();
        await expect(releaseDetails(page)).toBeVisible();
      }
    }
    await page.screenshot({ path: folder + '/' + prefix + '-' + state + '.png', animations: 'disabled' });
    if (state === 'phone-rest') await roadmap.screenshot({ path: folder + '/' + prefix + '-phone-full-timeline.png', animations: 'disabled' });
  });
}
