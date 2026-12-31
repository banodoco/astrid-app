import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { SCALE_SECONDS } from '@/tools/video-editor/lib/coordinate-utils.ts';
import { MAX_TIMELINE_SCALE_WIDTH } from '@/tools/video-editor/lib/timeline-scale.ts';
import { isStackedLayout } from '../publicAstridLayout';
import { GENERATE, type Section } from './JourneyContext';
import { OPENING_RETURN, ROUGH_SECONDS, SCORE_SECONDS, SHOT_SECONDS } from './journeyTiming';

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

function roll(row: HTMLElement, entering: boolean, pictureAt?: number) {
  const bounds = laneBounds(row);
  if (!bounds) return;
  const clips = Array.from(row.querySelectorAll<HTMLElement>('[data-action-id|="light-study"]'));
  if (!clips.length || !clips[0].animate) return;
  const travel = Math.max(...clips.map((clip) => clip.offsetLeft + clip.offsetWidth)) - bounds.origin;
  if (travel <= 0) return;
  const removeGuides = showGuides(row, bounds.origin, bounds.scale);
  const frames = [{ translate: '0px' }, { translate: '-' + (travel + 2) + 'px' }];
  const stacked = isStackedLayout();
  const timing = !stacked
    ? { duration: 580, easing: 'cubic-bezier(.44, 0, .24, 1)' }
    : entering
      ? { duration: OPENING_RETURN.pictureMs, easing: 'cubic-bezier(.42, 0, .68, 1)' }
      : { duration: 820, easing: 'cubic-bezier(.4, 0, .48, 1)' };
  const moves = clips.map((clip) => clip.animate(frames, {
    ...timing,
    direction: entering ? 'reverse' : 'normal',
    fill: 'both',
  }));
  // The timeline provider can publish the clips several paints after
  // the music cleared. Join the ruler in flight instead of starting over.
  if (stacked && entering && pictureAt !== undefined) {
    for (const move of moves) move.startTime = pictureAt;
  }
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
  // The destination can change while the lane still belongs to the
  // previous chapter. Keep its cells and zoom until they clear the label.
  const [strip, setStrip] = useState(section);
  const previous = useRef(section);
  const flight = useRef<ReturnType<typeof roll>>();
  const returning = useRef<{ pictureAt?: number }>();
  const sound = useRef<Animation>();
  const motion = !reduced && version !== undefined;
  const hold = motion && strip === 1 && section === GENERATE;
  const rewind = motion && strip === GENERATE && section === 1 && isStackedLayout();

  useLayoutEffect(() => () => {
    flight.current?.clear();
    if (sound.current) sound.current.onfinish = null;
    sound.current?.cancel();
  }, []);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = section;
    const row = marker.current?.parentElement?.querySelector<HTMLElement>('[data-editor-tour-track="V1"]');
    const clear = () => {
      flight.current?.clear();
      flight.current = undefined;
    };
    const clearSound = () => {
      if (!sound.current) return;
      sound.current.onfinish = null;
      sound.current.cancel();
      sound.current = undefined;
    };
    if (!motion || !row || section > GENERATE) {
      clear();
      clearSound();
      returning.current = undefined;
      setStrip(section);
      return;
    }
    if (section === GENERATE) {
      if (sound.current && from === 1) {
        sound.current.reverse();
        sound.current.onfinish = clearSound;
      }
      returning.current = undefined;
      if (!hold) {
        // Keep the exhausted strip parked behind the label until the
        // provider has actually mounted the replacement cells.
        if (row.querySelector('[data-action-id|="lake"]')) clear();
        setStrip(GENERATE);
        return;
      }
      if (flight.current && from === 1) flight.current.reverse();
      else if (!flight.current) flight.current = roll(row, false);
      if (flight.current) flight.current.finish(() => setStrip(GENERATE));
      else setStrip(GENERATE);
      return;
    }
    const now = document.timeline?.currentTime;
    if (from === GENERATE) returning.current = { pictureAt: now == null ? undefined : Number(now) };
    if (rewind) {
      // Use the real music cell, including its downbeats. Its percentage
      // travel stays relative to the lane as the whole editor shrinks.
      if (sound.current) {
        if (from === GENERATE) sound.current.reverse();
      } else {
        const music = marker.current?.parentElement?.querySelector<HTMLElement>('[data-action-id="music"]');
        if (music?.animate) {
          sound.current = music.animate([{ translate: getComputedStyle(music).translate || 'none' }, { translate: 'calc(-100% - 2px)' }], {
            duration: OPENING_RETURN.scoreMs,
            easing: 'cubic-bezier(.36, 0, .32, 1)',
            fill: 'both',
          });
          if (now != null) sound.current.startTime = now;
        }
      }
      if (sound.current) {
        if (from === GENERATE && returning.current && now != null) {
          const left = OPENING_RETURN.scoreMs - Number(sound.current.currentTime ?? 0);
          returning.current.pictureAt = Number(now) + Math.max(0, left);
        }
        sound.current.onfinish = () => setStrip(1);
        return;
      }
    }
    clearSound();
    setStrip(1);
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
    else if (isStackedLayout() && returning.current.pictureAt !== undefined && now != null &&
      Number(now) >= returning.current.pictureAt + OPENING_RETURN.pictureMs) {
      // A suspended tab may resume after the entire trip has finished.
      returning.current = undefined;
    } else flight.current = roll(row, true, returning.current.pictureAt);
    if (flight.current) {
      returning.current = undefined;
      flight.current.finish(clear);
    }
  }, [hold, marker, motion, rewind, section, version]);

  return hold || rewind;
}
