// @vitest-environment jsdom
import { renderHook, act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import { useTimelineSync } from './useTimelineSync.ts';

describe('useTimelineSync', () => {
  it('routes click and drag intent through the preview seek API while mirroring time', () => {
    const seek = vi.fn();
    const setCurrentTime = vi.fn();
    const timelineRef = { current: { setTime: vi.fn() } };
    const previewHandle = { seek, getCurrentTime: () => 0 };
    const isSyncingFromPreview = { current: false };
    const isSyncingFromTimeline = { current: false };
    const { result } = renderHook(() => useTimelineSync({
      timelineRef,
      resolvePreviewHandle: () => previewHandle,
      setCurrentTime,
      isSyncingFromPreview,
      isSyncingFromTimeline,
    }));

    act(() => {
      result.current.onCursorDrag(1.25);
      result.current.onClickTimeArea(2.5);
    });

    expect(seek).toHaveBeenNthCalledWith(1, 1.25);
    expect(seek).toHaveBeenNthCalledWith(2, 2.5);
    expect(setCurrentTime).toHaveBeenNthCalledWith(1, 1.25);
    expect(setCurrentTime).toHaveBeenNthCalledWith(2, 2.5);
  });

  it('re-baselines the playhead and timecode to the focused player on a focus transition', () => {
    // Plan 24 `R1.17` — two paused players, each with its own clock.
    const handleByPanel: Record<string, PreviewHandle> = {
      'preview:main': stubPlayer(5),
      'preview:side': stubPlayer(30),
    };
    const setTime = vi.fn();
    const setCurrentTime = vi.fn();

    const { rerender } = renderHook(
      ({ panelId }: { panelId: string }) => useTimelineSync({
        timelineRef: { current: { setTime } },
        resolvePreviewHandle: () => handleByPanel[panelId] ?? null,
        targetPanelId: panelId,
        setCurrentTime,
        isSyncingFromPreview: { current: false },
        isSyncingFromTimeline: { current: false },
      }),
      { initialProps: { panelId: 'preview:main' } },
    );

    // On mount the clock already describes the focused player (main, 5s).
    expect(setCurrentTime).toHaveBeenLastCalledWith(5);
    expect(setTime).toHaveBeenLastCalledWith(5);

    setTime.mockClear();
    setCurrentTime.mockClear();

    // The artist focuses the side panel. Nothing plays, so no frame report will
    // arrive from it; only its own position may reach the playhead and timecode.
    rerender({ panelId: 'preview:side' });

    expect(setCurrentTime.mock.calls).toEqual([[30]]);
    expect(setTime.mock.calls).toEqual([[30]]);
  });
});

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
