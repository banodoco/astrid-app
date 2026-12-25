// @vitest-environment jsdom
/**
 * Plan 24 LW-3 — the panel chrome's drag handle and its drop-slot tag.
 *
 * The drag *geometry* is proved in `runtime/panelDragOperations.test.ts`. This
 * file proves the wiring the shell needs for the human driver to be reachable in
 * the real editor: the panel surface carries `data-panel-drop-id` (what
 * `measurePanelDropRects` reads), and the chrome grip appears only when a
 * `LayoutOperationsProvider` is above it — a standalone reading surface stays
 * bare.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PreviewPanel } from './PreviewPanel';
import { LayoutOperationsProvider } from '@/tools/video-editor/runtime/LayoutOperationsProvider.tsx';
import { createPanelSlotRegistry } from '@/tools/video-editor/runtime/panelSlotRegistry.ts';

const state = vi.hoisted(() => ({
  data: {data: {rows: [], meta: {}}, resolvedConfig: {}, trackScaleMap: {}, compositionSize: {width: 1280, height: 720}, deviceClass: 'desktop', interactionMode: 'select', gestureOwner: 'none'},
  playback: {playerContainerRef: {current: null}, currentTime: 0},
}));
vi.mock('@/tools/video-editor/hooks/timelineStore.ts', () => ({
  useTimelineDataSelector: (select: (value: typeof state.data) => unknown) => select(state.data),
  useTimelinePlaybackSelector: (select: (value: typeof state.playback) => unknown) => select(state.playback),
  useTimelineOpsSelector: (select: (value: object) => unknown) => select({}),
  useTimelineStoreApiSafe: () => null,
  useSafeTimelineStoreValue: () => null,
}));
vi.mock('@/tools/video-editor/hooks/usePerfDiagnostics.ts', () => ({useRenderDiagnostic: vi.fn()}));
vi.mock('@/shared/dev/useRenderBudget.ts', () => ({useRenderBudget: vi.fn()}));
vi.mock('./OverlayEditor.tsx', () => ({default: () => null}));

describe('PreviewPanel LW-3 drag handle', () => {
  it('tags the panel surface for drop resolution and mounts the chrome grip under a layout provider', () => {
    const registry = createPanelSlotRegistry();
    render(
      <LayoutOperationsProvider registry={registry}>
        <PreviewPanel
          surface={{hasConfig: true, panelId: 'preview:main', slotRef: vi.fn(), portal: null}}
          showOverlayEditor={false}
        />
      </LayoutOperationsProvider>,
    );
    expect(screen.getByTestId('video-editor-preview-surface'))
      .toHaveAttribute('data-panel-drop-id', 'preview:main');
    expect(screen.getByTestId('preview-panel-drag-handle'))
      .toHaveAttribute('aria-label', 'Move panel');
  });

  it('leaves a standalone reading surface (no layout provider) bare', () => {
    render(
      <PreviewPanel
        surface={{hasConfig: true, slotRef: vi.fn(), portal: null}}
        showOverlayEditor={false}
      />,
    );
    expect(screen.queryByTestId('preview-panel-drag-handle')).toBeNull();
  });
});
