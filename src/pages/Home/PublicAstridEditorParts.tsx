import { Component, lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { RemotionPreview, type PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import { PreviewMediaFailurePolicyProvider, useOptionalPreviewMediaFailure } from '@/tools/video-editor/compositions/PreviewMediaFailureContext.tsx';
import { TimelineEditorCoreBody } from '@/tools/video-editor/components/TimelineEditor/TimelineEditorCoreBody.tsx';
import type { PropertiesPanelBody } from '@/tools/video-editor/components/PropertiesPanel/PropertiesPanelBody.tsx';
import { PUBLIC_TIMELINE_OBSERVATIONS } from '@/tools/video-editor/runtime/editorHostObservations.ts';
import { useRequiredEffectCatalog } from '@/tools/video-editor/runtime/catalogContexts.tsx';
import { useTimelineDataSelector, useTimelineStoreApi, useTimelineStoreApiSafe } from '@/tools/video-editor/hooks/timelineStore.ts';
import { useStandalonePreviewPanelFocus } from '@/tools/video-editor/hooks/useStandalonePreviewPanelFocus.ts';
import { PANEL_PREVIEW_MAIN } from '@/tools/video-editor/runtime/panelSlotRegistry.ts';
import type { ResolvedTimelineConfig } from '@/tools/video-editor/types/index.ts';
import { LIGHT_STUDY_MEDIA } from './content/light-study-v1/media.ts';
import { LIGHT_STUDY_METADATA } from './content/light-study-v1/metadata.ts';
import { usePublicAstridExample } from './publicAstridExample.tsx';
import { useHeroFrame } from './useHeroFrame.ts';

const lightStudyMedia: Readonly<Record<string, { videoUrl: string; sha256: string } | undefined>> = LIGHT_STUDY_MEDIA;

function isPlainLightStudy({app, clips, effects}: ResolvedTimelineConfig): boolean {
  return !app?.shaderPostprocess && !effects && clips.length > 0 && clips.every((clip) => {
    const media = clip.asset && lightStudyMedia[clip.asset];
    return media && clip.assetEntry?.type?.startsWith('video/')
      && clip.assetEntry.src === media.videoUrl && clip.assetEntry.content_sha256 === media.sha256
      && (!clip.clipType || clip.clipType === 'media')
      && !clip.elementRef && !clip.generation && !clip.app && !clip.params && !clip.text && !clip.effects
      && !clip.entrance && !clip.exit && !clip.continuous && !clip.transition;
  });
}

function usePublicAstridTimelineObservations() {
  const {silentVideoWaveformAssetHashes, precomputedAudioWaveformAssetHashes} = usePublicAstridExample();
  return useMemo(() => Object.freeze({
    ...PUBLIC_TIMELINE_OBSERVATIONS,
    silentVideoWaveformAssetHashes,
    precomputedAudioWaveformAssetHashes,
  }), [silentVideoWaveformAssetHashes, precomputedAudioWaveformAssetHashes]);
}

const LazyPropertiesPanelBody = lazy(async () => {
  const module = await import('@/tools/video-editor/components/PropertiesPanel/PropertiesPanelBody.tsx');
  return { default: module.PropertiesPanelBody };
});

function InspectorReadySignal({active, onReady}: {active: boolean; onReady: () => void}) {
  useEffect(() => {
    if (active) onReady();
  }, [active, onReady]);
  return null;
}

function InspectorLoadError({active, onReady}: {active: boolean; onReady: () => void}) {
  return (
    <>
      <InspectorReadySignal active={active} onReady={onReady} />
      <div className="astrid-inspector-load-error" data-astrid-inspector-ready="error" role="alert">
        <span>The inspector could not be loaded.</span>
        <button type="button" onClick={() => window.location.reload()}>Reload to try again</button>
      </div>
    </>
  );
}

class InspectorChunkBoundary extends Component<{children: ReactNode; active: boolean; onReady: () => void}, {hasError: boolean}> {
  state = {hasError: false};

  static getDerivedStateFromError() {
    return {hasError: true};
  }

  render() {
    if (this.state.hasError) {
      return <InspectorLoadError active={this.props.active} onReady={this.props.onReady} />;
    }
    return <>{this.props.children}<InspectorReadySignal active={this.props.active} onReady={this.props.onReady} /></>;
  }
}

/**
 * Mount these siblings under one PublicAstridEditorProvider. The heavy parts are memoised: they read their
 * data from context, so switching App/Agent (which re-renders the mounted editor) doesn't re-render them.
 */
export const PublicAstridPreview = memo(function PublicAstridPreview({atHero = true, transportOutlet, previewRef, playerContainerRef}: {
  atHero?: boolean;
  transportOutlet: HTMLElement | null;
  // The standalone public surface owns its player handles; the mount point creates them
  // once and shares them with the playback coordinator.
  previewRef: RefObject<PreviewHandle>;
  playerContainerRef: RefObject<HTMLDivElement>;
}) {
  const example = usePublicAstridExample();
  const resolvedConfig = useTimelineDataSelector(data => data.resolvedConfig);
  const store = useTimelineStoreApi();
  // The timeline already seeks this player through its handle. Read the clock
  // when mounting and the current focus policy on each frame without rendering
  // the player again for every playhead tick or clip selection.
  const onTimeUpdate = useCallback((time: number) => {
    store.getState().playback.onPreviewTimeUpdate(PANEL_PREVIEW_MAIN, time);
  }, [store]);
  // The staged homepage editor hosts one player: it is the focused panel, so its
  // frames drive the shared timeline playhead and timecode (Plan 24 RS1.7).
  useStandalonePreviewPanelFocus();
  // Keep the paused player on its last hero frame while the same editor
  // adopts the illustrated edits. The waveform needs no audio request.
  const hero = useRef(resolvedConfig);
  const hasSeparateSoundtrack = resolvedConfig?.clips.some((clip) => {
    const hash = clip.asset && example.precomputedAudioWaveformAssetHashes?.[clip.asset];
    return hash && clip.assetEntry?.content_sha256 === hash;
  });
  useLayoutEffect(() => {
    if (resolvedConfig && !hasSeparateSoundtrack) hero.current = resolvedConfig;
  }, [resolvedConfig, hasSeparateSoundtrack]);
  const playback = hasSeparateSoundtrack ? hero.current : resolvedConfig;
  useHeroFrame(playerContainerRef, atHero, !!playback);
  // A silent film should play even on a device with no audio output. Only
  // opt in when every clip still matches the example's verified files.
  const silentPreview = !!playback?.clips.length && playback.clips.every((clip) => {
    const hash = clip.asset && example.silentVideoWaveformAssetHashes[clip.asset];
    return hash && clip.assetEntry?.type?.startsWith('video/') && clip.assetEntry.content_sha256 === hash;
  });
  const lightStudy = example.metadata.id === LIGHT_STUDY_METADATA.id;
  const policy = useOptionalPreviewMediaFailure();
  const previewPolicy = useMemo(() => {
    // Let Remotion present the verified H.264 High 3.1 files directly on
    // the video plane. A canvas copy of every 720p frame is costly on phones.
    // Retain the host's fallback and retry policy for every other composition.
    // Without a prepared opening, Chromium can cancel and restart the first
    // video range on cold Agent and Save-Data visits. Keep on-demand loading there.
    if (!policy?.enabled || policy.preferNativeVideo || !policy.openingVideo
      || !lightStudy || !silentPreview || !playback
      || playback.output.fps !== 30 || !isPlainLightStudy(playback)
      || playback.clips.some(clip => (clip.speed ?? 1) !== 1 || clip.keyframes || clip.hold)
      || typeof document === 'undefined'
      || !document.createElement('video').canPlayType('video/mp4; codecs="avc1.64001f"')) return policy;
    return {...policy, preferNativeVideo: true};
  }, [lightStudy, playback, policy, silentPreview]);
  if (!playback) return <div aria-label={`Loading ${example.metadata.title} preview`} />;
  const player = (
    <RemotionPreview
      ref={previewRef}
      config={playback}
      silentPreview={silentPreview}
      // The Light study film is plain video. The editor chrome uses CSS fonts.
      canSkipCompositionFonts={lightStudy ? isPlainLightStudy : undefined}
      firstFrameCover="host"
      // This embedded monitor is sized by the shell, including below the
      // standalone editor's 220px minimum in the Agent background.
      minHeightPx={0}
      initialTime={store.getState().playback.currentTime}
      onTimeUpdate={onTimeUpdate}
      playerContainerRef={playerContainerRef}
      transportOutlet={transportOutlet}
      touchChrome
      // The staged homepage sizes its transport for jump and play.
      playerControls={false}
    />
  );
  return <PreviewMediaFailurePolicyProvider policy={previewPolicy}>{player}</PreviewMediaFailurePolicyProvider>;
});

export const PublicAstridTimeline = memo(function PublicAstridTimeline({active, onReady, rowHeight, trackHeights}: {
  active: boolean;
  onReady: () => void;
  rowHeight: number;
  trackHeights?: Readonly<Record<string, number>>;
}) {
  const hostObservations = usePublicAstridTimelineObservations();
  useEffect(() => {
    if (active) onReady();
  }, [active, onReady]);
  // Use real, taller rows for the close-up so the labels retain their proportions.
  return (
    <TimelineEditorCoreBody
      hostObservations={hostObservations}
      rowHeight={rowHeight}
      readOnlyTrackHeights={trackHeights}
      gestureZoom={false}
      observeViewportBeforePaint
    />
  );
});

/** Start with the first real asset selected so the App view opens on useful inspector data. */
export function PublicAstridInitialSelection() {
  const store = useTimelineStoreApi();
  const firstClipId = useTimelineDataSelector(({resolvedConfig, selectedClipId}) => {
    // The journey replaces the opening shots with lake footage on the same track.
    if (resolvedConfig?.clips.some(clip => clip.id === selectedClipId)) return undefined;
    return resolvedConfig?.clips[0]?.id;
  });
  useEffect(() => {
    if (!firstClipId) return;
    // The parent resets selection in its mount effect. Let it finish, then use
    // its owner-bound op before the next paint, unless the selection changed.
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) store.getState().ops.selectClip(firstClipId);
    });
    return () => { cancelled = true; };
  }, [firstClipId, store]);
  return null;
}

/** The preview stays live across App/Agent; only an inactive page lifecycle pauses it. */
export function PublicAstridPlaybackCoordinator({active = true, previewRef}: {
  audience: 'app' | 'agent';
  active?: boolean;
  previewRef: RefObject<PreviewHandle>;
}) {
  // Plan 24 RS1.5 — the public surface owns its player ref, so it publishes the
  // timeline seek target itself; the synchroniser runs above this ref.
  const store = useTimelineStoreApiSafe();
  useEffect(() => {
    if (!store) return;
    const resolve = () => previewRef.current;
    store.getState().setFocusedPreviewResolver(resolve);
    return () => store.getState().setFocusedPreviewResolver(null);
  }, [previewRef, store]);
  useLayoutEffect(() => {
    if (!active) previewRef.current?.pause();
  }, [active, previewRef]);
  return null;
}

export const PublicAstridInspector = memo(function PublicAstridInspector({active, onReady, panel, compact}: {
  compact?: boolean;
  active: boolean;
  onReady: () => void;
  panel?: typeof PropertiesPanelBody;
}) {
  const hostObservations = usePublicAstridTimelineObservations();
  const effectResources = useRequiredEffectCatalog();
  // The packed editor already contains the real panel. Only the split entry
  // needs to suspend and wait for a separate module.
  const Panel = panel ?? LazyPropertiesPanelBody;
  return (
    <Suspense fallback={(
      <div className="astrid-inspector-loading" data-astrid-inspector-ready="false" role="status" aria-live="polite">
        Loading inspector…
      </div>
    )}>
      <InspectorChunkBoundary active={active} onReady={onReady}>
        <div className="astrid-inspector-panel-frame" data-astrid-inspector-ready="true">
          <Panel hostObservations={hostObservations} effectResources={effectResources} compactReadOnly={compact} />
        </div>
      </InspectorChunkBoundary>
    </Suspense>
  );
});
