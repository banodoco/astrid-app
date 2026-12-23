import { useCallback, useRef } from 'react';
import type { DataProvider } from '@/tools/video-editor/data/DataProvider.ts';
import type { MediaSelection, VerifiedMedia } from '@/integrations/runtime/timeline-commit-types.ts';
import { ApiError } from '@/integrations/runtime/generated.ts';
import { snapToFrameGrid } from '@/tools/video-editor/lib/time-grid.ts';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { GenerationDropData } from '@/shared/lib/dnd/dragDrop.ts';
import { normalizeAndPresentError } from '@/shared/lib/errorHandling/runtimeError.ts';
import { getMediaUrl, getThumbnailUrl } from '@/shared/lib/media/mediaTypeHelpers.ts';
import { extractVideoMetadata } from '@/shared/lib/media/videoMetadata.ts';
import type { SelectClipOptions } from '@/shared/state/selectionStore.ts';
import { useVideoEditorRuntime } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import {
  previewPreparedMediaCommand,
  type PlacePreparedMediaCommand,
  type PreparedMediaDiagnostic,
} from '@/tools/video-editor/commands/media.ts';
import {
  assertRuntimeMediaImportSize,
  type PreparedMediaImport,
} from '@/tools/video-editor/data/AssetResolver.ts';
import type { TimelineProvisionedAsset } from '@/tools/video-editor/commands/provisioning.ts';
import {
  roundTimelineTime,
  type TimelineData,
} from '@/tools/video-editor/lib/timeline-data.ts';
import {
  buildAssetDropEdit,
  estimateAssetDuration,
  getPlayableAssetKind,
  planAssetDropTarget,
  planGenerationAssetRegistration,
} from '@/tools/video-editor/lib/timeline-asset-plans.ts';
import type {
  TimelineApplyEdit,
  TimelineInvalidateAssetRegistry,
  TimelinePatchRegistry,
} from '@/tools/video-editor/hooks/timeline-state-types.ts';
import type { TimelineStoreApi } from '@/tools/video-editor/hooks/timelineStore.ts';
import { canonicalJsonStringify } from '@/tools/video-editor/data/typed/timelineBundle.ts';

type UploadedGenerationData = GenerationDropData & {
  assetId?: string;
  durationSeconds?: number;
  mediaImport?: PreparedMediaImport;
};

type UploadedGenerationResult = {
  generationId: string;
  variantId?: string;
  variantType: 'image' | 'video';
  assetId?: string;
  imageUrl: string;
  thumbUrl?: string;
  durationSeconds?: number;
  metadata: {
    content_type: string;
    original_filename: string;
  };
  mediaImport?: PreparedMediaImport;
};

export interface UseAssetManagementArgs {
  store?: TimelineStoreApi;
  dataRef: MutableRefObject<TimelineData | null>;
  selectedTrackId: string | null;
  selectedProjectId: string | null;
  selectClip: (clipId: string, opts?: SelectClipOptions) => void;
  setSelectedTrackId: Dispatch<SetStateAction<string | null>>;
  applyEdit: TimelineApplyEdit;
  patchRegistry: TimelinePatchRegistry;
  invalidateAssetRegistry: TimelineInvalidateAssetRegistry;
  resolveAssetUrl: (file: string) => Promise<string>;
  /** Retained for the pre-A2 caller shape; Runtime-backed asset commands own placement. */
  commands?: unknown;
}

export interface UseAssetManagementResult {
  prepareGenerationAsset: (data: UploadedGenerationData | null) => TimelineProvisionedAsset | null;
  registerGenerationAsset: (data: UploadedGenerationData | null) => string | null;
  uploadImageGeneration: (file: File) => Promise<UploadedGenerationResult>;
  uploadVideoGeneration: (file: File) => Promise<UploadedGenerationResult>;
  handleAssetDrop: (
    assetKey: string,
    trackId: string | undefined,
    time: number,
    forceNewTrack?: boolean,
    insertAtTop?: boolean,
    preparedAsset?: TimelineProvisionedAsset,
    removeClipId?: string,
    /** Told the plain reason when a prepared drop is declined, so the caller can park it instead of losing it. */
    onDecline?: (message: string) => void,
  ) => boolean;
}

export interface AssetDropTargetResolution {
  current: TimelineData;
  trackId: string;
  snappedTime?: number;
}

export function buildPlacePreparedMediaCommand({
  prepared,
  trackId,
  selectedTrackId,
  time,
  forceNewTrack,
  insertAtTop,
  removeClipId,
}: {
  prepared: TimelineProvisionedAsset;
  trackId?: string;
  selectedTrackId?: string | null;
  time: number;
  forceNewTrack: boolean;
  insertAtTop: boolean;
  removeClipId?: string;
}): PlacePreparedMediaCommand {
  return {
    type: 'place-prepared-media',
    payload: {
      asset: prepared,
      ...(trackId !== undefined ? { trackId } : {}),
      ...(selectedTrackId !== undefined ? { selectedTrackId } : {}),
      at: time,
      forceNewTrack,
      insertAtTop,
      ...(removeClipId !== undefined ? { removeClipId } : {}),
    },
  };
}

export { buildAssetDropEdit };
export type { BuildAssetDropEditResult } from '@/tools/video-editor/lib/timeline-asset-plans.ts';

export function resolveAssetDropTarget({
  dataRef,
  assetKind,
  trackId,
  selectedTrackId,
  forceNewTrack = false,
  insertAtTop = false,
  time,
  duration,
}: {
  dataRef: MutableRefObject<TimelineData | null>;
  assetKind: 'audio' | 'visual';
  trackId: string | undefined;
  selectedTrackId: string | null;
  forceNewTrack?: boolean;
  insertAtTop?: boolean;
  time?: number;
  duration?: number;
}): AssetDropTargetResolution | null {
  const plan = planAssetDropTarget({
    current: dataRef.current,
    assetKind,
    trackId,
    selectedTrackId,
    forceNewTrack,
    insertAtTop,
    time,
    duration,
  });
  if (!plan.ok) {
    return null;
  }

  dataRef.current = plan.preparedCurrent;
  return {
    current: plan.preparedCurrent,
    trackId: plan.trackId,
    ...(plan.snappedTime !== undefined ? { snappedTime: plan.snappedTime } : {}),
  };
}

/** The plain reason a dropped file was not placed. The headline says what happened; this says why. */
const DECLINED_DETAIL: Record<string, string> = {
  'command-schema': 'The drop was not understood.',
  'provisioned-asset': 'The uploaded file could not be read.',
  placement: 'It does not fit on that track at that time.',
  'final-config': 'Adding it would leave the timeline invalid.',
  missing_timeline: 'The timeline is not loaded yet.',
  preserved_track_unavailable: 'That track is no longer available.',
  missing_media_url: 'The file has no address to play from.',
};
export const fileNotAddedMessage = (reason: string): string =>
  `The file was not added to the timeline. ${DECLINED_DETAIL[reason] ?? reason}`;

/** A definitive selection refusal is not a clip, but the dropped File can still be retried. */
export class NonImageSelectionRefused extends Error {}

/** Prepare a local non-image drop with the same catalog identity that native ADD will use.
 * This is a read-only verification of the import, not a new selection or registry write.
 */
export async function prepareVerifiedNonImageDrop(
  provider: DataProvider,
  projectId: string | undefined,
  file: File,
  kind: 'video' | 'audio',
): Promise<TimelineProvisionedAsset> {
  if (!projectId || !provider.prepareMediaImport) {
    throw new Error('Local media drop requires a selected Runtime project');
  }
  const reader = provider as DataProvider & {
    getProjectVerifiedMedia?: (project: string, selection: MediaSelection) => Promise<VerifiedMedia>;
  };
  if (typeof reader.getProjectVerifiedMedia !== 'function') {
    throw new Error('This editor backend cannot verify project media');
  }
  assertRuntimeMediaImportSize(file);
  // The existing video element metadata probe can read audio-only resources
  // too; only duration is needed. It uses an object URL, not a whole-file read.
  const { duration_seconds: duration } = await extractVideoMetadata(file);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('The media has no readable duration');
  const extension = file.name.split('.').at(-1)?.toLowerCase();
  const mediaType = file.type.startsWith(kind + '/') ? file.type
    : kind === 'video' ? (extension === 'webm' ? 'video/webm' : 'video/mp4')
      : extension === 'wav' ? 'audio/wav' : extension === 'aac' ? 'audio/aac'
        : extension === 'm4a' ? 'audio/mp4' : extension === 'ogg' ? 'audio/ogg'
          : extension === 'flac' ? 'audio/flac' : 'audio/mpeg';
  const imported = await provider.prepareMediaImport(file, {
    filename: file.name, mediaType, durationSeconds: duration,
  });
  const media = imported.mediaSelection;
  if (imported.provider !== 'runtime' || imported.project !== projectId || !media
    || media.asset !== imported.assetId || media.generation_id !== imported.generationId
    || media.variant_id !== imported.variantId || media.object_id !== imported.entry.media_id
    || !media.generation_id || !media.variant_id
    || !/^sha256:[0-9a-f]{64}$/.test(media.object_id)
    || !/^sha256:[0-9a-f]{64}$/.test(media.catalog_digest)) {
    throw new NonImageSelectionRefused('The imported media does not have an exact selection in this project');
  }
  let verified: VerifiedMedia;
  try {
    verified = await reader.getProjectVerifiedMedia(projectId, media);
  } catch (error) {
    // A Runtime not_found for the exact verified selection is a definitive
    // refusal, not an unavailable transport or an uncertain import ACK.
    if (error instanceof ApiError && error.status === 404 && error.code === 'not_found') {
      throw new NonImageSelectionRefused(error.message);
    }
    throw error;
  }
  if (canonicalJsonStringify(verified.selection) !== canonicalJsonStringify(media)
    || verified.media_type.split('/')[0] !== kind || verified.size !== file.size
    || typeof verified.duration_seconds !== 'number'
    || !Number.isFinite(verified.duration_seconds) || verified.duration_seconds <= 0) {
    throw new NonImageSelectionRefused('The verified project media does not match the imported file');
  }
  const entry = {
    ...imported.entry, type: verified.media_type, duration: verified.duration_seconds,
    generationId: imported.generationId, variantId: imported.variantId,
    ...(kind === 'video' && Number.isInteger(verified.width) && Number.isInteger(verified.height)
      && verified.width! > 0 && verified.height! > 0 ? { resolution: `${verified.width}x${verified.height}` } : {}),
  };
  return { assetKey: imported.assetId, mediaType: kind, durationSeconds: verified.duration_seconds,
    entry, source: 'registered', mediaSelection: media };
}

export function useAssetManagement({
  store,
  dataRef,
  selectedTrackId,
  selectedProjectId,
  selectClip,
  setSelectedTrackId,
  applyEdit,
  patchRegistry,
}: UseAssetManagementArgs): UseAssetManagementResult {
  const runtime = useVideoEditorRuntime();
  const getDataRef = useCallback(() => {
    const storeDataRef = store?.getState().data.dataRef;
    return storeDataRef && storeDataRef.current !== null ? storeDataRef : dataRef;
  }, [dataRef, store]);
  const getSelectedTrackId = useCallback(() => {
    return store?.getState().data.selectedTrackId ?? selectedTrackId;
  }, [selectedTrackId, store]);
  const getPatchRegistry = useCallback(() => {
    return store?.getState().ops.patchRegistry ?? patchRegistry;
  }, [patchRegistry, store]);
  const getApplyEdit = useCallback(() => {
    return store?.getState().ops.applyEdit ?? applyEdit;
  }, [applyEdit, store]);
  const getSelectClip = useCallback(() => {
    return store?.getState().ops.selectClip ?? selectClip;
  }, [selectClip, store]);
  const getSetSelectedTrackId = useCallback(() => {
    return store?.getState().ops.setSelectedTrackId ?? setSelectedTrackId;
  }, [setSelectedTrackId, store]);

  // A refused generation asset must tell the user instead of vanishing into a
  // null return. Callers often try prepare and then register for the same
  // asset back to back, so the same refusal is noticed only once per second.
  const lastRefusalNoticeRef = useRef<{ key: string; at: number } | null>(null);
  const noticeRefusal = useCallback((generationData: UploadedGenerationData, message: string) => {
    const key = `${generationData.generationId}|${generationData.variantId ?? ''}|${message}`;
    const now = Date.now();
    const last = lastRefusalNoticeRef.current;
    if (last?.key === key && now - last.at < 1000) return;
    lastRefusalNoticeRef.current = { key, at: now };
    runtime.toast.error(message);
  }, [runtime.toast]);

  const prepareGenerationAssetCore = useCallback((generationData: UploadedGenerationData | null): { asset: TimelineProvisionedAsset | null; refusal?: string } => {
    if (!generationData) {
      return { asset: null };
    }

    const imageUrl = getMediaUrl(generationData) ?? generationData.mediaImport?.entry.file;
    if (!imageUrl) {
      return { asset: null, refusal: fileNotAddedMessage('missing_media_url') };
    }
    const plan = planGenerationAssetRegistration({
      generationId: generationData.generationId,
      assetId: generationData.assetId ?? generationData.mediaImport?.assetId,
      variantId: generationData.variantId,
      variantType: generationData.variantType,
      mediaId: generationData.mediaId ?? generationData.mediaImport?.assetId,
      imageUrl,
      thumbUrl: getThumbnailUrl(generationData),
      assetDurationSeconds: generationData.durationSeconds,
      metadata: generationData.metadata,
    });
    if (!plan.ok) {
      console.warn('[video-editor] Skipping generation asset registration because media URL is empty', {
        generationId: generationData.generationId,
        variantId: generationData.variantId,
        variantType: generationData.variantType,
      });
      return { asset: null, refusal: fileNotAddedMessage('provisioned-asset') };
    }

    const assetEntry = generationData.mediaImport
      ? {
          ...generationData.mediaImport.entry,
          generationId: generationData.mediaImport.generationId,
          variantId: generationData.mediaImport.variantId,
        }
      : plan.assetEntry;
    const playableKind = getPlayableAssetKind(assetEntry);
    if (!playableKind) {
      return { asset: null, refusal: 'Only image, video, and audio assets can be added to the timeline' };
    }

    return {
      asset: {
        assetKey: plan.assetId,
        mediaType: playableKind,
        durationSeconds: assetEntry.duration ?? null,
        entry: assetEntry,
        source: 'registered',
        ...(generationData.mediaImport?.mediaSelection
          ? { mediaSelection: generationData.mediaImport.mediaSelection }
          : {}),
      },
    };
  }, []);

  const prepareGenerationAsset = useCallback((generationData: UploadedGenerationData | null): TimelineProvisionedAsset | null => {
    const { asset, refusal } = prepareGenerationAssetCore(generationData);
    if (!asset && refusal && generationData) noticeRefusal(generationData, refusal);
    return asset;
  }, [noticeRefusal, prepareGenerationAssetCore]);

  const registerGenerationAsset = useCallback((generationData: UploadedGenerationData | null) => {
    const { asset: prepared, refusal } = prepareGenerationAssetCore(generationData);
    if (!prepared) {
      if (refusal && generationData) noticeRefusal(generationData, refusal);
      return null;
    }

    const assetKey = prepared.assetKey;
    // Registry-only generation enrichment is still an editor mutation. The
    // commit layer owns the queued CAS save; do not start a competing provider
    // registration that can race the following clip mutation.
    getPatchRegistry()(assetKey, prepared.entry, prepared.entry.file);

    return assetKey;
  }, [getPatchRegistry, noticeRefusal, prepareGenerationAssetCore]);

  const placePreparedAsset = useCallback((
    preparedInput: TimelineProvisionedAsset,
    trackId: string | undefined,
    time: number,
    forceNewTrack: boolean,
    insertAtTop: boolean,
    removeClipId?: string,
    onDecline?: (message: string) => void,
  ) => {
    let prepared = preparedInput;
    // A drop that cannot be placed must say so: the upload already finished, so a silent `false` leaves
    // the user with neither a clip nor a reason.
    // `reason` is the machine-readable cause (logged and sent to telemetry); `message` is the plain text.
    const decline = (reason: string, message: string = reason) => {
      console.warn('[video-editor] Dropped file was not added to the timeline', { reason, trackId, time });
      runtime.telemetry?.warn?.('[video-editor] drop declined', { reason, trackId, time });
      runtime.toast.error(fileNotAddedMessage(message));
      onDecline?.(DECLINED_DETAIL[message] ?? message);
      return false;
    };
    const declined = (reason: string) => decline(reason);
    const latestDataRef = getDataRef();
    const current = latestDataRef.current;
    if (!current) {
      return declined('missing_timeline');
    }

    const command = buildPlacePreparedMediaCommand({
      prepared,
      trackId,
      selectedTrackId: getSelectedTrackId(),
      time,
      forceNewTrack,
      insertAtTop,
      removeClipId,
    });
    if (removeClipId !== undefined && prepared.mediaSelection) {
      const nonImage = prepared.mediaType !== 'image';
      const assetKind = prepared.mediaType === 'audio' ? 'audio' : 'visual';
      if (nonImage && (!selectedProjectId || current.head?.projectId !== selectedProjectId
        || typeof prepared.durationSeconds !== 'number' || !Number.isFinite(prepared.durationSeconds)
        || prepared.durationSeconds <= 0)) return decline('media-selection-invalid', 'provisioned-asset');
      let media = prepared.mediaSelection;
      let existing = current.registry.assets[prepared.assetKey];
      const composition = current.config.app?.canonicalComposition as {
        projectId?: string; parentDocumentId?: string; headRevisionId?: string; occurrenceIds?: string[];
      } | undefined;
      const identities = current.config.clips.flatMap(clip => clip.app?.canonical ? [clip.app.canonical] : []) as Array<{
        projectId?: string; parentDocumentId?: string; occurrenceId?: string;
      }>;
      if ((composition || identities.length) && (!composition || composition.projectId !== selectedProjectId
        || composition.occurrenceIds?.length !== 1 || !composition.occurrenceIds[0]
        || identities.some(identity => identity.projectId !== composition.projectId
          || identity.parentDocumentId !== composition.parentDocumentId || identity.occurrenceId !== composition.occurrenceIds![0])
        || (current.head && (current.head.projectId !== composition.projectId
          || current.head.timelineId !== composition.parentDocumentId || current.head.headRevisionId !== composition.headRevisionId)))) return decline('shot-changed', 'The shot changed while the file was uploading.');
      // Judge only what this edit needs: a usable target track, a valid time, and a well-formed media
      // selection. Whole-state equality (registry, head, placeholder) is not the edit's business; the
      // Agent's clip.add-media is the authority on the document itself.
      const tracks = current.tracks.filter(track => track.id === trackId);
      if (tracks.length !== 1 || current.rows.filter(row => row.id === trackId).length !== 1) return decline('track-missing', 'preserved_track_unavailable');
      if (tracks[0].kind !== assetKind || tracks[0].role === 'source') return decline('track-unsuitable', 'preserved_track_unavailable');
      if (['active', 'enabled'].some(key => Reflect.get(tracks[0], key) === false)
        || ['disabled', 'hidden', 'deleted'].some(key => Reflect.get(tracks[0], key) === true)) return decline('track-hidden-or-disabled', 'preserved_track_unavailable');
      if (!Number.isFinite(time) || time < 0) return decline('time-invalid', 'The drop position is not valid.');
      // Generation and variant travel together: both ids or neither, and the entry must carry the same pair.
      if (media.asset !== prepared.assetKey
        || !/^sha256:[0-9a-f]{64}$/.test(media.object_id) || !/^sha256:[0-9a-f]{64}$/.test(media.catalog_digest)) return decline('media-selection-invalid', 'provisioned-asset');
      if (Boolean(media.generation_id) !== Boolean(media.variant_id)) return decline('generation-variant-incomplete', 'provisioned-asset');
      if (prepared.entry.media_id !== media.object_id || prepared.entry.generationId !== (media.generation_id || undefined)
        || prepared.entry.variantId !== (media.variant_id || undefined)) return decline('media-entry-mismatch', 'provisioned-asset');
      // The registry key is a name, not an identity. An existing key is reused only when its entry is exactly
      // what the Agent's clip.add-media writes for this object (media_id, type, and both ids or neither, with
      // no other fields); the Agent refuses any other binding as dependency_changed. Otherwise take a new key.
      const exactBinding = (entry: typeof existing) => {
        if (!entry) return false;
        const expected: Record<string, unknown> = { media_id: media.object_id, type: prepared.mediaType };
        if (nonImage) {
          expected.duration = prepared.durationSeconds;
          if (prepared.mediaType === 'video' && prepared.entry.resolution) expected.resolution = prepared.entry.resolution;
        }
        if (media.generation_id) expected.generationId = media.generation_id;
        if (media.variant_id) expected.variantId = media.variant_id;
        // The upload's own entry already in the local registry is this session's earlier drop of the same
        // file, still queued: its commit writes the exact binding, so the next drop chains onto it.
        return canonicalJsonStringify(entry) === canonicalJsonStringify(expected)
          || canonicalJsonStringify(entry) === canonicalJsonStringify(prepared.entry);
      };
      if (existing && !exactBinding(existing)) {
        const suffix = media.object_id.slice('sha256:'.length, 'sha256:'.length + 12);
        let key = `${prepared.assetKey}-${suffix}`;
        for (let n = 2; current.registry.assets[key] && !exactBinding(current.registry.assets[key]); n++) key = `${prepared.assetKey}-${suffix}-${n}`;
        // A native parent birth can use a separate row alias. Do not
        // rewrite the non-image Runtime selection after its verified read.
        prepared = { ...prepared, assetKey: key, mediaSelection: nonImage ? media : { ...media, asset: key } };
        media = prepared.mediaSelection!;
        existing = current.registry.assets[key];
      }
      // Reusing means placing with the entry the registry already holds, so the document write is the identity.
      const playableEntry = prepared.entry;
      if (existing) prepared = { ...prepared, entry: existing };
      // A placeholder that is gone is not a reason to refuse while the track exists: place at the drop time.
      const row = current.rows.find(candidate => candidate.id === trackId);
      const placeholderActions = current.rows.flatMap(r => r.actions).filter(action => action.id === removeClipId);
      const placeholderPresent = placeholderActions.length > 0 || current.meta[removeClipId] !== undefined;
      if (placeholderPresent && (!removeClipId.startsWith('uploading-')
        || current.config.clips.some(clip => clip.id === removeClipId)
        || !current.meta[removeClipId]?.asset?.startsWith('uploading:')
        || current.meta[removeClipId]?.track !== trackId
        || placeholderActions.length !== 1
        || !row?.actions.some(action => action.id === removeClipId))) return decline('placeholder-inconsistent', 'The upload was removed from the timeline while it finished.');
      const effectiveRemoveClipId = placeholderPresent ? removeClipId : undefined;
      const command = buildPlacePreparedMediaCommand({ prepared, trackId, selectedTrackId: getSelectedTrackId(), time,
        forceNewTrack: false, insertAtTop: false, removeClipId: effectiveRemoveClipId });
      // Use the mounted editor's row preview. Whole-config prepared-media
      // validation cannot validate retained opaque or projected child fields.
      // A2 still owns the semantic command, original basis and durable save.
      const local = { ...current,
        rows: current.rows.map(row => ({ ...row, actions: row.actions.filter(action => action.id !== effectiveRemoveClipId) })) };
      const duration = nonImage ? prepared.durationSeconds! : 5;
      const target = planAssetDropTarget({ current: local, assetKind, trackId,
        selectedTrackId: getSelectedTrackId(), time, duration });
      if (!target.ok || target.trackId !== trackId || target.preparedCurrent !== local) return declined('placement');
      let start = target.snappedTime ?? time;
      let clipSpanSeconds: number | undefined;
      let hold: number | undefined;
      if (nonImage) {
        const fps = current.output.fps;
        if (!Number.isFinite(fps) || fps <= 0) return declined('placement');
        start = snapToFrameGrid(start, fps);
        // Match rowsToConfig's frame grid without rounding past the
        // verified source duration.
        let frames = Math.floor(duration * fps);
        const span = () => roundTimelineTime(roundTimelineTime(start + frames / fps) - roundTimelineTime(start));
        if (span() > duration) frames--;
        hold = span();
        if (frames < 1 || hold <= 0 || hold > duration) return declined('placement');
        clipSpanSeconds = frames / fps;
      }
      const edit = buildAssetDropEdit({ current: local, assetKey: prepared.assetKey, assetEntry: playableEntry,
        trackId: target.trackId, time: start, clipSpanSeconds });
      if (!edit) return declined('placement');
      if (nonImage) {
        // The mounted row serializer preserves explicit source fields on held
        // clips. Agent ADD requires both hold and a matching source window.
        Object.assign(edit.metaUpdates[edit.clipId], { hold, from: 0, to: hold, speed: 1 });
      }
      getApplyEdit()({ type: 'rows', rows: edit.rows, metaUpdates: edit.metaUpdates,
        metaDeletes: effectiveRemoveClipId ? [effectiveRemoveClipId] : [],
        clipOrderOverride: edit.clipOrderOverride,
        registryOverride: { ...current.registry, assets: { ...current.registry.assets, [prepared.assetKey]: prepared.entry } },
      }, { selectedClipId: edit.clipId, selectedTrackId: target.trackId, semantic: true,
        gestureBasis: { kind: 'prepared-media', config: current.config, registry: current.registry, clipId: edit.clipId, command } });
      return true;
    }
    let diagnostic: PreparedMediaDiagnostic | undefined;
    const preview = previewPreparedMediaCommand(current, command, { onFailure: failure => { diagnostic = failure; } });
    if (!preview?.commandResult?.detail) {
      return declined(diagnostic?.stage ?? 'placement');
    }
    const clipId = typeof preview.commandResult.detail.clipId === 'string'
      ? preview.commandResult.detail.clipId
      : null;
    const resolvedTrackId = typeof preview.commandResult.detail.trackId === 'string'
      ? preview.commandResult.detail.trackId
      : trackId ?? null;
    if (!clipId || !resolvedTrackId) {
      return declined('placement');
    }

    getApplyEdit()({ type: 'prepared-media', command }, {
      selectedClipId: clipId,
      selectedTrackId: resolvedTrackId,
      semantic: true,
    });
    return true;
  }, [getApplyEdit, getDataRef, getSelectedTrackId, runtime.toast, selectedProjectId]);

  const handleAssetDrop = useCallback((assetKey: string, trackId: string | undefined, time: number, forceNewTrack = false, insertAtTop = false, preparedAsset?: TimelineProvisionedAsset, removeClipId?: string, onDecline?: (message: string) => void) => {
    if (preparedAsset) {
      return placePreparedAsset(preparedAsset, trackId, time, forceNewTrack, insertAtTop, removeClipId, onDecline);
    }

    const latestDataRef = getDataRef();
    const current = latestDataRef.current;
    const assetEntry = current?.registry.assets[assetKey];
    const playableKind = getPlayableAssetKind(assetEntry);
    if (!assetEntry || !playableKind) {
      runtime.toast.error('Only image, video, and audio assets can be added to the timeline');
      return false;
    }
    const assetKind = playableKind === 'audio' ? 'audio' : 'visual';
    const duration = estimateAssetDuration(assetEntry, assetKind);
    const targetPlan = planAssetDropTarget({
      current,
      assetKind,
      trackId,
      selectedTrackId: getSelectedTrackId(),
      forceNewTrack,
      insertAtTop,
      time,
      duration,
    });
    if (!targetPlan.ok) {
      runtime.toast.error(fileNotAddedMessage(targetPlan.error));
      return false;
    }
    const resolvedTarget = {
      current: targetPlan.preparedCurrent,
      trackId: targetPlan.trackId,
      snappedTime: targetPlan.snappedTime,
    };
    const nextEdit = buildAssetDropEdit({
      current: resolvedTarget.current,
      assetKey,
      trackId: resolvedTarget.trackId,
      time: resolvedTarget.snappedTime ?? time,
    });
    if (!nextEdit) {
      runtime.toast.error(fileNotAddedMessage('placement'));
      return false;
    }
    latestDataRef.current = resolvedTarget.current;
    getApplyEdit()({
      type: 'rows',
      rows: nextEdit.rows,
      metaUpdates: nextEdit.metaUpdates,
      clipOrderOverride: nextEdit.clipOrderOverride,
    });
    getSelectClip()(nextEdit.clipId);
    getSetSelectedTrackId()(resolvedTarget.trackId);
    return true;
  }, [getApplyEdit, getDataRef, getSelectedTrackId, getSelectClip, getSetSelectedTrackId, placePreparedAsset, runtime.toast]);

  const uploadImageGeneration = useCallback(async (file: File) => {
    if (!selectedProjectId) {
      throw new Error('External image drop requires a selected project');
    }

    const runtimeMediaImport = runtime.provider.prepareMediaImport;
    if (runtimeMediaImport) {
      assertRuntimeMediaImportSize(file);
      const mediaImport = await runtimeMediaImport.call(runtime.provider, file, {
        filename: file.name,
        mediaType: file.type || 'image/png',
      });
      if (mediaImport.provider !== 'runtime') {
        throw new Error('The media import provider returned a non-Runtime descriptor');
      }
      if (selectedProjectId && mediaImport.project !== selectedProjectId) {
        throw new Error('Runtime media import belongs to a different project');
      }
      const imageUrl = mediaImport.entry.file ?? await runtime.provider.resolveAssetUrl(mediaImport.assetId);
      return {
        generationId: mediaImport.generationId,
        variantId: mediaImport.variantId,
        variantType: 'image' as const,
        assetId: mediaImport.assetId,
        imageUrl,
        metadata: {
          content_type: file.type || 'image/png',
          original_filename: file.name,
        },
        mediaImport,
      };
    }

    throw new Error('This editor backend does not support Runtime image/video imports');
  }, [runtime.provider, selectedProjectId]);

  const uploadVideoGeneration = useCallback(async (file: File) => {
    if (!selectedProjectId) {
      throw new Error('No project selected');
    }

    let durationSeconds: number | undefined;
    try {
      const metadata = await extractVideoMetadata(file);
      durationSeconds = metadata.duration_seconds;
    } catch (error) {
      normalizeAndPresentError(error, { context: `video-editor:external-video-metadata:${file.name}`, showToast: false });
    }

    const runtimeMediaImport = runtime.provider.prepareMediaImport;
    if (runtimeMediaImport) {
      assertRuntimeMediaImportSize(file);
      const mediaImport = await runtimeMediaImport.call(runtime.provider, file, {
        filename: file.name,
        mediaType: file.type || 'video/mp4',
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      });
      if (mediaImport.provider !== 'runtime') {
        throw new Error('The media import provider returned a non-Runtime descriptor');
      }
      if (selectedProjectId && mediaImport.project !== selectedProjectId) {
        throw new Error('Runtime media import belongs to a different project');
      }
      const videoUrl = mediaImport.entry.file ?? await runtime.provider.resolveAssetUrl(mediaImport.assetId);
      return {
        generationId: mediaImport.generationId,
        variantId: mediaImport.variantId,
        variantType: 'video' as const,
        assetId: mediaImport.assetId,
        imageUrl: videoUrl,
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
        metadata: {
          content_type: file.type || 'video/mp4',
          original_filename: file.name,
        },
        mediaImport,
      };
    }

    throw new Error('This editor backend does not support Runtime image/video imports');
  }, [runtime.provider, selectedProjectId]);

  return {
    prepareGenerationAsset,
    registerGenerationAsset,
    uploadImageGeneration,
    uploadVideoGeneration,
    handleAssetDrop,
  };
}
