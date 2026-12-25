/**
 * `useStandalonePreviewPanelFocus` — a surface that hosts the store's only player
 * is the focused panel (Plan 24 `RS1.7`).
 *
 * Focus is what lets a player's frames reach the shared timeline playhead, and
 * inside the shell it is written by real interaction: several live players share
 * one store, so only the panel the artist is working in may move the clock. A
 * surface that owns a single player of its own — the staged homepage editor, the
 * shot preview, the compact preview — has exactly one candidate, so it declares
 * that panel for as long as it is mounted, and never leaves focus pointing at a
 * panel that is gone.
 */

import { useEffect } from 'react';
import { useTimelineStoreApiSafe } from '@/tools/video-editor/hooks/timelineStore.ts';
import { PANEL_PREVIEW_MAIN } from '@/tools/video-editor/runtime/panelSlotRegistry.ts';

export function useStandalonePreviewPanelFocus(panelId: string = PANEL_PREVIEW_MAIN): void {
  // The safe reader keeps the surface mountable with no editor above it (the
  // compact preview renders in bare harnesses and in tests).
  const store = useTimelineStoreApiSafe();
  useEffect(() => {
    if (!store) return undefined;
    store.getState().setFocusedPanelId(panelId);
    return () => {
      if (store.getState().focusedPanelId === panelId) {
        store.getState().setFocusedPanelId(null);
      }
    };
  }, [panelId, store]);
}
