import { useEffect, useLayoutEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  useTimelineChromeSelector,
  useTimelineDataSelector,
} from '@/tools/video-editor/hooks/timelineStore.ts';
import { timelineQueryKey } from '@/tools/video-editor/hooks/useTimeline.ts';
import { SCALE_SECONDS } from '@/tools/video-editor/lib/coordinate-utils.ts';
import { MAX_TIMELINE_SCALE_WIDTH } from '@/tools/video-editor/lib/timeline-scale.ts';
import { EDIT, useJourney } from './JourneyContext.ts';
import { sceneFor } from './journeyMotion.ts';
import type { createJourneySession } from './journeyTimeline.ts';
import { JOURNEY_DOWNBEATS, SCORE_SECONDS, waveformPath } from './journeyTiming.ts';
import './journeyTimeline.css';

// Precomputed from the registered track. Rendering the bars as one strip
// keeps them legible while the real editor scales between chapters.
function strip(path: string) {
  const illustration = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 60" preserveAspectRatio="none">
  ${path}
</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(illustration)}")`;
}

function waveformStrips() {
  const bars = waveformPath({ count: 280, x: 1, y: 30, spacing: 3, amplitude: 26, snap: true });
  const ticks = JOURNEY_DOWNBEATS.map((t) => `M${30 * t} 0v60m-6 -60h12l-6 10z`).join('');
  return {
    sound: strip(`<path d="${bars}" stroke="#f47738" stroke-width="2"/>`),
    beats: strip(
      `<path d="${ticks}" stroke="#ff5c0b" fill="#ff5c0b" stroke-width="2" vector-effect="non-scaling-stroke"/>`,
    ),
  };
}

type Session = ReturnType<typeof createJourneySession>;

export function JourneyPublisher({ session }: { session: Session }) {
  const { section, step, reduced, settled, playing } = useJourney();
  // The Reusable workflows card opens on Beat-sync. Hold the uncut
  // picture while the editor moves in so the scissors find three real
  // edges to move when they appear, just as on a continuous scroll.
  const timelineStep = section === EDIT && step === 3 && playing && !reduced && !settled ? 2 : step;
  const client = useQueryClient();
  const version = useTimelineDataSelector((data) => data.data?.configVersion);
  const loaded = version !== undefined;
  const scaleWidth = useTimelineDataSelector((data) => data.scaleWidth);
  const setScaleWidth = useTimelineChromeSelector((chrome) => chrome.setScaleWidth);
  const zoom = useRef({ scaleWidth, setScaleWidth });
  zoom.current = { scaleWidth, setScaleWidth };
  const marker = useRef<HTMLSpanElement>(null);
  const device = useTimelineDataSelector((data) => data.deviceClass);
  const refit = useRef<() => void>();
  const inJourney = section > 1;

  useEffect(() => {
    // Let the first read finish so TanStack can cancel superseded refetches.
    if (!loaded || !session.publish(section, timelineStep)) return;
    void client.invalidateQueries({ queryKey: timelineQueryKey(session.example.timelineId) });
  }, [loaded, session, section, timelineStep, client]);

  // The gutter can change after the scroller has finished resizing.
  useLayoutEffect(() => {
    refit.current?.();
  }, [device]);

  // Set the destination zoom in the same commit that moves the strip.
  // Waiting for a passive effect can paint a clipped first frame on entry
  // and a still-zoomed-out row on the way home.
  useLayoutEffect(() => {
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
      // A phone can briefly have the desktop gutter. Allow this read-only
      // view to zoom out further than the toolbar until the labels catch up.
      const target = Math.floor(((scroller.clientWidth - gutter) * SCALE_SECONDS) / SCORE_SECONDS);
      const width = Math.min(MAX_TIMELINE_SCALE_WIDTH, Math.max(1, target));
      const { scaleWidth, setScaleWidth } = zoom.current;
      // Fit both directions before paint. Otherwise the final cut can be
      // clipped on a phone or stranded halfway across the desktop row.
      if (width !== scaleWidth) {
        if (beforePaint) flushSync(() => setScaleWidth(width));
        else setScaleWidth(width);
      }
      scroller.scrollLeft = 0;
    };
    refit.current = fit;
    fit();
    // Read the original position and dimensions before invalidating row styles.
    const { sound, beats } = waveformStrips();
    scroller.style.setProperty('--journey-waveform', sound);
    scroller.style.setProperty('--journey-downbeats', beats);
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
      refit.current = undefined;
      window.removeEventListener('resize', requestFit);
      cancelAnimationFrame(frame);
      observer?.disconnect();
      zoom.current.setScaleWidth(original);
      scroller.scrollLeft = left;
      scroller.style.removeProperty('--journey-waveform');
      scroller.style.removeProperty('--journey-downbeats');
    };
  }, [loaded, inJourney]);
  return (
    <span
      ref={marker}
      hidden
      data-journey-timeline={section}
      data-timeline-scene={sceneFor(section)}
      data-version={version}
      data-reduced={reduced}
    />
  );
}
