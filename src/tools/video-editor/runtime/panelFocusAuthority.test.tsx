// @vitest-environment jsdom
/**
 * R1.23 part 2 — ONE focus authority for the SDK's surface state.
 *
 * RS1.13 requires truthful per-surface state, and describes an editor focus
 * (the panel the artist is working in) beside the SDK's flat `viewport` /
 * `geometry` / `surfaceMounted` projection that extensions read through
 * `ctx.creative.timelineView`. Two stores used to answer that question
 * independently: only a preview interaction called `focusSurface`, a canvas
 * never reacquired the SDK focus, and a layout-driven focus reached only the
 * editor store — so after a preview took focus the flat projection could stay
 * `null` while a real timeline was live, and the two authorities could
 * disagree.
 *
 * This file observes the SDK from the read path an extension uses
 * (`getSnapshot` + `subscribe`, the shape `DataLaneList` reads) while the real
 * production writers run: `PreviewPanelHost` with the real
 * `useVideoEditorPreviewSurface` (its own pointer-down/focus capture is the
 * focus event), the real panel registry, the real `LayoutOperationsProvider`
 * (the single mirror into the SDK store, and the `LW-3` operations that take a
 * canvas Full Screen), and a surface publishing the exact contract
 * `TimelineCanvas` publishes (mount + layout on measure, clear on unmount).
 *
 * The one stub is the leaf media component (`RemotionPreview`): jsdom has no
 * decoder, so the surface's wrapper is replaced by a real DOM node plus a real
 * imperative handle, exactly as `previewTwoPlayerFocusRouting.test.tsx` does.
 * Everything above it — the host, the surface hook, its focus writer, the
 * mirror and both stores — is production code.
 */
import { useCallback, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTimelineOverlayGeometry } from '@/sdk/video/families/timelineOverlays';
import type { TimelineViewSnapshot } from '@/sdk/video/timeline/viewState';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';

const PANEL_TIMELINE = 'timeline:main';
const PANEL_MAIN = 'preview:main';
const PANEL_SIDE = 'preview:side';
const PANEL_IDS = [PANEL_TIMELINE, PANEL_MAIN, PANEL_SIDE] as const;

/** The live timeline's layout, as `TimelineCanvas` publishes it. */
const VIEWPORT = Object.freeze({
  scrollLeft: 12,
  scrollTop: 0,
  viewportWidth: 800,
  viewportHeight: 320,
  totalWidth: 1600,
  totalHeight: 320,
});

/** A resolved timeline config: enough for a preview panel to render its player. */
function compositionConfig(): { clips: never[] } {
  return { clips: [] };
}

const mocks = vi.hoisted(() => ({
  /**
   * The editor store's resolved config — `null` until the panel has one, a new
   * identity whenever the composition is re-resolved (a player retry).
   */
  resolvedConfig: null as unknown,
  /** The one panel whose player must fail to mount, named by its own container ref. */
  throwFor: null as object | null,
  runtime: null as unknown,
}));

vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx', async () => {
  // `vi.mock` factories are hoisted above this module's imports, so React cannot
  // be a static top-level binding here (vitest's own guidance).
  const React = await import('react');
  const RemotionPreview = React.forwardRef<PreviewHandle, { playerContainerRef?: object | null }>(
    function RemotionPreview(props, ref) {
      if (props.playerContainerRef && mocks.throwFor === props.playerContainerRef) {
        throw new Error('preview player mount failed: the decoder refused this surface');
      }
      React.useImperativeHandle(ref, () => ({
        seek: () => {},
        play: () => {},
        pause: () => {},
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

// The store hooks stay real (`useTimelineStoreApiSafe`, `useSafeTimelineStoreValue`,
// the focus writer); only the data/chrome/playback slices the surface reads are
// pinned, so no timeline document or save pipeline is needed here. The pinned
// slices are stable values, exactly as the real store's `shallow`-compared
// selections are, so the surface's memoized player is not rebuilt per render.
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

// The runtime assembly is the shell's; this proof supplies only the provider-owned
// view store the shell injects as `ctx.creative.timelineView`.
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
import { createTimelineViewStore, type TimelineViewStoreApi } from '@/tools/video-editor/lib/timeline-view-store.ts';
import type { LayoutOperations } from '@/tools/video-editor/runtime/layoutOperations.ts';
import { LayoutOperationsProvider, useLayoutOperations } from './LayoutOperationsProvider.tsx';
import { PanelRegistryProvider } from './PanelRegistryProvider.tsx';
import { PreviewPanelHost } from './PreviewPanelHost.tsx';
import { createPanelSlotRegistry, type PanelSlotRegistryApi } from './panelSlotRegistry.ts';

/**
 * One live timeline surface. It publishes exactly what `TimelineCanvas` sends:
 * a mount + layout publication on every measure (its layout effect) and a clear
 * on unmount (its dispose effect). The canvas is the writer pinned by
 * `perSurfaceTimelineView.test.tsx`; nothing of the store's contract is
 * re-implemented here.
 */
function TimelineSurface({ panelId, viewStore }: {
  panelId: string;
  viewStore: TimelineViewStoreApi;
}): null {
  useEffect(() => {
    viewStore.publishSurface(panelId, {
      viewport: VIEWPORT,
      geometry: createTimelineOverlayGeometry({
        scale: 10,
        scaleWidth: 800,
        startLeft: 0,
        extentStart: 0,
        extentEnd: 160,
      }),
      surfaceMounted: true,
    });
  }, [panelId, viewStore]);

  useEffect(() => () => {
    viewStore.publishSurface(panelId, { surfaceMounted: false, viewport: null, geometry: null });
  }, [panelId, viewStore]);

  return null;
}

/** The SDK read path an extension uses: `getSnapshot` + `subscribe`. */
function SdkTimelineViewReader({ store, onSnapshot }: {
  store: TimelineViewStoreApi;
  onSnapshot: (snapshot: TimelineViewSnapshot) => void;
}): null {
  const subscribe = useCallback((notify: () => void) => {
    const handle = store.subscribe(notify);
    return () => handle.dispose();
  }, [store]);
  const getSnapshot = useCallback(() => store.getSnapshot(), [store]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    onSnapshot(snapshot);
  }, [onSnapshot, snapshot]);

  return null;
}

/** Reaches the operations instance the provider resolved, as a shell surface does. */
function OperationsProbe({ onReady }: { onReady: (operations: LayoutOperations) => void }): null {
  const operations = useLayoutOperations();

  useEffect(() => {
    onReady(operations);
  }, [onReady, operations]);

  return null;
}

function EditorSurface({ viewStore, operations, readerSnapshots }: {
  viewStore: TimelineViewStoreApi;
  operations: { current: LayoutOperations | null };
  readerSnapshots: TimelineViewSnapshot[];
}): ReactNode {
  const onOperations = useCallback((next: LayoutOperations) => {
    operations.current = next;
  }, [operations]);
  const onSnapshot = useCallback((snapshot: TimelineViewSnapshot) => {
    readerSnapshots.push(snapshot);
  }, [readerSnapshots]);

  return (
    <>
      <TimelineSurface panelId={PANEL_TIMELINE} viewStore={viewStore} />
      <PreviewPanelHost panelId={PANEL_MAIN} />
      <PreviewPanelHost panelId={PANEL_SIDE} />
      <OperationsProbe onReady={onOperations} />
      <SdkTimelineViewReader store={viewStore} onSnapshot={onSnapshot} />
    </>
  );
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
  viewStore: TimelineViewStoreApi;
  registry: PanelSlotRegistryApi;
  operations: { current: LayoutOperations | null };
  /** The latest snapshot the SDK reader observed through `subscribe`. */
  view: () => TimelineViewSnapshot;
  /** The panel's own player node, as its host node holds it. */
  player: (panelId: string) => HTMLDivElement;
  rerender: () => void;
}

/**
 * Mount the editor's real seams: the timeline store (the one focus authority),
 * the provider-owned SDK view store, one registry with all three panels already
 * laid out (host-first, RS1.11), and the shell's single focus mirror.
 */
function mountScene({ failPlayerFor }: { failPlayerFor?: string } = {}): Scene {
  const appStore = createTimelineStore();
  // The safe store hooks report a value only for a mounted editor (RS1.5).
  appStore.getState().setMounted(true);
  const viewStore = createTimelineViewStore();
  const registry = createPanelSlotRegistry();
  for (const panelId of PANEL_IDS) layOutPanel(registry, panelId);
  mocks.runtime = {
    timelineViewStore: viewStore,
    userId: 'user-1',
    provider: null,
    project: { projectId: 'project-1' },
    timelineId: 'timeline-1',
  };
  mocks.throwFor = failPlayerFor ? registry.playerContainerRef(failPlayerFor) : null;
  const readerSnapshots: TimelineViewSnapshot[] = [];
  const operations: { current: LayoutOperations | null } = { current: null };
  const buildTree = () => (
    <TimelineStoreProvider store={appStore}>
      <PanelRegistryProvider registry={registry}>
        <LayoutOperationsProvider registry={registry}>
          <EditorSurface viewStore={viewStore} operations={operations} readerSnapshots={readerSnapshots} />
        </LayoutOperationsProvider>
      </PanelRegistryProvider>
    </TimelineStoreProvider>
  );
  const view = render(buildTree());

  return {
    appStore,
    viewStore,
    registry,
    operations,
    view: () => readerSnapshots[readerSnapshots.length - 1] ?? viewStore.getSnapshot(),
    player: (panelId) => {
      const hostNode = registry.hostNode(panelId);
      const player = hostNode?.querySelector<HTMLDivElement>('[data-testid="preview-player"]');
      if (!player) throw new Error(`panel ${panelId} has no mounted player`);
      return player;
    },
    rerender: () => view.rerender(buildTree()),
  };
}

beforeEach(() => {
  mocks.resolvedConfig = null;
  mocks.throwFor = null;
  mocks.runtime = null;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('R1.23 — one focus authority for the SDK surface state', () => {
  it('keeps the live timeline projection while no player is configured, then follows a real player focus', () => {
    const scene = mountScene();
    // The reader observes the store itself, not a copy of it.
    expect(scene.view()).toBe(scene.viewStore.getSnapshot());

    // No configuration: no portal, so no surface may claim to be mounted, and
    // the live timeline is still the SDK's flat projection.
    expect(scene.view().surfaces[PANEL_MAIN]?.surfaceMounted ?? false).toBe(false);
    expect(scene.view().surfaceMounted).toBe(true);
    expect(scene.view().viewport?.scrollLeft).toBe(12);
    expect(scene.view().geometry).not.toBeNull();

    // Late configuration: both players mount, each under its own panel id.
    act(() => {
      mocks.resolvedConfig = compositionConfig();
      scene.rerender();
    });
    expect(scene.view().surfaces[PANEL_MAIN]?.surfaceMounted).toBe(true);
    expect(scene.view().surfaces[PANEL_SIDE]?.surfaceMounted).toBe(true);

    // A real focus event inside the main player (the surface's own capture).
    act(() => {
      fireEvent.pointerDown(scene.player(PANEL_MAIN));
    });

    // The editor focus and the SDK focus are the same value...
    expect(scene.appStore.getState().focusedPanelId).toBe(PANEL_MAIN);
    expect(scene.view().focusedPanelId).toBe(scene.appStore.getState().focusedPanelId);
    // ...and a focused player never blanks the live timeline's projection.
    expect(scene.view().surfaceMounted).toBe(true);
    expect(scene.view().viewport?.scrollLeft).toBe(12);
    expect(scene.view().geometry).not.toBeNull();
    // Focusing one player leaves its sibling mounted.
    expect(scene.view().surfaces[PANEL_SIDE]?.surfaceMounted).toBe(true);
  });

  it('mirrors a layout-driven canvas focus, so both authorities name the same panel', () => {
    mocks.resolvedConfig = compositionConfig();
    const scene = mountScene();
    act(() => {
      fireEvent.pointerDown(scene.player(PANEL_MAIN));
    });
    expect(scene.view().focusedPanelId).toBe(PANEL_MAIN);

    // Full Screen on the canvas: the real `LW-3` operation focuses the timeline.
    act(() => {
      scene.operations.current!.enterFullScreen(PANEL_TIMELINE);
    });

    expect(scene.appStore.getState().focusedPanelId).toBe(PANEL_TIMELINE);
    expect(scene.view().focusedPanelId).toBe(scene.appStore.getState().focusedPanelId);
    expect(scene.view().surfaceMounted).toBe(true);
    expect(scene.view().viewport?.scrollLeft).toBe(12);
    expect(scene.view().geometry).not.toBeNull();
    // Full Screen hides siblings — `hidden` keeps every instance mounted.
    expect(scene.registry.isHidden(PANEL_MAIN)).toBe(true);
    expect(scene.view().surfaces[PANEL_MAIN]?.surfaceMounted).toBe(true);
    expect(scene.view().surfaces[PANEL_TIMELINE]?.surfaceMounted).toBe(true);
  });

  it('reports a failed player mount unmounted, then mounts it again once the retry resolves', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.resolvedConfig = compositionConfig();
    const scene = mountScene({ failPlayerFor: PANEL_MAIN });

    // The failed panel is not ready; its sibling and the live timeline are.
    expect(scene.view().surfaces[PANEL_MAIN]?.surfaceMounted ?? false).toBe(false);
    expect(scene.view().surfaces[PANEL_SIDE]?.surfaceMounted).toBe(true);
    expect(scene.view().surfaceMounted).toBe(true);
    expect(scene.view().viewport?.scrollLeft).toBe(12);
    expect(scene.view().focusedPanelId).toBe(scene.appStore.getState().focusedPanelId);

    // The retry: the decoder works again and the surface builds a new player.
    act(() => {
      mocks.throwFor = null;
      mocks.resolvedConfig = compositionConfig();
      scene.rerender();
    });
    expect(scene.view().surfaces[PANEL_MAIN]?.surfaceMounted).toBe(true);
    expect(scene.view().viewport?.scrollLeft).toBe(12);
    expect(scene.view().focusedPanelId).toBe(scene.appStore.getState().focusedPanelId);
    errorSpy.mockRestore();
  });

  it('keeps a hidden player mounted and clears only its own entry when it is removed', () => {
    mocks.resolvedConfig = compositionConfig();
    const scene = mountScene();
    act(() => {
      fireEvent.pointerDown(scene.player(PANEL_MAIN));
    });
    expect(scene.view().focusedPanelId).toBe(PANEL_MAIN);

    // Detach: `hidden` keeps the instance, its player and its surface entry.
    act(() => {
      scene.registry.setLifecycle(PANEL_MAIN, 'hidden');
    });
    expect(scene.view().surfaces[PANEL_MAIN]?.surfaceMounted).toBe(true);
    expect(scene.view().surfaces[PANEL_SIDE]?.surfaceMounted).toBe(true);
    expect(scene.view().viewport?.scrollLeft).toBe(12);

    // Removal destroys only that surface; the live timeline keeps the projection.
    act(() => {
      scene.registry.setLifecycle(PANEL_MAIN, 'removed');
    });
    expect(scene.view().surfaces[PANEL_MAIN]?.surfaceMounted).toBe(false);
    expect(scene.view().surfaces[PANEL_SIDE]?.surfaceMounted).toBe(true);
    expect(scene.view().surfaces[PANEL_TIMELINE]?.surfaceMounted).toBe(true);
    expect(scene.view().surfaceMounted).toBe(true);
    expect(scene.view().viewport?.scrollLeft).toBe(12);
    expect(scene.view().geometry).not.toBeNull();

    // The shell puts it back: a new instance claims its own entry, truthfully.
    act(() => {
      layOutPanel(scene.registry, PANEL_MAIN);
    });
    expect(scene.view().surfaces[PANEL_MAIN]?.surfaceMounted).toBe(true);
    expect(scene.view().surfaces[PANEL_SIDE]?.surfaceMounted).toBe(true);
    expect(scene.view().surfaceMounted).toBe(true);
  });
});
