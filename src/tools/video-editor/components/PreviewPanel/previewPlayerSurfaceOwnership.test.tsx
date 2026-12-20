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
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
