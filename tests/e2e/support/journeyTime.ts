import type { Page } from '@playwright/test';

// Fix only the sky's wall clock. Playwright's clock also replaces rAF, so
// it can run many scroll or sampling callbacks between two painted frames.
export async function fixJourneyTime(page: Page, isoTime = '2026-10-20T20:30:00Z') {
  const time = Date.parse(isoTime);
  if (!Number.isFinite(time)) throw new Error('Invalid capture time ' + isoTime);
  await page.addInitScript((instant) => {
    window.Date = new Proxy(Date, {
      construct: (target, args, ctor) => Reflect.construct(target, args.length ? args : [instant], ctor),
      apply: (target) => new target(instant).toString(),
      get: (target, key) => (key === 'now' ? () => instant : Reflect.get(target, key)),
    });
  }, time);
}
