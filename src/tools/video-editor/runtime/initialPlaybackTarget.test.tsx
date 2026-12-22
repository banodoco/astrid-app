// @vitest-environment jsdom
/**
 * Plan 24 `R1.13` — a real shell is playable before anything holds focus.
 *
 * `focusedPanelId` records only demonstrated interaction, so a freshly mounted
 * editor had none: the shell's seek resolver answered `null`, the synchroniser
 * discarded the main preview's frames, and the transport, the timeline scrub,
 * the demo controller and the tour were all silent no-ops until the artist
 * clicked the preview. The shell now declares its own preview panel as the
 * initial playable target, and `focusedPanelId ?? playablePanelId` is what the
 * resolver, the handle and the synchroniser address. Agent context keeps
 * reading `focusedPanelId`, so it still reports demonstrated focus.
 *
 * One real shell runs the production code; only the media leaf
 * (`RemotionPreview`, the Remotion `<Player>` wrapper) is a stub, because jsdom
 * has no decoder. The synchroniser case runs the hook directly.
 */
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Context, ReactNode } from 'react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';

/* ---------------------------------------------------------------------------
 * The media leaf: a real DOM node plus a real imperative handle.
 * ------------------------------------------------------------------------- */

const player = vi.hoisted(() => ({ mounts: [] as object[], removed: [] as object[] }));

vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx', async () => {
  const React = await import('react');
  const RemotionPreview = React.forwardRef<PreviewHandle, {
    playerContainerRef?: { current: HTMLDivElement | null } | null;
    minHeightPx?: number;
    audible?: boolean;
  }>(function RemotionPreview(props, ref) {
    const { playerContainerRef } = props;
    const nodeRef = React.useRef<HTMLDivElement | null>(null);
    const [handle] = React.useState<PreviewHandle>(() => ({
      seek: vi.fn(),
      play: vi.fn(),
      pause: vi.fn(),
      togglePlayPause: vi.fn(),
      toggleFullscreen: vi.fn(),
      getCurrentTime: vi.fn(() => 0),
      isPlaying: false,
    }));
    React.useImperativeHandle(ref, () => handle, [handle]);
    const [record] = React.useState<object>(() => ({}));
    React.useEffect(() => {
      const node = nodeRef.current;
      if (!node) return undefined;
      if (playerContainerRef) playerContainerRef.current = node;
      player.mounts.push(record);
      return () => {
        player.removed.push(record);
      };
    }, []);
    return <div ref={nodeRef} data-testid="preview-player" />;
  });
  const FirstFrameCover = ({ children }: { children: ReactNode }) => children;
  return { RemotionPreview, FirstFrameCover };
});

/* ---------------------------------------------------------------------------
 * Peripheral app modules — outside the seam under test.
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
  ...(await importOriginal<typeof import('@/integrations/runtime/RuntimeConnectionProvider.tsx')>()),
  useRuntimeConnection: () => ({ isConnected: false, managedByPinokio: false }),
}));

vi.mock('@/shared/lib/typedEvents.ts', () => ({ dispatchAppEvent: vi.fn() }));

vi.mock('@/shared/state/selectionStore.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/state/selectionStore.ts')>()),
  editorReplaceTimelineSelection: vi.fn(),
  activateTimelineClipData: vi.fn(),
}));

/**
 * The host runtime the shell reads (`shellRootRef`, activation ownership). The
 * app-level provider lives outside the editor, so the test supplies one runtime
 * per shell through the real context object: two editors in one document each
 * need their OWN `shellRootRef` or "which editor did this `Esc` belong to?" has
 * no answer.
 */
const RuntimeContext = vi.hoisted(() => ({
  Ctx: null as unknown as Context<Record<string, unknown> | null>,
}));

vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', async (importOriginal) => {
  const React = await import('react');
  const Ctx = React.createContext<Record<string, unknown> | null>(null);
  RuntimeContext.Ctx = Ctx;
  return {
    ...(await importOriginal<typeof import('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx')>()),
    useOptionalVideoEditorRuntime: () => React.useContext(Ctx),
    useVideoEditorRuntime: () => {
      const value = React.useContext(Ctx);
      if (!value) throw new Error('useVideoEditorRuntime requires a runtime');
      return value;
    },
  };
});

// Imported after the mocks so the production modules pick them up.
import { TimelineEditorShellCore } from '@/tools/video-editor/components/TimelineEditorShellCore.tsx';
import { createTimelineStore, resolvePlayablePanelId, TimelineStoreProvider } from '@/tools/video-editor/hooks/timelineStore.ts';
import { useTimelineSync } from '@/tools/video-editor/hooks/useTimelineSync.ts';
import { usePanelRegistry } from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';
import { useLayoutOperations } from '@/tools/video-editor/runtime/LayoutOperationsProvider.tsx';
import { PANEL_PREVIEW_MAIN, type PanelSlotRegistryApi } from '@/tools/video-editor/runtime/panelSlotRegistry.ts';
import type { LayoutOperations } from '@/tools/video-editor/runtime/layoutOperations.ts';

/* ---------------------------------------------------------------------------
 * Fixtures and harness.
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
}

function Probe({ probeRef }: { probeRef: { current: ShellProbe | null } }) {
  const registry = usePanelRegistry();
  const operations = useLayoutOperations();
  probeRef.current = { registry, operations };
  return null;
}

function makeRuntime(): Record<string, unknown> {
  return {
    userId: 'user-1',
    timelineId: 'test-timeline',
    timelineEditability: { check: () => ({ allowed: true }) },
    shellRootRef: { current: null as HTMLElement | null },
    agentSelectionOwner: Symbol('agent-selection-owner'),
  };
}

function mountShell(runtime: Record<string, unknown>) {
  const store = createTimelineStore();
  const initial = store.getState();
  initial.syncDataSlice({
    ...initial.data,
    data: timelineData as never,
    resolvedConfig: resolvedConfig as never,
    dataRef: { current: timelineData as never },
  });
  initial.syncPlaybackSlice({ ...initial.playback, currentTime: 5 });
  // The real mutation entries throw until the editor's own load path syncs
  // them; mutations are not the seam under test.
  initial.syncOpsSlice(Object.fromEntries(
    Object.entries(initial.ops).map(([name, value]) => [name, typeof value === 'function' ? vi.fn() : value]),
  ) as typeof initial.ops);

  const probeRef: { current: ShellProbe | null } = { current: null };
  const view = render(
    <RuntimeContext.Ctx.Provider value={runtime}>
      <TimelineStoreProvider store={store}>
        <TimelineEditorShellCore
          timelineId="test-timeline"
          renderTimeline={() => <div data-testid="timeline-region" />}
          renderPreviewOverlay={() => <Probe probeRef={probeRef} />}
        />
      </TimelineStoreProvider>
    </RuntimeContext.Ctx.Provider>,
  );

  if (!probeRef.current) throw new Error('the shell never mounted its panel registry provider');
  const shellRoot = view.container.querySelector('[data-video-editor-instance]');
  if (!(shellRoot instanceof HTMLElement)) throw new Error('the shell root was not rendered');
  return { store, probe: probeRef.current as ShellProbe, view, shellRoot };
}

beforeEach(() => {
  player.mounts = [];
  player.removed = [];
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('R1.13 — the shell is playable before anything holds focus', () => {
  it('addresses its own preview panel from the first render, not null', () => {
    const { store, probe } = mountShell(makeRuntime());

    // No interaction has happened, so agent context still reports no
    // demonstrated focus.
    expect(store.getState().focusedPanelId).toBeNull();
    // ...yet the shell has declared its preview panel as the playable target.
    expect(resolvePlayablePanelId(store.getState())).toBe(PANEL_PREVIEW_MAIN);

    const handle = probe.registry.previewRef(PANEL_PREVIEW_MAIN).current;
    expect(handle).not.toBeNull();
    // The resolver the timeline scrub, the transport and the demo controller
    // share therefore reaches the mounted player instead of answering null.
    expect(store.getState().focusedPreviewResolver?.()).toBe(handle);
  });
});

describe('R1.13 — the synchroniser follows the declared target with no focus', () => {
  it('moves the playhead on the target panel’s frames while focusedPanelId is null', () => {
    const setTime = vi.fn();
    const { result } = renderHook(() => useTimelineSync({
      timelineRef: { current: { setTime } },
      resolvePreviewHandle: () => ({ seek: vi.fn(), getCurrentTime: () => 0 }),
      targetPanelId: PANEL_PREVIEW_MAIN,
      setCurrentTime: vi.fn(),
      isSyncingFromPreview: { current: false },
      isSyncingFromTimeline: { current: false },
    }));

    act(() => result.current.onPreviewTimeUpdate(PANEL_PREVIEW_MAIN, 5));
    expect(setTime).toHaveBeenCalledWith(5);

    // A frame from any other live panel is still ignored, so two players never
    // fight over the one timeline clock.
    setTime.mockClear();
    act(() => result.current.onPreviewTimeUpdate('preview:other', 9));
    expect(setTime).not.toHaveBeenCalled();
  });
});

describe('R1.17 — the transport seeks the focused player from its own position', () => {
  it('composes the arrow seeks from the focused player’s own clock, not the shared one', () => {
    const { probe, shellRoot } = mountShell(makeRuntime());

    // The mounted player owns its own paused position (Plan 24 `R1.17`). Pin it to
    // 30s while `mountShell` leaves the shared clock at 5s, so the two sources
    // disagree and the assertion below can only hold for one of them.
    const handle = probe.registry.previewRef(PANEL_PREVIEW_MAIN).current;
    if (!handle) throw new Error('the shell mounted no player to address');
    vi.mocked(handle.getCurrentTime).mockReturnValue(30);

    fireEvent.keyDown(shellRoot, { key: 'ArrowLeft' });
    fireEvent.keyDown(shellRoot, { key: 'ArrowRight' });

    // Exactly one seek per arrow, relative to the player's own 30s. Reading the
    // shared clock instead would have produced [4, 6].
    expect(vi.mocked(handle.seek).mock.calls).toEqual([[29], [31]]);
  });
});
