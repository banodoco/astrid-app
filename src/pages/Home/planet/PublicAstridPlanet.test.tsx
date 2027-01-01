import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPublicAstridSkySession, type PublicAstridSkySession } from '../publicAstridSkySession';
import { PublicAstridPlanet } from './PublicAstridPlanet';
import { handoffCols } from './planetPreview';

let session: PublicAstridSkySession;
let intersect: (visible: boolean) => void;
const Observer = window.IntersectionObserver;

function advance(ms: number) {
  act(() => { vi.advanceTimersByTime(ms); });
}

async function visit(phone: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(query =>
    ({ matches: phone && query.includes('pointer: coarse') }) as MediaQueryList);
  session = createPublicAstridSkySession({ environment: { visible: true, reducedMotion: false, phone } });
  session.setManualHours(3.75);
  const view = render(<PublicAstridPlanet session={session} live />);
  if (!phone) advance(40); // Desktop gives the projected surface two frames before startup.
  await act(async () => vi.dynamicImportSettled());
  return (active: boolean) => view.rerender(<PublicAstridPlanet session={session} live active={active} />);
}

function expectInlineStill() {
  expect(document.querySelector('.planet-denoise[data-painted] > canvas')).toHaveAttribute('width', String(handoffCols));
  expect(document.querySelector('.planet-grain, .planet-mobile, iframe, .planet-denoise img')).toBeNull();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebGL2RenderingContext', class {});
  window.IntersectionObserver = class extends Observer {
    constructor(update: IntersectionObserverCallback) {
      super(update);
      intersect = isIntersecting => update([{ isIntersecting } as IntersectionObserverEntry], this);
    }
  };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 500));
  const image = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
  const pen = {
    createImageData: image, drawImage: vi.fn(), putImageData: vi.fn(),
    getImageData: (_x: number, _y: number, width: number, height: number) => image(width, height),
  };
  // The compact renderer starts shader work while the mesh is in flight.
  const gl = {
    getExtension: () => null, getParameter: () => 'Apple M2', isContextLost: () => false,
    createProgram: () => ({}), createShader: () => ({}),
    shaderSource: vi.fn(), compileShader: vi.fn(), attachShader: vi.fn(),
    deleteShader: vi.fn(), linkProgram: vi.fn(), flush: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    type => (type === '2d' ? pen : gl) as unknown as RenderingContext);
});

afterEach(() => {
  cleanup();
  session?.destroy();
  window.IntersectionObserver = Observer;
  delete document.documentElement.dataset.astridPageTransition;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Vision planet startup and recovery', () => {
  it('only spends the mesh timeout in view and never restarts it on a room or visibility change', async () => {
    const fetch = vi.fn((_url: string, _options: RequestInit) => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', fetch);
    const active = await visit(true);
    const signal = fetch.mock.calls[0][1].signal!;
    advance(40_000);
    active(false); // The host parks Vision for Home, obscuring dialogs and hidden tabs.
    advance(240_000);
    active(true);
    advance(40_000);
    act(() => intersect(false));
    advance(240_000);
    act(() => intersect(true));
    await act(async () => { document.documentElement.dataset.astridPageTransition = 'vision'; });
    advance(240_000);
    await act(async () => { delete document.documentElement.dataset.astridPageTransition; });
    advance(39_000);
    expect(signal.aborted).toBe(false);
    expect(document.querySelector('.planet-mobile')).toBeInTheDocument();
    advance(1_000);
    expect(signal.aborted).toBe(true);
    expectInlineStill();

    active(false);
    active(true);
    advance(240_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expectInlineStill();
    active(false);
    act(() => { window.dispatchEvent(new Event('online')); });
    await act(async () => vi.dynamicImportSettled());
    expect(fetch).toHaveBeenCalledTimes(1);
    active(true);
    await act(async () => vi.dynamicImportSettled());
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][1].signal?.aborted).toBe(false);
  });

  it('pauses decorative motion when offscreen or behind a dialog while retaining the same preview', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    const active = await visit(true);
    const field = document.querySelector('.astrid-vision-planet')!;
    const grain = field.querySelector('.planet-grain')!;
    expect(field).not.toHaveAttribute('data-paused');
    act(() => intersect(false));
    expect(field).toHaveAttribute('data-paused');
    act(() => intersect(true));
    expect(field).not.toHaveAttribute('data-paused');
    active(false);
    expect(field).toHaveAttribute('data-paused');
    active(true);
    expect(field).not.toHaveAttribute('data-paused');
    expect(field.querySelector('.planet-grain')).toBe(grain);
  });

  it('removes a stalled desktop iframe without requesting another illustration', async () => {
    await visit(false);
    const frame = document.querySelector('iframe')!;
    expect(frame.src).toContain('hour=3.75');
    advance(119_000);
    expect(frame).toBeInTheDocument();
    advance(1_000);
    expectInlineStill();
  });

  it('clears the deadline at readiness and gives each WebGL restoration a fresh one', async () => {
    await visit(false);
    const frame = document.querySelector('iframe')!;
    const scene = document.implementation.createHTMLDocument();
    Object.defineProperty(frame, 'contentDocument', { value: scene });
    advance(119_000);
    scene.documentElement.dataset.drawn = '';
    act(() => { frame.dispatchEvent(new Event('load')); });
    advance(240_000);
    expect(document.querySelector('.planet-denoise')).toBeNull();
    const lose = () => act(() => {
      delete scene.documentElement.dataset.drawn;
      scene.dispatchEvent(new Event('webglcontextlost'));
    });
    lose();
    advance(119_000);
    expect(frame).toBeInTheDocument();
    scene.documentElement.dataset.drawn = '';
    act(() => { window.dispatchEvent(new MessageEvent('message', {
      source: frame.contentWindow, origin: location.origin, data: { type: 'living-planet:ready' },
    })); });
    advance(240_000);
    expect(document.querySelector('.planet-denoise')).toBeNull();
    expect(frame).toBeInTheDocument();
    lose();
    advance(120_000);
    expectInlineStill();
    expect(session.getSnapshot().hours).toBe(3.75);
  });

  it('keeps the local illustration on a constrained connection without WebGL', async () => {
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    vi.stubGlobal('WebGL2RenderingContext', undefined);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await visit(true);
    expectInlineStill();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('recovers from an offline mesh failure without first requesting the poster', async () => {
    const network = { onLine: false };
    vi.stubGlobal('navigator', network);
    const fetch = vi.fn(() => new Promise<Response>(() => {})).mockRejectedValueOnce(new TypeError('Offline'));
    vi.stubGlobal('fetch', fetch);
    await visit(true);
    expectInlineStill();
    expect(fetch).toHaveBeenCalledTimes(1);
    network.onLine = true;
    act(() => { window.dispatchEvent(new Event('online')); });
    await act(async () => vi.dynamicImportSettled());
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.planet-mobile')).toBeInTheDocument();
  });

  it('keeps the existing poster fallback on an explicit mesh error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    await visit(true);
    expect(document.querySelector('.planet-denoise img')).toBeInTheDocument();
    expect(document.querySelector('.planet-mobile')).toBeNull();
  });
});
