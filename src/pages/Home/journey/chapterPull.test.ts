// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chapterPullDistance, createChapterPull } from './chapterPull';

describe('the last part of a desktop wheel gesture', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function setup() {
    vi.useFakeTimers();
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('scrollY', 0);
    const scroll = vi.fn(({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    vi.stubGlobal('scrollTo', scroll);
    const pull = createChapterPull(document.body, vi.fn());
    const wheel = (deltaY: number) => pull.wheel(new WheelEvent('wheel', { deltaY }), scrollY);
    const move = (y: number) => {
      vi.stubGlobal('scrollY', y);
      pull.moved();
    };
    return { pull, wheel, move, scroll };
  }

  it('lets a late first scroll start the settling delay, and yields immediately to new input', () => {
    const { pull, wheel, move, scroll } = setup();
    wheel(689);
    vi.advanceTimersByTime(1150);
    move(578);
    pull.present(scrollY, 801, true);
    vi.advanceTimersByTime(25);
    move(689);
    pull.present(scrollY, 801, false);
    vi.advanceTimersByTime(32);
    expect(scroll).not.toHaveBeenCalled();
    // Carry momentum on the first paints, before a second gesture
    // would be perceptible. A fresh ease-in barely moves here.
    vi.advanceTimersByTime(44);
    expect(scrollY).toBeGreaterThan(700);
    expect(scrollY).toBeLessThan(801);
    wheel(-10);
    const interrupted = scrollY;
    vi.advanceTimersByTime(1000);
    expect(scrollY).toBe(interrupted);
    pull.cancel();
  });

  it('uses the last committed chapter even when wheel release precedes a fast skip decision', () => {
    const { pull, wheel, move, scroll } = setup();
    wheel(108);
    move(108);
    pull.present(scrollY, 801, true);
    wheel(990);
    move(1098);
    vi.advanceTimersByTime(135);
    expect(scroll).not.toHaveBeenCalled();
    pull.present(scrollY, 1557, true);
    vi.advanceTimersByTime(750);
    expect(scrollY).toBe(1557);
    expect(pull.active).toBe(false);
  });

  it('keeps the rest of a split WebKit wheel tick when the first paint stops a pixel short', () => {
    const { pull, wheel, move, scroll } = setup();
    vi.stubGlobal('scrollY', 801);
    wheel(279);
    move(1007);
    pull.present(scrollY, 801, false);
    vi.advanceTimersByTime(128);
    expect(scroll).not.toHaveBeenCalled();
    move(1080);
    pull.present(scrollY, 1557, true);
    vi.advanceTimersByTime(750);
    expect(scrollY).toBe(1557);
  });

  it('can reverse a glide and finish the return without a second change at release', () => {
    const { pull, wheel, move } = setup();
    wheel(108);
    move(108);
    pull.present(scrollY, 801, true);
    vi.advanceTimersByTime(160);
    expect(scrollY).toBeGreaterThan(108);
    wheel(-300);
    move(28);
    pull.present(scrollY, 0, true);
    wheel(-15);
    move(13);
    pull.present(scrollY, 0, false);
    vi.advanceTimersByTime(800);
    expect(scrollY).toBe(0);
  });

  it('has no second distance limit for a new example, including the hero and Vision', () => {
    expect(chapterPullDistance(0, 108, 801, true)).toBe(693);
    expect(chapterPullDistance(801, 1080, 1557, true)).toBe(477);
    expect(chapterPullDistance(1557, 1836, 2313, true)).toBe(477);
    expect(chapterPullDistance(2313, 2799, 3384, true)).toBe(585);
    expect(chapterPullDistance(2313, 1296, 1557, true)).toBe(261);
    expect(chapterPullDistance(0, 187, 1400, true)).toBe(1213);
    expect(chapterPullDistance(801, 245, 0, true)).toBe(-245);
    expect(chapterPullDistance(0, 800.4, 801, true)).toBe(0);
  });

  it('lets the reader leave a resting point, then approach it again', () => {
    expect(chapterPullDistance(0, 63, 0, false)).toBe(0);
    expect(chapterPullDistance(801, 853, 801, false)).toBe(0);
    expect(chapterPullDistance(3384, 3264, 3384, false)).toBe(0);
    expect(chapterPullDistance(3264, 3304, 3384, false)).toBe(80);
    expect(chapterPullDistance(1090, 920, 801, false)).toBe(-119);
    expect(chapterPullDistance(680, 680, 801, false)).toBe(0);
  });
});
