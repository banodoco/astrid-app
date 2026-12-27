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
  // Plan 24 `R1.13` / `R1.15` — the shell's declared playable panel, re-read
  // whenever the registry changes (`panels` drives the re-render). Only a
  // *displayed* main preview is a target: a hidden one is not the artist's live
  // preview, so `null` outside the shell and while the panel is suppressed.
  const hasMainPreview = registry?.lifecycleOf(PANEL_PREVIEW_MAIN) === 'visible';
  useEffect(() => {
    if (!registry || !store) return;
    store.getState().setPlayablePanelId(hasMainPreview ? PANEL_PREVIEW_MAIN : null);
  }, [hasMainPreview, registry, store]);
  useEffect(() => {
    if (!registry || !store) return;
    const resolve = () => {
      const panelId = resolvePlayablePanelId(store.getState());
      // Plan 24 `R1.15` — a hidden panel is not live focus: never seek (or
      // play) a player nobody can see.
      if (!panelId || registry.lifecycleOf(panelId) !== 'visible') return null;
      return registry.previewRef(panelId).current;
    };
    store.getState().setFocusedPreviewResolver(resolve);
    return () => store.getState().setFocusedPreviewResolver(null);
  }, [registry, store]);
  // Plan 24 `RS1.7` / `R1.13` / `R1.15` — a removed *or hidden* panel can keep
  // neither focus nor the playable target: a hidden player must not be played
  // again by a transport key. `lifecycleOf` reads `removed` for an absent id and
  // `hidden` for a suppressed one, so only `visible` is addressable. Clearing is
  // the deterministic fallback: no invented panel, and nothing re-creates the
  // instance just to hold either.
  useEffect(() => {
    if (!registry || !store) return;
    const state = store.getState();
    if (state.focusedPanelId && registry.lifecycleOf(state.focusedPanelId) !== 'visible') {
      state.setFocusedPanelId(null);
    }
    if (state.playablePanelId && registry.lifecycleOf(state.playablePanelId) !== 'visible') {
      state.setPlayablePanelId(null);
    }
  }, [panels, registry, store]);
  return null;
}
