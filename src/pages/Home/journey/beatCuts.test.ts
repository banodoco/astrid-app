import { describe, expect, it, vi } from 'vitest';
import { beatCuts, cutFrames } from './beatCuts';
import { JOURNEY_DOWNBEATS } from './journeyTiming';

const original = [0, 6, 18, 26];
const destination = [0, ...JOURNEY_DOWNBEATS];

describe('Beat-sync choreography', () => {
  it('moves one shared edge per gesture, keeping all three clips contiguous', () => {
    const [opening, middle, last] = [0, 1, 2].map((i) => cutFrames(original, destination, i));
    for (const [k, key] of opening.entries()) {
      const firstCut = parseFloat(key.left) + parseFloat(key.width);
      const nextCut = parseFloat(middle[k].left) + parseFloat(middle[k].width);
      const end = parseFloat(last[k].left) + parseFloat(last[k].width);
      expect(firstCut).toEqual(parseFloat(middle[k].left));
      expect(nextCut).toEqual(parseFloat(last[k].left));
      expect([firstCut, nextCut, end]).toEqual([k < 2 ? 6 : 7, k < 4 ? 18 : 19, k < 6 ? 26 : 27]);
      expect(middle[k].offset).toBe(key.offset);
      expect(last[k].offset).toBe(key.offset);
    }
    expect(opening.map((key) => Math.round(key.offset * 1520))).toEqual([0, 200, 520, 700, 1020, 1200, 1520]);
  });

  it('starts on adoption, shares a paused gesture’s time and retires the old pixels on refit', () => {
    const move = {
      currentTime: 0,
      playState: 'paused',
      play: vi.fn(),
      cancel: vi.fn(),
      pause: vi.fn(),
    };
    const animate = vi.fn(() => move);
    const clips = (edges: number[]) =>
      edges.slice(1).map((right, i) => ({
        style: { left: edges[i] + 'px', width: right - edges[i] + 'px' },
        animate,
      })) as unknown as HTMLElement[];
    const audio = { style: { width: '28px' } } as HTMLElement;
    const cuts = beatCuts({
      dataset: { paused: 'true' },
      querySelector: () => ({ getAnimations: () => [{ currentTime: 105 }] }),
    } as unknown as HTMLElement);

    cuts.update(clips(original), audio);
    cuts.update(clips(original), audio);
    expect(animate).not.toHaveBeenCalled();
    cuts.update(clips(destination), audio);
    cuts.update(clips(destination), audio);
    expect(animate).toHaveBeenCalledTimes(3);
    expect(move.currentTime).toBe(105);
    expect(move.pause).toHaveBeenCalledTimes(3);
    cuts.resume();
    expect(move.play).toHaveBeenCalledTimes(3);
    audio.style.width = '27px';
    cuts.update(clips(destination), audio);
    cuts.cancel();
    expect(move.cancel).toHaveBeenCalledTimes(3);
  });

  it('aligns a pending cut to the final frozen paint when a tab hides mid-gesture', async () => {
    const snip = { currentTime: 112, pending: true, ready: Promise.resolve() };
    const host = {
      dataset: { paused: 'false' },
      querySelector: () => ({ getAnimations: () => [snip] }),
    };
    const moves = [0, 1, 2].map(() => ({ currentTime: 0, pause: vi.fn() }));
    const clips = (edges: number[]) =>
      moves.map((move, i) => ({
        style: { left: edges[i] + 'px', width: edges[i + 1] - edges[i] + 'px' },
        animate: () => move,
      })) as unknown as HTMLElement[];
    const music = { style: { width: '28px' } } as HTMLElement;
    const cuts = beatCuts(host as unknown as HTMLElement);
    cuts.update(clips(original), music);
    cuts.update(clips(destination), music);
    host.dataset.paused = 'true';
    cuts.pause();
    expect(moves.map((move) => move.currentTime)).toEqual([112, 112, 112]);
    snip.currentTime = 134;
    await snip.ready;
    expect(moves.map((move) => move.currentTime)).toEqual([134, 134, 134]);
  });
});
