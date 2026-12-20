/**
 * useFocusedPreviewHandle — whole-player commands resolve through the panel the
 * artist is working in (Plan 24 `LW-2` §2).
 *
 * The store no longer carries a single `previewRef`/`playerContainerRef`: with
 * two or more live players those singletons would silently address whichever
 * mounted first. The focused panel's handles come from the App-local panel
 * registry instead, and this hook is the one place that resolves them.
 *
 * Returns `null` when no panel holds focus or no registry is mounted, so
 * callers keep the same optional-chaining semantics the store refs had.
 */

import type { RefObject } from 'react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import { useSafeTimelineStoreValue } from '@/tools/video-editor/hooks/timelineStore.ts';
import { useOptionalPanelRegistry } from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';

/**
 * A stable, never-null player ref for callers that must keep calling
 * `previewRef.current?.…` before any panel holds focus.
 */
export const NO_PREVIEW_REF: RefObject<PreviewHandle> = { current: null };

export interface FocusedPreviewHandle {
  panelId: string;
  previewRef: RefObject<PreviewHandle>;
  playerContainerRef: RefObject<HTMLDivElement>;
}

export function useFocusedPreviewHandle(): FocusedPreviewHandle | null {
  // The safe reader keeps this hook's documented null contract: no editor
  // mounted means no focused panel, and callers fall back to the inert ref.
  const focusedPanelId = useSafeTimelineStoreValue((state) => state.playback.focusedPanelId);
  const registry = useOptionalPanelRegistry();
  if (!focusedPanelId || !registry) {
    return null;
  }
  return {
    panelId: focusedPanelId,
    previewRef: registry.previewRef(focusedPanelId),
    playerContainerRef: registry.playerContainerRef(focusedPanelId),
  };
}
