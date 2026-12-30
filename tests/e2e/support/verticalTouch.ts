import type { Page } from '@playwright/test';

export async function verticalTouch(page: Page, browserName: string, x: number, ys: number[]) {
  const cdp = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  try {
    if (cdp) {
      for (const [i, y] of ys.entries()) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: i === 0 ? 'touchStart' : 'touchMove',
          touchPoints: [{ x, y }],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return;
    }
    // WebKit exposes atomic taps only. Send the contact path to the
    // element at the given coordinates, then tap real screen positions.
    await page.evaluate(({ x, ys }) => {
      const target = document.elementFromPoint(x, ys[0])!;
      for (const [i, y] of [...ys, ys[ys.length - 1]].entries()) {
        const finger = { clientX: x, clientY: y, identifier: 1 };
        const type = i === 0 ? 'touchstart' : i === ys.length ? 'touchend' : 'touchmove';
        target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
          touches: type === 'touchend' ? [] : [finger], changedTouches: [finger],
        }));
      }
    }, { x, ys });
  } finally {
    await cdp?.detach();
  }
}
