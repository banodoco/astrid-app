import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { PublicAstridSkySession } from '../publicAstridSkySession';
import type { Chapter, Section } from './JourneyContext';
import {
  chapterIds,
  delayFor,
  entryLine,
  lastStep,
  nextStep,
  sectionAt,
  settleDelay,
  slideshowDelay,
} from './journeyMotion';
import { setJourneySky } from './journeySky';

// A direct jump (enter, replay or compare) starts a new history. Only
// clock-driven edits can carry events over the end of the mix sequence.
type Frame = { step: number; repeatingMix: boolean };
function changeFrame(frame: Frame, action: number | { advance: Chapter }): Frame {
  if (typeof action === 'number') return { step: action, repeatingMix: false };
  const step = nextStep(action.advance, frame.step);
  return { step, repeatingMix: action.advance === 4 && (frame.repeatingMix || step < frame.step) };
}

function revealControl(target: HTMLElement) {
  const rect = target.getBoundingClientRect();
  // CSS knows the actual mask height, including the short landscape layout.
  const style = getComputedStyle(target);
  const top = Math.max(12, parseFloat(style.scrollMarginTop) || 0);
  const bottom = innerHeight - Math.max(8, parseFloat(style.scrollMarginBottom) || 0);
  if (rect.top < top || rect.bottom > bottom) {
    window.scrollBy({ top: rect.top - (top + bottom - rect.height) / 2, behavior: 'instant' });
    return true;
  }
  return false;
}

export function useJourneyDirector(
  root: RefObject<HTMLElement | null>,
  session: PublicAstridSkySession,
  active: boolean,
  reduced: boolean,
  ready: boolean,
) {
  const [section, setSection] = useState<Section>(1);
  const [{ step, repeatingMix }, setStep] = useReducer(changeFrame, { step: 0, repeatingMix: false });
  const [paused, setPaused] = useState(false);
  const [playing, play] = useState(false);
  const [settled, settle] = useState(false);
  const [take, setTake] = useState(0);
  const current = useRef<Section>(1);
  const furthest = useRef<Section>(1);
  const initial = useRef(true);
  const focused = useRef<HTMLElement | null>(null);
  const countdown = useRef<{ key: string; remaining: number } | null>(null);
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  useLayoutEffect(() => {
    if (!active || !root.current) return;
    const sections = chapterIds.map((id) => root.current!.querySelector<HTMLElement>('#' + id)!);
    let frame = 0;
    let tops: number[] = [];
    let heroOverflow = 0;
    const finale = sections[3];
    let lookingUp = finale.hasAttribute('data-peak');
    let width = 0;
    let height = 0;
    let lastY = 0;
    let dirty = false;
    let resizing = false;
    const page = root.current;
    const grid = page.querySelector<HTMLElement>('.astrid-landing-grid');
    const viewportChanged = () => width !== window.innerWidth || height !== window.innerHeight;
    function read() {
      frame = 0;
      if (!tops.length && current.current === 1 && !location.hash && !window.scrollY) return;
      const resized = tops.length > 0 && viewportChanged();
      // WebKit can report the new innerHeight one frame before it updates
      // svh. Never choose a chapter against that intermediate layout.
      if (resized && current.current > 1 && !resizing) {
        resizing = true;
        queue();
        return;
      }
      resizing = false;
      if (dirty || !tops.length || resized) readBounds();
      const y = window.scrollY;
      // Preserve the fraction we asked for while the browser is still at
      // that pixel. WebKit rounds down, so repeated resizes would drift up.
      const travel = y - lastY;
      if (Math.abs(travel) >= 1) lastY = y;
      const phone = window.innerWidth < 1100;
      const next = sectionAt(tops, y, window.innerHeight, phone, current.current, heroOverflow);
      const progress = Math.max(0, Math.min(1, (y - tops[0]) / Math.max(1, tops[3] - tops[0])));
      const boundary = Math.max(0, next - 2) / 3;
      const sky = phone || reduced ? boundary : progress;

      // Approach dusk or dawn on the way into a change of ink. Look ahead
      // along the existing chapter thresholds. A reversal can turn back
      // immediately and a flick never has to wait for a color animation.
      if (next !== current.current || resized) {
        page.removeAttribute('data-twilight');
      } else if (!reduced && next > 1 && Math.abs(travel) >= 1) {
        const ahead = y + Math.sign(travel) * height * 0.42;
        const target = sectionAt(tops, ahead, height, phone, next, heroOverflow);
        // A backward glance at this chapter's title is still inside it.
        // On a phone the preceding chapter sits within the look-ahead
        // distance even at the exact position of a deep link.
        const leaving = target > next || (target < next && y < tops[next - 2] - 1);
        const approaching = leaving && target > 1 && session.changesThemeAt((target - 2) / 3);
        page.toggleAttribute('data-twilight', approaching);
      }

      // The phone's sky jumps to its final state before the mink is in view.
      // Let her look up as the visitor reaches the bottom. A little reversal
      // or a moving address bar shouldn't play the gesture twice.
      // Read the live bottom only here. Firefox and WebKit can anchor
      // the page to new copy heights one frame before ResizeObserver.
      const end = next === 5 ? finale.getBoundingClientRect().bottom + y - height : 0;
      const distance = (y - tops[0]) / Math.max(1, end - tops[0]);
      const atPeak = next === 5 && (reduced || distance >= (lookingUp ? 0.9 : 0.98));
      if (lookingUp !== atPeak) {
        lookingUp = atPeak;
        finale.toggleAttribute('data-peak', atPeak);
      }
      if (next === current.current) {
        setJourneySky(session, sky, boundary);
        return;
      }

      const betweenChapters = current.current > 1 && next > 1;
      const revisit = next <= furthest.current;
      current.current = next;
      // A tentative tug on the hero should not consume the first demo.
      if (next > 2) furthest.current = Math.max(next, furthest.current) as Section;
      function enter() {
        setSection(next);
        setStep(revisit || reduced || pausedRef.current ? lastStep[next] : 0);
        settle(false);
        play(!revisit && !reduced && !pausedRef.current);
        setJourneySky(session, sky, boundary);
      }
      // The sky writes its palette directly. Start the new pose in the same
      // frame, or the browser can repaint the old editor in the new colors.
      // Keep ordinary scrolling and initial editor loading asynchronous.
      if (betweenChapters) flushSync(enter);
      else enter();
    }
    function queue() {
      if (!frame) frame = requestAnimationFrame(read);
    }
    function syncPinnedEdge() {
      const gridHeight = grid?.offsetHeight ?? 0;
      heroOverflow = Math.max(0, gridHeight - window.innerHeight);
      // Use the visible height for the scroll threshold, but keep the pinned
      // panels on the same small viewport as the stage when the toolbar moves.
      const offset = heroOverflow ? `max(0px, ${gridHeight}px - 100svh)` : '';
      const style = root.current?.style;
      if (style && style.getPropertyValue('--j-hero-overflow') !== offset)
        style.setProperty('--j-hero-overflow', offset);
    }
    function readBounds(provisional = false) {
      // A width change can reflow the chapter without changing orientation.
      // Ignore height-only toolbar changes unless we're at a chapter anchor.
      const index = current.current - 2;
      const start = tops[index];
      const track = (anchors: number[], w: number, h: number) =>
        Math.max(
          0,
          (anchors[index + 1] ?? anchors[index]) -
            anchors[index] -
            h * (entryLine(index + 3, w < 1100) + 0.02),
        );
      let progress: number | null = null;
      if (start !== undefined && viewportChanged()) {
        const offset = lastY - start;
        if (Math.abs(offset) < 2) progress = 0;
        else if (width !== window.innerWidth) {
          progress = Math.min(1, Math.max(0, offset / Math.max(1, track(tops, width, height))));
        }
      }
      syncPinnedEdge();
      const y = window.scrollY;
      const anchors = sections.map((el) => el.getBoundingClientRect().top + y);
      if (!provisional) {
        dirty = false;
        width = window.innerWidth;
        height = window.innerHeight;
        tops = anchors;
      }
      if (progress === null || (provisional && start === anchors[index])) return;
      // A link or keyboard jump can land between the two resize frames.
      // Honor an exact new destination, except when the shorter document
      // has simply clamped the old scroll position to its bottom.
      const target = anchors.findIndex((top) => Math.abs(top - y) < 1);
      const clamped = target === anchors.length - 1 && y < lastY;
      const jumped = y < 1 || (target >= 0 && target !== index && !clamped);
      if (jumped && Math.abs(y - lastY) > 1) return;
      const top = anchors[index] + progress * track(anchors, window.innerWidth, window.innerHeight);
      if (!provisional) lastY = top;
      if (Math.abs(top - y) >= 1) window.scrollTo({ top, behavior: 'instant' });
      // Keep the keyboard's place when a shorter screen can no longer
      // show the selected control at the same reading position.
      const control = document.activeElement;
      if (
        !provisional &&
        control instanceof HTMLElement &&
        sections[index]?.contains(control) &&
        control.matches('.j-copy :focus-visible') &&
        revealControl(control)
      ) {
        lastY = window.scrollY;
      }
    }
    function measure() {
      dirty = true;
      // Keep the sticky editor on screen as soon as the anchors move.
      // Use the original reading position for both this pass and the
      // settled layout, in case WebKit has not yet updated svh.
      if (current.current > 1 && viewportChanged()) readBounds(true);
      else syncPinnedEdge();
      if (window.scrollY || current.current !== 1 || heroOverflow) queue();
    }
    function navigate(event?: HashChangeEvent) {
      if (event?.oldURL && new URL(event.oldURL).pathname === '/vision') return;
      if (!location.hash) {
        if (event) window.scrollTo({ top: 0, behavior: 'instant' });
        return;
      }
      sections.find((el) => '#' + el.id === location.hash)?.scrollIntoView?.({ behavior: 'instant' });
      queue();
    }
    // Even reading the viewport can force layout during the hero's first
    // commit. Check for a restored scroll in the first frame instead.
    // An explicit chapter or a return from Vision needs its bounds now.
    if (location.hash || current.current !== 1) readBounds();
    queue();
    if (initial.current) {
      initial.current = false;
      navigate();
    }
    const observer = new ResizeObserver(measure);
    observer.observe(root.current);
    if (grid) observer.observe(grid);
    sections.forEach((section) => observer.observe(section));
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', measure);
    window.addEventListener('hashchange', navigate);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', queue);
      window.removeEventListener('resize', measure);
      window.removeEventListener('hashchange', navigate);
      cancelAnimationFrame(frame);
      page.removeAttribute('data-twilight');
      setJourneySky(session, 0);
    };
  }, [root, session, active, reduced]);

  useLayoutEffect(() => {
    if (reduced) {
      play(false);
      setStep(lastStep[current.current]);
    }
  }, [reduced]);

  useEffect(() => {
    if (!active || !ready || section === 1 || section === 5 || settled) return;
    const timer = window.setTimeout(
      () => {
        if (current.current !== section) return;
        if (section === 2 && furthest.current === 1) furthest.current = 2;
        settle(true);
      },
      reduced ? 0 : settleDelay,
    );
    return () => clearTimeout(timer);
  }, [section, active, ready, reduced, settled]);

  const stopped = paused || !active;
  useLayoutEffect(() => {
    // Freeze existing animations exactly where visitors stopped them. A new
    // chapter reached while paused presents its complete, readable frame.
    if (!stopped || current.current === 1 || !root.current?.getAnimations) return;
    const animations = root.current.getAnimations({ subtree: true }).filter((animation) => {
      // The reading palette must stay with the sky even when a visitor
      // presses Pause during the transition between day and night.
      if ('transitionProperty' in animation) {
        const { transitionProperty } = animation;
        if (transitionProperty === 'color' || transitionProperty === '--j-phase') return false;
      }
      const target = (animation.effect as KeyframeEffect | null)?.target;
      // The clip boxes live in the original editor, outside the illustration.
      // Freeze the trim and the pointer together.
      return (
        target instanceof Element &&
        target.closest('.j-stage, .j-story, .astrid-timeline-surface [data-action-id]') &&
        animation.playState === 'running'
      );
    });
    animations.forEach((animation) => animation.pause());
    return () =>
      animations.forEach((animation) => {
        if (animation.playState === 'paused') animation.play();
      });
  }, [root, stopped]);
  useEffect(() => {
    if (!settled || !playing || section === 1 || section === 5) {
      countdown.current = null;
      return;
    }
    if (stopped) return;
    if ((reduced || section === 3) && step >= lastStep[section]) {
      play(false);
      return;
    }
    // Keep progress in sync with the paused CSS animation. Hidden time
    // should neither skip a scene nor force a full-length replay of it.
    const key = [section, step, take, reduced].join('/');
    const duration =
      countdown.current?.key === key
        ? countdown.current.remaining
        : reduced
          ? slideshowDelay
          : delayFor(section, step);
    const end = performance.now() + duration;
    const timer = window.setTimeout(() => {
      if (current.current === section) setStep({ advance: section });
    }, duration);
    return () => {
      clearTimeout(timer);
      countdown.current = { key, remaining: Math.max(0, end - performance.now()) };
    };
  }, [section, step, stopped, playing, settled, reduced, take]);

  useLayoutEffect(() => {
    const target = focused.current;
    focused.current = null;
    if (active && target && document.activeElement === target) revealControl(target);
  }, [active, section, step, playing]);

  // Hero readiness and playback updates do not change the story. Keep its
  // context stable so those updates leave the editor and transcripts alone.
  return useMemo(() => {
    function focusChapter(chapter: Chapter, target: HTMLElement) {
      if (current.current !== chapter) {
        // A sticky column can leave its last control visible after the
        // next chapter has taken over. Anchor the chapter first, then
        // reveal the control on short screens without advancing past it.
        root.current?.querySelector('#' + chapterIds[chapter - 2])?.scrollIntoView?.({ behavior: 'instant' });
        focused.current = target;
        current.current = chapter;
        setSection(chapter);
        setStep(lastStep[chapter]);
        play(false);
        settle(false);
      }
      revealControl(target);
    }

    function replay(chapter: Chapter) {
      if (current.current !== chapter) {
        current.current = chapter;
        setSection(chapter);
        settle(false);
        root.current?.querySelector('#' + chapterIds[chapter - 2])?.scrollIntoView();
      }
      setTake((t) => t + 1);
      setStep(0);
      setPaused(false);
      play(true);
    }
    function select(index: number) {
      if (current.current !== 2) {
        current.current = 2;
        setSection(2);
        settle(false);
        root.current?.querySelector('#extend')?.scrollIntoView?.({ behavior: 'instant' });
      }
      play(false);
      setStep(index);
    }
    function compareEdit(frame: 4 | 6) {
      // Both versions use the same music level. Swap just the picture
      // while the native audio clock and all five sources stay in place.
      if (current.current !== 4) return;
      setPaused(true);
      play(false);
      setStep(frame);
    }

    return {
      focusChapter,
      compareEdit,
      active,
      section,
      step,
      repeatingMix,
      paused: stopped,
      pause(value: boolean) {
        if (!value && current.current === 4 && !reduced) play(true);
        setPaused(value);
      },
      playing,
      settled,
      reduced,
      take,
      replay,
      select,
    };
  }, [root, active, section, step, repeatingMix, stopped, playing, settled, reduced, take]);
}

export type Director = ReturnType<typeof useJourneyDirector>;
