import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { PublicAstridSkySession } from '../publicAstridSkySession';
import type { Chapter, Section } from './JourneyContext';
import {
  chapterIds,
  type Countdown,
  delayFor,
  entryLine,
  lastStep,
  nextStep,
  readingPosition,
  runCountdown,
  sectionAt,
  settleDelay,
  slideshowDelay,
} from './journeyMotion';
import { setJourneySky } from './journeySky';
import { deliverRequest, locateConversation, type SuggestedRequest } from './journeyLaunch';
import { createJourneyExposure } from './journeyExposure';

// Only a timed advance starts a delivery animation for the next shot.
type Frame = { step: number; delivering?: boolean };
function changeFrame(frame: Frame, action: number | { advance: Chapter } | 'received'): Frame {
  if (typeof action === 'number') return { step: action };
  if (action === 'received') return { ...frame, delivering: false };
  const step = nextStep(action.advance, frame.step);
  return {
    step,
    delivering: action.advance === 3 && step > 2,
  };
}

// Vision keeps the same editor. Scrolling and focusing a control there
// must preserve the same playhead, including an unfinished trim.
function sharesEdit(from: Section, to: Section) {
  return (from === 4 && to === 5) || (from === 5 && to === 4);
}

// On WebKit even an instant jump can stop at an intervening snap point.
// Cross at most the four chapters and the tall opening's two extra stops.
// Never retry a blocked jump or take the next frame away from a swipe.
function scrollToPosition(top: number, from: number, throughStops: boolean) {
  for (let i = 0; i < chapterIds.length + 2 && Math.abs(top - from) >= 1; i++) {
    window.scrollTo({ top, behavior: 'instant' });
    if (!throughStops) break;
    const reached = window.scrollY;
    if (reached <= Math.min(from, top) || reached >= Math.max(from, top)) break;
    from = reached;
  }
}

function revealControl(target: HTMLElement) {
  const rect = target.getBoundingClientRect();
  // Sticky controls are already in view. Only the enlarged text pane
  // needs an independent adjustment for keyboard users.
  if (window.innerWidth < 1100 && target.closest('.j-copy')) {
    const pane = target.closest<HTMLElement>('.j-copy[tabindex="0"]');
    if (pane && pane !== target) {
      const box = pane.getBoundingClientRect();
      if (rect.bottom > box.bottom) pane.scrollTop += rect.bottom - box.bottom + 5;
      else if (rect.top < box.top) pane.scrollTop -= box.top - rect.top + 5;
    }
    return false;
  }
  // Bring controls in the desktop column back inside the page margins.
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
  const [reading, setReading] = useState(false);
  const [{ step, delivering }, setStep] = useReducer(changeFrame, { step: 0 });
  const [paused, setPaused] = useState(false);
  const [playing, play] = useState(false);
  const [settled, settle] = useState(false);
  const [take, setTake] = useState(0);
  // Only an accepted send asks for chat. A replay or a history restore
  // can restart the example without overriding the visitor’s choice.
  const [sends, setSends] = useState(0);
  const current = useRef<Section>(1);
  // Backtracking should show the tool and the cut the visitor actually
  // saw. Jumping straight to a final frame could also invent an unread
  // reply about a different tool while they were scrolling up.
  const visits = useRef<Partial<Record<Chapter, { step: number; playing: boolean }>>>({});
  useLayoutEffect(() => {
    if (section !== 1 && section !== 5) visits.current[section] = { step, playing };
  }, [section, step, playing]);
  const initial = useRef(true);
  // A phone can turn while this tab is asleep. Keep the last measured
  // anchors so the first frame back can map the old reading position.
  const bookmark = useRef<{ tops: number[]; width: number; height: number; lastY: number }>();
  const focused = useRef<HTMLElement | null>(null);
  const countdown = useRef<Countdown | null>(null);
  // A short landscape phone may need to scroll before the card can
  // open. Read the prompt's position on the final frame of that scroll.
  const pendingRequest = useRef<(() => SuggestedRequest) | 'restore'>();
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  useLayoutEffect(() => {
    if (!active || !root.current) {
      pendingRequest.current = undefined;
      return;
    }
    const sections = chapterIds.map((id) => root.current!.querySelector<HTMLElement>('#' + id)!);
    let frame = 0;
    // A native snap during a background rotation can already be at a
    // different chapter by the time the tab becomes visible again.
    const rotatedAway = bookmark.current !== undefined && bookmark.current.width !== window.innerWidth;
    let { tops, width, height, lastY } = bookmark.current ?? { tops: [], width: 0, height: 0, lastY: 0 };
    bookmark.current = undefined;
    let heroOverflow = 0;
    let snap = false;
    const finale = sections[3];
    const playhead = root.current.querySelector<HTMLElement>('.j-page-rule i');
    let lastRead: number | undefined;
    let lookingUp = finale.hasAttribute('data-peak');
    let dirty = false;
    let resizing = false;
    const page = root.current;
    const exposure = createJourneyExposure(page);
    let clearRequest: (() => void) | undefined;
    let stoppedRequest: typeof pendingRequest.current;
    const grid = page.querySelector<HTMLElement>('.astrid-landing-grid');
    const intro = grid?.querySelector<HTMLElement>('.j-intro');
    const viewportChanged = () => width !== window.innerWidth || height !== window.innerHeight;
    function read() {
      frame = 0;
      if (!tops.length && current.current === 1 && !location.hash && !window.scrollY) {
        lastRead = 0;
        return;
      }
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
      const next = sectionAt(tops, y, window.innerHeight, phone, current.current, heroOverflow, snap);
      // Desktop copy can still be in sight while the editor has moved on.
      const hideIntro = phone && next !== 1;
      if (intro && intro.inert !== hideIntro) intro.inert = hideIntro;
      const progress = Math.max(0, Math.min(1, (y - tops[0]) / Math.max(1, tops[3] - tops[0])));
      const boundary = Math.max(0, next - 2) / 3;
      if (next !== current.current) {
        const exchange = (next === 3 && current.current === 4) || (next === 4 && current.current === 3);
        // A whole-page snapshot makes the document root the only tap target
        // until it finishes. Keep the live panel transitions on touch screens.
        const turn =
          phone &&
          !reduced &&
          !resized &&
          exchange &&
          !window.matchMedia('(pointer: coarse)').matches &&
          session.changesThemeAt(boundary);
        if (exposure.defer(turn, read)) return;
      }
      // A pinned phone holds one sky per chapter. Once the Edit sheet
      // starts lifting, let the disc travel with its edge. Measure before
      // writing the playhead, even while the mobile toolbar is moving.
      const lifting = phone && !reduced && next === 4 && y + height > tops[3];
      const box = next === 5 || lifting ? finale.getBoundingClientRect() : null;
      let sky = phone || reduced ? boundary : progress;
      if (phone && !reduced && box) {
        const run = Math.max(1, Math.min(height, box.height));
        const t = Math.max(0, Math.min(1, (height - box.top) / run));
        sky = (2 + t * t * (3 - 2 * t)) / 3;
      }
      if (phone && playhead) {
        const read = readingPosition(tops, y, height, heroOverflow);
        if (read !== lastRead) {
          // A link travels to its mark. A moving finger owns the very
          // next pixel, even while a previous link is still travelling.
          const jump =
            !reduced &&
            !resized &&
            lastRead !== undefined &&
            Math.abs(read - lastRead) > 1 &&
            (Math.abs(y) < 1 || tops.some((top) => Math.abs(top - y) < 1));
          playhead.toggleAttribute('data-jump', jump);
          playhead.style.setProperty('--read', read + '%');
          lastRead = read;
        }
      }

      // Approach dusk or dawn on the way into a change of ink. Look ahead
      // along the existing chapter thresholds. A reversal can turn back
      // immediately and a flick never has to wait for a color animation.
      if (next !== current.current || resized) {
        page.removeAttribute('data-twilight');
      } else if (!reduced && next > 1 && Math.abs(travel) >= 1) {
        const ahead = y + Math.sign(travel) * height * 0.42;
        const target = sectionAt(tops, ahead, height, phone, next, heroOverflow, snap);
        // A backward glance at this chapter's title is still inside it.
        // On a phone the preceding chapter sits within the look-ahead
        // distance even at the exact position of a deep link.
        const leaving = target > next || (target < next && y < tops[next - 2] - 1);
        const approaching = leaving && target > 1 && session.changesThemeAt((target - 2) / 3);
        page.toggleAttribute('data-twilight', approaching);
      }

      // Use the live bottom for the mink. Firefox and WebKit can anchor
      // the page to new copy heights one frame before ResizeObserver.
      const end = box ? box.bottom + y - height : 0;
      const distance = (y - tops[0]) / Math.max(1, end - tops[0]);
      const atPeak = next === 5 && (reduced || distance >= (lookingUp ? 0.9 : 0.98));
      if (lookingUp !== atPeak) {
        lookingUp = atPeak;
        finale.toggleAttribute('data-peak', atPeak);
      }
      // An interrupted scroll must not send a stale request on a later
      // visit, especially from App where the card is no longer visible.
      if (
        pendingRequest.current &&
        (page.dataset.audience !== 'agent' ||
          location.hash !== '#extend' ||
          (next === 1 && (stoppedRequest === pendingRequest.current || (heroOverflow && travel < -1))))
      ) {
        pendingRequest.current = undefined;
      }
      stoppedRequest = undefined;
      if (next === current.current) {
        setJourneySky(session, sky, boundary);
        return;
      }

      clearRequest?.();
      clearRequest = undefined;
      const opening = next === 2 && current.current === 1 ? pendingRequest.current : undefined;
      pendingRequest.current = undefined;
      const request = opening && opening !== 'restore' ? opening() : undefined;
      if (request) history.replaceState({ ...history.state, astridRequest: true }, '');
      if (!reduced && current.current === 1 && next === 2) locateConversation(page);
      const betweenChapters = current.current > 1 && next > 1;
      const foldingBack = phone && current.current === 2 && next === 1;
      const returnFocus = next === 1 && page.querySelector('.j-messenger:focus-within');
      page.dataset.journeyFrom = String(current.current);
      page.dataset.journeyDirection = next < current.current ? 'up' : 'down';
      const turnPage = sharesEdit(current.current, next);
      const visit = next === 1 || next === 5 || opening ? undefined : visits.current[next];
      current.current = next;
      function enter() {
        setSection(next);
        if (opening) setTake((t) => t + 1);
        if (request) setSends((n) => n + 1);
        if (!turnPage) {
          // Sending the opening prompt explicitly starts the first tool.
          const animate = next !== 1 && next !== 5 && !reduced && !pausedRef.current;
          const start = animate && (visit?.playing ?? true);
          const frozen = next === 2 ? 0 : lastStep[next];
          if (visit && (!visit.playing || animate)) setStep(visit.step);
          else setStep(start || opening ? 0 : frozen);
          settle(false);
          play(start);
        }
        setJourneySky(session, sky, boundary);
      }
      // The sky writes its palette directly. Start the new pose in the same
      // frame, or the browser can repaint the old editor in the new colors.
      // On the way home, change the phone's held request and direction
      // together so its entrance doesn't restart for one frame.
      if (betweenChapters || foldingBack || request || returnFocus) flushSync(enter);
      else enter();
      if (returnFocus) {
        const owner =
          page.dataset.audience === 'app'
            ? '.astrid-agent-launcher'
            : window.innerWidth <= 640
              ? '.astrid-next'
              : '.astrid-audience-switch [aria-pressed="true"]';
        page.querySelector<HTMLElement>(owner)?.focus({ preventScroll: true });
      }
      if (request) clearRequest = deliverRequest(page, request, reduced);
    }
    function queue() {
      if (!frame) frame = requestAnimationFrame(read);
    }
    function syncPinnedEdge() {
      // Desktop pins the showcase alone. Its containing grid spans the story.
      const gridHeight = intro?.offsetHeight || grid?.offsetHeight || 0;
      heroOverflow = Math.max(0, gridHeight - window.innerHeight);
      page.toggleAttribute('data-tall-opening', heroOverflow > 0);
      // Free scrolling keeps even an unusually tall introduction reachable.
      page.toggleAttribute('data-long-opening', gridHeight > 2.8 * window.innerHeight);
      // Use the visible height for the scroll threshold, but keep the pinned
      // panels on the same small viewport as the stage when the toolbar moves.
      const offset = heroOverflow ? `max(0px, ${gridHeight}px - 100svh)` : '';
      const style = root.current?.style;
      if (style && style.getPropertyValue('--j-hero-overflow') !== offset)
        style.setProperty('--j-hero-overflow', offset);
    }
    function readBounds(provisional = false, restoring = false) {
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
      // A phone toolbar can resize the viewport between two scroll frames.
      // Keep that first drag even if the finale moved with the toolbar.
      if (width < 1100 && width === window.innerWidth && Math.abs(y - lastY) >= 1) progress = null;
      if (!provisional) {
        dirty = false;
        width = window.innerWidth;
        height = window.innerHeight;
        tops = anchors;
        snap = width < 1100 && getComputedStyle(document.documentElement).scrollSnapType === 'y mandatory';
      }
      if (progress === null || (provisional && start === anchors[index])) return;
      const target = anchors.findIndex((top) => Math.abs(top - y) < 1);
      // WebKit can preserve the snap index when rotation removes the tall
      // opening's extra stops. Restore the chapter on the first measurement.
      // A link or keyboard jump between the two frames still wins.
      const resnapped = provisional && !resizing && snap && progress === 0 && width !== window.innerWidth;
      const clamped = target === anchors.length - 1 && y < lastY;
      const jumped = y < 1 || (target >= 0 && target !== index && !clamped && !resnapped);
      if (!restoring && jumped && Math.abs(y - lastY) > 1) return;
      const top = anchors[index] + progress * track(anchors, window.innerWidth, window.innerHeight);
      if (!provisional) lastY = top;
      scrollToPosition(top, y, snap && progress === 0);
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
    function interruptRequest() {
      // A new touch can stop the smooth scroll without reversing it.
      // Safari versions without scrollend would otherwise send the old
      // request on the next visit. The originating click follows touchstart.
      if (current.current === 1 && typeof pendingRequest.current === 'function')
        pendingRequest.current = undefined;
    }
    function finishScroll() {
      if (!heroOverflow || reduced || typeof pendingRequest.current !== 'function') return;
      // The final scroll and scrollend can arrive in the same frame.
      // Let read() decide whether the request reached the editor.
      stoppedRequest = pendingRequest.current;
      queue();
    }
    function restoreRequest(event: PopStateEvent) {
      // Forward restores the example, without replaying the send gesture.
      if (event.state?.astridRequest && location.hash === '#extend' && current.current === 1) {
        pendingRequest.current = 'restore';
      }
    }
    function navigate(event?: HashChangeEvent) {
      if (event?.oldURL && new URL(event.oldURL).pathname === '/vision') return;
      if (!location.hash) {
        if (event) window.scrollTo({ top: 0, behavior: 'instant' });
        return;
      }
      const target =
        location.hash === '#tour-start'
          ? page.querySelector<HTMLElement>('#tour-start')
          : sections.find((el) => '#' + el.id === location.hash);
      // Let the phone finish its own scroll through a tall opening or
      // into the finale. Direct loads still go straight to the fragment.
      const opening =
        target === sections[0] &&
        current.current === 1 &&
        heroOverflow > 0 &&
        typeof pendingRequest.current === 'function';
      const lifting = target === finale && current.current === 4 && window.innerWidth < 1100;
      if (target && (!event || reduced || !(opening || lifting))) {
        target.scrollIntoView?.({ behavior: 'instant' });
        if (snap) {
          const y = window.scrollY;
          scrollToPosition(y + target.getBoundingClientRect().top, y, true);
        }
        // On a busy phone another tap or a rotation can beat the next
        // animation frame. Record the actual landing before either occurs.
        if (event && window.innerWidth < 1100) {
          cancelAnimationFrame(frame);
          read();
          return;
        }
      }
      queue();
    }
    // Even reading the viewport can force layout during the hero's first
    // commit. Check for a restored scroll in the first frame instead.
    // An explicit chapter or a return from Vision needs its bounds now.
    if (location.hash || current.current !== 1) readBounds(false, rotatedAway);
    queue();
    if (initial.current) {
      initial.current = false;
      navigate();
    }
    // Measure one line that is outside both phone layouts. Using the
    // chapter text itself as a probe would cause a resize feedback loop.
    const line = page.querySelector('.j-home-link');
    let lineHeight = 0;
    const observer = new ResizeObserver((entries) => {
      // WebKit can deliver empty boxes while styles are still loading.
      // Reading offsetHeight then forces layout inside that same delivery.
      // Wait for the first actual size and keep later resizes synchronous.
      if (!tops.length && entries.every(({ contentRect }) => !contentRect.width && !contentRect.height))
        return;
      const sample = entries.find(({ target }) => target === line);
      if (sample?.contentRect.height) lineHeight = sample.contentRect.height;
      const width = window.innerWidth;
      const short = width < 275 || (width < 540 && window.innerHeight < 380);
      setReading(width < 1100 && (short || lineHeight > 28));
      measure();
    });
    if (line) observer.observe(line);
    // The pinned edge changes the page height. Watch its inputs only,
    // or WebKit has to deliver the resulting page resize in the same pass.
    if (grid) observer.observe(grid);
    if (intro) observer.observe(intro);
    sections.forEach((section) => observer.observe(section));
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', measure);
    window.addEventListener('hashchange', navigate);
    window.addEventListener('scrollend', finishScroll);
    window.addEventListener('touchstart', interruptRequest, { passive: true });
    window.addEventListener('popstate', restoreRequest);
    return () => {
      if (current.current > 1 && tops.length) bookmark.current = { tops, width, height, lastY };
      exposure.clear();
      clearRequest?.();
      observer.disconnect();
      window.removeEventListener('scroll', queue);
      window.removeEventListener('resize', measure);
      window.removeEventListener('hashchange', navigate);
      window.removeEventListener('scrollend', finishScroll);
      window.removeEventListener('touchstart', interruptRequest);
      window.removeEventListener('popstate', restoreRequest);
      cancelAnimationFrame(frame);
      page.removeAttribute('data-twilight');
      setJourneySky(session, 0);
    };
  }, [root, session, active, reduced]);

  // Resolve a preference change before the tray or camera can start. Keep a
  // chosen tab, comparison or paused frame. Only finish a running sequence.
  const [previousReduction, rememberReduction] = useState(reduced);
  if (previousReduction !== reduced) {
    rememberReduction(reduced);
    if (reduced && playing && !paused) {
      play(false);
      if (section !== 2) setStep(lastStep[section]);
    } else {
      // A static delivery has already landed, even when motion returns.
      if (delivering) setStep('received');
      if (!reduced && section !== 1) setPaused(true);
    }
  }

  useLayoutEffect(() => {
    // Don't spend the last fraction of a slide on the first frame back.
    if (reduced && playing && (!active || section === 5)) setPaused(true);
  }, [active, section, reduced, playing]);

  useEffect(() => {
    if (!active || !ready || section === 1 || section === 5 || settled) return;
    // On a busy first visit the timer can fire before WebKit paints
    // even the first frame of the move. Keep the usual reading beat, then
    // wait only for the strip's own transform, including a restarted one.
    let frame = 0;
    const arrive = () => {
      if (current.current !== section) return;
      const strip = !reduced && root.current?.querySelector('.astrid-timeline-surface');
      if (
        strip &&
        strip
          .getAnimations?.()
          .some(
            (move) =>
              'transitionProperty' in move &&
              move.transitionProperty === 'transform' &&
              move.playState === 'running',
          )
      ) {
        frame = requestAnimationFrame(arrive);
        return;
      }
      settle(true);
    };
    const timer = window.setTimeout(arrive, reduced ? 0 : settleDelay);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [root, section, active, ready, reduced, settled]);

  const stopped = paused || !active;
  // The actual print, the Source slot and the reply share an arrival.
  // Wait for the flight rather than assuming the editor adopts the new
  // clip within a frame. The deadline covers a missing slot or cancelled
  // animation, including on the fifth shot after the clock has stopped.
  const receipt = useRef<Countdown | null>(null);
  const readyStep = delivering && !reduced ? step - 1 : step;
  useEffect(() => {
    if (!delivering || reduced) {
      receipt.current = null;
      return;
    }
    if (stopped) return;
    const page = root.current;
    const receive = (event: AnimationEvent) => {
      if (event.animationName !== 'j-drop' || !(event.target instanceof Element)) return;
      if (event.target.closest('.j-delivery')?.getAttribute('data-print') === String(step - 2)) {
        setStep('received');
      }
    };
    page?.addEventListener('animationend', receive);
    const cancel = runCountdown(receipt, step, 700, () => setStep('received'));
    return () => {
      cancel();
      page?.removeEventListener('animationend', receive);
    };
  }, [delivering, reduced, stopped, step, root]);
  const holdExample = stopped || (section === 5 && settled);
  const liveEdit = section >= 4 && playing && settled;
  useLayoutEffect(() => {
    // Freeze existing animations exactly where visitors stopped them. A new
    // chapter reached while paused presents its complete, readable frame.
    if (!holdExample || current.current === 1 || !root.current?.getAnimations) return;
    const page = root.current;
    const animations = page.getAnimations({ subtree: true }).filter((animation) => {
      const target = (animation.effect as KeyframeEffect | null)?.target;
      if (!(target instanceof Element) || animation.playState !== 'running') return false;
      // Keep the request and its machine strip readable even at frame one.
      // Their activity, reply, connection and progress still pause.
      if ('animationName' in animation && animation.animationName === 'j-join') return false;
      // The reading palette must stay with the sky even when a visitor
      // presses Pause during the transition between day and night.
      if ('transitionProperty' in animation) {
        const { transitionProperty } = animation;
        if (
          transitionProperty === 'color' ||
          transitionProperty === '--j-phase' ||
          transitionProperty === '--j-visible-fit'
        )
          return false;
        // JourneyHandoffs opens the panels after a delay. A pause before
        // then should hold the action inside, leaving the labels readable.
        if (
          (transitionProperty === 'translate' ||
            transitionProperty === 'scale' ||
            transitionProperty === 'clip-path') &&
          target.matches(':is(.j-stack, .j-tray, .j-edit) > :not(.j-edit-actors, .j-delivery)')
        )
          return false;
      }
      // Freeze the trim in the original editor with its pointer. Keep
      // the thread, chapter controls and explanation available.
      return target.closest(
        '.j-stage, .j-pulse, .j-progress, .j-machines, .astrid-timeline-surface [data-action-id]',
      );
    });
    animations.forEach((animation) => animation.pause());
    // The real editor adopts a snapshot asynchronously. A pause on the
    // first frame may precede the clip transition and its matching rider.
    const holdLateMove = (event: TransitionEvent) => {
      if (event.propertyName !== 'left' && event.propertyName !== 'width') return;
      const target = event.target;
      if (
        !(target instanceof Element) ||
        !target.matches('.astrid-timeline-surface [data-action-id], .j-edit-actors *')
      )
        return;
      for (const move of target.getAnimations()) {
        if (
          'transitionProperty' in move &&
          move.transitionProperty === event.propertyName &&
          move.playState === 'running'
        ) {
          move.pause();
          move.currentTime = 0;
          animations.push(move);
        }
      }
    };
    if (liveEdit) page.addEventListener('transitionrun', holdLateMove);
    return () => {
      page.removeEventListener('transitionrun', holdLateMove);
      animations.forEach((animation) => {
        if (animation.playState === 'paused') animation.play();
      });
    };
  }, [root, holdExample, liveEdit]);
  useEffect(() => {
    if (section === 5) return;
    // The lake prints start immediately, including while the editor
    // moves into place. Count that time once, on both entry and Replay.
    const printing = section === 3 && step === 0 && !reduced && ready;
    if ((!settled && !printing) || !playing || section === 1) {
      countdown.current = null;
      return;
    }
    if (stopped) return;
    if ((reduced || section !== 2) && step >= lastStep[section]) {
      // Let the last drag, release and nod finish with the live actor.
      // No more edits or messages follow the visitor's last second.
      countdown.current = null;
      if (reduced || section !== 4) play(false);
      return;
    }
    const key = [section, step, take, reduced].join('/');
    const duration = reduced ? slideshowDelay : delayFor(section, step);
    return runCountdown(countdown, key, duration, () => {
      if (current.current === section) setStep({ advance: section });
    });
  }, [section, step, stopped, playing, settled, reduced, take, ready]);

  useLayoutEffect(() => {
    const target = focused.current;
    focused.current = null;
    if (active && target && document.activeElement === target) revealControl(target);
  }, [active, section, step, playing]);

  // Hero readiness and playback updates do not change the story. Keep its
  // context stable so those updates leave the editor and conversation alone.
  return useMemo(() => {
    function focusChapter(chapter: Chapter, target: HTMLElement) {
      if (current.current !== chapter) {
        // A sticky column can leave its last control visible after the
        // next chapter has taken over. Anchor the chapter first, then
        // reveal the control on short screens without advancing past it.
        root.current?.querySelector('#' + chapterIds[chapter - 2])?.scrollIntoView?.({ behavior: 'instant' });
        focused.current = target;
        if (!sharesEdit(current.current, chapter)) {
          setStep(visits.current[chapter]?.step ?? (chapter === 2 ? 0 : lastStep[chapter]));
          play(false);
          settle(false);
        }
        current.current = chapter;
        setSection(chapter);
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
      prepareRequest(link: HTMLAnchorElement, keyboard: boolean) {
        // A swipe home can leave #extend in the address bar. Record this
        // departure as well, so Back returns to the card just pressed.
        if (chapterIds.some((id) => location.hash === '#' + id)) {
          history.replaceState(history.state, '', '#tour-start');
        }
        const [text, arrow] = link.children;
        pendingRequest.current = () => ({
          from: text.getBoundingClientRect(),
          arrow: arrow.getBoundingClientRect(),
          keyboard,
        });
      },
      compareEdit,
      reading,
      active,
      section,
      step,
      readyStep,
      paused: stopped,
      pause(value: boolean) {
        if (!value && current.current === 4 && !reduced) play(true);
        setPaused(value);
      },
      playing,
      settled,
      reduced,
      take,
      sends,
      replay,
      select,
    };
  }, [root, active, section, step, readyStep, stopped, playing, settled, reduced, take, sends, reading]);
}

export type Director = ReturnType<typeof useJourneyDirector>;
