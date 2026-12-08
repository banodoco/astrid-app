import { normalizeAndPresentError } from '@/shared/lib/errorHandling/runtimeError';
import {
  acknowledgePendingJoinClips,
  isPendingJoinClipInScope,
  parsePendingJoinClips,
  readPendingJoinClipDocument,
  type PendingJoinClipEntry,
  type PendingJoinClipScope,
} from '@/shared/lib/joinClips/pendingQueue';
import { generateUUID } from '@/shared/lib/taskCreation';
import {
  operationFailure,
  operationSuccess,
  type OperationResult,
} from '@/shared/lib/operationResult';
import type { VideoClip } from '../clipTypes';
import { mediaCrossOrigin } from '@/shared/lib/media/mediaCrossOrigin';

const PENDING_CLIPS_TTL_MS = 5 * 60 * 1000;

/** Create a throwaway <video> to read duration from a URL. */
function getVideoDurationFromUrl(videoUrl: string): Promise<number> {
  return new Promise<number>(resolve => {
    const videoElement = document.createElement('video');
    videoElement.preload = 'metadata';
    videoElement.onloadedmetadata = () => resolve(videoElement.duration);
    videoElement.onerror = () => resolve(0);
    videoElement.crossOrigin = mediaCrossOrigin(videoUrl) ?? null;
    videoElement.src = videoUrl;
  });
}

/**
 * Prepares pending join clips from the actor-private Runtime document.
 * Returns deferred actions; nothing is consumed until a Runtime acknowledgement.
 * Placement is intentionally not resolved here because only the consumer has
 * the previous clip array needed to choose fill-vs-append.
 */
export type PendingClipAction = {
  type: 'deferred_insert';
  clip: VideoClip;
};

interface ConsumePendingJoinClipsOptions {
  projectId?: string | null;
  readVideoDuration?: (videoUrl: string) => Promise<number>;
}

async function toPendingClipActions(
  entries: PendingJoinClipEntry[],
  readVideoDuration: (videoUrl: string) => Promise<number>,
): Promise<PendingClipAction[]> {
  const actions: PendingClipAction[] = [];

  for (const { videoUrl, thumbnailUrl, generationId } of entries) {
    if (!videoUrl) continue;

    const durationSeconds = await readVideoDuration(videoUrl);

    const clip: VideoClip = {
      id: generateUUID(),
      url: videoUrl,
      posterUrl: thumbnailUrl,
      durationSeconds,
      loaded: false,
      playing: false,
      generationId,
    };

    actions.push({ type: 'deferred_insert', clip });
  }

  return actions;
}

export interface PendingJoinClipAcknowledgement {
  scope: PendingJoinClipScope;
  documentId: string;
  version: number;
  entryIds: readonly string[];
  acknowledge(): Promise<void>;
}

type PendingClipPreparation = OperationResult<PendingClipAction[]> & {
  acknowledgement?: PendingJoinClipAcknowledgement;
};

export async function tryConsumePendingJoinClips(
  options: ConsumePendingJoinClipsOptions = {},
): Promise<PendingClipPreparation> {
  const projectId = options.projectId ?? null;
  const readVideoDuration = options.readVideoDuration ?? getVideoDurationFromUrl;
  if (!projectId) return operationSuccess([]);

  try {
    const snapshot = await readPendingJoinClipDocument(projectId);
    const doc = snapshot.document;
    if (!doc) return operationSuccess([]);
    const parsedPendingClips = parsePendingJoinClips(doc.content);
    if (!parsedPendingClips) {
      normalizeAndPresentError(new Error('Invalid pending join clips payload'), {
        context: 'JoinClipsPage.pendingClipsInvalid',
        showToast: false,
        logData: { documentId: doc.document_id },
      });
      return operationFailure(new Error('Invalid pending join clips payload'), {
        policy: 'degrade',
        errorCode: 'pending_join_clips_invalid_payload',
        message: 'Invalid pending join clips payload',
        recoverable: true,
        cause: { documentId: doc.document_id },
      });
    }
    if (parsedPendingClips.invalidCount > 0) {
      normalizeAndPresentError(new Error('Dropped invalid pending join clip entries'), {
        context: 'JoinClipsPage.pendingClipsPartialRecovery',
        showToast: false,
        logData: {
          documentId: doc.document_id,
          totalEntries: parsedPendingClips.entries.length + parsedPendingClips.invalidCount,
          invalidEntries: parsedPendingClips.invalidCount,
        },
      });
    }
    const now = Date.now();
    const scoped = parsedPendingClips.entries.filter(clip => isPendingJoinClipInScope(clip, snapshot.scope));
    const recent = scoped.filter(clip => now - clip.timestamp < PENDING_CLIPS_TTL_MS);
    const prepared = await toPendingClipActions(recent, readVideoDuration);
    // Capture only the observed entries of this project and the exact document
    // version. Never clear a newer document or treat preparation as consumption.
    const entryIds = Object.freeze(scoped.map(entry => entry.entryId));
    return {
      ...operationSuccess(prepared, { ...(parsedPendingClips.invalidCount > 0 ? { policy: 'degrade' as const } : {}) }),
      acknowledgement: {
        scope: snapshot.scope, documentId: doc.document_id, version: doc.version, entryIds,
        acknowledge: () => acknowledgePendingJoinClips(snapshot, entryIds),
      },
    };
  } catch (error) {
    normalizeAndPresentError(error, { context: 'JoinClipsPage', showToast: false });
    return operationFailure(error, {
      policy: 'degrade',
      errorCode: 'pending_join_clips_read_failed',
      message: 'Failed to consume pending join clips',
      recoverable: true,
      cause: error,
    });
  }
}

/**
 * Apply pending clip actions to an existing clips array.
 * Resolves each deferred action by filling the first available empty slot,
 * or appending when no empty slots remain.
 */
export function applyPendingClipActions(
  prevClips: VideoClip[],
  actions: PendingClipAction[],
): VideoClip[] {
  let clips = [...prevClips];
  // Track which indices have been filled by previous actions in this batch
  const filledIndices = new Set<number>();

  for (const action of actions) {
    const emptyIndex = clips.findIndex(
      (clip, idx) => !clip.url && !filledIndices.has(idx),
    );

    if (emptyIndex !== -1) {
      clips = clips.map((clip, idx) =>
        idx === emptyIndex
          ? {
              ...clip,
              url: action.clip.url,
              posterUrl: action.clip.posterUrl,
              durationSeconds: action.clip.durationSeconds,
              loaded: false,
              playing: false,
              generationId: action.clip.generationId,
            }
          : clip,
      );
      filledIndices.add(emptyIndex);
    } else {
      clips = [...clips, action.clip];
    }
  }

  return clips;
}
