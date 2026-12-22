/**
 * TimelineSeekTargetBridge — publishes a shell's seek target onto the
 * provider-scoped store (Plan 24 `RS1.5` / `R1.13` / `R1.14`).
 *
 * The playback synchroniser (`useTimelineState`) runs above the shell-owned
 * panel registry, so it cannot read the registry through React context.
 * Whatever changes a scroll position, a ruler click, a cursor drag or a
 * transport key resolves the target at call time from the store field this
 * bridge writes:
 *
 * - `playablePanelId` — the shell's declared playable panel, so a freshly
 *   mounted editor is controllable before the artist has interacted with any
 *   panel (`R1.13`); `focusedPanelId` alone records demonstrated interaction
 *   and would otherwise leave the resolver answering `null`.
 * - `focusedPreviewResolver` — resolves the live focused player handle
 *   (`RS1.5`).
 *
 * Mount exactly one **inside** a `PanelRegistryProvider`. The real
 * `TimelineEditorShellCore` mounts it, and so must every custom shell that owns
 * its own registry — otherwise the timeline has no `focusedPreviewResolver` and
 * a ruler click or cursor drag is a silent no-op (`R1.14`). The store is read
 * through the safe reader, so a shell rendered outside a
 * `TimelineStoreProvider` simply publishes nothing instead of throwing.
 */

import { useEffect } from 'react';
import {
  resolvePlayablePanelId,
  useTimelineStoreApiSafe,
} from '@/tools/video-editor/hooks/timelineStore.ts';
import {
  useOptionalPanelRegistry,
  usePanelSnapshots,
} from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';
import { PANEL_PREVIEW_MAIN } from '@/tools/video-editor/runtime/panelSlotRegistry.ts';

export function TimelineSeekTargetBridge(): null {
  const store = useTimelineStoreApiSafe();
  const registry = useOptionalPanelRegistry();
  const panels = usePanelSnapshots();
  // Plan 24 `R1.13` — the shell's declared playable panel, re-read whenever the
  // registry changes (`panels` drives the re-render). `null` outside the shell.
  const hasMainPreview = registry?.has(PANEL_PREVIEW_MAIN) ?? false;
  useEffect(() => {
    if (!registry || !store) return;
    store.getState().setPlayablePanelId(hasMainPreview ? PANEL_PREVIEW_MAIN : null);
  }, [hasMainPreview, registry, store]);
  useEffect(() => {
    if (!registry || !store) return;
    const resolve = () => {
      const panelId = resolvePlayablePanelId(store.getState());
      return panelId ? registry.previewRef(panelId).current : null;
    };
    store.getState().setFocusedPreviewResolver(resolve);
    return () => store.getState().setFocusedPreviewResolver(null);
  }, [registry, store]);
  // Plan 24 `RS1.7` / `R1.13` — a removed panel can keep neither focus nor the
  // playable target. Clearing is the deterministic fallback: no invented panel,
  // and nothing re-creates the removed instance just to hold either.
  useEffect(() => {
    if (!registry || !store) return;
    const state = store.getState();
    if (state.focusedPanelId && !registry.has(state.focusedPanelId)) {
      state.setFocusedPanelId(null);
    }
    if (state.playablePanelId && !registry.has(state.playablePanelId)) {
      state.setPlayablePanelId(null);
    }
  }, [panels, registry, store]);
  return null;
}
