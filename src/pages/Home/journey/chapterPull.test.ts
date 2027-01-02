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
    vi.advanceTimersByTime(16);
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

  it('returns a small nudge to the current stop and carries a departure in its original direction', () => {
    expect(chapterPullDistance(0, 63, 0, false, 801)).toBe(-63);
    expect(chapterPullDistance(801, 853, 801, false, 1557)).toBe(-52);
    expect(chapterPullDistance(3384, 3264, 3384, false, 2313)).toBe(120);
    expect(chapterPullDistance(801, 972, 801, false, 1557)).toBe(585);
    expect(chapterPullDistance(1557, 1233, 1557, false, 801)).toBe(-432);
    expect(chapterPullDistance(2313, 2718, 2313, false, 3384)).toBe(666);
    expect(chapterPullDistance(3384, 2925, 3384, false, 2313)).toBe(-612);
    expect(chapterPullDistance(3264, 3304, 3384, false)).toBe(80);
    expect(chapterPullDistance(1090, 920, 801, false)).toBe(-119);
  });

  it('adds no motion during steady travel, then carries a fading tail without waiting for silence', () => {
    const { pull, wheel, move, scroll } = setup();
    let total = 0;
    function pulse(delta: number) {
      wheel(delta);
      move(scrollY + delta);
      total += delta;
      pull.present(scrollY, 801, total === 120, 1557);
      vi.advanceTimersByTime(16);
    }
    for (const delta of [40, 40, 40, 40, 31]) pulse(delta);
    expect(scroll).not.toHaveBeenCalled();
    for (const delta of [19, 12, 8, 5, 3]) pulse(delta);
    expect(scrollY).toBeGreaterThan(total);
    expect(scrollY).toBeLessThan(801);
    vi.advanceTimersByTime(600);
    expect(scrollY).toBe(801);
    expect(scroll.mock.calls.every(([{ top }]) => top! <= 801)).toBe(true);
    expect(pull.active).toBe(false);
  });

  it('joins at the incoming speed and eases to rest at the heading', () => {
    const { pull, wheel, move, scroll } = setup();
    vi.stubGlobal('scrollY', 801);
    for (const delta of [23, 18, 12]) {
      wheel(delta);
      vi.advanceTimersByTime(16);
      move(scrollY + delta);
      pull.present(scrollY, 1557, true);
    }
    const join = scrollY;
    vi.advanceTimersByTime(16);
    // The first assisted frame continues at roughly the pace of the
    // last two samples. A new ease-in from rest would barely move.
    expect(scrollY - join).toBeGreaterThanOrEqual(12);
    expect(scrollY - join).toBeLessThanOrEqual(18);
    vi.advanceTimersByTime(600);
    const positions = scroll.mock.calls.map(([{ top }]) => top!);
    expect(positions.at(-1)).toBe(1557);
    expect(1557 - positions.at(-2)!).toBeLessThan(4);
  });

  it('hands a complete wheel tick straight into the glide between paints', () => {
    const { pull, wheel, move } = setup();
    wheel(279);
    move(279);
    pull.present(scrollY, 801, true);
    vi.advanceTimersByTime(23);
    expect(scrollY).toBeGreaterThan(279);
    expect(scrollY).toBeLessThan(350);
    pull.cancel();
  });

  it('can pick up a slowing departure before the next example opens', () => {
    const { pull, wheel, move } = setup();
    vi.stubGlobal('scrollY', 801);
    let native = 801;
    for (const delta of [45, 45, 38, 24, 16, 10, 7, 5]) {
      wheel(delta);
      native += delta;
      move(scrollY + delta);
      pull.present(scrollY, 801, false, 1557);
      vi.advanceTimersByTime(16);
    }
    expect(scrollY).toBeGreaterThan(native);
    pull.present(scrollY, 1557, true, 2313);
    vi.advanceTimersByTime(650);
    expect(scrollY).toBe(1557);
  });

  it('allows a steady slower wheel to keep its cadence', () => {
    const { pull, wheel, move, scroll } = setup();
    for (const ms of [16, 20, 26, 30, 32, 32]) {
      wheel(34);
      move(scrollY + 34);
      pull.present(scrollY, 801, true);
      vi.advanceTimersByTime(ms);
    }
    expect(scroll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(650);
    expect(scrollY).toBe(801);
  });

  it('leaves room for momentum which already leads the curve and yields to a stronger burst', () => {
    const { pull, wheel, move, scroll } = setup();
    for (const delta of [60, 35, 18]) {
      wheel(delta);
      move(scrollY + delta);
      pull.present(scrollY, 801, true);
      vi.advanceTimersByTime(16);
    }
    expect(scroll).toHaveBeenCalled();
    // Native travel ahead of the ideal point should never be rewound.
    wheel(13);
    move(405);
    pull.present(scrollY, 801, false);
    vi.advanceTimersByTime(16);
    expect(scrollY).toBe(405);
    wheel(900);
    move(1305);
    pull.present(scrollY, 1557, true);
    vi.advanceTimersByTime(650);
    expect(scrollY).toBe(1557);
  });

  it('has a destination at every pixel between adjacent stops in either direction', () => {
    const stops = [0, 801, 1557, 2313, 3384];
    for (const direction of [1, -1]) {
      for (const [i, start] of stops.entries()) {
        const adjacent = stops[i + direction];
        if (adjacent === undefined) continue;
        for (let y = start + direction; y !== adjacent; y += direction) {
          const landing = y + chapterPullDistance(start, y, start, false, adjacent);
          expect([start, adjacent]).toContain(landing);
          expect(y + chapterPullDistance(start, y, adjacent, true)).toBe(adjacent);
        }
      }
    }
  });
});
