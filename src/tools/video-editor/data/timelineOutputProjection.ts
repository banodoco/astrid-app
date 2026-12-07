import { timelineStatusProblem } from '@/tools/video-editor/types/index.ts';
import type {
  ResolvedTimelineClip,
  ResolvedTimelineConfig,
  TimelineClip,
  TrackDefinition,
  TimelineStatus,
} from '@/tools/video-editor/types/index.ts';

type JsonObject = Record<string, unknown>;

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

export function isOutputTrack(track: StatusRow): boolean {
  return trackStatus(track) === 'output';
}

/** Binary classification for existing display consumers. Reads only the status contract. */
export function trackRole(track: StatusRow): 'output' | 'source' {
  return isOutputTrack(track) ? 'output' : 'source';
}

function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function classifyTracks(tracks: readonly unknown[]): Map<string, boolean> {
  const output = new Map<string, boolean>();
  for (const track of tracks) {
    if (!isJsonObject(track)) continue;
    const renders = isOutputTrack(track);
    if (typeof track.id === 'string') output.set(track.id, renders);
  }
  return output;
}

function isOutputClip(clip: StatusRow & { track?: unknown }, tracks: ReadonlyMap<string, boolean>): boolean {
  const status = authoredStatus(clip, 'Clip');
  if (status !== undefined) return status === 'output';
  return typeof clip.track !== 'string' || (tracks.get(clip.track) ?? true);
}

export function outputTrackIds(timeline: unknown): ReadonlySet<string> {
  if (!isJsonObject(timeline) || !Array.isArray(timeline.tracks)) return new Set();
  return new Set([...classifyTracks(timeline.tracks)].filter(([, output]) => output).map(([id]) => id));
}

export function outputTimeline(timeline: unknown): JsonObject {
  if (!isJsonObject(timeline)) return {};
  const tracks = classifyTracks(Array.isArray(timeline.tracks) ? timeline.tracks : []);
  if (!Array.isArray(timeline.clips)) return { ...timeline };
  return {
    ...timeline,
    clips: timeline.clips.filter((clip) => !isJsonObject(clip) || isOutputClip(clip, tracks)),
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
  const outputTracks = classifyTracks(tracks);
  const usedTracks = new Set<string>();
  const excludedClipIds: string[] = [];
  const clips: ResolvedTimelineClip[] = [];
  const sourceAssetIds = new Set<string>();
  const outputAssetIds = new Set<string>();
  for (const clip of config.clips) {
    if (!isOutputClip(clip, outputTracks)) {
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
  return Object.freeze({
    config: {
      ...config,
      // An explicit output clip still needs its authored lane for layout.
      tracks: tracks.filter((track) => outputTracks.get(track.id) || usedTracks.has(track.id)),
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
): boolean {
  return isOutputClip(clip, classifyTracks(tracks));
}
