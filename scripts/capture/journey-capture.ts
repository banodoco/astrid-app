import { mkdir } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { fixJourneyTime } from '../../tests/e2e/support/journeyTime';

// npx playwright test -c playwright.capture.config.ts --project=P -g 'pull-agent'
// The clock fixes the sky. Media, CSS and requestAnimationFrame keep real time.
const ids = ['', '', 'extend', 'generate', 'edit', 'vision'];
const moves = [
  ['pull-app', 1, 2],
  ['pull-agent', 1, 2],
  ['pull-interrupt', 1, 2],
  ['back-2-1', 2, 1],
  ['fold', 2, 3],
  ['back-3-2', 3, 2],
  ['grow', 3, 4],
  ['back-4-3', 4, 3],
  ['flick', 1, 4],
  ['finale', 4, 5],
] as const;
const demos = [
  ['s2-demo', 2, 2],
  ['s3-demo', 3, 3],
  ['s4-demo', 4, 4],
  ['rest-2', 2, 2],
  ['rest-3', 3, 3],
  ['rest-4', 4, 4],
] as const;

async function scroll(page: Page, destination: number, speed: number) {
  await page.evaluate(
    async ({ id, speed }) => {
      const start = scrollY;
      const distance = id ? document.getElementById(id)!.getBoundingClientRect().top : -start;
      const duration = Math.max(1, (1000 * Math.abs(distance)) / speed);
      const begin = performance.now();
      await new Promise<void>((resolve) => {
        function frame(time: number) {
          const progress = Math.min(1, Math.max(0, (time - begin) / duration));
          window.scrollTo({
            top: start + distance * progress,
            behavior: 'instant',
          });
          if (progress === 1) resolve();
          else requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      });
    },
    { id: ids[destination], speed },
  );
}

for (const [name, from, to] of [...moves, ...demos]) {
  for (const reduced of [false, true]) {
    const id = name + (reduced ? '-rm' : '');
    test(id, async ({ page }, info) => {
      const file = 'h0/' + id + '-' + info.project.name;
      await mkdir('h0', { recursive: true });
      await fixJourneyTime(page, process.env.CAPTURE_TIME);
      await page.emulateMedia({
        reducedMotion: reduced ? 'reduce' : 'no-preference',
      });
      const audience = name === 'pull-agent' ? 'agent' : 'app';
      const anchor = ids[from] ? '#' + ids[from] : '';
      await page.goto('/home?experience=' + audience + anchor, {
        waitUntil: 'domcontentloaded',
      });
      const main = page.locator('.astrid-public-site');
      await expect(page.locator('.astrid-editor-stage')).toHaveAttribute('data-astrid-readiness', 'settled', {
        timeout: 60_000,
      });
      await page.evaluate(() => document.fonts.ready);
      await expect(main).toHaveAttribute('data-journey', String(from));
      await page.waitForTimeout(reduced ? 150 : 1650);

      const rest = name.startsWith('rest');
      const demo = from === to;
      const still = (ms: number) => page.screenshot({ path: file + '-' + ms + '.png', scale: 'device' });
      const prefix = '#' + ids[from];
      async function replay() {
        await page
          .locator(prefix + ' .j-controls button')
          .first()
          .click();
        await page.locator(prefix).evaluate((el) => el.scrollIntoView({ behavior: 'instant' }));
        await expect(main).toHaveAttribute('data-journey-step', '0');
      }
      if (rest && !reduced) {
        await replay();
        // Wait for the first complete edit or set of shots, including a full
        // dwell on the last extension example, before timing the idle loop.
        const finalStep = from === 2 ? '2' : from === 3 ? '7' : '6';
        await expect(main).toHaveAttribute('data-journey-step', finalStep, {
          timeout: 35_000,
        });
        if (from === 2) await expect(main).toHaveAttribute('data-journey-step', '0');
      }

      await still(0);
      let endMs = 1800;
      await page.screencast.start({
        path: file + '.webm',
        size: page.viewportSize()!,
      });
      try {
        if (demo) {
          if (!rest) await replay();
          endMs = rest
            ? 20_000
            : reduced
              ? 12_500
              : from === 2
                ? 19_000
                : from === 3
                  ? 16_000
                  : 26_000;
          await page.waitForTimeout(endMs);
        } else {
          if (name === 'pull-interrupt') {
            await page.getByRole('button', { name: 'Agent', exact: true }).click();
            await page.waitForTimeout(300);
          }
          await scroll(page, to, name === 'flick' ? 3000 : to < from ? 600 : 400);
          await expect(main).toHaveAttribute('data-journey', String(to));
          await page.waitForTimeout(endMs);
        }
        await expect(main).toHaveAttribute('data-journey', String(to));
        if (name === 'pull-interrupt') await expect(main).toHaveAttribute('data-audience', 'agent');
      } finally {
        await page.screencast.stop();
      }
      // Device-scale screenshots can resize Chromium's active screencast
      // surface for a frame. Keep both stills outside the recording.
      await still(endMs);
    });
  }
}
