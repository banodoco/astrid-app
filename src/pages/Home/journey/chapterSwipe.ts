import { tapOrigin, withinTap } from '../publicAstridLinks';
import type { Section } from './JourneyContext';

type Contact = ReturnType<typeof tapOrigin> & { from: Section; claimed: boolean };

// A swipe is one chapter command. Decide ownership on the first vertical
// movement, before native momentum can choose a second destination. Keep
// the origin until release so dragging back to the start cancels the turn.
export function listenForChapterSwipes(
  page: HTMLElement,
  origin: () => Section | undefined,
  step: (from: Section, direction: -1 | 1) => void,
) {
  let contact: Contact | undefined;
  function reset() {
    contact = undefined;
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
    // Reserve the browser's history gesture and text selection.
    if (finger.clientX < 18 || finger.clientX > innerWidth - 18 || window.getSelection()?.isCollapsed === false) return;
    contact = { ...tapOrigin(finger), from, claimed: false };
  }
  function move(event: TouchEvent) {
    if (!contact) return;
    const finger = event.touches[0];
    if (event.touches.length !== 1 || finger.identifier !== contact.id || event.defaultPrevented) return reset();
    if (!contact.claimed) {
      if (!event.cancelable) return reset();
      if (withinTap(contact, finger)) return;
      const dx = finger.clientX - contact.x;
      const dy = finger.clientY - contact.y;
      if (Math.abs(dy) < Math.abs(dx) * 1.2) return reset();
      if ((contact.from === 1 && dy > 0) || (contact.from === 5 && dy < 0)) return reset();
      contact.claimed = true;
    }
    if (event.cancelable) event.preventDefault();
  }
  function finish(event: TouchEvent) {
    const held = contact;
    reset();
    const finger = event.changedTouches[0];
    if (!held?.claimed || event.touches.length || finger?.identifier !== held.id || event.defaultPrevented) return;
    // Keep an aborted swipe over a link from also triggering its click.
    if (event.cancelable) event.preventDefault();
    const dy = held.y - finger.clientY;
    const minimum = Math.max(36, Math.min(54, innerHeight * 0.055));
    if (Math.abs(dy) < minimum || Math.abs(dy) < Math.abs(held.x - finger.clientX)) return;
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
