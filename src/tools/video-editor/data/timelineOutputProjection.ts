import { timelineStatusProblem } from '@/tools/video-editor/types/index.ts';
import { buildTimelineStatusRegistry } from './timelineStatusRegistry.ts';
import type {
  ResolvedTimelineClip,
  ResolvedTimelineConfig,
  TimelineClip,
  TrackDefinition,
  TimelineStatus,
} from '@/tools/video-editor/types/index.ts';

type JsonObject = Record<string, unknown>;
type StatusRegistry = ReturnType<typeof buildTimelineStatusRegistry>;
const builtinRegistry = buildTimelineStatusRegistry();

// Match Agent export: only built-ins and document meta.astrid.statuses grant
// rendering permission. A valid custom status without a document declaration
// (including one declared only by an installed pack) is non-rendering.
function rendersStatus(status: TimelineStatus, registry: StatusRegistry): boolean {
  return registry.get(status)?.renders ?? false;
}

export class InvalidTrackRoleError extends Error {
  readonly code = 'invalid_track_role' as const;
  readonly trackId?: string;

  constructor(message: string, trackId?: string) {
    super(message);
    this.name = 'InvalidTrackRoleError';
    this.trackId = trackId;
  }
}

type StatusRow = { id?: unknown; role?: unknown; status?: unknown };

function authoredStatus(row: StatusRow, kind: 'Track' | 'Clip'): TimelineStatus | undefined {
  const problem = timelineStatusProblem(row);
  if (problem) {
    const id = typeof row.id === 'string' ? row.id : undefined;
    const message = `${kind}${id ? ` ${id}` : ''}: ${problem.message}`;
    if (problem.key === 'role') throw new InvalidTrackRoleError(message, kind === 'Track' ? id : undefined);
    throw new Error(message);
  }
  return row.status as TimelineStatus | undefined;
}

export function trackStatus(track: StatusRow): TimelineStatus {
  return authoredStatus(track, 'Track') ?? 'output';
}

export function isOutputTrack(track: StatusRow, registry: StatusRegistry = builtinRegistry): boolean {
  return rendersStatus(trackStatus(track), registry);
}

/** Binary classification for existing display consumers. Reads only the status contract. */
export function trackRole(track: StatusRow, registry: StatusRegistry = builtinRegistry): 'output' | 'source' {
  return isOutputTrack(track, registry) ? 'output' : 'source';
}

function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function classifyTracks(tracks: readonly unknown[], registry: StatusRegistry): Map<string, boolean> {
  const output = new Map<string, boolean>();
  for (const track of tracks) {
    if (!isJsonObject(track)) continue;
    const renders = isOutputTrack(track, registry);
    if (typeof track.id === 'string') output.set(track.id, renders);
  }
  return output;
}

function isOutputClip(
  clip: StatusRow & { track?: unknown },
  tracks: ReadonlyMap<string, boolean>,
  registry: StatusRegistry,
): boolean {
  const status = authoredStatus(clip, 'Clip');
  if (status !== undefined) return rendersStatus(status, registry);
  const inherited = typeof clip.track === 'string' ? tracks.get(clip.track) : undefined;
  return inherited ?? rendersStatus('output', registry);
}

type RenderingLanes = Readonly<{byLane: ReadonlyMap<string, boolean>; registry: StatusRegistry}>;
const renderingLanes = new WeakMap<readonly unknown[], {meta: unknown; lanes: RenderingLanes}[]>();

/**
 * Whether export keeps this clip, resolved exactly as projectOutputTimelineConfig
 * does: the clip's own status, then its lane's, then output, against the
 * document registry. Consumers that must agree with export (seam coverage,
 * picture classification) call this instead of reading the lane's status alone.
 * Lane classification is memoized per tracks array; timelines are treated as immutable here.
 */
export function clipRenders(clip: StatusRow & { track?: unknown }, tracks: readonly unknown[], config: unknown): boolean {
  const meta = isJsonObject(config) ? config.meta : undefined;
  // The same lanes can appear under a different status declaration, so both
  // the lanes and the declaration they are read with identify the entry.
  const entries = renderingLanes.get(tracks) ?? [];
  let lanes = entries.find(entry => entry.meta === meta)?.lanes;
  if (!lanes) {
    const registry = buildTimelineStatusRegistry(meta);
    lanes = {byLane: classifyTracks(Array.isArray(tracks) ? tracks : [], registry), registry};
    renderingLanes.set(tracks, [...entries, {meta, lanes}]);
  }
  return isOutputClip(clip, lanes.byLane, lanes.registry);
}

export function outputTrackIds(timeline: unknown): ReadonlySet<string> {
  if (!isJsonObject(timeline) || !Array.isArray(timeline.tracks)) return new Set();
  const registry = buildTimelineStatusRegistry(timeline.meta);
  return new Set([...classifyTracks(timeline.tracks, registry)].filter(([, output]) => output).map(([id]) => id));
}

export function outputTimeline(timeline: unknown): JsonObject {
  if (!isJsonObject(timeline)) return {};
  const registry = buildTimelineStatusRegistry(timeline.meta);
  const tracks = classifyTracks(Array.isArray(timeline.tracks) ? timeline.tracks : [], registry);
  if (!Array.isArray(timeline.clips)) return { ...timeline };
  return {
    ...timeline,
    clips: timeline.clips.filter((clip) => !isJsonObject(clip) || isOutputClip(clip, tracks, registry)),
  };
}

export type OutputTimelineProjection = Readonly<{
  config: ResolvedTimelineConfig;
  excludedClipIds: readonly string[];
  hasOutputContent: boolean;
}>;

/**
 * Non-mutating output view used by browser rendering and managed payload
 * construction. Authored tracks remain present for inspection, but source
 * clips never reach render/timing/automation consumers.
 */
export function projectOutputTimelineConfig(
  config: ResolvedTimelineConfig,
): OutputTimelineProjection {
  const tracks = Array.isArray(config.tracks) ? config.tracks : [];
  const registry = buildTimelineStatusRegistry(config.meta);
  const outputTracks = classifyTracks(tracks, registry);
  const usedTracks = new Set<string>();
  const excludedClipIds: string[] = [];
  const clips: ResolvedTimelineClip[] = [];
  const sourceAssetIds = new Set<string>();
  const outputAssetIds = new Set<string>();
  for (const clip of config.clips) {
    if (!isOutputClip(clip, outputTracks, registry)) {
      excludedClipIds.push(clip.id);
      if (typeof clip.asset === 'string' && clip.asset.length > 0) sourceAssetIds.add(clip.asset);
      continue;
    }
    clips.push(clip);
    usedTracks.add(clip.track);
    if (typeof clip.asset === 'string' && clip.asset.length > 0) outputAssetIds.add(clip.asset);
  }
  const projectedRegistry = config.registry && typeof config.registry === 'object'
    ? Object.fromEntries(
      Object.entries(config.registry).filter(([assetId]) => !sourceAssetIds.has(assetId) || outputAssetIds.has(assetId)),
    )
    : config.registry;
  // Keep the preview's delivery identity when the export view changes nothing,
  // including its tracks. Empty non-rendering lanes still need to be removed.
  const projectedTracks = tracks.filter((track) => outputTracks.get(track.id) || usedTracks.has(track.id));
  const unchanged = excludedClipIds.length === 0 && projectedTracks.length === tracks.length;
  return Object.freeze({
    config: unchanged ? config : {
      ...config,
      // An explicit output clip still needs its authored lane for layout.
      tracks: projectedTracks,
      clips,
      registry: projectedRegistry,
    },
    excludedClipIds: Object.freeze(excludedClipIds),
    hasOutputContent: clips.length > 0,
  });
}

export function outputClipBelongsToTrack(
  clip: Pick<TimelineClip, 'track' | 'status'>,
  tracks: readonly TrackDefinition[],
  registry: StatusRegistry = builtinRegistry,
): boolean {
  return isOutputClip(clip, classifyTracks(tracks, registry), registry);
}
