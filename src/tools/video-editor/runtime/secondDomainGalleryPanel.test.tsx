// @vitest-environment jsdom
/**
 * Plan 24 `LW-4` §3 — the second creative domain view through the panel contract.
 *
 * The gallery is the App's first non-video domain surface
 * (`features/gallery/components/GenerationsPane/GenerationsPane.tsx`), and the
 * plan names it as the surface that proves a *portable* component: the panel
 * contract has to host it independently of the floating bottom pane the app
 * shell already draws (`plans/24-liquid-workspace/components.md`, "Component
 * contract independent of existing pane placement").
 *
 * What is *not* mocked, on purpose: the real `TimelineEditorShellCore`, its real
 * panel registry (the gallery is declared and registered through the shell's own
 * `defineComponent`/`register` path), the real `PanelRegistryProvider`,
 * `PanelSlotHost` and `LayoutOperationsProvider`, and the real `GenerationsPane`
 * component with its real controller and the real `panesStore`. No test-local
 * registry, no stand-in for the contract, and no second state owner: the panel
 * is bound through its own `gallery` binding and moves, hides and is destroyed
 * through the same operations the timeline and player panels use.
 *
 * The App composes the panel body (`renderGallery`), exactly as it composes the
 * timeline, inspector and preview bodies: `AstridVideoEditorShell` — the
 * component the editor page mounts — passes the real `GenerationsPane`, and the
 * shell registers it, places its mount points in every layout branch and owns
 * its lifecycle. A shell the App gave no gallery panel (the demo surface, the
 * onboarding tour) has none, and leaves the app shell's floating mount alone.
 *
 * The mocked modules are the gallery's own peripheral app integrations (the
 * router, project/shot contexts, the Runtime-backed gallery page query) and its
 * media leaves, exactly as `GenerationsPane.lightbox.test.tsx` does — jsdom has
 * no Runtime, so the grid that would query it is replaced by a real DOM node.
 * Everything the panel contract itself touches — the shell, the registry, the
 * host nodes, the lifecycle and the pane's store — is production code.
 */

import { useEffect, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Type-only aliases for the modules whose mocks spread the real exports.
import type * as AgentChatContextModule from '@/shared/contexts/AgentChatContext.tsx';
import type * as ReactQueryModule from '@tanstack/react-query';
import type * as RuntimeConnectionProviderModule from '@/integrations/runtime/RuntimeConnectionProvider.tsx';
import type * as SelectionStoreModule from '@/shared/state/selectionStore.ts';
import type * as VideoEditorRuntimeContextModule from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';

/* ---------------------------------------------------------------------------
 * The gallery's peripheral integrations — outside the seam under test.
 * ------------------------------------------------------------------------- */
/**
 * The media boundary (`RemotionPreview` wraps Remotion's `<Player>`): jsdom has
 * no decoder, so it is replaced by a real DOM node plus a real imperative
 * handle — the same leaf stub `previewTwoPlayerFocusRouting.test.tsx` uses.
 * Everything above it (the preview surface, the panel registry refs the shell
 * resolves) is production code, and the preview players are not this file's
 * seam.
 */
vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx', async () => {
  // `vi.mock` factories are hoisted above every static import, so React cannot
  // be a top-level binding here: the factory has to import it itself.
  const React = await import('react');
  const RemotionPreview = React.forwardRef(function RemotionPreview(_props, ref) {
    const nodeRef = React.useRef<HTMLDivElement | null>(null);
    React.useImperativeHandle(ref, () => ({
      seek: vi.fn(),
      play: vi.fn(),
      pause: vi.fn(),
      togglePlayPause: vi.fn(),
      toggleFullscreen: vi.fn(),
      getCurrentTime: vi.fn(() => 0),
      isPlaying: false,
    }), []);
    return <div ref={nodeRef} data-testid="preview-player" />;
  });
  const FirstFrameCover = ({ children }: { children: ReactNode }) => children;
  return { RemotionPreview, FirstFrameCover };
});

vi.mock('@/shared/lib/debug/debugRendering', () => ({ useRenderLogger: vi.fn() }));

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/tools/video-editor', search: '' }),
}));

vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactQueryModule>()),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock('@/shared/hooks/projects/useProjectGenerations', () => ({
  useProjectGenerations: () => ({ data: { total: 1 }, isLoading: false, isFetching: false, error: null }),
}));

vi.mock('@/features/gallery/hooks/useGalleryPageState', () => ({
  useGalleryPageState: () => ({
    selectedShotFilter: 'all',
    excludePositioned: false,
    starredOnly: false,
    searchTerm: '',
    setSelectedShotFilter: vi.fn(),
    setExcludePositioned: vi.fn(),
    setStarredOnly: vi.fn(),
    setSearchTerm: vi.fn(),
    shotsData: [],
    confirmDialogProps: { isOpen: false, onClose: vi.fn() },
    error: null,
    expectedItemCount: 0,
    handleAddToShot: vi.fn(),
    handleAddToShotWithoutPosition: vi.fn(),
    handleDeleteGeneration: vi.fn(),
    handleServerPageChange: vi.fn(),
    handleToggleStar: vi.fn(),
    isDeleting: false,
    isLoading: false,
    lastAffectedShotId: null,
    page: 1,
    paginatedData: { items: [] },
    totalCount: 0,
  }),
}));

vi.mock('@/app/runtime/useResolvedGalleryProject', () => ({
  useResolvedGalleryProject: () => ({ projectId: null, runtimeAuthority: false }),
}));

vi.mock('@/shared/contexts/ShotsContext', () => ({ useShots: () => ({ shots: [] }) }));

vi.mock('@/shared/contexts/ProjectContext', () => ({
  useProjectCrudContext: () => ({ projects: [] }),
  useProjectSelectionContext: () => ({ selectedProjectId: null }),
}));

// The app wrapper's own navigation hook reaches the app's project/settings
// stores; navigation is not this file's seam, and the router itself is mocked
// just above it.
vi.mock('@/shared/hooks/useHomeNavigation.ts', () => ({
  useHomeNavigation: () => ({ navigateHome: vi.fn() }),
}));

vi.mock('@/shared/contexts/AgentChatContext.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof AgentChatContextModule>()),
  useOptionalAgentChatBridge: () => null,
  useAgentChatActions: () => null,
}));

vi.mock('@/shared/state/selectionStore.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof SelectionStoreModule>()),
  editorReplaceTimelineSelection: vi.fn(),
  activateTimelineClipData: vi.fn(),
  useCurrentShot: () => ({ currentShotId: null }),
}));

vi.mock('@/shared/hooks/mobile', () => ({
  useIsMobile: () => false,
  useIsTablet: () => false,
}));

vi.mock('@/shared/hooks/useUserUIState', () => ({
  useUserUIState: () => ({
    value: { shots: false, tasks: false, gens: true, editor: false },
    update: vi.fn(),
    isLoading: false,
  }),
}));

vi.mock('@/shared/hooks/shotCreation/useShotCreation', () => ({
  useShotCreation: () => ({ createShot: vi.fn() }),
}));

vi.mock('@/shared/components/MediaGallery/hooks/useContainerWidth', () => ({
  useContainerWidth: () => [{ current: null }, 640],
}));

vi.mock('@/shared/components/MediaGallery/utils', () => ({
  calculateGalleryLayout: () => ({ columns: 4, itemsPerPage: 8, gridColumnClasses: 'grid-cols-4' }),
}));

vi.mock('@/shared/state/dragOverlayStore', () => ({
  useIsDraggingFiles: () => false,
  setDragging: vi.fn(),
}));

vi.mock('@/features/gallery/hooks/useDropToGeneration', () => ({
  useDropToGeneration: () => vi.fn(),
}));

// The Runtime-backed media grid and the filter chrome: real DOM nodes stand in
// for them exactly as the gallery's own jsdom tests do.
vi.mock('@/features/gallery/components/GenerationsPane/components/GenerationsPaneGallery', () => ({
  GenerationsPaneGallery: () => <div data-testid="generations-gallery" />,
}));

vi.mock('@/features/gallery/components/GenerationsPane/components/GenerationsPaneControls', () => ({
  GenerationsPaneControls: () => <div data-testid="generations-controls" />,
}));

vi.mock('@/shared/components/modals/ImageGenerationModal', () => ({
  ImageGenerationModal: () => null,
}));

vi.mock('@/shared/components/dialogs/DeleteGenerationConfirmDialog', () => ({
  DeleteGenerationConfirmDialog: () => null,
}));

/* ---------------------------------------------------------------------------
 * The editor shell's peripheral integrations.
 * ------------------------------------------------------------------------- */

vi.mock('@/tools/video-editor/hooks/usePerfDiagnostics.ts', () => ({
  useRenderDiagnostic: vi.fn(),
  useEffectDiagnostic: () => () => {},
}));

vi.mock('@/tools/video-editor/lib/perf-diagnostics.ts', () => ({
  bootDiagnostics: vi.fn(),
  MemoryPressureDetector: { start: vi.fn(), stop: vi.fn() },
}));

vi.mock('@/tools/video-editor/hooks/useTimelineRealtime.ts', () => ({
  useTimelineRealtime: () => ({
    isOpen: false,
    setOpen: vi.fn(),
    keepLocalChanges: vi.fn(),
    discardAndReload: vi.fn(),
  }),
}));

vi.mock('@/tools/video-editor/components/CommandPalette/CommandPalette.tsx', () => ({
  CommandPalette: () => null,
}));

vi.mock('@/tools/video-editor/data-kinds/useDataLanes.ts', () => ({
  useDataLanes: () => null,
  useDataLanePlane: () => ({ data: null, resolved: true }),
}));

vi.mock('@/tools/video-editor/runtime/useVideoEditorRenderContext.ts', () => ({
  useVideoEditorSlotRenderers: () => ({}),
  useVideoEditorRenderContext: () => ({
    provider: {},
    timelineId: 'test-timeline',
    timelineName: 'Test Timeline',
    userId: 'user-1',
    extensions: {
      slots: {},
      dialogHost: { dialogs: [] },
      registry: { panels: [], inspectorSections: [] },
      outputFormats: [],
    },
    data: {},
    ops: {},
    chrome: {},
    playback: {},
  }),
  useVideoEditorAssetPanels: () => [],
  useVideoEditorDialogDescriptors: () => [],
  useVideoEditorPanelRegistry: () => ({ panels: [], inspectorSections: [] }),
  useResolvedVideoEditorPanelRegistry: () => ({
    assetPanels: [],
    inspectorSections: { all: [], beforeDefault: [], afterDefault: [] },
  }),
  useVideoEditorInspectorSections: () => [],
}));

vi.mock('@/tools/video-editor/components/PropertiesPanel/PropertiesPanel.tsx', () => ({
  PropertiesPanel: () => null,
}));

vi.mock('@/tools/video-editor/components/PropertiesPanel/VideoEditorAssetPanelSurface.tsx', () => ({
  VideoEditorAssetPanelSurface: () => null,
}));

vi.mock('@/integrations/runtime/RuntimeConnectionProvider.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeConnectionProviderModule>()),
  useRuntimeConnection: () => ({ isConnected: false, managedByPinokio: false }),
}));

/**
 * The host runtime the shell reads (`shellRootRef`, editability). The context
 * object and provider stay real; only these two reads are supplied, because the
 * app-level provider lives outside the editor shell.
 */
const runtime = vi.hoisted(() => ({ value: null as Record<string, unknown> | null }));

vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof VideoEditorRuntimeContextModule>()),
  useOptionalVideoEditorRuntime: () => runtime.value,
  useVideoEditorRuntime: () => {
    if (!runtime.value) throw new Error('useVideoEditorRuntime requires a runtime');
    return runtime.value;
  },
}));

// Imported after the mocks so the production modules pick them up.
import { TimelineEditorShellCore } from '@/tools/video-editor/components/TimelineEditorShellCore.tsx';
import { AstridVideoEditorShell } from '@/tools/video-editor/components/AstridVideoEditorShell.tsx';
import { GenerationsPane } from '@/features/gallery/components/GenerationsPane/GenerationsPane.tsx';
import { createTimelineStore, TimelineStoreProvider, type TimelineStoreApi } from '@/tools/video-editor/hooks/timelineStore.ts';
import { usePanelRegistry } from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';
import { useLayoutOperations } from '@/tools/video-editor/runtime/LayoutOperationsProvider.tsx';
import { useGalleryPaneHosted } from '@/shared/state/paneControlsHost.ts';
import { usePanesStoreApi } from '@/shared/state/panesStore.ts';
import { PANE_CONFIG } from '@/shared/config/panes.ts';
import { UI_Z_LAYERS } from '@/shared/lib/uiLayers.ts';
import {
  ASTRID_GALLERY,
  PANEL_BINDING_GALLERY,
  PANEL_GALLERY,
  PANEL_PREVIEW_MAIN,
  PANEL_PREVIEW_STAGE,
  type PanelSlotRegistryApi,
} from '@/tools/video-editor/runtime/panelSlotRegistry.ts';
import { PANEL_SIZE_CLASSES } from '@/tools/video-editor/runtime/panelAdaptiveSize.ts';
import type { LayoutOperations } from '@/tools/video-editor/runtime/layoutOperations.ts';

/* ---------------------------------------------------------------------------
 * Fixtures: a real document, so the real shell resolves its panels.
 * ------------------------------------------------------------------------- */

const timelineData = {
  output: { fps: 30, resolution: '1920x1080', file: 'output.mp4' },
  config: { pinnedShotGroups: [] },
  rows: [{ id: 'V1', actions: [{ id: 'clip-1', start: 0, end: 2, effectId: 'effect-clip-1' }] }],
  tracks: [{ id: 'V1', kind: 'visual' as const, label: 'V1' }],
  registry: { assets: {} },
  meta: { 'clip-1': { asset: 'asset-1', track: 'V1' } },
};

const resolvedConfig = {
  output: { fps: 30, resolution: '1920x1080' },
  clips: [{ id: 'clip-1', clipType: 'video', track: 'V1', assetEntry: { src: 'test.mp4', type: 'video/mp4', duration: 10 } }],
  tracks: [{ id: 'V1', kind: 'visual' as const, label: 'V1' }],
  registry: { assets: {} },
};

interface ShellProbe {
  registry: PanelSlotRegistryApi;
  operations: LayoutOperations;
  galleryPaneHosted: boolean;
}

/**
 * Reads the shell's own providers from inside them — the real registry and the
 * real layout operations the shell created, plus whether the shell has taken
 * over hosting the app shell's gallery pane.
 */
function ShellProbeReader({ onReady }: { onReady: (probe: ShellProbe) => void }): ReactNode {
  const registry = usePanelRegistry();
  const operations = useLayoutOperations();
  const galleryPaneHosted = useGalleryPaneHosted();
  useEffect(() => {
    onReady({ registry, operations, galleryPaneHosted });
  });
  return null;
}

/**
 * The app shell's own read of the gallery-host flag, exactly as `Layout.tsx`
 * takes it. Rendered in its own root so it survives the editor unmounting.
 */
function AppGalleryHostProbe(): ReactNode {
  const hosted = useGalleryPaneHosted();
  return <span data-testid="app-gallery-hosted" data-hosted={hosted ? 'true' : 'false'} />;
}

/** A real timeline store carrying a real document the shell can resolve. */
function createShellStore() {
  const store = createTimelineStore();
  const initial = store.getState();
  initial.syncDataSlice({
    ...initial.data,
    data: timelineData as never,
    resolvedConfig: resolvedConfig as never,
    dataRef: { current: timelineData as never },
  });
  initial.syncPlaybackSlice({ ...initial.playback, currentTime: 5 });
  // The mutation slice's real entries throw until the editor's own load path
  // syncs them; mutations are not the seam under test.
  initial.syncOpsSlice(Object.fromEntries(
    Object.entries(initial.ops).map(([name, value]) => [name, typeof value === 'function' ? vi.fn() : value]),
  ) as typeof initial.ops);
  return store;
}

type ShellProbeRef = { current: ShellProbe | null };

/**
 * The shell under test with the App's own gallery composition — `renderGallery`
 * supplies the hosted view, exactly as `AstridVideoEditorShell` does.
 */
function shellElement(
  store: TimelineStoreApi,
  probeRef: ShellProbeRef,
  options: { forceCondensed?: boolean } = {},
) {
  return (
    <TimelineStoreProvider store={store}>
      <TimelineEditorShellCore
        timelineId="test-timeline"
        forceCondensed={options.forceCondensed}
        renderTimeline={() => <div data-testid="timeline-region" />}
        renderPreviewOverlay={() => (
          <ShellProbeReader
            onReady={(probe) => {
              probeRef.current = probe;
            }}
          />
        )}
        renderGallery={() => <GenerationsPane hosted />}
      />
    </TimelineStoreProvider>
  );
}

function mountShell(options: { forceCondensed?: boolean } = {}) {
  const store = createShellStore();
  const probeRef: ShellProbeRef = { current: null };
  const view = render(shellElement(store, probeRef, options));

  if (!probeRef.current) throw new Error('the shell never mounted its panel registry provider');
  return { store, probe: probeRef.current as ShellProbe, view, probeRef };
}

/** The live gallery surface in the document — the real pane's own frame. */
function galleryFrame(): HTMLElement {
  const frame = document.querySelector<HTMLElement>('[data-testid="generations-pane"]');
  if (!frame) throw new Error('the gallery pane is not mounted');
  return frame;
}

beforeEach(() => {
  runtime.value = {
    userId: 'user-1',
    timelineId: 'test-timeline',
    timelineEditability: { check: () => ({ allowed: true }) },
    shellRootRef: { current: null },
  };
  usePanesStoreApi().setState({ isGenerationsPaneLocked: false, isGenerationsPaneOpen: false });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  runtime.value = null;
});

describe('LW-4 §3 — the Generation gallery through the shell panel contract', () => {
  it('mounts the real gallery as a panel of the shell, bound through its own gallery binding', () => {
    const { probe } = mountShell();

    // The panel exists in the shell's own registry, bound through `gallery` and
    // never through `preview`, so no host mistakes it for a player panel.
    expect(probe.registry.has(PANEL_GALLERY)).toBe(true);
    expect(probe.registry.bindingOf(PANEL_GALLERY)).toBe(PANEL_BINDING_GALLERY);
    expect(probe.registry.definitionFor(PANEL_GALLERY)?.componentId).toBe(ASTRID_GALLERY.componentId);
    expect(probe.registry.definitionFor(PANEL_GALLERY)?.constraints).toEqual({
      minWidth: 240,
      minHeight: 120,
      idealWidth: 640,
      idealHeight: 240,
    });
    expect(probe.registry.isHidden(PANEL_GALLERY)).toBe(false);

    // The real domain view is what rendered, and the registry's host node for it
    // is the node the shell attached to the layout.
    const frame = galleryFrame();
    expect(screen.getByTestId('generations-gallery')).toBeTruthy();
    const host = probe.registry.hostNode(PANEL_GALLERY);
    expect(host?.isConnected).toBe(true);
    expect(host?.contains(frame)).toBe(true);

    // Exactly one gallery in the app: the shell took the app shell's floating
    // mount over while it is on screen, so the pane is not drawn twice.
    expect(probe.galleryPaneHosted).toBe(true);
    expect(document.querySelectorAll('[data-testid="generations-pane"]')).toHaveLength(1);
  });

  it('is composed by the app’s editor shell, so the production path hosts the real gallery', () => {
    // Not a test-only argument: `AstridVideoEditorShell` is what the editor page
    // mounts, and the gallery panel body it composes is the real domain view.
    render(
      <TimelineStoreProvider store={createShellStore()}>
        <AstridVideoEditorShell mode="full" timelineId="test-timeline" />
      </TimelineStoreProvider>,
    );

    const frame = galleryFrame();
    expect(screen.getByTestId('generations-gallery')).toBeTruthy();
    expect(document.querySelectorAll('[data-testid="generations-pane"]')).toHaveLength(1);
    // Hosted by the editor's own panel machinery: the shell materialised a host
    // node for `gallery:main` and the live pane is inside it, not in a floating
    // app mount.
    const host = frame.closest('div[style*="display: contents"]');
    expect(host).not.toBeNull();
    expect(host?.parentElement).not.toBe(document.body);

    // …and the pane keeps the app's one bottom-pane geometry: hosting moves its
    // lifecycle into the shell, not its place on the screen.
    expect(frame.className).toContain('fixed');
    expect(frame.className).toContain('bottom-0');
    expect(frame.className).not.toContain('absolute');
    expect(frame.style.height).not.toBe('');
  });

  it('keeps the pane’s own bottom tab reachable inside the hit-transparent gallery region', () => {
    mountShell();

    // The gallery region is hit-transparent so an empty region never swallows a
    // click meant for the timeline behind it; `pointer-events` inherits through
    // the region and its `display: contents` host node, so anything inside that
    // is meant to be used has to opt back in.
    const region = document.querySelector<HTMLElement>('[data-panel-region="gallery"]');
    expect(region).not.toBeNull();
    expect(region?.className).toContain('pointer-events-none');

    // The gallery pane's entry point — the bottom tab — is the only control the
    // pane puts in that region, and it is the sole way to open the gallery from
    // the shell. Without its own `pointer-events-auto` it inherits `none` and
    // never sees a hover or a click.
    const tab = region?.querySelector<HTMLElement>('[data-pane-control]') ?? null;
    expect(tab).not.toBeNull();
    expect(tab?.dataset.paneControlSide).toBe('bottom');
    expect(tab?.closest('.pointer-events-auto')).not.toBeNull();
    expect(tab?.closest('.pointer-events-auto')).toBe(tab);
  });

  it('draws the hosted gallery with the app pane geometry, not inside the timeline’s box', () => {
    const { probe } = mountShell();
    const frame = galleryFrame();
    const box = probe.registry.hostNode(PANEL_GALLERY)?.parentElement ?? null;

    // The shell's mount point is a real, positioned, hit-transparent box (the
    // gallery's drop region), and the pane is hosted inside it for its lifecycle.
    expect(box).not.toBeNull();
    expect(box?.className).toContain('absolute');
    expect(box?.className).not.toContain('contents');
    expect(box?.contains(frame)).toBe(true);

    // The surface is the app pane's own: fixed to the viewport bottom, as tall as
    // the strip `LayoutMainContent` reserves for an open or locked gallery
    // (`effectiveGenerationsPaneHeight`), and in the app's pane z-layer. A frame
    // that filled the mount box instead sat under the timeline's own z-layers,
    // left that reserved strip empty, and moved its tab away from itself.
    const { effectiveGenerationsPaneHeight } = usePanesStoreApi().getState();
    expect(frame.className).toContain('fixed');
    expect(frame.className).toContain('bottom-0');
    expect(frame.className).not.toContain('inset-0');
    expect(frame.style.height).toBe(`${effectiveGenerationsPaneHeight}px`);
    expect(frame.style.zIndex).toBe(String(UI_Z_LAYERS.GENERATIONS_PANE));

    // RS1.2 — the mount region is still classified against the panel's own
    // declared constraints and carries the class it resolved to.
    expect(PANEL_SIZE_CLASSES).toContain(probe.registry.sizeClassOf(PANEL_GALLERY));
    expect(box?.getAttribute('data-panel-size-class')).toBe(probe.registry.sizeClassOf(PANEL_GALLERY));
  });

  it('paints the open gallery above every layer the timeline draws', () => {
    mountShell();
    const frame = galleryFrame();

    // The timeline's own layers reach `z-40` (its label column and legend). The
    // gallery sits in a later sibling with no stacking context of its own, so it
    // only covers the tracks and ruler if its own layer is above all of them.
    const TIMELINE_TOP_LAYER = 40;
    expect(Number(frame.style.zIndex)).toBeGreaterThan(TIMELINE_TOP_LAYER);

    // Closed, it is parked below the viewport edge (never over the timeline), and
    // open it is in place.
    expect(frame.className).toContain('translate-y-full');
    act(() => {
      usePanesStoreApi().setState({ isGenerationsPaneLocked: true });
    });
    expect(frame.className).toContain('translate-y-0');
    expect(frame.className).not.toContain('translate-y-full');
  });

  it('keeps the pane’s tab on the pane’s own top edge, so the pane and its tab share one coordinate system', () => {
    mountShell();
    const frame = galleryFrame();
    const { effectiveGenerationsPaneHeight: height } = usePanesStoreApi().getState();
    const tab = document.querySelector<HTMLElement>('[data-pane-control][data-pane-control-side="bottom"]');
    expect(tab).not.toBeNull();

    // Closed, the tab rests at the viewport's bottom edge, under the parked pane.
    expect(tab?.style.position).toBe('fixed');
    expect(tab?.style.transform).not.toContain('translateY(-');

    // Locked, the pane is `height` tall at the bottom and the tab rides its top
    // edge: the same `height` the strip, the frame and the tab all read.
    act(() => {
      usePanesStoreApi().setState({ isGenerationsPaneLocked: true });
    });
    expect(frame.style.height).toBe(`${height}px`);
    expect(tab?.style.position).toBe('fixed');
    expect(tab?.style.transform).toContain(`translateY(${-(height - 44)}px)`);
    expect(screen.getByRole('button', { name: 'Unlock pane' })).toBeTruthy();
  });

  describe('opening the unlocked gallery from its tab', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const isOpen = () => galleryFrame().className.includes('translate-y-0');

    it('stays open when the tab slides away from the pointer and the pointer lands on the pane', () => {
      mountShell();
      const tab = document.querySelector<HTMLElement>('[data-pane-control][data-pane-control-side="bottom"]')!;
      expect(isOpen()).toBe(false);

      // The tab is hover-expanded, then clicked: `Open Gallery`.
      fireEvent.mouseEnter(tab);
      fireEvent.pointerUp(screen.getByRole('button', { name: 'Open Gallery' }));
      expect(isOpen()).toBe(true);

      // Opening slides the tab up onto the pane's edge, away from a pointer that
      // was resting at the bottom, so the tab sees `mouseleave`…
      fireEvent.mouseLeave(tab);
      // …and the pane has slid under that pointer: it sees `mouseenter` before
      // the hover grace expires, exactly as the Tasks pane does on the right.
      fireEvent.mouseEnter(galleryFrame());
      act(() => {
        vi.advanceTimersByTime(PANE_CONFIG.timing.HOVER_DELAY + PANE_CONFIG.timing.ANIMATION_DURATION + 50);
      });
      expect(isOpen()).toBe(true);
    });

    it('closes only after the pointer has left both the tab and the pane', () => {
      mountShell();
      const tab = document.querySelector<HTMLElement>('[data-pane-control][data-pane-control-side="bottom"]')!;
      fireEvent.mouseEnter(tab);
      fireEvent.pointerUp(screen.getByRole('button', { name: 'Open Gallery' }));
      fireEvent.mouseEnter(galleryFrame());
      act(() => {
        vi.advanceTimersByTime(PANE_CONFIG.timing.ANIMATION_DURATION + 50);
      });
      expect(isOpen()).toBe(true);

      fireEvent.mouseLeave(galleryFrame());
      act(() => {
        vi.advanceTimersByTime(PANE_CONFIG.timing.HOVER_DELAY + 50);
      });
      expect(isOpen()).toBe(false);
    });
  });

  it('keeps the hosted gallery, its live DOM state and its box through hide/show and a branch change', () => {
    const { store, probe, probeRef, view } = mountShell();
    act(() => {
      usePanesStoreApi().setState({ isGenerationsPaneLocked: true });
    });
    const frame = galleryFrame();
    const box = probe.registry.hostNode(PANEL_GALLERY)?.parentElement ?? null;
    // Scroll position, focus and selection all live in the node the panel hosts,
    // so keeping that node is what keeps them.
    frame.scrollTop = 120;
    expect(frame.className).toContain('translate-y-0');

    act(() => {
      probe.registry.setLifecycle(PANEL_GALLERY, 'hidden');
    });
    expect(galleryFrame()).toBe(frame);
    expect(galleryFrame().scrollTop).toBe(120);
    expect(frame.closest('[hidden]')).not.toBeNull();

    act(() => {
      probe.registry.show(PANEL_GALLERY);
    });
    expect(galleryFrame()).toBe(frame);
    expect(galleryFrame().scrollTop).toBe(120);

    // A layout-branch change re-parents the same node through the registry's one
    // movement primitive: a different mount box, the same live gallery inside it.
    view.rerender(shellElement(store, probeRef, { forceCondensed: true }));
    expect(galleryFrame()).toBe(frame);
    expect(galleryFrame().scrollTop).toBe(120);
    const nextBox = probe.registry.hostNode(PANEL_GALLERY)?.parentElement ?? null;
    expect(nextBox).not.toBe(box);
    expect(nextBox?.className).toContain('absolute');
    expect(nextBox?.className).not.toContain('contents');
    expect(nextBox?.contains(frame)).toBe(true);
    expect(frame.className).toContain('fixed');
  });

  it('keeps the gallery instance and its state across a move', () => {
    const { probe } = mountShell();

    // A real store write opens the gallery: this is the pane's own state, not a
    // panel-contract stand-in.
    act(() => {
      usePanesStoreApi().setState({ isGenerationsPaneLocked: true });
    });
    const frame = galleryFrame();
    expect(frame.className).toContain('translate-y-0');
    const instance = probe.registry.instanceOf(PANEL_GALLERY);
    const host = probe.registry.hostNode(PANEL_GALLERY);

    act(() => {
      probe.operations.run({ kind: 'move', panelId: PANEL_GALLERY, before: PANEL_PREVIEW_STAGE });
    });

    // Placement changed…
    expect(probe.registry.panelIds().indexOf(PANEL_GALLERY))
      .toBeLessThan(probe.registry.panelIds().indexOf(PANEL_PREVIEW_STAGE));
    // …and nothing else did: same instance, same host node, same mounted DOM
    // subtree, still open.
    expect(probe.registry.instanceOf(PANEL_GALLERY)).toBe(instance);
    expect(probe.registry.hostNode(PANEL_GALLERY)).toBe(host);
    expect(galleryFrame()).toBe(frame);
    expect(frame.isConnected).toBe(true);
    expect(frame.className).toContain('translate-y-0');
    expect(screen.getAllByTestId('generations-gallery')).toHaveLength(1);
  });

  it('keeps the live instance while hidden and destroys it when removed, then hosts it again', () => {
    const { probe, probeRef } = mountShell();
    const frame = galleryFrame();
    const instance = probe.registry.instanceOf(PANEL_GALLERY);
    const host = probe.registry.hostNode(PANEL_GALLERY);

    // `hidden` — the instance, its host node and its DOM subtree stay live; only
    // display is suppressed.
    act(() => {
      probe.registry.setLifecycle(PANEL_GALLERY, 'hidden');
    });
    expect(probe.registry.isHidden(PANEL_GALLERY)).toBe(true);
    expect(probe.registry.lifecycleOf(PANEL_GALLERY)).toBe('hidden');
    expect(probe.registry.instanceOf(PANEL_GALLERY)).toBe(instance);
    expect(galleryFrame()).toBe(frame);
    expect(frame.isConnected).toBe(true);
    expect(frame.closest('[hidden]')).not.toBeNull();

    // `show` — one step, same instance, displayed again.
    act(() => {
      probe.registry.show(PANEL_GALLERY);
    });
    expect(probe.registry.isHidden(PANEL_GALLERY)).toBe(false);
    expect(probe.registry.instanceOf(PANEL_GALLERY)).toBe(instance);
    expect(galleryFrame()).toBe(frame);
    expect(frame.closest('[hidden]')).toBeNull();

    // Full Screen hides the gallery like any sibling panel and its exit returns
    // it, still the same live instance.
    act(() => {
      probe.operations.run({ kind: 'full-screen', panelId: PANEL_PREVIEW_MAIN });
    });
    expect(probe.registry.isHidden(PANEL_GALLERY)).toBe(true);
    expect(probe.registry.instanceOf(PANEL_GALLERY)).toBe(instance);
    act(() => {
      probe.operations.run({ kind: 'exit-full-screen' });
    });
    expect(probe.registry.isHidden(PANEL_GALLERY)).toBe(false);
    expect(galleryFrame()).toBe(frame);

    // `removed` — the instance is destroyed and the real gallery unmounts.
    act(() => {
      probe.registry.setLifecycle(PANEL_GALLERY, 'removed');
    });
    expect(probe.registry.has(PANEL_GALLERY)).toBe(false);
    expect(probe.registry.lifecycleOf(PANEL_GALLERY)).toBe('removed');
    expect(probe.registry.instanceOf(PANEL_GALLERY)).toBeNull();
    expect(document.querySelector('[data-testid="generations-pane"]')).toBeNull();

    // …and the app shell's floating mount comes back with it: the takeover lasts
    // exactly as long as this registry holds the panel, so `Layout` draws exactly
    // one gallery again instead of the page being left with none.
    expect(probeRef.current?.galleryPaneHosted).toBe(false);

    // Hosting it again is a fresh live panel: the removed instance's host node
    // and DOM subtree are gone, and re-registering under the same id still means
    // the same binding (the panel id is the instance identity).
    act(() => {
      probe.registry.register(PANEL_GALLERY, {
        componentId: ASTRID_GALLERY.componentId,
        version: ASTRID_GALLERY.version,
        binding: PANEL_BINDING_GALLERY,
      });
    });
    expect(probe.registry.has(PANEL_GALLERY)).toBe(true);
    // Hosting it takes the floating mount over again: one gallery, never two.
    expect(probeRef.current?.galleryPaneHosted).toBe(true);
    expect(document.querySelectorAll('[data-testid="generations-pane"]')).toHaveLength(1);
    expect(probe.registry.bindingOf(PANEL_GALLERY)).toBe(PANEL_BINDING_GALLERY);
    expect(probe.registry.hostNode(PANEL_GALLERY)).not.toBe(host);
    expect(galleryFrame()).not.toBe(frame);
    expect(probe.registry.instanceOf(PANEL_GALLERY)).not.toBeNull();
  });

  it('releases the app shell’s gallery mount when the editor unmounts', () => {
    // The app shell's own read of the flag, in its own root: it outlives the
    // editor, exactly as `Layout` does.
    const appRead = render(<AppGalleryHostProbe />);
    const { probe, view } = mountShell();
    expect(probe.galleryPaneHosted).toBe(true);
    expect(appRead.getByTestId('app-gallery-hosted').dataset.hosted).toBe('true');

    view.unmount();

    // The floating placement owns the gallery again: the shell's takeover is
    // scoped to the shell being on screen, so the app draws one gallery.
    expect(appRead.getByTestId('app-gallery-hosted').dataset.hosted).toBe('false');
    expect(document.querySelector('[data-testid="generations-pane"]')).toBeNull();
  });
});
