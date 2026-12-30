import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { SCALE_SECONDS } from '@/tools/video-editor/lib/coordinate-utils.ts';
import { MAX_TIMELINE_SCALE_WIDTH } from '@/tools/video-editor/lib/timeline-scale.ts';
import { GENERATE, type Section } from './JourneyContext';
import { ROUGH_SECONDS, SCORE_SECONDS, SHOT_SECONDS } from './journeyTiming';

// Size the guides and the editor on the same grid. A phone can briefly
// have the desktop gutter, so allow a closer fit than the toolbar does.
export function scoreScale(availableWidth: number) {
  const target = Math.floor((availableWidth * SCALE_SECONDS) / SCORE_SECONDS);
  return Math.min(MAX_TIMELINE_SCALE_WIDTH, Math.max(1, target));
}

// Measure in lane coordinates. The parent is itself moving and tilting,
// so a viewport-space distance would miss the gutter.
function laneBounds(row: HTMLElement) {
  const scroller = row.closest<HTMLElement>('[data-timeline-row-layout="managed"]');
  if (!scroller?.clientWidth) return;
  const gutter = row.querySelector<HTMLElement>('[data-track-label]')?.parentElement?.offsetWidth ?? 0;
  return { origin: scroller.scrollLeft + gutter, scale: scoreScale(scroller.clientWidth - gutter) };
}

// Keep the drop targets in place until the editor has the incoming film.
function showGuides(row: HTMLElement, origin: number, scale: number) {
  const guides = document.createElement('div');
  guides.className = 'j-roll-guides';
  guides.setAttribute('aria-hidden', 'true');
  guides.style.left = origin + 'px';
  guides.style.width = (scale * ROUGH_SECONDS) / SCALE_SECONDS + 'px';
  for (let t = 0; t < ROUGH_SECONDS; t += SHOT_SECONDS) guides.append(document.createElement('i'));
  row.append(guides);
  return () => guides.remove();
}

function roll(row: HTMLElement, entering: boolean) {
  const bounds = laneBounds(row);
  if (!bounds) return;
  const clips = Array.from(row.querySelectorAll<HTMLElement>('[data-action-id|="light-study"]'));
  if (!clips.length || !clips[0].animate) return;
  const travel = Math.max(...clips.map((clip) => clip.offsetLeft + clip.offsetWidth)) - bounds.origin;
  if (travel <= 0) return;
  const removeGuides = showGuides(row, bounds.origin, bounds.scale);
  const frames = [{ translate: '0px' }, { translate: '-' + (travel + 2) + 'px' }];
  const moves = clips.map((clip) => clip.animate(frames, {
    duration: 580,
    easing: 'cubic-bezier(.44, 0, .24, 1)',
    direction: entering ? 'reverse' : 'normal',
    fill: 'both',
  }));
  return {
    finish(callback: () => void) {
      moves[0].onfinish = callback;
    },
    reverse() {
      moves.forEach((move) => move.reverse());
    },
    clear() {
      moves[0].onfinish = null;
      moves.forEach((move) => move.cancel());
      removeGuides();
    },
  };
}

export function useOpeningTrack(
  marker: RefObject<HTMLElement>,
  section: Section,
  version: number | undefined,
  reduced: boolean,
) {
  const [home, setHome] = useState(section === 1);
  const previous = useRef(section);
  const flight = useRef<ReturnType<typeof roll>>();
  const returning = useRef(false);
  const hold = home && section === GENERATE && !reduced && version !== undefined;

  useLayoutEffect(() => () => flight.current?.clear(), []);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = section;
    const row = marker.current?.parentElement?.querySelector<HTMLElement>('[data-editor-tour-track="V1"]');
    const clear = () => {
      flight.current?.clear();
      flight.current = undefined;
    };
    if (reduced || !row || section > GENERATE || version === undefined) {
      clear();
      returning.current = false;
      setHome(section === 1);
      return;
    }
    if (section === GENERATE) {
      returning.current = false;
      if (!hold) {
        // Keep the exhausted strip parked behind the label until the
        // provider has actually mounted the replacement cells.
        if (row.querySelector('[data-action-id|="lake"]')) clear();
        return;
      }
      if (flight.current && from === 1) flight.current.reverse();
      else if (!flight.current) flight.current = roll(row, false);
      if (flight.current) flight.current.finish(() => setHome(false));
      else setHome(false);
      return;
    }
    setHome(true);
    if (from === GENERATE) returning.current = true;
    if (!returning.current) return;
    // On the return trip the editor can still have the generated clips for
    // a paint or two. Bridge the read with the same five empty slots.
    if (!flight.current && row.querySelector('[data-action-id|="lake"]')) {
      const bounds = laneBounds(row);
      if (bounds) return showGuides(row, bounds.origin, bounds.scale);
      return;
    }
    // A turn interrupted mid-roll uses exactly the same playhead. After
    // a completed turn wait for the real hero cells to be mounted.
    if (flight.current) flight.current.reverse();
    else flight.current = roll(row, true);
    if (flight.current) {
      returning.current = false;
      flight.current.finish(clear);
    }
  }, [hold, marker, reduced, section, version]);

  return hold;
}
