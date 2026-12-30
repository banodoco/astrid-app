// @vitest-environment jsdom
/**
 * Plan 24 `R1.18` — the shell's activation capture and the one editor's `Esc`.
 *
 * RS1.9 moved the App's panels into shell-scope portal hosts that are React
 * *siblings* of the shell root. Portal events follow the React tree, not their
 * physical slot ancestry, so the root's own `onFocusCapture` /
 * `onPointerDownCapture` never saw an interaction with the portalled timeline,
 * preview or inspector, and the editor's chat/selection activation stopped
 * firing for them. The same change mounted one `LayoutEscapeBinding` per shell
 * behind an unscoped window capture, so any mounted editor's pending layout
 * could spend `Esc` pressed in another editor — or inside a draft field, a
 * dialog, or a live drag.
 *
 * Two real shells, each under its own runtime, are the only way to tell one
 * editor's `Esc` from another's. Nothing is stubbed above the media leaf: the
 * production code. The one stub is the leaf media component (`RemotionPreview`,
 * the Remotion `<Player>` wrapper), exactly as the LW-4 focus-routing sibling
 * does, because jsdom has no decoder.
 */

import { act, cleanup, fireEvent, render } from '@testing-library/react';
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
import { createTimelineStore, TimelineStoreProvider } from '@/tools/video-editor/hooks/timelineStore.ts';
import { usePanelRegistry } from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';
import { useLayoutOperations } from '@/tools/video-editor/runtime/LayoutOperationsProvider.tsx';
import { PANEL_PREVIEW_MAIN, type PanelSlotRegistryApi } from '@/tools/video-editor/runtime/panelSlotRegistry.ts';
import type { LayoutOperations } from '@/tools/video-editor/runtime/layoutOperations.ts';
import { activateTimelineClipData } from '@/shared/state/selectionStore.ts';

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

describe('R1.18 — the shell activates for its portalled panels', () => {
  it('activates this editor when a pointer lands on a portalled player surface', () => {
    const runtime = makeRuntime();
    const { shellRoot } = mountShell(runtime);
    const activation = vi.mocked(activateTimelineClipData);
    activation.mockClear();

    const portalled = shellRoot.querySelector('[data-testid="preview-player"]');
    expect(portalled).not.toBeNull();

    fireEvent.pointerDown(portalled as Element, { bubbles: true });
    expect(activation).toHaveBeenCalledWith(runtime.agentSelectionOwner);
  });
});

describe('R1.18 — Esc belongs to exactly one editor', () => {
  it('a second mounted editor never spends this editor’s pending layout', () => {
    const runtimeA = makeRuntime();
    const runtimeB = makeRuntime();
    const a = mountShell(runtimeA);
    const b = mountShell(runtimeB);

    act(() => {
      a.probe.operations.enterFullScreen(PANEL_PREVIEW_MAIN);
    });
    expect(a.probe.operations.hasPendingRestore()).toBe(true);

    // Esc pressed in editor B must not reverse editor A's layout.
    fireEvent.keyDown(b.shellRoot, { key: 'Escape' });
    expect(a.probe.operations.hasPendingRestore()).toBe(true);
    expect(a.probe.operations.fullScreenPanelId()).toBe(PANEL_PREVIEW_MAIN);

    // ...while editor A's own Esc still reverses it in one step.
    fireEvent.keyDown(a.shellRoot, { key: 'Escape' });
    expect(a.probe.operations.hasPendingRestore()).toBe(false);
  });

  it('an in-progress edit keeps Esc: a draft field, an open dialog and a live gesture', () => {
    const runtime = makeRuntime();
    const { store, probe, shellRoot } = mountShell(runtime);

    act(() => {
      probe.operations.enterFullScreen(PANEL_PREVIEW_MAIN);
    });
    expect(probe.operations.hasPendingRestore()).toBe(true);

    // 1. A draft field owns Esc.
    const draft = document.createElement('input');
    shellRoot.appendChild(draft);
    fireEvent.keyDown(draft, { key: 'Escape' });
    expect(probe.operations.hasPendingRestore()).toBe(true);
    draft.remove();

    // 2. An open dialog is the top layer; its Esc closes it, not the layout.
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    fireEvent.keyDown(shellRoot, { key: 'Escape' });
    expect(probe.operations.hasPendingRestore()).toBe(true);
    dialog.remove();

    // 3. A gesture in flight owns the pointer. R1.11: the interaction state
    // lives on the editor-data slice (`data.gestureOwner`), which is what
    // `setGestureOwner` writes — the previous top-level key was never set in
    // production, so this guard was dead.
    act(() => {
      store.getState().syncSlices({ data: { ...store.getState().data, gestureOwner: 'ruler' } });
    });
    fireEvent.keyDown(shellRoot, { key: 'Escape' });
    expect(probe.operations.hasPendingRestore()).toBe(true);
    act(() => {
      store.getState().syncSlices({ data: { ...store.getState().data, gestureOwner: 'none' } });
    });

    // 4. With nothing in the way, the one-step reverse runs.
    fireEvent.keyDown(shellRoot, { key: 'Escape' });
    expect(probe.operations.hasPendingRestore()).toBe(false);
  });
});
