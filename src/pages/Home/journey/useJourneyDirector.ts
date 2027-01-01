import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { isStackedLayout, STACKED_QUERY } from '../publicAstridLayout';
import { tapOrigin, withinTap, VISION_PATH } from '../publicAstridLinks';
import { flushSync } from 'react-dom';
import type { PublicAstridSkySession } from '../publicAstridSkySession';
import { EDIT, EXTEND, GENERATE, type Chapter, type Section } from './JourneyContext';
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
import { createChapterPull } from './chapterPull';
import { listenForChapterSwipes } from './chapterSwipe';
import { createVisionTurn } from './visionTurn';
import { useChapterSheet } from './useChapterSheet';
import { deliverRequest, locateConversation, refitConversation, type SuggestedRequest } from './journeyLaunch';

type Jump = {
  pressed?: Section;
  card?: { chapter: Chapter; keyboard: boolean };
  request?: (() => SuggestedRequest) | 'restore';
  smoothHome?: boolean;
  hold?: boolean;
};
type Landing = Jump & {
  section: Section;
  turnStart?: number;
  smooth: boolean;
  stillFrames: number;
  observedY?: number;
  interruptedSnap?: boolean;
  failures: number;
  retryAt?: number;
  deadline: number;
};

function phoneJump(move: Landing, width: number) {
  return isStackedLayout(width) && !!(move.pressed || move.card);
}

// The final layer stays in view as Vision rises. Returning to it
// should keep the selected tool and any remaining time.
function sharesLayer(from: Section, to: Section) {
  return (from === EXTEND && to === 5) || (from === 5 && to === EXTEND);
}

// On WebKit even an instant jump can stop at an intervening snap point.
// Cross at most the four chapters and the tall opening's two extra stops.
// Stop immediately if the browser blocks this attempt.
function scrollToPosition(top: number, from: number, throughStops: boolean) {
  for (let i = 0; i < chapterIds.length + 2 && Math.abs(top - from) >= 1; i++) {
    window.scrollTo({ top, behavior: 'instant' });
    if (!throughStops) break;
    const reached = window.scrollY;
    if (reached <= Math.min(from, top) || reached >= Math.max(from, top)) break;
    from = reached;
  }
}

// A native snap can reject even an instant scroll. Give the document one
// unsnapped write to the real anchor, then restore its swipe policy before
// returning control to the browser. No gesture or unmount can strand it.
function recoverSnap(target: Element | null, top: number) {
  const style = document.documentElement.style;
  const previous = style.scrollSnapType;
  const priority = style.getPropertyPriority('scroll-snap-type');
  style.setProperty('scroll-snap-type', 'none', 'important');
  try {
    target?.scrollIntoView?.({ behavior: 'instant', block: 'start' });
    if (Math.abs(window.scrollY - top) >= 1) window.scrollTo({ top, behavior: 'instant' });
  } finally {
    style.setProperty('scroll-snap-type', previous, priority);
  }
}

function revealControl(target: HTMLElement) {
  const rect = target.getBoundingClientRect();
  // Sticky controls are already in view. Only the enlarged text pane
  // needs an independent adjustment for keyboard users.
  if (isStackedLayout() && target.closest('.j-copy')) {
    const pane = target.closest<HTMLElement>('.j-copy[tabindex="0"]');
    if (pane && pane !== target) {
      const box = pane.getBoundingClientRect();
      if (rect.bottom > box.bottom) pane.scrollTop += rect.bottom - box.bottom + 5;
      else if (rect.top < box.top) pane.scrollTop -= box.top - rect.top + 5;
    }
    return false;
  }
  if (target.closest('[data-chapter-deck]')) return false;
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
  const [step, setStep] = useState(0);
  const [paused, setPaused] = useState(false);
  const [playing, play] = useState(false);
  const [settled, settle] = useState(false);
  const [take, setTake] = useState(0);
  // Only an accepted send asks for chat. A replay or a history restore
  // can restart the example without overriding the visitor’s choice.
  const [sends, setSends] = useState(0);
  const current = useRef<Section>(1);
  const chapterMove = useRef<(to: Section, jump?: Jump) => void>();
  const localChapter = useRef<(to: Chapter) => boolean>();
  // A swipe, a tap and a keyboard activation share the same bounds,
  // history update and landing. Vision has no bar but is a real stop.
  const stepChapter = useCallback((from: Section, direction: -1 | 1) => {
    const next = from + direction;
    if (next >= 1 && next <= chapterIds.length + 1) chapterMove.current?.(next as Section, { pressed: from });
  }, []);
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
  const deckBookmark = useRef<string>();
  // The phone's layout outlives the animation listeners. Resuming a tab
  // or changing the motion preference must not discard its safe area.
  const phoneLayout = useRef({ width: 0, height: 0, inset: 0, unit: '' });
  const readingLineHeight = useRef(0);
  const cachedChapter = useRef<Section>();
  const focused = useRef<HTMLElement | null>(null);
  const countdown = useRef<Countdown | null>(null);
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  useLayoutEffect(() => {
    if (!active || !root.current) return;
    const sections = chapterIds.map((id) => root.current!.querySelector<HTMLElement>('#' + id)!);
    let frame = 0;
    let lastFrame: number | undefined;
    let departure = current.current;
    let coastUntil = 0;
    let wheelUntil = 0;
    let edge: { section: 1 | 5; until: number } | undefined;
    // A native snap during a background rotation can already be at a
    // different chapter by the time the tab becomes visible again.
    const rotatedAway = bookmark.current !== undefined && bookmark.current.width !== window.innerWidth;
    let { tops, width, height, lastY } = bookmark.current ?? { tops: [], width: 0, height: 0, lastY: 0 };
    bookmark.current = undefined;
    let heroOverflow = 0;
    let snap = false;
    let desktopStops: (number | undefined)[] = [];
    const finale = sections[3];
    const turn = !reduced && typeof root.current.animate === 'function'
      ? createVisionTurn(root.current, finale)
      : undefined;
    const playhead = root.current.querySelector<HTMLElement>('.j-page-rule i');
    let lastRead: number | undefined;
    let lookingUp = finale.hasAttribute('data-peak');
    let dirty = false;
    let resizing = false;
    let landing: Landing | undefined;
    let confirmed: Landing | undefined;
    let contactStart: ReturnType<typeof tapOrigin> | undefined;
    const page = root.current;
    const track = page.querySelector<HTMLElement>('.j-track');
    const previousDeckHash = deckBookmark.current;
    deckBookmark.current = undefined;
    let deck = false;
    let deckHash = location.hash;
    let stopSwipes: () => void;
    const pull = reduced ? null : createChapterPull(page, queue);
    let clearRequest: (() => void) | undefined;
    const grid = page.querySelector<HTMLElement>('.astrid-landing-grid');
    const intro = grid?.querySelector<HTMLElement>('.j-intro');
    const wordmark = intro?.querySelector<HTMLElement>('.astrid-brand');
    const home = page.querySelector<HTMLElement>('.j-home-link');
    let readingLayout = page.hasAttribute('data-reading');
    let pinAt = Infinity;
    // Let only the passing copy fade under the pinned wordmark. Blurring the
    // backdrop here blurred the sky too and made bright text flash like clouds.
    const passingCopy = Array.from(page.querySelectorAll<HTMLElement>(
      '.j-intro .j-sheet > *, .j-intro .astrid-hero-note, .j-story .j-note',
    ), element => ({ element, start: Infinity, end: Infinity }));
    function updateBrandMask(y?: number) {
      for (const { element, start, end } of passingCopy) {
        if (y === undefined || y < start - 32 || y > end) {
          if (element.style.maskImage) element.style.removeProperty('mask-image');
          continue;
        }
        const edge = Math.round(y - start);
        element.style.maskImage = `linear-gradient(transparent ${edge}px, black ${edge + 32}px)`;
      }
    }
    const viewportChanged = () => width !== window.innerWidth || height !== window.innerHeight;
    function destinationTop({ section, card }: Landing) {
      if (section === 1) return 0;
      if (card && !isStackedLayout()) {
        const stop = desktopStops[section - 1];
        if (stop !== undefined) return stop;
        // A direct link still centres an oversized or text-only section.
        const target = sections[section - 2];
        const box = (target.querySelector('.j-note') ?? target).getBoundingClientRect();
        return window.scrollY + box.top + (box.height - window.innerHeight) / 2;
      }
      return tops[section - 2];
    }
    function read(timestamp = performance.now()) {
      frame = 0;
      if (deck) return;
      // The first sample may be a restored page halfway through a chapter.
      const elapsed = lastFrame === undefined ? Infinity : Math.max(8, Math.min(32, timestamp - lastFrame));
      lastFrame = timestamp;
      if (!landing && !tops.length && current.current === 1 && !location.hash && !window.scrollY) {
        lastRead = 0;
        return;
      }
      const resized = tops.length > 0 && viewportChanged();
      if (resized && width !== window.innerWidth) turn?.clear();
      // The toolbar can resize the viewport and replay the old snap after
      // several quiet paints. Re-measure the requested chapter on that
      // event, without polling a settled page or extending its deadline.
      if (confirmed) {
        if (width !== window.innerWidth || performance.now() >= confirmed.deadline) confirmed = undefined;
        else if (resized || Math.abs(window.scrollY - confirmed.observedY!) >= 1) {
          landing = confirmed;
          confirmed = undefined;
        }
      }
      // WebKit can report the new innerHeight one frame before it updates
      // svh. Never choose a chapter against that intermediate layout.
      if (resized && current.current > 1 && !resizing && !landing) {
        resizing = true;
        queue();
        return;
      }
      resizing = false;
      if (dirty || !tops.length || resized) readBounds();
      // Reversing the opening scroll or closing Agent before the handoff
      // cancels the suggestion, including on browsers without scrollend.
      if (
        typeof landing?.request === 'function' &&
        current.current === 1 &&
        (page.dataset.audience !== 'agent' || (heroOverflow && window.scrollY < lastY - 1))
      )
        landing = undefined;
      let directed = landing;
      if (landing) {
        const top = destinationTop(landing);
        const now = performance.now();
        const expired = now >= landing.deadline;
        // A restored phone can temporarily lose its coarse-pointer layout.
        // A blocked tap still needs time to land while snap is unavailable.
        const tapped = phoneJump(landing, width);
        const arrived = Math.abs(window.scrollY - top) < 1;
        // A native smooth scroll may never start, or finish at an intervening
        // snap stop. Follow it while it moves, then complete a stalled jump.
        if (landing.smooth) {
          landing.stillFrames = Math.abs(window.scrollY - lastY) < 1 ? landing.stillFrames + 1 : 0;
          landing.smooth = !expired && !resized && !arrived && landing.stillFrames < 4;
        }
        if (!landing.smooth) {
          // Interrupting a native snap with an instant jump can produce
          // scrollend and several still frames, then replay the old snap.
          // Commit the pressed chapter now, but let the compositor finish
          // its movement before writing a different physical position.
          const moving =
            landing.observedY === undefined
              ? tapped && window.scrollY > 1 && !tops.some((y) => Math.abs(window.scrollY - y) < 1)
              : Math.abs(window.scrollY - landing.observedY) >= 1;
          // A press inside the final scroll event can already be exactly
          // on an anchor, one frame before the director observes it.
          if (tapped && (moving || (landing.observedY === undefined && Math.abs(window.scrollY - lastY) >= 1)))
            landing.interruptedSnap = true;
          landing.stillFrames =
            arrived && !moving && landing.observedY !== undefined ? landing.stillFrames + 1 : 0;
          // On a short screen the reader can be below Vision's anchor.
          // Put the arrows back under the finger on the first return frame.
          const leavingVision = landing.pressed === 5 && landing.observedY === undefined;
          const canRetry = (!snap || !moving) && now >= (landing.retryAt ?? 0);
          if (!arrived && (leavingVision || expired || resized || canRetry)) {
            if (tapped && landing.failures > 0) {
              const target =
                landing.section === 1 ? page.querySelector('#tour-start') : sections[landing.section - 2];
              recoverSnap(target, top);
            } else scrollToPosition(top, window.scrollY, snap);
            if (Math.abs(window.scrollY - top) >= 1) {
              if (tapped) landing.interruptedSnap = true;
              // Three rapid writes can all run before a phone releases
              // momentum. Back off until the bounded deadline instead.
              if (++landing.failures >= 2 && tapped) landing.retryAt = now + 80;
            } else {
              landing.failures = 0;
              landing.retryAt = undefined;
            }
          }
          landing.observedY = window.scrollY;
        }
        const missed = Math.abs(window.scrollY - top) >= 1;
        // A desktop keyboard activation moves focus immediately. Once it
        // lands, a scroll from the next control belongs to that control,
        // even before WebKit has painted twice. Keep verifying snap stops.
        const keyboardArrived = !isStackedLayout(width) && landing.card?.keyboard && !missed;
        if (
          !keyboardArrived &&
          !expired &&
          (tapped || landing.failures < 3) &&
          (landing.smooth || landing.stillFrames < 2)
        )
          queue();
        else {
          // A successful last attempt still owns this frame's request.
          if (missed) directed = undefined;
          // A tap on the last frame of a swipe can leave Chromium at the
          // right pixel with the old snap target.
          else if (snap && !expired) {
            // Confirm the snap index for future resizes. Only an
            // interrupted snap can need further correction after that.
            if (landing.interruptedSnap) confirmed = landing;
            window.scrollTo({ top: window.scrollY, behavior: 'instant' });
          }
          landing = undefined;
        }
        // Don't animate or send the prompt until its jump actually lands.
        if (directed?.request && missed) return;
      }
      const y = window.scrollY;
      // Preserve the fraction we asked for while the browser is still at
      // that pixel. WebKit rounds down, so repeated resizes would drift up.
      const travel = y - lastY;
      if (Math.abs(travel) >= 1) lastY = y;
      const phone = isStackedLayout();
      page.toggleAttribute('data-brand-pinned', !phone && y >= pinAt);
      if (!phone) updateBrandMask(y);
      // A deliberate reversal can interrupt the finish before we ever
      // reach the heading. Return from the example already on screen.
      // Measure real wheel travel, excluding our own glide and tiny jitter.
      if (pull?.reversed(y, current.current - departure, height * 0.06)) departure = current.current;
      const visible = sectionAt(
        tops, y, window.innerHeight, phone, current.current, heroOverflow, snap, departure,
        pull?.active ? desktopStops : undefined,
      );
      // A card can skip two chapters. Only its requested example should
      // run while the desktop column scrolls past the others.
      const card = directed?.card;
      const next =
        directed && !directed.smooth ? directed.section : card && visible !== 1 ? card.chapter : visible;
      // Desktop copy can still be in sight while the editor has moved on.
      const hideIntro = phone && next !== 1;
      if (intro && intro.inert !== hideIntro) intro.inert = hideIntro;
      // A single camera move from the top of the page to the last stop.
      // Follow scrolling itself, independent of chapter thresholds, snaps
      // and the chapter chosen by a link that can skip several examples.
      const lifting = !reduced && next === EXTEND && y + height > tops[3];
      const box = next === 5 || lifting ? finale.getBoundingClientRect() : null;
      // A short finale reaches the bottom first. Keep a tall one centred
      // for all of its extra reading space.
      const lastStop = box ? y + box.top + Math.min(0, box.height - height) : tops[3];
      const t = Math.max(0, Math.min(1, y / Math.max(1, lastStop)));
      const sky = reduced ? Number(next === 5) : t * t * (3 - 2 * t);
      if (phone && playhead) {
        const mark = snap && directed && !directed.smooth ? destinationTop(directed) : y;
        const read = readingPosition(tops, mark, height, heroOverflow);
        if (read !== lastRead) {
          // A link travels to its mark. A moving finger owns the very
          // next pixel, even while a previous link is still travelling.
          const jump =
            !reduced &&
            !resized &&
            lastRead !== undefined &&
            Math.abs(read - lastRead) > 1 &&
            (Math.abs(mark) < 1 || tops.some((top) => Math.abs(top - mark) < 1));
          playhead.toggleAttribute('data-jump', jump);
          playhead.style.setProperty('--read', read + '%');
          lastRead = read;
        }
      }

      // Use the live bottom for the mink. Firefox and WebKit can anchor
      // the page to new copy heights one frame before ResizeObserver.
      const end = box ? box.bottom + y - height : 0;
      const distance = (y - tops[0]) / Math.max(1, end - tops[0]);
      const atPeak = next === 5 && (reduced || distance >= (lookingUp ? 0.9 : 0.98));
      setPeak(atPeak);
      // When a flick travels a screen in under 240ms, don't start prints,
      // cuts and messages in each chapter it crosses. Leave room for one
      // missed scroll event. The column, wordmark, sky and progress line
      // still follow every pixel, and a phone snap lands immediately.
      const crossing = next !== current.current && next !== 1 && next !== 5;
      const atStop = crossing && Math.abs(y - tops[next - 2]) < 1;
      if (!crossing || reduced || resized || directed || (phone && (!snap || atStop))) coastUntil = 0;
      else if (Math.abs(travel) * 240 > height * elapsed) coastUntil = timestamp + 32;
      else if (atStop) coastUntil = 0;
      if (edge && (next === edge.section || timestamp >= edge.until || directed || resized)) edge = undefined;
      // WebKit can deliver a large batch before even the first scroll
      // offset. Allow the rest to catch up only while big jumps continue.
      if (wheelUntil && timestamp < wheelUntil + 240 && Math.abs(travel) > height / 4)
        wheelUntil = timestamp + 128;
      // A large wheel packet needs the longer guard only while WebKit
      // is still delivering its offset. The fast-pass check above still
      // filters intermediate frames once all the travel is accounted for.
      if (pull?.caughtUp && desktopStops[next - 1] !== undefined) wheelUntil = 0;
      const wheeling = !phone && !directed && timestamp < wheelUntil;
      const passing = timestamp < coastUntil || (crossing && (wheeling || edge || directed?.smoothHome));
      if (passing) queue();
      if (!directed && pull?.active && (!passing || pull.caughtUp)) {
        // Supply the physical stop as soon as the browser has delivered
        // the movement. Expensive intermediate examples can still wait.
        // A further flick or a reversal replaces the destination.
        const target = desktopStops[next - 1];
        // The extra height of a tall introduction or finale is readable
        // space, even when scrolling back towards the edge of the story.
        const inside = (next === 1 && y < heroOverflow) || (next === 5 && target !== undefined && y > target);
        pull.present(y, inside ? undefined : target, next !== current.current, desktopStops[next - 1 + pull.direction]);
      }
      // Only a chapter we actually opened can be the departure for the
      // next handoff. A fast pass over a stop must not move its trigger.
      if (!passing && atPeak) departure = 5;
      if (!passing && next !== 5) {
        const offset = next === 1 ? y - heroOverflow : y - tops[next - 2];
        if (offset >= -height * (phone ? 0.10 : 0.17) && offset <= height * 0.10) departure = next;
      }
      if (passing) {
        setJourneySky(session, sky);
        return;
      }

      // Native scrolling already carries the sticky layers away. Only
      // compensate for an instant jump between the two adjacent scenes.
      if (next !== current.current) {
        if (directed?.turnStart !== undefined && phone) turn?.land(directed.turnStart);
        else turn?.clear();
      }
      enterChapter(next, sky, phone, directed, !!directed);
    }

    function setPeak(atPeak: boolean) {
      if (lookingUp === atPeak) return;
      lookingUp = atPeak;
      finale.toggleAttribute('data-peak', atPeak);
    }

    function enterChapter(next: Section, sky: number, phone: boolean, directed?: Jump, immediate = false) {
      if (next === current.current) {
        setJourneySky(session, sky);
        return;
      }

      clearRequest?.();
      clearRequest = undefined;
      const opening =
        next === EXTEND && current.current === 1 && page.dataset.audience === 'agent'
          ? directed?.request
          : undefined;
      const request = typeof opening === 'function' ? opening() : undefined;
      if (!reduced && current.current === 1 && next !== 5) locateConversation(page);
      if (!reduced && next === 1) refitConversation(page);
      const betweenChapters = current.current > 1 && next > 1;
      const foldingBack = phone && current.current !== 5 && next === 1;
      const returnFocus = next === 1 && page.querySelector('.j-messenger:focus-within');
      page.dataset.journeyFrom = String(current.current);
      page.dataset.journeyDirection = next < current.current ? 'up' : 'down';
      const turnPage = sharesLayer(current.current, next);
      // A jump straight to Vision parks the same layer a visit to Extend
      // would show. Returning must not invent a completed Orbit request.
      const chapter = next === 5 ? EXTEND : next;
      const card = directed?.card;
      const visit = chapter === 1 || opening || card ? undefined : visits.current[chapter];
      current.current = next;
      function enter() {
        setSection(next);
        if (opening) setTake((t) => t + 1);
        if (request) setSends((n) => n + 1);
        if (!turnPage) {
          // Sending the opening prompt explicitly starts the first tool.
          const animate = chapter !== 1 && !reduced && !pausedRef.current;
          const start = !directed?.hold && animate && (visit?.playing ?? true);
          const frozen = chapter === EXTEND ? 0 : lastStep[chapter];
          if (directed?.hold) setStep(visit?.step ?? frozen);
          else if (card && next === card.chapter) {
            const agent = page.dataset.audience === 'agent';
            // Both views use the lake. Agent opens the shared beat markers
            // and synced cuts. App opens the orbit and the first trim.
            if (next === EXTEND) setStep(agent ? 2 : 4);
            if (next === GENERATE) setStep(0);
            if (next === EDIT) setStep(agent ? 3 : start ? 0 : 2);
          } else if (visit && (!visit.playing || animate)) setStep(visit.step);
          else setStep(start || opening ? 0 : frozen);
          settle(false);
          play(start);
        }
        setJourneySky(session, sky);
      }
      // The sky writes its palette directly. Start the new pose in the same
      // frame, or the browser can repaint the old editor in the new colors.
      // On the way home, change the phone's held request and direction
      // together so its entrance doesn't restart for one frame.
      if (immediate || (!deck && (betweenChapters || foldingBack || returnFocus))) flushSync(enter);
      else enter();
      if (card?.keyboard && next === card.chapter)
        sections[next - 2].querySelector('h2')?.focus({ preventScroll: true });
      if (returnFocus) {
        const owner = page.dataset.audience === 'app' ? '.astrid-agent-launcher' : '.astrid-minimize';
        page.querySelector<HTMLElement>(owner)?.focus({ preventScroll: true });
      }
      if (request) clearRequest = deliverRequest(page, request, reduced);
    }

    function showDeck(next: Section, jump?: Jump, immediate = false) {
      const from = current.current;
      const control = document.activeElement;
      const transferFocus = immediate && next !== from && (
        (next === 5 && track?.contains(control) && control?.matches(':focus-visible')) ||
        (from === 5 && finale.contains(control))
      );
      if (next !== from) page.toggleAttribute('data-chapter-turn', immediate);
      if (next === 5 && next !== from) finale.scrollTop = 0;
      if (intro) intro.inert = next !== 1;
      finale.inert = next !== 5;
      setPeak(next === 5);
      const progress = (next - 1) / chapterIds.length;
      const read = progress * 100;
      if (playhead && lastRead !== read) {
        playhead.toggleAttribute('data-jump', !reduced && lastRead !== undefined);
        playhead.style.setProperty('--read', read + '%');
        lastRead = read;
      }
      const sky = reduced ? Number(next === 5) : progress * progress * (3 - 2 * progress);
      enterChapter(next, sky, true, jump, immediate);
      if (next === 1 && next !== from && track) track.scrollTop = 0;
      if (transferFocus) {
        const heading = sections[next - 2]?.querySelector<HTMLElement>('h2') ?? page;
        heading.focus({ preventScroll: true });
      }
    }

    function queue() {
      if (!frame) frame = requestAnimationFrame(read);
    }
    function onScroll() {
      if (deck) return;
      pull?.moved();
      queue();
    }
    function syncPinnedEdge() {
      // Desktop pins the showcase alone. Its containing grid spans the story.
      const gridHeight = intro?.offsetHeight || grid?.offsetHeight || 0;
      // Fractional viewport units can round a full-screen grid up by a
      // pixel. Don't give a fitting opening another native snap stop.
      const available = (deck && page.clientHeight) || window.innerHeight;
      const excess = gridHeight - available;
      heroOverflow = excess > 1 ? excess : 0;
      const tallFinale = deck ? finale.scrollHeight > finale.clientHeight + 1 : finale.offsetHeight > window.innerHeight + 1;
      page.toggleAttribute('data-tall-finale', tallFinale);
      page.toggleAttribute('data-tall-opening', heroOverflow > 0);
      // Free scrolling keeps even an unusually tall introduction reachable.
      page.toggleAttribute('data-long-opening', gridHeight > 2.8 * available);
      // Subtract the same live height as the phone's sticky controls.
      // Otherwise the toolbar's height can push them below the opening.
      const offset = heroOverflow ? `max(0px, ${gridHeight}px - var(--j-window, 100svh))` : '';
      const style = root.current?.style;
      if (style && style.getPropertyValue('--j-hero-overflow') !== offset)
        style.setProperty('--j-hero-overflow', offset);
    }
    function syncReadingLayout() {
      const width = window.innerWidth;
      const short = width < 275 || (width < 540 && window.innerHeight < 380);
      const next = isStackedLayout(width) && (short || readingLineHeight.current > 28);
      if (next === readingLayout) return;
      readingLayout = next;
      setReading(next);
    }

    // On iPad a resumed tab can update its dynamic height and visible
    // bounds before the layout viewport rotates. Never resize for a pinch.
    const viewport = window.visualViewport;
    // A web view can revise both safe areas and its small viewport estimate
    // after first paint, even while the visible window stays exactly still.
    // Only rescale type when the window changes. Keep the maximum safe
    // area through toolbar changes but release it on a new layout width.
    function syncPhoneLayout(width: number) {
      const height = window.innerHeight;
      if (!width || !height) return;
      const held = phoneLayout.current;
      const phone = width <= 640 && (height >= 540 || height >= width) && !readingLayout;
      if (width > 640 && !held.inset && !held.unit && !page.dataset.phoneFit) return;
      const style = phone ? getComputedStyle(page) : null;
      const inset = parseFloat(style?.getPropertyValue('--j-browser-inset') || '') || 0;
      const sameLayout = phone && Math.abs(width - held.width) <= 1;
      if (!sameLayout) held.width = width;
      if (!sameLayout || !held.unit || height !== held.height) {
        const unit = style?.getPropertyValue('--j-browser-svh').trim() || '';
        held.unit = unit.endsWith('px') && parseFloat(unit) > 0 ? unit : '';
        held.height = height;
        // The frame and its loading skeleton use the same height as the copy.
        const small = Math.round(parseFloat(held.unit) * 100) || height;
        if (width <= 640) {
          const size = small <= 600 ? 'short' : small <= 700 ? 'compact' : small >= 780 ? 'tall' : 'regular';
          if (page.dataset.phoneFit !== size) page.dataset.phoneFit = size;
        } else delete page.dataset.phoneFit;
      }
      held.inset = sameLayout ? Math.max(inset, held.inset) : inset;
      fit('--j-held-inset', held.inset ? held.inset + 'px' : '');
      fit('--j-held-svh', held.unit);
    }

    function fit(property: string, value: string) {
      if (page.style.getPropertyValue(property) !== value) page.style.setProperty(property, value);
    }

    function syncVisibleFrame() {
      if (!deck || (viewport && Math.abs(viewport.scale - 1) > 0.01)) return;
      const layoutWidth = document.documentElement.clientWidth;
      const visibleWidth = Math.min(viewport?.width || layoutWidth, window.innerWidth);
      const short = Math.min(screen.width, screen.height);
      const long = Math.max(screen.width, screen.height);
      // Some tabs retain even the old visual width. A frame taller than
      // the short edge can't also occupy the full long edge horizontally.
      const turned = short >= 720 && layoutWidth === long && page.clientHeight > short + 1;
      const width = turned ? Math.min(short, visibleWidth) : visibleWidth;
      const cropped = width >= 720 && width + 1 < layoutWidth;
      const height = cropped && viewport && viewport.height > width ? viewport.height : 0;
      syncPhoneLayout(layoutWidth);
      fit('--j-visible-width', cropped ? width + 'px' : '');
      fit('--j-visible-height', height ? height + 'px' : '');
    }

    function syncDeckLayout() {
      if (!track) return false;
      syncReadingLayout();
      const stacked = isStackedLayout();
      if (!stacked && !deck) return false;
      syncVisibleFrame();
      syncPinnedEdge();
      const useDeck = stacked && !readingLayout && !page.hasAttribute('data-long-opening');
      if (deck === useDeck) return deck;

      deck = useDeck;
      // The phone's safe area and small viewport are independent of the
      // deck. Read them before changing the grid so its height and the deck
      // take effect in one layout. Tablets need the new height for rotation.
      const fitPhone = deck && window.innerWidth <= 640;
      if (fitPhone) syncVisibleFrame();
      page.toggleAttribute('data-chapter-deck', deck);
      if (deck && !fitPhone) syncVisibleFrame();
      // Discard any finger still down across a layout change. A new
      // contact always has a single owner and a single release handler.
      stopSwipes?.();
      stopSwipes = listen();
      syncPinnedEdge();
      if (deck) {
        cancelAnimationFrame(frame);
        frame = 0;
        pull?.cancel();
        turn?.clear();
        const pending = landing;
        landing = confirmed = undefined;
        page.removeAttribute('data-brand-pinned');
        updateBrandMask();
        deckHash = location.hash;
        lastRead = undefined;
        showDeck(pending?.section ?? current.current, pending);
      } else {
        finale.inert = false;
        page.removeAttribute('data-chapter-turn');
        // The layout changed while this chapter was open. Its logical stop
        // is the new document anchor, even if the browser preserved y=0.
        tops = [];
        desktopStops = [];
        jumpTo(current.current, {}, false, true);
      }
      return true;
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
            h * (entryLine(index + 3, isStackedLayout(w)) + 0.02),
        );
      let progress: number | null = null;
      if (!landing && start !== undefined && viewportChanged()) {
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
      if (isStackedLayout(width) && width === window.innerWidth && Math.abs(y - lastY) >= 1) progress = null;
      const rotatedStop = snap && progress === 0 && width !== window.innerWidth;
      if (!provisional) {
        dirty = false;
        width = window.innerWidth;
        height = window.innerHeight;
        // The hero can be centred far down a tall screen. Hand the mark
        // to the return link when their centres meet, independent of the
        // chapter change. Neither element affects the copy's scroll path.
        if (!isStackedLayout(width) && wordmark && home) {
          const origin = wordmark.getBoundingClientRect();
          const target = home.getBoundingClientRect();
          pinAt = Math.max(1, y + origin.top - target.top + (origin.height - target.height) / 2);
          for (const part of passingCopy) {
            const box = part.element.getBoundingClientRect();
            part.start = y + box.top - target.bottom;
            part.end = y + box.bottom;
          }
        } else {
          updateBrandMask();
        }
        tops = anchors;
        // Read the same stable note boxes for section changes, links
        // and wheel landings. The animated text inside them can move.
        if (!isStackedLayout(width)) {
          desktopStops = [
            heroOverflow,
            ...sections.map((section) => {
              if (section === finale) return Math.min(anchors[3], document.documentElement.scrollHeight - height);
              const box = section.querySelector('.j-note')?.getBoundingClientRect();
              if (!box?.height || box.height > height) return undefined;
              return y + box.top + (box.height - height) / 2;
            }),
          ];
        }
        snap = isStackedLayout(width) && getComputedStyle(document.documentElement).scrollSnapType === 'y mandatory';
      }
      if (progress === null || (provisional && start === anchors[index])) return;
      const target = anchors.findIndex((top) => Math.abs(top - y) < 1);
      // WebKit can preserve the snap index when rotation removes the tall
      // opening's extra stops. This can happen again on the settled frame.
      // An explicit arrow uses its own destination throughout the resize.
      const clamped = target === anchors.length - 1 && y < lastY;
      const jumped = y < 1 || (target >= 0 && target !== index && !clamped && !rotatedStop);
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
      if (syncDeckLayout()) return;
      if (viewportChanged()) pull?.cancel();
      dirty = true;
      // Keep the sticky editor on screen as soon as the anchors move.
      // Use the original reading position for both this pass and the
      // settled layout, in case WebKit has not yet updated svh.
      if (current.current > 1 && viewportChanged()) readBounds(true);
      else syncPinnedEdge();
      if (window.scrollY || current.current !== 1 || heroOverflow) queue();
    }
    function interruptLanding(event?: Event) {
      if (deck) return;
      if (event?.type === 'touchmove' && event.defaultPrevented) return;
      if (event instanceof WheelEvent) pull?.wheel(event, lastY);
      else pull?.cancel();
      // Only a large vertical burst needs a head start on WebKit's delayed
      // scroll offset. Re-arming a hold on each ordinary wheel tick made
      // the editor wait for the wheel to stop. Measured travel above still
      // catches a flick made up of many small deltas.
      if (event instanceof WheelEvent) {
        const distance = Math.abs(event.deltaY);
        if (!reduced && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
          distance > Math.abs(event.deltaX) && distance > window.innerHeight / 4) {
          wheelUntil = performance.now() + 128;
        }
      } else wheelUntil = 0;
      // Native Home and End may pause for several paints between scroll
      // events. Don't open chapters on the way, or write a scroll position.
      // The next input or a stalled key scroll releases the destination.
      const key = event instanceof KeyboardEvent && !event.defaultPrevented && event.key;
      edge = key === 'Home' || key === 'End'
        ? { section: key === 'Home' ? 1 : 5, until: performance.now() + 800 }
        : undefined;
      const pending = landing ?? confirmed;
      if (!pending) return;
      // A second contact alone carries no scroll intent. A pinned link
      // can already be disabled or replaced under the finger while the
      // old snap is still moving. Let the next activation replace this
      // jump, or hand the page to the finger on the first actual drag.
      if (event?.target instanceof Element) {
        const contact = event.type === 'pointerdown' || event.type === 'touchstart';
        if (page.contains(event.target) && phoneJump(pending, width)) {
          if (event.type === 'pointerdown') return;
          if (event.type === 'touchstart' || event.type === 'touchmove') {
            const touches = (event as TouchEvent).touches;
            if (event.type === 'touchstart' && (!touches || touches.length === 1)) {
              contactStart = touches && tapOrigin(touches[0]);
              return;
            }
            if (touches?.length === 1 && withinTap(contactStart, touches[0])) return;
          }
        }
        if ((contact || key === 'Enter') && event.target.closest('a[href^="#"]')) return;
      }
      confirmed = undefined;
      if (!landing) return;
      // Clearing the example alone leaves a native scroll running underneath
      // a new gesture. Stop that scroll at its current position as well.
      if (landing.smooth) window.scrollTo({ top: window.scrollY, behavior: 'instant' });
      landing = undefined;
      queue();
    }
    // Narrow desktop windows and trackpads on a tablet have no document
    // scroll range in the deck. Consume one vertical wheel burst as one
    // arrow press. Its inertial tail must never turn a second page.
    let lastWheel = -Infinity;
    let wheelDistance = 0;
    let usedWheel = false;
    function onWheel(event: WheelEvent) {
      if (!deck) return interruptLanding(event);
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey ||
          Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
          !(event.target instanceof Element) || !page.contains(event.target) ||
          event.target.closest('.j-messenger[data-open="true"], .j-copy[tabindex="0"], input, textarea, select, [role="dialog"]')) return;
      const now = performance.now();
      if (now - lastWheel > 160 || Math.sign(event.deltaY) !== Math.sign(wheelDistance)) {
        usedWheel = false;
        wheelDistance = 0;
      }
      lastWheel = now;
      if (usedWheel) return;
      const from = current.current;
      const direction = event.deltaY < 0 ? -1 : 1;
      wheelDistance += event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? innerHeight : 1);
      const scroller = from === 1 && page.hasAttribute('data-tall-opening') ? track : from === 5 ? finale : null;
      if (scroller && (direction < 0 ? scroller.scrollTop > 1 :
        scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1)) {
        usedWheel = true;
        return;
      }
      if (Math.abs(wheelDistance) >= 38) {
        usedWheel = true;
        stepChapter(from, direction);
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (!deck) return interruptLanding(event);
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
      const target = event.target;
      if (target instanceof Element && (
        (!page.contains(target) && target !== document.body && target !== document.documentElement) ||
        target.closest('.j-messenger[data-open="true"], input, textarea, select, [contenteditable], [role="slider"], [role="dialog"]')
      )) return;
      const from = current.current;
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        const to = event.key === 'Home' ? 1 : 5;
        if (from === to) {
          if (to === 5) finale.scrollTop = finale.scrollHeight;
          else if (track) track.scrollTop = 0;
        } else if (!event.repeat) chapterMove.current?.(to);
        return;
      }
      const paging = event.key === 'PageDown' || event.key === 'PageUp' || event.key === ' ';
      const arrow = event.key === 'ArrowDown' || event.key === 'ArrowUp';
      if (!paging && !arrow) return;
      if (event.key === ' ' && target instanceof Element && target.closest('a, button, [role="button"]')) return;
      event.preventDefault();
      const direction = event.key === 'PageUp' || event.key === 'ArrowUp' || (event.key === ' ' && event.shiftKey) ? -1 : 1;
      const scroller = from === 1 && page.hasAttribute('data-tall-opening') ? track : from === 5 ? finale : null;
      if (scroller) {
        const remaining = direction < 0 ? scroller.scrollTop : scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
        if (remaining > 1) {
          scroller.scrollTop += direction * (paging ? scroller.clientHeight * 0.9 : 40);
          return;
        }
      }
      if (!event.repeat) stepChapter(from, direction);
    }
    function jumpTo(section: Section, options: Jump, smooth: boolean, initialLoad = false) {
      if (deck) {
        showDeck(section, options, !initialLoad);
        return;
      }
      pull?.cancel();
      // Another arrow can land cleanly while the first tap's interrupted
      // fling is still pending. Only the newest destination may correct it.
      const now = performance.now();
      const interruptedSnap = landing?.interruptedSnap || (confirmed && now < confirmed.deadline);
      confirmed = undefined;
      const turnStart = sharesLayer(current.current, section) && isStackedLayout()
        ? turn?.capture(current.current, !!options.pressed)
        : undefined;
      landing = {
        ...options,
        turnStart,
        section,
        smooth,
        interruptedSnap,
        stillFrames: 0,
        failures: 0,
        deadline: now + 1800,
      };
      dirty = true;
      if (smooth) {
        readBounds();
        window.scrollTo({ top: destinationTop(landing), behavior: 'smooth' });
        queue();
      } else if (typeof options.request === 'function' && heroOverflow && !reduced) {
        // A short phone scrolls the card up to its pin. Wait for the
        // first paint there to measure the departure or accept a reversal.
        readBounds();
        scrollToPosition(destinationTop(landing), window.scrollY, snap);
        lastY = window.scrollY;
        queue();
      } else if (initialLoad) queue();
      else {
        // Commit the new chapter before a second tap or a rotation can
        // choose a destination using the previous frame.
        cancelAnimationFrame(frame);
        read();
      }
    }
    function rememberPage(event: PageTransitionEvent) {
      pull?.cancel();
      if (!event.persisted || !isStackedLayout()) return;
      const section = current.current;
      if (deck) {
        cachedChapter.current = section;
        return;
      }
      const top = section === 1 ? 0 : tops[section - 2];
      // Leave a reader between stops at their actual scroll position.
      if (Math.abs(window.scrollY - top) < 1) cachedChapter.current = section;
    }
    function restorePage() {
      const section = cachedChapter.current;
      if (!section) return;
      cachedChapter.current = undefined;
      // A cached document can return with new anchors but the old pixel
      // offset. Re-measure without following a stale fragment or adding history.
      cancelAnimationFrame(frame);
      frame = 0;
      jumpTo(section, {}, false, true);
    }
    function navigate(event?: HashChangeEvent, roomReturn = false) {
      if (deck ? location.pathname === '/vision' : event?.oldURL && new URL(event.oldURL).pathname === '/vision') return;
      if (event?.newURL && event.newURL !== location.href) return;
      if (!event && !roomReturn && !location.hash) return;
      interruptLanding();
      const home = !location.hash || location.hash === '#tour-start';
      const index = sections.findIndex((el) => '#' + el.id === location.hash);
      if (!home && index < 0) return;
      const section = home ? 1 : ((index + 2) as Section);
      if (deck) deckHash = location.hash;
      else {
        const target = home ? page.querySelector('#tour-start') : sections[index];
        target?.scrollIntoView?.({ behavior: 'instant' });
      }
      // Forward restores the example, without replaying the send gesture.
      const restore = (event || roomReturn) && history.state?.astridRequest && section === EXTEND;
      jumpTo(section, restore ? { request: 'restore' } : {}, false, !event);
    }
    chapterMove.current = (to, jump = {}) => {
      // The first trip to Vision can still be downloading its page module.
      if (location.pathname === VISION_PATH) return;
      const from = jump.pressed ?? current.current;
      if (deck && (from !== current.current || (typeof jump.request === 'function' && page.dataset.audience !== 'agent')))
        return;
      // Before the scroll has left the opening a second click can still
      // hit the original card. Back must only cross that departure once.
      if (landing?.smooth && landing.section === to && !jump.card?.keyboard && !jump.request) return;
      const retarget = landing?.card && from === 1;
      // Swipes can leave the destination in the URL. Give Back the actual
      // departure, preserving a clean opening URL and its history state.
      const origin = from === 1 ? '#tour-start' : '#' + chapterIds[from - 2];
      const destination = to === 1 ? '#tour-start' : '#' + chapterIds[to - 2];
      try {
        const state = jump.request ? { astridRequest: true } : { astridJourneyFrom: origin };
        // A swipe may have retraced the last link. Back already points
        // to that chapter, so rewriting this entry to the same departure
        // and pushing again would create two identical stops. Only reuse
        // an entry owned entirely by the journey.
        const entry = history.state;
        const retraced =
          !jump.request &&
          location.hash !== origin &&
          entry?.astridJourneyFrom === origin &&
          Object.keys(entry).length === 1;
        if (retarget || retraced) history.replaceState(state, '', destination);
        else {
          if (
            location.hash !== origin &&
            (from !== 1 || chapterIds.some((id) => location.hash === '#' + id))
          ) {
            history.replaceState(history.state, '', origin);
          }
          if (from !== to) history.pushState(state, '', destination);
        }
      } catch (error) {
        // Sandboxed previews may forbid history writes. The arrows still
        // control the local page without a hashchange or a native link.
        if (!(error instanceof DOMException && error.name === 'SecurityError')) throw error;
      }
      if (deck) deckHash = location.hash;
      const desktop = !isStackedLayout();
      // A moving chapter bar can travel out from under a follow-up tap
      // between hit testing and touchstart. Land every phone step at once,
      // including both sides of Vision. Animate the contents in place.
      const smooth = !reduced && desktop && (to === 5 || !!jump.smoothHome || jump.card?.keyboard === false);
      jumpTo(to, jump, smooth);
    };
    localChapter.current = (to) => {
      if (!deck) return false;
      showDeck(to, { hold: true });
      return true;
    };
    function swipeOrigin() {
      if (deck || !isStackedLayout()) return;
      const from = landing?.pressed ? landing.section : current.current;
      // Earlier chapters can need native scrolling. In Extend the
      // enlarged text pane keeps its own gestures, even on a short phone.
      if (from < EXTEND && page.matches('[data-reading], [data-long-opening]')) return;
      if (from === 1 && heroOverflow && window.scrollY < heroOverflow - 1) return;
      return from;
    }
    function listen() {
      if (deck) return listenForChapterSwipes(page, () => current.current, stepChapter);
      return listenForChapterSwipes(page, swipeOrigin, stepChapter, () => {
        const box = finale.getBoundingClientRect();
        return box.height > innerHeight + 1 && box.bottom > innerHeight + 1;
      }, turn);
    }
    syncDeckLayout();
    if (!deck) {
      stopSwipes = listen();
      // Check for a restored scroll in the first frame. An explicit chapter
      // or a return from Vision needs its bounds on this commit.
      if (location.hash || current.current !== 1) readBounds(false, rotatedAway);
      queue();
    }
    if (initial.current) {
      initial.current = false;
      navigate();
    } else if (previousDeckHash !== undefined && previousDeckHash !== location.hash) {
      navigate(undefined, true);
    } else if (previousDeckHash !== undefined && !deck) {
      jumpTo(current.current, {}, false, true);
    } else restorePage();
    const sheet = grid?.querySelector<HTMLElement>('.j-sheet');
    const observer = new ResizeObserver((entries) => {
      // WebKit can deliver empty boxes while styles are still loading.
      // Reading offsetHeight then forces layout inside that same delivery.
      // Wait for the first actual size and keep later resizes synchronous.
      if (!tops.length && entries.every(({ contentRect }) => !contentRect.width && !contentRect.height))
        return;
      // The opening stays in layout during every turn. Its border box
      // includes the safe area but never the translation of the text.
      // Only the other layers use the result, so the sheet can shrink too.
      const paper = entries.find(({ target }) => target === sheet);
      if (paper && sheet && track) {
        if (deck) syncPhoneLayout(document.documentElement.clientWidth);
        const sheetHeight = paper.borderBoxSize?.[0]?.blockSize ?? sheet.offsetHeight;
        track.style.setProperty('--j-sheet-height', sheetHeight ? sheetHeight + 'px' : '');
        if (entries.length === 1) return;
      }
      // Measure one line outside both layouts to select reading mode.
      const sample = entries.find(({ target }) => target === home);
      if (sample?.contentRect.height) readingLineHeight.current = sample.contentRect.height;
      if (!track) syncReadingLayout();
      measure();
    });
    if (home) observer.observe(home);
    if (sheet && track) observer.observe(sheet, { box: 'border-box' });
    // The pinned edge changes the page height. Watch its inputs only,
    // or WebKit has to deliver the resulting page resize in the same pass.
    if (grid) observer.observe(grid);
    if (intro) observer.observe(intro);
    sections.forEach((section) => observer.observe(section));
    if (track) Array.from(finale.children).forEach((child) => observer.observe(child));
    const layout = track ? window.matchMedia?.(STACKED_QUERY) : undefined;
    layout?.addEventListener?.('change', measure);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', measure);
    viewport?.addEventListener('resize', syncVisibleFrame);
    window.addEventListener('pageshow', syncVisibleFrame);
    window.addEventListener('hashchange', navigate);
    window.addEventListener('pagehide', rememberPage);
    window.addEventListener('pageshow', restorePage);
    window.addEventListener('touchstart', interruptLanding, { passive: true });
    window.addEventListener('touchmove', interruptLanding, { passive: true });
    window.addEventListener('pointerdown', interruptLanding, { passive: true });
    window.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('popstate', interruptLanding);
    return () => {
      stopSwipes();
      updateBrandMask();
      turn?.clear();
      chapterMove.current = undefined;
      localChapter.current = undefined;
      if (deck) {
        deckBookmark.current = deckHash;
        finale.inert = false;
        page.removeAttribute('data-chapter-turn');
      } else if (current.current > 1 && tops.length) bookmark.current = { tops, width, height, lastY };
      page.removeAttribute('data-chapter-deck');
      clearRequest?.();
      observer.disconnect();
      track?.style.removeProperty('--j-sheet-height');
      layout?.removeEventListener?.('change', measure);
      pull?.cancel();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', measure);
      viewport?.removeEventListener('resize', syncVisibleFrame);
      window.removeEventListener('pageshow', syncVisibleFrame);
      // The sheet remains on screen while the tab pauses. Its phone
      // measurements stay on the page element until the next layout.
      page.style.removeProperty('--j-visible-width');
      page.style.removeProperty('--j-visible-height');
      window.removeEventListener('hashchange', navigate);
      window.removeEventListener('pagehide', rememberPage);
      window.removeEventListener('pageshow', restorePage);
      window.removeEventListener('touchstart', interruptLanding);
      window.removeEventListener('touchmove', interruptLanding);
      window.removeEventListener('pointerdown', interruptLanding);
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('popstate', interruptLanding);
      cancelAnimationFrame(frame);
      setJourneySky(session, 0);
    };
  }, [root, session, active, reduced, stepChapter]);

  useChapterSheet(root, section, active && !reduced && !reading);

  // Resolve a preference change before the tray or camera can start. Keep a
  // chosen layer, comparison or paused frame. Only finish a running sequence.
  const [previousReduction, rememberReduction] = useState(reduced);
  if (previousReduction !== reduced) {
    rememberReduction(reduced);
    if (reduced && playing && !paused) {
      play(false);
      if (section !== EXTEND && section !== 5) setStep(lastStep[section]);
    } else {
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
    // even the first frame of the move. Give the strip and its caption
    // time to land together before starting the next editing action.
    let frame = 0;
    const arrive = () => {
      if (current.current !== section) return;
      const track = !reduced && root.current?.querySelector('.j-track');
      const strip = !reduced && root.current?.querySelector('.astrid-timeline-surface');
      if (
        (track && track.hasAttribute('data-sheet-moving')) ||
        (strip && strip.getAnimations?.().some(move =>
          'transitionProperty' in move && move.transitionProperty === 'transform' && move.playState === 'running',
        ))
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
  const holdExample = stopped || section === 5;
  const liveEdit = section === EDIT && playing && settled;
  useLayoutEffect(() => {
    // Freeze existing animations exactly where visitors stopped them. A new
    // chapter reached while paused presents its complete, readable frame.
    if (!holdExample || current.current === 1 || !root.current?.getAnimations) return;
    const page = root.current;
    const animations = page.getAnimations({ subtree: true }).filter((animation) => {
      const target = (animation.effect as KeyframeEffect | null)?.target;
      if (!(target instanceof Element) || animation.playState !== 'running') return false;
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
          target.matches(':is(.j-stack, .j-tray, .j-edit) > :not(.j-edit-actors)')
        )
          return false;
      }
      // Freeze the trim in the original editor with its pointer. Keep
      // the thread, chapter controls and explanation available.
      return target.closest('.j-stage, .j-orbit-film, .j-pulse, .astrid-timeline-surface [data-action-id]');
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
    const printing = section === GENERATE && step === 0 && !reduced && ready;
    if ((!settled && !printing) || !playing || section === 1) {
      countdown.current = null;
      return;
    }
    if (stopped) return;
    if ((reduced || section !== EXTEND) && step >= lastStep[section]) {
      // Let the last drag and release finish with the live actor.
      // No more edits or messages follow the visitor's last second.
      countdown.current = null;
      if (reduced || section !== EDIT) play(false);
      return;
    }
    const key = [section, step, take, reduced].join('/');
    const duration = reduced ? slideshowDelay : delayFor(section, step);
    return runCountdown(countdown, key, duration, () => {
      if (current.current === section) setStep(nextStep(section, step));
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
        focused.current = target;
        // A sticky column can leave its last control visible after the
        // next chapter has taken over. Anchor the chapter first, then
        // reveal the control on short screens without advancing past it.
        if (!localChapter.current?.(chapter)) {
          root.current?.querySelector('#' + chapterIds[chapter - 2])?.scrollIntoView?.({ behavior: 'instant' });
          if (!sharesLayer(current.current, chapter)) {
            setStep(visits.current[chapter]?.step ?? (chapter === EXTEND ? 0 : lastStep[chapter]));
            play(false);
            settle(false);
          }
          current.current = chapter;
          setSection(chapter);
        }
      }
      revealControl(target);
    }

    function replay(chapter: Chapter) {
      if (current.current !== chapter && !localChapter.current?.(chapter)) {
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
      if (current.current !== EXTEND && !localChapter.current?.(EXTEND)) {
        current.current = EXTEND;
        setSection(EXTEND);
        settle(false);
        root.current?.querySelector('#extend')?.scrollIntoView?.({ behavior: 'instant' });
      }
      play(false);
      setStep(index);
    }
    function compareEdit(frame: 4 | 6) {
      // Both versions use the same music level. Swap just the picture
      // while the native audio clock and all five sources stay in place.
      if (current.current !== EDIT) return;
      setPaused(true);
      play(false);
      setStep(frame);
    }

    return {
      focusChapter,
      goToChapter(chapter: Chapter, keyboard = false) {
        chapterMove.current?.(chapter, { card: { chapter, keyboard } });
      },
      moveChapter(direction: -1 | 1, pressed: Section = current.current) {
        stepChapter(pressed, direction);
      },
      goHome(keyboard = false) {
        chapterMove.current?.(1, { smoothHome: !keyboard });
        root.current?.focus({ preventScroll: true });
      },
      prepareRequest(link: HTMLAnchorElement, keyboard: boolean) {
        const [text, arrow] = link.children;
        chapterMove.current?.(EXTEND, {
          request: () => ({
            from: text.getBoundingClientRect(),
            arrow: arrow.getBoundingClientRect(),
            keyboard,
          }),
        });
      },
      compareEdit,
      reading,
      active,
      section,
      step,
      paused: stopped,
      pause(value: boolean) {
        if (!value && current.current === EDIT && !reduced) play(true);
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
  }, [root, active, section, step, stopped, playing, settled, reduced, take, sends, reading, stepChapter]);
}

export type Director = ReturnType<typeof useJourneyDirector>;
