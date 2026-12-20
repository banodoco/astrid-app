/**
 * Per-player surface ownership (Plan 24 `LW-2` §2, §3; §8.2 file 1).
 *
 * Two or more live players under one provider each own their own host node,
 * slot and player handles. Moving one leaves the other's node, refs and
 * decoder subtree identical, and `hidden` keeps the instance mounted while
 * pausing it — the mounted `<video>` keeps its decoders and gestures.
 */

import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PanelRegistryProvider } from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';
import {
  PANEL_PREVIEW_MAIN,
  createPanelSlotRegistry,
  type PanelSlotRegistryApi,
} from '@/tools/video-editor/runtime/panelSlotRegistry';

const PANEL_SIDE = 'preview:side';

/** A mutable surface the mocked hook returns, so PreviewPanelHost can be driven. */
const surface = vi.hoisted(() => ({
  hidden: false,
  pause: vi.fn(),
  portal: null as ReactNode,
}));

vi.mock('@/tools/video-editor/components/PreviewPanel/useVideoEditorPreviewSurface.tsx', () => ({
  useVideoEditorPreviewSurface: () => ({
    hidden: surface.hidden,
    previewRef: { current: { pause: surface.pause } },
    portal: surface.portal,
  }),
}));

// Imported after the mock so the host picks up the mocked surface.
import { PreviewPanelHost } from '@/tools/video-editor/runtime/PreviewPanelHost';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  surface.hidden = false;
  surface.pause.mockClear();
  surface.portal = null;
});

function appendSlot(): HTMLDivElement {
  const slot = document.createElement('div');
  document.body.append(slot);
  return slot;
}

interface Counts {
  mounts: Record<string, number>;
  unmounts: Record<string, number>;
}

function Player({ panelId, counts }: { panelId: string; counts: Counts }): ReactNode {
  useEffect(() => {
    counts.mounts[panelId] = (counts.mounts[panelId] ?? 0) + 1;
    return () => {
      counts.unmounts[panelId] = (counts.unmounts[panelId] ?? 0) + 1;
    };
  }, [panelId, counts]);
  return <span data-player={panelId} />;
}

function Panel({ registry, panelId, counts }: {
  registry: PanelSlotRegistryApi;
  panelId: string;
  counts: Counts;
}): ReactNode {
  const host = registry.hostNode(panelId)!;
  const ref = registry.slotRef(panelId);
  return (
    <>
      <div data-panel={panelId} ref={ref} />
      {createPortal(<Player panelId={panelId} counts={counts} />, host)}
    </>
  );
}

function TwoSurfaces({ registry, counts }: { registry: PanelSlotRegistryApi; counts: Counts }) {
  return (
    <>
      <Panel registry={registry} panelId={PANEL_PREVIEW_MAIN} counts={counts} />
      <Panel registry={registry} panelId={PANEL_SIDE} counts={counts} />
    </>
  );
}

describe('per-player surface ownership', () => {
  it('gives each panel its own host node and player handles', () => {
    const registry = createPanelSlotRegistry();
    const hostA = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    const hostB = registry.hostNode(PANEL_SIDE)!;
    expect(hostA).not.toBe(hostB);
    expect(registry.previewRef(PANEL_PREVIEW_MAIN)).not.toBe(registry.previewRef(PANEL_SIDE));
    expect(registry.playerContainerRef(PANEL_PREVIEW_MAIN)).not.toBe(
      registry.playerContainerRef(PANEL_SIDE),
    );
  });

  it('keeps two live players independent across a move of one', () => {
    const registry = createPanelSlotRegistry();
    const counts: Counts = { mounts: {}, unmounts: {} };
    render(<TwoSurfaces registry={registry} counts={counts} />);

    const playerA = document.querySelector(`[data-player="${PANEL_PREVIEW_MAIN}"]`)!;
    const playerB = document.querySelector(`[data-player="${PANEL_SIDE}"]`)!;
    expect(counts.mounts).toEqual({ [PANEL_PREVIEW_MAIN]: 1, [PANEL_SIDE]: 1 });

    // A layout move of A is a pure DOM move: B's node and decoder subtree are
    // untouched and neither surface remounts.
    const moved = appendSlot();
    registry.slotRef(PANEL_PREVIEW_MAIN)(moved);
    expect(moved.contains(playerA)).toBe(true);
    expect(document.querySelector(`[data-player="${PANEL_PREVIEW_MAIN}"]`)).toBe(playerA);
    expect(document.querySelector(`[data-player="${PANEL_SIDE}"]`)).toBe(playerB);
    expect(counts).toEqual({
      mounts: { [PANEL_PREVIEW_MAIN]: 1, [PANEL_SIDE]: 1 },
      unmounts: {},
    });
  });

  it('hiding one panel keeps its frame and mounts nothing new', () => {
    const registry = createPanelSlotRegistry();
    const counts: Counts = { mounts: {}, unmounts: {} };
    render(<TwoSurfaces registry={registry} counts={counts} />);
    const hostA = registry.hostNode(PANEL_PREVIEW_MAIN)!;

    registry.setLifecycle(PANEL_PREVIEW_MAIN, 'hidden');
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(true);
    expect(hostA.isConnected).toBe(true);
    expect(counts.unmounts).toEqual({});
    expect(counts.mounts).toEqual({ [PANEL_PREVIEW_MAIN]: 1, [PANEL_SIDE]: 1 });
  });
});

describe('PreviewPanelHost', () => {
  it('renders the surface portal while the panel is mounted', () => {
    surface.portal = <span data-testid="portal" />;
    const { getByTestId } = render(<PreviewPanelHost panelId={PANEL_PREVIEW_MAIN} />);
    expect(getByTestId('portal')).toBeTruthy();
    expect(surface.pause).not.toHaveBeenCalled();
  });

  it('pauses the player when the panel becomes hidden', () => {
    surface.portal = <span data-testid="portal" />;
    const { rerender } = render(<PreviewPanelHost panelId={PANEL_PREVIEW_MAIN} />);
    surface.hidden = true;
    rerender(<PreviewPanelHost panelId={PANEL_PREVIEW_MAIN} />);
    expect(surface.pause).toHaveBeenCalledTimes(1);
  });

  it('renders nothing when the panel is removed (portal null)', () => {
    surface.portal = null;
    const { container } = render(<PreviewPanelHost panelId={PANEL_PREVIEW_MAIN} />);
    expect(container.querySelector('[data-testid="portal"]')).toBeNull();
  });
});

describe('PreviewPanelHost — adaptive size (RS1.2)', () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  let observers: { callback: ResizeObserverCallback; targets: Set<Element> }[];

  beforeEach(() => {
    observers = [];
    globalThis.ResizeObserver = class {
      readonly targets = new Set<Element>();
      constructor(readonly callback: ResizeObserverCallback) {
        observers.push(this);
      }
      observe(target: Element) {
        this.targets.add(target);
      }
      unobserve() {}
      disconnect() {
        this.targets.clear();
      }
    } as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver;
  });

  /** A container with a real box: the panel's own measurable surface. */
  function measurableBox(width: number, height: number): HTMLDivElement {
    const element = document.createElement('div');
    document.body.append(element);
    element.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
    return element;
  }

  function resize(element: HTMLElement): void {
    act(() => {
      for (const observer of observers) {
        if (observer.targets.has(element)) {
          observer.callback([], observer as unknown as ResizeObserver);
        }
      }
    });
  }

  it('classifies two panels independently from their own containers, without changing identity', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    registry.register(PANEL_SIDE);
    const mainBox = measurableBox(640, 360);
    const sideBox = measurableBox(240, 135);
    registry.playerContainerRef(PANEL_PREVIEW_MAIN).current = mainBox;
    registry.playerContainerRef(PANEL_SIDE).current = sideBox;
    const mainInstance = registry.instanceOf(PANEL_PREVIEW_MAIN);
    const sideInstance = registry.instanceOf(PANEL_SIDE);
    const sidePlayer = registry.previewRef(PANEL_SIDE);

    render(
      <PanelRegistryProvider registry={registry}>
        {/* One shell-wide hint, two differently sized containers. */}
        <PreviewPanelHost panelId={PANEL_PREVIEW_MAIN} compact={false} />
        <PreviewPanelHost panelId={PANEL_SIDE} compact={false} />
      </PanelRegistryProvider>,
    );

    expect(registry.sizeClassOf(PANEL_PREVIEW_MAIN)).toBe('expanded');
    expect(registry.sizeClassOf(PANEL_SIDE)).toBe('compact');

    // Resizing one panel below its declared minimum re-classifies only that
    // panel, in place: the instance and the player handles are the same objects.
    sideBox.getBoundingClientRect = () => new DOMRect(0, 0, 100, 50);
    resize(sideBox);
    expect(registry.sizeClassOf(PANEL_SIDE)).toBe('below-minimum');
    expect(registry.sizeClassOf(PANEL_PREVIEW_MAIN)).toBe('expanded');
    expect(registry.instanceOf(PANEL_PREVIEW_MAIN)).toBe(mainInstance);
    expect(registry.instanceOf(PANEL_SIDE)).toBe(sideInstance);
    expect(registry.previewRef(PANEL_SIDE)).toBe(sidePlayer);

    // Growing it past the declared ideal promotes it, still the same instance.
    sideBox.getBoundingClientRect = () => new DOMRect(0, 0, 960, 540);
    resize(sideBox);
    expect(registry.sizeClassOf(PANEL_SIDE)).toBe('expanded');
    expect(registry.instanceOf(PANEL_SIDE)).toBe(sideInstance);
    expect(registry.previewRef(PANEL_SIDE)).toBe(sidePlayer);
  });

  it('uses the shell-wide hint only while no container is measurable', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    registry.register(PANEL_SIDE);

    render(
      <PanelRegistryProvider registry={registry}>
        <PreviewPanelHost panelId={PANEL_PREVIEW_MAIN} compact />
        <PreviewPanelHost panelId={PANEL_SIDE} compact={false} />
      </PanelRegistryProvider>,
    );

    // jsdom has no layout, so both containers measure 0x0: the hint decides.
    expect(registry.sizeClassOf(PANEL_PREVIEW_MAIN)).toBe('compact');
    expect(registry.sizeClassOf(PANEL_SIDE)).toBe('expanded');
  });
});
