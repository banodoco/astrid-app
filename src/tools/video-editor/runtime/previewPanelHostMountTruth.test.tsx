// @vitest-environment jsdom
/**
 * R1.23 — truthful per-surface mount state (Plan 24 `R` round 1, finding R1.23).
 *
 * `PreviewPanelHost` must publish a *mounted* surface only while it actually
 * renders a live portal. Previously the host published `surfaceMounted:true`
 * the moment it mounted, even when there was no configuration, `surface.portal`
 * was `null`, the slot was absent, or the player had thrown inside its error
 * boundary — so the SDK reported a ready surface with no player behind it.
 */
import { type ReactNode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TimelineViewStoreApi } from '@/tools/video-editor/lib/timeline-view-store';

const PANEL = 'preview:main';

const h = vi.hoisted(() => ({
  store: null as TimelineViewStoreApi | null,
  surface: {
    hidden: false,
    previewRef: { current: null as { pause?: () => void } | null },
    portal: null as ReactNode,
  },
}));

vi.mock('@/tools/video-editor/components/PreviewPanel/useVideoEditorPreviewSurface.tsx', () => ({
  useVideoEditorPreviewSurface: () => ({
    hidden: h.surface.hidden,
    previewRef: h.surface.previewRef,
    portal: h.surface.portal,
  }),
}));
vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', () => ({
  useOptionalVideoEditorRuntime: () => ({ timelineViewStore: h.store }),
  useVideoEditorRuntime: () => ({ timelineViewStore: h.store }),
}));
vi.mock('@/tools/video-editor/runtime/PanelRegistryProvider.tsx', () => ({
  useOptionalPanelRegistry: () => null,
}));
vi.mock('@/tools/video-editor/runtime/usePanelAdaptiveSize.ts', () => ({
  usePanelAdaptiveSize: () => 'expanded',
}));

import { createTimelineViewStore } from '@/tools/video-editor/lib/timeline-view-store';
import { PreviewPanelHost } from './PreviewPanelHost';

/** A player component that fails to render, exercising the host's boundary. */
function Throwing(): ReactNode {
  throw new Error('player cannot mount');
}

beforeEach(() => {
  h.store = createTimelineViewStore();
  h.surface.hidden = false;
  h.surface.portal = null;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('R1.23 — PreviewPanelHost publishes mount truth', () => {
  it('never reports a mounted surface while there is no portal', () => {
    render(<PreviewPanelHost panelId={PANEL} />);
    // No configuration / no slot / removed panel all yield no portal.
    expect(h.store!.getSnapshot().surfaces[PANEL]?.surfaceMounted).not.toBe(true);
  });

  it('reports mounted while a live portal is rendered, and unmounted on removal', () => {
    h.surface.portal = <span data-player={PANEL} />;
    const view = render(<PreviewPanelHost panelId={PANEL} />);
    expect(h.store!.getSnapshot().surfaces[PANEL]?.surfaceMounted).toBe(true);

    // A removed panel yields no portal: the surface must clear, with no stale
    // viewport/geometry left ready for the flat projection.
    act(() => {
      h.surface.portal = null;
    });
    view.rerender(<PreviewPanelHost panelId={PANEL} />);
    const snap = h.store!.getSnapshot().surfaces[PANEL];
    expect(snap?.surfaceMounted).toBe(false);
    expect(snap?.viewport ?? null).toBeNull();

    // A full unmount also clears the surface.
    view.unmount();
    expect(h.store!.getSnapshot().surfaces[PANEL]?.surfaceMounted).toBe(false);
  });

  it('reports unmounted when the player throws inside the error boundary', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.surface.portal = <Throwing />;
    render(<PreviewPanelHost panelId={PANEL} />);
    expect(h.store!.getSnapshot().surfaces[PANEL]?.surfaceMounted).toBe(false);
    errorSpy.mockRestore();
  });

  it('keeps a hidden panel mounted (hide never unmounts)', () => {
    h.surface.hidden = true;
    h.surface.portal = <span data-player={PANEL} />;
    render(<PreviewPanelHost panelId={PANEL} />);
    expect(h.store!.getSnapshot().surfaces[PANEL]?.surfaceMounted).toBe(true);
  });
});
