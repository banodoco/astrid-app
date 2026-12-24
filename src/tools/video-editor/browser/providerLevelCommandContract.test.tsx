// @vitest-environment jsdom
/**
 * Plan 24 `R1.14` — the exported browser command facade addresses the provider's
 * player, not a panel-registry descendant.
 *
 * `useVideoEditorCommands` is the public command contract for custom browser
 * shells. LW-2 pointed it at `useFocusedPreviewHandle()`, which needs a
 * descendant `PanelRegistryProvider`; a command surface rendered as a
 * provider-level *sibling* of the shell (outside that registry) then silently
 * resolved the inert `NO_PREVIEW_REF`, disabling seek/play/pause/toggle. The
 * store is provider-scoped and the shell publishes `focusedPreviewResolver` onto
 * it, so the facade resolves there instead.
 *
 * The mounted player is real: the one stub is the media leaf (`RemotionPreview`,
 * the Remotion `<Player>` wrapper), because jsdom has no decoder. Commands are
 * exercised from a provider-level sibling and again after focus moves, and the
 * resolver the synchroniser uses for a ruler click or a cursor drag is checked
 * to answer the mounted handle.
 */

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { Context, ReactNode } from 'react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';

interface StubPlayerHandle {
  seek: Mock;
  play: Mock;
  pause: Mock;
  togglePlayPause: Mock;
}

const player = vi.hoisted(() => ({
  handles: [] as StubPlayerHandle[],
}));
vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx', async () => {
  const React = await import('react');
  const RemotionPreview = React.forwardRef<PreviewHandle, {
    playerContainerRef?: { current: HTMLDivElement | null } | null;
    minHeightPx?: number;
    audible?: boolean;
  }>(function RemotionPreview(props, ref) {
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
    React.useEffect(() => {
      const node = nodeRef.current;
      if (node && props.playerContainerRef) props.playerContainerRef.current = node;
      player.handles.push(handle as never);
      return undefined;
    }, []);
    return <div ref={nodeRef} data-testid="preview-player" />;
  });
  const FirstFrameCover = ({ children }: { children: ReactNode }) => children;
  return { RemotionPreview, FirstFrameCover };
});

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
import { useVideoEditorCommands } from '@/tools/video-editor/browser/hooks.tsx';
import { createTimelineStore, TimelineStoreProvider } from '@/tools/video-editor/hooks/timelineStore.ts';
import type { VideoEditorCommands } from '@/tools/video-editor/browser/hooks.tsx';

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

function makeRuntime(): Record<string, unknown> {
  return {
    userId: 'user-1',
    timelineId: 'test-timeline',
    timelineEditability: { check: () => ({ allowed: true }) },
    shellRootRef: { current: null as HTMLElement | null },
    agentSelectionOwner: Symbol('agent-selection-owner'),
  };
}

function seedStore() {
  const store = createTimelineStore();
  const initial = store.getState();
  initial.syncDataSlice({
    ...initial.data,
    data: timelineData as never,
    resolvedConfig: resolvedConfig as never,
    dataRef: { current: timelineData as never },
  });
  initial.syncPlaybackSlice({ ...initial.playback, currentTime: 5 });
  initial.syncOpsSlice(Object.fromEntries(
    Object.entries(initial.ops).map(([name, value]) => [name, typeof value === 'function' ? vi.fn() : value]),
  ) as typeof initial.ops);
  return store;
}

function mountShell() {
  const runtime = makeRuntime();
  const store = seedStore();
  const probeRef: { current: VideoEditorCommands | null } = { current: null };
  // The probe is a provider-level sibling: a child of the store provider that
  // mounts NO panel registry of its own — exactly the custom-shell command
  // surface R1.14 protects.
  function CommandsProbe() {
    probeRef.current = useVideoEditorCommands();
    return (
      <>
        <button type="button" onClick={() => probeRef.current?.seek(4)}>provider-seek</button>
        <button type="button" onClick={() => probeRef.current?.play()}>provider-play</button>
        <button type="button" onClick={() => probeRef.current?.pause()}>provider-pause</button>
      </>
    );
  }
  const view = render(
    <RuntimeContext.Ctx.Provider value={runtime}>
      <TimelineStoreProvider store={store}>
        <CommandsProbe />
        <TimelineEditorShellCore
          timelineId="test-timeline"
          renderTimeline={() => <div data-testid="timeline-region" />}
        />
      </TimelineStoreProvider>
    </RuntimeContext.Ctx.Provider>,
  );
  if (!probeRef.current) throw new Error('the provider-level command probe never mounted');
  const commands = probeRef.current as VideoEditorCommands;
  const shellRoot = view.container.querySelector('[data-video-editor-instance]');
  return { store, commands, view, shellRoot };
}

beforeEach(() => {
  player.handles = [];
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('R1.14 — a provider-level command surface reaches the mounted player', () => {
  it('seeks the mounted player through the store resolver, with no registry in scope', () => {
    const { store, commands } = mountShell();

    expect(player.handles).toHaveLength(1);
    const handle = player.handles[0];
    // The resolver the synchroniser uses for a ruler click or a cursor drag
    // answers the mounted handle (R1.13: declared playable panel before focus).
    expect(store.getState().focusedPreviewResolver?.()).toBe(handle);

    act(() => commands.seek(4));
    expect(handle.seek).toHaveBeenCalledWith(4);
  });

  it('keeps addressing the same player after focus moves, and never no-ops mid-session', () => {
    const { store, commands, view } = mountShell();
    const handle = player.handles[0];
    const portalled = view.container.querySelector('[data-testid="preview-player"]');
    expect(portalled).not.toBeNull();

    // Focus follows a pointer inside the portalled player surface.
    fireEvent.pointerDown(portalled as Element, { bubbles: true });
    expect(store.getState().focusedPanelId).toBe('preview:main');

    act(() => {
      commands.play();
      commands.pause();
      commands.togglePlayPause();
    });
    expect(handle.play).toHaveBeenCalledTimes(1);
    expect(handle.pause).toHaveBeenCalledTimes(1);
    expect(handle.togglePlayPause).toHaveBeenCalledTimes(1);
  });
});
