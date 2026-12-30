import { getEffectiveClipVolume } from '@/tools/video-editor/lib/clip-volume.ts';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FC, type ReactNode } from 'react';
import { AbsoluteFill, Sequence, Video, useCurrentFrame, useDelayRender, useRemotionEnvironment, useVideoConfig } from 'remotion';
import { ReadinessImage } from '@astrid/packs/rendering/shared/readiness-image';
import { ReadinessVideo } from './ReadinessVideo.tsx';
import {
  getClipDurationInFrames,
  getSanitizedMediaSrc,
  getSanitizedMediaTrimProps,
  getSanitizedPlaybackRate,
  getSanitizedVolume,
  secondsToFrames,
} from '@/tools/video-editor/lib/config-utils.ts';
import { wrapWithClipEffects } from '@/tools/video-editor/effects/index.tsx';
import { ClipTransition, clipSequenceTiming } from './ClipTransition.tsx';
import {
  useOptionalEffectRegistryContext,
  type EffectRegistrySnapshot,
} from '@/tools/video-editor/effects/registry/index.ts';
import { useOptionalPreviewMediaFailure } from '@/tools/video-editor/compositions/PreviewMediaFailureContext.tsx';
import { intrinsicMediaSize, resolveClipPlacement } from '@banodoco/timeline-composition';
import type { ResolvedTimelineClip, TrackDefinition } from '@/tools/video-editor/types/index.ts';
import { getTimelineClipShader } from '@/tools/video-editor/lib/timeline-domain.ts';
import { PendingMaterialPlaceholder } from '@/tools/video-editor/components/PendingMaterialPlaceholder.tsx';
import type { CapabilityFinding, RenderMaterialRef } from '@astrid/editor-sdk';
import { clipCopyPreviewStatus, type ClipCopyPreviewState, type RenderPlannerMaterialStatus } from '@/tools/video-editor/runtime/renderPlanner.ts';
import { ClipShaderPreviewCanvas } from '@/tools/video-editor/shaders/preview/ClipShaderPreviewCanvas.tsx';
import {
  useOptionalShaderEffectRegistryContext,
  type ShaderEffectRegistrySnapshot,
} from '@/tools/video-editor/shaders/registry/index.ts';
import { mediaCrossOrigin } from '@/shared/lib/media/mediaCrossOrigin';
import {
  CLIP_COPY_PROXY_MEDIA_TYPES,
  clipCopyCarriedForward,
  clipCopyFailure,
  clipCopyPlayback,
  clipCopyRequestKey,
  createClipCopyClient,
  type ClipCopyClient,
  type ClipCopyResult,
  type ClipCopySelection,
} from '../lib/clipCopyClient.ts';

export const ClipCopyClientContext = createContext<ClipCopyClient | null>(null);

type ClipCopyView = {
  selectionKey: string;
  result: ClipCopyResult | null;
  busy: boolean;
  rendering: boolean;
  error: string | null;
  retrySameRequest: boolean;
};

export const RenderedClipSequence: FC<{
  clip: ResolvedTimelineClip;
  fps: number;
  selection: ClipCopySelection | null;
  /** The saved timeline the clip belongs to; a copy is only kept within one project, timeline and clip. */
  timeline?: string | null;
  enabled: boolean;
}> = ({ clip, fps, selection, timeline = null, enabled }) => {
  const suppliedClient = useContext(ClipCopyClientContext);
  const client = useMemo(() => suppliedClient ?? createClipCopyClient(), [suppliedClient]);
  const environment = useRemotionEnvironment();
  const selectionKey = selection ? JSON.stringify(selection) : '';
  const allowed = enabled && !!selectionKey && !environment.isRendering && !environment.isClientSideRendering;
  const scope = selection && timeline ? JSON.stringify([selection.project, timeline, selection.clip]) : '';
  // The last verified copy for this project, timeline and clip. It survives revision changes and
  // failed checks, but never crosses to another clip, timeline or project.
  const kept = useRef<{ scope: string; revision: string; result: ClipCopyResult } | null>(null);
  const carried = (): ClipCopyResult | null => {
    const last = kept.current;
    if (!last || !scope || last.scope !== scope) return null;
    return last.revision === selection?.revision ? last.result : clipCopyCarriedForward(last.result);
  };
  const empty = (): ClipCopyView => ({ selectionKey, result: carried(), busy: allowed, rendering: false, error: null, retrySameRequest: false });
  const [view, setView] = useState<ClipCopyView>(empty);
  const [mediaFailed, setMediaFailed] = useState(false);
  const action = useRef<((render: boolean) => void) | null>(null);

  // Keep the request owner outside Sequence: scrubbing past the clip must not
  // abandon the check->copy handoff. A new saved revision retires the old owner.
  useEffect(() => {
    setView(empty());
    setMediaFailed(false);
    if (!allowed) { action.current = null; return; }
    const selected = JSON.parse(selectionKey) as ClipCopySelection;
    let active = true;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let operation = { kind: 'lookup' as 'lookup' | 'render', key: clipCopyRequestKey() };
    let previous: ClipCopyResult | null = carried();
    let uncertain = false;
    let busy = false;
    const run = async () => {
      controller = new AbortController();
      const requestController = controller;
      busy = true;
      setView({ selectionKey, result: previous, busy: true, rendering: operation.kind === 'render', error: null, retrySameRequest: false });
      try {
        const result = await client[operation.kind](selected, operation.key, requestController.signal);
        if (!active || requestController.signal.aborted) return;
        const failure = clipCopyFailure(result);
        // A failed newer attempt must not erase the last usable copy.
        previous = result.copy ? result : previous?.copy ? { ...result, copy: previous.copy } : result;
        // Only a settled, unfailed response is a verified copy worth keeping for the next revision.
        if (!failure && result.copy) kept.current = { scope, revision: selected.revision, result };
        busy = !failure && result.phase !== 'complete';
        uncertain = false;
        setView({ selectionKey, result: previous, busy, rendering: operation.kind === 'render', error: failure, retrySameRequest: false });
        if (busy) timer = setTimeout(() => { void run(); }, 1000);
      } catch (error) {
        if (!active || requestController.signal.aborted) return;
        busy = false;
        uncertain = true;
        setView({ selectionKey, result: previous, busy: false, rendering: operation.kind === 'render',
          error: error instanceof Error ? error.message : 'Clip preview could not be checked.', retrySameRequest: true });
      }
    };
    action.current = render => {
      if (!active || busy) return;
      if (!uncertain) operation = { kind: render ? 'render' : 'lookup', key: clipCopyRequestKey() };
      setMediaFailed(false);
      void run();
    };
    void run();
    return () => { active = false; controller?.abort(); clearTimeout(timer); action.current = null; };
  }, [client, selectionKey, allowed, scope]);

  // Never paint another project's, timeline's or clip's response during the effect turn; the same
  // clip's last verified copy stays, marked out of date, while a new revision is checked.
  const current = view.selectionKey === selectionKey ? view : empty();
  const copy = allowed ? current.result?.copy : null;
  const hasCopy = !!copy && !mediaFailed;
  // The Release 19 ruling locks the proxy format per browser: VP9-alpha WebM where CR-5 proved
  // the decoder, HEVC-alpha MOV in Safari where EA-3b proved it, and CR-5's middle still for
  // every copy that declares neither locked format or meets a browser it was not proved in.
  const stillOnly = !!copy && clipCopyPlayback(typeof navigator === 'undefined' ? '' : navigator.userAgent, copy.managed_copy.media_type) === 'still';
  const stillMessage = copy?.managed_copy.media_type === CLIP_COPY_PROXY_MEDIA_TYPES.mov ? 'Preview in Safari' : 'Preview in Chrome or Firefox';
  // The scheduled automatic attempt is observed through lookup: its copy phase reads as Rendering
  // whether or not this browser pressed Render, while `rendering` only marks the manual operation.
  const copyPhase = current.busy && current.result?.phase === 'copy';
  const state = !allowed ? 'unavailable' : current.error || mediaFailed ? 'failed' : current.busy
    ? current.rendering || copyPhase ? 'in-progress' : 'checking' : copy ? copy.current ? 'current' : 'out-of-date' : 'never-rendered';
  const message = !allowed ? 'Render to see this clip' : mediaFailed ? 'Clip preview failed to load'
    : current.error ? 'Clip render failed' : current.busy ? copyPhase ? 'Rendering clip…'
      : current.rendering ? 'Preparing clip render…' : 'Checking clip preview…'
      : copy && !copy.current ? 'Out of date' : stillOnly ? stillMessage : 'Render to see this clip';
  const detail = !allowed ? 'Save the timeline in an editable workspace to render this clip.'
    : current.error ?? (copy && !copy.current && current.busy ? 'Out of date' : stillOnly && message !== stillMessage ? stillMessage : null);
  const buttonLabel = current.busy ? undefined : current.retrySameRequest ? 'Check again'
    : current.error || mediaFailed || copy && !copy.current ? 'Render again' : !copy ? 'Render clip' : undefined;
  // A current copy still needs the badge when this browser can only show its middle still.
  const badgeStatus = state !== 'current' || stillOnly
    ? clipCopyPreviewStatus(clip.id, state === 'current' ? 'preview-fallback' : state, message) : null;
  return (
    <Sequence from={Math.max(0, secondsToFrames(clip.at, fps))} durationInFrames={getClipDurationInFrames(clip, fps)}>
      <AbsoluteFill data-testid="rendered-clip" data-clip-id={clip.id} data-copy-state={state}>
        {hasCopy && copy && (!stillOnly ? (
          <Video key={copy.outputs.clip_copy.object_id} data-testid="clip-copy-video"
            src={client.objectUrl(copy.outputs.clip_copy.object_id)} crossOrigin={mediaCrossOrigin(client.objectUrl(copy.outputs.clip_copy.object_id))}
            muted onError={() => setMediaFailed(true)} style={{ width: '100%', height: '100%', objectFit: 'fill' }} />
        ) : (
          <div data-testid="clip-copy-middle-still" style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
            <img key={copy.outputs.contact_sheet.object_id} src={client.objectUrl(copy.outputs.contact_sheet.object_id)}
              crossOrigin={mediaCrossOrigin(client.objectUrl(copy.outputs.contact_sheet.object_id))} alt="Rendered clip, middle frame"
              onError={() => setMediaFailed(true)}
              style={{ position: 'absolute', width: '300%', maxWidth: 'none', height: '100%', left: '-100%', top: 0 }} />
          </div>
        ))}
        {badgeStatus && (
          <PendingMaterialPlaceholder clipId={clip.id} status={badgeStatus} overlay={hasCopy} detail={detail}
            action={buttonLabel ? { label: buttonLabel, onAction: () => action.current?.(true), disabled: !allowed } : null} />
        )}
      </AbsoluteFill>
    </Sequence>
  );
};

// inline missing-asset placeholder body. Mirrors the
// styling of UnknownClipPlaceholder so the two loud cases look like a pair.
// Lives inline (not a shared component) because VisualClip already wraps
// content in a Sequence/AbsoluteFill upstream — we only need the visible
// label here.
const MissingAssetBody: FC<{ clipId: string; clipType: string }> = ({ clipId, clipType }) => (
  <AbsoluteFill
    data-testid="missing-asset-placeholder"
    data-clip-id={clipId}
    data-clip-type={clipType}
    style={{
      backgroundColor: '#5B0000',
      borderTop: '2px solid #FF5252',
      borderBottom: '2px solid #FF5252',
      color: '#FFCDD2',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '12px 24px',
      textAlign: 'center',
      fontFamily:
        'ui-monospace, SFMono-Regular, "Roboto Mono", Menlo, Consolas, monospace',
      fontSize: 14,
      lineHeight: 1.4,
      letterSpacing: '0.04em',
    }}
  >
    <div
      style={{
        maxWidth: '80%',
        padding: '8px 16px',
        borderRadius: 4,
        background: 'rgba(0, 0, 0, 0.45)',
      }}
    >
      {`clipType '${clipType}' missing asset — clip will not appear in render`}
    </div>
  </AbsoluteFill>
);



/**
 * How long a registered-but-unresolved asset keeps the quiet surface before the
 * clip reports itself missing. The renderer cannot tell a resolver that is
 * about to answer from one that never will, so the quiet state is bounded: the
 * loud missing-asset body is reserved for a reference with no playback URL, and
 * after this grace that is what it is.
 */
const ASSET_PENDING_GRACE_MS = 5000;

/**
 * The preview's loading surface for a media clip: the asset id is registered and
 * its URL is still resolving, so there is nothing to paint and nothing wrong.
 * Marked `data-asset-pending` so the first-frame cover holds over it instead of
 * revealing a frame that has no pictures yet.
 */
const PendingAssetBody: FC<{ clipId: string; clipType: string }> = ({ clipId, clipType }) => {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setExpired(true), ASSET_PENDING_GRACE_MS);
    return () => clearTimeout(timer);
  }, []);
  if (expired) return <MissingAssetBody clipId={clipId} clipType={clipType} />;
  return (
    <AbsoluteFill
      data-testid="asset-pending-placeholder"
      data-asset-pending="true"
      data-clip-id={clipId}
      data-clip-type={clipType}
      style={{ backgroundColor: '#0b0b0b' }}
    />
  );
};

const UnsupportedAssetBody: FC<{ clipId: string; clipType: string; assetType?: string }> = ({ clipId, clipType, assetType }) => (
  <AbsoluteFill
    data-testid="unsupported-asset-placeholder"
    data-clip-id={clipId}
    data-clip-type={clipType}
    data-asset-type={assetType}
    style={{
      backgroundColor: '#332600',
      borderTop: '2px solid #FBBF24',
      borderBottom: '2px solid #FBBF24',
      color: '#FEF3C7',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '12px 24px',
      textAlign: 'center',
      fontFamily:
        'ui-monospace, SFMono-Regular, "Roboto Mono", Menlo, Consolas, monospace',
      fontSize: 14,
      lineHeight: 1.4,
      letterSpacing: '0.04em',
    }}
  >
    <div
      style={{
        maxWidth: '80%',
        padding: '8px 16px',
        borderRadius: 4,
        background: 'rgba(0, 0, 0, 0.45)',
      }}
    >
      {`clipType '${clipType}' references unsupported asset type '${assetType ?? 'unknown'}' — clip will not appear in render`}
    </div>
  </AbsoluteFill>
);

const UnsupportedClipShaderExportBody: FC<{ clipId: string; shaderId: string }> = ({ clipId, shaderId }) => (
  <AbsoluteFill
    data-testid="unsupported-clip-shader-export"
    data-clip-id={clipId}
    data-shader-id={shaderId}
    style={{
      backgroundColor: 'rgba(20, 20, 20, 0.72)',
      borderTop: '2px solid #38BDF8',
      borderBottom: '2px solid #38BDF8',
      color: '#E0F2FE',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '12px 24px',
      textAlign: 'center',
      fontFamily:
        'ui-monospace, SFMono-Regular, "Roboto Mono", Menlo, Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.4,
    }}
  >
    <div
      style={{
        maxWidth: '80%',
        padding: '8px 16px',
        borderRadius: 4,
        background: 'rgba(0, 0, 0, 0.45)',
      }}
    >
      {`shader '${shaderId}' is browser-preview only — export requires a shader materializer that produces RenderMaterial`}
    </div>
  </AbsoluteFill>
);

type VisualClipProps = {
  clip: ResolvedTimelineClip;
  track: TrackDefinition;
  fps: number;
  predecessor?: ResolvedTimelineClip | null;
  effectRegistrySnapshot?: EffectRegistrySnapshot;
  shaderRegistrySnapshot?: ShaderEffectRegistrySnapshot;
  materialRefs?: readonly RenderMaterialRef[];
  materialStatuses?: readonly RenderPlannerMaterialStatus[];
  materialDiagnostics?: readonly CapabilityFinding[];
};

const isRecord = (value: unknown): value is Record<string, unknown> => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
);

const IntrinsicSizeDelay: FC<{
  source: string;
  mediaType: string;
  result: { source: string; type: string; size: { width: number; height: number } | null; failed: boolean } | null;
}> = ({ source, mediaType, result }) => {
  const { delayRender, continueRender, cancelRender } = useDelayRender();
  const pendingHandle = useRef<number | null>(null);
  useLayoutEffect(() => {
    pendingHandle.current = delayRender(`Intrinsic dimensions for ${source}`);
    return () => {
      const handle = pendingHandle.current;
      pendingHandle.current = null;
      if (handle !== null) continueRender(handle);
    };
  }, [source, mediaType, delayRender, continueRender]);
  useLayoutEffect(() => {
    if (result?.source !== source || result.type !== mediaType || pendingHandle.current === null) return;
    const handle = pendingHandle.current;
    pendingHandle.current = null;
    if (result.failed) {
      try {
        cancelRender(new Error(`Could not load intrinsic dimensions for ${source}`));
      } catch {
        // Remotion may throw the cancellation through React after recording it.
      }
    }
    else if (result.size) continueRender(handle);
  }, [source, mediaType, result, continueRender, cancelRender]);
  return null;
};

function materialRefsForClip(
  clip: ResolvedTimelineClip,
  materialRefs: readonly RenderMaterialRef[] | undefined,
): readonly RenderMaterialRef[] {
  if (materialRefs && materialRefs.length > 0) return materialRefs;
  const app = isRecord(clip.app) ? clip.app : undefined;
  const refs = app?.materialRefs ?? clip.params?.materialRefs;
  return Array.isArray(refs) ? refs.filter(isRecord) as unknown as readonly RenderMaterialRef[] : [];
}

function statusForMaterial(material: RenderMaterialRef, statuses: readonly RenderPlannerMaterialStatus[] | undefined): RenderPlannerMaterialStatus {
  return statuses?.find((status) => status.materialRefId === material.id)
    ?? {
      materialRefId: material.id,
      state: material.determinism === 'deterministic' ? 'resolved' : 'pending',
      detail: material.determinism === 'deterministic' ? undefined : { phase: 'queued' },
    };
}

function shouldRenderMaterialPlaceholder(status: RenderPlannerMaterialStatus): boolean {
  return status.state === 'missing' || status.state === 'pending' || status.state === 'stale' || status.state === 'failed';
}

const VisualAsset: FC<VisualClipProps & { isRendering: boolean }> = ({ clip, track, fps, isRendering }) => {
  const { width: compositionWidth, height: compositionHeight } = useVideoConfig();
  const previewMediaFailure = useOptionalPreviewMediaFailure();
  const [probeResult, setProbeResult] = useState<{source: string; type: string; size: {width: number; height: number} | null; failed: boolean} | null>(null);
  const declaredSize = intrinsicMediaSize(clip.assetEntry);
  const resolution = clip.assetEntry?.resolution;
  const source = clip.assetEntry?.src;
  const type = clip.assetEntry?.type;
  const supportedType = type?.startsWith('image') ? 'image' : type?.startsWith('video') ? 'video' : null;
  const needsProbe = Boolean(source && supportedType && typeof document !== 'undefined' && !(Number.isFinite(declaredSize.width) && Number.isFinite(declaredSize.height)));

  useEffect(() => {
    if (!needsProbe || !source || typeof document === 'undefined') return;
    let active = true;
    const finish = (result: {size: {width: number; height: number} | null; failed: boolean}) => {
      if (!active) return;
      setProbeResult({source, type: type ?? '', ...result});
    };
    const media = document.createElement(type?.startsWith('image') ? 'img' : 'video');
    const loaded = () => {
      const width = media instanceof HTMLImageElement ? media.naturalWidth : media.videoWidth;
      const height = media instanceof HTMLImageElement ? media.naturalHeight : media.videoHeight;
      if (width > 0 && height > 0) finish({size: {width, height}, failed: false});
      else {
        finish({size: null, failed: true});
      }
    };
    const failed = () => {
      finish({size: null, failed: true});
    };
    media.addEventListener('error', failed);
    media.addEventListener(type?.startsWith('image') ? 'load' : 'loadedmetadata', loaded);
    // A gateway or managed-object source is authorised by its Origin header, so the probe must
    // request it in CORS mode like every other media element; a no-cors request to another origin
    // is blocked (ERR_BLOCKED_BY_ORB) and the clip never reports its size.
    const crossOrigin = mediaCrossOrigin(source);
    if (crossOrigin) media.crossOrigin = crossOrigin;
    media.src = source;
    return () => {
      active = false;
      media.removeEventListener('error', failed);
      media.removeEventListener(type?.startsWith('image') ? 'load' : 'loadedmetadata', loaded);
      media.removeAttribute('src');
    };
  }, [source, type, resolution, declaredSize.width, declaredSize.height, needsProbe]);
  // Never silent-null when a built-in clip is missing its asset.
  // Render a labeled red band so the gap is obvious in preview/export.
  if (!clip.assetEntry) {
    // A registered asset whose playback URL has not resolved yet is a load
    // state, not a broken clip: hold a quiet surface while the resolver works,
    // so opening a project never flashes the loud body over media that is about
    // to arrive. Export keeps the loud body — an unresolved asset there must not
    // be swallowed into a silent hole.
    if (clip.assetPending === true && !isRendering) {
      return <PendingAssetBody clipId={clip.id} clipType={clip.clipType ?? 'media'} />;
    }
    return <MissingAssetBody clipId={clip.id} clipType={clip.clipType ?? 'media'} />;
  }

  const mediaSrc = getSanitizedMediaSrc(clip.assetEntry.src);
  if (!mediaSrc) {
    return <MissingAssetBody clipId={clip.id} clipType={clip.clipType ?? 'media'} />;
  }

  const clipVolume = getEffectiveClipVolume(clip);
  const effectiveVolume = track.muted ? 0 : getSanitizedVolume(track.volume) * clipVolume;
  const playbackRate = getSanitizedPlaybackRate(clip.speed);
  const trimProps = getSanitizedMediaTrimProps(clip, fps);
  const retryToken = previewMediaFailure?.enabled
    ? previewMediaFailure.retryTokenFor(clip.id, mediaSrc)
    : 0;
  const posterUrl = clip.assetEntry.thumbnailUrl ?? null;
  const mediaFailure = previewMediaFailure?.enabled
      ? {
        onError: () => {
          previewMediaFailure.reportFailure({clipId: clip.id, source: mediaSrc, posterUrl}, retryToken);
          return 'fallback' as const;
        },
        onVideoFrame: retryToken > 0
          ? () => previewMediaFailure.markFrameReady(clip.id, mediaSrc, retryToken)
          : undefined,
        onLoadedData: retryToken > 0
          ? () => previewMediaFailure.markFrameReady(clip.id, mediaSrc, retryToken)
          : undefined,
        fallback: (style: CSSProperties) => (
          <ClipFailurePoster posterUrl={posterUrl} style={style} />
        ),
      }
    : null;
  const isImage = clip.assetEntry.type?.startsWith('image');
  const isVideo = clip.assetEntry.type?.startsWith('video');
  if (!isImage && !isVideo) {
    return (
      <UnsupportedAssetBody
        clipId={clip.id}
        clipType={clip.clipType ?? 'media'}
        assetType={clip.assetEntry.type}
      />
    );
  }
  const currentProbe = probeResult?.source === source && probeResult?.type === (type ?? '') ? probeResult : null;
  const size = Number.isFinite(declaredSize.width) && Number.isFinite(declaredSize.height) ? declaredSize : currentProbe?.size;
  const delayProbe = isRendering && needsProbe && source && supportedType && type
    ? <IntrinsicSizeDelay source={source} mediaType={type} result={probeResult} />
    : null;
  if (!size && currentProbe?.failed) return <>{delayProbe}<div role="alert" data-testid="preview-media-error">{`Clip '${clip.id}' asset '${clip.asset ?? clip.assetEntry.file ?? mediaSrc}' could not load intrinsic dimensions`}</div></>;
  if (!size) return delayProbe;
  const placement = resolveClipPlacement({clip, track, canvas: {width: compositionWidth, height: compositionHeight}, intrinsic: size});
  const renderBounds = placement.local.clip;
  const mediaBounds = placement.local.media;
  if (renderBounds.width <= 0 || renderBounds.height <= 0) return null;

  const viewportStyle: CSSProperties = {
    position: 'absolute',
    left: renderBounds.x,
    top: renderBounds.y,
    width: renderBounds.width,
    height: renderBounds.height,
    overflow: 'hidden',
    opacity: clip.opacity ?? 1,
  };
  const mediaStyle: CSSProperties = {
    position: 'absolute',
    left: (mediaBounds.x - renderBounds.x),
    top: (mediaBounds.y - renderBounds.y),
    width: mediaBounds.width,
    height: mediaBounds.height,
    // Override Tailwind preflight's `img { max-width: 100%; height: auto; }`
    // which would squash the media to fit the viewport container. The media
    // must overflow the container (clipped by overflow:hidden) for the
    // manual cover layout to work correctly.
    maxWidth: 'none',
    maxHeight: 'none',
    mixBlendMode: track.blendMode && track.blendMode !== 'normal' ? track.blendMode : undefined,
  };

  if (isImage) {
    return (
      <>
      {delayProbe}
      <div style={viewportStyle}>
        <ReadinessImage src={mediaSrc} mediaId={clip.id} style={mediaStyle} crossOrigin="anonymous" />
      </div>
      </>
    );
  }

  return (
    <>
    {delayProbe}
    <div style={viewportStyle}>
      <ReadinessVideo
        clipId={clip.id}
        resetKey={`${clip.id}:${mediaSrc}:${trimProps.trimBefore}:${trimProps.trimAfter ?? 'none'}:${playbackRate}:${effectiveVolume}:viewport:${retryToken}`}
        fallback={mediaFailure?.fallback({position: 'absolute', inset: 0}) ?? null}
        onError={mediaFailure?.onError}
        src={mediaSrc}
        trimBefore={trimProps.trimBefore}
        trimAfter={trimProps.trimAfter}
        playbackRate={playbackRate}
        volume={effectiveVolume}
        muted={effectiveVolume <= 0}
        style={mediaStyle}
        data-astrid-retry-token={String(retryToken)}
        onVideoFrame={mediaFailure?.onVideoFrame}
        onLoadedData={mediaFailure?.onLoadedData}
      />
    </div>
    </>
  );
};

const ClipFailurePoster: FC<{posterUrl: string | null; style: CSSProperties}> = ({posterUrl, style}) => {
  const [posterFailed, setPosterFailed] = useState(false);
  return (
    <div
      data-astrid-preview-failed-poster="true"
      style={{
        ...style,
        display: 'grid',
        placeItems: 'center',
        overflow: 'hidden',
        background: '#fffefa',
      }}
    >
      {posterUrl && !posterFailed && (
        <img
          src={posterUrl}
          crossOrigin={mediaCrossOrigin(posterUrl)}
          alt=""
          onError={() => setPosterFailed(true)}
          style={{width: '100%', height: '100%', objectFit: 'contain'}}
        />
      )}
    </div>
  );
};

export const VisualClip: FC<VisualClipProps> = ({
  clip,
  track,
  fps,
  effectRegistrySnapshot,
  shaderRegistrySnapshot,
  materialRefs,
  materialStatuses,
  materialDiagnostics,
}) => {
  const environment = useRemotionEnvironment();
  const providerRegistryContext = useOptionalEffectRegistryContext();
  const registrySnapshot = effectRegistrySnapshot ?? providerRegistryContext?.snapshot;
  const providerShaderRegistryContext = useOptionalShaderEffectRegistryContext();
  const shaderSnapshot = shaderRegistrySnapshot ?? providerShaderRegistryContext?.snapshot;
  const { width: compositionWidth, height: compositionHeight } = useVideoConfig();


  if (clip.clipType === 'effect-layer') {
    return null;
  }

  const pendingMaterial = materialRefsForClip(clip, materialRefs)
    .map((material) => ({ material, status: statusForMaterial(material, materialStatuses) }))
    .find(({ status }) => shouldRenderMaterialPlaceholder(status));

  if (pendingMaterial) {
    return (
      <PendingMaterialPlaceholder
        clipId={clip.id}
        material={pendingMaterial.material}
        status={pendingMaterial.status}
        diagnostics={materialDiagnostics?.filter((diagnostic) =>
          diagnostic.materialRefId === pendingMaterial.material.id || diagnostic.clipId === clip.id)}
      />
    );
  }

  const durationInFrames = getClipDurationInFrames(clip, fps);
  const frame = useCurrentFrame();
  const shader = getTimelineClipShader(clip);
  const shaderRecord = shader
    ? shaderSnapshot?.get(shader.shaderId, shader.extensionId)
    : undefined;
  const renderBrowserShaderPreview = Boolean(
    shader
    && shader.enabled !== false
    && shaderRecord
    && !environment.isRendering
    && !environment.isClientSideRendering,
  );
  const renderUnsupportedShaderExport = Boolean(
    shader
    && shader.enabled !== false
    && (environment.isRendering || environment.isClientSideRendering),
  );

  const content: ReactNode = (
    <ClipTransition clip={clip} fps={fps}>
      <VisualAsset clip={clip} track={track} fps={fps} isRendering={environment.isRendering || environment.isClientSideRendering} />
      {renderUnsupportedShaderExport && shader ? (
        <UnsupportedClipShaderExportBody clipId={clip.id} shaderId={shader.shaderId} />
      ) : null}
      {renderBrowserShaderPreview && shader && shaderRecord ? (
        <ClipShaderPreviewCanvas
          shader={shader}
          record={shaderRecord}
          timeSeconds={frame / fps}
          frame={frame}
          width={compositionWidth}
          height={compositionHeight}
          testId="visual-clip-shader-preview"
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
          }}
        />
      ) : null}
    </ClipTransition>
  );

  return <>{wrapWithClipEffects(content, clip, durationInFrames, fps, registrySnapshot)}</>;
};

const LazyGuard: FC<{ durationInFrames: number; children: ReactNode }> = ({ durationInFrames, children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const bufferFrames = Math.max(1, Math.round(fps));

  if (frame < -bufferFrames || frame > durationInFrames + bufferFrames) {
    return null;
  }

  return <>{children}</>;
};

export const VisualClipSequence: FC<VisualClipProps> = ({
  clip,
  track,
  fps,
  predecessor,
  effectRegistrySnapshot,
  shaderRegistrySnapshot,
  materialRefs,
  materialStatuses,
  materialDiagnostics,
}) => {
  const { from, effectiveDuration } = clipSequenceTiming(clip, fps, predecessor);

  return (
    <Sequence
      key={clip.id}
      from={from}
      durationInFrames={effectiveDuration}
      premountFor={fps}
    >
      <LazyGuard durationInFrames={effectiveDuration}>
        <VisualClip
          clip={clip}
          track={track}
          fps={fps}
          predecessor={predecessor}
          effectRegistrySnapshot={effectRegistrySnapshot}
          shaderRegistrySnapshot={shaderRegistrySnapshot}
          materialRefs={materialRefs}
          materialStatuses={materialStatuses}
          materialDiagnostics={materialDiagnostics}
        />
      </LazyGuard>
    </Sequence>
  );
};
