import { expect, test } from '@playwright/test';

test('skip and reverse while the editor is downloading, then land in the current chapter', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  let release!: () => void;
  const editor = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/(?:preview-editor-[\da-f]+\.js|PublicAstridMountedEditor(?:\.tsx|-[\w-]+\.js))(?:\?.*)?$/, async route => {
    await editor;
    await route.continue().catch(() => undefined);
  });

  const hero = page.locator('.astrid-editor-stage');
  const main = page.locator('main.astrid-public-site');
  const strip = page.locator('.j-pending-timeline');
  const move = async (id: string, section: number) => {
    // On the touch deck the whole page stays fixed. Exercise the same
    // chapter command as a swipe, including before the editor arrives.
    if (await main.getAttribute('data-chapter-deck') !== null) {
      const current = Number(await main.getAttribute('data-journey'));
      const link = section > current ? /Next chapter/ : /Previous chapter/;
      await main.getByRole('link', { name: link }).click();
    } else {
      await page.locator('#' + id).evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
    }
    await expect(main).toHaveAttribute('data-journey', String(section));
  };
  try {
    await page.goto('/home', { waitUntil: 'domcontentloaded' });
    await expect(hero.locator('.astrid-player-surface')).toBeInViewport();
    await move('generate', 2);
    await expect(strip).toBeInViewport();
    await expect(strip.locator('[data-action-id]')).toHaveCount(0);
    await move('edit', 3);
    await expect(strip.locator('[data-action-id]')).toHaveCount(5);
    await move('extend', 4);
    await expect(page.locator('.j-pending-editor [data-plate]')).toHaveCount(3);
    await move('edit', 3);
    await expect(page.locator('.j-illustration')).toHaveCount(1);
    // Compare the last painted stand-in to the very first live strip,
    // before any incorrect geometry would get a chance to settle.
    await strip.evaluate(async el => {
      await Promise.allSettled(el.getAnimations().map(anim => anim.finished));
      const position = (node: Element) => {
        const { left, top, width, height } = node.getBoundingClientRect();
        return [left, top, width, height];
      };
      const before = position(el);
      const handoff = () => {
        const timeline = document.querySelector('.astrid-editor-stage[data-journey-ready=true] .astrid-timeline-surface');
        if (!timeline) {
          requestAnimationFrame(handoff);
          return;
        }
        const offset = Math.max(...position(timeline).map((value, i) => Math.abs(before[i] - value)));
        timeline.setAttribute('data-test-offset', String(offset));
      };
      requestAnimationFrame(handoff);
    });
  } finally {
    release();
  }
  await expect(hero).toHaveAttribute('data-journey-ready', 'true', { timeout: 30_000 });
  await expect(strip).toHaveCount(0);
  const live = hero.locator('.astrid-timeline-surface');
  await expect(live).toHaveAttribute('data-test-offset', /.+/);
  expect(Number(await live.getAttribute('data-test-offset'))).toBeLessThan(3);
  await expect(main).toHaveAttribute('data-journey', '3');
  await move('generate', 2);
  await move('tour-start', 1);
  await expect(hero.locator('.astrid-player-surface')).toBeInViewport();
  await expect(page.locator('.j-illustration, .j-source-prints, .j-pending-editor')).toHaveCount(0);
});

test('the homepage has no startup overlay even when the movie is slow', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  let release!: () => void;
  const film = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/astrid/light-study/first-light.mp4', async route => {
    await film;
    await route.continue().catch(() => undefined);
  });
  await page.addInitScript(() => {
    const observe = () => {
      if (document.getElementById('boot')?.getClientRects().length) {
        document.documentElement.dataset.testSawIntro = 'yes';
      }
      if (!document.querySelector('.astrid-public-site')) requestAnimationFrame(observe);
    };
    requestAnimationFrame(observe);
  });
  const stage = page.locator('.astrid-editor-stage');
  const mark = stage.locator('.astrid-player-surface [data-astrid-mink-circle]');
  try {
    await page.goto('/home?experience=app', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: 'Watch a day go by' })).toBeVisible();
    await expect(page.locator('#boot, [data-boot-mink-target], [data-boot-hold], [data-test-saw-intro]')).toHaveCount(0);
    await expect(mark).toBeInViewport();
    await expect(stage).toHaveAttribute('data-astrid-media-ready', 'false');
    await expect(page.locator('main.astrid-public-site')).toHaveAttribute('data-journey', '1');
  } finally {
    release();
  }
  await expect(stage).toHaveAttribute('data-astrid-media-ready', 'true', { timeout: 15_000 });
  await expect(mark).toHaveCount(0);
});

test('the saved workflow starts with one picture and delivers the second on the return signal', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/home?experience=agent', { waitUntil: 'domcontentloaded' });
  // Stop the entrance clock at its first frame, even on a slow paint.
  await page.addStyleTag({ content: '.astrid-workflow-result { animation-play-state: paused !important; }' });
  const card = page.locator('article[data-callout="workflows"]:not([data-callout-ghost])');
  await expect(card).toBeVisible({ timeout: 30_000 });
  const toggle = card.getByRole('button', { name: /Details about/ });
  if (await toggle.isVisible()) await toggle.click();
  const prints = card.locator('.astrid-workflow-result');
  await expect(prints).toHaveCount(2);
  await expect(prints.first()).toHaveCSS('opacity', '1');
  await expect(prints.last()).toHaveCSS('opacity', '0');
  await prints.last().evaluate(node => {
    const entrance = node.getAnimations().find(animation =>
      animation instanceof CSSAnimation && animation.animationName === 'astrid-preview-result'
    );
    if (!entrance) throw new Error('Missing workflow delivery');
    entrance.finish();
  });
  await expect(prints.first()).toHaveCSS('opacity', '1');
  await expect(prints.last()).toHaveCSS('opacity', '1');
});
