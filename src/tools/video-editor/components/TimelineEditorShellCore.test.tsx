import { COARSE_TOUCH_TARGET } from '@/shared/components/ui/contracts/touchTarget.ts';
import { ClipInspectorActions } from './PropertiesPanel/ClipInspectorActions.tsx';
import { useKeyboardShortcuts } from '@/tools/video-editor/hooks/useKeyboardShortcuts.ts';
// @vitest-environment jsdom
import { setRecoveryCardShowing } from '@/integrations/runtime/recoveryCard.ts';
import { MISSING_TIMELINE_COPY } from '@/tools/video-editor/commands/localSaveSession.ts';
import { fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { act } from 'react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import type { VideoEditorRenderContext } from '@/tools/video-editor/runtime/extensionSurface';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import type * as KeyboardShortcutsModule from '@/tools/video-editor/hooks/useKeyboardShortcuts.ts';
import { PANEL_PREVIEW_MAIN, type PanelSlotRegistryApi } from '@/tools/video-editor/runtime/panelSlotRegistry.ts';
import type * as PanelRegistryModule from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';
import type * as ReactModule from 'react';

// ---------------------------------------------------------------------------
// Mutable slot renderer registry for fine-grained test control
// ---------------------------------------------------------------------------

type SlotRendererFn = (context: VideoEditorRenderContext) => ReactNode;

let __slotRenderers: Partial<Record<string, SlotRendererFn>> = {};
const __startRender = vi.fn();

function __setSlotRenderers(renderers: Partial<Record<string, SlotRendererFn>>) {
  __slotRenderers = { ...renderers };
}

function __clearSlotRenderers() {
  __slotRenderers = {};
}

/** Device class reported by the mocked timeline store; drives the shell layout branch. */
let __deviceClass: 'desktop' | 'tablet' | 'phone' = 'desktop';
let __selectedTrackId: string | null = null;
let __selectedDataItems: readonly { laneId: string; itemId: string }[] = [];
let __selectedClipIds = new Set<string>();
let __useActualTargetEquality = false;
let __editorPreferences: Record<string, any> = {
  selectedRightPanelId: 'host:properties',
  rightPanelLayoutSlotsByPanelId: {},
  showDataLanes: false,
};
/** Per-test overrides merged into the mocked chrome slice. */
let __chromeOverrides: Record<string, unknown> = {};
let __agentActions: { isAgentWorking: boolean } | null = null;
let __editorDataOverrides: Record<string, unknown> = {};
let __conflictDialog: Record<string, unknown> = {};
/** Interaction mode reported by the mocked timeline store. */
let __interactionMode: 'browse' | 'select' | 'move' | 'trim' | 'precision' = 'browse';
const __seek = vi.fn();
const __getCurrentTime = vi.fn(() => 0);
const __togglePlayPause = vi.fn();
const __toggleFullscreen = vi.fn();
const __playerMount = vi.fn();
const __playerUnmount = vi.fn();
/**
 * The recording player handle: every transport command the shell sends lands
 * here. The mounted player attaches it to the ref the real panel registry hands
 * out for `preview:main`, so a test can dispatch a real key and see whether the
 * mounted player was reached.
 */
const __playerHandle: PreviewHandle = {
  seek: __seek,
  play: vi.fn(),
  pause: vi.fn(),
  togglePlayPause: __togglePlayPause,
  toggleFullscreen: __toggleFullscreen,
  getCurrentTime: __getCurrentTime,
  isPlaying: false,
};
/**
 * RS1.9 — the inspector fixture's own mount count. The panel is hosted at shell
 * scope, so no layout switch may ever unmount it (and discard a draft).
 */
const __inspectorPanelProbe = { mounts: 0, unmounts: 0 };
/** That registry-backed ref: populated on mount, cleared when the player unmounts. */
const __previewRef: { current: PreviewHandle | null } = { current: null };
let __playback = {
  currentTime: 0,
  previewRef: __previewRef,
  // The store keeps `focusedPanelId` at the top level (Plan 24 `RS1.7`); this
  // slice mirrors it and the seek bridge reads the top-level field.
  focusedPanelId: PANEL_PREVIEW_MAIN as string | null,
  formatTime: (time: number) => `${time.toFixed(1)}s`,
};

/**
 * The shell's declared playable panel (Plan 24 `R1.13`), the top-level store
 * field `resolvePlayablePanelId` falls back to before the artist has clicked
 * anything. `preview:main` is what the shell registers here.
 */
let __playablePanelId: string | null = PANEL_PREVIEW_MAIN;
const __playbackListeners = new Set<() => void>();
/** The bridge publishes its registry-backed seek resolver here (Plan 24 RS1.5). */
let __focusedPreviewResolver: (() => PreviewHandle | null) | null = null;
function __setPlaybackTime(currentTime: number) {
  __playback = { ...__playback, currentTime };
  // Plan 24 `R1.17` — the shared clock IS the focused player's own position, so a
  // relative seek reads the player, not this faked store echo. Mirror the fake
  // onto the player's clock exactly as real frame reports would.
  __getCurrentTime.mockReturnValue(currentTime);
  __playbackListeners.forEach((listener) => listener());
}

/**
 * The provider store the shell's own readers resolve: the seek bridge
 * (`RS1.5`/`R1.13`), the panel hosts and the layout operations all read it
 * through the safe reader. One stable object, so an effect that lists it as a
 * dependency does not re-run on every render, whose `getState()` reports the
 * live module-level fixtures above.
 */
const __storeApi = {
  getState: () => ({
    playback: __playback,
    // Plan 24 `RS1.7` — the store owns focus at the top level (the seek bridge
    // reads `getState().focusedPanelId`); `playback.focusedPanelId` is only the
    // mirror slice.
    focusedPanelId: __playback.focusedPanelId,
    setFocusedPanelId: (panelId: string | null) => {
      __playback = { ...__playback, focusedPanelId: panelId };
    },
    // Plan 24 `R1.13` — the shell's declared playable panel, published by the
    // bridge and read back through `resolvePlayablePanelId`.
    playablePanelId: __playablePanelId,
    setPlayablePanelId: (panelId: string | null) => {
      __playablePanelId = panelId;
    },
    focusedPreviewResolver: __focusedPreviewResolver,
    setFocusedPreviewResolver: (resolve: (() => PreviewHandle | null) | null) => {
      __focusedPreviewResolver = resolve;
    },
  }),
};

/** Stable op spies, so tests can assert what a rendered control actually calls. */
const __editorOps = {
  applyEdit: vi.fn(),
  handleDeleteClips: vi.fn(),
  moveSelectedClipsToTrack: vi.fn(),
  handleToggleMuteClips: vi.fn(),
  handleSplitSelectedClip: vi.fn(),
  clearSelection: vi.fn(),
  setInspectorTarget: vi.fn(),
  setContextTarget: vi.fn(),
  setInteractionMode: vi.fn(),
  setSelectedRightPanelId: vi.fn(),
  setRightPanelLayoutSlot: vi.fn(),
  setShowDataLanes: vi.fn(),
};

// ---------------------------------------------------------------------------
// Mock dependencies
// ---------------------------------------------------------------------------

const __liveInspectorTarget = { value: { kind: 'timeline' as const } };

vi.mock('@/tools/video-editor/hooks/timelineStore.ts', async () => {
  const React = await vi.importActual<typeof import('react')>('react');
  return ({
    useTimelineEditorData: () => ({
      dataRef: { current: null },
      data: null,
      selectedClipIds: __selectedClipIds,
      selectedDataItems: __selectedDataItems,
      selectedTrackId: __selectedTrackId,
      preferences: __editorPreferences,
      resolvedConfig: null,
      deviceClass: __deviceClass,
      interactionMode: __interactionMode,
      gestureOwner: null,
      // Live store value; tests mutate `__liveInspectorTarget.value` to prove
      // the shell's snap-back guard (groken LIVE-1).
      get inspectorTarget() {
        return __liveInspectorTarget.value;
      },
      ...__editorDataOverrides,
    }),
    useTimelineEditorOps: () => __editorOps,
    useTimelineChromeContext: () => ({
      saveStatus: 'saved' as const,
      isConflictExhausted: false,
      retrySaveAfterConflict: vi.fn(),
      reloadFromServer: vi.fn(),
      recoveryDraft: null,
      retryRecoveredDraft: vi.fn(),
      discardRecoveredDraft: vi.fn(),
      undo: vi.fn(),
      redo: vi.fn(),
      canUndo: false,
      canRedo: false,
      checkpoints: [],
      jumpToCheckpoint: vi.fn(),
      createManualCheckpoint: vi.fn(),
      timelineName: 'Test Timeline',
      setScaleWidth: vi.fn(),
      startRender: __startRender,
      renderStatus: 'idle' as const,
      renderProgress: null,
      renderResultUrl: null,
      renderResultFilename: null,
      renderDirty: false,
      loadError: null,
      retryLoad: vi.fn(),
      retryPendingSave: vi.fn(),
      preserveTimelineDraftForReload: vi.fn(async () => undefined),
      isTimelineDraftDurableForReload: () => false,
      ...__chromeOverrides,
    }),
    useTimelinePlaybackSelector: (selector: (playback: typeof __playback) => unknown) => {
      return React.useSyncExternalStore(
        (listener: () => void) => {
          __playbackListeners.add(listener);
          return () => __playbackListeners.delete(listener);
        },
        () => selector(__playback),
        () => selector(__playback),
      );
    },
    useTimelineStoreApi: () => __storeApi,
    // The shell mounts a real `TimelineStoreProvider`, so its readers resolve
    // the store above; a consumer that reads it through the safe reader (the
    // seek bridge, the panel hosts, the layout operations) must find it.
    useTimelineStoreApiSafe: () => __storeApi,
    useProposalRuntimeFromStoreSafe: () => null,
    useProposalImportDiagnosticsFromStoreSafe: () => null,
    // The safe reader applies the selector to a stand-in state carrying the two
    // slices the focused-handle hook reads (the store API above supplies the
    // rest), and keeps its documented null contract for every other slice.
    // Focus *resolution* is not mocked: the real hook still resolves the panel
    // through the shell's own registry, which is the path this file exists to
    // exercise.
    resolvePlayablePanelId: (state: {
      focusedPanelId: string | null;
      playablePanelId: string | null;
    }) => state.focusedPanelId ?? state.playablePanelId,
    useSafeTimelineStoreValue: (selector: (state: {
      focusedPanelId: string | null;
      playablePanelId: string | null;
    }) => unknown) =>
      selector({
        focusedPanelId: __playback.focusedPanelId,
        playablePanelId: __playablePanelId,
      }) ?? null,
    // RS1.6 proof mounts the real `TimelineCanvas` inside the shell, so the two
    // store readers the canvas owns must resolve here too. Mutable adapters keep
    // the shapes the canvas reads; nothing about the shell's path changes.
    useTimelineMutableAdapters: () => ({
      dataRef: { current: null },
      previewRef: { current: null },
      pendingOpsRef: { current: 0 },
      interactionStateRef: { current: { drag: false, resize: false } },
      selectedClipIdsRef: { current: new Set<string>() },
      additiveSelectionRef: { current: false },
      ops: __editorOps,
    }),
    useTimelineMutableAdaptersSafe: () => ({
      dataRef: { current: null },
      previewRef: { current: null },
      pendingOpsRef: { current: 0 },
      interactionStateRef: { current: { drag: false, resize: false } },
      selectedClipIdsRef: { current: new Set<string>() },
      additiveSelectionRef: { current: false },
      ops: __editorOps,
    }),
    useTimelineEditorOpsSafe: () => __editorOps,
    useTimelineEditorDataSafe: () => ({
      selectedDataItems: [],
      selectedClipIds: new Set<string>(),
      data: null,
      preferences: __editorPreferences,
    }),
  });
});

// LW-2 §2: the shell resolves whole-player commands through the focused panel,
// not the store singleton. The real `useFocusedPreviewHandle` is deliberately
// NOT mocked here — the mounted player attaches `__playerHandle` to the ref the
// shell's own registry hands out for `PANEL_PREVIEW_MAIN`.

// AppHeader sits inside the real shell in these tests, but its Runtime
// connection state belongs to the app-level provider and is outside this
// shell harness. Keep that hook stable while retaining the actual header and
// editor shell behavior under test.
vi.mock('@/integrations/runtime/RuntimeConnectionProvider.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/integrations/runtime/RuntimeConnectionProvider.tsx')>()),
  useRuntimeConnection: () => ({ isConnected: false, managedByPinokio: false }),
}));

vi.mock('@/tools/video-editor/components/ProposalPanel/ProposalPanel.tsx', () => ({
  ProposalPanel: ({ proposalRuntime, proposalImportDiagnostics }: any) =>
    proposalRuntime
      ? <div data-testid="proposal-panel">ProposalPanel</div>
      : null,
}));

// A pass-through spy, not a stub: the real hook still registers its window
// listener, so a dispatched key travels the whole path to the mounted player,
// while tests that inspect the bound options keep reading them from `mock.calls`.
vi.mock('@/tools/video-editor/hooks/useKeyboardShortcuts.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof KeyboardShortcutsModule>();
  return { ...actual, useKeyboardShortcuts: vi.fn(actual.useKeyboardShortcuts) };
});

vi.mock('@/tools/video-editor/hooks/useTimelineRealtime.ts', () => ({
  useTimelineRealtime: () => ({
    isOpen: false,
    setOpen: vi.fn(),
    keepLocalChanges: vi.fn(),
    discardAndReload: vi.fn(),
    ...__conflictDialog,
  }),
}));

vi.mock('@/tools/video-editor/hooks/usePerfDiagnostics.ts', () => ({
  useRenderDiagnostic: vi.fn(),
}));

vi.mock('@/tools/video-editor/components/CommandPalette/CommandPalette.tsx', () => ({
  CommandPalette: ({ open }: { open: boolean }) =>
    open ? <div data-testid="command-palette">Command Palette</div> : null,
}));

vi.mock('@/tools/video-editor/lib/perf-diagnostics.ts', () => ({
  bootDiagnostics: vi.fn(),
  MemoryPressureDetector: { start: vi.fn(), stop: vi.fn() },
}));

let __exportExtensions: any = { slots: {}, dialogHost: { dialogs: [] }, registry: { panels: [], inspectorSections: [] }, outputFormats: [] };
let __assetPanels: any[] = [];

function __setExportExtensions(extensions: any) {
  __exportExtensions = {
    slots: {},
    dialogHost: { dialogs: [] },
    registry: { panels: [], inspectorSections: [] },
    outputFormats: [],
    ...extensions,
  };
}

function __clearExportExtensions() {
  __exportExtensions = { slots: {}, dialogHost: { dialogs: [] }, registry: { panels: [], inspectorSections: [] }, outputFormats: [] };
  __assetPanels = [];
}

vi.mock('@/tools/video-editor/runtime/useVideoEditorRenderContext.ts', () => ({
  useVideoEditorSlotRenderers: () => __slotRenderers,
  useVideoEditorRenderContext: () => ({
    provider: {} as any,
    timelineId: 'test-timeline',
    timelineName: 'Test Timeline',
    userId: 'user-1',
    extensions: __exportExtensions,
    data: {} as any,
    ops: {} as any,
    chrome: {} as any,
    playback: {} as any,
  }),
  useVideoEditorAssetPanels: () => __assetPanels,
  useVideoEditorDialogDescriptors: () => [],
  useVideoEditorPanelRegistry: () => ({ panels: [], inspectorSections: [] }),
  useResolvedVideoEditorPanelRegistry: () => ({
    assetPanels: [],
    inspectorSections: { all: [], beforeDefault: [], afterDefault: [] },
  }),
  useVideoEditorInspectorSections: () => [],
}));

vi.mock('@/tools/video-editor/components/PreviewPanel/PreviewPanel.tsx', () => ({
  /**
   * RS1.9 — the complete preview panel fixture. Like the real `PreviewPanel` it
   * renders the panel's own surface mount point (and its RS1.10 hide), so the
   * player the shell hosts is placed *inside the panel* instead of by the layout
   * branch that used to draw it.
   */
  PreviewPanel: ({ surface }: { surface?: { slotRef?: (node: HTMLDivElement | null) => void; hidden?: boolean } }) => (
    <div data-testid="preview-panel">
      Preview
      <div
        ref={surface?.slotRef}
        data-testid="video-editor-preview-surface"
        hidden={surface?.hidden === true}
        style={surface?.hidden === true ? { display: 'none' } : undefined}
      />
    </div>
  ),
  default: () => <div data-testid="preview-panel">Preview</div>,
}));

vi.mock('@/tools/video-editor/components/PreviewPanel/useVideoEditorPreviewSurface.tsx', async () => {
  const React = await vi.importActual<typeof ReactModule>('react');
  const { useOptionalPanelRegistry, usePanelSlotFrom } = await vi.importActual<PanelRegistryModule>(
    '@/tools/video-editor/runtime/PanelRegistryProvider.tsx',
  );
  const { DemoPreviewCaptureContext } = await vi.importActual<
    typeof import('@/tools/video-editor/components/PreviewPanel/demoCaptureContext.ts')
  >('@/tools/video-editor/components/PreviewPanel/demoCaptureContext.ts');
  /**
   * The mounted player, standing in for `<RemotionPreview>`: it attaches the
   * recording handle to the ref the *real* registry hands out for its own
   * panel, which is exactly the ref `useFocusedPreviewHandle` resolves.
   */
  function Player({ previewRef }: { previewRef?: { current: PreviewHandle | null } | null }) {
    const [playing, setPlaying] = React.useState(false);
    const captureSlot = React.useContext(DemoPreviewCaptureContext);
    React.useEffect(() => {
      if (!previewRef) return undefined;
      previewRef.current = __playerHandle;
      __playerMount();
      // RS1.6 — mirror `<RemotionPreview>`'s demo-capture contract: the visible
      // player publishes ITS OWN registry ref to the shared capture slot. A
      // second, unattachable preview host (the pre-fix `timeline:main`) would
      // overwrite this slot with a player nobody is watching.
      if (captureSlot) captureSlot.current = { previewRef, observe: () => null, flush: () => false };
      return () => {
        previewRef.current = null;
        if (captureSlot && captureSlot.current?.previewRef === previewRef) captureSlot.current = null;
        __playerUnmount();
      };
    }, [previewRef, captureSlot]);
    return <div data-testid="preview-portal" data-playing={String(playing)} onClick={() => setPlaying(!playing)}>Preview portal</div>;
  }
  // The shell now reads layout metadata (no portal) while `PreviewPanelHost`
  // renders the portal; both come from this module. Setup-only restatement of
  // the LW-2 seam — no assertion's meaning changes (orchestrator ruling).
  return {
    useVideoEditorPreviewSurface: ({ panelId = PANEL_PREVIEW_MAIN }: { panelId?: string } = {}) => {
      const slot = usePanelSlotFrom(useOptionalPanelRegistry(), panelId);
      return { slotRef: { current: null }, portal: <Player previewRef={slot?.previewRef} /> };
    },
    // RS1.16 — resolve the *real* registry slot, exactly as the production hook
    // does, so the shell's layout metadata (slotRef, hidden, previewRef) is the
    // provider boundary under test, not a hardcoded handle. The shell passes its
    // own registry explicitly (RS1.4: context cannot flow up to its own call).
    usePreviewPanelMetadata: ({ panelId = PANEL_PREVIEW_MAIN, registry }: { panelId?: string; registry?: PanelSlotRegistryApi | null } = {}) => {
      const contextRegistry = useOptionalPanelRegistry();
      const slot = usePanelSlotFrom(registry ?? contextRegistry, panelId);
      if (!slot) {
        throw new Error('usePreviewPanelMetadata needs a PanelRegistryProvider or an explicit registry.');
      }
      return {
        panelId,
        slotRef: slot.slotRef,
        portal: null,
        hasConfig: false,
        lifecycle: slot.lifecycle,
        hidden: slot.hidden,
        previewRef: slot.previewRef,
        playerContainerRef: slot.playerContainerRef,
      };
    },
  };
});

vi.mock('@/tools/video-editor/components/PropertiesPanel/PropertiesPanel.tsx', async () => {
  const React = await vi.importActual<typeof ReactModule>('react');
  /**
   * RS1.9 — the inspector fixture: an in-progress draft and its own mount count.
   * The panel is hosted at shell scope, so no layout switch may unmount it; if
   * one did, the draft field would be recreated (losing the typed text) and the
   * counters would move.
   */
  function InspectablePropertiesPanel({ visible = true }: { visible?: boolean }) {
    React.useEffect(() => {
      __inspectorPanelProbe.mounts += 1;
      return () => {
        __inspectorPanelProbe.unmounts += 1;
      };
    }, []);
    return (
      <div data-testid="properties-panel" data-visible={String(visible)}>Properties
        <input data-testid="inspector-draft" defaultValue="draft" />
        {__deviceClass !== 'desktop' && __selectedClipIds.size === 1 && <ClipInspectorActions
          muted={false} canMoveTrack canSplit canToggleMute setActiveTab={() => {}}
          onSetInteractionMode={__editorOps.setInteractionMode} onMoveTrackUp={() => {}} onMoveTrackDown={() => {}}
          onSplitAtPlayhead={__editorOps.handleSplitSelectedClip} onToggleMute={() => {}}
        />}
      </div>
    );
  }
  return { PropertiesPanel: InspectablePropertiesPanel };
});

vi.mock('@/tools/video-editor/components/PropertiesPanel/VideoEditorAssetPanelSurface.tsx', () => ({
  VideoEditorAssetPanelSurface: ({ activePanelKey }: { activePanelKey?: string | null }) =>
    activePanelKey ? <div data-testid="asset-panel-surface">Asset Panel</div> : null,
}));

/** When true the mocked timeline throws during render, standing in for one
 *  malformed clip taking `ClipAction`/`TrackListRenderer` down. */
let __timelineThrows = false;

vi.mock('@/tools/video-editor/components/TimelineEditor/TimelineEditor.tsx', () => ({
  TimelineEditor: () => {
    if (__timelineThrows) {
      throw new Error('malformed clip: hold is NaN');
    }
    return (
      <div data-testid="timeline-editor">
        Timeline Editor
        {/* Timeline picks bubble to the touch shell; inner controls keep their own action. */}
        <div data-track-id="V1" data-track-label="" data-testid="mock-track">Video 1</div>
        <div className="clip-action" role="button" tabIndex={0} data-testid="mock-clip" data-selected={__selectedClipIds.has('clip-1') ? 'true' : undefined}>
          Clip
          <button type="button">Clip control</button>
        </div>
      </div>
    );
  },
}));

vi.mock('@/tools/video-editor/lib/config-utils.ts', () => ({
  getTimelineDurationInFrames: () => 300,
  parseResolution: () => ({ width: 1920, height: 1080 }),
}));

vi.mock('@/tools/video-editor/lib/keyboard-delete.ts', () => ({
  buildKeyboardDeleteMutation: () => null,
}));

vi.mock('@/tools/video-editor/lib/mobile-interaction-model.ts', async () => {
  const actual = await vi.importActual<typeof import('@/tools/video-editor/lib/mobile-interaction-model.ts')>(
    '@/tools/video-editor/lib/mobile-interaction-model.ts',
  );
  return {
    ...actual,
    areTimelineInteractionTargetsEqual: (...args: Parameters<typeof actual.areTimelineInteractionTargetsEqual>) => (
      __useActualTargetEquality ? actual.areTimelineInteractionTargetsEqual(...args) : true
    ),
  };
});

vi.mock('@/shared/contexts/AgentChatContext.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/contexts/AgentChatContext.tsx')>()),
  useAgentChatActions: () => __agentActions,
}));

vi.mock('@/shared/lib/typedEvents.ts', () => ({
  dispatchAppEvent: vi.fn(),
}));

vi.mock('@/shared/state/selectionStore.ts', async (importOriginal) => ({
  // The real store module stays available (the RS1.6 proof mounts the real
  // `TimelineCanvas`, which reads `useTimelineSelectionStore` and
  // `systemPruneTimelineDataItems`); only the two shell entry points are spies.
  ...(await importOriginal<typeof import('@/shared/state/selectionStore.ts')>()),
  editorReplaceTimelineSelection: vi.fn(),
  activateTimelineClipData: vi.fn(),
}));


let __runtimeContext: any = null;

const __defaultRuntimeContext = {
  timelineEditability: {
    check: () => ({ allowed: true }),
  },
};

function __setRuntimeContext(ctx: any) {
  __runtimeContext = ctx;
}

function __clearRuntimeContext() {
  // TimelineEditorShellCore requires the host runtime for editability checks.
  // Keep the shell tests focused on their own surfaces while supplying the
  // minimal host-owned context required by that contract.
  __runtimeContext = __defaultRuntimeContext;
}

vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', async (importOriginal) => ({
  // Keep the REAL context object and provider so a component that reads the
  // context directly (the timeline canvas reads `useContext`) sees the value a
  // test supplies; the two hooks stay overridden for the shell's own reads.
  ...(await importOriginal<typeof import('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx')>()),
  useOptionalVideoEditorRuntime: () => __runtimeContext,
  useVideoEditorRuntime: () => {
    if (!__runtimeContext) throw new Error('No runtime context');
    return __runtimeContext;
  },
}));
// RS1.6 — the real TimelineCanvas reads its data lanes through this hook. The
// shell harness mounts no provider store, so resolve an empty, settled plane.
vi.mock('@/tools/video-editor/data-kinds/useDataLanes.ts', () => ({
  useDataLanePlane: () => ({ data: null, resolved: true }),
  useDataLanes: () => null,
}));

// ---------------------------------------------------------------------------
// Import after mocks
// ---------------------------------------------------------------------------

import { TimelineEditorShellCore } from '@/tools/video-editor/components/TimelineEditorShellCore';
import { usePaneControlsHosted } from '@/shared/state/paneControlsHost.ts';
import { dispatchAppEvent } from '@/shared/lib/typedEvents.ts';
import { createRef, useEffect, useState } from 'react';
import { TimelineCanvas } from '@/tools/video-editor/components/TimelineEditor/TimelineCanvas.tsx';
import type { TimelineCanvasHandle, TimelineRow } from '@/tools/video-editor/types/timeline-canvas.ts';
import type { TrackDefinition } from '@/tools/video-editor/types/index.ts';
import { DemoPreviewCaptureContext } from '@/tools/video-editor/components/PreviewPanel/demoCaptureContext.ts';
import type { DemoPreviewCaptureSlot } from '@/tools/video-editor/components/PreviewPanel/demoCaptureContext.ts';
import { VideoEditorRuntimeProvider } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import { PANEL_TIMELINE, PANEL_INSPECTOR, PANEL_PREVIEW_STAGE, PANEL_PREVIEW_OVERLAY, PANEL_GALLERY } from '@/tools/video-editor/runtime/panelSlotRegistry.ts';
import type { LayoutOperations } from '@/tools/video-editor/runtime/layoutOperations.ts';
import { usePanelRegistry } from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';
import { useLayoutOperations } from '@/tools/video-editor/runtime/LayoutOperationsProvider.tsx';
import { measurePanelDropRects, resolvePanelDropSlot } from '@/tools/video-editor/runtime/panelDragOperations.ts';

/** Whether a page currently hosts the app's pane entry points (read outside the shell). */
function paneControlsHosted(): boolean {
  const { result, unmount } = renderHook(() => usePaneControlsHosted());
  const hosted = result.current;
  unmount();
  return hosted;
}
import { useRenderDiagnostic } from '@/tools/video-editor/hooks/usePerfDiagnostics.ts';

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('TimelineEditorShellCore surface slots', () => {
  beforeEach(() => {
    __liveInspectorTarget.value = { kind: 'timeline' as const };
    __selectedTrackId = null;
    __selectedDataItems = [];
    __selectedClipIds = new Set();
    __useActualTargetEquality = false;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    __playback = { ...__playback, currentTime: 0 };
    __playbackListeners.clear();
    __focusedPreviewResolver = null;
    __clearSlotRenderers();
    __clearRuntimeContext();
    __deviceClass = 'desktop';
    __assetPanels = [];
    __editorPreferences = {
      selectedRightPanelId: 'host:properties',
      rightPanelLayoutSlotsByPanelId: {},
      showDataLanes: false,
    };
  });

  it('keeps playhead updates in time leaves and seeks from the latest time', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    vi.mocked(useRenderDiagnostic).mockClear();

    act(() => {
      for (let step = 1; step <= 5; step += 1) __setPlaybackTime(step * 0.5);
    });

    expect(useRenderDiagnostic).not.toHaveBeenCalled();
    expect(screen.getByText('2.5s')).toBeTruthy();
    // Plan 24 `R1.17` — the relative seek starts from the FOCUSED PLAYER's own
    // position (2.5s, mirrored above), not a stale shared clock.
    const options = vi.mocked(useKeyboardShortcuts).mock.calls.at(-1)![0];
    options.seekRelative(1);
    expect(__seek).toHaveBeenCalledWith(3.5);
  });

  // RS1.4: the shortcut callbacks are bound inside the panel registry provider,
  // so the focused panel's real player is what they command. Nothing here mocks
  // focus resolution — the registry is the shell's own, the hook is the real one,
  // and the mounted player attaches the recording handle to that registry.
  it('reaches the mounted player once for Space, F and both relative seeks', () => {
    const view = render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getAllByTestId('preview-portal')).toHaveLength(1);
    // The mounted player attached its handle to the shell's own registry ref, and
    // the real shortcut path (dispatched below) reaches it — nothing here mocks
    // focus resolution, so a shell that resolved NO_PREVIEW_REF would stay silent.
    expect(__playerMount).toHaveBeenCalledTimes(1);

    act(() => __setPlaybackTime(5));
    const shell = view.container.querySelector('[data-video-editor-instance]') as HTMLElement;

    fireEvent.keyDown(shell, { key: ' ', code: 'Space' });
    fireEvent.keyDown(shell, { key: 'f' });
    fireEvent.keyDown(shell, { key: 'ArrowLeft' });
    fireEvent.keyDown(shell, { key: 'ArrowRight' });

    expect(__togglePlayPause).toHaveBeenCalledTimes(1);
    // Plan 24 `R1.8` — `F` is the panel Full Screen, the hide-siblings layout
    // operation, so the shell's key path no longer commands the player handle's
    // own browser-fullscreen toggle. The operation's own visible proof (which
    // siblings it hides and restores) lives in `previewTwoPlayerFocusRouting
    // .test.tsx` and `PanelFullscreenHideSiblings.test.tsx`.
    expect(__toggleFullscreen).not.toHaveBeenCalled();
    expect(__seek).toHaveBeenCalledTimes(2);
    expect(__seek).toHaveBeenNthCalledWith(1, 4);
    expect(__seek).toHaveBeenNthCalledWith(2, 6);
  });
  // RS1.5: the shell publishes a seek resolver for the timeline synchroniser,
  // which runs above this provider and so cannot read the registry itself. The
  // resolver must name the mounted player — a captured ref above the provider
  // would be the empty placeholder, and scrubbing would update time silently.
  it('publishes a seek resolver that reaches the mounted player and clears on unmount', () => {
    const view = render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(__playerMount).toHaveBeenCalledTimes(1);
    // The real registry handed this ref to the mounted player; nothing here
    // mocks resolution, so a bridge that captured a stale ref would not match.
    expect(__focusedPreviewResolver).not.toBeNull();
    expect(__focusedPreviewResolver?.()).toBe(__playerHandle);

    __focusedPreviewResolver?.()?.seek(7.5);
    expect(__seek).toHaveBeenLastCalledWith(7.5);

    // A removed player must leave no resolver behind, so a later scrub cannot
    // command a detached subtree.
    view.unmount();
    expect(__focusedPreviewResolver).toBeNull();
  });

  // ---- Shell grid row alignment ---------------------------------------------
  it('leaves the editor outer shell transparent with readable bounded controls', () => {
    const {container} = render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(container.firstElementChild).toHaveClass('bg-transparent', 'text-foreground');
    expect(container.firstElementChild).not.toHaveClass('bg-background');
    expect(container.querySelector('.bg-card\\/95')).not.toBeNull();
  });
  it('does not reserve a grid row for inactive extension activity', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const grid = document.querySelector('main.grid') as HTMLElement | null;
    expect(grid).toBeTruthy();

    const rows = (grid?.style.gridTemplateRows ?? '').trim().split(/\s+/).filter(Boolean);
    // preview, divider/toolbar, timeline
    expect(rows).toHaveLength(3);

    // Every grid child except the row-spanning right panel stacks in column 1.
    // An undeclared row would push the timeline into an implicit `auto` track,
    // collapsing the preview's `1fr` to zero height.
    const stacked = Array.from(grid?.children ?? []).filter(
      (child) => child.getAttribute('data-video-editor-shell-region') !== 'rightPanel',
    );
    expect(stacked).toHaveLength(rows.length);
  });

  // ---- Shared preview portal ownership --------------------------------------
  it('keeps a single shell-owned preview portal on phone', () => {
    __deviceClass = 'phone';
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.getAllByTestId('preview-panel')).toHaveLength(1);
    expect(screen.getAllByTestId('preview-portal')).toHaveLength(1);
  });

  // R1.19 — the shell hosts the inspector panel, so the shell (not the dock)
  // must report whether it is on screen. `PropertiesPanel`'s touch reopen
  // transition fires on a false→true `visible`; a panel that only ever sees
  // `true` keeps the previous clip tab when the artist re-taps a selection.
  it('reports the shell-hosted inspector visible exactly while the touch dock has it selected', () => {
    __deviceClass = 'phone';
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const inspector = screen.getByTestId('properties-panel');
    expect(inspector).toHaveAttribute('data-visible', 'false');

    const dock = screen.getByRole('region', { name: 'Video editor right panel' });
    fireEvent.click(within(dock).getByRole('tab', { name: 'Inspector' }));
    expect(screen.getByTestId('properties-panel')).toHaveAttribute('data-visible', 'true');
    // Visibility never replaces the retained panel subtree: one inspector, kept.
    expect(screen.getByTestId('properties-panel')).toBe(inspector);

    fireEvent.click(within(dock).getByRole('tab', { name: 'Video' }));
    expect(screen.getByTestId('properties-panel')).toHaveAttribute('data-visible', 'false');
    expect(screen.getByTestId('properties-panel')).toBe(inspector);
  });

  it('gives the condensed stage the tour preview anchor, on exactly one element', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" forceCondensed />);

    const anchored = document.querySelectorAll('[data-editor-tour="preview"]');
    expect(anchored).toHaveLength(1);
    expect(anchored[0]).toHaveAttribute('data-video-editor-shell-region', 'preview');
  });

  it('places the one complete preview panel in the condensed layout too', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" forceCondensed />);

    // RS1.9 — the preview panel is hosted at shell scope and placed here, so
    // the condensed layout carries the same single panel (and its one player
    // portal) as desktop, never a branch-owned copy of it.
    expect(screen.getAllByTestId('preview-panel')).toHaveLength(1);
    expect(screen.getAllByTestId('preview-portal')).toHaveLength(1);
  });

  it('keeps one preview owner when switching between condensed and desktop layouts', () => {
    const { rerender } = render(<TimelineEditorShellCore timelineId="test-timeline" forceCondensed />);
    expect(screen.getAllByTestId('preview-portal')).toHaveLength(1);
    expect(screen.getAllByTestId('preview-panel')).toHaveLength(1);

    rerender(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getAllByTestId('preview-portal')).toHaveLength(1);
    expect(screen.getAllByTestId('preview-panel')).toHaveLength(1);

    rerender(<TimelineEditorShellCore timelineId="test-timeline" forceCondensed />);
    expect(screen.getAllByTestId('preview-portal')).toHaveLength(1);
    expect(screen.getAllByTestId('preview-panel')).toHaveLength(1);
  });

  it.each(['dock', 'compact'])('uses the sidebar Video tab when locked and restores the %s layout on unlock', (layout) => {
    __editorPreferences = { ...__editorPreferences, rightPanelLayoutSlotsByPanelId: { 'host:properties': layout } };
    const { rerender } = render(<TimelineEditorShellCore timelineId="test-timeline" isGenerationsPaneOpen />);
    expect(screen.getByTestId('preview-panel')).toBeInTheDocument();

    rerender(<TimelineEditorShellCore timelineId="test-timeline" isGenerationsPaneOpen isGenerationsPaneLocked />);
    const dock = screen.getByRole('region', { name: 'Video editor right panel' });
    const tabs = within(dock).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Video', 'Inspector', 'Extensions']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(within(dock).getByTestId('video-editor-preview-surface')).toBeInTheDocument();
    expect(within(dock).getByTestId('preview-panel')).toBeInTheDocument();
    expect(dock.style.gridRow).toBe('1 / -1');
    // RS1.9 — the canvas is hosted at shell scope and portalled into this grid
    // cell, so it now sits behind the panel's transparent host node; walk up to
    // the cell itself.
    const timeline = screen.getByTestId('timeline-editor')
      .closest<HTMLElement>('[data-video-editor-shell-region="timeline"]');
    expect(timeline).toHaveAttribute('data-video-editor-shell-region', 'timeline');
    expect(timeline?.style.gridColumn).toBe('1');
    expect(timeline?.style.gridRow).toBe('2');

    fireEvent.click(tabs[1]);
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    rerender(<TimelineEditorShellCore timelineId="test-timeline" isGenerationsPaneOpen />);
    expect(screen.queryByRole('tab', { name: 'Video' })).toBeNull();
    expect(screen.getByTestId('preview-panel')).toBeInTheDocument();
    expect(dock).toHaveAttribute('data-layout', layout);
    rerender(<TimelineEditorShellCore timelineId="test-timeline" isGenerationsPaneOpen isGenerationsPaneLocked />);
    expect(screen.getByRole('tab', { name: 'Video' })).toHaveAttribute('aria-selected', 'true');
  });

  it('moves Video into the sidebar when space is tight with generations open and restores it when space returns', () => {
    let reportSize: (width: number, height: number) => void = () => { throw new Error('Shell was not observed'); };
    const OriginalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        if (target.hasAttribute('data-video-editor-instance')) {
          reportSize = (width, height) => this.callback(
            [{ target, contentRect: { width, height } } as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          );
        }
      }
      unobserve() {}
      disconnect() {}
    };
    try {
      render(<TimelineEditorShellCore timelineId="test-timeline" isGenerationsPaneOpen />);
      act(() => reportSize(1200, 300));
      expect(screen.getByRole('tab', { name: 'Video' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('video-editor-right-panel-dock')).toContainElement(screen.getByTestId('video-editor-preview-surface'));
      expect(screen.getByTestId('timeline-editor')).toBeInTheDocument();
      act(() => reportSize(1200, 900));
      expect(screen.queryByRole('tab', { name: 'Video' })).toBeNull();
      expect(screen.getByTestId('preview-panel')).toBeInTheDocument();
    } finally {
      globalThis.ResizeObserver = OriginalResizeObserver;
    }
  });

  it('requires the generations pane to be open for its lock to move Video', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" isGenerationsPaneLocked />);
    expect(screen.queryByRole('tab', { name: 'Video' })).toBeNull();
    expect(screen.getByTestId('preview-panel')).toBeInTheDocument();
  });

  it('keeps keyboard focus and selection together across all three sidebar tabs', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" isGenerationsPaneOpen isGenerationsPaneLocked />);
    const [video, inspector, extensions] = within(screen.getByRole('tablist', { name: 'Right panel surface' })).getAllByRole('tab');
    expect(video).toHaveAttribute('tabindex', '0');
    expect(inspector).toHaveAttribute('tabindex', '-1');
    fireEvent.keyDown(video, { key: 'ArrowRight' });
    expect(inspector).toHaveFocus();
    expect(inspector).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(inspector, { key: 'End' });
    expect(extensions).toHaveFocus();
    expect(extensions).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(extensions, { key: 'ArrowRight' });
    expect(video).toHaveFocus();
    fireEvent.keyDown(video, { key: 'ArrowLeft' });
    expect(extensions).toHaveFocus();
    fireEvent.keyDown(extensions, { key: 'Home' });
    expect(video).toHaveFocus();
    expect(video).toHaveAttribute('aria-selected', 'true');
  });

  // ---- Baseline rendering ---------------------------------------------------
  it('renders the shell without crashing with default props', () => {
    const { container } = render(
      <TimelineEditorShellCore timelineId="test-timeline" />,
    );
    expect(container.querySelector('[data-video-editor-shell-region]')).toBeTruthy();
  });

  it('renders the timeline editor component', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getByTestId('timeline-editor')).toBeTruthy();
  });

  it('keeps the shared shell when a host supplies an observed timeline body', () => {
    const renderTimeline = vi.fn(() => <div data-testid="host-observed-timeline" />);
    render(<TimelineEditorShellCore timelineId="test-timeline" renderTimeline={renderTimeline} />);

    expect(screen.getByTestId('host-observed-timeline')).toBeInTheDocument();
    expect(renderTimeline).toHaveBeenCalledWith(expect.objectContaining({
      onOpenSequenceCreator: expect.any(Function),
      onOpenElementCreationPrompt: expect.any(Function),
      onOpenExtensionManager: expect.any(Function),
    }));
    expect(screen.getByTestId('preview-panel')).toBeInTheDocument();
  });

  // ---- navigationControls placement ----------------------------------------
  it('renders navigationControls in the editor chrome above the time', () => {
    render(
      <TimelineEditorShellCore
        timelineId="test-timeline"
        onNavigateHome={() => {}}
        navigationControls={<div data-testid="nav-controls">Nav Controls</div>}
      />,
    );

    const home = screen.getByRole('button', { name: 'Go home' });
    const controls = screen.getByTestId('video-editor-editor-navigation-controls');
    expect(controls).toHaveTextContent('Nav Controls');
    expect(home.closest('header')).not.toContainElement(controls);
  });

  it('keeps the same shared header when the editor is condensed', () => {
    // `isOnEditorPage` + `isEditorPaneLocked` drive the condensed layout.
    render(
      <TimelineEditorShellCore
        timelineId="test-timeline"
        isOnEditorPage
        isEditorPaneLocked
        onNavigateHome={() => {}}
        navigationControls={<div data-testid="nav-controls">Nav Controls</div>}
      />,
    );

    const home = screen.getByRole('button', { name: 'Go home' });
    const controls = screen.getByTestId('video-editor-editor-navigation-controls');
    expect(controls).toHaveTextContent('Nav Controls');
    expect(home.closest('header')).not.toContainElement(controls);
    expect(screen.queryByTestId('toolbar-navigation-controls')).toBeNull();
  });

  it('renders project and timeline navigation in their separate chrome locations exactly once', () => {
    render(
      <TimelineEditorShellCore
        timelineId="test-timeline"
        headerNavigationControls={<div data-testid="project-navigation">Project</div>}
        previewNavigationControls={<div data-testid="timeline-navigation">Timeline</div>}
      />,
    );

    const headerProject = screen.getByTestId('project-navigation');
    const previewTimeline = screen.getByTestId('timeline-navigation');
    expect(headerProject.closest('header')).toBeTruthy();
    expect(previewTimeline.closest('header')).toBeNull();
    expect(screen.getAllByTestId('project-navigation')).toHaveLength(1);
    expect(screen.getAllByTestId('timeline-navigation')).toHaveLength(1);
  });

  it('keeps legacy navigationControls preview-only while honoring explicit header controls', () => {
    render(
      <TimelineEditorShellCore
        timelineId="test-timeline"
        headerNavigationControls={<div data-testid="project-navigation">Project</div>}
        navigationControls={<div data-testid="legacy-navigation">Legacy</div>}
      />,
    );

    expect(screen.getByTestId('project-navigation').closest('header')).toBeTruthy();
    expect(screen.getByTestId('legacy-navigation').closest('header')).toBeNull();
    expect(screen.getAllByTestId('legacy-navigation')).toHaveLength(1);
  });

  it('opens the host command palette for reserved CtrlOrCmd+Shift+P', async () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    fireEvent.keyDown(window, {
      key: 'p',
      ctrlKey: true,
      shiftKey: true,
    });

    await waitFor(() => expect(screen.getByTestId('command-palette')).toBeTruthy());
  });

  it('renders the preview panel component', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getByTestId('preview-panel')).toBeTruthy();
  });

  it('renders the properties panel component', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getByTestId('properties-panel')).toBeTruthy();
  });

  it('lets the boot layer reveal a first mount, and fades in on its own otherwise', () => {
    const boot = document.createElement('div');
    boot.id = 'boot';
    document.body.append(boot);
    const first = render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(first.container.querySelector('main')?.className).not.toContain('animate-in');
    first.unmount();
    boot.remove();

    const { container } = render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(container.querySelector('main')?.className).toContain('animate-in');
  });

  it('holds the boot screen over itself until its first load answers, and only for a while', () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<TimelineEditorShellCore timelineId="test-timeline" />);
      expect(container.querySelector('[data-boot-hold]')).not.toBeNull();
      act(() => { vi.advanceTimersByTime(5999); });
      expect(container.querySelector('[data-boot-hold]')).not.toBeNull();
      act(() => { vi.advanceTimersByTime(1); });
      expect(container.querySelector('[data-boot-hold]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets the boot screen go at once when the first load fails', () => {
    __chromeOverrides = { loadError: new Error('Timeline unavailable') };
    try {
      const { container } = render(<TimelineEditorShellCore timelineId="test-timeline" />);
      expect(container.querySelector('[data-boot-hold]')).toBeNull();
    } finally {
      __chromeOverrides = {};
    }
  });

  // ---- Reserved slots stay hidden until an extension contributes -------------
  it('does not render unclaimed codePanel, writingPanel, or stagePanel slots', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const codeCanary = document.querySelector('[data-video-editor-slot="codePanel"]');
    const writingCanary = document.querySelector('[data-video-editor-slot="writingPanel"]');
    const stageCanary = document.querySelector('[data-video-editor-slot="stagePanel"]');

    expect(codeCanary).toBeNull();
    expect(writingCanary).toBeNull();
    expect(stageCanary).toBeNull();
  });

  it('does not render an inert reserved-slot footer when no extension contributes', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(document.querySelector('[data-video-editor-shell-region="reservedSlots"]')).toBeNull();
  });

  // ---- Shell region data attributes -----------------------------------------
  it('renders host-owned shell regions with correct data attributes', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const rightPanel = document.querySelector('[data-video-editor-shell-region="rightPanel"]');
    const reservedSlots = document.querySelector('[data-video-editor-shell-region="reservedSlots"]');

    expect(rightPanel).toBeTruthy();
    expect(reservedSlots).toBeNull();
  });

  it('does not render leftPanel region when no leftPanel slot renderer is registered', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const leftPanel = document.querySelector('[data-video-editor-shell-region="leftPanel"]');
    expect(leftPanel).toBeNull();
  });

  // ---- Static surface slots do NOT render when no renderer and not reserved --
  it('does not render leftPanel slot when no renderer is registered', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const leftPanelSlot = document.querySelector('[data-video-editor-slot="leftPanel"]');
    expect(leftPanelSlot).toBeNull();
  });

  it('does not render rightPanel slot when no renderer is registered (falls through to default content)', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const rightPanelSlot = document.querySelector('[data-video-editor-slot="rightPanel"]');
    expect(rightPanelSlot).toBeNull();
  });

  it('does not mount the removed Assets panel surface', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.queryByTestId('asset-panel-surface')).toBeNull();
    expect(screen.getByTestId('properties-panel')).toBeTruthy();
  });

  // ---- Desktop containment is coherent ---------------------------------------
  it('renders the desktop layout grid with correct columns when no left panel', () => {
    const { container } = render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const main = container.querySelector('main');
    expect(main).toBeTruthy();
    const style = main?.getAttribute('style') ?? '';
    expect(style).toContain('min(360px, 32vw, calc(100vw - 24px))');
    const dock = document.querySelector('[data-testid="video-editor-right-panel-dock"]') as HTMLElement;
    expect(dock.getAttribute('data-layout')).toBe('dock');
    expect(dock.style.gridColumn).toBe('2');
    expect(dock.style.gridRow).toBe('1 / -1');
  });

  it('reserves an upper-right grid cell for Compact beside video and above the timeline', () => {
    __editorPreferences = {
      selectedRightPanelId: 'host:properties',
      rightPanelLayoutSlotsByPanelId: { 'host:properties': 'compact' },
      showDataLanes: false,
    };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const main = document.querySelector('main') as HTMLElement;
    expect(main.style.gridTemplateColumns).toBe('minmax(0,1fr) minmax(0, calc(min(360px, 32vw, calc(100vw - 24px)) + 12px))');
    const dock = document.querySelector('[data-testid="video-editor-right-panel-dock"]') as HTMLElement;
    expect(dock.getAttribute('data-layout')).toBe('compact');
    expect(dock).toHaveAttribute('data-placement', 'upper-right-grid');
    expect(dock.className).not.toContain('absolute');
    expect(dock.style.gridColumn).toBe('2');
    expect(dock.style.gridRow).toBe('1 / -1');
    const preview = document.querySelector('[data-video-editor-shell-region="preview"]') as HTMLElement;
    const timeline = document.querySelector('[data-video-editor-shell-region="timeline"]') as HTMLElement;
    expect(preview.style.gridColumn).toBe('1');
    expect(timeline.style.gridColumn).toBe('1 / span 2');
      expect(timeline.style.gridRow).toBe('3');
    expect(dock.getAttribute('data-video-editor-shell-region')).toBe('rightPanel');
  });

  it.each([
    { selectedRightPanelId: 'host:properties', shared: 'dock' as const, legacy: 'compact' as const, expected: 'full-height-grid' },
    { selectedRightPanelId: 'haus.astrid.transcript-lane:transcript-lane-panel', shared: 'compact' as const, legacy: 'dock' as const, expected: 'upper-right-grid' },
  ])('uses the shared display mode for $selectedRightPanelId even when legacy panel slots disagree', ({ selectedRightPanelId, shared, legacy, expected }) => {
    const panelId = 'haus.astrid.transcript-lane:transcript-lane-panel';
    __assetPanels = [{ id: 'transcript-lane-panel', extensionId: 'haus.astrid.transcript-lane', label: 'Transcript', placement: 'asset-panel', render: () => null }];
    __editorPreferences = {
      selectedRightPanelId,
      rightPanelLayoutSlotsByPanelId: { 'host:properties': shared, [panelId]: legacy },
      showDataLanes: false,
    };
    const { container } = render(<TimelineEditorShellCore timelineId="test-timeline" />);
    const main = container.querySelector('main') as HTMLElement;
    const dock = document.querySelector('[data-testid="video-editor-right-panel-dock"]') as HTMLElement;
    expect(dock).toHaveAttribute('data-placement', expected);
    expect(main.style.gridTemplateColumns).toContain('min(360px, 32vw, calc(100vw - 24px))');
    expect(dock.style.width).toBe('calc(100% - 12px)');
    expect(dock.style.marginInlineStart).toBe('12px');
    if (shared === 'compact') {
      expect(main.style.gridTemplateColumns).toBe('minmax(0,1fr) minmax(0, calc(min(360px, 32vw, calc(100vw - 24px)) + 12px))');
      expect(dock.style.gridRow).toBe('1 / -1');
    } else {
      expect(dock.style.gridRow).toBe('1 / -1');
    }
  });

  it('uses measured pane heights without moving the dock or timeline between grid cells', () => {
    const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { x: 0, y: 0, top: 0, left: 0, right: 420, bottom: 248, width: 420,
        height: this.dataset.videoEditorShellRegion === 'preview' ? 248 : 700, toJSON() {} };
    });
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
    try {
      __editorPreferences = { selectedRightPanelId: 'host:properties', rightPanelLayoutSlotsByPanelId: { 'host:properties': 'compact' }, showDataLanes: false };
      const { rerender } = render(<TimelineEditorShellCore timelineId="test-timeline" />);
      const dock = screen.getByTestId('video-editor-right-panel-dock');
      const timeline = document.querySelector<HTMLElement>('[data-video-editor-shell-region="timeline"]')!;
      expect(dock.style.height).toBe('248px');
      expect(dock.style.gridRow).toBe('1 / -1');
      expect(timeline.style.gridColumn).toBe('1 / span 2');
      expect(timeline.style.gridRow).toBe('3');
      expect(timeline.style.marginInlineEnd).toBe('0px');
      __editorPreferences = { ...__editorPreferences, rightPanelLayoutSlotsByPanelId: { 'host:properties': 'dock' } };
      rerender(<TimelineEditorShellCore timelineId="test-timeline" showHeader={false} />);
      expect(dock.style.height).toBe('700px');
      expect(dock.style.gridRow).toBe('1 / -1');
      expect(timeline.style.gridColumn).toBe('1 / span 2');
      expect(timeline.style.gridRow).toBe('3');
      // JSDOM normalizes nested min()/calc() differently from the browser.
      expect(timeline.style.marginInlineEnd).not.toBe('0px');
      expect(timeline.style.marginInlineEnd).toContain('12px');
    } finally { bounds.mockRestore(); height.mockRestore(); }
  });

  it('keeps interpolable pane columns and the same mounted dock through all display modes', () => {
    __editorPreferences = { selectedRightPanelId: 'host:properties', rightPanelLayoutSlotsByPanelId: { 'host:properties': 'compact' }, showDataLanes: false };
    const { rerender } = render(<TimelineEditorShellCore timelineId="test-timeline" />);
    const dock = screen.getByTestId('video-editor-right-panel-dock');
    const inspector = screen.getByTestId('properties-panel');
    const main = document.querySelector('main') as HTMLElement;
    expect(main).toHaveClass('video-editor-panel-grid', 'duration-200', 'motion-reduce:transition-none');
    expect(dock).toHaveClass('video-editor-right-panel-motion');
    expect(main.style.columnGap).toBe('0px');
    const compactColumns = main.style.gridTemplateColumns;
    __editorPreferences = { ...__editorPreferences, selectedRightPanelId: null };
    rerender(<TimelineEditorShellCore timelineId="test-timeline" showHeader={false} />);
    expect(main.style.gridTemplateColumns).toBe('minmax(0,1fr) minmax(0, 0px)');
    expect(screen.getByTestId('video-editor-right-panel-dock')).toBe(dock);
    expect(inspector).toBeInTheDocument();
    expect(dock).toHaveAttribute('aria-hidden', 'true');
    expect(dock).not.toHaveAttribute('hidden');
    expect(document.querySelector<HTMLElement>('[data-video-editor-shell-region="timeline"]')?.style.gridColumn).toBe('1 / span 2');
    __editorPreferences = { ...__editorPreferences, selectedRightPanelId: 'host:properties' };
    rerender(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(main.style.gridTemplateColumns).toBe(compactColumns);
    __editorPreferences = { ...__editorPreferences, rightPanelLayoutSlotsByPanelId: { 'host:properties': 'dock' } };
    rerender(<TimelineEditorShellCore timelineId="test-timeline" showHeader={false} />);
    expect(screen.getByTestId('video-editor-right-panel-dock')).toBe(dock);
    expect(dock).toHaveAttribute('data-layout', 'dock');
    expect(dock.style.gridRow).toBe('1 / -1');
    expect(main.style.gridTemplateColumns).toBe(compactColumns);
  });
  it('shows only one keyboard reachable pane icon immediately after Render when closed', async () => {
    const user = userEvent.setup();
    __editorPreferences = { selectedRightPanelId: null, rightPanelLayoutSlotsByPanelId: {}, showDataLanes: false };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    const control = screen.getByRole('button', { name: 'Panel display' });
    expect(screen.getAllByRole('button', { name: 'Panel display' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Render' }).nextElementSibling).toBe(control);
    expect(control).toHaveClass('video-editor-panel-reopen-motion');
    expect(screen.queryByRole('tablist', { name: 'Right panel surface' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Displayed extension' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Manage extensions' })).toBeNull();
    expect(screen.getByTestId('video-editor-right-panel-dock')).toHaveAttribute('aria-hidden', 'true');
    control.focus();
    await user.keyboard('{ArrowDown}');
    await user.click(screen.getByRole('menuitemradio', { name: 'Full-height' }));
    expect(__editorOps.setSelectedRightPanelId).toHaveBeenCalledWith('host:properties');
    expect(__editorOps.setRightPanelLayoutSlot).toHaveBeenCalledWith('host:properties', 'dock');
  });
  it('hides legacy Inspector controls when the pane is closed on desktop', () => {
    __editorPreferences = { selectedRightPanelId: null, rightPanelLayoutSlotsByPanelId: {}, showDataLanes: false };
    render(<TimelineEditorShellCore timelineId="test-timeline" forceCondensed />);
    expect(screen.queryByRole('button', { name: /Inspector|Properties/ })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Video' })).toHaveAttribute('aria-selected', 'true');
    // The sidebar stays open around Video; its tabs reopen Inspector and Extensions.
    expect(screen.queryByRole('button', { name: 'Panel display' })).toBeNull();
  });
  it('keeps the retained extension dock across condensed and desktop layouts', () => {
    const panelId = 'haus.astrid.transcript-lane:transcript-lane-panel';
    __assetPanels = [{ id: 'transcript-lane-panel', extensionId: 'haus.astrid.transcript-lane', label: 'Transcript', placement: 'asset-panel', render: () => null }];
    __editorPreferences = { selectedRightPanelId: panelId, rightPanelLayoutSlotsByPanelId: { [panelId]: 'compact' }, showDataLanes: false };
    const { rerender } = render(<TimelineEditorShellCore timelineId="test-timeline" forceCondensed />);
    const dock = screen.getByRole('region', { name: 'Video editor right panel' });
    expect(dock).toHaveAttribute('data-responsive', 'false'); expect(dock).toHaveAttribute('data-open', 'true');
    expect(screen.getByRole('tab', { name: 'Video' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Extensions' }));
    expect(screen.getByRole('button', { name: 'Displayed extension' })).toHaveTextContent('Display: Transcript');
    rerender(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getByRole('region', { name: 'Video editor right panel' })).toBe(dock);
    expect(dock).toHaveAttribute('data-responsive', 'false');
  });
  it('keeps Inspector selected when a new admitted extension becomes available', () => {
    __assetPanels = [{ id: 'transcript-lane-panel', extensionId: 'haus.astrid.transcript-lane', label: 'Transcript', placement: 'asset-panel', render: () => null }];
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getByRole('tab', { name: 'Inspector' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('properties-panel')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Displayed extension' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Extensions' })); expect(__editorOps.setSelectedRightPanelId).toHaveBeenCalledWith('haus.astrid.transcript-lane:transcript-lane-panel');
  });

  // ---- Force condensed mode also stays clean -------------------------------
  it('does not render reserved placeholders in condensed mode', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" forceCondensed />);

    const codePlaceholder = document.querySelector('[data-video-editor-slot="codePanel"]');
    expect(codePlaceholder).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Plan 24 RS1.6 — the timeline surface is not a player panel
// ---------------------------------------------------------------------------
/**
 * The real `TimelineCanvas`, whose panel id defaults to `timeline:main`. Before
 * RS1.6 it read a panel slot of its own id — lazily registering `timeline:main`
 * — so the shell mounted a second, unattachable preview player for it, which
 * could overwrite the demo capture handle; the canvas then read that unrelated
 * handle for `playhead.isPlaying`.
 */
function Rs16ProbeCanvas({ canvasRef }: { canvasRef: { current: TimelineCanvasHandle | null } }) {
  const rows: TimelineRow[] = [{ id: 'V1', actions: [{ id: 'clip-1', start: 0, end: 2, effectId: 'effect-clip-1' }] }];
  const tracks: TrackDefinition[] = [{ id: 'V1', kind: 'visual', label: 'V1' }];
  return (
    <TimelineCanvas
      ref={canvasRef}
      rows={rows}
      tracks={tracks}
      deviceClass="desktop"
      inputModality="mouse"
      interactionMode="select"
      gestureOwner="none"
      scale={1}
      scaleWidth={100}
      scaleSplitCount={1}
      startLeft={0}
      rowHeight={48}
      minScaleCount={1}
      maxScaleCount={10}
      selectedTrackId={null}
      getActionRender={() => <div>clip</div>}
      onSelectTrack={() => {}}
      onTrackChange={() => {}}
      onRemoveTrack={() => {}}
      onTrackDragEnd={() => {}}
      trackSensors={[] as never}
      onCursorDrag={() => {}}
      onClickTimeArea={() => {}}
      setInputModalityFromPointerType={() => 'mouse'}
      setGestureOwner={() => {}}
      dragSessionRef={{ current: null }}
    />
  );
}

describe('TimelineEditorShellCore — RS1.6 preview-panel ownership', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __playback = { ...__playback, currentTime: 0 };
    __playbackListeners.clear();
    __focusedPreviewResolver = null;
    __clearSlotRenderers();
    __clearRuntimeContext();
    __deviceClass = 'desktop';
    __playerHandle.isPlaying = false;
  });

  it('mounts one preview player with a real TimelineCanvas, keeps the capture handle on it, and reads the playhead from it', () => {
    const captureSlot: DemoPreviewCaptureSlot = { current: null };
    const published: Array<{ playhead?: { time: number; isPlaying: boolean } }> = [];
    const timelineViewStore = {
      publish: (patch: { playhead?: { time: number; isPlaying: boolean } }) => { published.push(patch); },
      publishSurface: vi.fn(),
      focusSurface: vi.fn(),
      subscribe: () => () => {},
      getState: () => ({ playhead: { time: 0, isPlaying: false }, surfaces: {}, focusedPanelId: null }),
    };
    __runtimeContext = { ...__defaultRuntimeContext, timelineViewStore };

    const canvasRef = createRef<TimelineCanvasHandle>();
    render(
      <VideoEditorRuntimeProvider value={__runtimeContext}>
        <DemoPreviewCaptureContext.Provider value={captureSlot}>
          <TimelineEditorShellCore
            timelineId="test-timeline"
            renderTimeline={() => <Rs16ProbeCanvas canvasRef={canvasRef} />}
          />
        </DemoPreviewCaptureContext.Provider>
      </VideoEditorRuntimeProvider>,
    );

    // The real canvas mounted — and its surface is bound to `timeline:main`.
    expect(canvasRef.current).not.toBeNull();

    // (1)+(2) exactly one preview player, one attached host: the canvas surface
    // is not a preview panel, so `timeline:main` gets no second, unattachable
    // preview host (which would be a second `preview-portal`).
    expect(screen.getAllByTestId('preview-portal')).toHaveLength(1);
    expect(__playerMount).toHaveBeenCalledTimes(1);

    // (3) the demo capture handle addresses that one visible player.
    expect(captureSlot.current?.previewRef.current).toBe(__playerHandle);

    // (4) the SDK playhead reports the focused player's actual playing state —
    // not a hardcoded `false` and not an unrelated panel's handle.
    __playerHandle.isPlaying = true;
    act(() => canvasRef.current!.setTime(3));
    expect(published.at(-1)?.playhead).toEqual({ time: 3, isPlaying: true });

    __playerHandle.isPlaying = false;
    act(() => canvasRef.current!.setTime(4));
    expect(published.at(-1)?.playhead).toEqual({ time: 4, isPlaying: false });
  });
});

// ---------------------------------------------------------------------------
// Plan 24 RS1.9 — one timeline panel, hosted at shell scope, not per branch
// ---------------------------------------------------------------------------
/**
 * A stand-in for the canvas: it records its own mount/unmount count and holds
 * observable state — a scroll position on its DOM node and a React selection.
 * If the shell rendered the timeline region at each layout branch's own
 * position, a branch switch would unmount it (count > 1) and reset both.
 */
const __timelinePanelProbe = { mounts: 0, unmounts: 0 };

function Rs19ProbeTimeline() {
  const [selectedClip, setSelectedClip] = useState<string | null>(null);
  useEffect(() => {
    __timelinePanelProbe.mounts += 1;
    return () => {
      __timelinePanelProbe.unmounts += 1;
    };
  }, []);
  return (
    <div
      data-testid="rs19-timeline"
      data-selected={selectedClip ?? ''}
      onClick={() => setSelectedClip('clip-1')}
    >
      Timeline
    </div>
  );
}

describe('TimelineEditorShellCore — RS1.9 the timeline panel survives a layout switch', () => {
  beforeEach(() => {
    __timelinePanelProbe.mounts = 0;
    __timelinePanelProbe.unmounts = 0;
    __deviceClass = 'desktop';
  });

  afterEach(() => {
    __deviceClass = 'desktop';
  });

  it('keeps one canvas instance, its scroll and its selection across desktop, condensed, touch and back', () => {
    const renderShell = (forceCondensed: boolean) => (
      <TimelineEditorShellCore
        timelineId="test-timeline"
        forceCondensed={forceCondensed}
        renderTimeline={() => <Rs19ProbeTimeline />}
      />
    );

    const { rerender } = render(renderShell(false));
    const canvas = screen.getByTestId('rs19-timeline');
    expect(__timelinePanelProbe.mounts).toBe(1);

    // The artist's own state: a scroll position on the canvas node and a React
    // selection. Both must survive every later layout switch.
    canvas.scrollTop = 120;
    fireEvent.click(canvas);
    expect(canvas).toHaveAttribute('data-selected', 'clip-1');

    // desktop -> condensed: React replaces the layout branch around the panel.
    rerender(renderShell(true));
    expect(screen.getByTestId('rs19-timeline')).toBe(canvas);
    expect(__timelinePanelProbe).toEqual({ mounts: 1, unmounts: 0 });

    // condensed -> touch.
    __deviceClass = 'phone';
    rerender(renderShell(false));
    expect(screen.getByTestId('rs19-timeline')).toBe(canvas);
    expect(__timelinePanelProbe).toEqual({ mounts: 1, unmounts: 0 });

    // touch -> desktop: same node, same scroll, same selection, never unmounted.
    __deviceClass = 'desktop';
    rerender(renderShell(false));
    expect(screen.getByTestId('rs19-timeline')).toBe(canvas);
    expect(canvas.scrollTop).toBe(120);
    expect(canvas).toHaveAttribute('data-selected', 'clip-1');
    expect(__timelinePanelProbe).toEqual({ mounts: 1, unmounts: 0 });
  });

  it('moves one persistent host node between the branches instead of rebuilding the panel', () => {
    /** The panel's transparent host node: registry-owned, so `display` is inline. */
    const panelHost = (canvas: HTMLElement) => {
      for (let node = canvas.parentElement; node; node = node.parentElement) {
        if (node.style.display === 'contents') return node;
      }
      return null;
    };
    const renderShell = (forceCondensed: boolean) => (
      <TimelineEditorShellCore timelineId="test-timeline" forceCondensed={forceCondensed} />
    );

    const { rerender } = render(renderShell(false));
    const canvas = screen.getByTestId('timeline-editor');
    const host = panelHost(canvas);
    expect(host).not.toBeNull();

    // Every later branch carries the very same host node, and it never leaves
    // the document — so nothing under it is ever torn down or stranded.
    rerender(renderShell(true));
    expect(panelHost(canvas)).toBe(host);
    expect(host!.isConnected).toBe(true);

    __deviceClass = 'phone';
    rerender(renderShell(false));
    expect(panelHost(canvas)).toBe(host);
    expect(host!.isConnected).toBe(true);

    __deviceClass = 'desktop';
    rerender(renderShell(false));
    expect(panelHost(canvas)).toBe(host);
    expect(host!.isConnected).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Plan 24 RS1.9 part 2 — the preview overlay and the inspector are panels too
// ---------------------------------------------------------------------------
/**
 * A stand-in for the preview overlay row. Before part 2 the shell composed the
 * row and each layout branch drew its own copy, so a desktop <-> condensed <->
 * touch switch unmounted it and dropped an overlay gesture in progress.
 */
const __overlayPanelProbe = { mounts: 0, unmounts: 0 };

function Rs19OverlayProbe() {
  const [gesture, setGesture] = useState<string | null>(null);
  useEffect(() => {
    __overlayPanelProbe.mounts += 1;
    return () => {
      __overlayPanelProbe.unmounts += 1;
    };
  }, []);
  return (
    <div data-testid="rs19-overlay" data-gesture={gesture ?? ''} onClick={() => setGesture('clip-1')}>
      Overlay
    </div>
  );
}

describe('TimelineEditorShellCore — RS1.9 the preview overlay and the inspector survive a layout switch', () => {
  beforeEach(() => {
    __overlayPanelProbe.mounts = 0;
    __overlayPanelProbe.unmounts = 0;
    __inspectorPanelProbe.mounts = 0;
    __inspectorPanelProbe.unmounts = 0;
    __deviceClass = 'desktop';
    // The shell requires the host runtime for editability checks; this describe
    // is self-contained, so it never depends on an earlier one having run.
    __clearRuntimeContext();
  });

  afterEach(() => {
    __deviceClass = 'desktop';
  });

  const probeShell = (forceCondensed: boolean) => (
    <TimelineEditorShellCore
      timelineId="test-timeline"
      forceCondensed={forceCondensed}
      renderPreviewOverlay={() => <Rs19OverlayProbe />}
    />
  );

  it('keeps one overlay instance and one inspector instance, with the draft, across desktop, condensed, touch and back', () => {
    const { rerender } = render(probeShell(false));
    const overlay = screen.getByTestId('rs19-overlay');
    const inspector = screen.getByTestId('properties-panel');
    const draft = screen.getByTestId('inspector-draft');
    expect(__overlayPanelProbe).toEqual({ mounts: 1, unmounts: 0 });
    expect(__inspectorPanelProbe).toEqual({ mounts: 1, unmounts: 0 });

    // The artist's own work: an overlay gesture in progress and a typed draft.
    fireEvent.click(overlay);
    fireEvent.change(draft, { target: { value: 'Trim the in-point by 4 frames' } });
    expect(overlay).toHaveAttribute('data-gesture', 'clip-1');

    /** Every later layout must carry the same two instances and the same work. */
    const survives = () => {
      expect(screen.getByTestId('rs19-overlay')).toBe(overlay);
      expect(screen.getByTestId('properties-panel')).toBe(inspector);
      expect(screen.getByTestId('inspector-draft')).toBe(draft);
      expect(overlay).toHaveAttribute('data-gesture', 'clip-1');
      expect(draft).toHaveValue('Trim the in-point by 4 frames');
      expect(__overlayPanelProbe).toEqual({ mounts: 1, unmounts: 0 });
      expect(__inspectorPanelProbe).toEqual({ mounts: 1, unmounts: 0 });
    };

    // desktop -> condensed: React replaces the layout branch around both panels.
    rerender(probeShell(true));
    survives();

    // condensed -> touch.
    __deviceClass = 'phone';
    rerender(probeShell(false));
    survives();

    // touch -> desktop: same nodes, same gesture, same draft, never unmounted.
    __deviceClass = 'desktop';
    rerender(probeShell(false));
    survives();
  });

  it('keeps the real inspector panel, and the draft in it, across the same switch', () => {
    const shell = (forceCondensed: boolean) => (
      <TimelineEditorShellCore timelineId="test-timeline" forceCondensed={forceCondensed} />
    );

    const { rerender } = render(shell(false));
    const panel = screen.getByTestId('properties-panel');
    const draft = screen.getByTestId('inspector-draft');
    fireEvent.change(draft, { target: { value: 'Hold the cut two frames longer' } });
    expect(__inspectorPanelProbe).toEqual({ mounts: 1, unmounts: 0 });

    const survives = () => {
      expect(screen.getByTestId('properties-panel')).toBe(panel);
      expect(screen.getByTestId('inspector-draft')).toBe(draft);
      expect(draft).toHaveValue('Hold the cut two frames longer');
      expect(__inspectorPanelProbe).toEqual({ mounts: 1, unmounts: 0 });
    };

    rerender(shell(true));
    survives();

    __deviceClass = 'phone';
    rerender(shell(false));
    survives();

    __deviceClass = 'desktop';
    rerender(shell(false));
    survives();
  });

  it('moves one persistent host node per panel between the branches', () => {
    /** A panel's transparent host node: registry-owned, so `display` is inline. */
    const panelHost = (node: HTMLElement) => {
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        if (parent.style.display === 'contents') return parent;
      }
      return null;
    };

    const { rerender } = render(probeShell(false));
    const overlayHost = panelHost(screen.getByTestId('rs19-overlay'));
    const inspectorHost = panelHost(screen.getByTestId('properties-panel'));
    expect(overlayHost).not.toBeNull();
    expect(inspectorHost).not.toBeNull();

    // Each branch carries the very same host nodes, and neither ever leaves the
    // document — so nothing under them is torn down or stranded.
    for (const step of [
      () => rerender(probeShell(true)),
      () => { __deviceClass = 'phone'; rerender(probeShell(false)); },
      () => { __deviceClass = 'desktop'; rerender(probeShell(false)); },
    ]) {
      step();
      expect(panelHost(screen.getByTestId('rs19-overlay'))).toBe(overlayHost);
      expect(panelHost(screen.getByTestId('properties-panel'))).toBe(inspectorHost);
      expect(overlayHost!.isConnected).toBe(true);
      expect(inspectorHost!.isConnected).toBe(true);
    }
  });
});

describe('TimelineEditorShellCore with registered slot renderers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __clearSlotRenderers();
  });

  it('renders a registered leftPanel slot renderer in the left panel region', () => {
    const leftPanelRenderer = vi.fn(() => <div data-testid="left-panel-content">Left Panel Content</div>);
    __setSlotRenderers({ leftPanel: leftPanelRenderer });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const leftPanelRegion = document.querySelector('[data-video-editor-shell-region="leftPanel"]');
    expect(leftPanelRegion).toBeTruthy();
    expect(screen.getByTestId('left-panel-content')).toBeTruthy();
    const dock = document.querySelector('[data-testid="video-editor-right-panel-dock"]') as HTMLElement;
    expect(dock.style.gridColumn).toBe('3');
    expect(leftPanelRenderer).toHaveBeenCalled();
  });

  it('renders a registered rightPanel slot renderer instead of default properties panel', () => {
    const rightPanelRenderer = vi.fn(() => <div data-testid="right-panel-content">Right Panel Content</div>);
    __setSlotRenderers({ rightPanel: rightPanelRenderer });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.getByTestId('right-panel-content')).toBeTruthy();
    expect(screen.queryByTestId('properties-panel')).toBeNull();
    expect(rightPanelRenderer).toHaveBeenCalled();
  });

  it('renders a registered dialogs slot renderer', () => {
    const dialogsRenderer = vi.fn(() => <div data-testid="dialogs-content">Dialog Content</div>);
    __setSlotRenderers({ dialogs: dialogsRenderer });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.getByTestId('dialogs-content')).toBeTruthy();
    expect(dialogsRenderer).toHaveBeenCalled();
  });

  it('renders a registered header slot renderer wrapped in error boundary context', () => {
    const headerRenderer = vi.fn(() => <div data-testid="header-content">Header</div>);
    __setSlotRenderers({ header: headerRenderer });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.getByTestId('header-content')).toBeTruthy();
    expect(headerRenderer).toHaveBeenCalled();
  });

  it('replaces reserved placeholder with registered renderer for reserved slots', () => {
    const codePanelRenderer = vi.fn(() => <div data-testid="code-panel-content">Code Panel Content</div>);
    __setSlotRenderers({ codePanel: codePanelRenderer });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    // Should render the actual content, not the placeholder
    expect(screen.getByTestId('code-panel-content')).toBeTruthy();
    // The placeholder should NOT be rendered for codePanel when a renderer is registered
    expect(document.querySelector('[data-video-editor-slot-inert="true"][data-video-editor-slot="codePanel"]')).toBeNull();
    expect(codePanelRenderer).toHaveBeenCalled();
  });

  it('renders desktop layout with leftPanel column when leftPanel renderer registered', () => {
    const leftPanelRenderer = vi.fn(() => <div data-testid="left-panel-content">Left</div>);
    __setSlotRenderers({ leftPanel: leftPanelRenderer });

    const { container } = render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const main = container.querySelector('main');
    const style = main?.getAttribute('style') ?? '';
    // When leftPanel is registered, grid columns should include an auto column for it
    expect(style).toContain('auto');
    expect(style).toContain('minmax(0,1fr)');
    expect(style).toContain('min(360px');
  });


// ---------------------------------------------------------------------------
// Export dropdown UI — compile-only formats enabled, render-dependent
// formats disabled with diagnostics, Render button behavior unchanged
// ---------------------------------------------------------------------------

describe('TimelineEditorShellCore — M6 export dropdown', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __clearSlotRenderers();
    __clearExportExtensions();
  });

  // ---- Export dropdown visibility -----------------------------------------

  it('renders Export dropdown when compile-only output formats are registered', () => {
    __setExportExtensions({
      outputFormats: [
        { id: 'fmt-json', extensionId: 'ext-a', label: 'Metadata JSON', requiresRender: false, outputExtension: 'json', disabled: false },
      ],
    });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.getByText('Export')).toBeTruthy();
  });

  it('renders Export dropdown when render-dependent formats are registered', () => {
    __setExportExtensions({
      outputFormats: [
        { id: 'fmt-mp4', extensionId: 'ext-b', label: 'MP4 Video', requiresRender: true, outputExtension: 'mp4', disabled: false },
      ],
    });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.getByText('Export')).toBeTruthy();
  });

  it('does not render Export dropdown when no output formats are registered', () => {
    __setExportExtensions({ outputFormats: [] });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.queryByText('Export')).toBeNull();
  });

  it('does not render Export dropdown when extensions context has no outputFormats property', () => {
    // Default mock has no outputFormats property
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.queryByText('Export')).toBeNull();
  });

  // ---- Compile-only format items are clickable and enabled ----------------

  it('shows compile-only format as an enabled, clickable menu item with green FileOutput icon and output extension', () => {
    __setExportExtensions({
      outputFormats: [
        { id: 'fmt-json', extensionId: 'ext-a', label: 'Metadata JSON', requiresRender: false, outputExtension: 'json', disabled: false },
      ],
    });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    // Click Export to open the dropdown
    fireEvent.click(screen.getByText('Export'));

    // The compile-only format should be visible as a menu item
    const formatItem = screen.getByText('Metadata JSON');
    expect(formatItem).toBeTruthy();
    // The extension badge should be visible
    expect(screen.getByText('.json')).toBeTruthy();
    // The item should NOT be disabled (it's a button or menuitem role)
    const menuItem = formatItem.closest('[role="menuitem"]');
    expect(menuItem).toBeTruthy();
    expect(menuItem).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('shows multiple compile-only formats as distinct enabled menu items', () => {
    __setExportExtensions({
      outputFormats: [
        { id: 'fmt-json', extensionId: 'ext-a', label: 'Metadata JSON', requiresRender: false, outputExtension: 'json', disabled: false },
        { id: 'fmt-csv', extensionId: 'ext-a', label: 'CSV Export', requiresRender: false, outputExtension: 'csv', disabled: false },
      ],
    });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    fireEvent.click(screen.getByText('Export'));

    expect(screen.getByText('Metadata JSON')).toBeTruthy();
    expect(screen.getByText('CSV Export')).toBeTruthy();
    expect(screen.getByText('.json')).toBeTruthy();
    expect(screen.getByText('.csv')).toBeTruthy();
  });

  // ---- Render-dependent formats dispatch through Astrid --------------------

  it('shows render-dependent format as an enabled Astrid task action', () => {
    __setExportExtensions({
      outputFormats: [
        { id: 'fmt-mp4', extensionId: 'ext-b', label: 'MP4 Video', requiresRender: true, outputExtension: 'mp4', disabled: false },
      ],
    });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    fireEvent.click(screen.getByText('Export'));

    expect(screen.getByText('Render vian Astrid')).toBeTruthy();
    // Registered render formats are now actionable through common task admission.
    const formatItem = screen.getByText('MP4 Video');
    expect(formatItem).toBeTruthy();
    const menuItem = formatItem.closest('[role="menuitem"]');
    expect(menuItem).toBeTruthy();
    expect(menuItem).not.toHaveAttribute('aria-disabled', 'true');
    expect(menuItem).toHaveAttribute('title');
    expect(menuItem!.getAttribute('title')).toContain('Astrid task');
  });

  it('shows disabledReason in tooltip for disabled render-dependent formats', () => {
    __setExportExtensions({
      outputFormats: [
        { id: 'fmt-future', extensionId: 'ext-b', label: 'Future Format', requiresRender: true, outputExtension: 'fut', disabled: true, disabledReason: 'Needs encoder v2' },
      ],
    });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    fireEvent.click(screen.getByText('Export'));

    const formatItem = screen.getByText('Future Format');
    const menuItem = formatItem.closest('[role="menuitem"]');
    expect(menuItem).toHaveAttribute('aria-disabled', 'true');
    expect(menuItem!.getAttribute('title')).toContain('Needs encoder v2');
  });

  it('shows both compile-only and render-dependent sections when mixed formats are present', () => {
    __setExportExtensions({
      outputFormats: [
        { id: 'fmt-json', extensionId: 'ext-a', label: 'Metadata JSON', requiresRender: false, outputExtension: 'json', disabled: false },
        { id: 'fmt-mp4', extensionId: 'ext-b', label: 'MP4 Video', requiresRender: true, outputExtension: 'mp4', disabled: false },
      ],
    });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    fireEvent.click(screen.getByText('Export'));

    // Both sections visible
    expect(screen.getByText('Metadata JSON')).toBeTruthy();
    expect(screen.getByText('MP4 Video')).toBeTruthy();
    expect(screen.getByText('Render vian Astrid')).toBeTruthy();
    // Compile-only enabled
    const compileMenuItem = screen.getByText('Metadata JSON').closest('[role="menuitem"]');
    expect(compileMenuItem).not.toHaveAttribute('aria-disabled', 'true');
    // Render-dependent formats are admitted through the Astrid task ledger.
    const renderMenuItem = screen.getByText('MP4 Video').closest('[role="menuitem"]');
    expect(renderMenuItem).not.toHaveAttribute('aria-disabled', 'true');
  });

  // ---- Render button behavior is unchanged -------------------------------

  it('renders the Render button even when export formats are registered', () => {
    __setExportExtensions({
      outputFormats: [
        { id: 'fmt-json', extensionId: 'ext-a', label: 'Metadata JSON', requiresRender: false, outputExtension: 'json', disabled: false },
      ],
    });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.getByText('Render')).toBeTruthy();
  });

  it('Render button is unchanged and still clickable when export formats are present', () => {
    __setExportExtensions({
      outputFormats: [
        { id: 'fmt-json', extensionId: 'ext-a', label: 'JSON', requiresRender: false, outputExtension: 'json', disabled: false },
        { id: 'fmt-mp4', extensionId: 'ext-b', label: 'MP4', requiresRender: true, outputExtension: 'mp4', disabled: false },
      ],
    });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const renderButton = screen.getByText('Render');
    expect(renderButton).toBeTruthy();
    // Should not be disabled (idle state)
    expect(renderButton.closest('button')).not.toBeDisabled();
  });

  it('keeps Render as the canonical export trigger during the shell transition', () => {
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    __setExportExtensions({
      outputFormats: [
        { id: 'fmt-json', extensionId: 'ext-a', label: 'Metadata JSON', requiresRender: false, outputExtension: 'json', disabled: false },
        { id: 'fmt-mp4', extensionId: 'ext-b', label: 'MP4 Video', requiresRender: true, outputExtension: 'mp4', disabled: false },
      ],
    });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    fireEvent.click(screen.getByText('Export'));
    fireEvent.click(screen.getByText('Metadata JSON'));

    expect(consoleLog).toHaveBeenCalledWith('[Export] Compile-only format: fmt-json (Metadata JSON)');
    expect(__startRender).not.toHaveBeenCalled();
    expect(document.querySelector('[data-video-editor-render-blocker="true"]')).toBeNull();

    fireEvent.click(screen.getByText('Render'));
    expect(__startRender).toHaveBeenCalledTimes(1);

    consoleLog.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// HostContributionErrorBoundary recovery-key regression tests
// ---------------------------------------------------------------------------

describe('TimelineEditorShellCore — HostContributionErrorBoundary recovery keys', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __clearSlotRenderers();
    __clearExportExtensions();
    __clearRuntimeContext();
  });

  const makeExtension = (id: string, contributions: any[]) => ({
    manifest: {
      id,
      name: id,
      version: '1.0.0',
      contributions,
    },
  });

  it('resolves extensionId for slot boundaries from extensionRuntime contributions', () => {
    // Set up runtime context with an extension that contributes to the header slot
    __setRuntimeContext({
      provider: {} as any,
      timelineId: 'test-timeline',
      userId: 'user-1',
      extensions: __exportExtensions,
      extensionRuntime: {
        extensions: [
          makeExtension('com.example.header-ext', [
            { id: 'header-contrib', kind: 'slot', slot: 'header' },
          ]),
        ],
      },
      getRecoveryKey: (extId: string) => (extId === 'com.example.header-ext' ? '5' : '0'),
      incrementRecoveryKey: vi.fn(),
    });

    const headerRenderer = vi.fn(() => <div data-testid="header-content">Header</div>);
    __setSlotRenderers({ header: headerRenderer });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    // The header should render
    expect(screen.getByTestId('header-content')).toBeTruthy();
    // The HostContributionErrorBoundary should have received extensionId via slotOwnerMap
    // We verify this indirectly: the boundary should render normally (no fallback)
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('passes extensionId=undefined when no extension contributes to a slot (legacy fallback)', () => {
    // Runtime context with NO extensionRuntime (no contribution manifests)
    __setRuntimeContext({
      provider: {} as any,
      timelineId: 'test-timeline',
      userId: 'user-1',
      extensions: __exportExtensions,
      // No extensionRuntime
    });

    const headerRenderer = vi.fn(() => <div data-testid="header-content">Header</div>);
    __setSlotRenderers({ header: headerRenderer });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    // Should still render — falls back to legacy ContributionErrorBoundary behavior
    expect(screen.getByTestId('header-content')).toBeTruthy();
  });

  it('maintains slot boundary isolation when one slot crashes', () => {
    const getRecoveryKey = vi.fn((extId: string) => (extId === 'com.example.ext' ? '1' : '0'));
    const incrementRecoveryKey = vi.fn((extId: string) => extId === 'com.example.ext' ? '2' : '0');

    __setRuntimeContext({
      provider: {} as any,
      timelineId: 'test-timeline',
      userId: 'user-1',
      extensions: __exportExtensions,
      extensionRuntime: {
        extensions: [
          makeExtension('com.example.ext', [
            { id: 'header-contrib', kind: 'slot', slot: 'header' },
            { id: 'toolbar-contrib', kind: 'slot', slot: 'toolbar' },
          ]),
        ],
      },
      getRecoveryKey,
      incrementRecoveryKey,
    });

    // Header returns a React element that throws during its own render (catchable by error boundary)
    const CrashingHeader = () => {
      throw new Error('Header crash!');
    };
    const crashingHeader = vi.fn(() => <CrashingHeader />);
    const normalToolbar = vi.fn(() => <div data-testid="toolbar-content">Toolbar OK</div>);

    __setSlotRenderers({ header: crashingHeader, toolbar: normalToolbar });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    // Header should show fallback
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText(/Slot error/)).toBeTruthy();
    // The fallback label contains "Header" as the slot label — verify it's in the alert
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Header');

    // Toolbar should still render normally
    expect(screen.getByTestId('toolbar-content')).toBeTruthy();
    expect(screen.getByText('Toolbar OK')).toBeTruthy();
  });

  it('slotOwnerMap is empty when extensionRuntime is not provided', () => {
    __setRuntimeContext({
      provider: {} as any,
      timelineId: 'test-timeline',
      userId: 'user-1',
      extensions: __exportExtensions,
      // No extensionRuntime
    });

    const headerRenderer = vi.fn(() => <div data-testid="header-content">Header</div>);
    __setSlotRenderers({ header: headerRenderer });

    const { container } = render(<TimelineEditorShellCore timelineId="test-timeline" />);

    // Should render without crash
    expect(screen.getByTestId('header-content')).toBeTruthy();
    // The fallback should not be shown
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('multiple extensions contributing to the same slot use first extension by deterministic order', () => {
    const getRecoveryKey = vi.fn((extId: string) => {
      if (extId === 'com.example.first') return '10';
      if (extId === 'com.example.second') return '20';
      return '0';
    });

    __setRuntimeContext({
      provider: {} as any,
      timelineId: 'test-timeline',
      userId: 'user-1',
      extensions: __exportExtensions,
      extensionRuntime: {
        extensions: [
          makeExtension('com.example.first', [
            { id: 'h1', kind: 'slot', slot: 'header' },
          ]),
          makeExtension('com.example.second', [
            { id: 'h2', kind: 'slot', slot: 'header' },
          ]),
        ],
      },
      getRecoveryKey,
      incrementRecoveryKey: vi.fn(),
    });

    const headerRenderer = vi.fn(() => <div data-testid="header-content">Header</div>);
    __setSlotRenderers({ header: headerRenderer });

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    // Should render normally — the first extension's recovery key (10) should be used
    expect(screen.getByTestId('header-content')).toBeTruthy();
    // getRecoveryKey should have been called by HostContributionErrorBoundary
    // (indirectly via the recovery key lookup)
  });
});

});

// ---------------------------------------------------------------------------
// Host timeline error boundary
// ---------------------------------------------------------------------------

describe('TimelineEditorShellCore — timeline error boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __clearSlotRenderers();
    __clearRuntimeContext();
    __deviceClass = 'desktop';
    __timelineThrows = false;
  });

  afterEach(() => {
    __timelineThrows = false;
  });

  it('contains a timeline render throw and keeps the toolbar alive', () => {
    // React logs the caught error; silence it so the suite output stays readable.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    __timelineThrows = true;

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    // The boundary caught it — the timeline is replaced by the fallback...
    expect(screen.queryByTestId('timeline-editor')).toBeNull();
    expect(document.querySelector('[data-video-editor-timeline-error]')).toBeTruthy();
    expect(screen.getByRole('alert')).toHaveTextContent('Timeline failed to render');

    // ...and the rest of the editor — including the toolbar you would use to
    // undo the edit that produced the bad clip — is still mounted.
    expect(screen.getByLabelText('Zoom out timeline')).toBeTruthy();
    expect(screen.getByLabelText('Zoom in timeline')).toBeTruthy();
    expect(screen.getByText('saved')).toBeTruthy();
    expect(screen.getByTestId('preview-panel')).toBeTruthy();

    consoleError.mockRestore();
  });

  it('re-mounts the timeline subtree when "Reload editor" is activated', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    __timelineThrows = true;

    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.queryByTestId('timeline-editor')).toBeNull();

    // The underlying cause is gone (e.g. the user's undo landed, or a refetch
    // replaced the bad clip); the reload affordance must produce a fresh mount.
    __timelineThrows = false;
    fireEvent.click(screen.getByRole('button', { name: /reload editor/i }));

    expect(screen.getByTestId('timeline-editor')).toBeTruthy();
    expect(document.querySelector('[data-video-editor-timeline-error]')).toBeNull();

    consoleError.mockRestore();
  });

  it('does not wrap the timeline in a fallback when it renders cleanly', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.getByTestId('timeline-editor')).toBeTruthy();
    expect(document.querySelector('[data-video-editor-timeline-error]')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Timeline load failure (the error boundary cannot see this one)
// ---------------------------------------------------------------------------

describe('TimelineEditorShellCore — timeline load error', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __clearSlotRenderers();
    __clearRuntimeContext();
    __deviceClass = 'desktop';
    __chromeOverrides = {};
  });

  afterEach(() => {
    __chromeOverrides = {};
    __editorDataOverrides = {};
  });

  it('renders a load-error card where the timeline goes and keeps the toolbar', () => {
    // A load rejection (malformed bridge payload, dead backend) resolves the
    // query to an error *before* anything renders, so TimelineErrorBoundary
    // never fires. Without this branch the shell mounts an empty editor whose
    // save badge reads "saved".
    __chromeOverrides = {
      loadError: new Error('Astrid bridge returned a malformed timeline payload: config: expected object, received string'),
    };

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.queryByTestId('timeline-editor')).toBeNull();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Unable to load this timeline');
    expect(alert).toHaveTextContent('malformed timeline payload');

    // The toolbar (and therefore the way out — mode/timeline switching) survives.
    expect(screen.getByLabelText('Zoom out timeline')).toBeTruthy();
    expect(screen.getByTestId('preview-panel')).toBeTruthy();
  });

  it('refetches the timeline when the card\'s retry affordance is used', () => {
    const retryLoad = vi.fn();
    __chromeOverrides = { loadError: new Error('bridge unreachable'), retryLoad };

    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));

    expect(retryLoad).toHaveBeenCalledTimes(1);
  });

  it('keeps the last loaded timeline on screen behind the Astrid stopped card, so an unsaved edit does not vanish', () => {
    __chromeOverrides = { loadError: new Error('bridge unreachable') };
    __editorDataOverrides = { resolvedConfig: { output: { fps: 30 }, tracks: [], clips: [] } };
    act(() => setRecoveryCardShowing(true));
    try {
      render(<TimelineEditorShellCore timelineId="test-timeline" />);
      expect(screen.getByTestId('timeline-editor')).toBeTruthy();
      expect(screen.queryByText('Unable to load this timeline')).toBeNull();
      expect(screen.getByLabelText('Zoom out timeline')).toBeTruthy();
    } finally {
      __editorDataOverrides = {};
      act(() => setRecoveryCardShowing(false));
    }
  });

  it('retries the timeline read by itself when the Astrid stopped card clears, and not before', () => {
    const retryLoad = vi.fn();
    __chromeOverrides = { loadError: new Error('bridge unreachable'), retryLoad };
    act(() => setRecoveryCardShowing(true));
    try {
      render(<TimelineEditorShellCore timelineId="test-timeline" />);
      expect(retryLoad).not.toHaveBeenCalled();
      act(() => setRecoveryCardShowing(false));
      expect(retryLoad).toHaveBeenCalledTimes(1);
    } finally {
      act(() => setRecoveryCardShowing(false));
    }
  });

  it.each(['error', 'dirty'] as const)('saves the edit that never got an answer when the Astrid stopped card clears (save status %s), and not before', (saveStatus) => {
    const retryPendingSave = vi.fn();
    __chromeOverrides = { saveStatus, retryPendingSave };
    act(() => setRecoveryCardShowing(true));
    try {
      render(<TimelineEditorShellCore timelineId="test-timeline" />);
      expect(retryPendingSave).not.toHaveBeenCalled();
      act(() => setRecoveryCardShowing(false));
      expect(retryPendingSave).toHaveBeenCalledTimes(1);
    } finally {
      act(() => setRecoveryCardShowing(false));
    }
  });

  it.each(['saved', 'saving', 'retrying'] as const)('does not start a second save when the card clears and the save status is %s', (saveStatus) => {
    const retryPendingSave = vi.fn();
    __chromeOverrides = { saveStatus, retryPendingSave };
    act(() => setRecoveryCardShowing(true));
    try {
      render(<TimelineEditorShellCore timelineId="test-timeline" />);
      act(() => setRecoveryCardShowing(false));
      expect(retryPendingSave).not.toHaveBeenCalled();
    } finally {
      act(() => setRecoveryCardShowing(false));
    }
  });

  it('does not refetch when the card clears and nothing failed to load', () => {
    const retryLoad = vi.fn();
    __chromeOverrides = { loadError: null, retryLoad };
    act(() => setRecoveryCardShowing(true));
    try {
      render(<TimelineEditorShellCore timelineId="test-timeline" />);
      act(() => setRecoveryCardShowing(false));
      expect(retryLoad).not.toHaveBeenCalled();
    } finally {
      act(() => setRecoveryCardShowing(false));
    }
  });

  it('stays quiet while the hosted build\'s Astrid stopped / restarted card is showing, and speaks again when it is gone', () => {
    __chromeOverrides = { loadError: new Error('bridge unreachable') };
    act(() => setRecoveryCardShowing(true));
    try {
      render(<TimelineEditorShellCore timelineId="test-timeline" />);
      expect(screen.queryByText('Unable to load this timeline')).toBeNull();
      // The toolbar is still there.
      expect(screen.getByLabelText('Zoom out timeline')).toBeTruthy();

      act(() => setRecoveryCardShowing(false));
      expect(screen.getByText('Unable to load this timeline')).toBeTruthy();
    } finally {
      act(() => setRecoveryCardShowing(false));
    }
  });
});

// ---------------------------------------------------------------------------
// Touch editing without a mode switcher (Key Invariant 2: move/trim are armed
// from a clip's actions and released with Done)
// ---------------------------------------------------------------------------

describe('TimelineEditorShellCore — touch editing without a mode switcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __clearSlotRenderers();
    __clearRuntimeContext();
    __deviceClass = 'desktop';
    __interactionMode = 'browse';
  });

  afterEach(() => {
    __interactionMode = 'browse';
  });

  it.each(['phone', 'tablet', 'desktop'] as const)('renders no global mode control on %s', (device) => {
    __deviceClass = device;
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    for (const label of ['Browse', 'Select', 'Move', 'Trim']) {
      expect(screen.queryByRole('button', { name: label })).toBeNull();
    }
  });

  it.each([
    ['phone', 'move', 'Drag a clip to move it'],
    ['tablet', 'trim', 'Drag a clip’s edge to trim it'],
  ] as const)('says what to do on %s while %s is armed, and Done returns touch to browse', (device, mode, hint) => {
    __deviceClass = device;
    __interactionMode = mode;
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.getByText(hint)).toBeTruthy();
    const done = screen.getByRole('button', { name: 'Done' });
    // jsdom has no layout, so assert the class that carries the 44px touch minimum:
    // one 36px button with a 44px touch ring on phone and tablet alike.
    expect(done.className).toContain('[@media(pointer:coarse)]:after:-inset-1');
    expect(done.className).toContain('h-9');
    fireEvent.click(done);
    expect(__editorOps.setInteractionMode).toHaveBeenCalledWith('browse');
  });

  it('gives Done the phone row in place of Render while a gesture is armed', () => {
    __deviceClass = 'phone';
    __interactionMode = 'move';
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const row = document.querySelector('[data-toolbar-layout="touch"]') as HTMLElement;
    expect(within(row).getByRole('button', { name: 'Done' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Render' })).toBeNull();
  });

  it('arms nothing on desktop, which is modeless', () => {
    __interactionMode = 'move';
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Touch: shared picture-area tabs and one Inspector for timeline picks
// ---------------------------------------------------------------------------

describe('TimelineEditorShellCore — phone layout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __clearSlotRenderers();
    __clearRuntimeContext();
    __deviceClass = 'phone';
    __interactionMode = 'browse';
    __selectedClipIds = new Set(['clip-1']);
    __editorPreferences = {
      selectedRightPanelId: 'host:properties',
      rightPanelLayoutSlotsByPanelId: { 'host:properties': 'dock' },
      showDataLanes: false,
    };
  });

  afterEach(() => {
    __deviceClass = 'desktop';
    __interactionMode = 'browse';
    __selectedClipIds = new Set();
  });

  it('keeps Render in the document row and the readout, undo and redo with the scrubber', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const row = document.querySelector('[data-toolbar-layout="touch"]') as HTMLElement;
    expect(within(row).getByRole('button', { name: 'Render' })).toBeTruthy();
    const playback = screen.getByTestId('touch-playback-row');
    expect(within(playback).getByText('0.0s')).toBeTruthy();
    expect(within(playback).getByRole('button', { name: 'Undo' })).toBeTruthy();
    expect(within(playback).getByRole('button', { name: 'Redo' })).toBeTruthy();
    // Nothing else claims the toolbar's larger-layout controls.
    for (const label of ['Elements', 'Zoom in timeline', 'Zoom out timeline', 'History']) {
      expect(screen.queryByRole('button', { name: label })).toBeNull();
    }
  });

  it('says nothing about saving while all is saved, and says when it is not', () => {
    const { unmount } = render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.queryByText('Saved')).toBeNull();
    unmount();

    // Nothing is saved before the timeline arrives, so the status waits for it.
    __chromeOverrides = { saveStatus: 'error' };
    __editorDataOverrides = { data: { rows: [], meta: {} } };
    try {
      render(<TimelineEditorShellCore timelineId="test-timeline" />);
      expect(screen.getByRole('status')).toHaveTextContent('Not saved');
    } finally {
      __chromeOverrides = {};
      __editorDataOverrides = {};
    }
  });

  it.each(['phone', 'tablet'] as const)('defaults to Video with three shared 44px tabs on %s', (device) => {
    __deviceClass = device;
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    const tabs = within(screen.getByRole('tablist', { name: 'Right panel surface' })).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Video', 'Inspector', 'Extensions']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    // The header's controls: drawn at 36px with a 44px touch ring.
    for (const tab of tabs) expect(tab.className).toContain(COARSE_TOUCH_TARGET);
    expect(screen.queryByRole('button', { name: 'Panel display' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens Inspector with the clip action grid when a clip is tapped, without a sheet', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    fireEvent.click(screen.getByTestId('mock-clip'));
    expect(screen.getByRole('tab', { name: 'Inspector' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('properties-panel')).toBeVisible();
    expect(screen.getByRole('group', { name: 'Clip actions' })).toBeVisible();
    for (const name of ['Move', 'Trim', 'Split', 'Mute', 'Track up', 'Track down']) {
      expect(screen.getByRole('button', { name })).toBeVisible();
    }
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTestId('timeline-clip-sheet')).toBeNull();
  });

  it('opens Inspector for a track name tap, without a sheet', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    fireEvent.click(screen.getByTestId('mock-track'));
    expect(screen.getByRole('tab', { name: 'Inspector' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('properties-panel')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByTestId('timeline-track-sheet')).toBeNull();
  });

  it('ignores a control inside the clip and an unselected clip while a gesture is armed', () => {
    const { unmount } = render(<TimelineEditorShellCore timelineId="test-timeline" />);
    fireEvent.click(screen.getByRole('button', { name: 'Clip control' }));
    expect(screen.getByRole('tab', { name: 'Video' })).toHaveAttribute('aria-selected', 'true');
    unmount();

    __interactionMode = 'move';
    __selectedClipIds = new Set();
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    fireEvent.click(screen.getByTestId('mock-clip'));
    expect(screen.getByRole('tab', { name: 'Video' })).toHaveAttribute('aria-selected', 'true');
    expect(__editorOps.setInteractionMode).not.toHaveBeenCalled();
  });

  it('opens Inspector on every tap of the same clip after returning to Video', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    for (let tap = 0; tap < 3; tap += 1) {
      fireEvent.click(screen.getByTestId('mock-clip'));
      expect(screen.getByRole('tab', { name: 'Inspector' })).toHaveAttribute('aria-selected', 'true');
      fireEvent.click(screen.getByRole('tab', { name: 'Video' }));
    }
  });

  it.each(['move', 'trim'] as const)('tapping the selected clip while %s is armed releases it and opens Inspector', (mode) => {
    __interactionMode = mode;
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    fireEvent.click(screen.getByTestId('mock-clip'));
    expect(__editorOps.setInteractionMode).toHaveBeenCalledWith('browse');
    expect(screen.getByRole('tab', { name: 'Inspector' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows admitted extension panels and keeps the player mounted and playing through every tab', () => {
    __assetPanels = [{ id: 'transcript', extensionId: 'ext.transcript', label: 'Transcript', placement: 'asset-panel', render: () => null }];
    __editorDataOverrides = { data: { rows: [], meta: {} } };
    try {
      render(<TimelineEditorShellCore timelineId="test-timeline" />);
      const player = screen.getByTestId('preview-portal');
      const preview = screen.getByTestId('preview-panel');
      fireEvent.click(player);
      expect(player).toHaveAttribute('data-playing', 'true');
      fireEvent.click(screen.getByRole('tab', { name: /Inspector/ }));
      fireEvent.click(screen.getByRole('tab', { name: 'Extensions' }));
      expect(screen.getByRole('button', { name: 'Displayed extension' })).toHaveTextContent('Transcript');
      expect(screen.getByTestId('asset-panel-surface')).toBeVisible();
      fireEvent.click(screen.getByRole('tab', { name: 'Video' }));
      expect(screen.getByTestId('preview-panel')).toBe(preview);
      expect(screen.getByTestId('preview-portal')).toBe(player);
      expect(player).toHaveAttribute('data-playing', 'true');
      expect(__playerMount).toHaveBeenCalledTimes(1);
      expect(__playerUnmount).not.toHaveBeenCalled();
    } finally {
      __assetPanels = [];
      __editorDataOverrides = {};
    }
  });

  it('opens Astrid and the gallery from its own bar, and the app\'s floating pane tabs step aside', () => {
    const { unmount } = render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(paneControlsHosted()).toBe(true);

    const bar = screen.getByTestId('touch-agent-bar');
    fireEvent.click(within(bar).getByRole('button', { name: /Ask Astrid/ }));
    expect(vi.mocked(dispatchAppEvent)).toHaveBeenLastCalledWith('openAgentComposer');
    fireEvent.click(within(bar).getByRole('button', { name: 'Open gallery' }));
    expect(vi.mocked(dispatchAppEvent)).toHaveBeenLastCalledWith('openGenerationsPane');

    unmount();
    expect(paneControlsHosted()).toBe(false);
  });

  it('has no Text button in the bar: Gallery and Ask Astrid only', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    const bar = screen.getByTestId('touch-agent-bar');
    expect(within(bar).queryByRole('button', { name: 'Add text' })).toBeNull();
    expect(within(bar).getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent)).toEqual([
      'Open gallery',
      'Ask Astrid…',
    ]);
  });

  it('says on the bar when Astrid is working, and the bar still opens the chat', () => {
    const { unmount } = render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(within(screen.getByTestId('touch-agent-bar')).getByRole('button', { name: /Ask Astrid/ })).toBeTruthy();
    unmount();

    __agentActions = { isAgentWorking: true };
    try {
      render(<TimelineEditorShellCore timelineId="test-timeline" />);
      const bar = screen.getByTestId('touch-agent-bar');
      expect(within(bar).queryByText(/Ask Astrid/)).toBeNull();
      fireEvent.click(within(bar).getByRole('button', { name: /Astrid is working/ }));
      expect(vi.mocked(dispatchAppEvent)).toHaveBeenLastCalledWith('openAgentComposer');
    } finally {
      __agentActions = null;
    }
  });

  it('gives a tablet the same touch shell: Astrid bar, hosted pane tabs and picture tabs', () => {
    __deviceClass = 'tablet';
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(document.querySelector('main[data-shell-layout="touch"]')).not.toBeNull();
    expect(screen.getByTestId('touch-agent-bar')).toBeTruthy();
    expect(paneControlsHosted()).toBe(true);
  });

  it('keeps the app\'s pane tabs on desktop', () => {
    __deviceClass = 'desktop';
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.queryByTestId('touch-agent-bar')).toBeNull();
    expect(paneControlsHosted()).toBe(false);
  });

  it.each([
    ['the full desktop layout', false],
    ['the condensed desktop layout', true],
  ] as const)('keeps regular padding around the collapsed pane grips on %s', (_name, forceCondensed) => {
    __deviceClass = 'desktop';
    render(<TimelineEditorShellCore timelineId="test-timeline" forceCondensed={forceCondensed} />);
    const main = document.querySelector('main') as HTMLElement;
    expect(main).toHaveClass('p-3');
    expect(main.style.paddingInlineEnd).toBe('');
    expect(main.style.paddingInlineStart).toBe('');
    // jsdom rewrites env(); the browser resolves it to the safe-area inset.
    expect(main.style.paddingBottom).toMatch(/^calc\(12px \+ env\(/);
  });

  it.each(['phone', 'tablet'] as const)('reserves no pane-tab band on the %s touch shell: it hosts the entry points', (device) => {
    __deviceClass = device;
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    const main = document.querySelector('main[data-shell-layout="touch"]') as HTMLElement;
    expect(main.style.paddingInlineEnd).toBe('');
    expect(main.style.paddingInlineStart).toBe('');
    expect(main.style.paddingBottom).toBe('');
  });

  it.each(['Move', 'Trim'] as const)('keeps Inspector through %s and Done; clearing the pick returns to Video', (action) => {
    // A new callback stands in for the mocked store notification to the memoised shell.
    const renderShell = () => <TimelineEditorShellCore timelineId="test-timeline" onNavigateHome={vi.fn()} />;
    const { rerender } = render(renderShell());
    fireEvent.click(screen.getByTestId('mock-clip'));
    fireEvent.click(screen.getByRole('button', { name: action }));
    expect(__editorOps.setInteractionMode).toHaveBeenCalledWith(action.toLowerCase());
    __interactionMode = action === 'Move' ? 'move' : 'trim';
    rerender(renderShell());
    expect(screen.getByRole('tab', { name: 'Inspector' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(__editorOps.setInteractionMode).toHaveBeenLastCalledWith('browse');
    __interactionMode = 'browse';
    rerender(renderShell());
    expect(screen.getByRole('tab', { name: 'Inspector' })).toHaveAttribute('aria-selected', 'true');
    // Closed or deleted: nothing is picked any more, so the picture comes back.
    __selectedClipIds = new Set();
    rerender(renderShell());
    expect(screen.getByRole('tab', { name: 'Video' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays on Inspector when the pick moves from a clip to a track name', () => {
    const renderShell = () => <TimelineEditorShellCore timelineId="test-timeline" onNavigateHome={vi.fn()} />;
    const { rerender } = render(renderShell());
    fireEvent.click(screen.getByTestId('mock-clip'));
    fireEvent.click(screen.getByTestId('mock-track'));
    __selectedClipIds = new Set();
    __selectedTrackId = 'V1';
    try {
      rerender(renderShell());
      expect(screen.getByRole('tab', { name: 'Inspector' })).toHaveAttribute('aria-selected', 'true');
    } finally {
      __selectedTrackId = null;
    }
  });

  it('keeps Inspector open when it was opened by hand with nothing picked', () => {
    __selectedClipIds = new Set();
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    fireEvent.click(screen.getByRole('tab', { name: 'Inspector' }));
    expect(screen.getByRole('tab', { name: 'Inspector' })).toHaveAttribute('aria-selected', 'true');
  });

  it.each(['phone', 'tablet'] as const)('returns to Video on %s when the playhead is moved by hand, not by playback', (device) => {
    __deviceClass = device;
    // A fresh prop each time gets past the shell's memo, as a store update would.
    const renderShell = () => <TimelineEditorShellCore timelineId="test-timeline" onNavigateHome={vi.fn()} />;
    const { rerender } = render(renderShell());
    // Named "Inspector — selection available" while a picked clip waits behind Video.
    const inspector = () => screen.getByRole('tab', { name: /^Inspector/ });
    const video = () => screen.getByRole('tab', { name: 'Video' });

    // Playback (or an agent's edit) moves the playhead: the Inspector stays.
    fireEvent.click(inspector());
    act(() => __setPlaybackTime(4));
    expect(inspector()).toHaveAttribute('aria-selected', 'true');

    // The scrubber under the picture.
    fireEvent.keyDown(within(screen.getByTestId('touch-playback-row')).getByRole('slider'), { key: 'ArrowRight' });
    expect(__seek).toHaveBeenCalled();
    expect(video()).toHaveAttribute('aria-selected', 'true');

    // A tap or a drag on the timeline ruler.
    fireEvent.click(inspector());
    expect(inspector()).toHaveAttribute('aria-selected', 'true');
    __editorDataOverrides = { gestureOwner: 'ruler' };
    try {
      rerender(renderShell());
      expect(video()).toHaveAttribute('aria-selected', 'true');
    } finally {
      __editorDataOverrides = {};
    }
  });

  it('leaves the desktop sidebar on Inspector when the ruler moves the playhead', () => {
    __deviceClass = 'desktop';
    const renderShell = () => <TimelineEditorShellCore timelineId="test-timeline" forceCondensed onNavigateHome={vi.fn()} />;
    const { rerender } = render(renderShell());
    const inspector = () => within(screen.getByRole('region', { name: 'Video editor right panel' })).getByRole('tab', { name: /^Inspector/ });
    fireEvent.click(inspector());
    expect(inspector()).toHaveAttribute('aria-selected', 'true');
    __editorDataOverrides = { gestureOwner: 'ruler' };
    try {
      rerender(renderShell());
      expect(inspector()).toHaveAttribute('aria-selected', 'true');
    } finally {
      __editorDataOverrides = {};
    }
  });
});

// ---------------------------------------------------------------------------
// Diverged (409) banner (plan-v5 B4)
// ---------------------------------------------------------------------------

describe('TimelineEditorShellCore — diverged conflict banner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __clearSlotRenderers();
    __clearRuntimeContext();
    __deviceClass = 'desktop';
    __chromeOverrides = {};
  });

  afterEach(() => {
    __chromeOverrides = {};
    __conflictDialog = {};
  });

  it('FIX16-R2-UNDO-UI offers Copy when a permanent refusal opens the conflict dialog', async () => {
    const copyRejectedSave = vi.fn().mockResolvedValue(true);
    __chromeOverrides = { isConflictExhausted: true, permanentSaveRejection: true,
      saveNotice: 'The Runtime refused this Undo.', copyRejectedSave };
    __conflictDialog = { isOpen: true };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.queryByText('This timeline changed somewhere else')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Copy my change out' }));
    await waitFor(() => expect(screen.getByText('Keep a copy of your unsaved change')).toBeInTheDocument());
    expect(copyRejectedSave).toHaveBeenCalledTimes(1);
  });

  it('renders the diverged banner with the keep-mine and use-latest choices', () => {
    const reload = vi.fn();
    const keepMine = vi.fn();
    __chromeOverrides = {
      isConflictExhausted: true,
      reloadFromServer: reload,
      retrySaveAfterConflict: keepMine,
    };

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.getByText('Keep your changes, or switch to the latest version.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use latest version' }));
    expect(reload).toHaveBeenCalled();
    expect(keepMine).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep my changes' }));
    expect(keepMine).toHaveBeenCalled();
  });

  it('shows the diverged banner as a choice, in neutral colours, never destructive red', () => {
    __chromeOverrides = { isConflictExhausted: true };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const banner = screen.getByText('Keep your changes, or switch to the latest version.').closest('[role="alert"]') as HTMLElement;
    expect(banner.className).toContain('text-foreground');
    expect(banner.className).not.toContain('destructive');
  });

  it('makes keeping the person\'s changes the primary choice, and switching to the latest version the outline one', () => {
    __chromeOverrides = { isConflictExhausted: true };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.getByRole('button', { name: 'Keep my changes' }).className).toContain('bg-primary');
    expect(screen.getByRole('button', { name: 'Use latest version' }).className).not.toContain('bg-primary');
  });

  it('offers the choice in one place only: the dialog while it is open, the inline bar once it was dismissed', () => {
    __chromeOverrides = { isConflictExhausted: true };
    __conflictDialog = { isOpen: true };
    const { unmount } = render(<TimelineEditorShellCore timelineId="test-timeline" />);

    // Open: the dialog alone has the buttons, and the bar says nothing beside it.
    expect(screen.getAllByRole('button', { name: 'Keep my changes' }, { hidden: true })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Use latest version' }, { hidden: true })).toHaveLength(1);
    expect(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Keep my changes' })).toBeTruthy();
    expect(screen.getAllByText('Keep your changes, or switch to the latest version.')).toHaveLength(1);
    unmount();

    // Dismissed (Escape): the bar is the way back to the same choice, and the dialog is gone.
    __conflictDialog = { isOpen: false };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Keep my changes' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Use latest version' })).toHaveLength(1);
  });

  it('does not render the diverged banner when clean', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.queryByText('Keep your changes, or switch to the latest version.')).toBeNull();
  });

  it('the save conflict dialog says the timeline changed somewhere else, with Keep my changes as its primary action', () => {
    const keepLocalChanges = vi.fn();
    const discardAndReload = vi.fn();
    __conflictDialog = { isOpen: true, keepLocalChanges, discardAndReload };

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText('This timeline changed somewhere else')).toBeTruthy();
    expect(within(dialog).getByText('Keep your changes, or switch to the latest version.')).toBeTruthy();
    const keep = within(dialog).getByRole('button', { name: 'Keep my changes' });
    const latest = within(dialog).getByRole('button', { name: 'Use latest version' });
    expect(keep.className).toContain('bg-primary');
    expect(latest.className).not.toContain('bg-primary');
    fireEvent.click(latest);
    expect(discardAndReload).toHaveBeenCalledOnce();
    expect(keepLocalChanges).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Keep my changes' }));
    expect(keepLocalChanges).toHaveBeenCalledOnce();
  });
});

// ---------------------------------------------------------------------------
// Recovery draft (plan-v5 B9)
// ---------------------------------------------------------------------------

describe('TimelineEditorShellCore — recovery draft banner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __clearSlotRenderers();
    __clearRuntimeContext();
    __deviceClass = 'desktop';
    __chromeOverrides = {};
  });

  afterEach(() => {
    __chromeOverrides = {};
  });

  it('R13 offers Restore and Discard for an IndexedDB recovery record', () => {
    const restore = vi.fn();
    const discard = vi.fn();
    __chromeOverrides = {
      recoveryDraft: { updatedAt: '2026-11-20T12:00:00.000Z', baseVersion: 5 },
      recoveryRestoreAllowed: true,
      retryRecoveredDraft: restore,
      discardRecoveredDraft: discard,
    };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getByRole('alert')).toHaveTextContent('We kept your unsaved edit.');
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(restore).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(discard).toHaveBeenCalledTimes(1);
  });

  it('R13 keeps FIX-16 rejection actions visible and hides generic Restore after rejection', () => {
    __chromeOverrides = {
      recoveryDraft: { updatedAt: '2026-11-20T12:00:00.000Z', baseVersion: 5 },
      recoveryRestoreAllowed: true,
      saveNotice: 'This change is too large to save. Your changes are kept here but have not been saved.',
      permanentSaveRejection: true,
      copyRejectedSave: vi.fn(),
      reloadFromServer: vi.fn(),
    };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getByRole('button', { name: 'Copy my change out' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Discard and reload the saved version' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Restore' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  });

  it('R13 makes Restore the primary action for an eligible recovered draft', () => {
    __chromeOverrides = {
      recoveryDraft: { updatedAt: '2026-11-20T12:00:00.000Z', baseVersion: 5 },
      recoveryRestoreAllowed: true,
    };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getByRole('alert')).toHaveTextContent('We kept your unsaved edit.');
    expect(screen.getByRole('button', { name: 'Restore' }).className).toContain('bg-primary');
    expect(screen.getByRole('button', { name: 'Discard' }).className).not.toContain('bg-primary');
  });

  it('R13 hides the recovery notice while keeping FIX-16 stop copy after permanent rejection', () => {
    __chromeOverrides = {
      recoveryDraft: { updatedAt: '2026-11-20T12:00:00.000Z', baseVersion: 5 },
      recoveryRestoreAllowed: true,
      saveNotice: 'This change is too large to save. Your changes are kept here but have not been saved.',
      permanentSaveRejection: true,
      copyRejectedSave: vi.fn(),
      reloadFromServer: vi.fn(),
    };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getByRole('alert').textContent).toContain('This change is too large to save.');
    expect(screen.queryByText('We kept your unsaved edit.')).toBeNull();
  });

  it('offers Save them and Discard for a recovered draft, naming only the time of day', () => {
    const retry = vi.fn();
    const discard = vi.fn();
    const updatedAt = '2026-08-11T21:00:00.000Z';
    __chromeOverrides = {
      recoveryDraft: { updatedAt, baseVersion: 159 },
      retryRecoveredDraft: retry,
      discardRecoveredDraft: discard,
    };

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const time = new Date(updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    expect(screen.getByText(`You have unsaved changes from ${time}.`)).toBeTruthy();
    expect(screen.queryByText(/previous session|draft from|Retry or Discard/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save them' }));
    expect(retry).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(discard).toHaveBeenCalled();
  });

  it('shows a persistent watchdog alert with Retry save when the bridge never acknowledged an edit', () => {
    const retryWatchdog = vi.fn();
    __chromeOverrides = { watchdogTripped: true, watchdogReason: 'timeout', retryWatchdog };

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(screen.getByRole('alert').textContent).toMatch(/changes have not been saved/i);
    fireEvent.click(screen.getByRole('button', { name: 'Retry save' }));
    expect(retryWatchdog).toHaveBeenCalled();
  });

  it('FIX16-UI offers the exact copy and explicit discard actions only for permanent rejection', async () => {
    const copyRejectedSave = vi.fn().mockResolvedValue(true);
    const reloadFromServer = vi.fn().mockResolvedValue(undefined);
    __chromeOverrides = {
      saveNotice: 'This change is too large to save. Your changes are kept here but have not been saved.',
      permanentSaveRejection: true,
      copyRejectedSave, reloadFromServer,
    };
    const view = render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getByRole('alert').textContent).toContain('This change is too large to save.');
    const copy = screen.getByRole('button', { name: 'Copy my change out' });
    const discard = screen.getByRole('button', { name: 'Discard and reload the saved version' });
    expect(reloadFromServer).not.toHaveBeenCalled();
    fireEvent.click(copy);
    expect(copyRejectedSave).toHaveBeenCalledTimes(1);
    expect(reloadFromServer).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText('Keep a copy of your unsaved change')).toBeInTheDocument());
    expect(reloadFromServer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep my unsaved edits' }));
    expect(reloadFromServer).not.toHaveBeenCalled();
    // The other option is also an explicit, independently available action.
    fireEvent.click(discard);
    expect(reloadFromServer).toHaveBeenCalledTimes(1);
    expect(reloadFromServer).toHaveBeenCalledWith({ discardRefusedSave: true });
    view.unmount();

    __chromeOverrides = {
      saveNotice: 'Save not acknowledged',
      permanentSaveRejection: false,
      copyRejectedSave, reloadFromServer,
    };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.queryByRole('button', { name: 'Copy my change out' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Discard and reload the saved version' })).toBeNull();
  });

  it('hides generic recovery Save them and Discard controls for a permanently rejected draft', () => {
    __chromeOverrides = {
      recoveryDraft: { updatedAt: '2026-10-08T13:43:57Z', baseVersion: 1 },
      permanentSaveRejection: true,
    };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.queryByRole('button', { name: 'Save them' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
  });

  it('FIX16-UI confirms an exported file before canonical reload, never on download alone', async () => {
    const copyRejectedSave = vi.fn().mockResolvedValue(true);
    const reloadFromServer = vi.fn().mockResolvedValue(undefined);
    __chromeOverrides = {
      saveNotice: 'Not saved: invalid request.',
      permanentSaveRejection: true, copyRejectedSave, reloadFromServer,
    };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy my change out' }));
    await waitFor(() => expect(screen.getByText('Keep a copy of your unsaved change')).toBeInTheDocument());
    expect(reloadFromServer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'I saved the file — reload the saved version' }));
    expect(reloadFromServer).toHaveBeenCalledTimes(1);
    expect(reloadFromServer).toHaveBeenCalledWith({ discardRefusedSave: true });
  });

  it('FIX16-UI keeps edits untouched when a file export fails to start', async () => {
    const copyRejectedSave = vi.fn().mockResolvedValue(false);
    const reloadFromServer = vi.fn().mockResolvedValue(undefined);
    __chromeOverrides = {
      saveNotice: 'Not saved: invalid request.',
      permanentSaveRejection: true, copyRejectedSave, reloadFromServer,
    };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy my change out' }));
    await waitFor(() => expect(copyRejectedSave).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Keep a copy of your unsaved change')).toBeNull();
    expect(reloadFromServer).not.toHaveBeenCalled();
  });

  it('does not render the recovery banner without a draft', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.queryByText(/You have unsaved changes/)).toBeNull();
  });
  it('hides recovery controls while the conflict surface is active', () => {
    __chromeOverrides = {
      isConflictExhausted: true,
      recoveryDraft: { updatedAt: '2026-10-08T13:43:57Z', baseVersion: 1 },
    };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getByText('Keep your changes, or switch to the latest version.')).toBeTruthy();
    expect(screen.queryByText(/You have unsaved changes/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save them' })).toBeNull();
  });
  it('marks unknown recovery provenance and disables Save them', () => {
    const retry = vi.fn();
    __chromeOverrides = {
      recoveryDraft: { updatedAt: '2026-10-08T13:43:57Z', baseVersion: 1, retryAllowed: false },
      retryRecoveredDraft: retry,
    };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getByText(/original editing head is unknown/i)).toBeTruthy();
    const button = screen.getByRole('button', { name: 'Save them' });
    expect(button.hasAttribute('disabled')).toBe(true);
    fireEvent.click(button);
    expect(retry).not.toHaveBeenCalled();
  });
});
describe('TimelineEditorShellCore — the save bar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __clearSlotRenderers();
    __clearRuntimeContext();
    __deviceClass = 'desktop';
    __chromeOverrides = {};
  });

  afterEach(() => {
    __chromeOverrides = {};
  });

  it.each([
    ['refused', 'The Runtime did not accept this change.'],
    ['waiting', 'The Runtime is not answering. Your changes are kept.'],
    ['recovered', 'You have unsaved changes.'],
  ] as const)('shows a %s save with Try again and Discard, wired to the one pair of actions', async (kind, headline) => {
    const tryAgain = vi.fn();
    const discardUnsaved = vi.fn();
    __chromeOverrides = { saveBar: { kind, headline }, tryAgain, discardUnsaved };

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const bar = screen.getByText(headline).closest('[role="alert"]') as HTMLElement;
    expect(bar.getAttribute('data-save-bar')).toBe(kind);
    expect(within(bar).getAllByRole('button').map((button) => button.textContent)).toEqual(['Try again', 'Discard']);
    fireEvent.click(within(bar).getByRole('button', { name: 'Try again' }));
    expect(tryAgain).toHaveBeenCalledOnce();
    expect(discardUnsaved).not.toHaveBeenCalled();
    // Both buttons wait while an action runs, then are usable again.
    await waitFor(() => expect(within(bar).getByRole('button', { name: 'Discard' })).not.toBeDisabled());
    fireEvent.click(within(bar).getByRole('button', { name: 'Discard' }));
    expect(discardUnsaved).toHaveBeenCalledOnce();
  });

  it('shows a gone timeline in plain words, with no Try again that cannot succeed', () => {
    __chromeOverrides = {
      saveBar: { kind: 'refused', headline: MISSING_TIMELINE_COPY, action: 'none' },
      tryAgain: vi.fn(), discardUnsaved: vi.fn(),
    };

    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const bar = screen.getByText(MISSING_TIMELINE_COPY).closest('[role="alert"]') as HTMLElement;
    expect(bar.getAttribute('data-save-bar')).toBe('refused');
    expect(within(bar).queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(within(bar).getByRole('button', { name: 'Discard' })).toBeInTheDocument();
  });

  it('names only the time of day for a recovered draft', () => {
    const since = '2026-08-11T21:00:00.000Z';
    __chromeOverrides = { saveBar: { kind: 'recovered', headline: 'You have unsaved changes.', since } };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    const time = new Date(since).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    expect(screen.getByText(`You have unsaved changes. Since ${time}.`)).toBeTruthy();
  });

  it('keeps rejection export confirmation and eligible Restore beside an actual save bar', async () => {
    const copyRejectedSave = vi.fn().mockResolvedValue(true);
    const reloadFromServer = vi.fn().mockResolvedValue(undefined);
    __chromeOverrides = {
      saveBar: { kind: 'refused', headline: 'Rejected by server', action: 'pending' },
      saveNotice: 'Not saved: invalid request.', permanentSaveRejection: true,
      copyRejectedSave, reloadFromServer,
    };
    const view = render(<TimelineEditorShellCore timelineId="test-timeline" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy my change out' }));
    await waitFor(() => expect(screen.getByText('Keep a copy of your unsaved change')).toBeInTheDocument());
    expect(reloadFromServer).not.toHaveBeenCalled();
    view.unmount();

    const restore = vi.fn();
    const discard = vi.fn();
    __chromeOverrides = {
      saveBar: { kind: 'waiting', headline: 'Save awaiting confirmation', action: 'watchdog' },
      recoveryDraft: { updatedAt: '2026-11-20T12:00:00.000Z', baseVersion: 5 },
      recoveryRestoreAllowed: true, retryRecoveredDraft: restore, discardRecoveredDraft: discard,
    };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(screen.getByRole('alert')).toHaveTextContent('We kept your unsaved edit.');
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(restore).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Discard' })).toBeInTheDocument();
  });

  it('shows nothing, and no dialog, when nothing is unsaved', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expect(document.querySelector('[data-save-bar]')).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});


  it('does not snap a live dataItem target back to the timeline placeholder (groken LIVE-1)', () => {
    __liveInspectorTarget.value = {
      kind: 'dataItem' as const,
      laneId: 'transcript',
      itemId: 'a:c1:0',
    };
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    // Empty selection derives {kind:'timeline'}; the host-owned-kind guard
    // must NOT write that placeholder over the extension's live target.
    expect(__editorOps.setInspectorTarget).not.toHaveBeenCalledWith({ kind: 'timeline' });
  });

  it('preserves a selected occurrence but lets a different track take over the inspector', () => {
    __useActualTargetEquality = true;
    __selectedTrackId = 'V1';
    __liveInspectorTarget.value = {
      kind: 'shotOccurrence' as const,
      occurrenceId: 'occurrence-opening',
      shotId: 'shot-opening',
      revisionId: 'revision-opening',
      parentDocumentId: 'timeline-1',
      shotName: 'Opening',
      trackId: 'V1',
      start: 0,
      end: 2,
    };
    const { unmount } = render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(__editorOps.setInspectorTarget).not.toHaveBeenCalled();

    unmount();
    vi.clearAllMocks();
    __selectedTrackId = 'V2';
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    expect(__editorOps.setInspectorTarget).toHaveBeenCalledWith({ kind: 'track', trackId: 'V2' });
  });


it('derives a mixed read-only target and declines media keyboard mutations', () => {
  __selectedClipIds = new Set(['clip-a', 'clip-b']);
  __selectedDataItems = [{ laneId: 'transcript', itemId: 'segment@clip-a' }];
  __editorOps.applyEdit.mockClear(); __editorOps.handleDeleteClips.mockClear(); __editorOps.handleToggleMuteClips.mockClear(); __editorOps.handleSplitSelectedClip.mockClear();
  const view = render(<TimelineEditorShellCore timelineId="mixed-timeline" />);
  const options = vi.mocked(useKeyboardShortcuts).mock.calls.at(-1)![0];
  expect(options.hasSelectedClip).toBe(false);
  expect(options.canMoveSelectedClipToTrack).toBe(false);
  options.deleteSelectedClip(); options.nudgeSelectedClipsInTime(1); options.toggleMute(); options.splitSelectedClip();
  expect(__editorOps.applyEdit).not.toHaveBeenCalled();
  expect(__editorOps.handleDeleteClips).not.toHaveBeenCalled();
  expect(__editorOps.handleToggleMuteClips).not.toHaveBeenCalled();
  expect(__editorOps.handleSplitSelectedClip).not.toHaveBeenCalled();
  expect(__editorOps.setInspectorTarget).toHaveBeenCalledWith({ kind: 'selection', clipIds: ['clip-a', 'clip-b'], dataItems: __selectedDataItems });
  view.unmount(); __selectedClipIds = new Set(); __selectedDataItems = [];
});

// ---------------------------------------------------------------------------
// Plan 24 R1.2 Slice 2 — the desktop stack rows render from registry order
// ---------------------------------------------------------------------------
/**
 * A probe that reads the shell's *own* providers from inside them: the real
 * panel registry and the real layout operations the production shell created.
 * It is mounted through `renderPreviewOverlay`, so nothing here supplies a
 * stand-in registry or injects layout state — the shell under test is the
 * production `<TimelineEditorShellCore/>`.
 */
interface DesktopStackProbe {
  registry: PanelSlotRegistryApi;
  operations: LayoutOperations;
}

function ShellProviderProbe({ onReady }: { onReady: (probe: DesktopStackProbe) => void }) {
  const registry = usePanelRegistry();
  const operations = useLayoutOperations();
  useEffect(() => {
    onReady({ registry, operations });
  });
  return null;
}

describe('TimelineEditorShellCore — R1.2 desktop stack rows follow registry order', () => {
  beforeEach(() => {
    __clearRuntimeContext();
    __deviceClass = 'desktop';
    __assetPanels = [];
    __editorPreferences = {
      selectedRightPanelId: 'host:properties',
      rightPanelLayoutSlotsByPanelId: {},
      showDataLanes: false,
    };
  });

  afterEach(() => {
    __deviceClass = 'desktop';
  });

  it('swaps the stage and timeline grid rows on a movePanel reorder, keeping both hosts mounted', () => {
    const probeRef: { current: DesktopStackProbe | null } = { current: null };
    render(
      <TimelineEditorShellCore
        timelineId="test-timeline"
        renderPreviewOverlay={() => (
          <ShellProviderProbe onReady={(probe) => { probeRef.current = probe; }} />
        )}
      />,
    );
    const probe = probeRef.current;
    expect(probe).not.toBeNull();

    const stageRegion = document.querySelector<HTMLElement>('[data-panel-region="stage"]')!;
    const timelineRegion = document.querySelector<HTMLElement>('[data-panel-region="timeline"]')!;
    const grid = document.querySelector<HTMLElement>('main.video-editor-panel-grid')!;
    // The declared default: the preview stage is the top region, the timeline the
    // bottom one, exactly the grid the shell has always drawn.
    expect(stageRegion.style.gridRow).toBe('1');
    expect(timelineRegion.style.gridRow).toBe('3');

    // A recorded box is a real track, so the template's order is observable too.
    act(() => {
      probe!.registry.setPanelSizeBox(PANEL_PREVIEW_STAGE, { width: 700, height: 400 });
      probe!.registry.setPanelSizeBox(PANEL_TIMELINE, { width: 900, height: 300 });
    });
    const templateBefore = grid.style.gridTemplateRows;
    expect(templateBefore).toContain('400px');
    expect(templateBefore).toContain('300px');

    const stageHost = probe!.registry.hostNode(PANEL_PREVIEW_STAGE);
    const timelineHost = probe!.registry.hostNode(PANEL_TIMELINE);
    expect(stageHost?.isConnected).toBe(true);
    expect(timelineHost?.isConnected).toBe(true);

    // The conversational / drag reorder: the same `movePanel` both run.
    act(() => {
      probe!.operations.movePanel(PANEL_TIMELINE, { before: PANEL_PREVIEW_STAGE });
    });

    // The rendered rows swap: the timeline region takes the top row and the
    // preview stage the bottom, and the template is rebuilt in that same order
    // (the top track carries the timeline's box, the bottom the stage's).
    expect(timelineRegion.style.gridRow).toBe('1');
    expect(stageRegion.style.gridRow).toBe('3');
    const templateAfter = grid.style.gridTemplateRows;
    expect(templateAfter).not.toBe(templateBefore);
    expect(templateAfter.indexOf('300px')).toBeLessThan(templateAfter.indexOf('400px'));

    // A move is a placement, never a remount: the same host nodes, still live.
    expect(probe!.registry.hostNode(PANEL_PREVIEW_STAGE)).toBe(stageHost);
    expect(probe!.registry.hostNode(PANEL_TIMELINE)).toBe(timelineHost);
    expect(stageHost?.isConnected).toBe(true);
    expect(timelineHost?.isConnected).toBe(true);
  });

  it('gives the inspector region a real measured box, resolved by intersection', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" />);

    const region = document.querySelector<HTMLElement>('[data-panel-region="inspector"]');
    expect(region).not.toBeNull();
    expect(region!.getAttribute('data-panel-drop-id')).toBe(PANEL_INSPECTOR);
    // Not `display: contents`: the region carries its own box, sized to the
    // dock's inspector body, so a browser measures a real allocation.
    expect(region!.className).not.toContain('contents');
    expect(region!.className).toContain('h-full');

    // jsdom has no layout; supply the box a real renderer would produce for the
    // region's own allocation and assert the release resolves it by intersection.
    region!.getBoundingClientRect = () => new DOMRect(0, 0, 320, 600);
    const rects = measurePanelDropRects(document);
    const inspector = rects.find((rect) => rect.panelId === PANEL_INSPECTOR);
    expect(inspector).toBeDefined();
    expect(inspector!.width).toBeGreaterThan(0);
    expect(inspector!.height).toBeGreaterThan(0);
    expect(resolvePanelDropSlot(PANEL_TIMELINE, rects, { x: 5, y: 5 })).toBe(inspector);
  });
});

describe('TimelineEditorShellCore — R1.2 condensed and touch branches expose the regions', () => {
  beforeEach(() => {
    __clearRuntimeContext();
    __deviceClass = 'desktop';
    __assetPanels = [];
    __editorPreferences = {
      selectedRightPanelId: 'host:properties',
      rightPanelLayoutSlotsByPanelId: {},
      showDataLanes: false,
    };
  });

  afterEach(() => {
    __deviceClass = 'desktop';
  });

  /** R1.2 (Slice 3) — the branch really places each participating region as a box
   *  the drag driver's own reader finds, carrying the same grip the desktop
   *  branch binds, so a region is dragged here exactly as it is on desktop. */
  const expectRegions = () => {
    const ids = measurePanelDropRects(document).map((rect) => rect.panelId);
    expect(ids).toEqual(expect.arrayContaining([PANEL_PREVIEW_STAGE, PANEL_TIMELINE]));
    expect(document.querySelector(`[data-testid="region-grip-${PANEL_PREVIEW_STAGE}"]`)).not.toBeNull();
    expect(document.querySelector(`[data-testid="region-grip-${PANEL_TIMELINE}"]`)).not.toBeNull();
  };

  it('resolves a release to the region it landed on in the condensed layout', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" forceCondensed />);
    expectRegions();

    // jsdom has no layout; give the two regions the boxes a browser would, then
    // assert a release resolves the region under the pointer through the same
    // reader the drag driver runs, so this is the production path, not a copy.
    const stage = document.querySelector<HTMLElement>(`[data-panel-drop-id="${PANEL_PREVIEW_STAGE}"]`)!;
    const timeline = document.querySelector<HTMLElement>(`[data-panel-drop-id="${PANEL_TIMELINE}"]`)!;
    stage.getBoundingClientRect = () => new DOMRect(0, 0, 640, 360);
    timeline.getBoundingClientRect = () => new DOMRect(0, 400, 1200, 300);

    const rects = measurePanelDropRects(document);
    expect(resolvePanelDropSlot(PANEL_TIMELINE, rects, { x: 10, y: 10 }))
      .toBe(rects.find((rect) => rect.panelId === PANEL_PREVIEW_STAGE));
    expect(resolvePanelDropSlot(PANEL_PREVIEW_STAGE, rects, { x: 10, y: 500 }))
      .toBe(rects.find((rect) => rect.panelId === PANEL_TIMELINE));
  });

  it('places the stage and timeline as real drop targets in the touch layout', () => {
    __deviceClass = 'phone';
    render(<TimelineEditorShellCore timelineId="test-timeline" />);
    expectRegions();
  });

  it('gives the gallery and the overlay their own drop-target regions, not bare mount points', () => {
    render(<TimelineEditorShellCore timelineId="test-timeline" renderGallery={() => <div data-testid="gallery-body" />} />);

    const gallery = document.querySelector<HTMLElement>('[data-panel-region="gallery"]');
    expect(gallery).not.toBeNull();
    expect(gallery!.getAttribute('data-panel-drop-id')).toBe(PANEL_GALLERY);
    expect(gallery!.querySelector(`[data-testid="region-grip-${PANEL_GALLERY}"]`)).not.toBeNull();

    const overlay = document.querySelector<HTMLElement>('[data-panel-region="overlay"]');
    expect(overlay).not.toBeNull();
    expect(overlay!.getAttribute('data-panel-drop-id')).toBe(PANEL_PREVIEW_OVERLAY);
    expect(overlay!.querySelector(`[data-testid="region-grip-${PANEL_PREVIEW_OVERLAY}"]`)).not.toBeNull();
  });
});
