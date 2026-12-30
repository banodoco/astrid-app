import { tapOrigin, withinTap } from '../publicAstridLinks';
import type { Section } from './JourneyContext';

const swipeDistance = 28;

type Contact = ReturnType<typeof tapOrigin> & {
  from: Section;
  claimed: boolean;
  arrow?: { box: DOMRect; direction: -1 | 1 };
  deckTurn?: -1 | 1;
  tallDeck?: boolean;
};

function insideArrow(contact: Contact, finger: Touch) {
  if (!contact.arrow) return false;
  const { box } = contact.arrow;
  return withinTap(contact, finger, box.height / 2)
    && finger.clientX >= box.left && finger.clientX <= box.right
    && finger.clientY >= box.top && finger.clientY <= box.bottom;
}

// A swipe is one chapter command. Decide ownership on the first vertical
// movement, before native momentum can choose a second destination. Keep
// the origin until release so dragging back to the start cancels the turn.
export function listenForChapterSwipes(
  page: HTMLElement,
  origin: () => Section | undefined,
  step: (from: Section, direction: -1 | 1) => void,
  moreToRead?: () => boolean,
  preview?: { follow(from: Section, dy: number): void; release(): void },
) {
  let contact: Contact | undefined;
  function reset() {
    contact = undefined;
    preview?.release();
  }
  function start(event: TouchEvent) {
    reset();
    if (event.defaultPrevented || event.touches.length !== 1 || (window.visualViewport?.scale ?? 1) > 1) return;
    if (!(event.target instanceof Element)) return;
    if (event.target.closest(
      '.j-messenger[data-open="true"], .j-copy[tabindex="0"], input, textarea, select, ' +
      '[contenteditable="true"], [role="slider"], [role="dialog"]',
    )) return;
    const from = origin();
    if (!from) return;
    const finger = event.touches[0];
    // Reserve horizontal history gestures by direction, not by an edge
    // gutter. A vertical gesture should work across the whole chapter.
    if (window.getSelection()?.isCollapsed === false) return;
    contact = { ...tapOrigin(finger), from, claimed: false };
    // The fixed deck owns a tall opening and finale. Keep their reading
    // gestures native until a swipe starts at the appropriate scroll edge.
    if (page.matches('[data-chapter-deck]')) {
      // Parked panels can extend the track's scrollHeight even when the
      // entire opening fits. Only the measured reading area can scroll.
      const scroller = from === 1 && page.hasAttribute('data-tall-opening')
        ? page.querySelector<HTMLElement>('.j-track')
        : from === 5 ? page.querySelector<HTMLElement>('.j-finale') : null;
      if (scroller && scroller.scrollHeight > scroller.clientHeight + 1) {
        contact.tallDeck = true;
        const max = scroller.scrollHeight - scroller.clientHeight;
        if (from === 1 && scroller.scrollTop >= max - 1) contact.deckTurn = 1;
        if (from === 5 && scroller.scrollTop <= 1) contact.deckTurn = -1;
      }
    }
    const arrow = event.target.closest('.j-page-links a[href]');
    if (arrow && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      contact.arrow = {
        box: arrow.getBoundingClientRect(),
        direction: arrow.matches(':first-of-type') ? -1 : 1,
      };
    }
  }
  function move(event: TouchEvent) {
    if (!contact) return;
    const finger = event.touches[0];
    if (event.touches.length !== 1 || finger.identifier !== contact.id || event.defaultPrevented) return reset();
    if (contact.arrow && !insideArrow(contact, finger)) contact.arrow = undefined;
    if (!contact.claimed) {
      if (withinTap(contact, finger)) return;
      const dx = finger.clientX - contact.x;
      const dy = finger.clientY - contact.y;
      if (!contact.arrow && Math.abs(dy) <= Math.abs(dx)) {
        if (Math.abs(dx) >= swipeDistance) reset();
        return;
      }
      // Some engines stop sending cancellable moves after a sideways
      // start. Only continue if CSS already ruled out vertical panning.
      if (!event.cancelable && getComputedStyle(page).touchAction !== 'pan-x pinch-zoom') return reset();
      if (!contact.arrow && contact.from === 1 && dy > 0 && !contact.tallDeck) return reset();
      if (contact.tallDeck) {
        const turnDirection = contact.from === 1 ? -1 : 1;
        // A tall reading surface can scroll natively. Only take ownership
        // for the deck command when the gesture began at its turn edge.
        if (dy * turnDirection <= 0 || contact.deckTurn !== (contact.from === 1 ? 1 : -1)) return reset();
      }
      // Allow scrolling to content below the fold on a short screen.
      // At the bottom, absorb the outward drag so rubber-banding cannot
      // take over a quick reversal or the next press.
      if (contact.from === 5 && dy < 0 && moreToRead?.()) return reset();
      contact.claimed = true;
    }
    if (event.cancelable) event.preventDefault();
    if (!contact.arrow) preview?.follow(contact.from, finger.clientY - contact.y);
  }
  function finish(event: TouchEvent) {
    // Let the command pick up the last painted position before releasing
    // an uncommitted (short, cancelled or reversed) drag.
    try {
      commit(event);
    } finally {
      reset();
    }
  }
  function commit(event: TouchEvent) {
    const held = contact;
    const finger = event.changedTouches[0];
    if (!held?.claimed || event.touches.length || finger?.identifier !== held.id || event.defaultPrevented) return;
    // Keep an aborted swipe over a link from also triggering its click.
    if (event.cancelable) event.preventDefault();
    // Taking ownership of touchmove also suppresses the native click.
    // A thumb can drift inside a 52px arrow without intending a swipe.
    // Once it leaves the original target, dragging back cannot activate it.
    if (held.arrow && insideArrow(held, finger)) return step(held.from, held.arrow.direction);
    const dy = held.y - finger.clientY;
    // Just beyond half a tablet arrow. A short swipe should work equally
    // well in both orientations, even if the toolbar changes height.
    if (Math.abs(dy) < swipeDistance || Math.abs(dy) <= Math.abs(held.x - finger.clientX)) return;
    if (held.deckTurn) {
      if ((held.deckTurn === 1 && dy <= 0) || (held.deckTurn === -1 && dy >= 0)) return;
      return step(held.from, held.deckTurn);
    }
    if (held.from === 5 && dy > 0) return;
    step(held.from, dy > 0 ? 1 : -1);
  }
  page.addEventListener('touchstart', start, { passive: true, capture: true });
  page.addEventListener('touchmove', move, { passive: false, capture: true });
  page.addEventListener('touchend', finish, { passive: false, capture: true });
  page.addEventListener('touchcancel', reset, true);
  return () => {
    page.removeEventListener('touchstart', start, true);
    page.removeEventListener('touchmove', move, true);
    page.removeEventListener('touchend', finish, true);
    page.removeEventListener('touchcancel', reset, true);
  };
}
