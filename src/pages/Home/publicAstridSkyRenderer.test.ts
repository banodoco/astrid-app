// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createPublicAstridSkyRasterCache, renderPublicAstridSky, skyState, type PublicAstridSkyRenderInput } from './publicAstridSkyRender';
import { createPublicAstridSkyRenderer, PUBLIC_ASTRID_SKY_LAYERS, publicAstridSkyLayerKey, type PublicAstridSkyCanvases } from './publicAstridSkyRenderer';
import { createPublicAstridSkySession } from './publicAstridSkySession';

const input: PublicAstridSkyRenderInput = {
  columns: 60, rows: 40, state: skyState(1, { sunrise: 7.25, sunset: 19 }),
  phase: 0.5, intensity: 0.5, path: 'arc', size: 0.7, moonScale: 0.6, reveal: 1, tick: 0,
};

function canvases(events: string[] = []) {
  return Object.fromEntries(PUBLIC_ASTRID_SKY_LAYERS.map((layer) => {
    let width = 0;
    let height = 0;
    const context = {
      createImageData: vi.fn((w: number, h: number) => { events.push('allocate'); return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; }),
      putImageData: vi.fn(() => events.push('write')),
    };
    return [layer, {
      get width() { events.push('read'); return width; }, set width(value: number) { events.push('write'); width = value; },
      get height() { events.push('read'); return height; }, set height(value: number) { events.push('write'); height = value; },
      getContext: () => context,
    }];
  })) as PublicAstridSkyCanvases;
}

describe('bounded sky raster passes', () => {
  it('clears the first transparent frame without building a moon, cloud mask or star field', () => {
    const cache = createPublicAstridSkyRasterCache();
    const pixels = new Uint8ClampedArray(input.columns * input.rows * 4);
    for (const layer of PUBLIC_ASTRID_SKY_LAYERS) {
      pixels.fill(255);
      renderPublicAstridSky({ ...input, layer, reveal: 0 }, pixels, cache);
      expect(pixels.every(value => value === 0)).toBe(true);
    }
    expect(cache).toMatchObject({ moon: null, stars: null, mask: null, coverage: null });
    const partial = { ...input, reveal: 0.1 };
    expect(renderPublicAstridSky(partial, pixels, cache)).toEqual(renderPublicAstridSky(partial));
  });

  it('requests a CPU-backed canvas before the first upload on each layer', () => {
    const targets = canvases();
    const contexts = PUBLIC_ASTRID_SKY_LAYERS.map((layer) => vi.spyOn(targets[layer]!, 'getContext'));
    createPublicAstridSkyRenderer().paint(input, targets);
    for (const context of contexts) {
      expect(context).toHaveBeenNthCalledWith(1, '2d', { willReadFrequently: true });
    }
  });

  it('maps twinkle, phase, clouds and disc occlusion to only their dependent layers', () => {
    const dirty = (next: PublicAstridSkyRenderInput) => PUBLIC_ASTRID_SKY_LAYERS.filter((layer) => publicAstridSkyLayerKey(input, layer) !== publicAstridSkyLayerKey(next, layer));
    expect(dirty({ ...input, tick: 1 })).toEqual(['stars']);
    expect(dirty({ ...input, phase: 0.6 })).toEqual(['sky']);
    expect(dirty({ ...input, state: { ...input.state, hours: 2 } })).toEqual(['stars', 'far', 'near']);
    expect(dirty({ ...input, state: { ...input.state, stars: 0.5 } })).toEqual(['stars']);
    expect(dirty({ ...input, intensity: 0.8 })).toEqual(['sky']);
    expect(dirty({ ...input, lift: 0.2 })).toEqual([...PUBLIC_ASTRID_SKY_LAYERS]);
    const sun = { ...input, state: skyState(12, { sunrise: 7.25, sunset: 19 }) };
    expect(publicAstridSkyLayerKey(sun, 'sky')).toBe(publicAstridSkyLayerKey({ ...sun, phase: 0.6 }, 'sky'));
    const day = publicAstridSkyLayerKey(sun, 'stars');
    expect(day).not.toBe(publicAstridSkyLayerKey(input, 'stars'));
    expect(day).toBe(publicAstridSkyLayerKey({ ...sun, tick: 20, reveal: 0.7, lift: 0.25 }, 'stars'));
    expect(day).not.toBe(publicAstridSkyLayerKey({ ...sun, rows: sun.rows + 1 }, 'stars'));
  });

  it('updates occlusion when the visible body or its surroundings disappear', () => {
    const renderer = createPublicAstridSkyRenderer();
    const targets = canvases();
    const paint = (frame: PublicAstridSkyRenderInput) => renderer.paint(frame, targets).layers;
    paint(input);
    expect(paint({ ...input, showSun: false })).toEqual([]);
    expect(paint({ ...input, showMoon: false })).toEqual([...PUBLIC_ASTRID_SKY_LAYERS]);
    expect(paint(input)).toEqual([...PUBLIC_ASTRID_SKY_LAYERS]);
    expect(paint({ ...input, showEnvironment: false })).toEqual(['stars', 'far', 'near']);
    expect(paint(input)).toEqual(['stars', 'far', 'near']);
    const noon = { ...input, state: skyState(13, { sunrise: 7, sunset: 19 }) };
    paint(noon);
    expect(paint({ ...noon, showMoon: false })).toEqual([]);
    expect(paint({ ...noon, showSun: false })).toEqual(['sky', 'far', 'near']);
  });

  it('reuses all four ImageData buffers and resizes only changed grid dimensions', () => {
    const renderer = createPublicAstridSkyRenderer();
    const targets = canvases();
    expect(renderer.paint(input, targets)).toEqual({ layers: [...PUBLIC_ASTRID_SKY_LAYERS], allocations: 4, resizes: 8 });
    const first = targets.sky!.getContext('2d')!.createImageData;
    expect(renderer.paint(input, targets)).toEqual({ layers: [], allocations: 0, resizes: 0 });
    expect(renderer.paint({ ...input, tick: 1 }, targets)).toEqual({ layers: ['stars'], allocations: 0, resizes: 0 });
    expect(first).toHaveBeenCalledTimes(1);
    expect(renderer.paint({ ...input, columns: 61 }, targets)).toEqual({ layers: [...PUBLIC_ASTRID_SKY_LAYERS], allocations: 4, resizes: 4 });
    renderer.dispose();
    expect(renderer.paint({ ...input, columns: 61 }, targets).allocations).toBe(4);
  });

  it('reads every canvas before publishing any writes, and ignores sun-only quiet changes', () => {
    const events: string[] = [];
    const renderer = createPublicAstridSkyRenderer();
    const targets = canvases(events);
    const sun = { ...input, state: skyState(12, { sunrise: 7.25, sunset: 19 }) };
    renderer.paint(sun, targets);
    expect(events.lastIndexOf('read')).toBeLessThan(events.indexOf('write'));
    expect(events.lastIndexOf('allocate')).toBeLessThan(events.indexOf('write'));
    expect(renderer.paint({ ...sun, quiet: new Uint8Array(input.columns * input.rows) }, targets).layers).toEqual(['stars', 'far', 'near']);
  });

  it('preserves pixel output through reuse and clears old pixels when strength becomes zero', () => {
    const cache = createPublicAstridSkyRasterCache();
    const output = new Uint8ClampedArray(input.columns * input.rows * 4);
    for (const layer of PUBLIC_ASTRID_SKY_LAYERS) {
      for (const hours of [1, 12, 19.6]) {
        const next = { ...input, layer, state: skyState(hours, { sunrise: 7.25, sunset: 19 }), quiet: new Uint8Array(input.columns * input.rows).fill(2) };
        expect(renderPublicAstridSky(next, output, cache)).toBe(output);
        expect(output).toEqual(renderPublicAstridSky(next));
      }
    }
    const mask = cache.mask;
    renderPublicAstridSky({ ...input, layer: 'stars' }, output, cache);
    expect(cache.mask).toBe(mask);
    renderPublicAstridSky({ ...input, intensity: 0 }, output, cache);
    expect(output.every((value) => value === 0)).toBe(true);
  });

  it('shares each cloud outline across layers, but still responds to the reading field and rotation', () => {
    const cache = createPublicAstridSkyRasterCache();
    const frame = { ...input, layer: 'near' as const };
    const original = renderPublicAstridSky(frame, undefined, cache);
    const mask = cache.mask!;
    // The mask stores one independent bit per cloud in a Uint32.
    const bits = [...mask.near, ...mask.far].map(({ bit }) => bit);
    expect(new Set(bits).size).toBe(bits.length);
    expect(bits).not.toContain(0);
    const clear = vi.spyOn(mask.pixels, 'fill');

    // Twilight, text and star ticks all reuse the same outlines.
    const quiet = new Uint8Array(input.columns * input.rows).fill(3);
    const muted = renderPublicAstridSky({ ...frame, quiet }, undefined, cache);
    expect(muted).not.toEqual(original);
    expect(muted).toEqual(renderPublicAstridSky({ ...frame, quiet }));
    for (const layer of ['stars', 'far', 'near', 'all'] as const) {
      const next = { ...input, layer, tick: 3, reveal: 0.6 };
      expect(renderPublicAstridSky(next, undefined, cache)).toEqual(renderPublicAstridSky(next));
    }
    expect(clear).not.toHaveBeenCalled();

    const later = { ...frame, state: { ...input.state, hours: input.state.hours + 0.5 } };
    expect(renderPublicAstridSky(later, undefined, cache)).not.toEqual(original);
    expect(clear).toHaveBeenCalledTimes(1);
    expect(cache.mask).toBe(mask);
    clear.mockRestore();

    // The pixel count alone cannot identify the right stride.
    const rotated = { ...later, columns: frame.rows, rows: frame.columns };
    expect(renderPublicAstridSky(rotated, undefined, cache)).toEqual(renderPublicAstridSky(rotated));
    expect(cache.mask).not.toBe(mask);
  });

  it('preserves the disc edge at exact radii and shares its sample until the geometry changes', () => {
    const cache = createPublicAstridSkyRasterCache();
    const frame: PublicAstridSkyRenderInput = {
      columns: 155, rows: 148, path: 'rise', state: skyState(13, { sunrise: 7, sunset: 19 }),
      phase: 0.5, intensity: 0.3, layer: 'near',
    };
    renderPublicAstridSky(frame, undefined, cache);
    // Two samples land at (±57, 176), exactly on the 185px rim.
    let inside = 0;
    for (let y = 0; y < 148; y += 3) {
      for (let x = 0; x < 155; x += 3) {
        if (Math.hypot(x - 93, y + 89) < 185) inside++;
      }
    }
    const coverage = cache.coverage;
    expect(coverage?.share).toBe(inside / (52 * 50));
    for (const layer of PUBLIC_ASTRID_SKY_LAYERS) {
      renderPublicAstridSky({ ...frame, layer, tick: 1 }, undefined, cache);
      expect(cache.coverage).toBe(coverage);
    }
    const smaller = { ...frame, size: 1 };
    expect(renderPublicAstridSky(smaller, undefined, cache)).toEqual(renderPublicAstridSky(smaller));
    expect(cache.coverage).not.toBe(coverage);
  });

  it('releases renderer images on Site disposal and supports StrictMode remount', () => {
    const session = createPublicAstridSkySession({ environment: { visible: true, reducedMotion: true, phone: false } });
    const targets = canvases();
    session.mount();
    session.renderer.paint(input, targets);
    session.destroy();
    session.mount();
    expect(session.renderer.paint(input, targets)).toEqual({ layers: [...PUBLIC_ASTRID_SKY_LAYERS], allocations: 4, resizes: 0 });
    session.destroy();
  });
});
