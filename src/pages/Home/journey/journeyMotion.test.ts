import { describe, expect, it } from 'vitest';
import { recentHistory } from './journeyScript';
import { addMessage, delivery } from './journeyMessages';
import { nextStep, readingPosition, sectionAt, settleDelay, poseDuration } from './journeyMotion';

describe('chapter choreography', () => {
  const tops = [1000, 2450, 3900, 5350];
  it('keeps the previous chapter until a retained page has distinct anchor positions', () => {
    expect(sectionAt([427, 427, 427, 427], 427, 760, false, 1)).toBe(1);
    expect(sectionAt([0, 0, 0, 0], 0, 844, true, 4)).toBe(4);
  });
  it('tracks the opening and all three examples and stops when the whole sheet lifts', () => {
    const anchors = [220, 1120, 2020, 3820];
    const sample = (y: number) => readingPosition(anchors, y, 1000);
    expect(sample(-20)).toBe(0);
    expect(sample(0)).toBe(0);
    expect(sample(110)).toBe(12.5);
    expect(sample(220)).toBe(25);
    expect(readingPosition(anchors, 75, 1000, 100)).toBe(0);
    expect(readingPosition(anchors, 160, 1000, 100)).toBe(12.5);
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
  it('changes at the same stop in either direction when scrolling between snapped pages', () => {
    const stops = [540, 900, 1260, 1980];
    for (const height of [400, 440]) {
      expect(sectionAt(stops, 180, height, true, 2, 130, true)).toBe(1);
      expect(sectionAt(stops, 360, height, true, 1, 130, true)).toBe(1);
      expect(sectionAt(stops, 360, height, true, 2, 130, true)).toBe(2);
      expect(sectionAt(stops, 395, height, true, 1, 130, true)).toBe(2);
      expect(sectionAt(stops, 688, height, true, 3, 130, true)).toBe(2);
      expect(sectionAt(stops, 750, height, true, 2, 130, true)).toBe(3);
      expect(sectionAt(stops, 1260, height, true, 5, 130, true)).toBe(4);
      expect(sectionAt(stops, 1980, height, true, 2, 130, true)).toBe(5);
    }
  });
  it('keeps the requests in their original order when revisiting a completed turn', () => {
    const view = delivery(2, 0, false, false).message;
    const tool = delivery(2, 1, false, false).message;
    const gpu = delivery(2, 2, false, false).message;
    const clip = delivery(3, 7, false, false).message;
    const cut = delivery(4, 6, false, false).message;
    const thread = [view, tool, gpu, clip, cut];
    for (const entry of [clip, tool, view, cut]) {
      expect(addMessage(thread, entry)).toBe(thread);
      expect(addMessage(thread, { ...entry, pending: 'Waiting' })).toBe(thread);
    }
    const vertical = delivery(3, 1, true, false).message;
    const inProgress = addMessage(thread, vertical);
    expect(inProgress.at(-1)?.pending).toBe('Reframing');
    expect(addMessage(inProgress, cut)).toBe(inProgress);
    expect(addMessage(inProgress, delivery(3, 1, false, false).message)).toHaveLength(6);
  });
  it('keeps a single turn for several events, including the last lake delivery', () => {
    const messages = [delivery(3, 2, true, false).message];
    for (let step = 3; step <= 6; step++)
      expect(addMessage(messages, delivery(3, step, true, false).message)).toBe(messages);
    const final = addMessage(messages, delivery(3, 7, false, false).message);
    expect(final).toHaveLength(1);
    expect(final[0].pending).toBeUndefined();
    expect(final[0].reply).toBe('Five 9:16 clips added to Source.');
  });
  it('leaves the last word to the editor without adding a chat reply on the final drag', () => {
    const turn = delivery(4, 5, false, false).message;
    const complete = [turn];
    expect(addMessage(complete, delivery(4, 6, true, false).message)).toBe(complete);
    expect(recentHistory(6)).toEqual([
      'Astrid · synced all 3 shots',
      'You · lowered the music',
      'Astrid · slowed Passing shapes',
      'You · extended A quiet finish',
    ]);
  });
  it('loops only the tools and holds both the fifth print and the final cut', () => {
    expect(settleDelay - poseDuration).toBeGreaterThanOrEqual(200);
    expect(nextStep(2, 2)).toBe(0);
    expect(nextStep(3, 7)).toBe(7);
    expect(nextStep(4, 5)).toBe(6);
    expect(nextStep(4, 6)).toBe(6);
  });
});
