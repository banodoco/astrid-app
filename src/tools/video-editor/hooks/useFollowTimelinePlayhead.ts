import { useCallback, useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';

interface FollowTimelinePlayheadOptions {
  enabled: boolean;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  timeRef: MutableRefObject<number>;
  timeToPixel: (time: number) => number;
  viewportWidth: number;
  labelWidth: number;
}

const FOLLOW_SETTLE_TIME_MS = 40;

export function useFollowTimelinePlayhead({
  enabled,
  scrollContainerRef,
  timeRef,
  timeToPixel,
  viewportWidth,
  labelWidth,
}: FollowTimelinePlayheadOptions): () => void {
  const frameRef = useRef<number | null>(null);
  const requestFollow = useCallback(() => {
    if (!enabled || frameRef.current !== null) return;

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let previousTimestamp: number | undefined;

    function follow(timestamp: number) {
      frameRef.current = null;
      const scroller = scrollContainerRef.current;
      if (!scroller) return;
      const clientWidth = scroller.clientWidth;
      if (clientWidth <= labelWidth) return;

      // Track labels are sticky. Center within the visible time area alongside them.
      const center = (clientWidth + labelWidth) / 2;
      const maxScroll = Math.max(0, scroller.scrollWidth - clientWidth);
      const target = Math.round(Math.max(0, Math.min(maxScroll, timeToPixel(timeRef.current) - center)));
      const current = scroller.scrollLeft;
      const distance = target - current;
      if (Math.abs(distance) <= 1 || reducedMotion) {
        if (distance !== 0) scroller.scrollLeft = target;
        return;
      }

      // Follow each new playback frame without restarting a browser scroll animation.
      const elapsed = previousTimestamp === undefined ? 1000 / 60 : timestamp - previousTimestamp;
      previousTimestamp = timestamp;
      const fraction = 1 - Math.exp(-elapsed / FOLLOW_SETTLE_TIME_MS);
      const step = Math.max(1, Math.round(Math.abs(distance) * fraction));
      scroller.scrollLeft = current + Math.min(Math.abs(distance), step) * Math.sign(distance);
      if (scroller.scrollLeft !== current && scroller.scrollLeft !== target) {
        frameRef.current = window.requestAnimationFrame(follow);
      }
    }

    frameRef.current = window.requestAnimationFrame(follow);
  }, [enabled, labelWidth, scrollContainerRef, timeRef, timeToPixel]);

  useLayoutEffect(() => {
    requestFollow();
    return () => {
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    };
  }, [requestFollow, viewportWidth]);

  return requestFollow;
}
