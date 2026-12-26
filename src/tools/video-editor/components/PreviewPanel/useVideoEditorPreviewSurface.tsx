import type { ReactPortal, RefCallback, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useCallback, useMemo } from 'react';
import { shallow } from 'zustand/shallow';
import { RemotionPreview, type PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import { useSafeTimelineStoreValue, useTimelineChromeSelector, useTimelineDataSelector, useTimelinePlaybackSelector, useTimelineStoreApiSafe } from '@/tools/video-editor/hooks/timelineStore.ts';
import { isDataProviderPersistenceEnabled } from '@/tools/video-editor/data/DataProvider.ts';
import { useOptionalVideoEditorRuntime } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import { PANEL_PREVIEW_MAIN, type PanelLifecycle, type PanelSlotRegistryApi } from '@/tools/video-editor/runtime/panelSlotRegistry.ts';
import { useOptionalPanelRegistry, usePanelSlotFrom } from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';
import { useVideoEditorPreviewComposition } from './useVideoEditorPreviewComposition.ts';
import type { ShotPlacementFinding } from '@/tools/video-editor/data/shotCompositionProjection.ts';
import { isPreviewPanelAudible } from './previewPlaybackPreferences.ts';
import type { PreviewRevision } from './previewRevision.ts';

export interface VideoEditorPreviewSurface {
  /** Stable identity of this player inside the panel registry (Plan 24 LW-2). */
  panelId?: string;
  slotRef: RefCallback<HTMLDivElement>;
  portal: ReactPortal | null;
  /** The portal's container — the panel's own host node — so a host can render
   *  a boundary fallback into the panel's box without reading React's unttyped
   *  portal fields. */
  container?: Element | null;
  hasConfig: boolean;
  /** `hidden` keeps the instance mounted; `removed` is the only unmount. */
  lifecycle?: PanelLifecycle;
  hidden?: boolean;
  /** The panel's persistent player handles (Plan 24 LW-2 §2). */
  previewRef?: RefObject<PreviewHandle>;
  playerContainerRef?: RefObject<HTMLDivElement>;
  setLifecycle?: (lifecycle: PanelLifecycle) => void;
  placementFindings?: readonly ShotPlacementFinding[];
}

export function useVideoEditorPreviewSurface({
  panelId = PANEL_PREVIEW_MAIN,
  registry,
  compact = false,
  touchChrome = false,
}: {
  panelId?: string;
  /** The owning registry when the caller provides it (the shell creates it). */
  registry?: PanelSlotRegistryApi;
  compact?: boolean;
  touchChrome?: boolean;
} = {}): VideoEditorPreviewSurface {
  const resolvedConfig = useTimelineDataSelector((timeline) => timeline.resolvedConfig);
  const timelineData = useTimelineDataSelector((timeline) => timeline.data);
  const saveStatus = useTimelineChromeSelector((chrome) => chrome.saveStatus);
  const runtime = useOptionalVideoEditorRuntime();
  const compositionResolution = useVideoEditorPreviewComposition(resolvedConfig);
  const previewConfig = compositionResolution.config;
  const previewSource = compositionResolution.source;
  const previewRevision = useMemo<PreviewRevision>(() => {
    const error = runtime?.userId === null ? runtime.shots?.canonicalCompositionError : null;
    const unavailableTarget = error && typeof error === 'object'
      && 'targetRevisionId' in error && typeof error.targetRevisionId === 'string'
      ? { targetRevisionId: error.targetRevisionId, reason: error.message }
      : error ? { reason: error.message } : undefined;
    const canonicalDraft = runtime?.userId === null ? runtime.shots?.canonicalDraft : null;
    const canonicalComposition = runtime?.userId === null ? runtime.shots?.canonicalComposition : null;

    if (previewSource === 'canonical') {
      if (canonicalDraft) {
        return {
          kind: 'local',
          baseRevisionId: canonicalComposition?.headRevisionId ?? canonicalDraft.composition.headRevisionId,
          ...(unavailableTarget ? { unavailableTarget } : {}),
        };
      }
      if (canonicalComposition) {
        return {
          kind: 'committed',
          revisionId: canonicalComposition.headRevisionId,
          ...(unavailableTarget ? { unavailableTarget } : {}),
        };
      }
      return unavailableTarget
        ? { kind: 'unavailable', unavailableTarget }
        : { kind: 'unknown', reason: compositionResolution.error?.message };
    }

    // An in-memory timeline (the onboarding tour's demo) is never saved or committed: it has no revision to
    // name, and nothing about it is "unsaved" or "unavailable". Labelling it would only flash chrome over the preview.
    if (runtime?.provider && !isDataProviderPersistenceEnabled(runtime.provider)) {
      return { kind: 'unknown' };
    }

    const baseRevisionId = timelineData?.head?.headRevisionId;
    if (saveStatus !== 'saved') {
      return {
        kind: 'local',
        baseRevisionId: baseRevisionId ?? null,
        ...(unavailableTarget ? { unavailableTarget } : {}),
      };
    }
    if (baseRevisionId) {
      return {
        kind: 'committed',
        revisionId: baseRevisionId,
        ...(unavailableTarget ? { unavailableTarget } : {}),
      };
    }
    return unavailableTarget
      ? { kind: 'unavailable', unavailableTarget }
      : { kind: 'unknown', reason: 'The loaded timeline has no committed revision identity.' };
  }, [compositionResolution.error?.message, previewSource, runtime?.provider, runtime?.shots?.canonicalComposition,
    runtime?.shots?.canonicalCompositionError, runtime?.shots?.canonicalDraft, runtime?.userId,
    saveStatus, timelineData?.head?.headRevisionId]);
  const {
    currentTime,
    onPreviewTimeUpdate,
  } = useTimelinePlaybackSelector((playback) => ({
    currentTime: playback.currentTime,
    onPreviewTimeUpdate: playback.onPreviewTimeUpdate,
  }), shallow);
  // The panel's mount point, lifecycle and player handles all come from the
  // registry: this hook owns no host node, so a layout move re-parents the
  // player instead of remounting it.
  const contextRegistry = useOptionalPanelRegistry();
  const activeRegistry = registry ?? contextRegistry;
  const slot = usePanelSlotFrom(activeRegistry, panelId);
  if (!slot) {
    throw new Error('useVideoEditorPreviewSurface needs a PanelRegistryProvider or an explicit registry.');
  }
  const { slotRef, lifecycle, hidden, previewRef, playerContainerRef } = slot;
  const hostNode = activeRegistry?.hostNode(panelId) ?? null;
  const hasConfig = Boolean(previewConfig);
  // RS1.2 — the panel's own floor: the constraints of the definition it is
  // bound to, so RemotionPreview's minimum height is the component's declared
  // rule instead of one global constant.
  const minHeightPx = activeRegistry?.definitionFor(panelId)?.constraints.minHeight;
  // Plan 24 `RS1.7` — the panel the artist is working in is written by real
  // interaction: a pointer-down or focus inside this panel's player makes it
  // the focus, and the store is the one source of truth.
  const store = useTimelineStoreApiSafe();
  // R1.23 — this one write IS the focus acquisition: the timeline store owns the
  // panel the artist is working in, and the editor's single mirror
  // (`LayoutOperationsProvider`) publishes it to `ctx.creative.timelineView`.
  // The SDK store keeps no focus opinion of its own, so a preview interaction
  // and a layout-driven canvas focus can no longer disagree about which surface
  // is focused.
  const focusThisPanel = useCallback(() => {
    store?.getState().setFocusedPanelId(panelId);
  }, [store, panelId]);

  // Plan 24 `LW-4` — auto-solo. Only the panel holding focus is audible; every other
  // live player stays silent but keeps decoding its frame and its own state.
  // Plan 24 `R1.16` — with nothing focused yet, or after the focused player is removed,
  // the primary panel holds focus, so exactly one player sounds instead of every player
  // sounding while focus is null.
  const focusedPanelId = useSafeTimelineStoreValue((state) => state.focusedPanelId);
  const audible = isPreviewPanelAudible(focusedPanelId ?? PANEL_PREVIEW_MAIN, panelId);

  const portal = useMemo(() => {
    // `removed` is the only state that ends a panel's life, so it is the only
    // one that returns no portal: React then unmounts <RemotionPreview> and
    // its decoders. `hidden` deliberately keeps the portal rendered.
    if (lifecycle === 'removed' || !hostNode || !hasConfig || !previewConfig) {
      return null;
    }

    return createPortal(
      <div
        // A transparent wrapper: it adds no box, so the panel's own container
        // (and its measurement) is unchanged. React events from the portal
        // bubble to it, which is how a real pointer-down or focus is caught.
        style={{ display: 'contents' }}
        onPointerDownCapture={focusThisPanel}
        onFocusCapture={focusThisPanel}
      >
        <RemotionPreview
          // Only a content scope change replaces the player. The registry moves
          // its host between layout slots, so a move retains playback and the
          // player-owned DOM.
          key={`${runtime?.project?.projectId ?? ''}:${runtime?.timelineId ?? ''}:${previewSource}`}
          ref={previewRef}
          config={previewConfig}
          previewRevision={previewRevision}
          compact={compact}
          // R1.19 — the touch shell's device class must reach the real player:
          // its transport, hover-reveal and minimum-height floor all key off it.
          touchChrome={touchChrome}
          minHeightPx={minHeightPx}
          initialTime={currentTime}
          onTimeUpdate={(time) => onPreviewTimeUpdate(panelId, time)}
          playerContainerRef={playerContainerRef}
          panelId={panelId}
          audible={audible}
        />
      </div>,
      hostNode,
    );
  }, [
    compact,
    focusThisPanel,
    minHeightPx,
    touchChrome,
    hostNode,
    hasConfig,
    lifecycle,
    onPreviewTimeUpdate,
    playerContainerRef,
    previewRef,
    previewConfig,
    previewRevision,
    previewSource,
    runtime?.project?.projectId,
    runtime?.timelineId,
    audible,
  ]);

  return useMemo(() => ({
    panelId,
    slotRef,
    portal,
    container: hostNode,
    hasConfig: Boolean(previewConfig),
    lifecycle,
    hidden,
    previewRef,
    playerContainerRef,
    setLifecycle: (next: PanelLifecycle) => activeRegistry?.setLifecycle(panelId, next),
    placementFindings: compositionResolution.placementFindings,
  }), [activeRegistry, panelId, portal, hostNode, previewConfig, slotRef, lifecycle, hidden, previewRef, playerContainerRef,
    compositionResolution.placementFindings]);
}

/**
 * The panel's layout metadata without its portal (Plan 24 `LW-2` §1.4).
 *
 * A layout owner (the shell) needs to place and gate a panel it does not itself
 * render: the mount point, the config gate and the placement findings. The
 * portal itself is owned by the shell-scope `PreviewPanelHost`, so calling the
 * full surface hook here would resolve the composition and subscribe to
 * `currentTime` a second time only to discard `portal`. This returns the same
 * shape with `portal: null` and no playback subscription.
 */
export function usePreviewPanelMetadata({
  panelId = PANEL_PREVIEW_MAIN,
  registry,
}: {
  panelId?: string;
  /** The owning registry when the caller provides it (the shell creates it). */
  registry?: PanelSlotRegistryApi;
} = {}): VideoEditorPreviewSurface {
  const resolvedConfig = useTimelineDataSelector((timeline) => timeline.resolvedConfig);
  const compositionResolution = useVideoEditorPreviewComposition(resolvedConfig);
  const contextRegistry = useOptionalPanelRegistry();
  const activeRegistry = registry ?? contextRegistry;
  const slot = usePanelSlotFrom(activeRegistry, panelId);
  if (!slot) {
    throw new Error('usePreviewPanelMetadata needs a PanelRegistryProvider or an explicit registry.');
  }
  return useMemo(() => ({
    panelId,
    slotRef: slot.slotRef,
    portal: null,
    hasConfig: Boolean(compositionResolution.config),
    lifecycle: slot.lifecycle,
    hidden: slot.hidden,
    previewRef: slot.previewRef,
    playerContainerRef: slot.playerContainerRef,
    setLifecycle: (next: PanelLifecycle) => activeRegistry?.setLifecycle(panelId, next),
    placementFindings: compositionResolution.placementFindings,
  }), [activeRegistry, panelId, slot.slotRef, slot.lifecycle, slot.hidden, slot.previewRef, slot.playerContainerRef,
    compositionResolution.config, compositionResolution.placementFindings]);
}
