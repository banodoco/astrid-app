/**
 * useJoinClips - Handles adding videos to the join clips queue
 *
 * Manages state and handlers for adding the current video to the pending
 * join clips document and navigating to the join-clips tool.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { normalizeAndPresentError } from '@/shared/lib/errorHandling/runtimeError';
import {
  appendPendingJoinClip,
  type PendingJoinClipEntry,
} from '@/shared/lib/joinClips/pendingQueue';
import { notifyJoinClipsIntent } from '@/shared/lib/joinClips/intentStore';
import { generateUUID } from '@/shared/lib/taskCreation';
import { TOOL_ROUTES } from '@/shared/lib/tooling/toolRoutes';
import { GenerationRow } from '@/domains/generation/types';

interface UseJoinClipsProps {
  media: GenerationRow;
  isVideo: boolean;
  selectedProjectId: string | null;
}

interface UseJoinClipsReturn {
  isAddingToJoin: boolean;
  addToJoinSuccess: boolean;
  handleAddToJoin: () => void;
  handleGoToJoin: () => void;
}

export function useJoinClips({
  media,
  isVideo,
  selectedProjectId,
}: UseJoinClipsProps): UseJoinClipsReturn {
  const [isAddingToJoin, setIsAddingToJoin] = useState(false);
  const [addToJoinSuccess, setAddToJoinSuccess] = useState(false);
  const navigate = useNavigate();
  const request = useRef(0);
  useEffect(() => {
    request.current++;
    setIsAddingToJoin(false);
    setAddToJoinSuccess(false);
    return () => { request.current++; };
  }, [media?.id, selectedProjectId]);

  const handleAddToJoin = useCallback(async () => {
    if (!media || !isVideo || !selectedProjectId) {
      return;
    }

    const requestId = ++request.current;
    setIsAddingToJoin(true);
    setAddToJoinSuccess(false);
    try {
      // Get the video URL from the media object
      // For videos, 'location' is the primary storage field
      // 'url' is not a declared field on GenerationRow but may exist at runtime from raw DB data
      const mediaRecord = media as unknown as Record<string, unknown>;
      const videoUrl = media.location || (mediaRecord.url as string | undefined) || media.imageUrl;
      const thumbnailUrl = media.thumbUrl;

      if (!videoUrl) {
        normalizeAndPresentError(new Error('No video URL found on media object'), {
          context: 'useJoinClips',
          showToast: false,
          logData: { mediaId: media.id, isVideo },
        });
        setIsAddingToJoin(false);
        return;
      }

      const newClip: PendingJoinClipEntry = {
        entryId: generateUUID(),
        videoUrl,
        thumbnailUrl: thumbnailUrl ?? undefined,
        generationId: media.id,
        timestamp: Date.now(),
        projectId: selectedProjectId,
      };
      // Only a successful Runtime write may signal the document changed.
      const scope = await appendPendingJoinClip(newClip);
      if (scope.projectId !== selectedProjectId) throw new Error('Pending join clip acknowledgement belongs to another project');
      notifyJoinClipsIntent(scope);
      if (request.current !== requestId) return;
      setAddToJoinSuccess(true);
      setTimeout(() => {
        if (request.current === requestId) setAddToJoinSuccess(false);
      }, 2000);
    } catch (error) {
      if (request.current === requestId) normalizeAndPresentError(error, { context: 'useJoinClips', showToast: false });
    } finally {
      if (request.current === requestId) setIsAddingToJoin(false);
    }
  }, [media, isVideo, selectedProjectId]);

  const handleGoToJoin = useCallback(() => {
    navigate(TOOL_ROUTES.JOIN_CLIPS);
  }, [navigate]);

  return {
    isAddingToJoin,
    addToJoinSuccess,
    handleAddToJoin,
    handleGoToJoin,
  };
}
