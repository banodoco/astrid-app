// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listenForChapterSwipes } from './chapterSwipe';
import type { Section } from './JourneyContext';

function setup(from: Section | undefined) {
  const page = document.createElement('main');
  const target = document.createElement('a');
  page.appendChild(target);
  const step = vi.fn();
  const origin = vi.fn(() => from);
  const stop = listenForChapterSwipes(page, origin, step);
  function send(type: string, y: number, x = 120, contacts = 1, cancelable = true) {
    const finger = { clientX: x, clientY: y, identifier: 7 };
    const event = Object.assign(new Event(type, { bubbles: true, cancelable }), {
      touches: type === 'touchend' ? [] : Array(contacts).fill(finger),
      changedTouches: [finger],
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }
  return { target, step, origin, stop, send };
}

describe('chapter swipes', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses the original chapter once, even if a tall swipe crosses several examples', () => {
    const { send, step, origin } = setup(5);
    send('touchstart', 110);
    expect(send('touchmove', 178)).toBe(true);
    origin.mockReturnValue(4);
    send('touchmove', 624);
    expect(step).not.toHaveBeenCalled();
    expect(send('touchend', 630)).toBe(true);
    expect(step).toHaveBeenCalledExactlyOnceWith(5, -1);
    send('touchstart', 620);
    send('touchmove', 540);
    send('touchend', 540);
    expect(step).toHaveBeenLastCalledWith(4, 1);
    expect(step).toHaveBeenCalledTimes(2);
  });

  it('leaves a slightly drifting tap to the link and consumes a drag that reverses', () => {
    const { step, send } = setup(3);
    send('touchstart', 420);
    expect(send('touchmove', 412)).toBe(false);
    expect(send('touchend', 413)).toBe(false);
    send('touchstart', 420);
    expect(send('touchmove', 283)).toBe(true);
    expect(send('touchmove', 403)).toBe(true);
    expect(send('touchend', 416)).toBe(true);
    expect(step).not.toHaveBeenCalled();
  });

  it.each(['horizontal', 'pinch', 'cancel', 'edge', 'native', 'zoom', 'inactive', 'open chat', 'unmount'])(
    'does not move the page after %s input', (kind) => {
      const { send, step, target, stop } = setup(kind === 'inactive' ? undefined : 2);
      if (kind === 'zoom') vi.stubGlobal('visualViewport', { scale: 1.4 });
      if (kind === 'open chat') {
        target.className = 'j-messenger';
        target.dataset.open = 'true';
      }
      send('touchstart', 300, kind === 'edge' ? 6 : 120);
      if (kind === 'horizontal') send('touchmove', 305, 190);
      if (kind === 'native') send('touchmove', 338, 120, 1, false);
      if (kind === 'cancel') send('touchcancel', 318);
      if (kind === 'pinch') send('touchstart', 318, 120, 2);
      if (kind === 'unmount') stop();
      expect(send('touchmove', 398)).toBe(false);
      expect(send('touchend', 422)).toBe(false);
      expect(step).not.toHaveBeenCalled();
    },
  );
});
