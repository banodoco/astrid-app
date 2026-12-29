// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chapterPullDistance, createChapterPull } from './chapterPull';

describe('the last part of a desktop wheel gesture', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('lets a late first scroll start the settling delay, and yields immediately to new input', () => {
    vi.useFakeTimers();
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('scrollY', 0);
    const scroll = vi.fn(({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    vi.stubGlobal('scrollTo', scroll);
    const page = document.createElement('main');
    page.innerHTML = '<div class="j-story"><div class="j-note"></div></div>';
    document.body.append(page);
    vi.spyOn(page.querySelector('.j-note')!, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, 1099 - scrollY, 260, 304),
    );
    const pull = createChapterPull(page);
    try {
      pull.wheel(new WheelEvent('wheel', { deltaY: 689 }), 0);
      vi.advanceTimersByTime(1150);
      vi.stubGlobal('scrollY', 578);
      pull.moved();
      vi.advanceTimersByTime(25);
      vi.stubGlobal('scrollY', 689);
      pull.moved();
      vi.advanceTimersByTime(32);
      expect(scroll).not.toHaveBeenCalled();
      // Carry momentum on the first paints, before a second gesture
      // would be perceptible. A fresh ease-in barely moves here.
      vi.advanceTimersByTime(44);
      expect(scrollY).toBeGreaterThan(700);
      expect(scrollY).toBeLessThan(801);
      pull.wheel(new WheelEvent('wheel', { deltaY: -10 }), scrollY);
      const interrupted = scrollY;
      vi.advanceTimersByTime(1000);
      expect(scrollY).toBe(interrupted);
    } finally {
      pull.cancel();
      page.remove();
    }
  });

  it('catches an approach from nearly half a viewport but leaves room to stop between chapters', () => {
    expect(chapterPullDistance(430, 680, 120, 900)).toBe(120);
    expect(chapterPullDistance(1090, 920, -120, 900)).toBe(-120);
    expect(chapterPullDistance(430, 680, 290, 600)).toBe(0);
    expect(chapterPullDistance(430, 680, 500, 1500)).toBe(0);
    expect(chapterPullDistance(120, 510, 345, 900)).toBe(345);
    expect(chapterPullDistance(1570, 1150, -315, 900)).toBe(-315);
    expect(chapterPullDistance(680, 680, 60, 900)).toBe(0);
  });

  it('carries a partial approach to Vision all the way to its edge without trapping the return', () => {
    expect(chapterPullDistance(2412, 2872, 512, 900)).toBe(0);
    expect(chapterPullDistance(2412, 2872, 512, 900, true)).toBe(512);
    expect(chapterPullDistance(2412, 2772, 612, 900, true)).toBe(0);
    expect(chapterPullDistance(3384, 3264, 120, 900, true)).toBe(0);
    expect(chapterPullDistance(3384, 3450, -66, 900, true)).toBe(0);
  });

  it('can catch a slight overshoot, but never pulls a departing reader back', () => {
    expect(chapterPullDistance(400, 812, -12, 900)).toBe(-12);
    expect(chapterPullDistance(1000, 788, 12, 900)).toBe(12);
    expect(chapterPullDistance(400, 880, -80, 900)).toBe(-80);
    expect(chapterPullDistance(400, 944, -144, 900)).toBe(0);
    expect(chapterPullDistance(800, 812, -12, 900)).toBe(0);
    expect(chapterPullDistance(800, 780, 20, 900)).toBe(0);
  });
});
