// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPublicAstridSkySession } from '../publicAstridSkySession';
import { PublicAstridPlanet } from './PublicAstridPlanet';

function fixture() {
  const session = createPublicAstridSkySession({ environment: { visible: true, reducedMotion: false, phone: false } });
  session.setManualHours(12);
  const api = { setSky: vi.fn(), setVisible: vi.fn(), setPaused: vi.fn(), activate: vi.fn(),
    actions: () => ['mill'], pick: vi.fn(), steer: vi.fn(), tap: vi.fn(), dispose: vi.fn() };
  const initPlanetEngine = vi.fn((_c: HTMLCanvasElement, { onReady }: { onReady: () => void }) => {
    onReady();
    return api;
  });
  const loadEngine = vi.fn(async () => ({ initPlanetEngine }));
  return { props: { session, loadEngine }, session, api, initPlanetEngine, loadEngine };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('PublicAstridPlanet engine boundary', () => {
  it('keeps time controls functional in still mode without requesting Three', () => {
    const { props, session, loadEngine } = fixture();
    const ui = render(<PublicAstridPlanet {...props} live={false} />);
    expect(ui.container.querySelector('canvas')).toBeNull();
    expect(loadEngine).not.toHaveBeenCalled();
    const later = ui.getByRole('button', { name: 'Later' });
    fireEvent.click(later);
    expect(session.getSnapshot().hours).toBe(15);
    fireEvent.keyDown(later, { key: 'ArrowLeft', shiftKey: true });
    expect(session.getSnapshot().hours).toBe(12);
    const reset = vi.spyOn(session, 'setNow');
    fireEvent.click(ui.getByRole('button', { name: 'Return to now' }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(session.getSnapshot().settings.hours).toBeNull();
  });
  it('shows no clock or scene picker in the review and keeps rotation accessible', () => {
    vi.stubGlobal('__astridReviewNoon', true);
    const { props } = fixture();
    const ui = render(<PublicAstridPlanet {...props} live={false} />);
    expect(ui.queryByRole('combobox')).toBeNull();
    expect(ui.container.querySelector('[title], .planet-hour, .planet-dial')).toBeNull();
    expect(ui.queryByText('12:00')).toBeNull();
    expect(ui.getByRole('group', {name:'Rotate planet'})).toBeTruthy();
  });
  it('keeps the full-size poster with no pending rendering frames without WebGL2', () => {
    vi.stubGlobal('WebGL2RenderingContext', undefined);
    const { session } = fixture();
    const frame = vi.spyOn(window, 'requestAnimationFrame');
    const page = render(<PublicAstridPlanet session={session} live />);
    expect(page.container.querySelector('canvas, [data-arriving]')).toBeNull();
    expect(page.container.querySelector('.planet-stage img')).toBeTruthy();
    expect(frame).not.toHaveBeenCalled();
  });
  it('cancels late initialization and reads the current sky before drawing', async () => {
    const { props, initPlanetEngine, loadEngine } = fixture();
    let resolve!: (value: Awaited<ReturnType<typeof loadEngine>>) => void;
    const loader = vi.fn(() => new Promise<Awaited<ReturnType<typeof loadEngine>>>(done => { resolve = done; }));
    const late = render(<PublicAstridPlanet {...props} live loadEngine={loader} />);
    await waitFor(() => expect(loader).toHaveBeenCalled());
    late.unmount();
    resolve({ initPlanetEngine });
    await Promise.resolve();
    expect(initPlanetEngine).not.toHaveBeenCalled();
  });
  it('handles StrictMode, external sky, keyboard discovery and pause without writing the clock', async () => {
    const { props, session, api, initPlanetEngine } = fixture();
    const write = vi.spyOn(session, 'setManualHours');
    const page = render(<StrictMode><PublicAstridPlanet {...props} live fixedPose /></StrictMode>);
    await waitFor(() => expect(initPlanetEngine).toHaveBeenCalledTimes(1));
    expect(initPlanetEngine.mock.calls[0][0]).toBe(page.container.querySelector('canvas'));
    expect(initPlanetEngine.mock.calls[0][2]).toMatchObject({ hours: 12, fixedPose: true });
    fireEvent.click(await page.findByRole('button', { name: 'Waterwheel' }));
    expect(api.activate).toHaveBeenCalledWith('mill');
    fireEvent.click(page.getByRole('button', { name: 'Pause motion' }));
    expect(api.setPaused).toHaveBeenCalledWith(true);
    act(() => session.patchSettings({ hours: 18 }));
    expect(api.setSky).toHaveBeenCalledWith(18, expect.any(Number), expect.any(Number), expect.any(Number));
    expect(write).not.toHaveBeenCalled();
    page.unmount();
    act(() => session.patchSettings({ hours: 19 }));
    expect(api.setSky).toHaveBeenCalledTimes(1);
    expect(api.dispose).toHaveBeenCalledTimes(1);
  });
  it('keeps the poster until ready and recovers each context loss at the latest hour', async () => {
    const { props, session, api, initPlanetEngine } = fixture();
    const page = render(<PublicAstridPlanet {...props} live />);
    const canvas = page.container.querySelector('canvas')!;
    const isLive = () => !!page.container.querySelector('[data-live]');
    expect(isLive()).toBe(false);
    await waitFor(() => expect(isLive()).toBe(true));
    fireEvent(canvas, new Event('webglcontextlost', { cancelable: true }));
    expect(isLive()).toBe(false);
    expect(api.dispose).toHaveBeenCalledTimes(1);
    act(() => session.patchSettings({ hours: 7 }));
    fireEvent(canvas, new Event('webglcontextrestored'));
    await waitFor(() => expect(isLive()).toBe(true));
    expect(initPlanetEngine.mock.calls[1][2]).toMatchObject({ hours: 7 });
    fireEvent(canvas, new Event('webglcontextlost'));
    fireEvent(canvas, new Event('webglcontextrestored'));
    expect(isLive()).toBe(false);
    await waitFor(() => expect(isLive()).toBe(true));
    expect(initPlanetEngine).toHaveBeenCalledTimes(3);
  });
});

it('retains the pause and plays the approach only once during a Home roundtrip', async () => {
  const { props, initPlanetEngine } = fixture();
  const first = render(<PublicAstridPlanet {...props} live />);
  expect(first.container.querySelector('[data-arriving]')).toBeTruthy();
  fireEvent.click(await first.findByRole('button', { name: 'Pause motion' }));
  first.unmount();
  const second = render(<PublicAstridPlanet {...props} live />);
  expect(await second.findByRole('button', { name: 'Resume motion' })).toBeTruthy();
  expect(second.container.querySelector('[data-arriving]')).toBeNull();
  expect(initPlanetEngine).toHaveBeenCalledTimes(2);
});

it('keeps a single close view and the same canvas when returning from Home', async () => {
  const { props, session, initPlanetEngine, api } = fixture();
  const ui = render(<PublicAstridPlanet {...props} live />);
  await ui.findByRole('button', { name: 'Waterwheel' });
  const canvas = ui.container.querySelector('canvas');
  const poster = ui.container.querySelector('img')!.src;
  expect(ui.queryByRole('button', { name: /zoom|whole planet/i })).toBeNull();
  ui.rerender(<PublicAstridPlanet {...props} live active={false} />);
  expect(api.setVisible).toHaveBeenLastCalledWith(false);
  expect(api.dispose).not.toHaveBeenCalled();
  ui.rerender(<PublicAstridPlanet {...props} live />);
  expect(api.setVisible).toHaveBeenLastCalledWith(true);
  expect(session.getSnapshot().hours).toBe(12);
  act(() => session.setManualHours(3));
  expect(ui.container.querySelector('img')!.src).toBe(poster);
  expect(ui.container.querySelector('canvas')).toBe(canvas);
  expect(initPlanetEngine).toHaveBeenCalledTimes(1);
});

it('cancels the GPU start if navigation interrupts CPU preparation', async () => {
  const { props, initPlanetEngine } = fixture();
  let complete!: () => void;
  const prepareVisit = vi.fn(() => new Promise<void>(resolve => { complete = resolve; }));
  const ui = render(<PublicAstridPlanet {...props} live loadEngine={async () => ({ initPlanetEngine, prepareVisit })} />);
  await waitFor(() => expect(prepareVisit).toHaveBeenCalledTimes(1));
  ui.unmount();
  complete();
  await Promise.resolve();
  expect(initPlanetEngine).not.toHaveBeenCalled();
});

it('keeps the last turned illustration during the live handoff', async () => {
  const { props, api, session } = fixture();
  let ready!: () => void;
  const initPlanetEngine = vi.fn((_c: HTMLCanvasElement, hooks: { onReady(): void }) => {
    ready = hooks.onReady;
    return api;
  });
  const ui = render(<PublicAstridPlanet {...props} live loadEngine={async () => ({ initPlanetEngine })} />);
  await waitFor(() => expect(initPlanetEngine).toHaveBeenCalledOnce());
  const img = ui.container.querySelector('img')!;
  const noon = img.src;
  act(() => session.setManualHours(18));
  const dusk = img.src;
  expect(dusk).not.toEqual(noon);
  act(() => ready());
  expect(img.src).toEqual(dusk);
});

it('matches a still to local twilight before the first live frame', () => {
  const session = createPublicAstridSkySession({
    environment: { visible: true, reducedMotion: true, phone: false },
    now: () => Date.UTC(2026, 11, 12, 12),
  });
  session.setSettings({ ...session.getSnapshot().settings, location: 'UTC', hours: 12 });
  const ui = render(<PublicAstridPlanet session={session} live={false} />);
  const img = ui.container.querySelector('img')!;
  expect(img.style.filter).toBe('');
  act(() => session.setManualHours(6.1));
  const dim = img.style.filter;
  const angle = img.src;
  act(() => session.setManualHours(7.45));
  expect(img.src).toBe(angle);
  expect(img.style.filter).not.toBe(dim);
});

it('lets a first grab shorten the pan without starting the live camera move again', async () => {
  const { props, initPlanetEngine } = fixture();
  const ui = render(<PublicAstridPlanet {...props} live />);
  const stage = ui.container.querySelector('.planet-stage')!;
  const updatePlaybackRate = vi.fn();
  Object.defineProperty(stage, 'getAnimations', { value: () => [{ updatePlaybackRate }] });
  fireEvent.pointerDown(stage, { pointerId: 1, clientX: 120, clientY: 40 });
  expect(updatePlaybackRate).toHaveBeenCalledWith(2.5);
  expect(ui.container.querySelector('[data-arriving]')).toBeNull();
  await waitFor(() => expect(initPlanetEngine).toHaveBeenCalledOnce());
  expect(ui.container.querySelector('[data-panning]')).toBeNull();
});


it('starts the approach inside the incoming fade while the renderer is still loading', async () => {
  const { props, initPlanetEngine } = fixture();
  const loadEngine = vi.fn(() => new Promise<{ initPlanetEngine: typeof initPlanetEngine }>(() => {}));
  document.documentElement.dataset.astridPageTransition = 'vision';
  try {
    const ui = render(<PublicAstridPlanet {...props} live loadEngine={loadEngine} />);
    const field = ui.container.querySelector('.astrid-vision-planet')!;
    expect(field.hasAttribute('data-arriving')).toBe(true);
    await waitFor(() => expect(field.hasAttribute('data-arriving')).toBe(false));
    expect(field.hasAttribute('data-live')).toBe(false);
    expect(loadEngine).toHaveBeenCalledOnce();
    expect(initPlanetEngine).not.toHaveBeenCalled();
  } finally {
    delete document.documentElement.dataset.astridPageTransition;
  }
});

it('runs the river during the approach and resumes under the fade despite a stale intersection', async () => {
  const { props, api, initPlanetEngine, loadEngine } = fixture();
  const observations: IntersectionObserverCallback[] = [];
  const OriginalObserver = window.IntersectionObserver;
  window.IntersectionObserver = class extends OriginalObserver {
    constructor(callback: IntersectionObserverCallback) {
      super(callback);
      observations.push(callback);
    }
  };
  try {
    const ui = render(<PublicAstridPlanet {...props} live />);
    const stage = ui.container.querySelector('.planet-stage')!;
    let land!: () => void;
    const finished = new Promise<void>(resolve => { land = resolve; });
    Object.defineProperty(stage, 'getAnimations', { value: () => [{ finished }] });
    await waitFor(() => expect(api.setVisible).toHaveBeenLastCalledWith(true));
    expect(ui.container.querySelector('[data-panning]')).toBeTruthy();
    await act(async () => { land(); await finished; });
    expect(ui.container.querySelector('[data-panning]')).toBeNull();
    ui.rerender(<PublicAstridPlanet {...props} live active={false} />);
    expect(api.setVisible).toHaveBeenLastCalledWith(false);
    document.documentElement.dataset.astridPageTransition = 'vision';
    ui.rerender(<PublicAstridPlanet {...props} live />);
    act(() => observations[0]([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(api.setVisible).toHaveBeenLastCalledWith(true);
    expect(loadEngine).toHaveBeenCalledOnce();
    expect(initPlanetEngine).toHaveBeenCalledOnce();
  } finally {
    window.IntersectionObserver = OriginalObserver;
    delete document.documentElement.dataset.astridPageTransition;
  }
});
