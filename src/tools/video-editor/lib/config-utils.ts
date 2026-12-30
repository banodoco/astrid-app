import type {
  AssetRegistry,
  AssetRegistryEntry,
  ResolvedAssetRegistryEntry,
  ResolvedTimelineConfig,
  TimelineClip,
  TimelineConfig,
} from '@/tools/video-editor/types/index.ts';
import {
  getConfigSignature,
  getStableConfigSignature,
  type StableTimelineAssetRegistryInput,
  type StableTimelineConfigSignatureInput,
  type TimelineConfigSignatureInput,
} from '@/sdk/video/timeline/configSignature.ts';
import {
  getCanonicalClipPlaybackRate,
  getConfigTimelineClipDuration,
  getConfigTimelineClipSourceDuration,
} from './timeline-domain.ts';
import { resolveClipAssetPending } from './asset-registry.ts';
import { secondsToFrames } from './time-grid.ts';

// Frame math is owned by `lib/time-grid.ts`; re-exported here because the
// composition layer historically imports it from config-utils.
export { secondsToFrames };

export const parseResolution = (resolution: string): { width: number; height: number } => {
  const [width, height] = resolution.toLowerCase().split('x');
  return {
    width: Number(width),
    height: Number(height),
  };
};

export const getClipSourceDuration = (clip: TimelineClip): number => {
  return getConfigTimelineClipSourceDuration(clip);
};

export const getClipTimelineDuration = (clip: TimelineClip): number => {
  return getConfigTimelineClipDuration(clip);
};

export const getSanitizedMediaTrimProps = (
  clip: Pick<TimelineClip, 'from' | 'to' | 'hold' | 'speed'>,
  fps: number,
): { trimBefore: number; trimAfter?: number } => {
  const trimBeforeSeconds = typeof clip.from === 'number' && Number.isFinite(clip.from)
    ? Math.max(0, clip.from)
    : 0;
  const trimAfterSeconds = typeof clip.to === 'number' && Number.isFinite(clip.to) && clip.to > trimBeforeSeconds
    ? clip.to
    : undefined;

  const trimBefore = secondsToFrames(trimBeforeSeconds, fps);
  if (trimAfterSeconds === undefined) return { trimBefore };
  const trimAfter = secondsToFrames(trimAfterSeconds, fps);
  const speed = getCanonicalClipPlaybackRate(clip.speed);
  const sourceDuration = trimAfterSeconds - trimBeforeSeconds;
  const frameCount = Math.max(1, secondsToFrames((clip.hold ?? sourceDuration) / speed, fps));
  const lastSample = (frameCount - 1) * speed;
  // Fractional frames keep slow motion on its exact source interval. A
  // coarse trim can otherwise shift or even drop a valid last sample.
  if (speed < 1 || trimAfter <= trimBefore
    || (lastSample >= trimAfter - trimBefore && lastSample < sourceDuration * fps)) {
    return { trimBefore: trimBeforeSeconds * fps, trimAfter: trimAfterSeconds * fps };
  }
  return { trimBefore, trimAfter };
};

export const getSanitizedPlaybackRate = (speed: TimelineClip['speed']): number => {
  return getCanonicalClipPlaybackRate(speed);
};

export const getSanitizedVolume = (volume: number | undefined, fallback = 1): number => {
  return typeof volume === 'number' && Number.isFinite(volume)
    ? Math.max(0, volume)
    : fallback;
};

export const getSanitizedAssetFile = (file: string | undefined): string | null => {
  return typeof file === 'string' && file.trim().length > 0 ? file.trim() : null;
};

export const getSanitizedMediaSrc = (src: string | undefined): string | null => {
  if (typeof src !== 'string') {
    return null;
  }

  const trimmed = src.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (/^(?:https?:\/\/|\/)/.test(trimmed)) {
    try {
      const url = new URL(trimmed, 'http://localhost');
      if (url.pathname.endsWith('/')) {
        return null;
      }
    } catch {
      return null;
    }
  }

  return trimmed;
};

export const getClipDurationInFrames = (clip: TimelineClip, fps: number): number => {
  // Final frame rounding is owned by the shared timeline-composition
  // renderer: round visible seconds once, after applying speed once.
  return Math.max(1, secondsToFrames(getClipTimelineDuration(clip), fps));
};

export const getTimelineDurationInFrames = (config: ResolvedTimelineConfig, fps: number): number => {
  return Math.max(
    1,
    ...config.clips.map((clip) => secondsToFrames(clip.at, fps) + getClipDurationInFrames(clip, fps)),
  );
};

export const getEffectValue = (
  effects: TimelineClip['effects'],
  name: 'fade_in' | 'fade_out',
): number | null => {
  if (!effects) {
    return null;
  }

  if (!Array.isArray(effects)) {
    return typeof effects[name] === 'number' ? effects[name] : null;
  }

  for (const effect of effects) {
    if (typeof effect[name] === 'number') {
      return effect[name] ?? null;
    }
  }

  return null;
};

export {
  getConfigSignature,
  getStableConfigSignature,
};

export type {
  StableTimelineAssetRegistryInput,
  StableTimelineConfigSignatureInput,
  TimelineConfigSignatureInput,
};

export type UrlResolver = (
  file: string,
  entry?: AssetRegistryEntry,
  assetId?: string,
) => string | Promise<string>;

export const isRemoteUrl = (url: string): boolean => /^https?:\/\//.test(url);

/** Resolve per-clip card overrides without persisting browser URLs in the timeline. */
const resolveEndSpanningCardParams = (
  clip: TimelineClip,
  registry: Record<string, ResolvedAssetRegistryEntry>,
): TimelineClip['params'] => {
  if (clip.clipType !== 'end-spanning-layer' && clip.elementRef?.id !== 'end-spanning-layer') return clip.params;
  const params = clip.params;
  const overrides = params?.cardAssets;
  if (overrides === undefined) return params;
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
    throw new Error('end-spanning-layer cardAssets must be an object');
  }
  const urls: Record<string, string> = {};
  for (const [card, assetId] of Object.entries(overrides)) {
    if (!/^card[0-5]$/.test(card) || typeof assetId !== 'string' || !assetId.trim()) {
      throw new Error('end-spanning-layer cardAssets requires card0–card5 registry keys');
    }
    const src = registry[assetId]?.src;
    if (!src) throw new Error(`end-spanning-layer card '${card}' references unresolved asset '${assetId}'`);
    urls[card] = src;
  }
  const staged = params?.__astridAssets;
  return {
    ...params,
    __astridAssets: {
      ...(staged && typeof staged === 'object' && !Array.isArray(staged) ? staged : {}),
      ...urls,
    },
  };
};

export const resolveTimelineConfig = async (
  config: TimelineConfig,
  registry: AssetRegistry,
  resolveUrl: UrlResolver,
): Promise<ResolvedTimelineConfig> => {
  const resolvedRegistry: Record<string, ResolvedAssetRegistryEntry> = {};

  await Promise.all(
    Object.entries(registry.assets ?? {}).map(async ([assetId, entry]) => {
      const sanitizedFile = getSanitizedAssetFile(entry.file);
      // Managed media identity is canonical. A file locator is retained for
      // compatibility, but must not win when both fields are present.
      const resolutionToken = getSanitizedAssetFile(entry.media_id) ?? sanitizedFile;
      if (!resolutionToken) {
        console.warn(`Asset '${assetId}' has no file path or media identity - skipping`);
        return;
      }

      let resolvedSrc: string;
      try {
        // A managed identity is authoritative even when a stale/foreign URL
        // remains as a compatibility locator; only URL-only entries bypass
        // the resolver.
        resolvedSrc = isRemoteUrl(resolutionToken) && !entry.media_id
          ? resolutionToken
          : await resolveUrl(resolutionToken, entry, assetId);
      } catch (error) {
        console.warn(`Asset '${assetId}' failed to resolve URL - skipping`, error);
        return;
      }

      const sanitizedSrc = getSanitizedMediaSrc(resolvedSrc);
      if (!sanitizedSrc) {
        console.warn(`Asset '${assetId}' resolved to an invalid media URL - skipping`, {
          file: resolutionToken,
          src: resolvedSrc,
        });
        return;
      }

      resolvedRegistry[assetId] = {
        ...entry,
        ...(sanitizedFile ? { file: sanitizedFile } : {}),
        src: sanitizedSrc,
      };
    }),
  );

  const clips = config.clips.map((authoredClip) => {
    const params = resolveEndSpanningCardParams(authoredClip, resolvedRegistry);
    const clip = params === authoredClip.params ? authoredClip : { ...authoredClip, params };
    if (!clip.asset) {
      return {
        ...clip,
        assetEntry: undefined,
      };
    }

    const assetEntry = resolvedRegistry[clip.asset];
    const pending = resolveClipAssetPending(clip.asset, resolvedRegistry, registry.assets);
    // A registered reference whose playback URL has not resolved yet is a load
    // state and says so through `assetPending`; only a reference that cannot be
    // resolved at all is reported as missing.
    if (!assetEntry && !pending.assetPending) {
      console.warn(`Clip '${clip.id}' references missing asset '${clip.asset}' - skipping`);
    }

    return {
      ...clip,
      assetEntry,
      ...pending,
    };
  });

  return {
    ...config,
    output: { ...config.output },
    tracks: config.tracks ?? [],
    clips,
    registry: resolvedRegistry,
    ...(config.theme !== undefined ? { theme: config.theme } : {}),
    ...(config.theme_overrides !== undefined ? { theme_overrides: config.theme_overrides } : {}),
    ...(config.generation_defaults !== undefined ? { generation_defaults: config.generation_defaults } : {}),
  };
};
