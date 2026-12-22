// @vitest-environment jsdom
/**
 * R1.15 — deterministic live focus and hidden auto-pause.
 *
 * RS1.7/RS1.10 and amendment 7 require that the panel the artist is working in
 * is the only live command target, and that a hidden player is paused and stays
 * paused. Three seams used to disagree:
 *
 * - `TimelineSeekTargetBridge` cleared focus only for a *removed* panel; a
 *   hidden one kept both focus and the playable target.
 * - `useFocusedPreviewHandle` returned a handle for whatever the store last
 *   named, checking neither visibility nor a bound definition.
 * - `PreviewPanelHost` paused a hidden player exactly once, so a transport key
 *   could play the same hidden player again.
 *
 * This file runs the production writers (`PreviewPanelHost`, the bridge, the
 * registry, the real store and the real `useFocusedPreviewHandle`) and observes
 * the resolved command target through the same hook the shell's
 * `ShellKeyboardShortcuts` calls. The one stub is the leaf media component
 * (`RemotionPreview`): jsdom has no decoder, so it becomes a real imperative
 * handle whose `pause` calls are recorded.
 */
import { useEffect, type ReactNode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';

const PANEL_MAIN = 'preview:main';
const PANEL_SIDE = 'preview:side';
const PANEL_IDS = [PANEL_MAIN, PANEL_SIDE] as const;

const mocks = vi.hoisted(() => ({
  resolvedConfig: { clips: [] } as unknown,
  runtime: null as unknown,
  /** `pause()` calls per player container, so a per-panel assertion is possible. */
  pauses: new Map<object, number>(),
}));

vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx', async () => {
  // `vi.mock` factories hoist above this module's imports, so React cannot be a
  // static top-level binding here (vitest's own guidance).
  const React = await import('react');
  const RemotionPreview = React.forwardRef<PreviewHandle, { playerContainerRef?: object | null }>(
    function RemotionPreview(props, ref) {
      React.useImperativeHandle(ref, () => ({
        seek: () => {},
        play: () => {},
        pause: () => {
          if (props.playerContainerRef) {
            mocks.pauses.set(props.playerContainerRef, (mocks.pauses.get(props.playerContainerRef) ?? 0) + 1);
          }
        },
        togglePlayPause: () => {},
        toggleFullscreen: () => {},
        getCurrentTime: () => 0,
        isPlaying: false,
      }));
      return React.createElement('div', { 'data-testid': 'preview-player' });
    });
  const FirstFrameCover = ({ children }: { children: ReactNode }) => children;
  return { RemotionPreview, FirstFrameCover };
});

// The store hooks stay real; only the data/chrome/playback slices the surface
// reads are pinned, so no timeline document or save pipeline is needed here.
vi.mock('@/tools/video-editor/hooks/timelineStore.ts', async (importOriginal) => {
  const chrome = { saveStatus: 'saved' };
  const playback = { currentTime: 0, onPreviewTimeUpdate: () => {} };
  return {
    ...(await importOriginal<object>()),
    useTimelineDataSelector: (selector: (value: unknown) => unknown) => selector({
      resolvedConfig: mocks.resolvedConfig,
      data: null,
    }),
    useTimelineChromeSelector: (selector: (value: unknown) => unknown) => selector(chrome),
    useTimelinePlaybackSelector: (selector: (value: unknown) => unknown) => selector(playback),
  };
});

vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', () => ({
  useOptionalVideoEditorRuntime: () => mocks.runtime,
  useVideoEditorRuntime: () => mocks.runtime,
}));

vi.mock('@/tools/video-editor/runtime/usePanelAdaptiveSize.ts', () => ({
  usePanelAdaptiveSize: () => 'expanded',
}));

import {
  TimelineStoreProvider,
  createTimelineStore,
  type TimelineStoreApi,
} from '@/tools/video-editor/hooks/timelineStore.ts';
import { createTimelineViewStore } from '@/tools/video-editor/lib/timeline-view-store.ts';
import { useFocusedPreviewHandle, type FocusedPreviewHandle } from '@/tools/video-editor/hooks/useFocusedPreviewHandle.ts';
import { PanelRegistryProvider } from './PanelRegistryProvider.tsx';
import { PreviewPanelHost } from './PreviewPanelHost.tsx';
import { TimelineSeekTargetBridge } from './TimelineSeekTargetBridge.tsx';
import { createPanelSlotRegistry, type PanelSlotRegistryApi } from './panelSlotRegistry.ts';

/** The resolved command target, read through the shell's own hook. */
function TargetProbe({ onResolve }: {
  onResolve: (handle: FocusedPreviewHandle | null) => void;
}): null {
  const handle = useFocusedPreviewHandle();
  useEffect(() => {
    onResolve(handle);
  }, [handle, onResolve]);
  return null;
}

/** Lay one panel out the way the shell's renderer does: register, then attach its slot node. */
function layOutPanel(registry: PanelSlotRegistryApi, panelId: string): void {
  registry.register(panelId);
  const slotNode = document.createElement('div');
  slotNode.dataset.panelDropId = panelId;
  document.body.appendChild(slotNode);
  registry.slotRef(panelId)(slotNode);
  registry.hostNode(panelId);
}

interface Scene {
  appStore: TimelineStoreApi;
  registry: PanelSlotRegistryApi;
  /** The latest resolved target the probe observed. */
  target: () => FocusedPreviewHandle | null;
}

function mountScene(): Scene {
  const appStore = createTimelineStore();
  appStore.getState().setMounted(true);
  const registry = createPanelSlotRegistry();
  for (const panelId of PANEL_IDS) layOutPanel(registry, panelId);
  mocks.runtime = {
    timelineViewStore: createTimelineViewStore(),
    userId: 'user-1',
    provider: null,
    project: { projectId: 'project-1' },
    timelineId: 'timeline-1',
  };
  let latest: FocusedPreviewHandle | null = null;
  render(
    <TimelineStoreProvider store={appStore}>
      <PanelRegistryProvider registry={registry}>
        <PreviewPanelHost panelId={PANEL_MAIN} />
        <PreviewPanelHost panelId={PANEL_SIDE} />
        <TimelineSeekTargetBridge />
        <TargetProbe onResolve={(handle) => { latest = handle; }} />
      </PanelRegistryProvider>
    </TimelineStoreProvider>,
  );
  return { appStore, registry, target: () => latest };
}

beforeEach(() => {
  mocks.resolvedConfig = { clips: [] };
  mocks.runtime = null;
  mocks.pauses = new Map();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('R1.15 — the live command target is a displayed, bound panel', () => {
  it('resolves the shell-declared main preview before any interaction', () => {
    const scene = mountScene();
    expect(scene.target()?.panelId).toBe(PANEL_MAIN);
  });

  it('stops resolving a panel the moment it is hidden, and resumes when shown', () => {
    const scene = mountScene();
    act(() => { scene.registry.hide(PANEL_MAIN); });
    expect(scene.target()).toBeNull();

    act(() => { scene.registry.show(PANEL_MAIN); });
    expect(scene.target()?.panelId).toBe(PANEL_MAIN);
  });

  it('falls back to an eligible visible player, never the hidden focused one', () => {
    const scene = mountScene();
    act(() => { scene.appStore.getState().setFocusedPanelId(PANEL_SIDE); });
    expect(scene.target()?.panelId).toBe(PANEL_SIDE);

    act(() => { scene.registry.hide(PANEL_SIDE); });
    // The hidden focused panel is refused; the visible main preview is eligible.
    expect(scene.target()?.panelId).toBe(PANEL_MAIN);
  });

  it('pauses a hidden player and drops the focus it still held', () => {
    const scene = mountScene();
    const sideContainer = scene.registry.playerContainerRef(PANEL_SIDE);
    act(() => { scene.appStore.getState().setFocusedPanelId(PANEL_SIDE); });
    const pausesBefore = mocks.pauses.get(sideContainer) ?? 0;

    act(() => { scene.registry.hide(PANEL_SIDE); });

    expect(mocks.pauses.get(sideContainer) ?? 0).toBeGreaterThan(pausesBefore);
    expect(scene.appStore.getState().focusedPanelId).toBeNull();
    expect(scene.target()?.panelId).toBe(PANEL_MAIN);
  });

  it('does not address a hidden panel through the seek resolver either', () => {
    const scene = mountScene();
    act(() => { scene.registry.hide(PANEL_MAIN); });
    expect(scene.appStore.getState().focusedPreviewResolver?.() ?? null).toBeNull();
  });
});
