import { EXTEND, type Section } from './JourneyContext';

// The document lands on its real snap point immediately. Move the painted
// layers around one shared edge, leaving the measured anchors and the arrow
// hit areas where the navigation controller expects them.
export function createVisionTurn(page: HTMLElement, finale: HTMLElement) {
  let animations: Animation[] = [];
  let drag: { startTime: number; duration: number } | undefined;

  function clear() {
    for (const animation of animations) animation.cancel();
    animations = [];
    drag = undefined;
  }

  function edge() {
    // This pin ends at the paper's bottom even on a taller-than-screen
    // opening. Read its painted location to pick up a turn mid-flight.
    return page.querySelector('.j-messenger-pin')?.getBoundingClientRect().bottom;
  }

  function capture(from: Section, pressed: boolean) {
    if (page.hasAttribute('data-reading')) return;
    // History can restore the physical position before hashchange.
    if (!pressed) return from === EXTEND ? innerHeight : 0;
    return edge();
  }

  function move(from: number, held = false) {
    const released = !!drag;
    const top = finale.getBoundingClientRect().top;
    const paper = Math.min(innerHeight, top);
    const to = held ? innerHeight : paper;
    clear();
    const distance = Math.abs(to - from);
    if (distance < 1) return;
    const timing: KeyframeAnimationOptions = held
      ? { duration: distance, fill: 'both' }
      : {
          duration: 560 * Math.sqrt(distance / innerHeight),
          // A drag is already moving. Ease a tap in from rest.
          easing: released ? 'cubic-bezier(0.27, 0.44, 0.22, 1)' : 'cubic-bezier(0.31, 0.12, 0.23, 1)',
        };
    function carry(nodes: NodeListOf<Element>, rest: number) {
      const poses = [from, to].map((y) => ({ transform: 'translateY(' + (y - rest) + 'px)' }));
      for (const node of nodes) {
        const animation = node.animate(poses, { ...timing, id: 'vision-turn' });
        if (held) animation.pause();
        animations.push(animation);
      }
    }
    // Extend has a little extra scroll room before the sticky pins lift.
    // Close that space off screen, so the two scenes stay one page apart.
    carry(page.querySelectorAll(
      '.astrid-landing-grid, .j-messenger-pin, .j-chapter .j-copy, .j-page-rule, .j-page-index, .j-arrow-face',
    ), paper);
    carry(finale.querySelectorAll(':scope > *'), top);
  }

  function follow(from: Section, dy: number) {
    if (!drag) {
      const towardVision = from === EXTEND && dy < 0;
      const towardEditor = from === 5 && dy > 0;
      if (!towardVision && !towardEditor) return;
      if (page.hasAttribute('data-reading')) return;
      const origin = edge();
      if (origin === undefined) return;
      // Each millisecond of the paused animation represents one pixel.
      // The top can be negative after reading a tall Vision on a short phone.
      const first = Math.min(0, origin);
      move(first, true);
      drag = { startTime: origin - first, duration: innerHeight - first };
    }
    const time = Math.max(0, Math.min(drag.duration, drag.startTime + dy));
    for (const animation of animations) animation.currentTime = time;
  }

  function release() {
    if (!drag) return;
    const start = edge();
    if (start === undefined) clear();
    else move(start);
  }

  return { clear, capture, follow, release, land: move };
}
