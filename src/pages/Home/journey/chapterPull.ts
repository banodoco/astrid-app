import { isStackedLayout } from '../publicAstridLayout';

// Only the chapter which owns the picture can request a landing. A new
// picture completes its move even if momentum went past its centre.
// Before a change, allow small steps *away* from a resting chapter.
export function chapterPullDistance(start: number, y: number, target: number, changed: boolean) {
  const offset = target - y;
  if (Math.abs(offset) < 1) return 0;
  if (changed) return offset;
  if (Math.abs(y - start) < 3 || (y - start) * offset <= 0) return 0;
  return offset;
}

type Gesture = {
  start: number;
  direction: number;
  y: number;
  time: number;
  speed: number;
  released: boolean;
  target?: number;
};

/** Native wheel / trackpad travel first, then a short, interruptible
 * finish. The director supplies the reading position for the section it
 * actually opened, including after a fast pass or a reversal. */
export function createChapterPull(page: HTMLElement, requestRead: () => void) {
  let intent: Gesture | undefined;
  let changed = false;
  let timer: number | undefined;
  let frame: number | undefined;
  let expected = 0;
  function cancel() {
    intent = undefined;
    changed = false;
    window.clearTimeout(timer);
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  }
  function finish() {
    const gesture = intent;
    if (!gesture || isStackedLayout() || document.hidden || !page.isConnected) return cancel();
    const y = window.scrollY;
    if (y !== gesture.y) {
      moved();
      return requestRead();
    }
    if ((y - gesture.start) * gesture.direction <= 0) return cancel();
    gesture.released = true;
    // The last wheel sample may still be crossing an intermediate
    // chapter. Wait for the director's decision at this exact position.
    if (gesture.target === undefined) return requestRead();
    const dy = chapterPullDistance(gesture.start, y, gesture.target, changed);
    if (!dy) {
      // WebKit can split one wheel tick across several slow paints. A
      // pause just before the handoff does not retire the whole gesture.
      changed = false;
      gesture.released = false;
      timer = window.setTimeout(cancel, 800);
      return;
    }
    intent = undefined;
    // Carry native speed into a Hermite curve. Start an overshoot
    // correction at rest and cap the trip from the opening on tall screens.
    const duration = Math.min(680, 240 + Math.abs(dy) * 0.6);
    const slope = dy * gesture.direction > 0
      ? Math.min(1.65, (gesture.speed * duration) / Math.abs(dy))
      : 0;
    const began = performance.now();
    expected = y;
    const tick = (now: number) => {
      frame = undefined;
      if (document.hidden || !page.isConnected) return cancel();
      if (Math.abs(window.scrollY - expected) > 1) {
        // More native travel arrived mid-correction. Keep the outstanding
        // change but discard its old destination until the next sample.
        intent = gesture;
        moved();
        return requestRead();
      }
      const t = Math.min(1, Math.max(0, (now - began) / duration));
      const progress = t * t * (3 - 2 * t) + slope * t * (1 - t) ** 2;
      const arrived = Math.abs(dy * (1 - progress)) < 1;
      expected = y + dy * (arrived ? 1 : progress);
      window.scrollTo({ top: expected, behavior: 'instant' });
      if (!arrived) frame = requestAnimationFrame(tick);
      else changed = false;
    };
    frame = requestAnimationFrame(tick);
  }
  function moved() {
    if (!intent) return;
    window.clearTimeout(timer);
    const y = window.scrollY;
    if (y !== intent.y) {
      const now = performance.now();
      const elapsed = Math.max(16, now - intent.time);
      const speed = Math.max(0, ((y - intent.y) * intent.direction) / elapsed);
      intent.speed = elapsed > 80 || !intent.speed ? speed : 0.35 * intent.speed + 0.65 * speed;
      intent.time = now;
      intent.y = y;
      intent.target = undefined;
    }
    intent.released = false;
    // WebKit can deliver the first scroll more than a second after
    // wheel when the compositor is busy. Only time the short release
    // after the document has actually moved.
    const advanced = (y - intent.start) * intent.direction > 0;
    timer = window.setTimeout(finish, advanced ? 34 : 1600);
  }
  function wheel(event: WheelEvent, previousY: number) {
    if (isStackedLayout() || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey ||
      Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
      (event.target instanceof Element && event.target.closest('.j-messenger'))) return cancel();
    const direction = Math.sign(event.deltaY);
    // A trackpad can send another tick after the glide has begun. Give
    // control back to the reader without forgetting a chapter change.
    if (frame !== undefined) {
      cancelAnimationFrame(frame);
      // The last programmatic scroll may not have fired its event yet.
      previousY = expected;
      frame = undefined;
    }
    if (intent?.direction !== direction) {
      intent = { start: previousY, direction, y: previousY, time: performance.now(), speed: 0, released: false };
    }
    moved();
  }
  function present(y: number, target: number | undefined, switched: boolean) {
    if (!intent) return;
    changed ||= switched;
    // The animation frame can observe an offset before its scroll event.
    if (y !== intent.y) moved();
    // Oversized chapters can be read freely. Still keep the rest of
    // this wheel tick in case it crosses into the next chapter.
    intent.target = target ?? y;
    if (intent.released) finish();
  }
  function reversed(y: number, travel: number, margin: number) {
    return !!intent && travel * intent.direction < 0 && (y - intent.start) * intent.direction >= margin;
  }
  return {
    wheel, moved, present, cancel, reversed,
    get active() {
      return !!intent || frame !== undefined;
    },
  };
}
