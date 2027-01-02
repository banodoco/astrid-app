// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { __getSelectionStateForTests, __resetSelectionStoreForTests, userSelectTimelineClip } from '@/shared/state/selectionStore.ts';
import { PublicAstridShell } from './PublicAstridShell.tsx';
import { createPublicAstridSkySession } from './publicAstridSkySession';
import * as publicVision from './publicVisionContent';

const motionPreferenceListeners = new Set<(event: MediaQueryListEvent) => void>();
let prefersReducedMotion = false;

vi.mock('./PublicAstridMountedEditor.tsx', async () => {
  const React = await import('react');
  const { ConversationContents } = await import('./journey/ConversationWindow');
  return {
    PublicAstridMountedEditor: ({
      onConversationReady,
      onOpenVerifiedResult,
      attempt,
    }: {
      onConversationReady: (attempt: number) => void;
      onOpenVerifiedResult: () => void;
      attempt: number;
      example: unknown;
    }) => {
      const [playing, setPlaying] = React.useState(false);
      React.useEffect(() => onConversationReady(attempt), [attempt, onConversationReady]);
      const exposeTestHandoff = new URLSearchParams(window.location.search).get('test-verified-result') === '1';
      return (
        <>
          <div data-astrid-preview-frame-ready="true" />
          <div className="astrid-timeline-surface"><div className="timeline-scroll" /></div>
          <div data-astrid-inspector-ready="true" />
          <aside className="astrid-chat-surface">
            <ConversationContents home>{null}</ConversationContents>
          </aside>
          <div className="astrid-preview-transport-outlet">
            <div className="astrid-preview-transport">
              <button type="button" onClick={() => setPlaying((value) => !value)}>{playing ? 'Pause' : 'Play'}</button>
            </div>
          </div>
          {exposeTestHandoff && (
            <button type="button" onClick={() => {
              userSelectTimelineClip('light-study-02', { additive: false });
              onOpenVerifiedResult();
            }}>
              Open test verified result
            </button>
          )}
        </>
      );
    },
  };
});

function setRoute(search: string) {
  window.history.replaceState({}, '', `/home${search}`);
}

function readRouteStatus() {
  return document.querySelector('[data-astrid-route-status]')?.textContent ?? '';
}

function observeRouteAnnouncements() {
  const messages: string[] = [];
  let lastMessage = '';
  const observer = new MutationObserver(() => {
    const message = readRouteStatus();
    if (message && message !== lastMessage) {
      lastMessage = message;
      messages.push(message);
    }
  });
  observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  return {
    messages,
    ignoreCurrent: () => {
      messages.length = 0;
      lastMessage = readRouteStatus();
    },
    disconnect: () => observer.disconnect(),
  };
}

async function flushAnnouncementObserver() {
  await act(async () => {
    await Promise.resolve();
  });
}

function configureMotionPreference(initial: boolean) {
  prefersReducedMotion = initial;
  motionPreferenceListeners.clear();
  window.matchMedia = vi.fn().mockImplementation((media: string) => ({
    matches: media.includes('prefers-reduced-motion') && prefersReducedMotion,
    media,
    onchange: null,
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => motionPreferenceListeners.add(listener),
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => motionPreferenceListeners.delete(listener),
    addListener: (listener: (event: MediaQueryListEvent) => void) => motionPreferenceListeners.add(listener),
    removeListener: (listener: (event: MediaQueryListEvent) => void) => motionPreferenceListeners.delete(listener),
    dispatchEvent: () => false,
  }));
}

function changeMotionPreference(next: boolean) {
  prefersReducedMotion = next;
  act(() => {
    for (const listener of motionPreferenceListeners) listener({ matches: next } as MediaQueryListEvent);
  });
}

async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}

describe('PublicAstridShell route announcements', () => {
  beforeEach(() => {
  vi.useFakeTimers();
  __resetSelectionStoreForTests();
  configureMotionPreference(false);
  // Use an explicit App link for the shared setup.
  setRoute('?experience=app');
  });

  it('protects the heading from the sky on first render without observing the moving editor', () => {
    const session = createPublicAstridSkySession({ environment: { visible: true, reducedMotion: false, phone: false } });
    session.mount();
    const view = render(<PublicAstridShell skySession={session} />);
    try {
      const { owner, root } = session.getGeometrySnapshot();
      expect(owner).toBe('home');
      expect(root).toContainElement(view.container.querySelector('h1'));
      expect(root).toContainElement(view.container.querySelector('.astrid-hero-subtitle'));
      expect(root).not.toContainElement(view.container.querySelector('.astrid-editor-stage'));
    } finally {
      view.unmount();
      session.destroy();
    }
  });

  it.each([
    ['/home', 'App.'],
    ['/home?experience=agent', 'Agent.'],
    // The flat preview link lands on the default App view.
    ['/home?view=preview', 'App.'],
  ])('announces the direct-link state once after shell commit: %s', async (path, expected) => {
    setRoute(path.replace('/home', ''));
    const announcements = observeRouteAnnouncements();
    const rendered = render(<StrictMode><PublicAstridShell /></StrictMode>);
    const status = rendered.container.querySelector('[data-astrid-route-status]');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveAttribute('aria-atomic', 'true');
    expect(readRouteStatus()).toBe(expected);
    expect(status?.parentElement).toHaveClass('astrid-public-site');
    expect(status?.closest('[inert], [aria-hidden="true"]')).toBeNull();
    expect(screen.getAllByRole('status').filter((element) => element.hasAttribute('data-astrid-route-status'))).toHaveLength(1);
    await flushAnnouncementObserver();
    expect(announcements.messages).toEqual([expected]);
    await advance(1_000);
    expect(readRouteStatus()).toBe(expected);
    expect(announcements.messages).toEqual([expected]);
    announcements.disconnect();
  });

  it('keeps the intro out of editor startup renders and updates it on an audience switch', async () => {
    vi.useRealTimers();
    const version = vi.spyOn(publicVision, 'usePublishedVersion');
    try {
      const { rerender } = render(<PublicAstridShell />);
      await screen.findByRole('button', { name: 'Open Agent' }, { timeout: 4_500 });
      rerender(<PublicAstridShell />);
      expect(version).toHaveBeenCalledOnce();
      fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
      expect(screen.getByRole('button', { name: 'Agent' })).toHaveAttribute('aria-pressed', 'true');
      expect(version).toHaveBeenCalledTimes(2);
    } finally {
      version.mockRestore();
    }
  });

  it('keeps one sentence, the shared words and a focused switch in both modes', () => {
    const { container } = render(<PublicAstridShell />);
    const copy = container.querySelector<HTMLElement>('.astrid-hero-subtitle')!;
    const shared = within(copy).getByText('for open models,');
    const phrase = within(copy).getByRole('button', { name: 'Switch to Agent' });
    expect(copy).toHaveTextContent(/^An extensible video editor for open models, powered by a creative agent\.$/);
    expect(phrase.querySelector('em')).toHaveTextContent('creative agent');
    phrase.focus();
    fireEvent.click(phrase);
    expect(copy).toHaveTextContent(/^An extensible creative agent for open models, embedded in a video editor\.$/);
    expect(phrase).toHaveAccessibleName('Switch to App');
    expect(phrase.querySelector('em')).toHaveTextContent('video editor');
    expect(phrase).toHaveFocus();
    expect(within(copy).getByText('for open models,')).toBe(shared);
    fireEvent.click(phrase);
    expect(phrase).toHaveFocus();
    expect(phrase).toHaveAccessibleName('Switch to Agent');
    expect(within(copy).getByText('for open models,')).toBe(shared);
  });

  it('announces each audience change only after its route motion settles', async () => {
    render(<PublicAstridShell />);
    expect(readRouteStatus()).toBe('App.');
    const announcements = observeRouteAnnouncements();
    await flushAnnouncementObserver();
    announcements.ignoreCurrent();

    fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
    await advance(719);
    await flushAnnouncementObserver();
    expect(readRouteStatus()).toBe('App.');
    expect(announcements.messages).toEqual([]);
    await advance(1);
    await flushAnnouncementObserver();
    expect(readRouteStatus()).toBe('Agent.');

    fireEvent.click(screen.getByRole('button', { name: 'App' }));
    await advance(720);
    await flushAnnouncementObserver();
    expect(readRouteStatus()).toBe('App.');
    expect(announcements.messages).toEqual(['Agent.', 'App.']);
    announcements.disconnect();
  });

  it('names the open-source tools with a single chapter destination', async () => {
    vi.useRealTimers();
    render(<PublicAstridShell />);
    fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
    const tools = await screen.findByRole('list', { name: 'Open-source integrations' }, { timeout: 4_500 });
    expect(within(tools).getAllByRole('img').map(item => item.getAttribute('alt'))).toEqual([
      'ComfyUI', 'Wan2GP', 'HyperFrames', 'AI Toolkit',
    ]);
    const card = within(tools.closest('article')!);
    expect(card.getByRole('link')).toHaveAccessibleName('Open-source tools, go to Unlock Open Models');
    expect(card.getByRole('link')).toHaveAttribute('href', '#generate');
  });

  it('cancels a stale announcement when a switch is reversed mid-motion', async () => {
    render(<PublicAstridShell />);
    const announcements = observeRouteAnnouncements();
    await flushAnnouncementObserver();
    announcements.ignoreCurrent();
    fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
    await advance(120);
    fireEvent.click(screen.getByRole('button', { name: 'App' }));
    await advance(1_000);
    await flushAnnouncementObserver();
    expect(readRouteStatus()).toBe('App.');
    expect(announcements.messages).toEqual([]);
    announcements.disconnect();
  });

  it('tracks Back and Forward popstate changes and ignores a no-op history state', async () => {
    render(<PublicAstridShell />);
    const announcements = observeRouteAnnouncements();
    await flushAnnouncementObserver();
    announcements.ignoreCurrent();

    act(() => {
      window.history.replaceState({}, '', '/home?experience=agent');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await advance(720);
    expect(readRouteStatus()).toBe('Agent.');

    act(() => {
      window.history.replaceState({}, '', '/home?experience=agent');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await advance(720);

    act(() => {
      window.history.replaceState({}, '', '/home');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(window.location.search).toBe('');
    await advance(720);
    await flushAnnouncementObserver();
    expect(readRouteStatus()).toBe('App.');
    expect(announcements.messages).toEqual(['Agent.', 'App.']);
    announcements.disconnect();
  });

  it('uses next paint for reduced motion and invalidates a pending normal-motion timer when preference changes', async () => {
    render(<PublicAstridShell />);
    const announcements = observeRouteAnnouncements();
    await flushAnnouncementObserver();
    announcements.ignoreCurrent();
    fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
    await advance(100);
    changeMotionPreference(true);
    expect(readRouteStatus()).toBe('App.');
    await advance(16);
    await flushAnnouncementObserver();
    expect(readRouteStatus()).toBe('Agent.');
    expect(announcements.messages).toEqual(['Agent.']);

    fireEvent.click(screen.getByRole('button', { name: 'App' }));
    expect(readRouteStatus()).toBe('Agent.');
    await advance(16);
    await flushAnnouncementObserver();
    expect(readRouteStatus()).toBe('App.');
    expect(announcements.messages).toEqual(['Agent.', 'App.']);
    announcements.disconnect();
  });

  it('does not announce no-op, playback, resize or unrelated rerenders', async () => {
    // Let Vite's lazy editor import resolve with real timers before exercising playback.
    vi.useRealTimers();
    const rendered = render(<PublicAstridShell />);
    await screen.findByRole('button', { name: 'Play' }, {}, { timeout: 4_500 });
    expect(readRouteStatus()).toBe('App.');
    const announcements = observeRouteAnnouncements();
    await flushAnnouncementObserver();
    announcements.ignoreCurrent();
    fireEvent.click(screen.getByRole('button', { name: 'App' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    window.dispatchEvent(new Event('resize'));
    rendered.rerender(<PublicAstridShell />);
    await new Promise((resolve) => window.setTimeout(resolve, 1_000));
    expect(readRouteStatus()).toBe('App.');
    await flushAnnouncementObserver();
    expect(announcements.messages).toEqual([]);
    announcements.disconnect();
  });

  it('keeps the launcher opening Agent after stepping back from Generate', async () => {
    vi.useRealTimers();
    configureMotionPreference(true);
    const { container } = render(<PublicAstridShell />);
    const page = screen.getByRole('main');
    const thread = container.querySelector('.j-thread');
    const launcher = await screen.findByRole('button', { name: 'Open Agent' }, { timeout: 4_500 });
    expect(page).toHaveAttribute('data-chapter-deck');
    fireEvent.click(page.querySelector('.j-page-links a:last-of-type')!);
    expect(page).toHaveAttribute('data-journey', '2');
    fireEvent.click(page.querySelector('.j-page-links a:first-of-type')!);
    expect(page).toHaveAttribute('data-journey', '1');
    expect(launcher).toHaveAccessibleName('Open Agent');
    fireEvent.click(launcher);
    expect(page).toHaveAttribute('data-audience', 'agent');
    expect(container.querySelector('.astrid-chat-surface .j-thread')).toBe(thread);
    expect(thread).not.toHaveAttribute('inert');
    expect(screen.queryByRole('button', { name: 'All messages' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Minimize conversation' })).toBeEnabled();
  });

  it('switches Agent to App when the receded editor behind the conversation is clicked', async () => {
    vi.useRealTimers();
    setRoute('?experience=agent');
    render(<PublicAstridShell />);
    const stage = screen.getByRole('group', { name: /editor preview/ });
    fireEvent.click(await screen.findByRole('button', { name: 'Play' }, {}, { timeout: 4_500 }));
    expect(screen.getByRole('main')).toHaveAttribute('data-audience', 'agent');
    // The default click at (0, 0) hits every zero-sized callout in jsdom.
    fireEvent.click(stage, { clientX: 120, clientY: 80 });
    expect(screen.getByRole('main')).toHaveAttribute('data-audience', 'app');
    expect(new URL(window.location.href).searchParams.get('experience')).toBeNull();
  });

  it('returns a verified result to App on its exact clip without starting playback', async () => {
    vi.useRealTimers();
    setRoute('?experience=agent&test-verified-result=1');
    render(<PublicAstridShell />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open test verified result' }));

    const currentUrl = new URL(window.location.href);
    expect(currentUrl.searchParams.get('experience')).toBeNull();
    expect(currentUrl.searchParams.get('view')).toBeNull();
    expect(screen.getByRole('main')).toHaveAttribute('data-audience', 'app');
    expect(__getSelectionStateForTests().timeline.selectedClipId).toBe('light-study-02');
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
  });
});
