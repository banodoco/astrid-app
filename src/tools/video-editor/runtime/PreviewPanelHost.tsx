/**
 * PreviewPanelHost — the shell-scope host for one preview panel (Plan 24
 * `LW-2` §1.3).
 *
 * Renders the panel surface's portal. Its call site is outside every layout
 * branch, so the shell — not a layout branch — owns the portal, and moving a
 * panel between layouts never unmounts the mounted player.
 */

import { useEffect, type ReactNode } from 'react';
import { useVideoEditorPreviewSurface } from '@/tools/video-editor/components/PreviewPanel/useVideoEditorPreviewSurface.tsx';

export function PreviewPanelHost({ panelId, compact = false, touchChrome = false }: {
  panelId: string;
  compact?: boolean;
  touchChrome?: boolean;
}): ReactNode {
  const surface = useVideoEditorPreviewSurface({ panelId, compact, touchChrome });
  const hidden = surface.hidden === true;
  const previewRef = surface.previewRef;

  useEffect(() => {
    // Amendment 7 — calm layout while work is running: a hidden player keeps its
    // frame and state but must not burn CPU/GPU while nobody is watching it.
    if (hidden) {
      previewRef?.current?.pause();
    }
  }, [hidden, previewRef]);

  // `null` only when the panel is `removed`, so React unmounts the player and
  // its decoders exactly once. A move or a hide keeps the same portal.
  return surface.portal;
}
