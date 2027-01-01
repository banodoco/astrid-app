// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BeatTimeline } from './BeatExamples';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function advance(ms: number) {
  act(() => vi.advanceTimersByTime(ms));
}

describe('the timeline example', () => {
  it('lets the meter rise and fall once per downbeat even on the short pass', () => {
    const view = render(<BeatTimeline active delay={0} duration={2800} score="" />);
    const middle = view.container.querySelectorAll<HTMLElement>('.j-sound-meter b')[2];
    const heights: number[] = [];
    for (let ms = 0; ms < 2800; ms += 32) {
      advance(32);
      heights.push(Number(middle.style.scale.split(' ')[1]));
    }
    const peaks = heights.filter((v, i) => v > 0.8 && heights[i - 1] <= 0.8);
    expect(peaks).toHaveLength(7);
    const changes = heights.slice(1).map((v, i) => Math.abs(v - heights[i]));
    expect(Math.max(...changes)).toBeLessThan(0.3);
  });

  it('sleeps through the lead and keeps the remaining delay while hidden', () => {
    const frames = vi.spyOn(window, 'requestAnimationFrame');
    const timeline = (active: boolean) => <BeatTimeline active={active} delay={2180} duration={4900} score="" />;
    const view = render(timeline(true));
    advance(1800);
    view.rerender(timeline(false));
    advance(5000);
    view.rerender(timeline(true));
    advance(379);
    expect(frames).not.toHaveBeenCalled();
    advance(1);
    expect(frames).toHaveBeenCalledTimes(1);
    view.unmount();
    frames.mockRestore();
  });
  it('leaves the completed timeline visible on a still first render', () => {
    const view = render(<BeatTimeline active={false} delay={250} duration={4900} score="" />);
    expect(view.container.querySelector('.j-strip')).not.toHaveAttribute('data-planted');
    expect(view.container.querySelector('time')).toHaveTextContent('0:28');
  });

  it('plays the five shots silently and plants each marker on its own beat on successive passes', () => {
    const view = render(<BeatTimeline active delay={250} duration={4900} score="M1 0v9" />);
    const pins = [...view.container.querySelectorAll('i')];
    const strip = view.container.querySelector('.j-strip');
    const digits = view.container.querySelector('time')!.firstChild;
    const drops = () => pins.map((pin) => Number(pin.style.getPropertyValue('--drop')));
    expect(view.container.querySelectorAll('img')).toHaveLength(5);
    expect(view.container.querySelector('audio,video')).toBeNull();
    expect(drops()).toEqual([0, 0, 0]);
    expect(strip).toHaveAttribute('data-planted', '0');
    advance(1350);
    expect(drops()[0]).toBeGreaterThan(0);
    expect(drops()[0]).toBeLessThan(1);
    advance(180);
    for (let i = 0; i < 3; i++) {
      if (i) advance(700);
      expect(view.container.querySelector('time')).toHaveTextContent(['0:07', '0:11', '0:15'][i]);
      expect(view.container.querySelector('time')!.firstChild).toBe(digits);
      expect(drops()).toEqual(pins.map((_, j) => Number(j <= i)));
      expect(strip).toHaveAttribute('data-planted', String(i + 1));
      expect(Number(pins[i].style.getPropertyValue('--hit'))).toBeGreaterThan(0.5);
    }
    advance(2800);
    expect(drops()).toEqual([0, 0, 0]);
    expect(strip).toHaveAttribute('data-planted', '3');
    advance(1150);
    expect(drops()).toEqual([1, 0, 0]);
  });

  it('preserves the in-flight frame during a pause and stops when the layer exits', () => {
    const timeline = (active: boolean) => (
      <BeatTimeline active={active} delay={50} duration={2800} score="" />
    );
    const view = render(timeline(true));
    advance(900);
    const strip = view.container.querySelector<HTMLDivElement>('.j-strip')!;
    const position = () => strip.style.getPropertyValue('--played');
    const before = position();
    expect(parseFloat(before)).toBeGreaterThan(25);
    view.rerender(timeline(false));
    advance(5000);
    expect(position()).toBe(before);
    view.rerender(timeline(true));
    expect(position()).toBe(before);
    advance(250);
    expect(parseFloat(position())).toBeGreaterThan(parseFloat(before));
    view.unmount();
    const held = position();
    advance(1000);
    expect(position()).toBe(held);
  });
});
