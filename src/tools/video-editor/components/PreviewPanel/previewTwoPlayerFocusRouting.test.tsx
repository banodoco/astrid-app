// @vitest-environment jsdom
/**
 * Plan 24 `LW-4` §2 — the integrated side-by-side focus and key-routing proof.
 *
 * The seam this file proves is production wiring, not a primitive:
 *
 *  - `TimelineEditorShellCore`'s `ShellKeyboardShortcuts` is mounted *inside*
 *    the shell's own `PanelRegistryProvider` (RS1.4), so `Space` / `F` / `←/→`
 *    resolve their target through `useFocusedPreviewHandle()` and never through
 *    a ref captured above the provider;
 *  - the focus that decides the target is written by the real surface
 *    (`useVideoEditorPreviewSurface`'s pointer-down/focus capture, RS1.7) into
 *    the real `createTimelineStore` store, which `TimelineSeekTargetBridge`
 *    (RS1.5) also reads;
 *  - `PreviewPanelHost` mounts each preview panel's player into its own
 *    registry ref, so two live players in one shell is the normal case.
 *  - the *second* player is the shell's own: the arrangement is requested in the
 *    App's take vocabulary through the production conversational driver
 *    (`useLayoutUtteranceTool().dispatch('put takes A and B side by side')`),
 *    which maps to the layout operation, mounts the second preview panel through
 *    the shell's own factory and places its card beside the first. This file
 *    injects no registration, no slot and no player — only a probe that reports
 *    the shell's own registry and tool so the request can be made and read.
 *
 * What is *not* mocked, on purpose: the shell, the store (`createTimelineStore`
 * + `TimelineStoreProvider`), the panel registry/provider, the layout
 * operations provider, both panel hosts, the preview surface module
 * (`useVideoEditorPreviewSurface`) and the real `PreviewPanel`. The unit-level
 * sibling (`previewFocusedPlayerKeys.test.tsx`) builds a store and a registry by
 * hand and never dispatches a key; this file mounts the shell and dispatches the
 * keys the artist actually presses.
 *
 * The one stub is the leaf media component (`RemotionPreview`, the Remotion
 * `<Player>` wrapper): jsdom has no decoder, so it is replaced by a real DOM
 * node plus a real imperative handle, exactly as `panelLifecycleProductionProvider
 * .test.tsx` does. Everything above it — the surface, the registry refs the
 * shell resolves, the focus writer — is production code.
 *
 * Scope note (Release 19 Qualification): decoder/gesture *lifetime* against a
 * real browser is an installed-browser claim and is recorded there, not here.
 */

import { useEffect, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';

/** One mounted leaf player, as its panel's own registry ref sees it. */
interface PlayerMount {
  panel: string | null;
  containerRef: object | null;
  minHeightPx: number | undefined;
  audible: boolean | undefined;
  handle: PreviewHandle;
  node: HTMLDivElement;
}

/**
 * The media boundary's record of what the production surface mounted. `throwFor`
 * names the one panel whose player must fail while mounting (a decoder the
 * browser refuses, a config it cannot render), matched by that panel's own
 * persistent container ref — never by mount order.
 */
const player = vi.hoisted(() => ({
  mounts: [] as PlayerMount[],
  removed: [] as PlayerMount[],
  throwFor: null as object | null,
}));

vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx', async () => {
  const React = await import('react');
  const RemotionPreview = React.forwardRef<PreviewHandle, {
    playerContainerRef?: { current: HTMLDivElement | null } | null;
    minHeightPx?: number;
    audible?: boolean;
  }>(function RemotionPreview(props, ref) {
    const { playerContainerRef, minHeightPx, audible } = props;
    if (playerContainerRef && player.throwFor === playerContainerRef) {
      throw new Error('preview player mount failed: the decoder refused this surface');
    }
    const nodeRef = React.useRef<HTMLDivElement | null>(null);
    const [handle] = React.useState<PreviewHandle>(() => ({
      seek: vi.fn(),
      play: vi.fn(),
      pause: vi.fn(),
      togglePlayPause: vi.fn(),
      toggleFullscreen: vi.fn(),
      // Plan 24 `R1.17` — the player's own clock. A test pins a player to its
      // own paused position; a relative seek must read THIS, not the shell's
      // shared timeline clock.
      getCurrentTime: vi.fn(() => 0),
      isPlaying: false,
    }));
    React.useImperativeHandle(ref, () => handle, [handle]);
    // One record per player instance: the mount effect and the prop-sync effect
    // must write the same object, and it only exists while the instance does.
    const [record] = React.useState<PlayerMount>(() => ({
      panel: null,
      containerRef: playerContainerRef ?? null,
      minHeightPx,
      audible,
      handle,
      node: null as never,
    }));
    React.useEffect(() => {
      const node = nodeRef.current;
      if (!node) return undefined;
      // The real player's wrapper *is* what `playerContainerRef` points at, and
      // PreviewPanel's slot carries the panel id, so the mount can name itself.
      if (playerContainerRef) playerContainerRef.current = node;
      record.node = node;
      record.panel = node.closest('[data-panel-drop-id]')?.getAttribute('data-panel-drop-id') ?? null;
      player.mounts.push(record);
      // No dependency array: this effect's lifetime IS the player instance's.
      return () => {
        player.removed.push(record);
      };
    }, []);
    // Props a live player may receive without being replaced (auto-solo flips
    // `audible`, a resize flips `minHeightPx`): kept fresh, never remounts.
    React.useEffect(() => {
      record.audible = audible;
      record.minHeightPx = minHeightPx;
    }, [audible, minHeightPx]);
    // Mirrors the contract the real preview keeps: the panel's declared floor is
    // the rendered min-height (`RemotionPreview` line ~737).
    return <div ref={nodeRef} data-testid="preview-player" style={{ minHeight: `${minHeightPx ?? 0}px` }} />;
  });
  const FirstFrameCover = ({ children }: { children: ReactNode }) => children;
  return { RemotionPreview, FirstFrameCover };
});

/* ---------------------------------------------------------------------------
 * Peripheral app modules — outside the seam. Each is a context or a
 * cross-app integration the editor chrome merely reads.
 * ------------------------------------------------------------------------- */

vi.mock('@/tools/video-editor/hooks/usePerfDiagnostics.ts', () => ({
  useRenderDiagnostic: vi.fn(),
  // The real hook returns the effect's marker callback, which consumers call.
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

// The inspector pane is the shell's right-hand chrome, not a preview player.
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
 * The host runtime the shell reads (`shellRootRef`, editability). The context
 * object and provider stay real; only these two reads are supplied, because the
 * app-level provider lives outside the editor shell.
 */
const runtime = vi.hoisted(() => ({ value: null as Record<string, unknown> | null }));

vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx')>()),
  useOptionalVideoEditorRuntime: () => runtime.value,
  useVideoEditorRuntime: () => {
    if (!runtime.value) throw new Error('useVideoEditorRuntime requires a runtime');
    return runtime.value;
  },
}));

// Imported after the mocks so the production modules pick them up.
import { TimelineEditorShellCore } from '@/tools/video-editor/components/TimelineEditorShellCore.tsx';
import { createTimelineStore, TimelineStoreProvider } from '@/tools/video-editor/hooks/timelineStore.ts';
import { usePanelRegistry } from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';
import { useLayoutOperations, useLayoutUtteranceTool } from '@/tools/video-editor/runtime/LayoutOperationsProvider.tsx';
import {
  ASTRID_PREVIEW_PLAYER,
  PANEL_BINDING_PREVIEW,
  PANEL_PREVIEW_MAIN,
  PANEL_PREVIEW_OVERLAY,
  PANEL_PREVIEW_SIDE,
  PANEL_PREVIEW_STAGE,
  PANEL_TIMELINE,
  type PanelSlotRegistryApi,
} from '@/tools/video-editor/runtime/panelSlotRegistry.ts';
import type { LayoutOperations } from '@/tools/video-editor/runtime/layoutOperations.ts';
import type { LayoutUtteranceToolRegistry } from '@/tools/video-editor/runtime/layoutUtteranceTool.ts';

/* ---------------------------------------------------------------------------
 * Fixtures: a real document, so the real surface resolves a real player.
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
  /** The agent chat's own layout tool — the conversational driver. */
  tool: LayoutUtteranceToolRegistry;
}

/**
 * The observability seam: it reports the shell's *own* registry, layout
 * operations and conversational tool, and renders nothing else.
 *
 * It is deliberately not a panel source. Two live players come from the
 * production arrangement alone — the shell's panel factory mounting the App's
 * second preview panel, and `previewPanelIds.map(<PreviewPanelHost>)` hosting
 * its player — so if the production wiring were wrong there would be no second
 * player to find, however this probe is written.
 */
function LayoutSeamProbe({ onReady }: { onReady: (probe: ShellProbe) => void }) {
  const registry = usePanelRegistry();
  const operations = useLayoutOperations();
  const tool = useLayoutUtteranceTool();

  useEffect(() => {
    if (!tool) throw new Error('the shell mounted no conversational layout tool');
    onReady({ registry, operations, tool });
  }, [onReady, operations, registry, tool]);

  return null;
}

/** The request the creator makes, in the App's own take vocabulary (`LW-3`). */
const TWO_PLAYER_REQUEST = 'put takes A and B side by side';

function mountShell({ sidePanelThrows = false }: { sidePanelThrows?: boolean } = {}) {
  const store = createTimelineStore();
  const initial = store.getState();
  // The real slice APIs seed the real store — the same writes the editor's own
  // load path makes.
  initial.syncDataSlice({
    ...initial.data,
    data: timelineData as never,
    resolvedConfig: resolvedConfig as never,
    dataRef: { current: timelineData as never },
  });
  initial.syncPlaybackSlice({ ...initial.playback, currentTime: 5 });

  const probeRef: { current: ShellProbe | null } = { current: null };
  // The store's mutation slice is seeded with recording stand-ins: its real
  // entries throw until the editor's own load path syncs them, and mutations
  // are not the seam under test. Everything else stays the production slice.
  initial.syncOpsSlice(Object.fromEntries(
    Object.entries(initial.ops).map(([name, value]) => [name, typeof value === 'function' ? vi.fn() : value]),
  ) as typeof initial.ops);
  const view = render(
    <TimelineStoreProvider store={store}>
      <TimelineEditorShellCore
        timelineId="test-timeline"
        renderTimeline={() => <div data-testid="timeline-region" />}
        renderPreviewOverlay={() => (
          <LayoutSeamProbe
            onReady={(probe) => {
              probeRef.current = probe;
            }}
          />
        )}
      />
    </TimelineStoreProvider>,
  );

  const probe = probeRef.current;
  if (!probe) throw new Error('the shell never mounted its panel registry provider');
  const shellRoot = view.container.querySelector('[data-video-editor-instance]');
  if (!(shellRoot instanceof HTMLElement)) throw new Error('the shell root was not rendered');

  // The default arrangement is one player: nothing the shell mounted on its own
  // is the App's second preview panel.
  if (probe.registry.has(PANEL_PREVIEW_SIDE)) {
    throw new Error('the default arrangement must not mount the second preview player');
  }
  // A player that must fail is pinned to its panel's own persistent ref BEFORE
  // the panel exists, so the failure belongs to the production mount.
  if (sidePanelThrows) player.throwFor = probe.registry.playerContainerRef(PANEL_PREVIEW_SIDE);

  // The creator asks for both takes side by side. Production does the rest: the
  // conversational driver maps the request, the layout operation mounts the
  // second preview panel through the shell's own factory, and the shell places
  // its card beside the first. Nothing here registers, places or mounts a panel.
  let claimed = false;
  act(() => {
    claimed = probe.tool.dispatch(TWO_PLAYER_REQUEST);
  });
  if (!claimed) throw new Error('the shell claimed no layout request for the App\'s two takes');

  return { store, probe, view, shellRoot };
}

/** The live mount behind a panel's own registry ref — the identity the shell resolves. */
function mountFor(registry: PanelSlotRegistryApi, panelId: string): PlayerMount {
  const handle = registry.previewRef(panelId).current;
  const mount = player.mounts.find((candidate) => candidate.handle === handle);
  if (!mount) throw new Error(`no live player is mounted for ${panelId}`);
  return mount;
}

/** Pin a mounted player to its own paused position (Plan 24 R1.17). */
function setPlayerTime(mount: PlayerMount, seconds: number): void {
  (mount.handle.getCurrentTime as unknown as Mock).mockReturnValue(seconds);
}

/** The four whole-player keys the shell owns, dispatched as real DOM events. */
function pressTransportKeys(shellRoot: HTMLElement): void {
  fireEvent.keyDown(shellRoot, { key: ' ', code: 'Space' });
  fireEvent.keyDown(shellRoot, { key: 'f' });
  fireEvent.keyDown(shellRoot, { key: 'ArrowLeft' });
  fireEvent.keyDown(shellRoot, { key: 'ArrowRight' });
}

/**
 * Whether the node, or any ancestor of it, is not displayed. "Non-displayed" is
 * said in three places — a panel's host node (`PanelSlotHost`), a panel's own
 * card and a workspace region — so the one assertion the artist's screen makes
 * is a walk, not a single property (`R2.1`).
 */
function isNonDisplayed(node: Element): boolean {
  for (let el: Element | null = node; el; el = el.parentElement) {
    if (el instanceof HTMLElement && el.style.display === 'none') return true;
  }
  return false;
}

beforeEach(() => {
  player.mounts = [];
  player.removed = [];
  player.throwFor = null;
  runtime.value = {
    userId: 'user-1',
    timelineId: 'test-timeline',
    timelineEditability: { check: () => ({ allowed: true }) },
    shellRootRef: { current: null },
  };
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  runtime.value = null;
});

describe('LW-4 §2 — two live preview panels through the real shell', () => {
  it('mounts one live player per preview panel, each behind its own registry ref', () => {
    const { store, probe } = mountShell();

    const main = mountFor(probe.registry, PANEL_PREVIEW_MAIN);
    const side = mountFor(probe.registry, PANEL_PREVIEW_SIDE);
    expect(main.panel).toBe(PANEL_PREVIEW_MAIN);
    expect(side.panel).toBe(PANEL_PREVIEW_SIDE);
    expect(main.node).not.toBe(side.node);
    expect(main.handle).not.toBe(side.handle);
    // Each panel's live player resolves through that panel's own ref — the
    // identity the shell's transport keys will command.
    expect(probe.registry.previewRef(PANEL_PREVIEW_MAIN).current).toBe(main.handle);
    expect(probe.registry.previewRef(PANEL_PREVIEW_SIDE).current).toBe(side.handle);
    // Two live players, not one player and a panel beside it: each mount is its
    // own player, into its own container ref, and neither is a copy of the other.
    expect(main.containerRef).not.toBe(side.containerRef);
    expect(main.containerRef).toBe(probe.registry.playerContainerRef(PANEL_PREVIEW_MAIN));
    expect(side.containerRef).toBe(probe.registry.playerContainerRef(PANEL_PREVIEW_SIDE));

    // The App's second player is a real panel of the same declared definition,
    // bound through the `preview` binding — never a panel of another kind.
    const sideDefinition = probe.registry.definitionFor(PANEL_PREVIEW_SIDE);
    expect(sideDefinition?.componentId).toBe(ASTRID_PREVIEW_PLAYER.componentId);
    expect(probe.registry.bindingOf(PANEL_PREVIEW_SIDE)).toBe(PANEL_BINDING_PREVIEW);
    expect(probe.registry.instanceOf(PANEL_PREVIEW_SIDE))
      .not.toBe(probe.registry.instanceOf(PANEL_PREVIEW_MAIN));

    // The shell placed both cards itself, side by side in one container in its
    // own preview area — production DOM, with the timeline beside it.
    const mainCard = document.querySelector(`[data-panel-drop-id="${PANEL_PREVIEW_MAIN}"]`)
      ?.closest('[role="region"]');
    const sideCard = document.querySelector(`[data-panel-drop-id="${PANEL_PREVIEW_SIDE}"]`)
      ?.closest('[role="region"]');
    expect(mainCard).toBeTruthy();
    expect(sideCard).toBeTruthy();
    expect(mainCard).not.toBe(sideCard);
    expect(mainCard?.parentElement).toBe(sideCard?.parentElement);
    expect(mainCard?.parentElement?.className).toContain('flex');
    expect(screen.getAllByTestId('preview-player')).toHaveLength(2);
    expect(screen.getByTestId('timeline-region')).toBeTruthy();

    // Nobody has worked in a panel yet, so nothing is focused: there is no
    // mount-order default for whole-player commands to fall back on.
    expect(store.getState().focusedPanelId).toBeNull();
  });

  it('reverses the App\'s two-player arrangement in one step, keeping both players mounted', () => {
    const { store, probe } = mountShell();
    const main = mountFor(probe.registry, PANEL_PREVIEW_MAIN);
    const side = mountFor(probe.registry, PANEL_PREVIEW_SIDE);
    const projectData = store.getState().data;
    const projectResolvedConfig = store.getState().resolvedConfig;

    // The production request displayed both players…
    expect(probe.registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(probe.registry.isHidden(PANEL_PREVIEW_SIDE)).toBe(false);
    expect(document.querySelector(`[data-panel-drop-id="${PANEL_PREVIEW_SIDE}"]`)?.hasAttribute('hidden')).toBe(false);

    act(() => {
      probe.operations.run({ kind: 'restore-prior-layout' });
    });

    // …and one step puts the creator's own arrangement back: one displayed
    // player, the second no longer shown, and neither instance replaced — a
    // layout reverse is never an unmount.
    expect(probe.registry.isHidden(PANEL_PREVIEW_SIDE)).toBe(true);
    expect(probe.registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(document.querySelector(`[data-panel-drop-id="${PANEL_PREVIEW_SIDE}"]`)?.hasAttribute('hidden')).toBe(true);
    expect(mountFor(probe.registry, PANEL_PREVIEW_MAIN).handle).toBe(main.handle);
    expect(mountFor(probe.registry, PANEL_PREVIEW_SIDE).handle).toBe(side.handle);
    expect(player.removed).toHaveLength(0);

    // The project being edited is the same one throughout: a layout change moves
    // the arrangement, and never the document or the edit identity behind it.
    expect(store.getState().data).toBe(projectData);
    expect(store.getState().resolvedConfig).toBe(projectResolvedConfig);
  });

  it('routes Space, F and both relative seeks only to the focused panel', () => {
    const { store, probe, shellRoot } = mountShell();
    const main = mountFor(probe.registry, PANEL_PREVIEW_MAIN);
    const side = mountFor(probe.registry, PANEL_PREVIEW_SIDE);

    // Each player holds its own paused position (Plan 24 R1.17): the side panel
    // sits at 30s, the main panel at 5s. The shared timeline clock never moves
    // here, so a relative seek that read it would command BOTH players from the
    // same place — the exact defect this row fixes.
    setPlayerTime(side, 30);
    setPlayerTime(main, 5);

    // A real pointer-down inside panel B's own player: the production focus
    // writer (`useVideoEditorPreviewSurface`, RS1.7) decides the target.
    fireEvent.pointerDown(side.node);
    expect(store.getState().focusedPanelId).toBe(PANEL_PREVIEW_SIDE);

    pressTransportKeys(shellRoot);

    expect(side.handle.togglePlayPause).toHaveBeenCalledTimes(1);
    // Plan 24 `R1.8` — `F` is the panel Full Screen, and there is only one: the
    // hide-every-sibling layout operation, not the player handle's own
    // browser-fullscreen toggle. The focused panel is the one full-screened and
    // its live sibling is the one hidden, keeping its instance.
    expect(probe.operations.fullScreenPanelId()).toBe(PANEL_PREVIEW_SIDE);
    expect(probe.registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(true);
    expect(main.handle.toggleFullscreen).not.toHaveBeenCalled();
    // Exactly one seek per arrow, relative to the SIDE player's own 30s — never
    // the main panel's 5s, and never a second command for one press.
    expect(side.handle.seek.mock.calls).toEqual([[29], [31]]);
    // Panel A is live and reachable, and received nothing.
    expect(main.handle.togglePlayPause).not.toHaveBeenCalled();
    expect(main.handle.seek).not.toHaveBeenCalled();

    // `F` again is the one reverse: the panel leaves Full Screen and the
    // sibling it hid is shown again, so the inverse half below can focus it.
    fireEvent.keyDown(shellRoot, { key: 'f' });
    expect(probe.operations.fullScreenPanelId()).toBeNull();
    expect(probe.registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);

    side.handle.togglePlayPause.mockClear();
    side.handle.seek.mockClear();

    // …and the inverse: focus moves to panel A through the same real path, so
    // the next transport keys reach A's player, relative to A's own 5s.
    fireEvent.pointerDown(main.node);
    expect(store.getState().focusedPanelId).toBe(PANEL_PREVIEW_MAIN);

    pressTransportKeys(shellRoot);

    expect(main.handle.togglePlayPause).toHaveBeenCalledTimes(1);
    // …and the same single Full Screen operation takes panel A, hiding its own
    // sibling's display without unmounting either player.
    expect(probe.operations.fullScreenPanelId()).toBe(PANEL_PREVIEW_MAIN);
    expect(probe.registry.isHidden(PANEL_PREVIEW_SIDE)).toBe(true);
    expect(side.handle.toggleFullscreen).not.toHaveBeenCalled();
    expect(main.handle.seek.mock.calls).toEqual([[4], [6]]);
    expect(side.handle.togglePlayPause).not.toHaveBeenCalled();
    expect(side.handle.seek).not.toHaveBeenCalled();
  });

  it('clamps a panel to its declared floor across the minimum/compact/expanded boundaries', () => {
    const { probe } = mountShell();
    const side = mountFor(probe.registry, PANEL_PREVIEW_SIDE);
    const definition = probe.registry.definitionFor(PANEL_PREVIEW_SIDE);
    const instance = probe.registry.instanceOf(PANEL_PREVIEW_SIDE);

    // The numbers are the definition's own declared bounds (RS1.1/RS1.2).
    expect(definition?.constraints).toEqual({ minWidth: 160, minHeight: 90, idealWidth: 480, idealHeight: 270 });

    const resize = (width: number, height: number) => {
      act(() => {
        probe.operations.run({ kind: 'resize', panelId: PANEL_PREVIEW_SIDE, box: { width, height } });
      });
    };
    /** The panel's rendered floor: never below the definition's declared minimum. */
    const floorPx = () => mountFor(probe.registry, PANEL_PREVIEW_SIDE).node.style.minHeight;

    // Below the declared minimum on both axes, then on one axis only, through
    // the boundary, at the minimum, and at/past the ideal.
    resize(40, 20);
    expect(probe.registry.sizeClassOf(PANEL_PREVIEW_SIDE)).toBe('below-minimum');
    expect(floorPx()).toBe('90px');

    resize(400, 80);
    expect(probe.registry.sizeClassOf(PANEL_PREVIEW_SIDE)).toBe('below-minimum');
    expect(floorPx()).toBe('90px');

    resize(160, 90);
    expect(probe.registry.sizeClassOf(PANEL_PREVIEW_SIDE)).toBe('compact');
    expect(floorPx()).toBe('90px');

    resize(240, 135);
    expect(probe.registry.sizeClassOf(PANEL_PREVIEW_SIDE)).toBe('compact');
    expect(floorPx()).toBe('90px');

    resize(479, 269);
    expect(probe.registry.sizeClassOf(PANEL_PREVIEW_SIDE)).toBe('compact');
    expect(floorPx()).toBe('90px');

    resize(480, 270);
    expect(probe.registry.sizeClassOf(PANEL_PREVIEW_SIDE)).toBe('expanded');
    expect(floorPx()).toBe('90px');

    resize(4000, 3000);
    expect(probe.registry.sizeClassOf(PANEL_PREVIEW_SIDE)).toBe('expanded');
    expect(floorPx()).toBe('90px');

    // No box ever produced a size below the minimum: the panel kept its
    // instance, its own player and its one mount through the whole sweep.
    expect(probe.registry.instanceOf(PANEL_PREVIEW_SIDE)).toBe(instance);
    expect(player.mounts.filter((mount) => mount.panel === PANEL_PREVIEW_SIDE)).toHaveLength(1);
    expect(player.removed).toHaveLength(0);
  });

  it('contains a panel whose player throws at mount and leaves the shell and sibling working', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { probe, shellRoot } = mountShell({ sidePanelThrows: true });

      // The failing panel's own fallback is what rendered…
      const fallback = document.querySelector('[data-video-editor-contribution-error="true"]');
      expect(fallback?.getAttribute('data-video-editor-contribution-kind')).toBe('panel');
      expect(fallback?.textContent).toContain(PANEL_PREVIEW_SIDE);
      // …the panel never mounted a player at all…
      expect(player.mounts.filter((mount) => mount.panel === PANEL_PREVIEW_SIDE)).toHaveLength(0);

      // R1.25 — and it is contained in the FAILED PANEL'S OWN BOX, not at the
      // shell scope: the fallback is a child of that panel's drop box, so the
      // creator sees the failure where the panel was, and the panel is still a
      // live (hidden = false, not removed) member of the arrangement.
      const sideBox = document.querySelector(`[data-panel-drop-id="${PANEL_PREVIEW_SIDE}"]`);
      expect(sideBox).toBeTruthy();
      expect(sideBox?.contains(fallback as Node)).toBe(true);
      expect(probe.registry.isHidden(PANEL_PREVIEW_SIDE)).toBe(false);

      // A built-in preview panel owns no extension, so the HOST owns the
      // recovery action: the fallback carries an enabled, bounded retry.
      const retry = fallback?.querySelector(
        '[data-video-editor-contribution-retry="true"]',
      ) as HTMLButtonElement;
      expect(retry).toBeTruthy();
      expect(retry.disabled).toBe(false);

      // Recovering remounts the real player into that same panel box and stops
      // reporting the stale failure (R1.23's mount truth is not left untrue).
      player.throwFor = null;
      fireEvent.click(retry);
      const recovered = mountFor(probe.registry, PANEL_PREVIEW_SIDE);
      expect(sideBox?.contains(recovered.node)).toBe(true);
      expect(document.querySelector('[data-video-editor-contribution-error="true"]')).toBeNull();


      // …and the shell, its timeline and the sibling panel are still standing
      // and still working: focus the sibling and drive the transport keys.
      expect(screen.getByTestId('timeline-region')).toBeTruthy();
      const main = mountFor(probe.registry, PANEL_PREVIEW_MAIN);
      fireEvent.pointerDown(main.node);

      pressTransportKeys(shellRoot);

      expect(main.handle.togglePlayPause).toHaveBeenCalledTimes(1);
      // Plan 24 `R1.8` — `F` is the one hide-siblings Full Screen operation,
      // not a player-imperative toggle.
      expect(probe.operations.fullScreenPanelId()).toBe(PANEL_PREVIEW_MAIN);
      expect(main.handle.toggleFullscreen).not.toHaveBeenCalled();
      expect(main.handle.seek).toHaveBeenCalledTimes(2);
    } finally {
      consoleError.mockRestore();
    }
  });

  it('restores the siblings Full Screen hid, leaving the full-screened panel’s player instance intact', () => {
    const { store, probe, shellRoot } = mountShell();
    const main = mountFor(probe.registry, PANEL_PREVIEW_MAIN);
    const side = mountFor(probe.registry, PANEL_PREVIEW_SIDE);

    fireEvent.pointerDown(side.node);
    expect(store.getState().focusedPanelId).toBe(PANEL_PREVIEW_SIDE);

    act(() => {
      probe.operations.run({ kind: 'full-screen', panelId: PANEL_PREVIEW_SIDE });
    });

    // Full Screen hides the siblings, keeps the panel it shows focused, and
    // hides them through the registry's one visibility fact (RS1.10/RS1.12).
    expect(probe.operations.fullScreenPanelId()).toBe(PANEL_PREVIEW_SIDE);
    expect(probe.registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(true);
    expect(probe.registry.isHidden(PANEL_PREVIEW_SIDE)).toBe(false);
    expect(store.getState().focusedPanelId).toBe(PANEL_PREVIEW_SIDE);
    expect(document.querySelector('[data-panel-drop-id="preview:main"]')?.hasAttribute('hidden')).toBe(true);
    expect(mountFor(probe.registry, PANEL_PREVIEW_SIDE).node).toBe(side.node);

    act(() => {
      probe.operations.run({ kind: 'exit-full-screen' });
    });

    // Restoring returns the sibling it hid to its prior state, and neither
    // player was replaced — same node, same handle, one instance each, nothing
    // unmounted. The auto-solo that followed focus (LW-4 slice 1) only ever
    // flipped the `audible` prop.
    expect(probe.registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(document.querySelector('[data-panel-drop-id="preview:main"]')?.hasAttribute('hidden')).toBe(false);
    const sideAfter = mountFor(probe.registry, PANEL_PREVIEW_SIDE);
    expect(sideAfter.node).toBe(side.node);
    expect(sideAfter.handle).toBe(side.handle);
    expect(player.mounts.map((mount) => mount.panel).sort()).toEqual([PANEL_PREVIEW_MAIN, PANEL_PREVIEW_SIDE]);
    expect(player.removed).toHaveLength(0);
    expect(main.audible).toBe(false);
    expect(sideAfter.audible).toBe(true);

    side.handle.togglePlayPause.mockClear();
    main.handle.togglePlayPause.mockClear();
    pressTransportKeys(shellRoot);
    expect(side.handle.togglePlayPause).toHaveBeenCalledTimes(1);
    expect(main.handle.togglePlayPause).not.toHaveBeenCalled();
  });

  // R2.1 — Full Screen showed the panels *behind* the surface it was given:
  // `enterFullScreen` hid every other registry id, and the shell draws both
  // players inside `stage:main`, so the focused player's own frame went with
  // them and the artist's picture area went blank while the reported Full Screen
  // and the transport keys still pointed at the player.
  it('draws the full-screened player, not the panels behind it, and gives it the workspace', () => {
    const { probe, shellRoot } = mountShell();
    const side = mountFor(probe.registry, PANEL_PREVIEW_SIDE);

    fireEvent.pointerDown(side.node);
    fireEvent.keyDown(shellRoot, { key: 'f' });
    expect(probe.operations.fullScreenPanelId()).toBe(PANEL_PREVIEW_SIDE);

    // The surface the artist asked for is what is drawn: the player's own node
    // is in the document and no ancestor of it stopped being displayed. Its
    // frame is the stage both players are drawn inside — the nesting, not a
    // sibling list, is what says the surface is still there.
    const stageRegion = document.querySelector<HTMLElement>('[data-panel-region="stage"]');
    const sideCard = document.querySelector<HTMLElement>(`[data-panel-drop-id="${PANEL_PREVIEW_SIDE}"]`);
    expect(sideCard).toBeTruthy();
    expect(side.node.isConnected).toBe(true);
    expect(isNonDisplayed(side.node)).toBe(false);
    expect(sideCard?.contains(side.node)).toBe(true);
    expect(stageRegion?.contains(side.node)).toBe(true);
    expect(isNonDisplayed(stageRegion as Element)).toBe(false);

    // Every other panel is non-displayed: the sibling player that shares the
    // stage, and each panel that used to hold its own region of the workspace.
    const mainCard = document.querySelector<HTMLElement>(`[data-panel-drop-id="${PANEL_PREVIEW_MAIN}"]`);
    const timelineRegion = document.querySelector<HTMLElement>('[data-panel-region="timeline"]');
    expect(mainCard).toBeTruthy();
    expect(timelineRegion).toBeTruthy();
    for (const [name, node] of Object.entries({ mainCard, timelineRegion })) {
      expect({ name, nonDisplayed: isNonDisplayed(node as Element) }).toEqual({ name, nonDisplayed: true });
    }
    for (const id of probe.registry.panelIds()) {
      if (id === PANEL_PREVIEW_SIDE || id === PANEL_PREVIEW_STAGE) continue;
      expect({ id, hidden: probe.registry.isHidden(id) }).toEqual({ id, hidden: true });
    }
    // The stage is not "another panel": it is the box the full-screened player
    // is drawn in, and it is the one panel the surface could not lose — the
    // claim the defect broke, stated on the registry as well as on the DOM.
    expect(probe.registry.isHidden(PANEL_PREVIEW_SIDE)).toBe(false);
    expect(probe.registry.isHidden(PANEL_PREVIEW_STAGE)).toBe(false);
    expect(probe.registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(true);
    expect(probe.registry.isHidden(PANEL_TIMELINE)).toBe(true);
    expect(probe.registry.isHidden(PANEL_PREVIEW_OVERLAY)).toBe(true);

    // …and the workspace is the surface's: one track, no gutter of its own, and
    // the region holding the player placed in it. That is what makes the
    // player's own box the workspace box instead of the sliver it becomes while
    // the tracks of the panels that went out of view keep their space.
    const workspace = shellRoot.querySelector<HTMLElement>('main.video-editor-panel-grid');
    expect(workspace?.style.gridTemplateRows).toBe('minmax(0,1fr)');
    expect(workspace?.style.gridTemplateColumns).toBe('minmax(0,1fr)');
    expect(stageRegion?.style.gridRow).toBe('1');
    expect(stageRegion?.style.gridColumn).toBe('1');

    // The player's own card is displayed inside that region — never a displayed
    // region whose content is gone, which is what a blank workspace looks like.
    const sideCardBox = sideCard?.closest<HTMLElement>('[role="region"]');
    expect(sideCardBox).toBeTruthy();
    expect(isNonDisplayed(sideCardBox as Element)).toBe(false);
  });

  it('gives the workspace back on Esc, with the arrangement the artist had — including a panel hidden before it', () => {
    const { probe, shellRoot } = mountShell();
    const side = mountFor(probe.registry, PANEL_PREVIEW_SIDE);
    const main = mountFor(probe.registry, PANEL_PREVIEW_MAIN);
    // The artist had already put the timeline away. That hide is theirs, not the
    // Full Screen's, so the reverse must leave it exactly as they left it.
    act(() => {
      probe.registry.hide(PANEL_TIMELINE);
    });
    const workspace = shellRoot.querySelector<HTMLElement>('main.video-editor-panel-grid');
    const rowsBefore = workspace?.style.gridTemplateRows;
    expect(rowsBefore).toBeTruthy();

    fireEvent.pointerDown(side.node);
    fireEvent.keyDown(shellRoot, { key: 'f' });
    expect(probe.operations.fullScreenPanelId()).toBe(PANEL_PREVIEW_SIDE);
    expect(document.querySelector<HTMLElement>('[data-panel-region="timeline"]')?.style.display).toBe('none');

    // Esc is the one reverse, and it redraws the workspace in the same step it
    // reports: the Full Screen it reports and the arrangement on screen agree.
    fireEvent.keyDown(shellRoot, { key: 'Escape' });
    expect(probe.operations.fullScreenPanelId()).toBeNull();
    expect(probe.operations.hasPendingRestore()).toBe(false);
    const workspaceAfter = shellRoot.querySelector<HTMLElement>('main.video-editor-panel-grid');
    expect(workspaceAfter?.style.gridTemplateRows).toBe(rowsBefore);
    expect(workspaceAfter?.style.gridTemplateRows).not.toBe('minmax(0,1fr)');
    // The region draws again; the panel the artist had hidden does not.
    const timelineRegionAfter = document.querySelector<HTMLElement>('[data-panel-region="timeline"]');
    expect(timelineRegionAfter?.style.display).not.toBe('none');
    expect(probe.registry.isHidden(PANEL_TIMELINE)).toBe(true);

    // Both players are displayed as before, and neither instance was replaced:
    // a Full Screen and its reverse are never an unmount.
    expect(probe.registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(isNonDisplayed(side.node)).toBe(false);
    expect(mountFor(probe.registry, PANEL_PREVIEW_SIDE).node).toBe(side.node);
    expect(mountFor(probe.registry, PANEL_PREVIEW_MAIN).node).toBe(main.node);
    expect(player.removed).toHaveLength(0);
  });
});

