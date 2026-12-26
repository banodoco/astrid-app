import { describe, expect, it } from 'vitest';
import { nextStep, sectionAt, settleDelay, poseDuration } from './journeyMotion';

describe('chapter choreography', () => {
  const tops = [1000, 2450, 3900, 5350];
  it('keeps the previous chapter until a retained page has distinct anchor positions', () => {
    expect(sectionAt([427, 427, 427, 427], 427, 760, false, 1)).toBe(1);
    expect(sectionAt([0, 0, 0, 0], 0, 844, true, 4)).toBe(4);
  });
  it('resolves a flick without running through intermediate poses', () => {
    expect(sectionAt(tops, 5400, 1000, false, 1)).toBe(5);
    expect(sectionAt(tops, 2450, 1000, false, 5)).toBe(3);
    expect(sectionAt(tops, -30, 1000, false, 5)).toBe(1);
  });
  it('holds a pose across a small reversal and uses the phone trigger line', () => {
    expect(sectionAt(tops, 1750, 1000, false, 2)).toBe(2);
    expect(sectionAt(tops, 1750, 1000, false, 3)).toBe(3);
    // The pinned stage leaves the outgoing controls visible until the
    // next anchor is close to mid-screen. A small reversal holds that pose.
    expect(sectionAt(tops, 1850, 1000, true, 2)).toBe(2);
    expect(sectionAt(tops, 1980, 1000, true, 2)).toBe(3);
    expect(sectionAt(tops, 1940, 1000, true, 3)).toBe(3);
    expect(sectionAt(tops, 1940, 1000, true, 2)).toBe(2);
    expect(sectionAt(tops, 4680, 1000, true, 4)).toBe(5);
    expect(sectionAt(tops, 60, 1000, true, 1)).toBe(1);
    expect(sectionAt(tops, 60, 1000, true, 2)).toBe(2);
  });
  it('lets a stacked landscape hero scroll to its bottom before the first demo', () => {
    expect(sectionAt(tops, 485, 390, true, 1, 485)).toBe(1);
    expect(sectionAt(tops, 540, 390, true, 1, 485)).toBe(2);
    expect(sectionAt(tops, 490, 390, true, 2, 485)).toBe(1);
  });
  it('allows the last clip to land, then loops only the ambient beats', () => {
    expect(settleDelay - poseDuration).toBeGreaterThanOrEqual(200);
    expect(nextStep(2, 2)).toBe(0);
    expect(nextStep(3, 7)).toBe(7);
    expect(nextStep(4, 6)).toBe(7);
    expect(nextStep(4, 12)).toBe(7);
  });
});
