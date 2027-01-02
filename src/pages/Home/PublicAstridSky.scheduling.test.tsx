// @vitest-environment jsdom
import { useLayoutEffect } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PublicAstridSky } from './PublicAstridSky';
import { createPublicAstridSkySession } from './publicAstridSkySession';

let frames: Map<number, FrameRequestCallback>;
let sequence: number;
let frameTime: number;
const contexts = new Map<HTMLCanvasElement, { createImageData: ReturnType<typeof vi.fn>; putImageData: ReturnType<typeof vi.fn> }>();

function paint() {
  const pending = [...frames.values()];
  frames.clear();
  // A paint advances the parallax clock even when the test holds timers still.
  // Every callback on one frame receives the same timestamp, as in a browser.
  frameTime = Math.max(frameTime + 1000 / 60, performance.now());
  act(() => pending.forEach((callback) => callback(frameTime)));
}
function settle() {
  for (let count = 0; frames.size && count < 250; count += 1) paint();
  expect(frames.size).toBe(0);
}
function session() {
  const value = createPublicAstridSkySession({ environment: { visible: true, reducedMotion: true, phone: false }, now: () => Date.UTC(2026, 9, 6, 12) });
  value.mount();
  value.setManualHours(1);
  value.setEnvironment({ visible: true, reducedMotion: false, phone: false });
  return value;
}
function root() {
  const element = document.createElement('main');
  const reading = document.createElement('p');
  reading.className = 'reading';
  reading.textContent = 'Reading';
  element.append(reading);
  document.body.append(element);
  return { current: element, read: vi.spyOn(reading, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 12, 8)) };
}

beforeEach(() => {
  vi.useFakeTimers();
  frames = new Map();
  sequence = 0;
  frameTime = performance.now();
  contexts.clear();
  vi.stubGlobal('innerWidth', 100);
  vi.stubGlobal('innerHeight', 60);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.set(++sequence, callback); return sequence; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames.delete(id); });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (!contexts.has(this)) contexts.set(this, {
      createImageData: vi.fn((width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) })),
      putImageData: vi.fn(),
    });
    return contexts.get(this) as unknown as CanvasRenderingContext2D;
  });
});
afterEach(() => {
  cleanup();
  document.querySelectorAll('main').forEach((element) => element.remove());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('active sky scheduling', () => {
  it.each([1, 12])('paints the whole sky before any frame or worker reply at hour %i', hour => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    const post = vi.fn();
    vi.stubGlobal('Worker', class {
      postMessage = post;
      terminate = vi.fn();
    });
    const owner = createPublicAstridSkySession({
      environment: { visible: true, reducedMotion: false, phone: true },
      now: () => Date.UTC(2026, 9, 6, 12),
    });
    owner.setManualHours(hour);
    const page = (name: 'home' | 'vision') =>
      <PublicAstridSky key={name} session={owner} geometryOwner={name} offloadRaster={name === 'home'} />;
    const view = render(page('home'));
    const expectSky = () => {
      const canvases = [...view.container.querySelectorAll('canvas')];
      expect(canvases).toHaveLength(4);
      const visible = canvases.map(canvas => {
        const upload = contexts.get(canvas)?.putImageData.mock.lastCall;
        expect(upload, canvas.dataset.layer).toBeDefined();
        return (upload![0].data as Uint8ClampedArray).some((value, i) => i % 4 === 3 && value > 0);
      });
      expect(visible[0]).toBe(true);
      expect(visible.slice(1)).toContain(true);
    };
    expect(owner.getSnapshot().reveal).toBe(0);
    expectSky();
    owner.mount();
    paint();
    expect(post).toHaveBeenCalled();
    for (const name of ['vision', 'home', 'vision', 'home'] as const) {
      view.rerender(page(name));
      expectSky();
    }
    contexts.forEach(context => context.putImageData.mockClear());
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expectSky();
    view.unmount();
    owner.destroy();
  });

  it('only registers resting text after scrolling stops and cancels pending work on departure', () => {
    const owner = session();
    const geometry = root();
    const register = vi.spyOn(owner, 'registerGeometryRoot');
    const view = render(<PublicAstridSky session={owner} geometryRoot={geometry} quietBehind=".reading" quietAfterScroll />);
    for (let i = 0; i < 10; i++) {
      act(() => {
        vi.advanceTimersByTime(60);
        window.dispatchEvent(new Event('scroll'));
      });
    }
    expect(register).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(180));
    settle();
    expect(register).toHaveBeenCalledTimes(1);
    expect(owner.getGeometrySnapshot().root).toBe(geometry.current);
    act(() => window.dispatchEvent(new Event('scroll')));
    expect(owner.getGeometrySnapshot().root).toBeNull();
    view.unmount();
    vi.advanceTimersByTime(300);
    expect(register).toHaveBeenCalledTimes(1);
    owner.destroy();
  });
  it('coalesces raster bursts and makes parallax-only updates without any raster writes or allocations', () => {
    const owner = session();
    const geometry = root();
    const view = render(<PublicAstridSky session={owner} geometryRoot={geometry} quietBehind=".reading" />);
    settle();
    const height = vi.spyOn(view.container.querySelector<HTMLElement>('.astrid-sky')!, 'clientHeight', 'get');
    const raster = vi.spyOn(owner.renderer, 'paint');
    act(() => { owner.setManualHours(2); owner.setManualHours(3); owner.setManualHours(4); });
    expect(frames.size).toBe(1);
    settle();
    expect(raster).toHaveBeenCalledTimes(1);
    raster.mockClear();
    contexts.forEach((context) => { context.putImageData.mockClear(); context.createImageData.mockClear(); });
    const before = view.container.querySelector('canvas')!.style.transform;
    const event = new MouseEvent('pointermove', { clientX: 90, clientY: 20 });
    Object.defineProperty(event, 'pointerType', { value: 'mouse' });
    act(() => window.dispatchEvent(event));
    settle();
    expect(view.container.querySelector('canvas')!.style.transform).not.toBe(before);
    expect(height).not.toHaveBeenCalled();
    expect(raster).not.toHaveBeenCalled();
    contexts.forEach((context) => { expect(context.putImageData).not.toHaveBeenCalled(); expect(context.createImageData).not.toHaveBeenCalled(); });
    view.unmount();
    owner.destroy();
  });

  it('lets the Home sky finish after the last scroll without holding back the chapter or clock', () => {
    const owner = session();
    const view = render(<PublicAstridSky session={owner} geometryOwner="home" />);
    const raster = vi.spyOn(owner.renderer, 'paint');
    settle();
    const last = () => raster.mock.lastCall![0];
    const start = last().size!;
    act(() => owner.setJourneyFocus(1));
    expect(owner.getSnapshot().journeyFocus).toBe(1);
    for (let i = 0; i < 7; i++) paint();
    const midway = last().size!;
    expect(midway).toBeLessThan(start);
    expect(last().state.hours).toBe(1);
    settle();
    const end = last().size!;
    expect(end).toBeLessThan(midway);
    expect(last().state.progress).toBe(0.5);
    act(() => owner.setJourneyFocus(0));
    paint();
    paint();
    expect(frames.size).toBeGreaterThan(0);
    act(() => owner.setEnvironment({ visible: true, phone: false, reducedMotion: true }));
    paint();
    expect(last().size).toBe(start);
    expect(frames.size).toBe(0);
    view.unmount();
    owner.destroy();
  });

  it.each([
    [12, false, 1440, 900],
    [1, true, 390, 844],
    [18.2, true, 844, 390],
  ] as const)('frames only the painted disc on return at hour %s, touch %s', (hour, touch, width, height) => {
    vi.stubGlobal('innerWidth', width);
    vi.stubGlobal('innerHeight', height);
    const owner = session();
    owner.setManualHours(hour);
    vi.stubGlobal('matchMedia', () => ({ matches: touch }));
    const view = render(<main data-journey="5"><PublicAstridSky session={owner} geometryOwner="home" /></main>);
    const disc = view.container.querySelector<HTMLElement>('.astrid-sky-disc')!;
    const sky = disc.querySelector('canvas')!;
    // No animation frame has run yet. The incoming capture must already
    // be ready, even if the previous page reset the camera to the hero.
    expect(disc.querySelectorAll('canvas')).toHaveLength(1);
    expect(sky.dataset.layer).toBe('sky');
    const pixels = contexts.get(sky)!.putImageData.mock.calls[0][0].data as Uint8ClampedArray;
    const px = parseFloat(sky.style.width) / sky.width;
    const size = parseFloat(disc.style.getPropertyValue('--disc-size'));
    const left = parseFloat(disc.style.getPropertyValue('--disc-x')) - parseFloat(sky.style.left);
    const top = parseFloat(disc.style.getPropertyValue('--disc-y')) - parseFloat(sky.style.top);
    let minX = sky.width, maxX = 0, minY = sky.height, maxY = 0;
    for (let i = 0; i < pixels.length / 4; i++) {
      if (!pixels[i * 4 + 3]) continue;
      const x = i % sky.width;
      const y = Math.floor(i / sky.width);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    expect((minX + maxX + 1) * px / 2).toBe(left + size / 2);
    expect((minY + maxY + 1) * px / 2).toBe(top + size / 2);
    expect(size - (maxX - minX + 1) * px).toBeLessThanOrEqual(2 * px);
    expect(parseFloat(disc.parentElement!.style.top)).toBe(touch ? -120 : 0);
    expect(owner.getSnapshot().hours).toBeCloseTo(hour);
    view.unmount();
    owner.destroy();
  });

  it('keeps retained Home quiet while Vision owns geometry and rejects a queued Home resize', () => {
    const owner = session();
    const home = root();
    const vision = root();
    const pages = (atHome: boolean) => <>
      <section data-page="home"><PublicAstridSky session={owner} active={atHome} geometryRoot={home} geometryOwner="home" quietBehind=".reading" /></section>
      <section data-page="vision"><PublicAstridSky session={owner} active={!atHome} geometryRoot={vision} geometryOwner="vision" quietBehind=".reading" /></section>
    </>;
    const view = render(pages(true));
    settle();
    act(() => window.dispatchEvent(new Event('resize')));
    const stale = [...frames.values()];
    view.rerender(pages(false));
    settle();
    home.read.mockClear();
    const homeCanvases = [...view.container.querySelectorAll<HTMLCanvasElement>('[data-page="home"] canvas')];
    homeCanvases.forEach((canvas) => contexts.get(canvas)!.putImageData.mockClear());
    act(() => {
      stale.forEach((callback) => callback(performance.now()));
      window.dispatchEvent(new Event('scroll'));
      window.dispatchEvent(new Event('resize'));
      owner.setManualHours(5);
    });
    settle();
    expect(owner.getGeometrySnapshot().owner).toBe('vision');
    expect(owner.getGeometrySnapshot().root).toBe(vision.current);
    expect(home.read).not.toHaveBeenCalled();
    homeCanvases.forEach((canvas) => expect(contexts.get(canvas)!.putImageData).not.toHaveBeenCalled());
    view.unmount();
    expect(frames.size).toBe(0);
    expect(owner.getGeometrySnapshot().owner).toBeNull();
    owner.destroy();
  });

  it('rejects queued resize/idle work after unmount and releases subscriptions', () => {
    const owner = session();
    const raster = vi.spyOn(owner.renderer, 'paint');
    const warm = vi.spyOn(owner.renderer, 'prepareMoon');
    const view = render(<PublicAstridSky session={owner} />);
    settle();
    act(() => window.dispatchEvent(new Event('resize')));
    const stale = [...frames.values()];
    view.unmount();
    raster.mockClear();
    act(() => { stale.forEach((callback) => callback(performance.now())); owner.setManualHours(3); vi.advanceTimersByTime(500); });
    expect(raster).not.toHaveBeenCalled();
    expect(warm).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
    owner.destroy();
  });

  it('uses the stable CSS frame instead of toolbar-sensitive window height', () => {
    const owner = session();
    const view = render(<PublicAstridSky session={owner} />);
    const element = view.container.querySelector<HTMLElement>('.astrid-sky')!;
    let height = 80;
    vi.spyOn(element, 'clientHeight', 'get').mockImplementation(() => height);
    settle();
    const canvas = view.container.querySelector('canvas')!;
    const original = { width: canvas.width, height: canvas.height };
    vi.stubGlobal('innerHeight', 40);
    act(() => window.dispatchEvent(new Event('resize')));
    settle();
    expect({ width: canvas.width, height: canvas.height }).toEqual(original);
    height = 100;
    act(() => window.dispatchEvent(new Event('resize')));
    settle();
    expect(canvas.height).toBeGreaterThan(original.height);
    view.unmount(); owner.destroy();
  });

  it('holds scroll parallax while a dialog fixes the page body', () => {
    const owner = session();
    const view = render(<PublicAstridSky session={owner} />);
    vi.stubGlobal('scrollY', 600);
    act(() => window.dispatchEvent(new Event('scroll')));
    settle();
    const before = owner.getSnapshot().parallaxY;
    document.documentElement.dataset.astridScrollLockY = '600';
    vi.stubGlobal('scrollY', 0);
    act(() => window.dispatchEvent(new Event('scroll')));
    settle();
    expect(owner.getSnapshot().parallaxY).toBeCloseTo(before, 2);
    delete document.documentElement.dataset.astridScrollLockY;
    view.unmount(); owner.destroy();
  });

});

it('cancels queued sky paint synchronously when geometry is released for a dialog', () => {
  const owner = session();
  const geometry = root();
  let queued: FrameRequestCallback[] = [];
  function HandoffBoundary({ active }: { active: boolean }) {
    useLayoutEffect(() => {
      if (!active) queued.forEach(callback => callback(performance.now()));
    }, [active]);
    return <PublicAstridSky session={owner} active={active} geometryRoot={geometry}
      geometryOwner="vision" quietBehind=".reading" />;
  }
  const view = render(<HandoffBoundary active />);
  settle();
  expect(owner.getGeometrySnapshot().quiet).not.toBeNull();
  const raster = vi.spyOn(owner.renderer, 'paint');
  contexts.forEach(context => context.putImageData.mockClear());
  act(() => window.dispatchEvent(new Event('resize')));
  queued = [...frames.values()];
  expect(queued.length).toBeGreaterThan(0);
  // Simulate an already-dispatched frame arriving after the child's
  // layout cleanup but before its passive cleanup. It must be inert.
  view.rerender(<HandoffBoundary active={false} />);
  expect(owner.getGeometrySnapshot().owner).toBeNull();
  expect(raster).not.toHaveBeenCalled();
  contexts.forEach(context => expect(context.putImageData).not.toHaveBeenCalled());
  settle();
  expect(raster).not.toHaveBeenCalled();
  view.rerender(<HandoffBoundary active />);
  settle();
  expect(owner.getGeometrySnapshot().owner).toBe('vision');
  expect(raster).toHaveBeenCalled();
  view.unmount(); owner.destroy();
});
