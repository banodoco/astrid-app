// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Orbit } from './Orbit';

const paint = vi.fn();
const gradient = vi.fn(() => ({ addColorStop: vi.fn() }));
const originalObserver = window.ResizeObserver;
let resize: () => void;
let width = 300;

beforeEach(() => {
  vi.useFakeTimers();
  width = 300;
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => width);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(120);
  window.ResizeObserver = class implements ResizeObserver {
    constructor(callback: ResizeObserverCallback) { resize = () => callback([], this); }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return {
      canvas: this, clearRect: paint, createRadialGradient: gradient,
      save() {}, restore() {}, translate() {}, scale() {}, beginPath() {}, arc() {},
      fill() {}, fillRect() {}, moveTo() {}, lineTo() {}, ellipse() {}, stroke() {}, drawImage() {},
    } as unknown as CanvasRenderingContext2D;
  });
});

afterEach(() => {
  cleanup();
  window.ResizeObserver = originalObserver;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('the orbit renderer', () => {
  it('creates the pearl lighting only for Preview and reuses it across pauses', () => {
    const preview = document.createElement('div');
    const view = render(<Orbit active motion />);
    expect(gradient).not.toHaveBeenCalled();
    view.rerender(<Orbit active motion preview={preview} />);
    expect(gradient).toHaveBeenCalled();
    const created = gradient.mock.calls.length;
    view.rerender(<Orbit active={false} motion preview={preview} />);
    view.rerender(<Orbit active motion preview={preview} />);
    expect(gradient).toHaveBeenCalledTimes(created);
  });

  it('avoids a second paint on the initial resize and sleeps when the view collapses', () => {
    render(<Orbit active motion />);
    resize();
    expect(paint).toHaveBeenCalledOnce();
    width = 0;
    resize();
    paint.mockClear();
    act(() => vi.advanceTimersByTime(500));
    expect(paint).not.toHaveBeenCalled();
    width = 300;
    resize();
    expect(paint).toHaveBeenCalledOnce();
  });

  it('lets the clock advance behind the loading sheet without drawing hidden frames', () => {
    const panel = (active: boolean) => (
      <div className="j-layer-media">
        <div className="j-layer-scene">
          <Orbit active={active} motion />
          <span className="j-orbit-cursor" />
        </div>
        <div className="j-layer-loading" />
      </div>
    );
    const view = render(panel(false));
    const sheet = view.container.querySelector('.j-layer-loading')!;
    Object.defineProperty(sheet, 'getAnimations', {
      value: () => [{ animationName: 'j-print-result', currentTime: 300, effect: { getTiming: () => ({ delay: 1500 }) } }],
    });
    paint.mockClear();
    view.rerender(panel(true));
    act(() => vi.advanceTimersByTime(1100));
    expect(paint).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(125));
    expect(paint).toHaveBeenCalled();
    const cursor = view.container.querySelector<HTMLElement>('.j-orbit-cursor')!;
    expect(parseFloat(cursor.style.translate)).toBeGreaterThan(38);
    expect(parseFloat(cursor.style.translate)).toBeLessThan(42);
  });
});
