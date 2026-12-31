import type { MutableRefObject } from 'react';
import type { DataProvider } from '@/tools/video-editor/data/DataProvider.ts';
import type { MediaSelection, MediaSelectionQuery, VerifiedMedia } from '@/integrations/runtime/timeline-commit-types.ts';
import type { AssetRegistryEntry } from '@/tools/video-editor/types/index.ts';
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

/** Why stored media could not be prepared: the machine-readable cause, and nothing has been changed. */
export type StoredMediaRefusalReason =
  | 'media-missing'
  | 'media-unsupported'
  | 'media-changed'
  | 'media-unreadable';

export type StoredMediaResolution =
  | { readonly ok: true; readonly prepared: TimelineProvisionedAsset }
  | { readonly ok: false; readonly reason: StoredMediaRefusalReason };

/** Media a project already stores, named by the ids a panel import returned. */
export interface StoredProjectMediaRef {
  readonly mediaId: string;
  readonly generationId: string;
  readonly variantId: string;
}

/**
 * Resolve media a project already stores — named by the ids a panel import returned — to the asset
 * a placement needs. The bytes never move: this is the read-and-verify a checked drop performs,
 * for media that is already in the project's catalog, so a panel places stored media through the
 * same rules and the same edit. The project's own selection is the identity: a media item that
 * answers with anything else is not this item and is not placed.
 */
export async function resolveStoredProjectMedia(
  provider: DataProvider,
  projectId: string,
  media: StoredProjectMediaRef,
): Promise<StoredMediaResolution> {
  const reader = provider as DataProvider & {
    getProjectMediaSelection?: (project: string, query: MediaSelectionQuery) => Promise<MediaSelection>;
    getProjectVerifiedMedia?: (project: string, selection: MediaSelection) => Promise<VerifiedMedia>;
  };
  if (typeof reader.getProjectMediaSelection !== 'function'
    || typeof reader.getProjectVerifiedMedia !== 'function') return { ok: false, reason: 'media-unreadable' };
  const query = { asset: media.mediaId, generation_id: media.generationId, variant_id: media.variantId };
  let selection: MediaSelection;
  try {
    selection = await reader.getProjectMediaSelection(projectId, query);
  } catch (error) {
    // A Runtime not_found for the exact identity is this project's definitive
    // answer, not an unavailable transport.
    if (error instanceof ApiError && error.status === 404 && error.code === 'not_found') {
      return { ok: false, reason: 'media-missing' };
    }
    throw error;
  }
  if (selection.asset !== query.asset || selection.generation_id !== query.generation_id
    || selection.variant_id !== query.variant_id
    || !/^sha256:[0-9a-f]{64}$/.test(selection.object_id)
    || !/^sha256:[0-9a-f]{64}$/.test(selection.catalog_digest)) return { ok: false, reason: 'media-changed' };
  let verified: VerifiedMedia;
  try {
    verified = await reader.getProjectVerifiedMedia(projectId, selection);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && error.code === 'not_found') {
      return { ok: false, reason: 'media-missing' };
    }
    throw error;
  }
  if (canonicalJsonStringify(verified.selection) !== canonicalJsonStringify(selection)) {
    return { ok: false, reason: 'media-changed' };
  }
  const kind = verified.media_type.split('/')[0];
  if (kind !== 'video' && kind !== 'audio') return { ok: false, reason: 'media-unsupported' };
  // Placements are whole-length: without the length the project reports for its own
  // media, this editor cannot place it.
  if (typeof verified.duration_seconds !== 'number' || !Number.isFinite(verified.duration_seconds)
    || verified.duration_seconds <= 0) return { ok: false, reason: 'media-unreadable' };
  const entry: AssetRegistryEntry = {
    // The managed object is its own locator: the editor resolves that identity to the content
    // address, as it does for a dropped file whose bytes have settled in the catalog.
    file: selection.object_id,
    media_id: selection.object_id,
    type: verified.media_type,
    duration: verified.duration_seconds,
    generationId: selection.generation_id,
    variantId: selection.variant_id,
    ...(kind === 'video' && Number.isInteger(verified.width) && Number.isInteger(verified.height)
      && verified.width! > 0 && verified.height! > 0
      ? { resolution: `${verified.width}x${verified.height}` } : {}),
  };
  return {
    ok: true,
    prepared: {
      assetKey: selection.asset,
      mediaType: kind,
      durationSeconds: verified.duration_seconds,
      entry,
      source: 'registered',
      mediaSelection: selection,
    },
  };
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
  /**
   * The caller's live timeline ref, which the edit materializes from. A placement that has to
   * make a track publishes the planned timeline here first, so the clip and its new track are
   * one edit and one undo. A null ref means no timeline is open.
   */
  currentRef: MutableRefObject<TimelineData | null>;
  /** The project the checked selection belongs to; a moved project refuses the drop. */
  selectedProjectId: string | null;
  /** The caller's current track selection, used for the edit's target. */
  selectedTrackId: string | null;
  /**
   * The track this drop was captured on; the media is placed there or refused. Omitted by a caller
   * with no captured track — a panel placing media the project already stores — and the media then
   * takes a free compatible track, or a new one the same edit makes.
   */
  trackId: string | undefined;
  time: number;
  removeClipId: string | undefined;
  /**
   * The id the new clip is born with. Omitted, the next free `clip-N` of the timeline is used. The Agent
   * never lets an identity it has seen born be born again, even after the clip was removed or its add undone,
   * so a caller whose clip can be undone and added again names an id no earlier edit used.
   */
  clipId?: string;
  /** The id of the track this placement makes when no existing one is free, named for the same reason as `clipId`. */
  newTrackId?: string;
  /**
   * The registry key the media is bound under when the timeline holds no entry for it yet, named for the same
   * reason as `clipId`: the registry entry is a birth too, and an Undo takes it back out. An entry this placement
   * (or an earlier one on this timeline) already made for the same media, under a key starting with the media's own
   * key and `-placed-`, is reused instead.
   */
  newAssetKey?: string;
  /** The clip's `app` sidecar, already checked as the caller's own plain JSON namespace. */
  app?: Readonly<Record<string, unknown>>;
  applyEdit: TimelineApplyEdit;
  /** Told the clip and track this edit made, for a caller that has to report or address them. */
  onPlaced?: (placement: { clipId: string; trackId: string }) => void;
  /** Report a refusal to the log, telemetry and the user. */
  refuse: (refusal: PreparedMediaRefusal) => void;
}

/**
 * Place checked media — an image, video or WAV whose selection the project verified — as one
 * undoable edit: on the track the drop was captured on, or, for a caller with no captured track,
 * on a free compatible track or a new one the same edit makes. Returns whether the media was
 * placed; a refusal goes to `refuse` with its machine-readable cause and the detail key for the user.
 */
export function placeVerifiedMedia({
  prepared: preparedInput,
  currentRef,
  selectedProjectId,
  selectedTrackId,
  trackId,
  time,
  removeClipId,
  clipId,
  newTrackId,
  newAssetKey,
  app,
  applyEdit,
  onPlaced,
  refuse,
}: PlaceVerifiedMediaArgs): boolean {
  let prepared = preparedInput;
  const decline = (reason: string, detail: string = reason) => {
    refuse({ reason, detail, trackId, time });
    return false;
  };
  const current = currentRef.current;
  if (!current) return decline('missing_timeline');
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
  // Agent's clip.add-media is the authority on the document itself. A drop that captured a track
  // is placed there or refused; a caller with no captured track plans its own target below.
  const captured = trackId !== undefined;
  if (captured) {
    const tracks = current.tracks.filter(track => track.id === trackId);
    if (tracks.length !== 1 || current.rows.filter(row => row.id === trackId).length !== 1) return decline('track-missing', 'preserved_track_unavailable');
    if (tracks[0].kind !== assetKind || tracks[0].role === 'source') return decline('track-unsuitable', 'preserved_track_unavailable');
    if (['active', 'enabled'].some(key => Reflect.get(tracks[0], key) === false)
      || ['disabled', 'hidden', 'deleted'].some(key => Reflect.get(tracks[0], key) === true)) return decline('track-hidden-or-disabled', 'preserved_track_unavailable');
  }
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
  if (!existing && newAssetKey !== undefined) {
    const own = `${prepared.assetKey}-placed-`;
    const reusable = Object.keys(current.registry.assets).find(key => key.startsWith(own) && exactBinding(current.registry.assets[key]));
    const key = reusable ?? `${own}${newAssetKey}`;
    // A row alias, as above: the Runtime selection of non-image media is left exactly as it was verified.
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
    selectedTrackId, time, duration, ...(newTrackId !== undefined ? { newTrackId } : {}) });
  // A captured track pins the target. Without one the plan is the rule: it picks a compatible
  // track, and when none is free it appends the track and its row to this same edit.
  if (!target.ok || (captured && (target.trackId !== trackId || target.preparedCurrent !== local))) return decline('placement');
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
  const edit = buildAssetDropEdit({ current: target.preparedCurrent, assetKey: prepared.assetKey, assetEntry: playableEntry,
    trackId: target.trackId, time: start, clipSpanSeconds, ...(clipId !== undefined ? { clipId } : {}) });
  if (!edit) return decline('placement');
  // A rows edit materializes from the caller's ref, so a track this placement planned has to be
  // published there before the edit: the clip and its new track then land as one edit. The
  // publication is this placement's own, and is taken back unless the edit really lands on it — an
  // editor that refuses the edit silently, or throws while applying it, must not leave the track
  // behind for a later edit to save.
  const planned = target.preparedCurrent === local ? null : target.preparedCurrent;
  if (planned) currentRef.current = planned;
  const withdrawPlanned = () => {
    if (planned && currentRef.current === planned) currentRef.current = current;
  };
  if (nonImage) {
    // The mounted row serializer preserves explicit source fields on held
    // clips. Agent ADD requires both hold and a matching source window.
    Object.assign(edit.metaUpdates[edit.clipId], { hold, from: 0, to: hold, speed: 1 });
  }
  // The clip's own `app` sidecar, one namespace per writer. A new clip carries no app of its own.
  if (app) Object.assign(edit.metaUpdates[edit.clipId], { app: { ...app } });
  try {
    applyEdit({ type: 'rows', rows: edit.rows, metaUpdates: edit.metaUpdates,
      metaDeletes: effectiveRemoveClipId ? [effectiveRemoveClipId] : [],
      clipOrderOverride: edit.clipOrderOverride,
      registryOverride: { ...current.registry, assets: { ...current.registry.assets, [prepared.assetKey]: prepared.entry } },
    }, { selectedClipId: edit.clipId, selectedTrackId: target.trackId, semantic: true,
      gestureBasis: { kind: 'prepared-media', config: current.config, registry: current.registry, clipId: edit.clipId, command } });
  } catch (error) {
    withdrawPlanned();
    throw error;
  }
  // The edit is only real if the timeline holds it now: `applyEdit` refuses by doing nothing at
  // all — no error, no change — so the caller is told the media was placed only once the clip is
  // in the timeline it will read next.
  const committed = currentRef.current;
  const landed = committed !== null && committed.meta[edit.clipId] !== undefined
    && committed.rows.some(row => row.actions.some(action => action.id === edit.clipId));
  if (!landed) {
    withdrawPlanned();
    return decline('placement', 'The timeline did not take the media.');
  }
  onPlaced?.({ clipId: edit.clipId, trackId: target.trackId });
  return true;
}
