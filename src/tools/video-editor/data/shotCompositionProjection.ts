import { normalizeClipPlacementWithFindings, type PlacementMigrationFinding } from '@banodoco/timeline-composition';
import { clipRenders } from './timelineOutputProjection.ts';
import { bridgeMediaUrl } from '@/shared/lib/media/bridgeMediaUrl.ts';
import { withDefaultTimelineOutput, withNumericTimelineFps } from '@/tools/video-editor/lib/defaults.ts';
import { cloneTimelineExtras } from '@/tools/video-editor/lib/timeline-domain.ts';
import { timelineStatusProblem } from '@/tools/video-editor/types/index.ts';
import type { ShotCompositionContract } from './shotComposition.ts';
import type {
  ResolvedAssetRegistryEntry,
  ResolvedTimelineConfig,
  TimelineClip,
  TimelineStatus,
  TrackDefinition,
} from '@/tools/video-editor/types/index.ts';
import type {
  CanonicalShotOccurrence,
  PreparedShotComposition,
} from './shotCompositionAdapter.ts';
import {
  isActiveTimelineClip,
  timelineClipEndMs,
  timelineContentExtentMs,
  timelineOccurrenceEffectiveDurationMs,
} from './shotCompositionTiming.ts';
import { analyzeVisualSeams } from './visualSeamContract.ts';
import { buildTimelineStatusRegistry } from './timelineStatusRegistry.ts';
import { projectOutputTimelineConfig } from './timelineOutputProjection.ts';

type JsonObject = Record<string, unknown>;

export type CanonicalProjectionFailureCode =
  | 'missing_dependency'
  | 'unsupported_nesting'
  | 'blank_child_output'
  | 'asset_conflict'
  | 'unsupported_placement';

export class CanonicalCompositionProjectionError extends Error {
  readonly code: CanonicalProjectionFailureCode;
  readonly occurrenceId?: string;

  constructor(code: CanonicalProjectionFailureCode, message: string, occurrenceId?: string) {
    super(message);
    this.name = 'CanonicalCompositionProjectionError';
    this.code = code;
    this.occurrenceId = occurrenceId;
  }
}

export type CanonicalClipIdentity = Readonly<{
  projectId: string;
  parentDocumentId: string;
  occurrenceId: string;
  shotId: string;
  revisionId: string;
  internalTimelineRevisionId: string;
  outputIdentity: string;
}>;

export type CanonicalProjectionWarning = Readonly<{
  severity: 'warning';
  code: 'timeline-patch/target-not-found';
  message: string;
}>;

export type CanonicalCompositionProjection = Readonly<{
  config: ResolvedTimelineConfig;
  warnings: readonly CanonicalProjectionWarning[];
  placementFindings: readonly ShotPlacementFinding[];
  clipIdentities: ReadonlyMap<string, CanonicalProjectedClipIdentity>;
  occurrenceIdentities: ReadonlyMap<string, CanonicalClipIdentity>;
}>;

export type ShotPlacementFinding = PlacementMigrationFinding & Readonly<{scope: 'parent' | 'child'; occurrenceId?: string; shotId?: string; revisionId?: string}>;

export type CanonicalProjectedClipIdentity = CanonicalClipIdentity & Readonly<{
  /** Authored ID, never the display prefix or child-N fallback. */
  rawClipId: string | null;
  ownerRef: string;
  /** Null for missing, duplicate or unaddressable authored identities. */
  clipRef: string | null;
}>;

function record(value: unknown): JsonObject | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonObject
    : null;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function optionalFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function transformChangesPicture(value: unknown): boolean {
  const transform = record(value);
  if (!transform) return false;
  return Object.entries(transform).some(([key, setting]) => (
    ['x', 'y', 'width', 'height'].includes(key)
      || key.startsWith('crop')
      || (key === 'opacity' && setting !== undefined && setting !== null && setting !== 1)
      || (key === 'scale' && setting !== undefined && setting !== null && setting !== 1)
  ));
}

function mediaTypeForAsset(asset: JsonObject): string | undefined {
  const source = record(asset.source);
  const candidates = [
    asset.media_type,
    asset.type,
    source?.media_type,
    source?.type,
    asset.role,
  ];
  return candidates
    .map((value) => text(value))
    .find((value) => value !== undefined && /^(image|video|audio)(?:\/|$)/i.test(value));
}

function isMediaType(value: unknown): value is string {
  return typeof value === 'string' && /^(image|video|audio)(?:\/|$)/i.test(value);
}

function positiveNumber(value: unknown, fallback: number): number {
  const candidate = finiteNumber(value, fallback);
  return candidate > 0 ? candidate : fallback;
}

function internalTimelineRevisionId(occurrence: CanonicalShotOccurrence): string {
  const internal = record(occurrence.revision.internal_timeline_revision);
  return text(internal?.revision_id) ?? `${occurrence.revisionId}:internal`;
}

function identityForOccurrence(occurrence: CanonicalShotOccurrence): CanonicalClipIdentity {
  return Object.freeze({
    projectId: occurrence.projectId,
    parentDocumentId: occurrence.parentDocumentId,
    occurrenceId: occurrence.occurrenceId,
    shotId: occurrence.shotId,
    revisionId: occurrence.revisionId,
    internalTimelineRevisionId: internalTimelineRevisionId(occurrence),
    outputIdentity: occurrence.outputIdentity,
  });
}

/** Check the wire rows and any detached editor placements before normalization or inheritance. */
export function shotCompositionStatusProblem(
  contract: ShotCompositionContract,
  placements: readonly CanonicalShotOccurrence[] = [],
): string | undefined {
  for (const occurrence of [...contract.occurrences, ...placements]) {
    const problem = timelineStatusProblem(occurrence);
    if (problem) return `Invalid occurrence ${problem.key}: ${problem.message}`;
  }

  const revisions = new Set(contract.shot_revisions);
  for (const placement of placements) revisions.add(placement.revision);
  for (const revision of revisions) {
    const timeline = record(record(revision.internal_timeline_revision)?.timeline);
    for (const collection of ['tracks', 'clips']) {
      const rows = timeline?.[collection];
      if (!Array.isArray(rows)) continue;
      for (const [index, raw] of rows.entries()) {
        const row = record(raw);
        if (!row) continue;
        const problem = timelineStatusProblem(row);
        if (problem) {
          return `Shot ${String(revision.shot_id)} timeline.${collection}[${index}].${problem.key}: ${problem.message}`;
        }
      }
    }
  }
}

function assertDependencies(composition: PreparedShotComposition): void {
  const revisions = new Set(composition.contract.shot_revisions.map((revision) => (
    `${String(revision.shot_id)}\u0000${String(revision.revision_id)}`
  )));
  for (const revision of composition.contract.shot_revisions) {
    const dependencies = Array.isArray(revision.dependencies) ? revision.dependencies : [];
    for (const dependency of dependencies) {
      const value = record(dependency);
      const key = `${String(value?.shot_id)}\u0000${String(value?.revision_id)}`;
      if (!revisions.has(key)) {
        throw new CanonicalCompositionProjectionError(
          'missing_dependency',
          `Canonical shot ${String(revision.shot_id)}/${String(revision.revision_id)} requires missing dependency ${key.replace('\u0000', '/')}`,
        );
      }
    }
  }
}

function assertSupportedChildClip(rawClip: JsonObject, occurrence: CanonicalShotOccurrence): void {
  const clipType = text(rawClip.clip_type) ?? text(rawClip.clipType);
  const nested = clipType === 'shot'
    || clipType === 'sequence'
    || clipType === 'composition'
    || Array.isArray(rawClip.children)
    || rawClip.shot_id !== undefined
    || rawClip.shot_revision_id !== undefined
    || rawClip.occurrence_id !== undefined;
  if (nested) {
    throw new CanonicalCompositionProjectionError(
      'unsupported_nesting',
      `Canonical occurrence ${occurrence.occurrenceId} contains an unsupported nested child clip`,
      occurrence.occurrenceId,
    );
  }
}

function childTimeline(occurrence: CanonicalShotOccurrence): JsonObject {
  const internal = record(occurrence.revision.internal_timeline_revision);
  const timeline = record(internal?.timeline);
  if (!timeline) {
    throw new CanonicalCompositionProjectionError(
      'blank_child_output',
      `Canonical occurrence ${occurrence.occurrenceId} has no child timeline`,
      occurrence.occurrenceId,
    );
  }
  // Keep the authored child lanes and clips for editing. The output
  // projection applies effective status at the render boundary.
  return timeline;
}

function assetRegistryFor(
  composition: PreparedShotComposition,
  baseConfig?: ResolvedTimelineConfig | null,
  occurrences: readonly CanonicalShotOccurrence[] = composition.occurrences,
): { registry: Record<string, ResolvedAssetRegistryEntry>; assetAliases: Map<string, string> } {
  const registry: Record<string, ResolvedAssetRegistryEntry> = {
    ...(baseConfig?.registry ?? {}),
  };
  const canonicalObjectIds = new Map<string, string>();
  const assetAliases = new Map<string, string>();
  const selectedAssets: Array<{ occurrenceId: string; assetId: string; asset: JsonObject; objectId: string }> = [];
  const selectedObjectIds = new Map<string, Set<string>>();
  for (const clip of baseConfig?.clips ?? []) {
    if (clip.clipType === 'shot' || !clip.asset) continue;
    const objectId = text(registry[clip.asset]?.media_id) ?? text(registry[clip.asset]?.file);
    if (objectId) selectedObjectIds.set(clip.asset, new Set([objectId]));
  }

  const mergeAsset = (assetId: string, rawAsset: JsonObject, objectId: string, canonical: boolean): void => {
    if (canonical) {
      const existingCanonicalObjectId = canonicalObjectIds.get(assetId);
      if (existingCanonicalObjectId && existingCanonicalObjectId !== objectId) {
        throw new CanonicalCompositionProjectionError(
          'asset_conflict',
          `Canonical asset ${assetId} resolves to both ${existingCanonicalObjectId} and ${objectId}`,
        );
      }
      canonicalObjectIds.set(assetId, objectId);
    }
    const canonicalMediaType = mediaTypeForAsset(rawAsset);
    const existing = registry[assetId];
    const sameObject = existing?.media_id === objectId || existing?.file === objectId;
    registry[assetId] = {
      ...existing,
      file: sameObject ? existing?.file ?? objectId : objectId,
      media_id: sameObject ? existing?.media_id ?? objectId : objectId,
      content_sha256: sameObject
        ? existing?.content_sha256 ?? text(rawAsset.digest) ?? text(rawAsset.content_sha256)
        : text(rawAsset.digest) ?? text(rawAsset.content_sha256) ?? existing?.content_sha256,
      // Canonical shot assets are authoritative for the media kind. Some
      // older parent registries omitted it or incorrectly described a
      // video object as an image, which makes the browser mount an MP4 as
      // <img> and leaves a blank frame.
      type: canonicalMediaType ?? (sameObject && isMediaType(existing?.type) ? existing.type : 'image'),
      resolution: text(rawAsset.resolution) ?? (sameObject ? existing?.resolution : undefined),
      origin: sameObject ? existing?.origin ?? 'immutable-public' : 'immutable-public',
      metadata: sameObject ? existing?.metadata ?? {
        provenance: {
          sourceProvider: 'canonical-shot-composition',
          originalFilename: assetId,
        },
      } : {
        provenance: {
          sourceProvider: 'canonical-shot-composition',
          originalFilename: assetId,
        },
      },
      src: sameObject && existing?.src
        ? existing.src
        : bridgeMediaUrl(composition.projectId, objectId),
    };
  };

  for (const occurrence of occurrences) {
    const timeline = childTimeline(occurrence);
    const selectedAssetIds = new Set(
      (Array.isArray(timeline.clips) ? timeline.clips : []).flatMap((rawClip) => {
        const clip = record(rawClip);
        const assetId = text(clip?.asset_id) ?? text(clip?.asset);
        return assetId ? [assetId] : [];
      }),
    );
    const playbackAssets = occurrence.revision.runtime_playback_assets;
    const assets = Array.isArray(playbackAssets)
      ? playbackAssets
      : Array.isArray(occurrence.revision.assets) ? occurrence.revision.assets : [];
    for (const rawAsset of assets) {
      const asset = record(rawAsset);
      if (!asset) continue;
      const assetId = text(asset.asset_id);
      const objectId = text(asset.object_id);
      if (!assetId || !objectId) continue;
      // Inherited alternatives are revision-scoped metadata. They must not
      // collide with another shot's selected binding in the playback registry.
      if (!selectedAssetIds.has(assetId)) continue;
      selectedAssets.push({ occurrenceId: occurrence.occurrenceId, assetId, asset, objectId });
      const objectIds = selectedObjectIds.get(assetId) ?? new Set<string>();
      objectIds.add(objectId);
      selectedObjectIds.set(assetId, objectIds);
    }
  }
  for (const { occurrenceId, assetId, asset, objectId } of selectedAssets) {
    // Asset keys belong to an immutable child revision. Different shots can
    // legitimately select different objects under the same authored key.
    const projectedAssetId = selectedObjectIds.get(assetId)!.size > 1
      ? `canonical:${encodeURIComponent(occurrenceId)}:${encodeURIComponent(assetId)}`
      : assetId;
    assetAliases.set(`${occurrenceId}\u0000${assetId}`, projectedAssetId);
    mergeAsset(projectedAssetId, asset, objectId, true);
  }
  return { registry, assetAliases };
}

function groupedTracksFor(
  composition: PreparedShotComposition,
  baseConfig?: ResolvedTimelineConfig | null,
  occurrences: readonly CanonicalShotOccurrence[] = composition.occurrences,
  warnings: CanonicalProjectionWarning[] = [],
): TrackDefinition[] {
  // Merge audio with the existing neighbour rule before inserting visual blocks.
  const tracks = [...(baseConfig?.tracks ?? [])];
  const trackIds = new Set(tracks.map((track) => track.id));
  for (const occurrence of occurrences) {
    const timeline = childTimeline(occurrence);
    const rawTracks = Array.isArray(timeline.tracks) ? timeline.tracks : [];
    for (const rawTrack of rawTracks) {
      const track = record(rawTrack);
      const sourceId = text(track?.id);
      if (!sourceId || track?.kind !== 'audio') continue;
      const existing = tracks.find((entry) => entry.id === sourceId);
      const collision = existing && existing.kind !== 'audio';
      const id = collision ? `${occurrence.occurrenceId}~${sourceId}` : sourceId;
      if (trackIds.has(id)) continue;
      const definition = { ...track, id, kind: 'audio', label: text(track?.label) ?? id } as TrackDefinition;
      // Incompatible parent rows keep their kind and clips. The child audio
      // gets its own lane, outside the occurrence's visual group.
      if (collision) {
        tracks.push(definition);
        trackIds.add(id);
        continue;
      }
      const shotTrackOrder = rawTracks.map((raw) => text(record(raw)?.id)).filter((value): value is string => Boolean(value));
      const position = shotTrackOrder.indexOf(id);
      let insertAt = tracks.length;
      for (let previous = position - 1; previous >= 0; previous--) {
        const sharedIndex = tracks.findIndex((entry) => entry.id === shotTrackOrder[previous]);
        if (sharedIndex >= 0) { insertAt = sharedIndex + 1; break; }
      }
      if (position >= 0 && !shotTrackOrder.slice(0, position).some((priorId) => tracks.some((entry) => entry.id === priorId))) {
        const nextShared = shotTrackOrder.slice(position + 1).find((nextId) => tracks.some((entry) => entry.id === nextId));
        if (nextShared) insertAt = tracks.findIndex((entry) => entry.id === nextShared);
      }
      if (position >= 0 && !shotTrackOrder.slice(position + 1).some((nextId) => tracks.some((entry) => entry.id === nextId))) {
        insertAt = tracks.length;
      }
      tracks.splice(insertAt, 0, definition);
      trackIds.add(id);
    }
  }
  const blocks = new Map<string | null, TrackDefinition[]>();
  for (const occurrence of occurrences) {
    const timeline = childTimeline(occurrence);
    const rawTracks = Array.isArray(timeline.tracks) ? timeline.tracks : [];
    const visualTracks: TrackDefinition[] = [];
    const sourceIds = new Set<string>();
    const occurrenceStatus = composition.contract.occurrences.find(
      (entry) => entry.occurrence_id === occurrence.occurrenceId,
    )?.status;
    const addVisual = (id: string, track: JsonObject = {}): void => {
      if (sourceIds.has(id)) return;
      sourceIds.add(id);
      visualTracks.push({
        ...track,
        ...(track.status === undefined && occurrenceStatus !== undefined ? { status: occurrenceStatus } : {}),
        id: `${occurrence.occurrenceId}~${id}`,
        kind: 'visual',
        label: text(track.label) ?? id,
        app: { ...record(track.app), group: { id: occurrence.occurrenceId, sourceTrack: id } },
      } as TrackDefinition);
    };
    for (const rawTrack of rawTracks) {
      const track = record(rawTrack);
      const id = text(track?.id);
      if (!id) continue;
      if (track?.kind !== 'audio') addVisual(id, track ?? {});
    }
    // Legacy clips may omit a track definition. Keep them renderable within
    // their occurrence rather than letting them escape onto a parent row.
    for (const rawClip of Array.isArray(timeline.clips) ? timeline.clips : []) {
      const clip = record(rawClip);
      if (!clip) continue;
      const id = text(clip.track) ?? occurrence.trackId ?? 'video';
      if (!rawTracks.some((raw) => text(record(raw)?.id) === id)
        && !baseConfig?.tracks.some((track) => track.id === id && track.kind === 'audio')) addVisual(id);
    }
    if (visualTracks.length === 0) continue;
    const row = occurrence.trackId ?? 'video';
    const key = tracks.some((track) => track.id === row) ? row : null;
    if (key === null) {
      warnings.push({
        severity: 'warning',
        code: 'timeline-patch/target-not-found',
        message: `shot-layering: track "${row}" not found — placing occurrence "${occurrence.occurrenceId}" at top of stack`,
      });
    }
    blocks.set(key, [...(blocks.get(key) ?? []), ...visualTracks]);
  }
  const grouped = [
    ...(blocks.get(null) ?? []),
    ...tracks.flatMap((track) => [...(blocks.get(track.id) ?? []), track]),
  ];
  return grouped.length > 0 ? grouped : [{ id: 'video', kind: 'visual', label: 'Video' }];
}

/**
 * The authored end of a child timeline, counting only the clips export keeps.
 * A clip renders by its own status, then its authored child lane's, then the
 * occurrence's, then output, against the document's status declarations: the
 * same order projectClip stamps onto the projected clip. Non-rendering clips
 * (draft, guide, previs) therefore do not extend the occurrence, as in Runtime.
 */
function renderingContentExtentMs(
  timeline: unknown,
  occurrenceStatus: TimelineStatus | undefined,
  config: Pick<ResolvedTimelineConfig, 'tracks' | 'meta'>,
): number {
  const source = record(timeline);
  if (!Array.isArray(source?.clips)) return 0;
  // A lane the child does not define is the parent's lane of the same id.
  const childLanes: readonly unknown[] = Array.isArray(source?.tracks) ? source!.tracks : [];
  const parentLanes: readonly unknown[] = Array.isArray(config.tracks) ? config.tracks : [];
  const lanes = [...parentLanes.filter(lane => !childLanes.some(child => record(child)?.id === record(lane)?.id)), ...childLanes];
  const laneStatus = (track: unknown): unknown => {
    const lane = lanes.find(row => record(row)?.id === track);
    return lane && 'status' in record(lane)! ? record(lane)!.status : undefined;
  };
  const furthestEndMs = (source!.clips as unknown[]).reduce<number>((maximum, rawClip) => {
    if (!isActiveTimelineClip(rawClip)) return maximum;
    // Clip status, then the lane's, then the occurrence's, then output.
    const status = 'status' in rawClip ? rawClip.status : laneStatus(rawClip.track) ?? occurrenceStatus;
    return clipRenders({...rawClip, status}, lanes, config) ? Math.max(maximum, timelineClipEndMs(rawClip)) : maximum;
  }, 0);
  return Math.max(0, Math.ceil(furthestEndMs - 1e-6));
}

function isAudioClip(
  rawClip: JsonObject,
  occurrence: CanonicalShotOccurrence,
  parentTracks: readonly TrackDefinition[],
  registry: Record<string, ResolvedAssetRegistryEntry>,
): boolean {
  const trackId = text(rawClip.track) ?? occurrence.trackId ?? 'video';
  const parentTrack = parentTracks.find((track) => track.id === trackId);
  const timeline = childTimeline(occurrence);
  const childTrack = (Array.isArray(timeline.tracks) ? timeline.tracks : [])
    .map(record)
    .find((track) => track?.id === trackId);
  // Child declarations control playback even when the parent reuses the ID.
  const track = childTrack ?? parentTrack;
  if (track?.kind === 'audio' || track?.kind === 'visual') return track.kind === 'audio';

  const clipType = text(rawClip.clip_type) ?? text(rawClip.clipType) ?? text(rawClip.type);
  if (clipType?.toLowerCase() === 'audio') return true;

  const assetId = text(rawClip.asset_id) ?? text(rawClip.asset);
  if (!assetId) return false;
  const playbackAssets = occurrence.revision.runtime_playback_assets;
  const assets = Array.isArray(playbackAssets)
    ? playbackAssets
    : Array.isArray(occurrence.revision.assets) ? occurrence.revision.assets : [];
  const canonicalAsset = assets
    .map(record)
    .find((asset) => asset?.asset_id === assetId);
  const canonicalType = canonicalAsset ? mediaTypeForAsset(canonicalAsset) : undefined;
  const resolvedType = mediaTypeForAsset(record(registry[assetId]) ?? {});
  return (canonicalType ?? resolvedType)?.toLowerCase().startsWith('audio') ?? false;
}

function projectClip(
  rawClip: JsonObject,
  occurrence: CanonicalShotOccurrence,
  clipIndex: number,
  clipIdentities: Map<string, CanonicalProjectedClipIdentity>,
  parentTracks: readonly TrackDefinition[],
  registry: Record<string, ResolvedAssetRegistryEntry>,
  clampToOccurrenceDuration: boolean,
  storedOccurrenceDurationMs: number,
  audioTrackIds: ReadonlySet<string>,
): TimelineClip | null {
  assertSupportedChildClip(rawClip, occurrence);
  const rawClipId = text(rawClip.id) ?? null;
  const clipId = rawClipId ?? `child-${clipIndex}`;
  const id = `${occurrence.occurrenceId}:${clipId}`;
  const ownerRef = `occurrence:${occurrence.occurrenceId}`;
  const addressable = [rawClipId, occurrence.occurrenceId].every((part) => (
    part !== null && !part.includes('/') && !part.includes('::')
  ));
  const previousIdentity = clipIdentities.get(id);
  const identity: CanonicalProjectedClipIdentity = Object.freeze({
    ...identityForOccurrence(occurrence),
    rawClipId,
    ownerRef,
    clipRef: addressable && !previousIdentity ? `${ownerRef}/clip:${rawClipId}` : null,
  });
  // Runtime canonical revisions use one of two timeline encodings:
  // - the transport form (`at_ms`/`duration_ms`), or
  // - the editor form (`at`/`from`/`to`/`hold`), whose times are seconds.
  // Do not treat editor seconds as milliseconds: a 1/24s frame at `at: 0.0417`
  // otherwise collapses to the start of the parent shot and every frame gets
  // the occurrence's full duration, creating a large overlapping render tree.
  const atMs = rawClip.at_ms !== undefined
    ? Math.max(0, finiteNumber(rawClip.at_ms, 0))
    : Math.max(0, finiteNumber(rawClip.at, 0) * 1000);
  const rawFrom = optionalFiniteNumber(rawClip.from);
  const rawTo = optionalFiniteNumber(rawClip.to);
  const hasTrim = rawFrom !== undefined && rawTo !== undefined && rawTo > rawFrom;
  const occurrenceSourceOffsetMs = Math.max(0, occurrence.sourceOffsetMs ?? 0);
  const isAudio = isAudioClip(rawClip, occurrence, parentTracks, registry);
  const sourceOffsetMs = isAudio ? 0 : occurrenceSourceOffsetMs;
  const sourceOffsetSeconds = sourceOffsetMs / 1000;
  const occurrenceSpeed = positiveNumber(occurrence.speed, 1);
  const speed = positiveNumber(rawClip.speed, isAudio ? 1 : occurrenceSpeed);
  // Persisted duration/hold/trim values are source-media units. Keep that
  // convention in the projected clip; timeline-domain consumers apply speed
  // once when deriving the occurrence extent and render duration.
  const durationMs = rawClip.duration_ms !== undefined
    ? Math.max(1, finiteNumber(rawClip.duration_ms, occurrence.durationMs * speed))
    : rawClip.duration !== undefined
      ? Math.max(1, finiteNumber(rawClip.duration, occurrence.durationMs / 1000 * speed) * 1000)
      : rawClip.hold !== undefined
        ? Math.max(1, finiteNumber(rawClip.hold, occurrence.durationMs / 1000 * speed) * 1000)
        : hasTrim
          ? Math.max(1, (rawTo - rawFrom) * 1000)
          : Math.max(1, occurrence.durationMs * speed);
  const childGain = finiteNumber(rawClip.gain ?? rawClip.volume, 1);
  const occurrenceGain = finiteNumber(occurrence.gain, 1);
  const gain = childGain * occurrenceGain;
  const muted = rawClip.muted === true || rawClip.mute === true || occurrence.muted === true;
  const hasAuthoredGain = [rawClip.gain, rawClip.volume, occurrence.gain]
    .some((value) => typeof value === 'number' && Number.isFinite(value));
  const sourceTrack = text(rawClip.track) ?? occurrence.trackId ?? 'video';
  const parentTrack = parentTracks.find((track) => track.id === sourceTrack);
  // Shared audio lanes are layout, not status authority. Resolve each clip
  // against its authored child track before falling back to the occurrence.
  const timeline = childTimeline(occurrence);
  const childTrack = (Array.isArray(timeline.tracks) ? timeline.tracks : [])
    .map(record).find((entry) => entry?.id === sourceTrack);
  const sourceTrackStatus = (childTrack ?? parentTrack)?.status;
  const projectedStatus = rawClip.status !== undefined ? rawClip.status
    : isAudio ? (sourceTrackStatus !== undefined ? sourceTrackStatus : occurrence.status ?? 'output')
      : undefined;
  const track = audioTrackIds.has(sourceTrack) && (!parentTrack || parentTrack.kind === 'audio')
    ? sourceTrack
    : `${occurrence.occurrenceId}~${sourceTrack}`;
  const clipType = text(rawClip.clip_type) ?? text(rawClip.clipType) ?? 'media';
  const asset = text(rawClip.asset_id) ?? text(rawClip.asset);
  const params = record(rawClip.params);
  const numberField = (key: string): number | undefined => optionalFiniteNumber(rawClip[key]);
  const preservedGeometry = Object.fromEntries(
    ['x', 'y', 'width', 'height', 'cropTop', 'cropBottom', 'cropLeft', 'cropRight', 'opacity']
      .flatMap((key) => {
        const value = numberField(key);
        return value === undefined ? [] : [[key, value]];
      }),
  );
  const app = record(rawClip.app) ?? {};
  const projected: TimelineClip = {
    id,
    ...(projectedStatus !== undefined ? { status: projectedStatus as TimelineClip['status'] } : {}),
    ...(typeof rawClip.enabled === 'boolean' ? { enabled: rawClip.enabled } : {}),
    ...(typeof rawClip.active === 'boolean' ? { active: rawClip.active } : {}),
    ...(typeof rawClip.disabled === 'boolean' ? { disabled: rawClip.disabled } : {}),
    ...(typeof rawClip.hidden === 'boolean' ? { hidden: rawClip.hidden } : {}),
    ...(typeof rawClip.deleted === 'boolean' ? { deleted: rawClip.deleted } : {}),
    at: Math.max(0, occurrence.atMs + atMs) / 1000,
    track,
    clipType,
    ...(text(rawClip.label) ? { label: text(rawClip.label) } : {}),
    ...(asset ? { asset } : {}),
    ...(rawFrom !== undefined || sourceOffsetMs > 0
      ? { from: Math.max(0, (rawFrom ?? 0) + sourceOffsetSeconds) }
      : {}),
    ...(hasTrim ? { to: Math.max(0, rawTo + sourceOffsetSeconds) } : {}),
    ...(speed !== 1 ? { speed } : {}),
    // Stills use a hold for rendering. Preserve the same duration precedence
    // as shot extent (duration_ms, duration, hold, then trim), in source units.
    // Other trimmed media retain their source window.
    ...(!hasTrim || clipType === 'image' || clipType === 'hold'
      ? { hold: durationMs / 1000 } : {}),
    ...(muted || hasAuthoredGain ? { volume: muted ? 0 : gain } : {}),
    ...preservedGeometry,
    ...(typeof rawClip.fit === 'string' ? {fit: rawClip.fit as TimelineClip['fit']} : {}),
    ...(params ? { params } : {}),
    ...(record(rawClip.text) ? { text: rawClip.text as TimelineClip['text'] } : {}),
    ...(record(rawClip.effects) || Array.isArray(rawClip.effects) ? { effects: rawClip.effects as TimelineClip['effects'] } : {}),
    ...(record(rawClip.elementRef) ? { elementRef: rawClip.elementRef as TimelineClip['elementRef'] } : {}),
    ...(rawClip.transition !== undefined ? { transition: rawClip.transition as TimelineClip['transition'] } : {}),
    ...(rawClip.entrance !== undefined ? { entrance: rawClip.entrance as TimelineClip['entrance'] } : {}),
    ...(rawClip.exit !== undefined ? { exit: rawClip.exit as TimelineClip['exit'] } : {}),
    ...(rawClip.continuous !== undefined ? { continuous: rawClip.continuous as TimelineClip['continuous'] } : {}),
    ...(record(rawClip.keyframes) ? { keyframes: rawClip.keyframes as TimelineClip['keyframes'] } : {}),
    app: {
      ...app,
      canonical: identity,
      canonicalTiming: {
        sourceOffsetMs: occurrenceSourceOffsetMs,
        occurrenceSpeed,
        speed,
        gain,
        muted,
        durationMs,
        occurrenceTrackId: occurrence.trackId ?? 'video',
        occurrenceStartMs: occurrence.atMs,
        occurrenceDurationMs: occurrence.durationMs,
        storedOccurrenceDurationMs,
      },
    },
  };
  // Inactive clips remain editable/re-enableable at their authored geometry;
  // their state excludes them from occurrence extent and render output.
  if (clampToOccurrenceDuration && isActiveTimelineClip(rawClip)) {
    const remainingSeconds = occurrence.durationMs / 1000 - projected.at + occurrence.atMs / 1000;
    if (remainingSeconds <= 0) return null;
    if ((clipType === 'image' || clipType === 'hold') && projected.hold !== undefined) {
      projected.hold = Math.min(projected.hold, remainingSeconds * speed);
    } else if (hasTrim && projected.from !== undefined && projected.to !== undefined) {
      const maxTrimmedTo = projected.from + remainingSeconds * speed;
      if (projected.to > maxTrimmedTo) {
        projected.to = maxTrimmedTo;
      }
    } else if (projected.hold !== undefined) {
      projected.hold = Math.min(projected.hold, remainingSeconds * speed);
    }
  }
  clipIdentities.set(id, identity);
  return projected;
}

export type CanonicalCompositionProjectionOptions = Readonly<{
  /** Keep shot-local overhang visible so saving can grow the soft wall. */
  clampToOccurrenceDuration?: boolean;
}>;

/** Carry document-owned status definitions into the detached flattened config. */
function mergePlacedStatusDeclarations(
  parentMeta: ResolvedTimelineConfig['meta'],
  parentRows: readonly unknown[],
  children: readonly JsonObject[],
): ResolvedTimelineConfig['meta'] {
  function records(meta: unknown): Map<string, JsonObject> {
    buildTimelineStatusRegistry(meta);
    const rows = record(record(meta)?.astrid)?.statuses;
    return new Map(Array.isArray(rows) ? rows.map(row => [row.id as string, row as JsonObject]) : []);
  }

  const parent = records(parentMeta);
  const merged = new Map(parent);
  const localRegistries = children.map(child => ({child, local: records(child.meta)}));
  const fields = ['label', 'colour', 'renders', 'description'];
  for (const {local} of localRegistries) {
    for (const [status, row] of local) {
      const previous = merged.get(status);
      if (previous && fields.some(field => previous[field] !== row[field])) {
        throw new CanonicalCompositionProjectionError('unsupported_placement', `conflicting timeline status declaration: ${status}`);
      }
      if (!previous) merged.set(status, row);
    }
  }

  // A newly imported child-only definition must not grant output permission
  // to an undeclared status on the parent or an unrelated child.
  const imported = new Set([...merged].filter(([status, row]) => !parent.has(status) && row.renders === true).map(([status]) => status));
  function checkOwner(rows: readonly unknown[], local: ReadonlyMap<string, JsonObject>) {
    for (const row of rows) {
      const status = record(row)?.status;
      if (typeof status === 'string' && imported.has(status) && !local.has(status)) {
        throw new CanonicalCompositionProjectionError('unsupported_placement', `conflicting timeline status ownership: ${status}`);
      }
    }
  }
  checkOwner(parentRows, parent);
  for (const {child, local} of localRegistries) {
    checkOwner([
      ...(Array.isArray(child.tracks) ? child.tracks : []),
      ...(Array.isArray(child.clips) ? child.clips : []),
    ], local);
  }

  if (merged.size === parent.size) return parentMeta;
  return {
    ...(record(parentMeta) ?? {}),
    astrid: {
      ...(record(record(parentMeta)?.astrid) ?? {}),
      statuses: structuredClone([...merged.values()]),
    },
  } as ResolvedTimelineConfig['meta'];
}

export function projectCanonicalComposition(
  composition: PreparedShotComposition,
  baseConfig?: ResolvedTimelineConfig | null,
  options: CanonicalCompositionProjectionOptions = {},
): CanonicalCompositionProjection {
  const problem = shotCompositionStatusProblem(composition.contract, composition.occurrences);
  if (problem) throw new CanonicalCompositionProjectionError('unsupported_placement', problem);
  const placementFindings: ShotPlacementFinding[] = [];
  let authoredBaseConfig = baseConfig;
  // Publication carries pinned parent bytes without a separate resolved config.
  // Preserve the authored parent config; output filtering belongs to the output boundary.
  if (!authoredBaseConfig) {
    const parent = record(composition.contract.parent_composition);
    const authored = record(parent?.config);
    if (authored) {
      const registry = record(parent?.registry);
      authoredBaseConfig = {
        ...authored,
        output: record(authored.output) as ResolvedTimelineConfig['output'],
        tracks: (Array.isArray(authored.tracks) ? authored.tracks : []) as TrackDefinition[],
        clips: (Array.isArray(parent?.clips) ? parent.clips
          : Array.isArray(authored.clips) ? authored.clips : []) as ResolvedTimelineConfig['clips'],
        registry: (record(registry?.assets) ?? registry ?? {}) as ResolvedTimelineConfig['registry'],
      } as ResolvedTimelineConfig;
    }
  }
  if (authoredBaseConfig) {
    if (authoredBaseConfig.output != null && authoredBaseConfig.output.resolution == null) {
      const defaulted = withDefaultTimelineOutput(authoredBaseConfig, findings => {
        placementFindings.push(...findings.map(finding => ({...finding, scope: 'parent' as const})));
      });
      authoredBaseConfig = { ...authoredBaseConfig, output: defaulted.output,
        tracks: defaulted.tracks ?? authoredBaseConfig.tracks, clips: defaulted.clips };
    }
    const result = normalizeClipPlacementWithFindings(
      withNumericTimelineFps(authoredBaseConfig) as unknown as Parameters<typeof normalizeClipPlacementWithFindings>[0],
    );
    authoredBaseConfig = result.config as unknown as ResolvedTimelineConfig;
    placementFindings.push(...result.findings.map(finding => ({...finding, scope: 'parent' as const})));
  }
  // Normalize each immutable child with its authored canvas and track context.
  // Occurrences are copied independently so repeated revisions retain their identity in diagnostics.
  composition = {...composition, occurrences: composition.occurrences.map(occurrence => {
    const internal = record(occurrence.revision.internal_timeline_revision);
    const timeline = record(internal?.timeline);
    if (!timeline) return occurrence;
    let result: ReturnType<typeof normalizeClipPlacementWithFindings>;
    try {
      const clips = (Array.isArray(timeline.clips) ? timeline.clips : []).map(raw => {
        const clip = record(raw);
        if (!clip) return raw;
        return {...clip, ...(typeof clip.clipType !== 'string' && typeof clip.clip_type === 'string' ? {clipType: clip.clip_type} : {}),
          ...(typeof clip.asset !== 'string' && typeof clip.asset_id === 'string' ? {asset: clip.asset_id} : {})};
      });
      result = normalizeClipPlacementWithFindings({...timeline, clips, tracks: Array.isArray(timeline.tracks) ? timeline.tracks : []} as unknown as Parameters<typeof normalizeClipPlacementWithFindings>[0]);
    } catch (error) {
      throw new CanonicalCompositionProjectionError('unsupported_placement', `Occurrence '${occurrence.occurrenceId}' child timeline: ${error instanceof Error ? error.message : String(error)}`, occurrence.occurrenceId);
    }
    if (!record(result.config.output)?.resolution) {
      if (!result.findings.some(finding => finding.kind === 'canvas-not-required')) {
        throw new CanonicalCompositionProjectionError('unsupported_placement', `Occurrence '${occurrence.occurrenceId}' child timeline property output.resolution is required`, occurrence.occurrenceId);
      }
      if (!authoredBaseConfig?.output?.resolution) {
        throw new CanonicalCompositionProjectionError('unsupported_placement', 'Parent timeline property output.resolution is required for visual media', occurrence.occurrenceId);
      }
    }
    placementFindings.push(...result.findings.map(finding => ({...finding, scope: 'child' as const, occurrenceId: occurrence.occurrenceId, shotId: occurrence.shotId, revisionId: occurrence.revisionId})));
    return {...occurrence, revision: {...occurrence.revision, internal_timeline_revision: {...internal, timeline: result.config}}};
  })};
  // Preserve existing parent status/declaration validation, but never feed
  // the filtered result back into the authored composition. A placement lane
  // anchors its child group; it is not a veto on the child's own status.
  if (authoredBaseConfig) projectOutputTimelineConfig(authoredBaseConfig);
  const authoredOccurrences = composition.occurrences;
  assertDependencies(composition);
  const mergedMeta = mergePlacedStatusDeclarations(authoredBaseConfig?.meta, [
    ...(authoredBaseConfig?.tracks ?? []), ...(authoredBaseConfig?.clips ?? []), ...composition.occurrences,
  ], composition.occurrences.map(childTimeline));
  const clips: TimelineClip[] = [];
  const clipIdentities = new Map<string, CanonicalProjectedClipIdentity>();
  const occurrenceIdentities = new Map<string, CanonicalClipIdentity>();
  const warnings: CanonicalProjectionWarning[] = [];
  const projectedTracks = groupedTracksFor(composition, authoredBaseConfig, authoredOccurrences, warnings);
  const { registry, assetAliases } = assetRegistryFor(composition, authoredBaseConfig, authoredOccurrences);

  for (const occurrence of authoredOccurrences) {
    const authored = composition.contract.occurrences.find((entry) => entry.occurrence_id === occurrence.occurrenceId);
    const authoredOpacity = authored?.opacity;
    const authoredOpacityChangesPicture = authoredOpacity !== undefined
      && authoredOpacity !== null
      && authoredOpacity !== ''
      && (typeof authoredOpacity !== 'object' || Object.keys(authoredOpacity).length > 0)
      && authoredOpacity !== 1;
    if (transformChangesPicture(occurrence.transform)
      || transformChangesPicture(authored?.transform)
      || authoredOpacityChangesPicture) {
      throw new CanonicalCompositionProjectionError(
        'unsupported_placement',
        'Shot opacity and transforms are not supported yet. Remove them from the shot placement to render this timeline.',
        occurrence.occurrenceId,
      );
    }
    const identity = identityForOccurrence(occurrence);
    occurrenceIdentities.set(occurrence.occurrenceId, identity);
    const timeline = childTimeline(occurrence);
    // Clip bounds must use the same declarations as output, including rendering child statuses.
    const contentDurationMs = renderingContentExtentMs(timeline, occurrence.status, {
      tracks: authoredBaseConfig?.tracks ?? [], meta: mergedMeta,
    });
    const effectiveDurationMs = timelineOccurrenceEffectiveDurationMs(
      occurrence,
      authoredOccurrences,
      contentDurationMs,
    );
    const effectiveOccurrence = { ...occurrence, durationMs: effectiveDurationMs };
    const rawClips = Array.isArray(timeline.clips) ? timeline.clips : [];
    const childTracks = Array.isArray(timeline.tracks) ? timeline.tracks : [];
    const childTrackIds = new Set(childTracks.map((track) => text(record(track)?.id)));
    const audioTrackIds = new Set([
      ...childTracks.filter((track) => record(track)?.kind === 'audio')
        .flatMap((track) => text(record(track)?.id) ?? []),
      ...(authoredBaseConfig?.tracks ?? []).filter((track) => track.kind === 'audio' && !childTrackIds.has(track.id))
        .map((track) => track.id),
    ]);
    if (rawClips.length === 0) {
      throw new CanonicalCompositionProjectionError(
        'blank_child_output',
        `Canonical occurrence ${occurrence.occurrenceId} has a blank child output`,
        occurrence.occurrenceId,
      );
    }
    rawClips.forEach((rawClip, index) => {
      const clip = record(rawClip);
      if (clip) {
        const projected = projectClip(
          clip,
          effectiveOccurrence,
          index,
          clipIdentities,
          authoredBaseConfig?.tracks ?? [],
          registry,
          options.clampToOccurrenceDuration !== false,
          occurrence.durationMs,
          audioTrackIds,
        );
        if (projected) {
          if (Array.isArray(timeline.effects) && timeline.effects.length > 0) {
            const local = Array.isArray(projected.effects) ? projected.effects : [];
            projected.effects = [...local, ...timeline.effects] as TimelineClip['effects'];
            projected.app = {...projected.app, canonicalEffects: {localCount: local.length, timeline: timeline.effects}};
          }
          clips.push(projected);
        }
      }
    });
    if (!rawClips.some((rawClip) => record(rawClip))) {
      throw new CanonicalCompositionProjectionError(
        'blank_child_output',
        `Canonical occurrence ${occurrence.occurrenceId} has no renderable child clips`,
        occurrence.occurrenceId,
      );
    }
  }

  // Legacy parent shot clips are replaced by the immutable child projection;
  // every other parent clip remains part of the authored/editor timeline.
  const parentClips = (authoredBaseConfig?.clips ?? []).filter((clip) => clip.clipType !== 'shot');
  // `baseConfig` is already resolved, but projected child clips are created
  // from the persisted canonical graph after that resolution step. Attach the
  // corresponding resolved registry entry here so the renderer can consume
  // the projection directly. Without this, the asset exists in `registry`
  // while `VisualClip` still sees an assetless clip and renders its loud
  // missing-asset placeholder.
  const projectedClips = [...parentClips, ...clips].map((clip) => {
    const occurrenceId = clipIdentities.get(clip.id)?.occurrenceId;
    const asset = clip.asset && occurrenceId
      ? assetAliases.get(`${occurrenceId}\u0000${clip.asset}`) ?? clip.asset
      : clip.asset;
    // Runtime authoring calls still-image clips `image`; the browser's native
    // still-image renderer and export contract call them `hold`. Normalize the
    // read model only, retaining the canonical document and its clip identity.
    const clipType = clip.clipType === 'image' ? 'hold' : clip.clipType;
    const hold = clip.clipType === 'image' && clip.hold === undefined
      && typeof clip.from === 'number' && Number.isFinite(clip.from)
      && typeof clip.to === 'number' && Number.isFinite(clip.to) && clip.to > clip.from
      ? clip.to - clip.from
      : clip.hold;
    return { ...clip, clipType, ...(hold !== undefined ? { hold } : {}), ...(asset ? { asset } : {}), assetEntry: asset ? registry[asset] : undefined };
  });
  if (!authoredBaseConfig?.output?.resolution && projectedClips.some(clip => clip.asset && projectedTracks.find(track => track.id === clip.track)?.kind !== 'audio')) {
    throw new CanonicalCompositionProjectionError('unsupported_placement', 'Parent timeline property output.resolution is required for visual media');
  }
  const output = authoredBaseConfig?.output ?? { resolution: '1920x1080', fps: 30, file: `timeline-${composition.parentDocumentId}.mp4` };
  const baseApp = record(authoredBaseConfig?.app) ?? {};
  const configBase: ResolvedTimelineConfig = {
    ...(authoredBaseConfig ? cloneTimelineExtras(authoredBaseConfig) : {}),
    ...(mergedMeta === undefined ? {} : {meta: mergedMeta}),
    output,
    tracks: projectedTracks,
    clips: projectedClips,
    registry,
    ...(authoredBaseConfig?.effects ? {effects: authoredBaseConfig.effects} : {}),
    ...(authoredBaseConfig?.theme ? { theme: authoredBaseConfig.theme } : {}),
    ...(authoredBaseConfig?.theme_overrides ? { theme_overrides: authoredBaseConfig.theme_overrides } : {}),
    ...(authoredBaseConfig?.generation_defaults ? { generation_defaults: authoredBaseConfig.generation_defaults } : {}),
    app: {
      ...baseApp,
      canonicalComposition: {
        projectId: composition.projectId,
        parentDocumentId: composition.parentDocumentId,
        headRevisionId: composition.headRevisionId,
        occurrenceIds: authoredOccurrences.map((occurrence) => occurrence.occurrenceId),
        warnings,
      },
    },
  };
  const visualSeamReport = analyzeVisualSeams(configBase, { enforceIntent: true });
  const baseVisualSeamContract = record(baseApp.visualSeamContract) ?? {};
  const config: ResolvedTimelineConfig = {
    ...configBase,
    app: {
      ...(configBase.app ?? {}),
      visualSeamContract: {
        ...baseVisualSeamContract,
        version: visualSeamReport.version,
        mode: 'enforced',
        report: visualSeamReport,
      },
    },
  };

  return Object.freeze({
    config,
    warnings: Object.freeze(warnings),
    placementFindings: Object.freeze(placementFindings),
    clipIdentities,
    occurrenceIdentities,
  });
}

export function canonicalOccurrenceKey(occurrence: Pick<CanonicalShotOccurrence, 'occurrenceId'>): string {
  return occurrence.occurrenceId;
}

export function managedOutputIdentityForOccurrence(
  output: JsonObject,
): { occurrenceId?: string; outputIdentity?: string } {
  const provenance = record(output.provenance);
  const metadata = record(output.metadata);
  const params = record(output.params);
  const occurrenceId = text(output.occurrence_id)
    ?? text(provenance?.occurrence_id)
    ?? text(metadata?.occurrence_id)
    ?? text(params?.occurrence_id);
  const outputIdentity = text(output.output_identity)
    ?? text(provenance?.output_identity)
    ?? text(metadata?.output_identity)
    ?? text(params?.output_identity);
  return { occurrenceId, outputIdentity };
}

export function managedOutputMatchesOccurrence(
  output: JsonObject,
  occurrence: Pick<CanonicalShotOccurrence, 'occurrenceId' | 'outputIdentity'>,
): boolean {
  const identity = managedOutputIdentityForOccurrence(output);
  return identity.occurrenceId === occurrence.occurrenceId
    || identity.outputIdentity === occurrence.outputIdentity;
}
