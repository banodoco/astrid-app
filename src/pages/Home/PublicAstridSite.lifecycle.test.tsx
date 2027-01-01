// @vitest-environment jsdom
import { StrictMode } from 'react';
import { visionFixture } from '../../../tests/fixtures/public-vision';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPublicRoom } from './publicRooms';
import { PublicAstridSite } from './PublicAstridSite';
import { usePublicAstridEnvironment } from './publicAstridLifecycle';
import { PUBLIC_ASTRID_SHARE_PAGES } from './publicAstridShare';

const previewLoad = vi.hoisted(() => ({ decoded: true, controls: true }));
const editorLoad = vi.hoisted(() => ({ pending: null as Promise<void> | null }));
const conversationLoad = vi.hoisted(() => ({ defer: false, ready: null as null | (() => void) }));

beforeAll(async () => {
  await Promise.all([loadPublicRoom('home'), loadPublicRoom('vision')]);
});

vi.mock('./PublicAstridSky.tsx', async (original) => ({
  ...await original<typeof import('./PublicAstridSky')>(),
  PublicAstridSky: ({ reducedMotion }: { reducedMotion: boolean }) => <div data-testid="sky" data-reduced={reducedMotion} />,
}));
vi.mock('./publicAstridExampleSelection.ts', async (original) => ({
  ...await original<typeof import('./publicAstridExampleSelection')>(),
  loadActivePublicAstridExample: async () => {
    if (editorLoad.pending) await editorLoad.pending;
    return {};
  },
}));
vi.mock('./PublicAstridMountedEditor.tsx', async () => {
  const React = await import('react');
  return { PublicAstridMountedEditor: ({ active, attempt, compactInspector, conversationActive, onConversationReady }: { active: boolean; attempt: number; compactInspector: boolean; conversationActive: boolean; onConversationReady: (attempt: number) => void }) => {
    const [selection, setSelection] = React.useState('first');
    React.useEffect(() => {
      conversationLoad.ready = () => onConversationReady(attempt);
      if (!conversationLoad.defer) conversationLoad.ready();
    }, [attempt, onConversationReady]);
    return <div data-testid="editor" data-active={active} data-compact-inspector={compactInspector}>
      <button onClick={() => setSelection('second')}>Select second clip</button>
      <span data-testid="selection">{selection}</span>
      <div className="astrid-editor-tilt"><div className="astrid-editor-surfaces">
        <div className="astrid-player-surface" data-astrid-preview-frame-ready={previewLoad.decoded} />
        <div className="astrid-timeline-surface"><div className="timeline-scroll" /></div>
        <div className="astrid-chat-surface" />
        <div data-astrid-inspector-ready="true" />
      </div></div>
      <div className="astrid-preview-transport-outlet">
        <div className="astrid-preview-transport">{previewLoad.controls && <button type="button">Play</button>}</div>
      </div>
    </div>;
  } };
});

type DeferredTransition = {
  update: () => void;
  resolve: () => void;
  reject: (error: Error) => void;
  skipTransition: ReturnType<typeof vi.fn>;
};
let transitions: DeferredTransition[];
let motion: boolean;
let coarse: boolean;
let phone: boolean;
let hidden: boolean;
let frames: Map<number, FrameRequestCallback>;
let queries: Map<string, Set<() => void>>;

function deferTransitions() {
  Object.defineProperty(document, 'startViewTransition', { configurable: true, value: vi.fn((update: () => void) => {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const finished = new Promise<void>((ok, fail) => { resolve = ok; reject = fail; });
    let reveal!: () => void;
    let cancel!: () => void;
    const ready = new Promise<void>((ok, fail) => {
      reveal = ok;
      cancel = () => fail(new DOMException('Skipped before the first frame', 'AbortError'));
    });
    const skipTransition = vi.fn(cancel);
    transitions.push({ update: () => { update(); reveal(); }, resolve, reject, skipTransition });
    return { ready, finished, skipTransition };
  }) });
}

function historyAt(path: string, state: unknown = null) {
  act(() => {
    window.history.replaceState(state, '', path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
}

async function update(transition: DeferredTransition) {
  await act(async () => { transition.update(); await Promise.resolve(); });
}

async function finish(transition: DeferredTransition, rejected = false) {
  await act(async () => {
    if (rejected) transition.reject(new Error('skipped transition'));
    else transition.resolve();
    await Promise.resolve();
  });
}

async function paint() {
  const callbacks = [...frames.values()];
  frames.clear();
  await act(async () => { callbacks.forEach((callback) => callback(performance.now())); });
}

function changeMotion(value: boolean) {
  motion = value;
  act(() => queries.get('(prefers-reduced-motion: reduce)')?.forEach((listener) => listener()));
}

function changeVisibility(value: boolean) {
  hidden = value;
  act(() => document.dispatchEvent(new Event('visibilitychange')));
}

async function mountedHome() {
  const view = render(<StrictMode><PublicAstridSite /></StrictMode>);
  await vi.waitFor(async () => {
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByTestId('editor')).toBeInTheDocument();
  });
  // Reach both the editor readiness fallback and the end of the opening sky lift.
  await act(async () => { await vi.advanceTimersByTimeAsync(2_700); });
  await paint();
  await paint();
  return view;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(visionFixture()), { status: 200 })));
  transitions = [];
  frames = new Map();
  queries = new Map();
  motion = false;
  coarse = false;
  phone = false;
  hidden = false;
  // Start with an explicit App URL to exercise both audience paths.
  window.history.replaceState(null, '', '/home?experience=app');
  delete (document as Document & { startViewTransition?: unknown }).startViewTransition;
  delete document.documentElement.dataset.astridPageTransition;
  delete document.documentElement.dataset.astridPageTransitionStyle;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.spyOn(window, 'matchMedia').mockImplementation((media) => {
    if (!queries.has(media)) queries.set(media, new Set());
    const listeners = queries.get(media)!;
    return {
      media, get matches() {
        return (media.includes('prefers-reduced-motion') && motion) || (media.includes('pointer: coarse') && coarse)
          || (media === '(max-width: 640px)' && phone);
      },
      onchange: null,
      addEventListener: (_event: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_event: string, listener: () => void) => listeners.delete(listener),
      addListener: (listener: () => void) => listeners.add(listener),
      removeListener: (listener: () => void) => listeners.delete(listener),
      dispatchEvent: () => true,
    } as MediaQueryList;
  });
  let frameId = 0;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.set(++frameId, callback); return frameId; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames.delete(id); });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: vi.fn(function (this: HTMLDialogElement) { this.open = true; }) });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: vi.fn(function (this: HTMLDialogElement) { this.open = false; }) });
});

afterEach(() => {
  editorLoad.pending = null;
  previewLoad.decoded = true;
  previewLoad.controls = true;
  conversationLoad.defer = false;
  conversationLoad.ready = null;
  cleanup();
  delete (document as Document & { startViewTransition?: unknown }).startViewTransition;
  delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).showModal;
  delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).close;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('public Site lifecycle and navigation ownership', () => {
  it('keeps the first environment through unchanged startup and pageshow notifications', () => {
    const renderEnvironment = vi.fn();
    const { result } = renderHook(() => {
      const environment = usePublicAstridEnvironment();
      renderEnvironment(environment);
      return environment;
    });
    const opening = result.current;
    act(() => window.dispatchEvent(new Event('pageshow')));
    changeMotion(false);
    changeVisibility(false);
    expect(renderEnvironment).toHaveBeenCalledOnce();
    expect(result.current).toBe(opening);
    changeMotion(true);
    expect(result.current.reducedMotion).toBe(true);
    phone = true;
    act(() => window.dispatchEvent(new Event('pageshow')));
    expect(result.current.phone).toBe(true);
    changeVisibility(true);
    expect(result.current.visible).toBe(false);
  });

  it('defers a late editor mount in a hidden tab and keeps it mounted after returning', async () => {
    let finish!: () => void;
    editorLoad.pending = new Promise<void>(resolve => { finish = resolve; });
    render(<PublicAstridSite />);
    expect(screen.queryByTestId('editor')).toBeNull();
    changeVisibility(true);
    await act(async () => { finish(); await editorLoad.pending; });
    expect(screen.queryByTestId('editor')).toBeNull();
    changeVisibility(false);
    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByTestId('editor')).toHaveAttribute('data-active', 'true');
    });
    const mounted = screen.getByTestId('editor');
    changeVisibility(true);
    expect(screen.getByTestId('editor')).toBe(mounted);
    expect(mounted).toHaveAttribute('data-active', 'false');
  });

  it('shows the homepage without holding startup for the poster or video', async () => {
    const BrowserImage = window.Image;
    vi.stubGlobal('Image', function Image() {
      const image = new BrowserImage();
      image.decode = () => new Promise<void>(() => {});
      return image;
    });
    previewLoad.decoded = false;
    render(<PublicAstridSite />);
    expect(screen.getByRole('button', { name: 'Watch a day go by' })).toBeVisible();
    expect(document.querySelector('[data-boot-hold], [data-boot-mink-target]')).toBeNull();
    expect(document.querySelector('.astrid-editor-stage')).toHaveAttribute('data-astrid-media-ready', 'false');
  });

  it('lets keyboard focus skip the opening notes without replaying on blur or an audience round trip', async () => {
    await mountedHome();
    const home = document.querySelector('.astrid-public-site')!;
    expect(home).toHaveAttribute('data-astrid-direct-entry', 'app');
    const link = home.querySelector<HTMLAnchorElement>('article[data-callout="models"] a')!;
    act(() => link.focus());
    expect(link).toHaveFocus();
    expect(home).not.toHaveAttribute('data-astrid-direct-entry');
    act(() => link.blur());
    expect(home).not.toHaveAttribute('data-astrid-direct-entry');
    fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
    fireEvent.click(screen.getByRole('button', { name: 'App' }));
    expect(home).not.toHaveAttribute('data-astrid-direct-entry');
  });

  it('does not restage the opening after reduced motion has shown all notes', async () => {
    motion = true;
    await mountedHome();
    const home = document.querySelector('.astrid-public-site')!;
    expect(home).not.toHaveAttribute('data-astrid-direct-entry');
    changeMotion(false);
    expect(home).not.toHaveAttribute('data-astrid-direct-entry');
  });

  it('immediately exposes an early tap on the last phone note even without focus', async () => {
    phone = true;
    await mountedHome();
    const home = document.querySelector('.astrid-public-site')!;
    const last = home.querySelector('article[data-callout="models"] button')!;
    expect(home).toHaveAttribute('data-astrid-direct-entry', 'app');
    fireEvent.click(last);
    expect(last).not.toHaveFocus();
    expect(last).toHaveAttribute('aria-expanded', 'true');
    expect(home).not.toHaveAttribute('data-astrid-direct-entry');
  });

  it('holds a decoded picture until the playback portal and the actual track are mounted', async () => {
    previewLoad.controls = false;
    await mountedHome();
    const stage = document.querySelector('.astrid-editor-stage')!;
    expect(stage).toHaveAttribute('data-astrid-media-ready', 'true');
    expect(stage).toHaveAttribute('data-journey-ready', 'true');
    expect(stage).toHaveAttribute('data-revealed', 'false');
    const timeline = stage.querySelector('.astrid-timeline-surface')!;
    const track = timeline.querySelector('.timeline-scroll')!;
    await act(async () => {
      track.remove();
      stage.querySelector('.astrid-preview-transport')!.append(document.createElement('button'));
    });
    expect(stage).toHaveAttribute('data-revealed', 'false');
    await act(async () => timeline.append(track));
    expect(stage).toHaveAttribute('data-astrid-readiness', 'settled');
    expect(stage).toHaveAttribute('data-revealed', 'true');
  });

  it('reveals the editor over a still and accepts a late frame without replaying the entrance', async () => {
    previewLoad.decoded = false;
    await mountedHome();
    const stage = document.querySelector('.astrid-editor-stage');
    expect(stage).toHaveAttribute('data-journey-ready', 'true');
    expect(stage).toHaveAttribute('data-revealed', 'true');
    expect(stage).toHaveAttribute('data-astrid-media-ready', 'false');
    const editor = screen.getByTestId('editor');
    fireEvent.click(screen.getByText('Select second clip'));
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    expect(stage!.querySelector('.astrid-editor-load-failure')).toBeNull();
    expect(stage).toHaveAttribute('data-astrid-readiness', 'settled');
    expect(stage).toHaveAttribute('data-astrid-media-ready', 'false');
    await act(async () => {
      stage!.querySelector('.astrid-player-surface')!.setAttribute('data-astrid-preview-frame-ready', 'true');
    });
    expect(stage).toHaveAttribute('data-astrid-media-ready', 'true');
    expect(stage).toHaveAttribute('data-astrid-readiness', 'settled');
    expect(screen.getByTestId('editor')).toBe(editor);
    expect(screen.getByTestId('selection')).toHaveTextContent('second');
  });

  it('keeps a metadata-only native video behind the poster until a real frame arrives', async () => {
    previewLoad.decoded = false;
    await mountedHome();
    const stage = document.querySelector('.astrid-editor-stage')!;
    const player = stage.querySelector('.astrid-player-surface')!;
    const composition = document.createElement('div');
    const video = document.createElement('video');
    Object.defineProperty(video, 'readyState', { configurable: true, value: HTMLMediaElement.HAVE_METADATA });
    await act(async () => {
      composition.append(video);
      player.append(composition);
      // WebKit can fire Remotion's frame callback before the native picture is available.
      player.setAttribute('data-astrid-preview-frame-ready', 'true');
    });
    expect(stage).toHaveAttribute('data-revealed', 'true');
    expect(stage).toHaveAttribute('data-astrid-media-ready', 'false');
    fireEvent.error(video);
    expect(stage).toHaveAttribute('data-astrid-media-ready', 'false');
    Object.defineProperty(video, 'readyState', { value: HTMLMediaElement.HAVE_CURRENT_DATA });
    fireEvent.loadedData(video);
    expect(stage).toHaveAttribute('data-astrid-media-ready', 'true');
  });

  it('does not release the opening poster when the separate Preview overlay decodes', async () => {
    previewLoad.decoded = false;
    await mountedHome();
    const stage = document.querySelector('.astrid-editor-stage')!;
    const player = stage.querySelector('.astrid-player-surface')!;
    const overlay = document.createElement('span');
    overlay.className = 'j-orbit-film';
    const clip = document.createElement('video');
    Object.defineProperty(clip, 'readyState', { value: HTMLMediaElement.HAVE_CURRENT_DATA });
    await act(async () => {
      overlay.append(clip);
      player.append(overlay);
    });
    fireEvent.loadedData(clip);
    expect(stage).toHaveAttribute('data-astrid-media-ready', 'false');
    await act(async () => player.setAttribute('data-astrid-preview-frame-ready', 'true'));
    expect(stage).toHaveAttribute('data-astrid-media-ready', 'true');
  });

  it('reveals direct Agent entry only after the conversation has mounted', async () => {
    conversationLoad.defer = true;
    window.history.replaceState(null, '', '/home?experience=agent');
    const view = render(<PublicAstridSite />);
    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByTestId('editor')).toBeInTheDocument();
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(2_600); });
    await paint();
    await paint();
    const stage = document.querySelector('.astrid-editor-stage');
    expect(stage).toHaveAttribute('data-revealed', 'false');
    expect(stage!.querySelector('[data-astrid-mink-circle]')).toBeNull();
    expect(stage!.querySelector('[role="status"]')).toHaveTextContent('Loading the shared editor');
    act(() => conversationLoad.ready?.());
    expect(stage!.querySelector('.astrid-editor-loading')).toBeNull();
    expect(stage).toHaveAttribute('data-astrid-readiness', 'settled');
    expect(stage).toHaveAttribute('data-revealed', 'true');
    view.unmount();
  });

  it('retains Home state and scroll across repeated round trips, with no hidden callout frames', async () => {
    vi.stubGlobal('innerWidth', 1440);
    const view = await mountedHome();
    const home = document.querySelector('.astrid-public-site')!;
    const editor = screen.getByTestId('editor');
    fireEvent.click(screen.getByText('Select second clip'));
    fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
    await paint();
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(427);
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    for (let trip = 0; trip < 3; trip += 1) {
      fireEvent.click(screen.getByRole('link', { name: 'Vision' }));
      expect(window.location.pathname).toBe('/vision');
      expect(home).toHaveAttribute('data-astrid-lifecycle', 'retained');
      expect(home.parentElement).toHaveAttribute('inert');
      expect(home.parentElement).toHaveAttribute('aria-hidden', 'true');
      expect(editor).toHaveAttribute('data-active', 'false');
      expect(screen.getAllByTestId('sky')).toHaveLength(1);
      expect(frames.size).toBe(0);
      const reads = vi.spyOn(home, 'getBoundingClientRect');
      const visionReads = vi.spyOn(document.getElementById('astrid-vision-manifesto')!, 'getBoundingClientRect');
      fireEvent(window, new Event('resize'));
      await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
      // Loaded Vision owns exactly one resize measurement. Prove it
      // measures the active page, then leaves no recurring frames;
      // retained Home must still perform no geometry work at all.
      expect(frames.size).toBe(1);
      await paint();
      expect(visionReads).toHaveBeenCalled();
      expect(frames.size).toBe(0);
      expect(reads).not.toHaveBeenCalled();
      visionReads.mockRestore();
      reads.mockRestore();
      expect(document.activeElement).toHaveClass('astrid-vision');
      expect(document.title).toBe(PUBLIC_ASTRID_SHARE_PAGES.vision.title);
      fireEvent.click(screen.getByRole('link', { name: 'Astrid home' }));
      fireEvent.click(screen.getByRole('link', { name: 'Astrid home' }));
      expect(back).toHaveBeenCalledTimes(trip + 1);
      historyAt('/home?experience=agent');
      expect(document.querySelector('.astrid-public-site')).toBe(home);
      expect(screen.getByTestId('editor')).toBe(editor);
      expect(screen.getByTestId('selection')).toHaveTextContent('second');
      expect(home).toHaveAttribute('data-audience', 'agent');
      expect(home.parentElement).not.toHaveAttribute('inert');
      expect(home).toHaveFocus();
      expect(window.scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 427, behavior: 'instant' });
      expect(document.title).toBe(PUBLIC_ASTRID_SHARE_PAGES.home.title);
      await paint();
    }
    view.unmount();
    expect(frames.size).toBe(0);
    for (const listeners of queries.values()) expect(listeners.size).toBe(0);
  });

  it('keeps the first real touch live on every Vision return without a document capture', async () => {
    coarse = true;
    await mountedHome();
    deferTransitions();
    const home = document.querySelector('.astrid-public-site')!;
    const forward = home.querySelector('.j-page-links a:last-of-type')!;
    const contact = { identifier: 0, clientX: 340, clientY: 780 };
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    const tap = (target: Element) => {
      fireEvent.touchStart(target, { touches: [contact] });
      fireEvent.touchEnd(target, { touches: [], changedTouches: [contact] });
    };
    for (let trip = 0; trip < 3; trip++) {
      tap(screen.getByRole('link', { name: 'Vision' }));
      expect(home.parentElement).toHaveAttribute('inert');
      tap(screen.getByRole('link', { name: 'Astrid home' }));
      expect(back).toHaveBeenCalledTimes(trip + 1);
      historyAt('/home?experience=app');
      expect(home.parentElement).not.toHaveAttribute('inert');
      expect(forward.isConnected).toBe(true);
      tap(forward);
      expect(location.hash).toBe('#generate');
      fireEvent.click(home.querySelector('.j-page-links a:first-of-type')!);
      expect(location.hash).toBe('#tour-start');
      expect(document.documentElement).not.toHaveAttribute('data-astrid-page-transition');
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(transitions).toHaveLength(0);
  });

  it('restores App immediately on a same-page return and rejects the deferred Vision commit', async () => {
    await mountedHome();
    deferTransitions();
    const home = document.querySelector('.astrid-public-site');
    fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
    expect(home).toHaveAttribute('data-audience', 'agent');
    expect(transitions).toHaveLength(0);
    fireEvent.click(screen.getByRole('link', { name: 'Vision' }));
    const oldVision = transitions[0];
    historyAt('/home?experience=app');
    expect(home).toHaveAttribute('data-audience', 'app');
    expect(oldVision.skipTransition).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('link', { name: 'Vision' }));
    const currentVision = transitions[1];
    await update(oldVision);
    expect(home).toHaveAttribute('data-audience', 'app');
    expect(document.querySelector('.astrid-vision')).toBeNull();
    await finish(oldVision, true);
    expect(document.documentElement.dataset.astridPageTransition).toBe('vision');
    await update(currentVision);
    expect(document.querySelector('.astrid-vision')).not.toBeNull();
    await finish(currentVision);
    expect(document.documentElement).not.toHaveAttribute('data-astrid-page-transition');
    expect(document.title).toBe(PUBLIC_ASTRID_SHARE_PAGES.vision.title);
  });

  it('keeps the active audience clickable without covering the next link in an empty transition', async () => {
    await mountedHome();
    deferTransitions();
    const push = vi.spyOn(window.history, 'pushState');
    fireEvent.click(screen.getByRole('button', { name: 'App' }));
    expect(transitions).toHaveLength(0);
    expect(push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
    fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
    expect(transitions).toHaveLength(0);
    expect(push).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('link', { name: 'Vision' }));
    expect(transitions).toHaveLength(1);
    await update(transitions[0]);
    await finish(transitions[0]);
    expect(document.querySelector('.astrid-vision')).not.toBeNull();
  });

  it('handles a second press before the next paint without a document capture', async () => {
    await mountedHome();
    deferTransitions();
    const home = document.querySelector('.astrid-public-site');
    fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
    expect(home).toHaveAttribute('data-audience', 'agent');
    expect(window.location.search).toBe('?experience=agent');
    fireEvent.click(screen.getByRole('button', { name: 'App' }));
    expect(home).toHaveAttribute('data-audience', 'app');
    expect(window.location.search).toBe('');
    expect(transitions).toHaveLength(0);
  });

  it('deduplicates Vision links and invalidates pending commits at disposal', async () => {
    const view = await mountedHome();
    deferTransitions();
    const push = vi.spyOn(window.history, 'pushState');
    const visionLink = screen.getByRole('link', { name: 'Vision' });
    fireEvent.click(visionLink);
    fireEvent.click(visionLink);
    expect(push).toHaveBeenCalledTimes(1);
    expect(transitions).toHaveLength(1);
    const title = document.title;
    view.unmount();
    await update(transitions[0]);
    await finish(transitions[0], true);
    expect(document.title).toBe(title);
    expect(document.documentElement).not.toHaveAttribute('data-astrid-page-transition');
    expect(frames.size).toBe(0);
    for (const listeners of queries.values()) expect(listeners.size).toBe(0);
  });

  it('uses live motion/visibility inputs and settles pending navigation without hidden work', async () => {
    await mountedHome();
    deferTransitions();
    fireEvent.click(screen.getByRole('link', { name: 'Vision' }));
    changeMotion(true);
    expect(document.querySelector('.astrid-vision')).not.toBeNull();
    expect(screen.getByTestId('sky')).toHaveAttribute('data-reduced', 'true');
    expect(transitions[0].skipTransition).toHaveBeenCalledTimes(1);
    expect(document.documentElement).not.toHaveAttribute('data-astrid-page-transition');
    await update(transitions[0]);
    changeVisibility(true);
    expect(screen.queryByTestId('sky')).toBeNull();
    expect(frames.size).toBe(0);
    changeVisibility(false);
    changeMotion(false);
    expect(screen.getByTestId('sky')).toHaveAttribute('data-reduced', 'false');
    historyAt('/home');
    const returning = transitions[1];
    changeVisibility(true);
    // Vision stays connected but parked while Home is visible, so returning to
    // it never reloads the hero; a parked page must own no frames.
    expect(document.querySelector('.astrid-vision')).toHaveAttribute('hidden', '');
    expect(document.querySelector('.astrid-public-site')).toHaveAttribute('data-astrid-visual-active', 'false');
    expect(document.querySelector('.j-sheet .astrid-button')).toHaveAttribute('data-active', 'true');
    expect(frames.size).toBe(0);
    await update(returning);
    changeVisibility(false);
    await paint();
    expect(document.querySelector('.astrid-public-site')).toHaveAttribute('data-astrid-visual-active', 'true');
  });

  it('settles a starved view transition on a bound instead of stranding the page marker', async () => {
    await mountedHome();
    deferTransitions();
    fireEvent.click(screen.getByRole('link', { name: 'Vision' }));
    expect(document.documentElement.dataset.astridPageTransition).toBe('vision');
    expect(document.querySelector('.astrid-vision')).toBeNull();
    // The transition never resolves `finished`, as when the main thread is starved.
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(transitions[0].skipTransition).toHaveBeenCalledTimes(1);
    expect(document.documentElement).not.toHaveAttribute('data-astrid-page-transition');
    expect(document.querySelector('.astrid-vision')).not.toBeNull();
  });

  it('retires the page marker even when the transition refuses to be skipped', async () => {
    await mountedHome();
    deferTransitions();
    fireEvent.click(screen.getByRole('link', { name: 'Vision' }));
    expect(document.documentElement.dataset.astridPageTransition).toBe('vision');
    // Engines throw InvalidStateError when skipTransition() reaches a
    // transition that already settled. The bound must still settle the
    // navigation and take the marker down on its own.
    transitions[0].skipTransition.mockImplementation(() => {
      throw new DOMException('The transition has already finished', 'InvalidStateError');
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(transitions[0].skipTransition).toHaveBeenCalledTimes(1);
    expect(document.documentElement).not.toHaveAttribute('data-astrid-page-transition');
    expect(document.querySelector('.astrid-vision')).not.toBeNull();
  });

  it('keeps desktop geometry event-driven and quiescent when reduced motion is enabled', async () => {
    await mountedHome();
    // Idle geometry does not enqueue frames.
    expect(frames.size).toBe(0);
    changeMotion(true);
    await paint();
    await paint();
    expect(frames.size).toBe(0);
    fireEvent(window, new Event('resize'));
    expect(frames.size).toBe(1);
    await paint();
    expect(frames.size).toBe(0);
    changeMotion(false);
    await paint();
    await paint();
    expect(frames.size).toBe(0);
    fireEvent(window, new Event('resize'));
    expect(frames.size).toBe(1);
    changeVisibility(true);
    expect(frames.size).toBe(0);
  });

  it('moves focus to Vision and cancels the Home sky replay', async () => {
    await mountedHome();
    fireEvent.click(screen.getByRole('button', { name: 'Watch a day go by' }));
    expect(document.querySelector('.astrid-brand-mink-button')).toHaveAttribute('data-pose', 'facing');
    fireEvent.click(screen.getByRole('link', { name: 'Vision' }));
    expect(document.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toHaveClass('astrid-vision');
    expect(document.querySelector('.astrid-brand-mink-button')).toHaveAttribute('data-pose', 'profile');
    // Vision's new section tracker schedules one initial measurement/alignment
    // frame on mount; drain those before checking for any continuing Home replay.
    await paint();
    await paint();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(frames.size).toBe(0);
    historyAt('/home');
    expect(document.querySelector('dialog')).toBeNull();
  });

  it.each(['ctrlKey', 'metaKey', 'shiftKey', 'altKey'] as const)('preserves %s link handling', async (modifier) => {
    await mountedHome();
    const push = vi.spyOn(window.history, 'pushState');
    fireEvent.click(screen.getByRole('link', { name: 'Vision' }), { [modifier]: true });
    expect(push).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/home');
  });

  it('opens Home from direct Vision without retaining a second active sky', async () => {
    window.history.replaceState(null, '', '/vision');
    render(<PublicAstridSite />);
    expect(document.querySelector('.astrid-public-site')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Astrid home' }));
    expect(window.location.pathname).toBe('/');
    expect(document.querySelector('.astrid-public-site')).toHaveAttribute('data-astrid-lifecycle', 'active');
    expect(screen.getAllByTestId('sky')).toHaveLength(1);
  });
});


describe('room scroll snapshot ownership', () => {
  it('uses manual history restoration only for the lifetime of the public site', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(window.history, 'scrollRestoration');
    Object.defineProperty(window.history, 'scrollRestoration', { configurable: true, writable: true, value: 'auto' });
    const view = await mountedHome();
    expect(window.history.scrollRestoration).toBe('manual');
    view.unmount();
    expect(window.history.scrollRestoration).toBe('auto');
    if (descriptor) Object.defineProperty(window.history, 'scrollRestoration', descriptor);
    else delete (window.history as Partial<History>).scrollRestoration;
  });
  it('restores instant scroll inside the snapshot callback and retires only its own transition style', async () => {
    vi.stubGlobal('innerWidth', 1440);
    await mountedHome();
    deferTransitions();
    const scrollY = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(427);
    fireEvent.click(screen.getByRole('link', { name: 'Vision' }));
    expect(document.documentElement.dataset.astridPageTransitionStyle).toBe('sheet');
    await update(transitions[0]);
    expect(window.scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 0, behavior: 'instant' });
    scrollY.mockReturnValue(1500);
    historyAt('/home?experience=app');
    const returning = transitions[1];
    await finish(transitions[0]);
    expect(document.documentElement.dataset.astridPageTransitionStyle).toBe('sheet');
    await update(returning);
    expect(window.scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 427, behavior: 'instant' });
    expect(document.querySelector('.astrid-public-site')).toHaveFocus();
    await finish(returning);
    expect(document.documentElement).not.toHaveAttribute('data-astrid-page-transition-style');
  });

  it('restores both reading positions on history traversal but opens a fresh link at the manifesto', async () => {
    vi.stubGlobal('innerWidth', 1440);
    await mountedHome();
    deferTransitions();
    const home = document.querySelector<HTMLElement>('.astrid-public-site')!;
    const badge = screen.getByRole('link', { name: 'Vision' });
    home.toggleAttribute('data-brand-pinned', true);
    const scroll = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(210);
    badge.focus();
    fireEvent.click(badge);
    expect(document.documentElement.dataset.astridPageTransitionStyle).toBe('pinned');
    await update(transitions[0]);
    await finish(transitions[0]);

    scroll.mockReturnValue(1350);
    historyAt('/home?experience=app');
    expect(document.documentElement.dataset.astridPageTransitionStyle).toBe('brand');
    await update(transitions[1]);
    expect(window.scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 210, behavior: 'instant' });
    expect(badge).toHaveFocus();
    await finish(transitions[1]);

    scroll.mockReturnValue(210);
    historyAt('/vision');
    expect(document.documentElement.dataset.astridPageTransitionStyle).toBe('sheet');
    await update(transitions[2]);
    expect(window.scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 1350, behavior: 'instant' });
    await finish(transitions[2]);

    scroll.mockReturnValue(1350);
    historyAt('/home?experience=app');
    await update(transitions[3]);
    await finish(transitions[3]);
    scroll.mockReturnValue(210);
    fireEvent.click(badge);
    await update(transitions[4]);
    expect(window.scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 0, behavior: 'instant' });
    await finish(transitions[4]);
  });

  it('preserves the deck and editor when the closing sky and globe trade places', async () => {
    vi.stubGlobal('innerWidth', 390);
    await mountedHome();
    const home = document.querySelector<HTMLElement>('.astrid-public-site')!;
    const editor = screen.getByTestId('editor');
    fireEvent.click(screen.getByText('Select second clip'));
    fireEvent.keyDown(home, { key: 'End' });
    expect(home).toHaveAttribute('data-chapter-deck');
    expect(home).toHaveAttribute('data-journey', '5');
    deferTransitions();
    const link = screen.getByRole('link', { name: 'Read the full vision' });
    fireEvent.click(link);
    expect(document.documentElement.dataset.astridPageTransitionStyle).toBe('finale');
    await update(transitions[0]);
    await finish(transitions[0]);
    vi.mocked(window.scrollTo).mockClear();
    historyAt('/home?experience=app#vision');
    expect(document.documentElement.dataset.astridPageTransitionStyle).toBe('finale');
    await update(transitions[1]);
    expect(link).toHaveFocus();
    expect(home).toHaveAttribute('data-chapter-deck');
    expect(home).toHaveAttribute('data-journey', '5');
    expect(screen.getByTestId('editor')).toBe(editor);
    expect(screen.getByTestId('selection')).toHaveTextContent('second');
    expect(window.scrollTo).not.toHaveBeenCalled();
    await finish(transitions[1]);
    expect(document.documentElement).not.toHaveAttribute('data-astrid-page-transition-style');

    fireEvent.click(link);
    await update(transitions[2]);
    await finish(transitions[2]);
    historyAt('/home?experience=app#edit');
    await update(transitions[3]);
    expect(home).toHaveAttribute('data-journey', '3');
    expect(home).toHaveFocus();
    await finish(transitions[3]);
  });

  it('leaves same-page hash navigation to the deck', async () => {
    vi.stubGlobal('innerWidth', 390);
    await mountedHome();
    deferTransitions();
    const chapter = document.getElementById('generate')!;
    chapter.scrollIntoView = vi.fn();
    vi.mocked(window.scrollTo).mockClear();
    historyAt('/home?experience=app#generate');
    fireEvent(window, new HashChangeEvent('hashchange'));
    expect(document.querySelector('.astrid-public-site')).toHaveAttribute('data-journey', '2');
    expect(chapter.scrollIntoView).not.toHaveBeenCalled();
    expect(transitions).toHaveLength(0);
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it('passes the current phone layout to the inspector without resetting the editor on rotation', async () => {
    phone = true;
    await mountedHome();
    const editor = screen.getByTestId('editor');
    expect(editor).toHaveAttribute('data-compact-inspector', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Select second clip' }));
    phone = false;
    act(() => queries.get('(max-width: 640px)')?.forEach(listener => listener()));
    expect(editor).toHaveAttribute('data-compact-inspector', 'false');
    expect(screen.getByTestId('editor')).toBe(editor);
    expect(screen.getByTestId('selection')).toHaveTextContent('second');
  });

  it('restores the visible chapter after rotation even when the URL names an earlier one', async () => {
    vi.stubGlobal('innerWidth', 1440);
    window.history.replaceState(null, '', '/home?experience=app#generate');
    await mountedHome();
    const home = document.querySelector<HTMLElement>('.astrid-public-site')!;
    const scroll = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(3200);
    vi.stubGlobal('innerHeight', 800);
    let spacing = 1000;
    ['generate', 'edit', 'extend', 'vision'].forEach((id, i) => {
      vi.spyOn(document.getElementById(id)!, 'getBoundingClientRect').mockImplementation(
        () => ({ top: (i + 1) * spacing - window.scrollY } as DOMRect));
    });
    fireEvent(window, new Event('resize'));
    await paint();
    await paint();
    expect(home).toHaveAttribute('data-journey', '4');
    fireEvent.click(screen.getByRole('link', { name: 'Vision' }));
    scroll.mockReturnValue(0);
    spacing = 700;
    vi.stubGlobal('innerWidth', 1600);
    vi.stubGlobal('innerHeight', 400);
    const oldURL = window.location.href;
    const staleAnchor = document.getElementById('generate')!;
    staleAnchor.scrollIntoView = vi.fn();
    historyAt('/home?experience=app#generate');
    fireEvent(window, new HashChangeEvent('hashchange', { oldURL, newURL: window.location.href }));
    expect(staleAnchor.scrollIntoView).not.toHaveBeenCalled();
    expect(window.scrollTo).toHaveBeenLastCalledWith({ left: 0, top: 2200, behavior: 'instant' });
    expect(home).toHaveFocus();
  });
});
