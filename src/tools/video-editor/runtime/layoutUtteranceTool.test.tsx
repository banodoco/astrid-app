// @vitest-environment jsdom
/**
 * Plan 24 LW-3 — the agent-chat layout tool registration.
 *
 * Two levels, matching the two things that could silently break:
 *  1. the pure registry (register / replace / dispose / dispatch), and
 *  2. the mounted binding — that `LayoutUtteranceToolBinding` exposes the real
 *     conversational driver, so a chat turn reaches the same operation the drag
 *     driver and the Esc binding run.
 *
 * R1.11 adds the guards that stop a chat turn from fighting the creator's hand
 * (a gesture in flight) or reporting a false success (a reverse with nothing to
 * reverse).
 *
 * The third level is the *production* consumer (R1.10): the chat renders in
 * another subtree, so `LayoutUtteranceToolBinding` also publishes the tool to
 * the app-level `AgentChatContext` the chat reads — that is what the last
 * describe block mounts and drives, with no test-only handle of its own.
 */
import { act, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createLayoutUtteranceToolRegistry, type LayoutUtteranceToolRegistry } from './layoutUtteranceTool.ts';
import {
  LayoutOperationsProvider,
  LayoutUtteranceToolBinding,
  useLayoutUtteranceTool,
} from './LayoutOperationsProvider.tsx';
import { PanelRegistryProvider } from './PanelRegistryProvider.tsx';
import {
  APP_PREVIEW_PANEL_IDS,
  ASTRID_PREVIEW_PLAYER,
  ASTRID_TIMELINE,
  PANEL_BINDING_PREVIEW,
  PANEL_BINDING_TIMELINE,
  PANEL_PREVIEW_MAIN,
  PANEL_PREVIEW_SIDE,
  PANEL_TIMELINE,
  createPanelSlotRegistry,
} from './panelSlotRegistry.ts';
import { createTimelineStore, TimelineStoreProvider } from '@/tools/video-editor/hooks/timelineStore.ts';
import { createLayoutOperations, type LayoutOperations } from './layoutOperations.ts';
import { AgentChatProvider, useAgentChatBridge, type AgentChatContextValue } from '@/shared/contexts/AgentChatContext.tsx';

// The chat provider reads the video editor's tool settings; this file only cares
// that the bridge it publishes carries the layout tool.
vi.mock('@/shared/hooks/settings/useToolSettings', () => ({
  useToolSettings: () => ({ settings: { lastTimelineId: null } }),
}));

describe('createLayoutUtteranceToolRegistry', () => {
  it('dispatches to the registered handler and reports an unknown request as unclaimed', () => {
    const tool = createLayoutUtteranceToolRegistry();
    expect(tool.dispatch('full screen that')).toBe(false);

    tool.register((text) => text === 'full screen that');
    expect(tool.dispatch('full screen that')).toBe(true);
    expect(tool.dispatch('add a title')).toBe(false);
  });

  it('lets a later registration replace an earlier one, and only its own disposer clears it', () => {
    const tool = createLayoutUtteranceToolRegistry();
    const first = vi.fn(() => true);
    const second = vi.fn(() => true);
    const disposeFirst = tool.register(first);
    tool.register(second);

    expect(tool.dispatch('x')).toBe(true);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();

    // The stale first disposer must not unregister the live second handler.
    disposeFirst();
    expect(tool.dispatch('x')).toBe(true);
    expect(second).toHaveBeenCalledTimes(2);
  });
});

describe('LayoutUtteranceToolBinding', () => {
  it('exposes the conversational driver so a chat turn runs the same layout operation', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN, {
      componentId: ASTRID_PREVIEW_PLAYER.componentId,
      version: ASTRID_PREVIEW_PLAYER.version,
      binding: PANEL_BINDING_PREVIEW,
    });
    const operations = { run: vi.fn() } as unknown as LayoutOperations;
    let tool: LayoutUtteranceToolRegistry | null = null;
    function Capture(): null {
      tool = useLayoutUtteranceTool();
      return null;
    }

    render(
      <PanelRegistryProvider registry={registry}>
        <LayoutOperationsProvider registry={registry} operations={operations}>
          <Capture />
          <LayoutUtteranceToolBinding />
        </LayoutOperationsProvider>
      </PanelRegistryProvider>,
    );

    expect(tool).not.toBeNull();
    // "that" resolves to the focused panel, else the first preview panel — the
    // same resolution the drag driver's ids use.
    expect(tool!.dispatch('show me that full screen')).toBe(true);
    expect(operations.run).toHaveBeenCalledWith({ kind: 'full-screen', panelId: PANEL_PREVIEW_MAIN });

    // A request the vocabulary does not own stays with the caller.
    expect(tool!.dispatch('export this timeline')).toBe(false);
  });
});

/**
 * R1.10 — the *production* consumer. The chat renders outside the editor's
 * provider tree (the tasks pane), so the binding publishes the tool to the
 * app-level `AgentChatContext`; these cases mount that provider, read the tool
 * the way `AgentChat`'s send path reads it, and drive the two acceptance
 * utterances. Nothing here registers a handler, builds an operations object or
 * reaches for `useLayoutUtteranceTool()` — the tool, its driver and the
 * operations are all production code, reached through the chat's own channel.
 */
describe('LayoutUtteranceToolBinding publishes the tool to the app-level chat bridge (R1.10)', () => {
  function mountChatBridge() {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN, {
      componentId: ASTRID_PREVIEW_PLAYER.componentId,
      version: ASTRID_PREVIEW_PLAYER.version,
      binding: PANEL_BINDING_PREVIEW,
    });
    registry.register(PANEL_TIMELINE, {
      componentId: ASTRID_TIMELINE.componentId,
      version: ASTRID_TIMELINE.version,
      binding: PANEL_BINDING_TIMELINE,
    });
    // The shell's own panel factory: a request that names the App's second player
    // mounts it here, through the same contract as the first — `showPanels` asks
    // for it before the baseline is taken, exactly as `TimelineEditorShellCore`
    // wires it.
    const operations = createLayoutOperations(registry, undefined, {
      ensurePanel: (panelId) => {
        if (!registry.has(panelId)) {
          registry.register(panelId, {
            componentId: ASTRID_PREVIEW_PLAYER.componentId,
            version: ASTRID_PREVIEW_PLAYER.version,
            binding: PANEL_BINDING_PREVIEW,
          });
        }
        return registry.has(panelId);
      },
    });
    let bridge: AgentChatContextValue | null = null;
    function ChatBridgeReader(): null {
      bridge = useAgentChatBridge();
      return null;
    }
    render(
      <AgentChatProvider>
        <PanelRegistryProvider registry={registry}>
          <LayoutOperationsProvider registry={registry} operations={operations} takePanelIds={APP_PREVIEW_PANEL_IDS}>
            <ChatBridgeReader />
            <LayoutUtteranceToolBinding />
          </LayoutOperationsProvider>
        </PanelRegistryProvider>
      </AgentChatProvider>,
    );
    if (!bridge) throw new Error('the chat provider published no bridge');
    const tool = (bridge as AgentChatContextValue).layoutUtteranceTool;
    if (!tool) throw new Error('the editor published no layout tool to the chat bridge');
    return { registry, tool };
  }

  it('reaches the real operations for both acceptance utterances', () => {
    const { registry, tool } = mountChatBridge();

    // "show me that full screen" — "that" resolves to the focused panel, else the
    // first preview panel, and Full Screen hides its siblings.
    let claimed = false;
    act(() => { claimed = tool.dispatch('show me that full screen'); });
    expect(claimed).toBe(true);
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(registry.isHidden(PANEL_TIMELINE)).toBe(true);

    // "put takes A and B side by side" — the App's two takes, the second player
    // mounted on demand by the operation itself.
    act(() => { claimed = tool.dispatch('put takes A and B side by side'); });
    expect(claimed).toBe(true);
    expect(registry.has(PANEL_PREVIEW_SIDE)).toBe(true);
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(registry.isHidden(PANEL_PREVIEW_SIDE)).toBe(false);
  });

  it('leaves an ordinary message to the caller, and the layout untouched', () => {
    const { registry, tool } = mountChatBridge();

    let claimed = true;
    act(() => { claimed = tool.dispatch('export this timeline as mp4'); });
    expect(claimed).toBe(false);
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(registry.isHidden(PANEL_TIMELINE)).toBe(false);
    expect(registry.has(PANEL_PREVIEW_SIDE)).toBe(false);
  });
});

describe('useLayoutUtteranceDispatch guards (R1.11)', () => {
  function mount(operations: LayoutOperations, store = createTimelineStore()) {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN, {
      componentId: ASTRID_PREVIEW_PLAYER.componentId,
      version: ASTRID_PREVIEW_PLAYER.version,
      binding: PANEL_BINDING_PREVIEW,
    });
    let tool: LayoutUtteranceToolRegistry | null = null;
    function Capture(): null {
      tool = useLayoutUtteranceTool();
      return null;
    }
    render(
      <PanelRegistryProvider registry={registry}>
        <TimelineStoreProvider store={store}>
          <LayoutOperationsProvider registry={registry} operations={operations}>
            <Capture />
            <LayoutUtteranceToolBinding />
          </LayoutOperationsProvider>
        </TimelineStoreProvider>
      </PanelRegistryProvider>,
    );
    return { dispatch: (text: string) => tool!.dispatch(text), store };
  }

  it('declines a layout request while a gesture owns the pointer, then runs it after the gesture ends', () => {
    const operations = { run: vi.fn(), hasPendingRestore: () => false } as unknown as LayoutOperations;
    const store = createTimelineStore();
    const { dispatch } = mount(operations, store);

    act(() => {
      store.getState().syncSlices({ data: { ...store.getState().data, gestureOwner: 'ruler' } });
    });
    expect(dispatch('show me that full screen')).toBe(false);
    expect(operations.run).not.toHaveBeenCalled();

    act(() => {
      store.getState().syncSlices({ data: { ...store.getState().data, gestureOwner: 'none' } });
    });
    expect(dispatch('show me that full screen')).toBe(true);
    expect(operations.run).toHaveBeenCalledWith({ kind: 'full-screen', panelId: PANEL_PREVIEW_MAIN });
  });

  it('declines a reverse with nothing to reverse instead of reporting success', () => {
    const operations = { run: vi.fn(), hasPendingRestore: () => false } as unknown as LayoutOperations;
    const { dispatch } = mount(operations);

    expect(dispatch('restore the prior layout')).toBe(false);
    expect(operations.run).not.toHaveBeenCalled();
  });

  it('runs a reverse while one is pending', () => {
    const operations = { run: vi.fn(), hasPendingRestore: () => true } as unknown as LayoutOperations;
    const { dispatch } = mount(operations);

    expect(dispatch('restore the prior layout')).toBe(true);
    expect(operations.run).toHaveBeenCalledWith({ kind: 'restore-prior-layout' });
  });

  it('declines a negated request and a request that names no live panel', () => {
    const operations = { run: vi.fn(), hasPendingRestore: () => false } as unknown as LayoutOperations;
    const { dispatch } = mount(operations);

    expect(dispatch("don't show me that full screen")).toBe(false);
    expect(dispatch('put take A and B side by side')).toBe(false);
    expect(operations.run).not.toHaveBeenCalled();
  });
});
