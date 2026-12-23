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
  ASTRID_PREVIEW_PLAYER,
  PANEL_BINDING_PREVIEW,
  PANEL_PREVIEW_MAIN,
  createPanelSlotRegistry,
} from './panelSlotRegistry.ts';
import { createTimelineStore, TimelineStoreProvider } from '@/tools/video-editor/hooks/timelineStore.ts';
import type { LayoutOperations } from './layoutOperations.ts';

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
