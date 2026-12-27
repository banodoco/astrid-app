/**
 * useFocusedPreviewHandle — whole-player commands resolve through the panel the
 * artist is working in (Plan 24 `LW-2` §2).
 *
 * The store no longer carries a single `previewRef`/`playerContainerRef`: with
 * two or more live players those singletons would silently address whichever
 * mounted first. The focused panel's handles come from the App-local panel
 * registry instead, and this hook is the one place that resolves them.
 *
 * Returns `null` when no panel is addressable (no demonstrated focus and no
 * shell-declared playable panel) or no registry is mounted, so callers keep the
 * same optional-chaining semantics the store refs had.
 */

import type { RefObject } from 'react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import { resolvePlayablePanelId, useSafeTimelineStoreValue } from '@/tools/video-editor/hooks/timelineStore.ts';
import { useOptionalPanelRegistry, usePanelSnapshotsFrom } from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';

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
  // mounted means no target, and callers fall back to the inert ref. Plan 24
  // `R1.13` — the target is demonstrated focus or, before any interaction, the
  // shell's declared playable panel, so the transport is not a no-op on mount.
  const panelId = useSafeTimelineStoreValue(resolvePlayablePanelId);
  const registry = useOptionalPanelRegistry();
  // Plan 24 `R1.15` — subscribe to registry changes so a panel hidden (or
  // removed) after it took focus stops resolving this render, before the
  // bridge's store-clearing effect has run. Without this, a transport key
  // pressed in that window would command a player nobody can see. The
  // subscription is optional, so a standalone surface — this hook with no
  // provider, per its null contract — reads an empty registry instead of
  // throwing.
  usePanelSnapshotsFrom(registry);
  if (!panelId || !registry) {
    return null;
  }
  // Plan 24 `R1.15` — a hidden panel is not a live target, and an id with no
  // bound definition has no player: both must read as no target, never a stale
  // or unbound handle.
  if (registry.lifecycleOf(panelId) !== 'visible' || !registry.definitionFor(panelId)) {
    return null;
  }
  return {
    panelId,
    previewRef: registry.previewRef(panelId),
    playerContainerRef: registry.playerContainerRef(panelId),
  };
}
