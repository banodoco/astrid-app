import { describe, expect, it } from 'vitest';
import { conversations, exchangeAt, previousExchange, recentHistory } from './journeyScript';
import { nextStep, readingPosition, sectionAt, settleDelay, poseDuration } from './journeyMotion';

describe('chapter choreography', () => {
  const tops = [1000, 2450, 3900, 5350];
  it('keeps the previous chapter until a retained page has distinct anchor positions', () => {
    expect(sectionAt([427, 427, 427, 427], 427, 760, false, 1)).toBe(1);
    expect(sectionAt([0, 0, 0, 0], 0, 844, true, 4)).toBe(4);
  });
  it('tracks the three reading positions and stops when the whole sheet lifts', () => {
    const anchors = [220, 1120, 2020, 3820];
    const sample = (y: number) => readingPosition(anchors, y, 1000);
    expect(sample(110)).toBe(25);
    expect(sample(670)).toBe(37.5);
    expect(sample(1120)).toBe(50);
    expect(sample(2020)).toBe(75);
    expect(sample(2420)).toBe(87.5);
    expect(sample(2820)).toBe(100);
    expect(sample(3820)).toBe(100);
  });
  it('resolves a flick without running through intermediate poses', () => {
    expect(sectionAt(tops, 5400, 1000, false, 1)).toBe(5);
    expect(sectionAt(tops, 2450, 1000, false, 5)).toBe(3);
    expect(sectionAt(tops, -30, 1000, false, 5)).toBe(1);
  });
  it('holds a pose across a small reversal and uses the phone trigger line', () => {
    expect(sectionAt(tops, 1750, 1000, false, 2)).toBe(2);
    expect(sectionAt(tops, 1750, 1000, false, 3)).toBe(3);
    // Change the example and explanation at the same stop. A small
    // reversal should not immediately change the selected chapter.
    expect(sectionAt(tops, 2300, 1000, true, 2)).toBe(2);
    expect(sectionAt(tops, 2410, 1000, true, 2)).toBe(3);
    expect(sectionAt(tops, 2370, 1000, true, 3)).toBe(3);
    expect(sectionAt(tops, 2370, 1000, true, 2)).toBe(2);
    expect(sectionAt(tops, 4680, 1000, true, 4)).toBe(5);
    expect(sectionAt(tops, 60, 1000, true, 1)).toBe(1);
    expect(sectionAt(tops, 60, 1000, true, 2)).toBe(2);
  });
  it('keeps the pinned trigger lines steady while the phone toolbar retracts', () => {
    const anchors = [122.32, 622.72, 1123.12, 2123.92];
    for (const height of [556, 640, 556]) {
      for (const current of [2, 3] as const) {
        const stop = anchors[current - 1];
        const next = current === 2 ? 3 : 4;
        expect(sectionAt(anchors, stop - 25, height, true, current)).toBe(current);
        expect(sectionAt(anchors, stop - 22, height, true, current)).toBe(next);
        expect(sectionAt(anchors, stop - 60, height, true, next)).toBe(current);
        expect(sectionAt(anchors, stop - 55, height, true, next)).toBe(next);
        expect(sectionAt(anchors, stop, height, true, current)).toBe(next);
      }
    }
    expect(sectionAt(anchors, anchors[3] - 400, 556, true, 4)).toBe(4);
    expect(sectionAt(anchors, anchors[3] - 400, 640, true, 4)).toBe(5);
  });
  it('lets a stacked landscape hero scroll to its bottom before the first demo', () => {
    expect(sectionAt(tops, 485, 390, true, 1, 485)).toBe(1);
    expect(sectionAt(tops, 540, 390, true, 1, 485)).toBe(2);
    expect(sectionAt(tops, 490, 390, true, 2, 485)).toBe(1);
  });
  it('continues the prior chapter before showing the next request', () => {
    expect(previousExchange(2, 1)).toBeUndefined();
    expect(previousExchange(3, 0)).toEqual(conversations[2][2]);
    expect(previousExchange(4, 0)).toEqual(conversations[3][2]);
    expect(previousExchange(3, exchangeAt(3, 1))).toEqual(conversations[3][0]);
    expect(previousExchange(4, exchangeAt(4, 6))).toEqual(conversations[4][1]);
  });
  it('keeps the previous exchange and History in step through a second pass', () => {
    let events = recentHistory(12, false);
    let prior = conversations[4].at(-1);
    expect(previousExchange(4, exchangeAt(4, 7))).toEqual(conversations[4][2]);
    for (let step = 7; step <= 12; step++) {
      const index = exchangeAt(4, step);
      expect(previousExchange(4, index, true)).toEqual(prior);
      prior = conversations[4][index];
      const next = recentHistory(step, true);
      expect(next.slice(0, 3)).toEqual(events.slice(1));
      expect(next[3]).toBe(recentHistory(step, false)[3]);
      events = next;
    }
  });
  it('allows the last clip to land, then loops only the ambient beats', () => {
    expect(settleDelay - poseDuration).toBeGreaterThanOrEqual(200);
    expect(nextStep(2, 2)).toBe(0);
    expect(nextStep(3, 7)).toBe(7);
    expect(nextStep(4, 6)).toBe(7);
    expect(nextStep(4, 12)).toBe(7);
  });
});
