import type { GenerationDropData } from '@/shared/lib/dnd/dragDrop.ts';
import { asRecord } from '@/shared/lib/jsonNarrowing.ts';
import type { AssetRegistryEntry } from '@/tools/video-editor/types/index.ts';

export type VideoDurationContract = {
  assetDurationSeconds: number | null;
  clipSpanSeconds: number | null;
};

export const DEFAULT_VISIBLE_CLIP_SPAN_SECONDS = 5;
export const EXTERNAL_DROP_VISIBLE_VIDEO_FALLBACK_SECONDS = DEFAULT_VISIBLE_CLIP_SPAN_SECONDS;

/**
 * The registry keeps asset duration separate from visible clip span:
 * duplicate-generation style callers preserve the source asset duration on the
 * new registry entry, while external-drop retains its existing five-second
 * visible fallback when media length stays unresolved.
 */

/** The flat duration keys a record may carry, in the order the gallery has always written them. */
function readRecordDurationSeconds(record: Record<string, unknown> | null): number | null {
  if (!record) {
    return null;
  }

  return readPositiveDurationSeconds(record.duration)
    ?? readPositiveDurationSeconds(record.duration_seconds)
    ?? readPositiveDurationSeconds(record.original_duration);
}

/**
 * The length an imported asset stored: the `params` record Runtime carries on the
 * generation first, then the older flat keys the payload itself may hold. A missing,
 * zero or unreadable length is unresolved, never a zero-second asset.
 */
function readStoredDurationSeconds(metadata: GenerationDropData['metadata']): number | null {
  const record = asRecord(metadata);
  if (!record) {
    return null;
  }

  return readRecordDurationSeconds(asRecord(record.params)) ?? readRecordDurationSeconds(record);
}

/** The media a gallery drag carries, from its stored type, its variant type, or the address it points at. */
function droppedGenerationKind(data: GenerationDropData): 'image' | 'video' | 'audio' | null {
  const contentType = typeof data.metadata?.content_type === 'string'
    ? data.metadata.content_type.toLowerCase()
    : '';

  if (contentType.startsWith('video/')) return 'video';
  if (contentType.startsWith('audio/')) return 'audio';
  if (data.variantType === 'video') return 'video';
  if (data.variantType === 'audio') return 'audio';
  if (/\.(mp4|mov|webm|m4v)$/i.test(data.imageUrl)) return 'video';
  if (/\.(wav|mp3|aac|m4a|ogg|flac)$/i.test(data.imageUrl)) return 'audio';

  return null;
}

/** Whether the dropped media's own length governs its visible clip span. */
function isTimedGenerationDrop(data: GenerationDropData): boolean {
  const kind = droppedGenerationKind(data);
  return kind === 'video' || kind === 'audio';
}

export function readPositiveDurationSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function getRegistryAssetDurationSeconds(assetEntry: AssetRegistryEntry | undefined): number | null {
  return readPositiveDurationSeconds(assetEntry?.duration);
}

export function getDuplicateGenerationDurationContract(
  assetEntry: AssetRegistryEntry | undefined,
): VideoDurationContract {
  return {
    assetDurationSeconds: getRegistryAssetDurationSeconds(assetEntry),
    clipSpanSeconds: null,
  };
}

export function getDroppedGenerationAssetDurationSeconds(data: GenerationDropData): number | null {
  return isTimedGenerationDrop(data) ? readStoredDurationSeconds(data.metadata) : null;
}

export function getDroppedGenerationDurationContract(data: GenerationDropData): VideoDurationContract {
  if (!isTimedGenerationDrop(data)) {
    return {
      assetDurationSeconds: null,
      clipSpanSeconds: DEFAULT_VISIBLE_CLIP_SPAN_SECONDS,
    };
  }

  const assetDurationSeconds = readStoredDurationSeconds(data.metadata);
  return {
    assetDurationSeconds,
    clipSpanSeconds: assetDurationSeconds ?? EXTERNAL_DROP_VISIBLE_VIDEO_FALLBACK_SECONDS,
  };
}

export function getDroppedGenerationClipSpanSeconds(data: GenerationDropData): number {
  return getDroppedGenerationDurationContract(data).clipSpanSeconds ?? EXTERNAL_DROP_VISIBLE_VIDEO_FALLBACK_SECONDS;
}

export function getFinalVideoDropDurationContract(
  assetDurationSeconds: number | null,
): VideoDurationContract {
  return {
    assetDurationSeconds,
    clipSpanSeconds: assetDurationSeconds ?? EXTERNAL_DROP_VISIBLE_VIDEO_FALLBACK_SECONDS,
  };
}

export function getFinalVideoReplacementDurationContract(
  assetDurationSeconds: number | null,
): VideoDurationContract {
  return {
    assetDurationSeconds,
    clipSpanSeconds: assetDurationSeconds,
  };
}
