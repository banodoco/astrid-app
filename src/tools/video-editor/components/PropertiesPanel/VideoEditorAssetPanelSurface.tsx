import { memo, useCallback, useMemo, useRef, type MutableRefObject } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import AssetPanel from '@/tools/video-editor/components/PropertiesPanel/AssetPanel.tsx';
import type { DataProvider } from '@/tools/video-editor/data/DataProvider.ts';
import { unifiedGenerationQueryKeys } from '@/shared/lib/queryKeys/unified';
import {
  useTimelineEditorData,
  useTimelineEditorOps,
  useTimelineStoreApiSafe,
} from '@/tools/video-editor/hooks/timelineStore.ts';
import {
  useVideoEditorAssetPanels,
  useVideoEditorPanelRegistry,
} from '@/tools/video-editor/runtime/useVideoEditorRenderContext.ts';
import { useOptionalVideoEditorRuntime } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import { usePanelScope } from '@/tools/video-editor/runtime/usePanelScope.ts';
import type { ContributionErrorInfo } from '@/tools/video-editor/runtime/ContributionErrorBoundary.tsx';
import { findContributionOwnerId } from '@/tools/video-editor/runtime/extensionSurface.ts';
import { ExtensionPanelHost, getPanelKey } from '@/tools/video-editor/runtime/ExtensionPanelHost';
import { bindTranscriptPanelVideo } from '@/tools/video-editor/lib/transcript-panel-binding.ts';
import { playedAssetRegistry, playedShotComposition } from '@/tools/video-editor/lib/timeline-shot-summaries.ts';
import type {
  PanelMediaImportRequest,
  PanelMediaImportResult,
  PanelMediaPlacementRefusal,
  PanelMediaPlacementRequest,
  PanelMediaPlacementResult,
  PanelRenderProps,
  PanelVideoAdapter,
} from '@astrid/editor-sdk';
import { useOptionalClipTypeRegistryContext } from '@/tools/video-editor/clip-types/ClipTypeRegistryContext.tsx';
import { generateUUID } from '@/shared/lib/taskCreation/ids.ts';
import { createPanelClipDragSource, panelClipAppSize, PANEL_CLIP_APP_MAX_CHARS } from '@/tools/video-editor/lib/panel-clip-drag.ts';
import {
  placeVerifiedMedia,
  resolveStoredProjectMedia,
  type PreparedMediaRefusal,
} from '@/tools/video-editor/hooks/preparedMediaPlacement.ts';
import type { TimelineApplyEdit } from '@/tools/video-editor/hooks/timeline-state-types.ts';
import type { TimelineData } from '@/tools/video-editor/lib/timeline-data.ts';
import { TimelineFramePreview, usePanelFramePreview } from '../PreviewPanel/TimelineFramePreview.tsx';
import { useVideoEditorPreviewComposition } from '../PreviewPanel/useVideoEditorPreviewComposition.ts';

interface PanelMediaImportHost {
  /** The host's own catalog path, bound to the provider that owns it. */
  readonly prepareMediaImport: NonNullable<DataProvider['prepareMediaImport']>;
  /** The project this panel adapter was opened for. */
  readonly projectId: string;
  /** The project the editor is on now. */
  readonly editorProjectId: () => string | null;
  /** The host's cache; the gallery reads the project's generations from it. */
  readonly queryClient: Pick<QueryClient, 'invalidateQueries'>;
}

/**
 * Store one recorded video or voice-only WAV in the project's gallery. The
 * media is catalogued for the project and nothing is placed on the timeline;
 * nothing runs until a panel asks for it.
 */
async function importPanelMedia(
  host: PanelMediaImportHost,
  request: PanelMediaImportRequest,
): Promise<PanelMediaImportResult> {
  if (host.editorProjectId() !== host.projectId) {
    throw new Error('The editor is no longer on this project; the recording was not imported');
  }
  const mediaType = request.blob.type;
  const voiceOnly = mediaType === 'audio/wav' || mediaType === 'audio/x-wav';
  if (!voiceOnly && !mediaType.startsWith('video/')) {
    throw new Error(
      `A panel imports a video or WAV recording, not ${mediaType || 'bytes with no media type'}`,
    );
  }
  if (!Number.isFinite(request.durationSeconds) || request.durationSeconds <= 0) {
    throw new Error("A panel import needs the recording's own length in seconds");
  }
  const dimensions = voiceOnly || request.width === undefined || request.height === undefined
    ? {}
    : { width: request.width, height: request.height };
  request.onProgress?.('pending');
  const imported = await host.prepareMediaImport(request.blob, {
    importOperationId: request.id,
    filename: request.name,
    mediaType,
    durationSeconds: request.durationSeconds,
    ...dimensions,
  });
  // The media is new in the project's gallery, which reads the same query the
  // gallery import path refreshes. The timeline is untouched.
  await host.queryClient.invalidateQueries({
    queryKey: ['runtime', ...unifiedGenerationQueryKeys.projectPrefix(host.projectId)],
  });
  request.onProgress?.('done');
  return {
    mediaId: imported.assetId,
    generationId: imported.generationId,
    variantId: imported.variantId,
  };
}

/** The editor's own timeline, read live: the ref the edit materializes from, and the playhead. */
interface PanelPlacementTimeline {
  readonly dataRef: MutableRefObject<TimelineData | null>;
  readonly selectedTrackId: string | null;
  /** The playhead in seconds, as it stands when the panel asks. */
  readonly time: number;
  readonly applyEdit: TimelineApplyEdit | undefined;
}

interface PanelMediaPlacementHost {
  /** The project this panel adapter was opened for; media from another one is not placed. */
  readonly projectId: string;
  /** The provider that reads the project's stored media. */
  readonly provider: DataProvider;
  /** The project the editor is on now. */
  readonly editorProjectId: () => string | null;
  /** The timeline open now, or null when none is. */
  readonly timeline: () => PanelPlacementTimeline | null;
}

/** What each refusal says to the person. One sentence, naming what stopped the placement. */
const PLACEMENT_REFUSAL_MESSAGES: Record<PanelMediaPlacementRefusal, string> = {
  'no-timeline': 'Open a timeline before placing recorded media.',
  'project-moved': 'The editor is no longer on this project, so the recording was not placed.',
  'media-missing': "That recording is not in this project's media, so it was not placed.",
  'media-unsupported': 'Only video and voice-only WAV recordings can go on the timeline.',
  'media-changed': 'The recording changed in the project, so it was not placed. Import it again.',
  'media-unreadable': "This editor cannot read the project's media, so nothing was placed.",
  'timeline-changed': 'The timeline changed while the recording was being placed. Try it again.',
  'app-invalid': 'This panel sent data the timeline cannot store, so nothing was placed.',
  placement: 'The recording did not fit on this timeline at the playhead.',
};

/**
 * Put media the project already stores on the open timeline at the playhead, as one undoable
 * edit. The media is named the way this panel's own import named it and is placed whole, on a
 * free compatible track or on a new one the same edit makes. Nothing is placed unless the
 * project, the media and the timeline are all still the ones the panel asked about.
 */
async function placeStoredPanelMedia(
  host: PanelMediaPlacementHost,
  request: PanelMediaPlacementRequest,
): Promise<PanelMediaPlacementResult> {
  const refuse = (reason: PanelMediaPlacementRefusal): PanelMediaPlacementResult =>
    ({ placed: false, reason, message: PLACEMENT_REFUSAL_MESSAGES[reason] });
  if (host.editorProjectId() !== host.projectId) return refuse('project-moved');
  const timeline = host.timeline();
  const current = timeline?.dataRef.current ?? null;
  if (!timeline || !current || !timeline.applyEdit) return refuse('no-timeline');
  // The `app` sidecar is one entry — this panel's own namespace — holding a plain object. The host
  // writes nothing else onto the timeline, and nothing at all it cannot write.
  const app = request.app;
  if (app !== undefined) {
    if (typeof app !== 'object' || app === null || Array.isArray(app)) return refuse('app-invalid');
    const names = Object.keys(app);
    const namespace = names.length === 1 ? (app as Record<string, unknown>)[names[0]] : undefined;
    if (typeof namespace !== 'object' || namespace === null || Array.isArray(namespace)) return refuse('app-invalid');
    const size = panelClipAppSize(app);
    if (size === null || size > PANEL_CLIP_APP_MAX_CHARS) return refuse('app-invalid');
  }
  const resolved = await resolveStoredProjectMedia(host.provider, host.projectId, request.media);
  if (!resolved.ok) return refuse(resolved.reason);
  // Resolving the media crossed an await. Placing into a timeline, or a project, that is no
  // longer the one the panel asked about would put the media somewhere else.
  if (host.editorProjectId() !== host.projectId) return refuse('project-moved');
  if (timeline.dataRef.current !== current) return refuse('timeline-changed');
  const outcome: { placement?: { clipId: string; trackId: string }; refusal?: PreparedMediaRefusal } = {};
  placeVerifiedMedia({
    prepared: resolved.prepared,
    currentRef: timeline.dataRef,
    selectedProjectId: host.projectId,
    selectedTrackId: timeline.selectedTrackId,
    trackId: undefined,
    time: timeline.time,
    removeClipId: undefined,
    // A person can undo this placement and ask for the same media again, on this page or after a reload. The
    // next free `clip-N`, the next free `V<n>` or `A<n>` for a track the placement makes, and the media's own key
    // in the registry would then be the ids the first placement was born with, which the Agent refuses.
    clipId: `clip-panel-${generateUUID().slice(0, 8)}`,
    newTrackId: `track-panel-${generateUUID().slice(0, 8)}`,
    newAssetKey: generateUUID().slice(0, 8),
    ...(app === undefined ? {} : { app }),
    applyEdit: timeline.applyEdit,
    onPlaced: (placement) => { outcome.placement = placement; },
    refuse: (refusal) => { outcome.refusal = refusal; },
  });
  if (!outcome.placement) {
    return refuse(outcome.refusal?.reason === 'missing_timeline' ? 'no-timeline' : 'placement');
  }
  return { placed: true, clipId: outcome.placement.clipId, trackId: outcome.placement.trackId };
}

export interface VideoEditorAssetPanelSurfaceProps {
  includeBuiltIn?: boolean;
  /** Controlled visibility seam; selection UI/preferences belong to the shell. */
  activePanelKey?: string | null;
  video?: PanelVideoAdapter;
  settingsByPanelKey?: Readonly<Record<string, PanelRenderProps['settings']>>;
  /** Controlled full-screen seam: the one panel shown full screen. */
  fullscreenPanelKey?: string | null;
  /** Supplying this offers `fullscreen` to panels. */
  onFullscreenPanelKeyChange?: (key: string | null) => void;
}

function VideoEditorAssetPanelSurfaceComponent({
  includeBuiltIn = true,
  activePanelKey,
  video,
  settingsByPanelKey,
  fullscreenPanelKey,
  onFullscreenPanelKeyChange,
}: VideoEditorAssetPanelSurfaceProps) {
  const runtime = useOptionalVideoEditorRuntime();
  const store = useTimelineStoreApiSafe();
  const scope = usePanelScope(runtime?.provider, runtime?.project.projectId);
  const view = runtime?.timelineViewStore;
  const { data, preferences, resolvedConfig } = useTimelineEditorData();
  const previewComposition = useVideoEditorPreviewComposition(resolvedConfig);
  const framePreview = usePanelFramePreview();
  const surfaceRef = useRef<HTMLDivElement>(null);
  const latestRuntime = useRef(runtime);
  latestRuntime.current = runtime;
  const { setAssetPanelState, transcriptHost } = useTimelineEditorOps();
  const queryClient = useQueryClient();
  // A panel import stores media for the project this adapter was opened for, so
  // the editor's project is part of the adapter's identity: one that saw
  // another project refuses instead of importing into the wrong one.
  const importingProjectId = runtime?.project?.projectId ?? null;
  const importMedia = useMemo(() => {
    const prepareMediaImport = runtime?.provider?.prepareMediaImport;
    if (!runtime?.provider || !prepareMediaImport || !importingProjectId) return undefined;
    return (request: PanelMediaImportRequest) => importPanelMedia({
      prepareMediaImport: prepareMediaImport.bind(runtime.provider),
      projectId: importingProjectId,
      editorProjectId: () => latestRuntime.current?.project?.projectId ?? null,
      queryClient,
    }, request);
  }, [runtime?.provider, importingProjectId, queryClient]);
  // A panel places media by the ids its own import returned, so the project that
  // adapter was opened for is part of its identity too.
  const placeMedia = useMemo(() => {
    const provider = runtime?.provider;
    if (!provider || !store || !importingProjectId) return undefined;
    return (request: PanelMediaPlacementRequest) => placeStoredPanelMedia({
      projectId: importingProjectId,
      provider,
      editorProjectId: () => latestRuntime.current?.project?.projectId ?? null,
      timeline: () => {
        const state = store.getState();
        if (!state.data.data) return null;
        return {
          dataRef: state.data.dataRef,
          selectedTrackId: state.data.selectedTrackId,
          time: state.playback.currentTime,
          applyEdit: state.ops.applyEdit,
        };
      },
    }, request);
  }, [runtime?.provider, store, importingProjectId]);
  const panelVideo = useMemo(() => {
    // Rebuild the adapter when the host instance is replaced; TranscriptPanel
    // reruns project-source lookups when its adapter identity changes.
    void transcriptHost;
    const base = video ?? (store && view ? {
      view,
      seek: (seconds: number) => { store.getState().ops.onClickTimeArea(seconds); },
    } : undefined);
    const bound = base && store ? bindTranscriptPanelVideo(store, {
      ...base,
      preview: base.preview ?? framePreview.preview,
      select: base.select ?? ((clipIds: readonly string[]) => { store.getState().ops.selectClips([...clipIds]); }),
    }, () => playedAssetRegistry(
      playedShotComposition(latestRuntime.current?.userId, latestRuntime.current?.shots),
      store.getState().data.data?.resolvedConfig,
    )) : base;
    const withMedia = bound && importMedia ? { ...bound, importMedia } : bound;
    return withMedia && placeMedia ? { ...withMedia, placeMedia } : withMedia;
  }, [video, store, view, framePreview.preview, transcriptHost, importMedia, placeMedia]);
  const clipTypeRegistry = useOptionalClipTypeRegistryContext()?.registry;
  // Each extension's panels get a drag source bound to that extension: it can only offer clip types
  // the extension owns, and only where the editor has a timeline to drop on.
  const bindVideo = useCallback((adapter: PanelVideoAdapter, extensionId: string): PanelVideoAdapter => (
    clipTypeRegistry && store
      ? { ...adapter, dragSource: createPanelClipDragSource(extensionId, { ownerOf: (clipType) => clipTypeRegistry.resolve(clipType)?.ownerExtensionId }) }
      : adapter
  ), [clipTypeRegistry, store]);
  const contributionIndex = runtime?.extensionRuntime?.contributionIndex;
  const assetPanels = useVideoEditorAssetPanels();
  const panelRegistry = useVideoEditorPanelRegistry();
  const panels = panelRegistry.panels
    .filter((panel) => typeof panel.render === 'function')
    .map((panel) => ({
      ...panel,
      extensionId: panel.extensionId ?? findContributionOwnerId(contributionIndex, 'panel', panel.id),
    }));
  const visiblePanelKeys = new Set(assetPanels
    .map((panel) => getPanelKey({
      ...panel,
      extensionId: panel.extensionId ?? findContributionOwnerId(contributionIndex, 'panel', panel.id),
    }))
    .filter((key) => activePanelKey === undefined || key === activePanelKey));

  const builtInPanel = includeBuiltIn && data ? (
    <div className="rounded-xl border border-border bg-card/80 p-3">
      <AssetPanel
        assetMap={data.assetMap}
        rows={data.rows}
        meta={data.meta}
        backgroundAsset={data.output.background ?? undefined}
        showAll={preferences.assetPanel.showAll}
        showHidden={preferences.assetPanel.showHidden}
        hidden={preferences.assetPanel.hidden}
        setPanelState={setAssetPanelState}
        registry={data.registry.assets}
      />
    </div>
  ) : null;

  if (!builtInPanel && panels.length === 0) {
    return null;
  }

  const handleContributionError = (info: ContributionErrorInfo) => {
    if (typeof console !== 'undefined') {
      console.warn(
        '[VideoEditorAssetPanelSurface] Panel error captured by boundary:',
        info,
      );
    }
  };

  return (
    <div ref={surfaceRef} className="flex h-full min-h-0 flex-col">
      {builtInPanel}
      <ExtensionPanelHost panels={panels} visiblePanelKeys={visiblePanelKeys} video={panelVideo} bindVideo={bindVideo} settingsByPanelKey={settingsByPanelKey} scope={scope} fullscreenPanelKey={fullscreenPanelKey} onFullscreenPanelKeyChange={onFullscreenPanelKeyChange} onError={handleContributionError} />
      <TimelineFramePreview config={previewComposition.config} request={framePreview.request} bounds={surfaceRef} />
    </div>
  );
}

export const VideoEditorAssetPanelSurface = memo(VideoEditorAssetPanelSurfaceComponent);
