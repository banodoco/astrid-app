import { useCallback, useRef } from 'react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import type { TimelineCanvasHandle } from '@/tools/video-editor/types/timeline-canvas.ts';

interface UseTimelineSyncOptions {
  timelineRef: React.RefObject<TimelineCanvasHandle>;
  /**
   * Resolves the focused panel's player handle at call time (Plan 24 `RS1.5`).
   *
   * The synchroniser runs above the shell-owned panel registry, so it cannot
   * read the registry through React context; a captured ref would be the empty
   * placeholder every time. The surface that owns the focused player publishes
   * a resolver, and each seek reads it here so a click or drag always reaches
   * the mounted player — and never a sibling that is not the target.
   */
  resolvePreviewHandle: () => PreviewHandle | null;
  setCurrentTime: React.Dispatch<React.SetStateAction<number>>;
  isSyncingFromPreview: React.MutableRefObject<boolean>;
  isSyncingFromTimeline: React.MutableRefObject<boolean>;
  /**
   * The panel whose frames drive the playhead: demonstrated focus, or the
   * shell's declared playable panel before any interaction (Plan 24 `R1.13`).
   * A frame update from any other live player is ignored, so two players never
   * fight over the one timeline clock.
   */
  targetPanelId: string | null;
}

export function useTimelineSync({
  timelineRef,
  resolvePreviewHandle,
  targetPanelId,
  setCurrentTime,
  isSyncingFromPreview,
  isSyncingFromTimeline,
}: UseTimelineSyncOptions) {
  const lastTimeUpdateRef = useRef(0);

  const onPreviewTimeUpdate = useCallback((panelId: string, time: number) => {
    // Only the target player drives the shared timeline playhead (RS1.7); with
    // no interaction yet that is the shell's declared playable panel (R1.13).
    if (panelId !== targetPanelId) {
      return;
    }
    if (isSyncingFromTimeline.current) {
      return;
    }

    timelineRef.current?.setTime(time);

    const now = performance.now();
    if (now - lastTimeUpdateRef.current > 250) {
      lastTimeUpdateRef.current = now;
      isSyncingFromPreview.current = true;
      setCurrentTime(time);
      requestAnimationFrame(() => {
        isSyncingFromPreview.current = false;
      });
    }
  }, [targetPanelId, isSyncingFromPreview, isSyncingFromTimeline, setCurrentTime, timelineRef]);

  const onCursorDrag = useCallback((time: number) => {
    if (isSyncingFromPreview.current) {
      return;
    }

    isSyncingFromTimeline.current = true;
    resolvePreviewHandle()?.seek(time);
    setCurrentTime(time);
    requestAnimationFrame(() => {
      isSyncingFromTimeline.current = false;
    });
  }, [isSyncingFromPreview, isSyncingFromTimeline, resolvePreviewHandle, setCurrentTime]);

  const onClickTimeArea = useCallback((time: number) => {
    resolvePreviewHandle()?.seek(time);
    setCurrentTime(time);
    return undefined;
  }, [resolvePreviewHandle, setCurrentTime]);

  return { onPreviewTimeUpdate, onCursorDrag, onClickTimeArea };
}
