import { afterEach, describe, expect, it, vi } from 'vitest';
import { initMobilePlanet } from './mobilePlanet';

vi.mock('./mobilePlanetMesh', () => ({
  loadMobilePlanetMesh: vi.fn().mockResolvedValue({ vertices: new Uint8Array(12), indices: new Uint16Array(3) }),
}));

const originalResizeObserver = window.ResizeObserver;

async function openPlanet(refreshRate: number, animate: boolean, animateStudio = animate, hours = 16) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let time = 0, tick = 0, id = 0, frameCalls = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const draws: number[] = [];
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const advance = (count = 1) => Array.from({ length: count }, () => {
    const next = Math.floor(++tick * 1000 / refreshRate);
    vi.advanceTimersByTime(next - time);
    time = next;
    const callbacks = [...frames.values()];
    frames.clear();
    frameCalls += callbacks.length;
    for (const callback of callbacks) callback(time);
    return time;
  });

  let resize = () => {};
  window.ResizeObserver = class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  vi.stubGlobal('Image', class { complete = true; naturalWidth = 720; });
  const noop = () => {};
  const gl = {
    TIMEOUT_EXPIRED: 1, NO_ERROR: 0,
    createProgram: () => ({}), createShader: () => ({}), createBuffer: () => ({}), createTexture: () => ({}),
    shaderSource: noop, compileShader: noop, attachShader: noop, deleteShader: noop, linkProgram: noop,
    getProgramParameter: () => true, useProgram: noop, bindBuffer: noop, bufferData: noop,
    vertexAttribPointer: noop, enableVertexAttribArray: noop, enable: noop, bindTexture: noop,
    texParameteri: noop, texImage2D: noop, getUniformLocation: (_: unknown, name: string) => name,
    isContextLost: () => false, viewport: noop, clear: noop, uniform3f: noop, uniform4f: vi.fn(),
    drawElements: () => draws.push(time), getError: () => 0, getExtension: () => null,
    fenceSync: () => ({}), clientWaitSync: vi.fn(() => 2), deleteSync: vi.fn(), flush: noop,
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl as unknown as WebGL2RenderingContext);
  const host = document.createElement('div');
  const onReady = vi.fn(), onTimeChange = vi.fn(), onUnavailable = vi.fn();
  const times = { sunrise: 6, sunset: 19 };
  const engine = initMobilePlanet(host, { onReady, onLost: vi.fn(), onTimeChange }, { hours, times },
    animate, onUnavailable, animateStudio);
  const canvas = host.querySelector('canvas')!;
  let width = 300;
  Object.defineProperties(canvas, {
    clientWidth: { get: () => width }, clientHeight: { value: 250 }, setPointerCapture: { value: noop },
  });
  engine.setPaused(false);
  await Promise.resolve();
  advance(2);
  expect(onUnavailable).not.toHaveBeenCalled();
  expect(onReady).toHaveBeenCalledTimes(1);
  engine.finishDenoise();
  advance();
  return {
    engine, canvas, gl, times, onTimeChange, draws, advance,
    get time() { return time; },
    get frameCalls() { return frameCalls; },
    resizeTo(next: number) { width = next; resize(); },
  };
}

describe('compact planet frame scheduling', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.ResizeObserver = originalResizeObserver;
  });

  it.each([[60, 80], [120, 80], [60, 120], [120, 120]])(
    'matches the %i Hz draw timing at a %i ms interval with fewer frame callbacks', async (refreshRate, interval) => {
      const animate = interval === 80;
      const planet = await openPlanet(refreshRate, animate, true, animate ? 16 : 0);
      const before = planet.frameCalls;
      const drawCount = planet.draws.length;
      let last = planet.time;
      const expected = planet.advance(refreshRate).filter(now => {
        if (now - last < interval) return false;
        last = now;
        return true;
      });
      expect(planet.draws.slice(drawCount)).toEqual(expected);
      expect(planet.frameCalls - before).toBeLessThan(refreshRate / 2);
      planet.engine.dispose();
    },
  );

  it('switches to the listening cadence and advances the reel', async () => {
    const planet = await openPlanet(120, false, true, 0);
    planet.advance(120 * 4);
    const recent = planet.draws.slice(-6);
    expect(recent.at(-1)! - recent[0]).toBeLessThan(175);
    for (let index = 1; index < recent.length; index++) {
      expect(recent[index] - recent[index - 1]).toBeGreaterThanOrEqual(32);
    }
    const lastMotion = planet.gl.uniform4f.mock.calls.filter(([name]) => name === 'motion').at(-1);
    expect(lastMotion).toEqual(['motion', 0, expect.any(Number), expect.any(Number), expect.any(Number)]);
    expect(lastMotion![4]).toBeGreaterThan(0);
    planet.engine.dispose();
  });

  it('handles input on the next frame and resizes only once the GPU fence clears', async () => {
    const planet = await openPlanet(120, true);
    const { canvas, gl, advance, onTimeChange } = planet;
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    advance();
    expect(onTimeChange).toHaveBeenLastCalledWith(17);

    function pointer(type: string, x: number) {
      canvas.dispatchEvent(Object.assign(new MouseEvent(type, { clientX: x }), { pointerId: 1 }));
    }
    pointer('pointerdown', 80);
    pointer('pointermove', 60);
    advance();
    expect(onTimeChange.mock.lastCall![0]).toBeGreaterThan(17);
    pointer('pointercancel', 60);

    gl.clientWaitSync.mockReturnValue(gl.TIMEOUT_EXPIRED);
    planet.resizeTo(480);
    advance(11);
    expect(canvas.width).toBe(300);
    gl.clientWaitSync.mockReturnValue(2);
    advance();
    expect(canvas.width).toBe(480);
    expect(canvas.height).toBe(427);
    planet.engine.dispose();
  });

  it('cancels the idle wake on pause and on disposal', async () => {
    const planet = await openPlanet(60, true);
    expect(vi.getTimerCount()).toBe(1);
    planet.engine.setPaused(true);
    expect(vi.getTimerCount()).toBe(0);
    const before = planet.frameCalls;
    planet.advance(60);
    expect(planet.frameCalls).toBe(before);
    planet.engine.setPaused(false);
    planet.advance();
    expect(planet.frameCalls).toBe(before + 1);
    expect(vi.getTimerCount()).toBe(1);
    planet.engine.dispose();
    expect(vi.getTimerCount()).toBe(0);
    planet.advance(60);
    expect(planet.frameCalls).toBe(before + 1);
  });

  it('keeps reduced motion idle and applies a clock update within the draw cadence', async () => {
    const planet = await openPlanet(120, false);
    const before = planet.frameCalls;
    planet.advance(6);
    expect(planet.frameCalls).toBe(before);
    planet.engine.setTimeOfDay({ hours: 2.5, times: planet.times });
    planet.advance();
    expect(planet.canvas.getAttribute('aria-valuetext')).toBe('16:00');
    planet.advance(11);
    expect(planet.canvas.getAttribute('aria-valuetext')).toBe('02:30');
    expect(planet.frameCalls - before).toBeLessThan(4);
    expect(vi.getTimerCount()).toBe(0);
    planet.engine.dispose();
  });
});
