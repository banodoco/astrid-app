/**
 * PreviewPanelHost — the shell-scope host for one preview panel (Plan 24
 * `LW-2` §1.3, §1.2).
 *
 * Renders the panel surface's portal. Its call site is outside every layout
 * branch, so the shell — not a layout branch — owns the portal, and moving a
 * panel between layouts never unmounts the mounted player.
 *
 * RS1.2 — this host is also where the panel's adaptive size class is resolved.
 * Each host measures ITS OWN container against the constraints of the
 * definition its panel is bound to, so two panels in differently sized
 * containers classify independently. The shell-wide `compact` boolean stays an
 * input (the hint used while no box is measurable), never the only source.
 */

import { useEffect, useState, type ReactNode } from 'react';
import { useVideoEditorPreviewSurface } from '@/tools/video-editor/components/PreviewPanel/useVideoEditorPreviewSurface.tsx';
import { HostContributionErrorBoundary } from '@/tools/video-editor/runtime/ContributionErrorBoundary.tsx';
import { useOptionalPanelRegistry } from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';
import { usePanelAdaptiveSize } from '@/tools/video-editor/runtime/usePanelAdaptiveSize.ts';
import { useOptionalVideoEditorRuntime } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import { useTimelineStoreApiSafe } from '@/tools/video-editor/hooks/timelineStore.ts';

export function PreviewPanelHost({ panelId, compact = false, touchChrome = false }: {
  panelId: string;
  /** Shell-wide hint: the layout cannot honour the panel's ideal size. */
  compact?: boolean;
  touchChrome?: boolean;
}): ReactNode {
  const registry = useOptionalPanelRegistry();
  // The panel's own box: the player container is the element the panel's
  // definition measures, and it is per-instance, never shared between panels.
  const containerRef = registry?.playerContainerRef(panelId) ?? null;
  const sizeClass = usePanelAdaptiveSize({ panelId, registry, containerRef, condensed: compact });
  // A panel is never refused for being small: `below-minimum` and `compact`
  // keep the instance, its player and its controls, and only narrow the chrome.
  const compactChrome = compact || sizeClass !== 'expanded';
  const surface = useVideoEditorPreviewSurface({ panelId, compact: compactChrome, touchChrome });
  const hidden = surface.hidden === true;
  const previewRef = surface.previewRef;
  // Every live player owns its own per-surface entry (Plan 24 `RS1.13`): a
  // preview host publishes its panel's mount exactly like a timeline canvas,
  // so the SDK's per-surface map holds each side-by-side player, not the
  // canvas alone, and a remeasure of one never reports another unmounted.
  const runtime = useOptionalVideoEditorRuntime();
  const timelineViewStore = runtime?.timelineViewStore;
  // R1.23 — mount truth. The host publishes a *mounted* surface only while it
  // actually renders a live portal: no configuration, an absent slot/host and a
  // `removed` panel all yield no portal, so the SDK must not be told the surface
  // is ready; a player that threw is contained by the boundary below and counts
  // as unmounted too. A truthful `surfaceMounted:false` clears that surface's
  // viewport/geometry so the flat projection never reports ready with stale data.
  //
  // The failure belongs to the player ATTEMPT, not to the panel: the boundary
  // resets its error state whenever this host renders a new portal (its
  // children-change rule), so a retried player that mounts is reported mounted
  // again instead of leaving a stale, untrue `false` behind.
  const [failedPortal, setFailedPortal] = useState<ReactNode>(null);
  const mounted = surface.portal != null && failedPortal !== surface.portal;
  useEffect(() => {
    if (!timelineViewStore) return;
    timelineViewStore.publishSurface(panelId, mounted
      ? { surfaceMounted: true }
      : { surfaceMounted: false, viewport: null, geometry: null });
    return () => {
      timelineViewStore.publishSurface(panelId, { surfaceMounted: false, viewport: null, geometry: null });
    };
  }, [timelineViewStore, panelId, mounted]);


  const timelineStoreApi = useTimelineStoreApiSafe();
  useEffect(() => {
    // Amendment 7 / Plan 24 `R1.15` — calm layout while work is running: a
    // hidden player keeps its frame and state but must not burn CPU/GPU while
    // nobody is watching it, and must not be played again by a transport key.
    // Pause it and drop any focus it still holds, so command resolution cannot
    // reach a player nobody can see even in a shell that mounts hosts without
    // the seek-target bridge.
    if (!hidden) return;
    previewRef?.current?.pause();
    const state = timelineStoreApi?.getState();
    if (state?.focusedPanelId === panelId) state.setFocusedPanelId(null);
  }, [hidden, previewRef, panelId, timelineStoreApi]);

  // `null` only when the panel is `removed`, so React unmounts the player and
  // its decoders exactly once. A move or a hide keeps the same portal.
  if (!surface.portal) return null;
  // A player that cannot mount (a decoder the browser refuses, a config it
  // cannot render) is a failing *panel*, not a failing editor: the host
  // contains it exactly as `ExtensionPanelHost` contains an extension panel, so
  // the shell and every sibling panel's live player keep working.
  //
  // Plan 24 `R1.25` — containment happens *in the panel's own box*. The
  // boundary renders its fallback into the portal's container (the panel's
  // host node, inside its `data-panel-drop-id` box), so the creator sees the
  // failure where the panel was, not at this host's position in the shell.
  // A built-in preview panel has no owning extension, so the host owns its
  // bounded, debounced recovery control and reports the recovered attempt back
  // through `onRecover`, keeping R1.23's mount truth exact.
  return (
    <HostContributionErrorBoundary
      contributionId={panelId}
      kind="panel"
      fallbackContainer={surface.portal.containerInfo as Element | null}
      hostRecovery
      onError={() => setFailedPortal(surface.portal)}
      onRecover={() => setFailedPortal(null)}
    >
      {surface.portal}
    </HostContributionErrorBoundary>
  );
}
