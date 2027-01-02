// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StructureView } from './StructureView';
import { renderStructure } from './StructureViewScene';
import { atSecond, buoyAt, crossingMs, frames, voyage } from './StructureViewWorld';
import type { SceneRequest, SceneReply } from './structureWorker';

vi.mock('./StructureViewScene', () => ({ renderStructure: vi.fn() }));

const original = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'transferControlToOffscreen');
const surface = {} as OffscreenCanvas;
const transfer = vi.fn(() => surface);
const local = { play: vi.fn(), resize: vi.fn(), dispose: vi.fn() };
const workers: FakeWorker[] = [];

class FakeWorker {
  postMessage = vi.fn<(request: SceneRequest, transfer?: Transferable[]) => void>();
  terminate = vi.fn();
  onmessage: ((event: { data: SceneReply }) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  constructor() {
    workers.push(this);
  }
  reply(data: SceneReply) {
    act(() => this.onmessage?.({ data }));
  }
}

async function settle(ms = 241) {
  await act(async () => vi.advanceTimersByTimeAsync(ms));
  await act(async () => vi.dynamicImportSettled());
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', FakeWorker);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as WebGL2RenderingContext);
  vi.stubGlobal('devicePixelRatio', 3);
  Object.defineProperty(HTMLCanvasElement.prototype, 'transferControlToOffscreen', {
    configurable: true,
    value: transfer,
  });
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(300);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(220);
  vi.mocked(renderStructure).mockReturnValue(local);
});

afterEach(() => {
  cleanup();
  if (original) Object.defineProperty(HTMLCanvasElement.prototype, 'transferControlToOffscreen', original);
  else Reflect.deleteProperty(HTMLCanvasElement.prototype, 'transferControlToOffscreen');
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  workers.length = 0;
});

describe('the illustrated 3D panel', () => {
  it('maps the final five shots and the three music cues onto the same crossing', () => {
    const { container } = render(<StructureView active={false} />);
    const images = Array.from(container.querySelectorAll('svg image'));
    expect(images.map((image) => image.getAttribute('href'))).toEqual(
      [1, 2, 3, 4, 5].map((n) => '/astrid/journey/lake-0' + n + '-wide.webp'),
    );
    const boundaries = [0, 3, 7, 11, 19, 28].map(atSecond);
    frames.forEach(({ x, width }, i) => {
      expect(x - 0.8).toBeCloseTo(boundaries[i]);
      expect(x + width + 0.8).toBeCloseTo(boundaries[i + 1]);
      expect(Number(images[i].getAttribute('width'))).toBeCloseTo(width);
    });
    const buoys = Array.from(container.querySelectorAll('svg [data-beat]'));
    expect(buoys.map((marker) => Number(marker.getAttribute('data-beat')))).toEqual([7, 11, 15]);
    const initial = voyage(0);
    for (const [i, beat] of [7, 11, 15].entries()) {
      const ms = ((beat - initial.seconds) * crossingMs) / 28;
      const before = voyage(ms - 10);
      const after = voyage(ms + 10);
      expect(before.cursor[0]).toBeLessThan(buoyAt(beat)[0]);
      expect(after.cursor[0]).toBeGreaterThan(buoyAt(beat)[0]);
      expect(after.canoe[0]).toBeGreaterThan(before.canoe[0]);
      expect(before.scales[i]).toBe(1);
      expect(after.scales[i]).toBeGreaterThan(1.4);
      expect(after.scales.filter((scale) => scale > 1)).toHaveLength(1);
    }
    expect(voyage(crossingMs)).toEqual(initial);
  });

  it('warms the scene under a loading sheet but waits for both the reveal and a quiet frame', async () => {
    let uncover!: () => void;
    const finished = new Promise<void>((resolve) => {
      uncover = resolve;
    });
    const panel = (active: boolean) => (
      <div className="j-layer-media">
        <StructureView active={active} />
        <div className="j-layer-loading" />
      </div>
    );
    const view = render(panel(false));
    Object.defineProperty(view.container.querySelector('.j-layer-loading'), 'getAnimations', {
      value: () => [{ animationName: 'j-print-result', playState: 'running', finished }],
    });
    view.rerender(panel(true));
    await settle();
    const [worker] = workers;
    worker.reply('initialized');
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'play', running: false });
    window.dispatchEvent(new Event('scroll'));
    uncover();
    await settle(239);
    expect(worker.postMessage).not.toHaveBeenCalledWith({ type: 'play', running: true });
    await settle(1);
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'play', running: true });
  });

  it('starts on a quiet frame, waits for a real picture and pauses the worker during motion', async () => {
    const view = render(<StructureView active />);
    await settle(150);
    window.dispatchEvent(new Event('scroll'));
    await settle(200);
    expect(workers).toHaveLength(0);
    await settle(52);
    expect(workers).toHaveLength(1);
    const [worker] = workers;
    const canvas = view.container.querySelector('canvas')!;
    const svg = view.container.querySelector('svg')!;
    expect(transfer).toHaveBeenCalledOnce();
    expect(worker.postMessage).toHaveBeenCalledWith(
      { type: 'init', canvas: surface, clips: expect.arrayContaining([expect.any(String)]) },
      [surface],
    );
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    worker.reply('initialized');
    expect(worker.postMessage).toHaveBeenCalledWith({ type: 'resize', width: 300, height: 220, ratio: 2 });
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'play', running: true });
    expect(canvas.style.opacity).toBe('0');
    expect(canvas.style.transition).toBe('');
    expect(svg.style.transition).toBe('');
    expect(svg.style.opacity).not.toBe('0');
    worker.reply('frame');
    expect(canvas.style.opacity).toBe('1');
    expect(svg.style.opacity).toBe('0');
    window.dispatchEvent(new Event('scroll'));
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'play', running: false });
    await settle();
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'play', running: true });
    view.rerender(<StructureView active={false} />);
    await settle(9000);
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'play', running: false });
    expect(renderStructure).not.toHaveBeenCalled();
    view.unmount();
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'dispose' });
    worker.reply('disposed');
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('tries a fresh canvas after a startup failure and ignores a late worker message', async () => {
    const view = render(<StructureView active />);
    await settle();
    const [worker] = workers;
    const previous = view.container.querySelector('canvas');
    const late = worker.onmessage;
    worker.reply('failed');
    await settle();
    const canvas = view.container.querySelector('canvas');
    const svg = view.container.querySelector('svg')!;
    expect(canvas).not.toBe(previous);
    expect(renderStructure).toHaveBeenCalledOnce();
    expect(local.play).toHaveBeenLastCalledWith(true);
    expect(worker.terminate).toHaveBeenCalledOnce();
    late?.({ data: 'frame' });
    expect(svg.style.opacity).not.toBe('0');
    const [target, clips, firstFrame] = vi.mocked(renderStructure).mock.calls[0];
    expect(target).toBe(canvas);
    expect(HTMLCanvasElement.prototype.getContext).toHaveBeenCalledWith(
      'webgl2',
      { alpha: true, antialias: true, depth: false },
    );
    expect(clips).toHaveLength(5);
    firstFrame();
    expect(svg.style.opacity).toBe('0');
    canvas?.dispatchEvent(new Event('webglcontextlost'));
    expect(svg.style.opacity).toBe('1');
    expect(local.dispose).toHaveBeenCalledOnce();
    expect(view.container.querySelector('canvas')).toBeNull();
  });

  it('keeps the still on context loss after a successful frame', async () => {
    const view = render(<StructureView active />);
    await settle();
    const [worker] = workers;
    worker.reply('initialized');
    worker.reply('frame');
    worker.reply('failed');
    await settle(9000);
    expect(view.container.querySelector('svg')?.style.opacity).toBe('1');
    expect(view.container.querySelector('canvas')).toBeNull();
    expect(renderStructure).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('recovers locally when worker setup times out or is blocked', async () => {
    const first = render(<StructureView active />);
    await settle();
    await settle(9000);
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    expect(renderStructure).toHaveBeenCalledOnce();
    first.unmount();
    transfer.mockImplementationOnce(() => {
      throw new Error('transfer unavailable');
    });
    render(<StructureView active />);
    await settle();
    expect(renderStructure).toHaveBeenCalledTimes(2);
  });

  it('counts only playing time while waiting for the first frame and ignores late replies', async () => {
    const view = render(<StructureView active />);
    await settle();
    const [worker] = workers;
    worker.reply('initialized');
    await settle(4000);
    view.rerender(<StructureView active={false} />);
    await settle(9000);
    view.rerender(<StructureView active />);
    await settle(240 + 3900);
    expect(renderStructure).not.toHaveBeenCalled();
    await settle(100);
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'dispose' });
    expect(renderStructure).toHaveBeenCalledOnce();
    const svg = view.container.querySelector('svg')!;
    worker.reply('frame');
    expect(svg.style.opacity).not.toBe('0');
    const firstFrame = vi.mocked(renderStructure).mock.calls[0][2];
    firstFrame();
    await settle(9000);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(local.dispose).not.toHaveBeenCalled();
    expect(svg.style.opacity).toBe('0');
  });

  it('retires a stalled local renderer and keeps the animated SVG even if a texture arrives late', async () => {
    vi.stubGlobal('Worker', undefined);
    const view = render(<StructureView active />);
    await settle();
    const firstFrame = vi.mocked(renderStructure).mock.calls[0][2];
    const cursor = view.container.querySelector('[data-cursor]')!;
    const opening = cursor.getAttribute('transform');
    await settle(8500);
    expect(local.dispose).toHaveBeenCalledOnce();
    expect(view.container.querySelector('canvas')).toBeNull();
    firstFrame();
    expect(view.container.querySelector('svg')?.style.opacity).toBe('1');
    expect(cursor.getAttribute('transform')).not.toBe(opening);
  });

  it('defers the local fallback when a worker times out behind another example', async () => {
    const view = render(<StructureView active />);
    await settle();
    const [worker] = workers;
    view.rerender(<StructureView active={false} />);
    await settle(8000);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(view.container.querySelector('canvas')).toBeNull();
    expect(HTMLCanvasElement.prototype.getContext).not.toHaveBeenCalled();
    expect(renderStructure).not.toHaveBeenCalled();

    view.rerender(<StructureView active />);
    await settle(239);
    expect(HTMLCanvasElement.prototype.getContext).not.toHaveBeenCalled();
    await settle(1);
    expect(workers).toHaveLength(1);
    expect(renderStructure).toHaveBeenCalledOnce();
    expect(local.play).toHaveBeenLastCalledWith(true);
  });

  it('does not try to construct a scene when neither surface has WebGL', async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    const view = render(<StructureView active />);
    await settle();
    workers[0].reply('failed');
    await settle();
    expect(view.container.querySelector('canvas')).toBeNull();
    expect(view.container.querySelectorAll('svg image')).toHaveLength(5);
    expect(renderStructure).not.toHaveBeenCalled();
  });

  it('moves and pauses the SVG paddler and playhead when no graphics context opens', async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    const view = render(<StructureView active />);
    const transforms = () =>
      ['canoe', 'paddle', 'cursor'].map((key) =>
        view.container.querySelector('[data-' + key + ']')?.getAttribute('transform'),
      );
    const opening = transforms();
    await settle();
    workers[0].reply('failed');
    await settle(500);
    const moving = transforms();
    moving.forEach((value, i) => expect(value).not.toBe(opening[i]));
    view.rerender(<StructureView active={false} />);
    await settle(1500);
    expect(transforms()).toEqual(moving);
    view.rerender(<StructureView active />);
    await settle(500);
    expect(transforms()).not.toEqual(moving);
  });

  it('remembers a pause while the worker is preparing to draw', async () => {
    const view = render(<StructureView active />);
    await settle();
    view.rerender(<StructureView active={false} />);
    const [worker] = workers;
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    worker.reply('initialized');
    expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'play', running: false });
    expect(worker.postMessage).not.toHaveBeenCalledWith({ type: 'play', running: true });
  });

  it('cancels a pending worker on exit and does no work while inactive', async () => {
    const view = render(<StructureView active={false} />);
    await settle(9000);
    expect(workers).toHaveLength(0);
    view.rerender(<StructureView active />);
    await settle();
    view.unmount();
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    await settle(9000);
    expect(renderStructure).not.toHaveBeenCalled();
  });
});

describe('the scene worker', () => {
  it('sends one ready frame, forwards resizes and retires the rendering context on exit', async () => {
    const port = {
      onmessage: null as ((event: { data: SceneRequest }) => void) | null,
      postMessage: vi.fn(),
      requestAnimationFrame: vi.fn(),
    };
    vi.stubGlobal('self', port);
    await import('./structureView.worker');
    const canvas = { addEventListener: vi.fn(), getContext: vi.fn(() => ({})) } as unknown as OffscreenCanvas;
    const dispatch = (data: SceneRequest) => port.onmessage?.({ data });
    await dispatch({ type: 'init', clips: ['a', 'b', 'c'], canvas });
    expect(port.postMessage).toHaveBeenLastCalledWith('initialized');
    expect(renderStructure).toHaveBeenCalledOnce();
    vi.mocked(renderStructure).mock.calls[0][2]();
    expect(port.postMessage).toHaveBeenLastCalledWith('frame');
    const fit = { type: 'resize', width: 210, height: 154, ratio: 2 } as const;
    dispatch(fit);
    expect(local.resize).toHaveBeenCalledWith(fit);
    dispatch({ type: 'play', running: true });
    dispatch({ type: 'play', running: false });
    expect(local.play.mock.calls).toEqual([[true], [false]]);
    dispatch({ type: 'dispose' });
    expect(local.dispose).toHaveBeenCalledOnce();
    expect(port.postMessage).toHaveBeenLastCalledWith('disposed');
    dispatch({ type: 'play', running: true });
    expect(local.play).toHaveBeenCalledTimes(2);
  });
});
