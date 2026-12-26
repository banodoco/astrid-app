import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  useTimelineChromeSelector,
  useTimelineDataSelector,
} from '@/tools/video-editor/hooks/timelineStore.ts';
import { timelineQueryKey } from '@/tools/video-editor/hooks/useTimeline.ts';
import { clampTimelineScaleWidth } from '@/tools/video-editor/lib/timeline-scale.ts';
import { useJourney } from './JourneyContext.ts';
import type { createJourneySession } from './journeyTimeline.ts';
import { JOURNEY_DOWNBEATS, SCORE_SECONDS, waveformPath } from './journeyTiming.ts';
import './journeyTimeline.css';

// Precomputed from the registered track. Rendering the bars as one strip
// keeps them legible while the real editor scales between chapters.
function waveformStrip() {
  const bars = waveformPath({ count: 280, x: 1, y: 30, spacing: 3, amplitude: 26, snap: true });
  const ticks = JOURNEY_DOWNBEATS.map((t) => `M${30 * t} 0v60m-6 -60h12l-6 10z`).join('');
  const illustration = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 60" preserveAspectRatio="none">
  <path d="${bars}" stroke="#f47738" stroke-width="2"/>
  <path d="${ticks}" stroke="#ff5c0b" fill="#ff5c0b" stroke-width="2" vector-effect="non-scaling-stroke"/>
</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(illustration)}")`;
}

type Session = ReturnType<typeof createJourneySession>;

export function JourneyPublisher({ session }: { session: Session }) {
  const { section, step, reduced } = useJourney();
  const client = useQueryClient();
  const version = useTimelineDataSelector((data) => data.data?.configVersion);
  const loaded = version !== undefined;
  const scaleWidth = useTimelineDataSelector((data) => data.scaleWidth);
  const setScaleWidth = useTimelineChromeSelector((chrome) => chrome.setScaleWidth);
  const zoom = useRef({ scaleWidth, setScaleWidth });
  zoom.current = { scaleWidth, setScaleWidth };
  const marker = useRef<HTMLSpanElement>(null);
  const inJourney = section > 1;

  useEffect(() => {
    // Let the first read finish so TanStack can cancel superseded refetches.
    if (!loaded || !session.publish(section, step)) return;
    void client.invalidateQueries({ queryKey: timelineQueryKey(session.example.timelineId) });
  }, [loaded, session, section, step, client]);

  useEffect(() => {
    if (!loaded || !inJourney) return;
    const surface = marker.current?.parentElement;
    if (!surface) return;
    const original = zoom.current.scaleWidth;
    const scroller = surface.querySelector<HTMLElement>('[data-timeline-row-layout="managed"]');
    if (!scroller) return;
    const left = scroller.scrollLeft;
    const fit = (beforePaint = false) => {
      if (!scroller.clientWidth) return;
      const gutter = parseFloat(getComputedStyle(scroller).getPropertyValue('--label-width')) || 0;
      const width = clampTimelineScaleWidth(
        Math.floor(((scroller.clientWidth - gutter) * 5) / SCORE_SECONDS),
      );
      const { scaleWidth, setScaleWidth } = zoom.current;
      // When the row shrinks the old scale would put the last source and
      // its marker outside the panel for one paint. Only a smaller scale
      // observed during layout needs to commit synchronously.
      if (beforePaint && width < scaleWidth) flushSync(() => setScaleWidth(width));
      else if (width !== scaleWidth) setScaleWidth(width);
      scroller.scrollLeft = 0;
    };
    fit();
    // Read the original position and dimensions before invalidating row styles.
    scroller.style.setProperty('--journey-waveform', waveformStrip());
    // On mobile WebKit the new viewport and the row's final bounds can
    // arrive in separate layout passes, especially on rotation.
    let frame = 0;
    const requestFit = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        fit();
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => fit(true));
    observer?.observe(scroller);
    window.addEventListener('resize', requestFit);
    return () => {
      window.removeEventListener('resize', requestFit);
      cancelAnimationFrame(frame);
      observer?.disconnect();
      zoom.current.setScaleWidth(original);
      scroller.scrollLeft = left;
      scroller.style.removeProperty('--journey-waveform');
    };
  }, [loaded, inJourney]);
  return (
    <span ref={marker} hidden data-journey-timeline={section} data-version={version} data-reduced={reduced} />
  );
}
