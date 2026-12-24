// @vitest-environment jsdom
import { renderHook, act } from '@testing-library/react';
import type { RefObject } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import type { TimelineCanvasHandle } from '@/tools/video-editor/types/timeline-canvas.ts';
import { useTimelineSync, type UseTimelineSyncOptions } from './useTimelineSync.ts';

/** The panel the artist is working in: production resolves it from the store (`RS1.5`/`RS1.7`). */
const FOCUSED_PANEL = 'preview:main';
/** A second live player beside it: its frames must never move the one shared clock. */
const SIBLING_PANEL = 'preview:side';

describe('useTimelineSync', () => {
  it('routes click and drag intent through the preview seek API while mirroring time', () => {
    const player = stubPlayer(0);
    const setCurrentTime = vi.fn();
    const timeline = stubTimeline();
    const options: UseTimelineSyncOptions = {
      timelineRef: timeline.ref,
      resolvePreviewHandle: () => player,
      targetPanelId: FOCUSED_PANEL,
      setCurrentTime,
      isSyncingFromPreview: timeline.fromPreview,
      isSyncingFromTimeline: timeline.fromTimeline,
    };
    const { result } = renderHook(() => useTimelineSync(options));

    // Mounting already re-baselines the clock to this player's own 0 s (R1.17); the gestures are the subject here.
    setCurrentTime.mockClear();

    act(() => {
      result.current.onCursorDrag(1.25);
      result.current.onClickTimeArea(2.5);
    });
    expect(player.seek).toHaveBeenNthCalledWith(1, 1.25);
    expect(player.seek).toHaveBeenNthCalledWith(2, 2.5);
    expect(setCurrentTime).toHaveBeenNthCalledWith(1, 1.25);
    expect(setCurrentTime).toHaveBeenNthCalledWith(2, 2.5);
    // The synchroniser moves the playhead; starting or stopping a player is never its business.
    expect(player.play).not.toHaveBeenCalled();
    expect(player.pause).not.toHaveBeenCalled();
  });

  it('takes the clock from the focused panel\'s frame reports, throttles the timecode, and discards a sibling\'s', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const timeline = stubTimeline();
    const setCurrentTime = vi.fn();
    const { result } = renderHook(() => useTimelineSync({
      timelineRef: timeline.ref,
      resolvePreviewHandle: () => null,
      targetPanelId: FOCUSED_PANEL,
      setCurrentTime,
      isSyncingFromPreview: timeline.fromPreview,
      isSyncingFromTimeline: timeline.fromTimeline,
    }));

    // A report from a player that is not the focused panel is discarded (`RS1.7`).
    act(() => result.current.onPreviewTimeUpdate(SIBLING_PANEL, 4));
    expect(timeline.setTime).not.toHaveBeenCalled();
    expect(setCurrentTime).not.toHaveBeenCalled();

    // The focused panel's own report moves the playhead at once and the timecode on the throttle.
    act(() => result.current.onPreviewTimeUpdate(FOCUSED_PANEL, 5));
    expect(timeline.setTime).toHaveBeenLastCalledWith(5);
    expect(setCurrentTime).toHaveBeenLastCalledWith(5);

    // Inside the throttle window the playhead still follows while the shell is left un-rendered.
    now.mockReturnValue(1100);
    act(() => result.current.onPreviewTimeUpdate(FOCUSED_PANEL, 6));
    expect(timeline.setTime).toHaveBeenLastCalledWith(6);
    expect(setCurrentTime).toHaveBeenCalledTimes(1);

    // A frame the timeline's own seek provoked never re-drives the clock (`RS1.5`).
    timeline.fromTimeline.current = true;
    act(() => result.current.onPreviewTimeUpdate(FOCUSED_PANEL, 7));
    expect(timeline.setTime).toHaveBeenLastCalledWith(6);
    expect(setCurrentTime).toHaveBeenCalledTimes(1);
  });

  it('re-baselines the playhead and timecode to the focused player on a focus transition', () => {
    // Plan 24 `R1.17` — two paused players, each with its own clock.
    const handleByPanel: Record<string, PreviewHandle> = {
      [FOCUSED_PANEL]: stubPlayer(5),
      [SIBLING_PANEL]: stubPlayer(30),
    };
    const timeline = stubTimeline();
    const setCurrentTime = vi.fn();

    const { rerender } = renderHook(
      ({ panelId }: { panelId: string }) => useTimelineSync({
        timelineRef: timeline.ref,
        resolvePreviewHandle: () => handleByPanel[panelId] ?? null,
        targetPanelId: panelId,
        setCurrentTime,
        isSyncingFromPreview: timeline.fromPreview,
        isSyncingFromTimeline: timeline.fromTimeline,
      }),
      { initialProps: { panelId: FOCUSED_PANEL } },
    );

    // On mount the clock already describes the focused player (main, 5s).
    expect(setCurrentTime).toHaveBeenLastCalledWith(5);
    expect(timeline.setTime).toHaveBeenLastCalledWith(5);

    timeline.setTime.mockClear();
    setCurrentTime.mockClear();

    // The artist focuses the side panel. Nothing plays, so no frame report will
    // arrive from it; only its own position may reach the playhead and timecode.
    rerender({ panelId: SIBLING_PANEL });

    expect(setCurrentTime.mock.calls).toEqual([[30]]);
    expect(timeline.setTime.mock.calls).toEqual([[30]]);
  });
});

/** The timeline canvas the synchroniser drives; it only ever calls `setTime` on it. */
function stubTimeline() {
  const setTime = vi.fn();
  return {
    ref: { current: { setTime } } as unknown as RefObject<TimelineCanvasHandle>,
    setTime,
    fromPreview: { current: false },
    fromTimeline: { current: false },
  };
}

/** A paused player whose own clock reads `seconds` (Plan 24 `R1.17`). */
function stubPlayer(seconds: number): PreviewHandle {
  return {
    seek: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    togglePlayPause: vi.fn(),
    toggleFullscreen: vi.fn(),
    getCurrentTime: () => seconds,
    isPlaying: false,
  };
}
