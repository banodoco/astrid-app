import { useCallback, useRef, useState } from 'react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import { useTimelineSync } from '@/tools/video-editor/hooks/useTimelineSync.ts';
import { useFocusedPreviewHandle } from '@/tools/video-editor/hooks/useFocusedPreviewHandle.ts';
import { PANEL_PREVIEW_MAIN } from '@/tools/video-editor/runtime/panelSlotRegistry.ts';
import type { TimelineCanvasHandle } from '@/tools/video-editor/types/timeline-canvas.ts';
import { CENTISECOND_TIME_OPTIONS, formatTime } from '@/shared/lib/timeFormatting';

export interface UseTimelinePlaybackResult {
  currentTime: number;
  setCurrentTime: React.Dispatch<React.SetStateAction<number>>;
  timelineRef: React.RefObject<TimelineCanvasHandle>;
  timelineWrapperRef: React.RefObject<HTMLDivElement>;
  /**
   * The panel whole-player commands address (Plan 24 `LW-2`). The player
   * handles themselves live in the App-local panel registry, not in the store,
   * so two live players never share one `previewRef`.
   */
  focusedPanelId: string | null;
  onPreviewTimeUpdate: (time: number) => void;
  onCursorDrag: (time: number) => void;
  onClickTimeArea: (time: number) => undefined;
  formatTime: (time: number) => string;
}

/**
 * The App-local playback synchroniser.
 *
 * `resolvePreviewHandle` is read at every seek, so timeline scrubbing reaches
 * whichever player currently holds focus (Plan 24 `RS1.5`). The hook itself
 * runs above the shell-owned panel registry, so it must never capture a player
 * ref: a ref captured here would always be the empty placeholder.
 */
export function useTimelinePlayback({ resolvePreviewHandle }: {
  resolvePreviewHandle: () => PreviewHandle | null;
}): UseTimelinePlaybackResult {
  const timelineRef = useRef<TimelineCanvasHandle>(null);
  const timelineWrapperRef = useRef<HTMLDivElement>(null);
  const isSyncingFromPreview = useRef(false);
  const isSyncingFromTimeline = useRef(false);

  const focused = useFocusedPreviewHandle();
  const focusedPanelId = focused?.panelId ?? PANEL_PREVIEW_MAIN;

  const [currentTime, setCurrentTime] = useState(0);

  const { onPreviewTimeUpdate, onCursorDrag, onClickTimeArea } = useTimelineSync({
    timelineRef,
    resolvePreviewHandle,
    setCurrentTime,
    isSyncingFromPreview,
    isSyncingFromTimeline,
  });

  const formatPlaybackTime = useCallback(
    (time: number) => formatTime(time, CENTISECOND_TIME_OPTIONS),
    [],
  );

  return {
    currentTime,
    setCurrentTime,
    timelineRef,
    timelineWrapperRef,
    focusedPanelId,
    onCursorDrag,
    onClickTimeArea,
    onPreviewTimeUpdate,
    formatTime: formatPlaybackTime,
  };
}
