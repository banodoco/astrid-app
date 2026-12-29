// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { GENERATE, EDIT, type Section } from './JourneyContext';
import { useJourneyPose } from './useJourneyPose';

const originalObserver = window.ResizeObserver;

afterEach(() => {
  window.ResizeObserver = originalObserver;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Editor({ chapter }: { chapter: Section }) {
  const grid = useRef<HTMLElement>(null);
  const height = useJourneyPose(grid, chapter, true);
  return (
    <main ref={grid}>
      <div className="j-stage" />
      <div className="astrid-editor-surfaces">
        <div className="astrid-surface astrid-timeline-surface" data-row={height} />
      </div>
    </main>
  );
}

it('fits changed rows in the same commit and suppresses transitions on late measurements', () => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
  vi.stubGlobal('innerWidth', 844);
  let measure: () => void;
  window.ResizeObserver = class implements ResizeObserver {
    constructor(read: ResizeObserverCallback) {
      measure = () => read([], this);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const page = render(<Editor chapter={EDIT} />);
  const host = page.getByRole('main');
  const stage = host.querySelector<HTMLElement>('.j-stage')!;
  const strip = host.querySelector<HTMLElement>('.astrid-surface')!;
  let expanded = false;
  let extra = 0;
  Object.defineProperties(stage, {
    offsetWidth: { get: () => (expanded ? 952 : 460) },
    offsetHeight: { get: () => (expanded ? 580 : 173) },
  });
  Object.defineProperties(strip, {
    offsetWidth: { get: () => (expanded ? 902 : 610) },
    offsetHeight: { get: () => Number(strip.dataset.row) * 2 + 58 + extra },
  });
  const flush = () =>
    act(() => {
      vi.advanceTimersByTime(64);
    });
  const transform = () => strip.style.getPropertyValue('--j-pose');
  act(() => measure());
  flush();
  expect(strip.dataset.row).toBe('57');

  expanded = true;
  vi.stubGlobal('innerWidth', 1440);
  act(() => measure());
  // Edit and Source share a lower edge behind the floating conversation.
  // Fit the picture and music tracks into this strip, allowing 58px for its ruler and edges.
  const projectedHeight = 580 * 0.68;
  const xScale = (952 * 0.98) / 902;
  expect(Number(strip.dataset.row)).toBe(Math.min(108, Math.round((projectedHeight / xScale - 58) / 2)));
  expect(host.dataset.journeyRefit).toBe('');
  const fitted = transform();
  // Waiting for ResizeObserver a second time would expose one stretched frame.
  act(() => measure());
  expect(transform()).toBe(fitted);
  flush();
  expect(host.dataset.journeyRefit).toBeUndefined();

  // A later layout correction should fit immediately, even after the guard clears.
  extra = 3;
  act(() => measure());
  expect(transform()).not.toBe(fitted);
  expect(host.dataset.journeyRefit).toBe('');
  flush();
  act(() => measure());
  expect(host.dataset.journeyRefit).toBeUndefined();

  // The desktop timeline holds still when the panel above it changes.
  const editPose = transform();
  page.rerender(<Editor chapter={GENERATE} />);
  expect(transform()).toBe(editPose);
  expect(host.dataset.journeyRefit).toBeUndefined();
  page.unmount();
});
