import { memo, useCallback, useMemo, useRef } from 'react';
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
  PanelRenderProps,
  PanelVideoAdapter,
} from '@astrid/editor-sdk';
import { useOptionalClipTypeRegistryContext } from '@/tools/video-editor/clip-types/ClipTypeRegistryContext.tsx';
import { createPanelClipDragSource } from '@/tools/video-editor/lib/panel-clip-drag.ts';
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
    return bound && importMedia ? { ...bound, importMedia } : bound;
  }, [video, store, view, framePreview.preview, transcriptHost, importMedia]);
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
