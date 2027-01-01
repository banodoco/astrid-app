// @vitest-environment jsdom
import { act, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { GENERATE, EDIT, EXTEND, type Section } from './JourneyContext';
import { generationTrackHeights, useJourneyPose } from './useJourneyPose';

const originalObserver = window.ResizeObserver;

afterEach(() => {
  window.ResizeObserver = originalObserver;
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Editor({ chapter }: { chapter: Section }) {
  const grid = useRef<HTMLElement>(null);
  const height = useJourneyPose(grid, chapter, true);
  return (
    <main ref={grid}>
      <div className="j-stage">
        <div className="j-illustration" />
      </div>
      <div className="astrid-editor-surfaces">
        <div className="astrid-surface astrid-timeline-surface" data-row={height} data-picture={chapter === GENERATE ? generationTrackHeights.V1 : height} />
        <div className="astrid-surface astrid-player-surface" />
        <div className="astrid-surface astrid-inspector-surface" />
      </div>
    </main>
  );
}

function observeSize() {
  let measure: () => void;
  window.ResizeObserver = class implements ResizeObserver {
    constructor(read: ResizeObserverCallback) {
      measure = () => read([], this);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  return () => measure();
}

it('lets the first resize delivery measure the opening strip without a synchronous layout on mount', () => {
  const measure = observeSize();
  const offsets = vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get');
  const view = render(<Editor chapter={1} />);
  const strip = view.container.querySelector('.astrid-timeline-surface')!;
  expect(strip).toHaveAttribute('data-row', '52');
  expect(offsets).not.toHaveBeenCalled();
  act(() => measure());
  expect(offsets).toHaveBeenCalled();
  view.unmount();
});

it.each([
  { width: 1440, height: 620, video: [650, 366], tools: [220, 180] },
  { width: 820, height: 680, video: [440, 248], tools: [215, 164] },
  { width: 390, height: 360, video: [280, 210], tools: [358, 44] },
])('folds the inspector and video at one uniform scale at $width px', ({ width, height, video, tools }) => {
  vi.stubGlobal('innerWidth', width);
  const measure = observeSize();
  const page = render(<Editor chapter={GENERATE} />);
  const size = (name: string, [w, h]: number[]) => {
    const node = page.container.querySelector<HTMLElement>('.' + name)!;
    Object.defineProperties(node, { offsetWidth: { value: w }, offsetHeight: { value: h } });
    return node;
  };
  size('j-stage', [width, height]);
  size('astrid-timeline-surface', [width, 168]);
  const player = size('astrid-player-surface', video);
  const inspector = size('astrid-inspector-surface', tools);
  act(() => measure());
  const scale = (el: HTMLElement) =>
    Number(el.style.getPropertyValue('--j-pose').match(/^translate3d\([^)]+\) scale\(([\d.]+)\)$/)?.[1]);
  expect(scale(player)).toBeGreaterThan(0);
  expect(scale(player)).toBeLessThan(1);
  expect(scale(inspector)).toBe(scale(player));
  expect(scale(player) * Math.max(video[1], tools[1])).toBeLessThan(height * 0.31);
});

it.each([
  { viewport: 1440, width: 952, height: 620, stackWidth: 86.4, stackHeight: 100 },
  { viewport: 390, width: 390, height: 545, stackWidth: 100, stackHeight: 58 },
  { viewport: 1024, width: 670, height: 382, stackWidth: 53, stackHeight: 100 },
])('aligns the folded cards with the film in both directions at $viewport px', (layout) => {
  const { viewport, width, height, stackWidth, stackHeight } = layout;
  vi.stubGlobal('innerWidth', viewport);
  const measure = observeSize();
  const page = render(<Editor chapter={EDIT} />);
  const stage = page.container.querySelector<HTMLElement>('.j-stage')!;
  const layer = stage.querySelector<HTMLElement>('.j-illustration')!;
  const strip = page.container.querySelector<HTMLElement>('.astrid-surface')!;
  layer.style.setProperty('--j-stack-width', stackWidth + '%');
  layer.style.setProperty('--j-stack-height', stackHeight + '%');
  Object.defineProperties(stage, { offsetWidth: { value: width }, offsetHeight: { value: height } });
  Object.defineProperties(strip, { offsetWidth: { value: width }, offsetHeight: { value: 180 } });
  act(() => measure());

  const center = () => {
    const pose = strip.style.getPropertyValue('--j-pose');
    const [, x, y, pitch, sy] = pose.match(
      /translate3d\(([^,]+)px,([^,]+)px,0\).*rotateX\(([^)]+)deg\).*scale\([^,]+,([^)]+)\)/,
    )!;
    // The phone's film pivots from its top edge.
    const projection = viewport <= 640 ? Number(sy) * Math.cos((Number(pitch) * Math.PI) / 180) : 1;
    return { x: Number(x) + width / 2, y: Number(y) + projection * strip.offsetHeight / 2 };
  };
  const shift = (axis: string) => parseFloat(stage.style.getPropertyValue('--j-fan-' + axis));
  const edit = center();
  const row = strip.dataset.row;
  const folded = { x: shift('x'), y: shift('y') };
  page.rerender(<Editor chapter={EXTEND} />);
  const stack = center();
  expect(strip.dataset.row).toBe(row);
  expect(stack.x + folded.x).toBeCloseTo(edit.x);
  expect(stack.y + folded.y).toBeCloseTo(edit.y);
  expect(shift('x')).toBeCloseTo(folded.x);
  expect(shift('y')).toBeCloseTo(folded.y);
  page.unmount();
});

it('keeps a phone fold in flight when the toolbar moves both surfaces together', () => {
  vi.stubGlobal('innerWidth', 390);
  const measure = observeSize();
  const page = render(<Editor chapter={GENERATE} />);
  const host = page.getByRole('main');
  const stage = host.querySelector<HTMLElement>('.j-stage')!;
  const editor = host.querySelector<HTMLElement>('.astrid-editor-surfaces')!;
  let gap = 48;
  Object.defineProperty(stage, 'offsetTop', { get: () => gap });
  Object.defineProperty(editor, 'offsetTop', { value: gap });
  act(() => measure());
  expect(host.dataset.journeyRefit).toBeUndefined();

  gap += 20;
  act(() => window.dispatchEvent(new Event('resize')));
  expect(host.dataset.journeyRefit).toBe('');
  page.unmount();
});

it('fits changed rows in the same commit and suppresses transitions on late measurements', () => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
  vi.stubGlobal('innerWidth', 844);
  const measure = observeSize();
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
    offsetHeight: { get: () => Number(strip.dataset.row) + Number(strip.dataset.picture) + 58 + extra },
  });
  const flush = () =>
    act(() => {
      vi.advanceTimersByTime(64);
    });
  const transform = () => strip.style.getPropertyValue('--j-pose');
  act(() => measure());
  flush();
  // On a shallow touch screen only the project header sits above the
  // strip. The rows reach the same 99% lower edge as Generate.
  const compactHeight = 173 * (0.99 - 0.141);
  const compactScale = (460 * 0.99) / 610;
  expect(Number(strip.dataset.row)).toBe(Math.round((compactHeight / compactScale - 58) / 2));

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

  // The gallery borrows the top of the strip while the picture lane is
  // empty. The two poses must still agree on the bottom edge.
  const bounds = () => {
    const [, dy, sy] = transform().match(/translate3d\([^,]+,([^,]+)px,0\).*scale\([^,]+,([^)]+)\)/)!;
    const center = Number(dy) + strip.offsetHeight / 2;
    const height = strip.offsetHeight * Number(sy);
    return { bottom: center + height / 2, height };
  };
  const edit = bounds();
  page.rerender(<Editor chapter={GENERATE} />);
  expect(bounds().height).toBeLessThan(edit.height);
  expect(bounds().bottom).toBeCloseTo(edit.bottom);
  expect(Number(strip.dataset.picture)).toBeLessThan(Number(strip.dataset.row) / 2);
  expect(host.dataset.journeyRefit).toBeUndefined();
  page.unmount();
});
