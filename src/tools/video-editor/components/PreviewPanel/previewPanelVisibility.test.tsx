// @vitest-environment jsdom
/**
 * RS1.10 — hidden visibility and auto-pause are enforced across actual layouts.
 *
 * The registry exposes an ordinary one-step show/hide (independent of
 * `capturePriorLayout`/`restorePriorLayout`), and the complete preview panel —
 * not just its inner player slot — goes invisible and noninteractive when
 * hidden, then comes back with the same card, slot DOM node, player handle and
 * frame. The player's "pause once, stay mounted" half is proved by the host
 * suite (`previewPlayerSurfaceOwnership.test.tsx`, RS1.13): `PreviewPanelHost`
 * pauses on `hidden` and keeps the same portal.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PANEL_PREVIEW_MAIN, createPanelSlotRegistry } from '@/tools/video-editor/runtime/panelSlotRegistry';

const state = vi.hoisted(() => ({
  data: {
    data: { rows: [], meta: {} },
    resolvedConfig: {},
    trackScaleMap: {},
    compositionSize: { width: 1280, height: 720 },
    deviceClass: 'desktop',
    interactionMode: 'select',
    gestureOwner: 'none',
  },
  playback: { playerContainerRef: { current: null }, currentTime: 0 },
  slot: { hidden: false },
}));

vi.mock('@/tools/video-editor/hooks/timelineStore.ts', () => ({
  useTimelineDataSelector: (select: (value: typeof state.data) => unknown) => select(state.data),
  useTimelinePlaybackSelector: (select: (value: typeof state.playback) => unknown) => select(state.playback),
  useTimelineOpsSelector: (select: (value: object) => unknown) => select({}),
}));
vi.mock('@/tools/video-editor/hooks/usePerfDiagnostics.ts', () => ({ useRenderDiagnostic: vi.fn() }));
vi.mock('@/shared/dev/useRenderBudget.ts', () => ({ useRenderBudget: vi.fn() }));
vi.mock('./OverlayEditor.tsx', () => ({ default: () => null }));
// The panel side reads its mount point and live lifecycle from the registry; a
// mounted, visible panel is the default and `hidden` is the only variable.
vi.mock('@/tools/video-editor/runtime/PanelRegistryProvider.tsx', () => ({
  useOptionalPanelSlot: () => ({
    hidden: state.slot.hidden,
    lifecycle: 'hidden',
    removed: false,
    slotRef: () => {},
    previewRef: { current: null },
    playerContainerRef: { current: null },
  }),
}));

// Imported after the mocks so the panel picks them up.
import { PreviewPanel } from './PreviewPanel';

afterEach(() => {
  cleanup();
  state.slot.hidden = false;
});

function appendSlot(): HTMLDivElement {
  const slot = document.createElement('div');
  document.body.append(slot);
  return slot;
}

describe('RS1.10 — the registry has an ordinary one-step show/hide', () => {
  it('hides and shows a live panel, keeping its host node and player handle', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    const previewRef = registry.previewRef(PANEL_PREVIEW_MAIN);
    registry.slotRef(PANEL_PREVIEW_MAIN)(appendSlot());

    registry.hide(PANEL_PREVIEW_MAIN);
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(true);
    expect(host.isConnected).toBe(true);

    // Show clears visibility in one step, with no capturePriorLayout required,
    // and the instance, host node and handles are the same objects afterwards.
    registry.show(PANEL_PREVIEW_MAIN);
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(registry.hostNode(PANEL_PREVIEW_MAIN)).toBe(host);
    expect(registry.previewRef(PANEL_PREVIEW_MAIN)).toBe(previewRef);
    expect(registry.has(PANEL_PREVIEW_MAIN)).toBe(true);
  });

  it('never resurrects a removed panel and needs no prior-layout capture', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    registry.setLifecycle(PANEL_PREVIEW_MAIN, 'removed');
    registry.show(PANEL_PREVIEW_MAIN);
    expect(registry.has(PANEL_PREVIEW_MAIN)).toBe(false);

    registry.register(PANEL_PREVIEW_MAIN);
    registry.hide(PANEL_PREVIEW_MAIN);
    registry.show(PANEL_PREVIEW_MAIN);
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
  });
});

describe('RS1.10 — PreviewPanel suppresses the complete panel, not just its slot', () => {
  it('makes the whole card invisible and noninteractive while hidden, player slot still mounted', () => {
    state.slot.hidden = true;
    render(<PreviewPanel surface={{ hasConfig: true, slotRef: vi.fn(), portal: null }} showOverlayEditor={false} />);

    const card = screen.getByTestId('video-editor-preview-surface').closest('[role="region"]')!;
    expect(card).toHaveAttribute('hidden');
    expect(card).toHaveAttribute('aria-hidden', 'true');
    expect(card.style.display).toBe('none');
    // The player's slot stays in the tree: hiding never unmounts the instance.
    expect(screen.getByTestId('video-editor-preview-surface')).toBeTruthy();
  });

  it('shows the complete panel again with the same card and slot node, in one step', () => {
    state.slot.hidden = true;
    const { rerender } = render(
      <PreviewPanel surface={{ hasConfig: true, slotRef: vi.fn(), portal: null }} showOverlayEditor={false} />,
    );
    const card = screen.getByTestId('video-editor-preview-surface').closest('[role="region"]')!;
    const slot = screen.getByTestId('video-editor-preview-surface');

    state.slot.hidden = false;
    rerender(<PreviewPanel surface={{ hasConfig: true, slotRef: vi.fn(), portal: null }} showOverlayEditor={false} />);

    // Same DOM node, no remount: identity survives a hide/show cycle.
    expect(screen.getByTestId('video-editor-preview-surface').closest('[role="region"]')).toBe(card);
    expect(screen.getByTestId('video-editor-preview-surface')).toBe(slot);
    expect(card).not.toHaveAttribute('hidden');
    expect(card).not.toHaveAttribute('aria-hidden');
    expect(card.style.display).toBe('');
  });
});
