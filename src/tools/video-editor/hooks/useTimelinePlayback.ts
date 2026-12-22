import { useCallback, useRef, useState } from 'react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import { useTimelineSync } from '@/tools/video-editor/hooks/useTimelineSync.ts';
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
  /**
   * A player's frame report (Plan 24 `RS1.7`): the panel the frames came from
   * and the time. Only the focused panel's frames move the shared playhead, so
   * every caller names the panel it speaks for — the shell passes the registry
   * panel it hosts, a standalone surface the panel it declares.
   */
  onPreviewTimeUpdate: (panelId: string, time: number) => void;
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
export function useTimelinePlayback({ resolvePreviewHandle, focusedPanelId, targetPanelId }: {
  resolvePreviewHandle: () => PreviewHandle | null;
  /**
   * Plan 24 `RS1.7` — the panel the artist is working in, owned by the store
   * and written by real interaction. `null` is a real state (nothing
   * demonstrated) and is what agent context reports, never a substituted
   * `preview:main`.
   */
  focusedPanelId: string | null;
  /**
   * Plan 24 `R1.13` — the panel the synchroniser and the transport actually
   * address: demonstrated focus, or the shell's declared playable panel before
   * any interaction.
   */
  targetPanelId: string | null;
}): UseTimelinePlaybackResult {
  const timelineRef = useRef<TimelineCanvasHandle>(null);
  const timelineWrapperRef = useRef<HTMLDivElement>(null);
  const isSyncingFromPreview = useRef(false);
  const isSyncingFromTimeline = useRef(false);


  const [currentTime, setCurrentTime] = useState(0);

  const { onPreviewTimeUpdate, onCursorDrag, onClickTimeArea } = useTimelineSync({
    timelineRef,
    resolvePreviewHandle,
    targetPanelId,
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
