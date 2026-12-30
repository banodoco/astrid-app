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
  const moreToRead = vi.fn(() => false);
  const stop = listenForChapterSwipes(page, origin, step, moreToRead);
  function send(type: string, y: number, x = 120, contacts = 1, cancelable = true) {
    const finger = { clientX: x, clientY: y, identifier: 7 };
    const event = Object.assign(new Event(type, { bubbles: true, cancelable }), {
      touches: type === 'touchend' ? [] : Array(contacts).fill(finger),
      changedTouches: [finger],
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }
  return { target, step, origin, stop, send, moreToRead };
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

  it('accepts a vertical swipe from either edge and lets an initial sideways drift resolve', () => {
    const { send, step } = setup(2);
    for (const x of [6, innerWidth - 6]) {
      send('touchstart', 440, x);
      expect(send('touchmove', 413, x)).toBe(true);
      expect(send('touchend', 390, x)).toBe(true);
    }
    send('touchstart', 440);
    expect(send('touchmove', 444, 136)).toBe(false);
    expect(send('touchmove', 480, 136)).toBe(true);
    send('touchend', 510, 136);
    expect(step.mock.calls).toEqual([[2, 1], [2, 1], [2, -1]]);
  });

  it('accepts short vertical flicks over links in both tablet orientations', () => {
    const { send, step, origin } = setup(4);
    vi.stubGlobal('innerHeight', 1078);
    send('touchstart', 220);
    expect(send('touchmove', 200, 138)).toBe(true);
    expect(send('touchend', 188, 140)).toBe(true);
    expect(step).toHaveBeenCalledExactlyOnceWith(4, 1);
    origin.mockReturnValue(5);
    vi.stubGlobal('innerHeight', 718);
    send('touchstart', 220);
    send('touchmove', 238);
    expect(send('touchend', 252)).toBe(true);
    expect(step).toHaveBeenLastCalledWith(5, -1);
    expect(step).toHaveBeenCalledTimes(2);
  });

  it('leaves only real forward reading room to native scroll and absorbs bottom bounce', () => {
    const { send, step, moreToRead } = setup(5);
    moreToRead.mockReturnValueOnce(true);
    send('touchstart', 300);
    expect(send('touchmove', 210)).toBe(false);
    expect(send('touchend', 210)).toBe(false);
    send('touchstart', 300);
    expect(send('touchmove', 210)).toBe(true);
    expect(send('touchend', 210)).toBe(true);
    expect(step).not.toHaveBeenCalled();
    send('touchstart', 300);
    send('touchmove', 352);
    send('touchend', 352);
    expect(step).toHaveBeenCalledExactlyOnceWith(5, -1);
  });

  it('keeps a drifting press on its arrow but never clicks a drag that left the target', () => {
    const { target, step, send } = setup(4);
    target.parentElement!.className = 'j-page-links';
    target.href = '#edit';
    target.getBoundingClientRect = () => new DOMRect(94, 394, 52, 52);

    send('touchstart', 420);
    expect(send('touchmove', 402)).toBe(true);
    expect(send('touchend', 400)).toBe(true);
    // The thumb moved upwards over Previous. A swipe would mean Next.
    expect(step).toHaveBeenCalledExactlyOnceWith(4, -1);
    send('touchstart', 420);
    send('touchmove', 380);
    send('touchend', 420);
    expect(step).toHaveBeenCalledTimes(1);
    send('touchstart', 420);
    send('touchmove', 404);
    send('touchmove', 328);
    send('touchend', 322);
    expect(step).toHaveBeenLastCalledWith(4, 1);
    expect(step).toHaveBeenCalledTimes(2);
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
