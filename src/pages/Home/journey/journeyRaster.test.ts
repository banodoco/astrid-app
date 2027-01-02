// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderPublicAstridSky, skyState } from '../publicAstridSkyRender';
import {
  createPublicAstridSkyRenderer,
  PUBLIC_ASTRID_SKY_LAYERS,
  type PublicAstridSkyCanvases,
} from '../publicAstridSkyRenderer';
import { createJourneyRaster, type RasterRequest, type RasterResponse } from './journeyRaster';

const frame: RasterRequest['input'] = {
  columns: 24,
  rows: 18,
  state: skyState(12, { sunrise: 6, sunset: 18 }),
  phase: 0.5,
  intensity: 0.65,
  path: 'arc',
};
const size = frame.columns * frame.rows * 4;

function completed(pixels: ArrayBuffer, changed: RasterResponse['changed'] = PUBLIC_ASTRID_SKY_LAYERS) {
  return { data: { pixels, changed } };
}

class MockWorker {
  onmessage: ((event: { data: RasterResponse }) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage = vi.fn<(request: RasterRequest) => void>();
  terminate = vi.fn();
}

function setup() {
  const worker = new MockWorker();
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        return worker;
      }
    },
  );
  vi.stubGlobal(
    'ImageData',
    class {
      constructor(public data: Uint8ClampedArray) {}
    },
  );
  const put = vi.fn();
  const canvases = Object.fromEntries(
    PUBLIC_ASTRID_SKY_LAYERS.map((layer) => [layer, { getContext: () => ({ putImageData: put }) }]),
  ) as unknown as PublicAstridSkyCanvases;
  const renderer = createPublicAstridSkyRenderer();
  const fallback = vi.spyOn(renderer, 'paint').mockReturnValue({ layers: [], allocations: 0, resizes: 0 });
  const publishTone = vi.fn();
  const raster = createJourneyRaster(renderer, canvases, (current) => publishTone(current.state.night))!;
  return { worker, raster, fallback, put, canvases, publishTone };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the scrolling sky', () => {
  it('changes contrast with the uploaded frame, even when the target is already night', () => {
    const { worker, raster, publishTone } = setup();
    raster.paint(frame);
    raster.paint({ ...frame, state: skyState(0, { sunrise: 6, sunset: 18 }) });
    expect(publishTone).not.toHaveBeenCalled();
    worker.onmessage!(completed(worker.postMessage.mock.calls[0][0].pixels));
    expect(publishTone.mock.calls).toEqual([[0]]);
    worker.onmessage!(completed(worker.postMessage.mock.calls[1][0].pixels));
    expect(publishTone.mock.calls).toEqual([[0], [1]]);
    raster.dispose();
  });

  it('requests the same CPU canvas when the worker delivers the first frame', () => {
    const { canvases, worker, raster, put } = setup();
    const contexts = PUBLIC_ASTRID_SKY_LAYERS.map((layer) => vi.spyOn(canvases[layer]!, 'getContext'));
    raster.paint(frame);
    worker.onmessage!(completed(worker.postMessage.mock.calls[0][0].pixels));
    for (const context of contexts) {
      expect(context).toHaveBeenNthCalledWith(1, '2d', { willReadFrequently: true });
    }
    expect(put).toHaveBeenCalledTimes(4);
    raster.dispose();
  });

  it('matches the main renderer when the heading mask changes, repeats and goes away', async () => {
    const { raster, worker } = setup();
    const port = {
      onmessage: null as ((event: { data: RasterRequest }) => void) | null,
      postMessage: vi.fn(),
    };
    vi.stubGlobal('self', port);
    await import('./journeyRaster.worker');
    const masked = new Uint8Array(frame.columns * frame.rows).fill(3);
    const clear = new Uint8Array(masked.length);
    const cases = [
      [12, undefined],
      [16, undefined],
      [19, undefined],
      [23, undefined],
      [23, masked],
      [23, masked],
      [23, clear],
      [23, masked],
      [23, undefined],
      [12, undefined],
    ] as const;
    for (const [tick, [hour, quiet]] of cases.entries()) {
      const input = { ...frame, state: skyState(hour, { sunrise: 6, sunset: 18 }), quiet, tick };
      raster.paint(input);
      const data = worker.postMessage.mock.calls[tick][0];
      if (quiet && cases[tick - 1][1] === quiet) expect(data.input.quiet).toBeUndefined();
      else expect(data.input.quiet).toBe(quiet);
      const { pixels } = data;
      expect(pixels).toBe(worker.postMessage.mock.calls[0][0].pixels);
      port.onmessage!({ data });
      const response = port.postMessage.mock.lastCall![0] as RasterResponse;
      expect(response.pixels).toBe(pixels);
      // Noon and 4pm share an empty stars buffer. All four pixel arrays
      // must still match a fresh render, including at the first sunset.
      const changed = tick === 1 ? ['sky', 'far', 'near'] : tick === 5 ? ['stars'] : PUBLIC_ASTRID_SKY_LAYERS;
      expect(port.postMessage).toHaveBeenLastCalledWith({ pixels, changed }, { transfer: [pixels] });
      PUBLIC_ASTRID_SKY_LAYERS.forEach((layer, i) => {
        expect(new Uint8ClampedArray(pixels, i * size, size)).toEqual(
          renderPublicAstridSky({ ...input, layer }),
        );
      });
      worker.onmessage!({ data: response });
    }
    raster.dispose();
  });
  it('uploads only the changed sky layers and repairs resized or replaced canvases', () => {
    const { canvases, worker, raster, put, publishTone } = setup();
    const update = (changed: RasterResponse['changed']) => {
      raster.paint(frame);
      worker.onmessage!(completed(worker.postMessage.mock.lastCall![0].pixels, changed));
    };
    update(PUBLIC_ASTRID_SKY_LAYERS);
    expect(put).toHaveBeenCalledTimes(4);
    put.mockClear();
    update([]);
    expect(put).not.toHaveBeenCalled();
    update(['stars']);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0][0].data.byteOffset).toBe(size);
    canvases.near!.height = 1;
    canvases.far = { ...canvases.far! };
    put.mockClear();
    update([]);
    expect(put).toHaveBeenCalledTimes(2);
    expect(canvases.near!.height).toBe(frame.rows);
    expect(publishTone).toHaveBeenCalledTimes(4);
    raster.dispose();
  });

  it('coalesces requests, skips obsolete dimensions and drops late results on exit', () => {
    const { worker, raster, put, publishTone } = setup();
    raster.paint(frame);
    raster.paint({ ...frame, columns: 30 });
    raster.paint({ ...frame, columns: 40 });
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    worker.onmessage!(completed(new ArrayBuffer(size * 4)));
    expect(put).not.toHaveBeenCalled();
    expect(publishTone).not.toHaveBeenCalled();
    const latest = worker.postMessage.mock.calls[1][0];
    expect(latest.input.columns).toBe(40);
    worker.onmessage!(completed(latest.pixels));
    expect(put).toHaveBeenCalledTimes(4);
    const late = worker.onmessage!;
    raster.paint(frame);
    raster.dispose();
    late(completed(new ArrayBuffer(size * 4)));
    expect(put).toHaveBeenCalledTimes(4);
    expect(publishTone).toHaveBeenCalledOnce();
    expect(worker.terminate).toHaveBeenCalledOnce();
  });
  it('paints the newest sky synchronously when the background renderer is unavailable', () => {
    vi.useFakeTimers();
    const { worker, raster, fallback, canvases, publishTone } = setup();
    raster.paint(frame);
    const destination = { ...frame, columns: 48, state: skyState(0, { sunrise: 6, sunset: 18 }) };
    raster.paint(destination);
    vi.advanceTimersByTime(3100);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(fallback).toHaveBeenCalledWith(destination, canvases);
    expect(publishTone.mock.calls).toEqual([[1]]);
    raster.paint(frame);
    expect(fallback).toHaveBeenLastCalledWith(frame, canvases);
    expect(publishTone.mock.calls).toEqual([[1], [0]]);
    raster.dispose();
  });
});
