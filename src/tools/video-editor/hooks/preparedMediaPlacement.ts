import type { DataProvider } from '@/tools/video-editor/data/DataProvider.ts';
import type { MediaSelection, VerifiedMedia } from '@/integrations/runtime/timeline-commit-types.ts';
import { ApiError } from '@/integrations/runtime/generated.ts';
import { extractVideoMetadata } from '@/shared/lib/media/videoMetadata.ts';
import { snapToFrameGrid } from '@/tools/video-editor/lib/time-grid.ts';
import { assertRuntimeMediaImportSize } from '@/tools/video-editor/data/AssetResolver.ts';
import type { TimelineProvisionedAsset } from '@/tools/video-editor/commands/provisioning.ts';
import type { PlacePreparedMediaCommand } from '@/tools/video-editor/commands/media.ts';
import { roundTimelineTime, type TimelineData } from '@/tools/video-editor/lib/timeline-data.ts';
import {
  buildAssetDropEdit,
  planAssetDropTarget,
} from '@/tools/video-editor/lib/timeline-asset-plans.ts';
import type { TimelineApplyEdit } from '@/tools/video-editor/hooks/timeline-state-types.ts';
import { canonicalJsonStringify } from '@/tools/video-editor/data/typed/timelineBundle.ts';

/**
 * The placement of media whose selection a project has checked, kept apart from the
 * editor's own mount: the hook supplies the timeline it holds, the track the media was
 * captured on and the way it reports a refusal, so a panel adapter can place the same
 * media through the same rules.
 */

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

/** Why a checked drop was refused: `reason` is the machine-readable cause, `detail` the key for the sentence shown. */
export interface PreparedMediaRefusal {
  reason: string;
  detail: string;
  trackId: string | undefined;
  time: number;
}

export interface PlaceVerifiedMediaArgs {
  /** The prepared asset whose media selection a project has checked. */
  prepared: TimelineProvisionedAsset;
  /** The timeline as the caller holds it now. */
  current: TimelineData;
  /** The project the checked selection belongs to; a moved project refuses the drop. */
  selectedProjectId: string | null;
  /** The caller's current track selection, used for the edit's target. */
  selectedTrackId: string | null;
  /** The track this drop was captured on; the media is placed there or refused. */
  trackId: string | undefined;
  time: number;
  removeClipId: string | undefined;
  applyEdit: TimelineApplyEdit;
  /** Report a refusal to the log, telemetry and the user. */
  refuse: (refusal: PreparedMediaRefusal) => void;
}

/**
 * Place checked media — an image, video or WAV whose selection the project verified — on the
 * track the drop was captured on, as one undoable edit. Returns whether the media was placed;
 * a refusal goes to `refuse` with its machine-readable cause and the detail key for the user.
 */
export function placeVerifiedMedia({
  prepared: preparedInput,
  current,
  selectedProjectId,
  selectedTrackId,
  trackId,
  time,
  removeClipId,
  applyEdit,
  refuse,
}: PlaceVerifiedMediaArgs): boolean {
  let prepared = preparedInput;
  const decline = (reason: string, detail: string = reason) => {
    refuse({ reason, detail, trackId, time });
    return false;
  };
  const nonImage = prepared.mediaType !== 'image';
  const assetKind = prepared.mediaType === 'audio' ? 'audio' : 'visual';
  if (nonImage && (!selectedProjectId || current.head?.projectId !== selectedProjectId
    || typeof prepared.durationSeconds !== 'number' || !Number.isFinite(prepared.durationSeconds)
    || prepared.durationSeconds <= 0)) return decline('media-selection-invalid', 'provisioned-asset');
  let media = prepared.mediaSelection!;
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
  const placeholderPresent = placeholderActions.length > 0 || current.meta[removeClipId!] !== undefined;
  if (placeholderPresent && (!removeClipId!.startsWith('uploading-')
    || current.config.clips.some(clip => clip.id === removeClipId)
    || !current.meta[removeClipId!]?.asset?.startsWith('uploading:')
    || current.meta[removeClipId!]?.track !== trackId
    || placeholderActions.length !== 1
    || !row?.actions.some(action => action.id === removeClipId))) return decline('placeholder-inconsistent', 'The upload was removed from the timeline while it finished.');
  const effectiveRemoveClipId = placeholderPresent ? removeClipId : undefined;
  const command = buildPlacePreparedMediaCommand({ prepared, trackId, selectedTrackId, time,
    forceNewTrack: false, insertAtTop: false, ...(effectiveRemoveClipId !== undefined ? { removeClipId: effectiveRemoveClipId } : {}) });
  // Use the mounted editor's row preview. Whole-config prepared-media
  // validation cannot validate retained opaque or projected child fields.
  // A2 still owns the semantic command, original basis and durable save.
  const local = { ...current,
    rows: current.rows.map(row => ({ ...row, actions: row.actions.filter(action => action.id !== effectiveRemoveClipId) })) };
  const duration = nonImage ? prepared.durationSeconds! : 5;
  const target = planAssetDropTarget({ current: local, assetKind, trackId,
    selectedTrackId, time, duration });
  if (!target.ok || target.trackId !== trackId || target.preparedCurrent !== local) return decline('placement');
  let start = target.snappedTime ?? time;
  let clipSpanSeconds: number | undefined;
  let hold: number | undefined;
  if (nonImage) {
    const fps = current.output.fps;
    if (!Number.isFinite(fps) || fps <= 0) return decline('placement');
    start = snapToFrameGrid(start, fps);
    // Match rowsToConfig's frame grid without rounding past the
    // verified source duration.
    let frames = Math.floor(duration * fps);
    const span = () => roundTimelineTime(roundTimelineTime(start + frames / fps) - roundTimelineTime(start));
    if (span() > duration) frames--;
    hold = span();
    if (frames < 1 || hold <= 0 || hold > duration) return decline('placement');
    clipSpanSeconds = frames / fps;
  }
  const edit = buildAssetDropEdit({ current: local, assetKey: prepared.assetKey, assetEntry: playableEntry,
    trackId: target.trackId, time: start, clipSpanSeconds });
  if (!edit) return decline('placement');
  if (nonImage) {
    // The mounted row serializer preserves explicit source fields on held
    // clips. Agent ADD requires both hold and a matching source window.
    Object.assign(edit.metaUpdates[edit.clipId], { hold, from: 0, to: hold, speed: 1 });
  }
  applyEdit({ type: 'rows', rows: edit.rows, metaUpdates: edit.metaUpdates,
    metaDeletes: effectiveRemoveClipId ? [effectiveRemoveClipId] : [],
    clipOrderOverride: edit.clipOrderOverride,
    registryOverride: { ...current.registry, assets: { ...current.registry.assets, [prepared.assetKey]: prepared.entry } },
  }, { selectedClipId: edit.clipId, selectedTrackId: target.trackId, semantic: true,
    gestureBasis: { kind: 'prepared-media', config: current.config, registry: current.registry, clipId: edit.clipId, command } });
  return true;
}
