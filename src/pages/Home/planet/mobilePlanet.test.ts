import { afterEach, describe, expect, it, vi } from 'vitest';
import { initMobilePlanet } from './mobilePlanet';
import { loadMobilePlanetMesh } from './mobilePlanetMesh';

vi.mock('./mobilePlanetMesh', () => ({
  loadMobilePlanetMesh: vi.fn().mockResolvedValue({ vertices: new Uint8Array(12), indices: new Uint16Array(3) }),
}));

const originalResizeObserver = window.ResizeObserver;

function startPlanet(refreshRate: number, animate: boolean, animateStudio = animate, hours = 16) {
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
    TIMEOUT_EXPIRED: 1, NO_ERROR: 0, TRIANGLES: 4, UNSIGNED_SHORT: 0x1403,
    createProgram: () => ({}), createShader: () => ({}), createBuffer: () => ({}), createTexture: () => ({}),
    shaderSource: vi.fn(), compileShader: noop, attachShader: noop, deleteShader: noop, linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true), useProgram: vi.fn(), bindBuffer: noop, bufferData: vi.fn(),
    FRAMEBUFFER: 10, FRAMEBUFFER_COMPLETE: 11, TEXTURE0: 20, DEPTH_COMPONENT24: 24, DEPTH_COMPONENT: 25,
    DEPTH_BITS: 26, RENDERER: 27,
    getParameter: vi.fn((name: number): number | string => name === 26 ? 24 : 'SwiftShader'),
    deleteTexture: vi.fn(), deleteFramebuffer: vi.fn(),
    createFramebuffer: vi.fn(() => ({})), bindFramebuffer: vi.fn(), framebufferTexture2D: vi.fn(),
    drawBuffers: vi.fn(), checkFramebufferStatus: vi.fn(() => 11), activeTexture: vi.fn(),
    drawArrays: vi.fn(), uniform1i: vi.fn(), uniform1f: vi.fn(),
    vertexAttribPointer: noop, enableVertexAttribArray: noop, enable: noop, bindTexture: noop,
    texParameteri: noop, texImage2D: vi.fn(), getUniformLocation: (_: unknown, name: string) => name,
    isContextLost: () => false, viewport: vi.fn(), clear: noop, uniform3f: noop, uniform4f: vi.fn(),
    drawElements: vi.fn((..._args: number[]) => draws.push(time)), getError: vi.fn(() => 0),
    getExtension: vi.fn((_name: string): object | null => null),
    fenceSync: () => ({}), clientWaitSync: vi.fn(() => 2), deleteSync: vi.fn(), flush: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl as unknown as WebGL2RenderingContext);
  const host = document.createElement('div');
  const onReady = vi.fn(), onTimeChange = vi.fn(), onUnavailable = vi.fn();
  const times = { sunrise: 6, sunset: 19 };
  const engine = initMobilePlanet(host, { onReady, onLost: vi.fn(), onTimeChange }, { hours, times },
    animate, onUnavailable, animateStudio);
  const canvas = host.querySelector('canvas')!;
  Object.assign(gl, { canvas });
  let width = 300;
  Object.defineProperties(canvas, {
    clientWidth: { get: () => width }, clientHeight: { value: 250 }, setPointerCapture: { value: noop },
  });
  engine.setPaused(false);
  return {
    engine, canvas, gl, times, onTimeChange, onReady, onUnavailable, draws, advance,
    get time() { return time; },
    get frameCalls() { return frameCalls; },
    resizeTo(next: number) { width = next; resize(); },
  };
}

async function openPlanet(...args: Parameters<typeof startPlanet>) {
  const planet = startPlanet(...args);
  await Promise.resolve();
  planet.advance(2);
  expect(planet.onUnavailable).not.toHaveBeenCalled();
  expect(planet.onReady).toHaveBeenCalledTimes(1);
  planet.engine.finishDenoise();
  planet.advance();
  return planet;
}

function terrainPlanet(animate = true, studio = animate, hours = 16) {
  const vertices = new Uint8Array(24);
  vertices[18] = 4;
  vi.mocked(loadMobilePlanetMesh).mockResolvedValueOnce({ vertices, indices: new Uint16Array([0, 0, 0, 1, 1, 1]) });
  const planet = startPlanet(60, animate, studio, hours);
  planet.gl.getExtension.mockImplementation(name => name === 'EXT_color_buffer_float' ? {} : null);
  const elements = () => planet.gl.drawElements.mock.calls;
  const terrain = () => elements().filter(call => call[3] === 0).length;
  const moving = () => elements().filter(call => call[3] === 6).length;
  return { ...planet, terrain, moving };
}

describe('compact planet frame scheduling', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.ResizeObserver = originalResizeObserver;
  });

  it('submits the visible mesh as soon as it arrives and waits for presentation before revealing it', async () => {
    const { gl, engine, onReady, advance } = startPlanet(60, true);
    await Promise.resolve();
    expect(gl.drawElements).toHaveBeenCalledTimes(1);
    expect(onReady).not.toHaveBeenCalled();
    advance();
    expect(onReady).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it('holds a mesh arriving while hidden until the page becomes visible', async () => {
    const { gl, engine, onReady, advance } = startPlanet(60, true);
    engine.setPaused(true);
    await Promise.resolve();
    advance(30);
    expect(gl.drawElements).not.toHaveBeenCalled();
    expect(onReady).not.toHaveBeenCalled();
    engine.setPaused(false);
    advance(2);
    expect(gl.drawElements).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it('links during the download, checks the first draw after the fence and relinks after context loss', async () => {
    const { gl, canvas, engine, onReady, advance } = startPlanet(60, true);
    expect(gl.linkProgram).toHaveBeenCalledTimes(1);
    expect(gl.getProgramParameter).not.toHaveBeenCalled();
    expect(gl.bufferData).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(gl.linkProgram).toHaveBeenCalledTimes(1);
    expect(gl.getProgramParameter).toHaveBeenCalledTimes(1);
    expect(gl.bufferData).toHaveBeenCalledTimes(2);
    gl.clientWaitSync.mockReturnValue(gl.TIMEOUT_EXPIRED);
    advance(3);
    expect(gl.getError).not.toHaveBeenCalled();
    expect(onReady).not.toHaveBeenCalled();
    gl.clientWaitSync.mockReturnValue(2);
    advance();
    expect(gl.getError).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledTimes(1);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    advance(2);
    expect(gl.linkProgram).toHaveBeenCalledTimes(2);
    expect(gl.bufferData).toHaveBeenCalledTimes(4);
    expect(onReady).toHaveBeenCalledTimes(2);
    engine.dispose();
  });

  it('draws every baked face in order, splitting only the leading terrain from the animated groups', async () => {
    const vertices = new Uint8Array(12 * 10);
    for (let i = 4; i < 10; i++) vertices[12 * i + 6] = i - 3;
    const indices = new Uint16Array([0, 1, 2, 1, 2, 3, 4, 4, 4, 9, 9, 9]);
    vi.mocked(loadMobilePlanetMesh).mockResolvedValueOnce({ vertices, indices });
    const { gl, engine, advance } = startPlanet(60, true);
    await Promise.resolve();
    advance();
    expect(gl.shaderSource.mock.calls.map(([, source]) => source.includes('#define MOVING')))
      .toEqual([true, true, false, false]);
    expect(gl.bufferData.mock.calls.map(([, data]) => data)).toEqual([vertices, indices]);
    expect(gl.drawElements.mock.calls).toEqual([
      [gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0],
      [gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 12],
    ]);
    expect(gl.useProgram.mock.calls[0][0]).not.toBe(gl.useProgram.mock.calls[1][0]);
    const motion = gl.uniform4f.mock.calls.filter(([name]) => name === 'motion');
    expect(motion).toHaveLength(2);
    expect(motion[0]).toEqual(motion[1]);
    expect(gl.flush).toHaveBeenCalledTimes(2); // Start linking and submit the first presentation fence.
    advance();
    engine.finishDenoise();
    advance(15);
    expect(gl.drawElements.mock.calls.length).toBeGreaterThan(4);
    expect(gl.flush).toHaveBeenCalledTimes(2);
    engine.dispose();
  });

  it('retains the original complete scene when the specialized shader cannot link', async () => {
    const vertices = new Uint8Array(24);
    vertices[18] = 4;
    const indices = new Uint16Array([0, 0, 0, 1, 1, 1]);
    vi.mocked(loadMobilePlanetMesh).mockResolvedValueOnce({ vertices, indices });
    const { gl, engine, advance, onReady } = startPlanet(60, true);
    gl.getProgramParameter.mockReturnValueOnce(true).mockReturnValueOnce(false);
    await Promise.resolve();
    advance(2);
    expect(gl.drawElements.mock.calls).toEqual([[gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0]]);
    expect(onReady).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it('reuses terrain while the lamps, water and flight advance and rebuilds after input or a resize', async () => {
    const { gl, engine, advance, terrain, moving, canvas, resizeTo } = terrainPlanet();
    await Promise.resolve();
    advance(2);
    expect(terrain()).toBe(1);
    expect(gl.createFramebuffer).not.toHaveBeenCalled();
    engine.finishDenoise();
    advance(60);
    expect(terrain()).toBe(2);
    expect(moving()).toBeGreaterThan(10);
    expect(gl.drawArrays).toHaveBeenCalledTimes(moving() - 1);
    expect(gl.uniform1f.mock.lastCall![1]).toBeGreaterThan(.8);
    expect(gl.activeTexture).toHaveBeenLastCalledWith(gl.TEXTURE0);
    expect(gl.bindFramebuffer).toHaveBeenLastCalledWith(gl.FRAMEBUFFER, null);
    expect(gl.checkFramebufferStatus).toHaveBeenCalledTimes(1);
    expect(gl.texImage2D.mock.lastCall!.slice(2, 5)).toEqual([gl.DEPTH_COMPONENT24, 270, 214]);
    expect(gl.viewport).toHaveBeenLastCalledWith(0, 0, canvas.width, canvas.height);

    // Every moving view goes straight through the original renderer.
    const reuses = gl.drawArrays.mock.calls.length;
    for (let i = 0; i < 4; i++) {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
      advance();
    }
    expect(terrain()).toBe(6);
    expect(gl.drawArrays).toHaveBeenCalledTimes(reuses);
    advance(30);
    expect(terrain()).toBe(7);
    expect(gl.drawArrays.mock.calls.length).toBeGreaterThan(reuses);
    engine.setTimeOfDay({ hours: 20, times: { sunrise: 7, sunset: 19 } });
    advance(30);
    expect(terrain()).toBe(9);
    engine.tune(2.6, 2);
    advance(30);
    expect(terrain()).toBe(11);
    expect(gl.checkFramebufferStatus).toHaveBeenCalledTimes(2);
    expect(gl.texImage2D.mock.lastCall![3]).toBeGreaterThan(270);
    resizeTo(470);
    advance(30);
    expect(terrain()).toBe(13);
    expect(gl.checkFramebufferStatus).toHaveBeenCalledTimes(3);
    expect(gl.createFramebuffer).toHaveBeenCalledTimes(1);
    engine.dispose();
  });

  it('keeps drawing the full planet when the optional terrain target is incomplete', async () => {
    const { gl, engine, advance, terrain, moving, onUnavailable } = terrainPlanet();
    gl.checkFramebufferStatus.mockReturnValue(0);
    await Promise.resolve();
    advance(2);
    engine.finishDenoise();
    advance(60);
    expect(gl.checkFramebufferStatus).toHaveBeenCalledTimes(1);
    expect(gl.bindFramebuffer).toHaveBeenLastCalledWith(gl.FRAMEBUFFER, null);
    expect(gl.drawArrays).not.toHaveBeenCalled();
    expect(gl.deleteTexture).toHaveBeenCalledTimes(3);
    expect(gl.deleteFramebuffer).toHaveBeenCalledTimes(1);
    expect(terrain()).toBe(moving());
    expect(moving()).toBeGreaterThan(10);
    expect(onUnavailable).not.toHaveBeenCalled();
    engine.dispose();
  });

  it('returns to a direct first frame after loss and only caches the restored scene', async () => {
    const { gl, engine, canvas, advance, onReady } = terrainPlanet();
    await Promise.resolve();
    advance(2);
    engine.finishDenoise();
    advance(30);
    expect(gl.createFramebuffer).toHaveBeenCalledTimes(1);
    const count = gl.drawArrays.mock.calls.length;
    expect(count).toBeGreaterThan(0);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    advance(30);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    advance(2);
    expect(onReady).toHaveBeenCalledTimes(2);
    expect(gl.drawArrays).toHaveBeenCalledTimes(count);
    engine.finishDenoise();
    advance(30);
    expect(gl.drawArrays.mock.calls.length).toBeGreaterThan(count);
    expect(gl.createFramebuffer).toHaveBeenCalledTimes(2);
    engine.dispose();
  });

  it.each([
    ['hardware', 'Apple GPU', 8],
    ['an unreadable renderer', '', 8],
    ['low memory', 'SwiftShader', 4],
  ] as const)('uses the direct renderer on %s', async (_title, renderer, deviceMemory) => {
    vi.stubGlobal('navigator', { deviceMemory });
    const { gl, engine, advance, terrain, moving } = terrainPlanet();
    gl.getParameter.mockImplementation(name => name === gl.DEPTH_BITS ? 24 : renderer);
    await Promise.resolve();
    advance(2);
    engine.finishDenoise();
    advance(60);
    expect(gl.createFramebuffer).not.toHaveBeenCalled();
    expect(gl.linkProgram).toHaveBeenCalledTimes(2);
    expect(gl.drawArrays).not.toHaveBeenCalled();
    expect(terrain()).toBe(moving());
    expect(moving()).toBeGreaterThan(10);
    engine.dispose();
  });

  it('never allocates an animation cache for a reduced-motion view', async () => {
    const { gl, engine, canvas, advance } = terrainPlanet(false);
    await Promise.resolve();
    advance(2);
    engine.finishDenoise();
    advance(60);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }));
    advance(60);
    expect(gl.createFramebuffer).not.toHaveBeenCalled();
    expect(gl.drawArrays).not.toHaveBeenCalled();
    engine.dispose();
  });

  it('keeps the preview when the first GPU draw fails', async () => {
    const { gl, engine, onReady, onUnavailable, advance } = startPlanet(60, false);
    gl.getError.mockReturnValue(1282);
    await Promise.resolve();
    advance(2);
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(onReady).not.toHaveBeenCalled();
    engine.dispose();
  });

  it.each([[60, 80], [120, 80], [60, 120], [120, 120]])(
    'matches the %i Hz draw timing at a %i ms interval with fewer frame callbacks', async (refreshRate, interval) => {
      const animate = interval === 80;
      const planet = await openPlanet(refreshRate, animate, true, animate ? 16 : 0);
      const before = planet.frameCalls;
      const drawCount = planet.draws.length;
      let last = planet.time;
      // The software desktop holds its buffer between listening breaks.
      // Exercise the same 120 ms cap with actual changes in camera pose.
      const observed = Array.from({ length: refreshRate }, (_, i) => {
        if (!animate && planet.draws.at(-1) === planet.time) planet.engine.tune(2.4 + (i + 1) / 1000, -2);
        return planet.advance()[0];
      });
      const expected = observed.filter(now => {
        if (now - last < interval) return false;
        last = now;
        return true;
      });
      expect(planet.draws.slice(drawCount)).toEqual(expected);
      expect(planet.frameCalls - before).toBeLessThan(refreshRate / 2);
      planet.engine.dispose();
    },
  );

  it('holds a static studio between breaks and still refreshes lighting, orientation and size', async () => {
    const planet = await openPlanet(60, false, true, 0);
    const { engine, draws, advance } = planet;
    const start = draws.length;
    advance(120);
    expect(draws).toHaveLength(start);
    engine.setTimeOfDay({ hours: 0, times: { sunrise: 7, sunset: 19 } });
    advance(10);
    engine.tune(2.6, 2);
    advance(10);
    planet.resizeTo(400);
    advance(10);
    expect(draws).toHaveLength(start + 3);
    advance(60 * 15);
    const afterBreak = draws.length;
    expect(afterBreak).toBeGreaterThan(start + 150);
    advance(60 * 15);
    expect(draws).toHaveLength(afterBreak);
    advance(60 * 4);
    expect(draws.length).toBeGreaterThan(afterBreak);
    engine.dispose();
  });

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

  it('refreshes the held studio on return and stops resubmitting it once visible', async () => {
    const { engine, draws, advance } = await openPlanet(60, false, true, 0);
    const before = draws.length;
    engine.setPaused(true);
    advance(180);
    expect(draws).toHaveLength(before);
    engine.setPaused(false);
    advance();
    expect(draws).toHaveLength(before + 1);
    advance(120);
    expect(draws).toHaveLength(before + 1);
    engine.dispose();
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
