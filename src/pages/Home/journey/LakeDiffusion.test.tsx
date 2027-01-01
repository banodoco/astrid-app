// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LakeDiffusion } from './LakeDiffusion';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('advances the exposure without replacing the counter on each frame', () => {
  vi.useFakeTimers();
  let progress = 0;
  const iteration = { current: document.createElement('b') };
  const mask = document.createElement('i');
  Object.defineProperty(mask, 'getAnimations', { value: () => [{
    animationName: 'j-denoise',
    effect: { getComputedTiming: () => ({ progress }) },
  }] });
  const image = document.createElement('div');
  image.append(document.createElement('img'), mask);
  render(<LakeDiffusion seed={1} waterline={0.5} paused={false} iteration={iteration} />, { container: mask });
  const digits = iteration.current.firstChild;
  expect(iteration.current).toHaveTextContent('00');
  for (const [time, expected] of [[0.47, '15'], [0.94, '30']] as const) {
    progress = time;
    act(() => vi.advanceTimersByTime(20));
    expect(iteration.current).toHaveTextContent(expected);
    expect(iteration.current.firstChild).toBe(digits);
  }
});
