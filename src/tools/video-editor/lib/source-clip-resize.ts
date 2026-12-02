import type { ResizeDir, ResizeRange } from './resize-math.ts';
import type { ClipMeta, TimelineData } from './timeline-data.ts';
import { getCanonicalClipPlaybackRate } from './timeline-domain.ts';
import { secondsToFrames } from './time-grid.ts';
import type { TimelineAction } from '../types/timeline-canvas.ts';

export interface ClipRetimeMode {
  clipId: string;
  minimumDuration: number;
  maximumSpeed: number;
}

export interface SourceClipTiming {
  from: number;
  to: number;
  playableDuration: number;
  speed: number;
  duration?: number;
  isVideo: boolean;
  hasHold: boolean;
  hasOverhang: boolean;
}

export function getSourceClipTiming(data: TimelineData | null, action: TimelineAction): SourceClipTiming | undefined {
  const clip = data?.meta?.[action.id];
  if (!data || !clip || !clip.asset || !['media', 'video', 'audio'].includes(clip.clipType ?? 'media')) {
    return undefined;
  }
  const resolvedAsset = data.resolvedConfig?.registry?.[clip.asset];
  const registryAsset = data.registry?.assets?.[clip.asset];
  const asset = resolvedAsset ?? registryAsset;
  const mime = asset?.type?.toLowerCase() ?? '';
  const file = asset?.file ?? '';
  if (mime.startsWith('image') || /\.(png|jpe?g|gif|webp|avif|bmp)(?:[?#]|$)/i.test(file)) return undefined;

  const isVideo = clip.clipType === 'video' || mime.startsWith('video')
    || /\.(mp4|mov|webm|m4v|mkv)(?:[?#]|$)/i.test(file);
  const isAudio = clip.clipType === 'audio' || mime.startsWith('audio')
    || data.tracks?.some((track) => track.id === clip.track && track.kind === 'audio');
  const hold = typeof clip.hold === 'number' ? clip.hold : undefined;
  const hasHold = hold !== undefined;
  if (hasHold && !isVideo && !isAudio) return undefined;

  const speed = getCanonicalClipPlaybackRate(clip.speed);
  const from = Math.max(0, clip.from ?? 0);
  const assetDuration = resolvedAsset?.duration ?? registryAsset?.duration;
  const duration = typeof assetDuration === 'number' && Number.isFinite(assetDuration) && assetDuration > 0
    ? assetDuration : undefined;
  const implicitOut = from + (action.end - action.start) * speed;
  const authoredOut = clip.to ?? implicitOut;
  if (!Number.isFinite(from) || !Number.isFinite(authoredOut)) return undefined;
  const to = Math.min(authoredOut, duration ?? Infinity);
  if (to <= from) return undefined;
  const sourceDuration = to - from;
  const intendedDuration = hold ?? (clip.to === undefined ? sourceDuration : authoredOut - from);
  const playableDuration = Math.min(intendedDuration, sourceDuration);
  if (!Number.isFinite(playableDuration) || playableDuration <= 0) return undefined;
  const hasOverhang = intendedDuration - sourceDuration >= speed / (2 * data.output.fps);
  return { from, to, playableDuration, speed, duration, isVideo, hasHold, hasOverhang };
}

export function canRetimeClip(data: TimelineData | null, action: TimelineAction): boolean {
  return getSourceClipTiming(data, action)?.isVideo === true;
}

export function sourceEdgeLimit(source: SourceClipTiming, range: ResizeRange, edge: ResizeDir): number | undefined {
  if (edge === 'left') {
    // Keep the intended source in-point, or require enough room to repair a
    // legacy clip whose timeline placement already runs out past source out.
    const minStart = range.start - source.from / source.speed;
    return source.hasOverhang ? Math.max(minStart, range.end - source.to / source.speed) : minStart;
  }
  return source.duration === undefined ? undefined : range.start + (source.duration - source.from) / source.speed;
}

export function sourceResizePatch(
  source: SourceClipTiming,
  range: ResizeRange,
  initialStart: number,
  edge: ResizeDir,
  fps: number,
  retime?: ClipRetimeMode,
): Partial<ClipMeta> {
  const duration = range.end - range.start;
  if (retime) {
    const window = source.playableDuration;
    const atEntryLength = secondsToFrames(duration, fps) === secondsToFrames(window / retime.maximumSpeed, fps);
    return {
      from: source.from,
      to: source.to,
      speed: atEntryLength ? retime.maximumSpeed : Math.min(retime.maximumSpeed, window / duration),
      ...(source.hasHold ? { hold: window } : {}),
    };
  }
  const sourceDuration = duration * source.speed;
  const requestedFrom = source.from + (range.start - initialStart) * source.speed;
  const from = edge === 'left'
    ? Math.max(0, source.hasOverhang ? Math.min(requestedFrom, source.to - sourceDuration) : requestedFrom)
    : source.from;
  const to = edge === 'right' ? Math.min(source.duration ?? Infinity, source.from + sourceDuration) : source.to;
  return {
    from,
    to,
    ...(source.hasHold ? { hold: Math.min(sourceDuration, to - from) } : {}),
  };
}
