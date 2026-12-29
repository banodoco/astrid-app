import { entryLine } from './journeyMotion';
import { isStackedLayout } from '../publicAstridLayout';

// Only finish an approach to a reading position. A wheel step away from
// centre must always escape, even when it sits inside the same radius.
export function chapterPullDistance(start: number, y: number, offset: number, height: number, finale = false) {
  const distance = Math.abs(offset);
  // Vision is a whole sheet rising into view. Once it owns the scene,
  // carry a downward approach to its leading edge. A turn back toward
  // the editor, or scrolling within an oversized sheet, remains native.
  const closing = finale && offset > 0 && y > start;
  const reach = closing ? height * entryLine(5, false) : Math.min(480, height * 0.42);
  if (distance < 1 || distance > reach) return 0;
  if (Math.abs(y - start) < 3) return 0;
  if ((y - start) * offset > 0) return offset;
  // A trackpad can coast a few pixels past the centre. Correct a small
  // overshoot only if the gesture began well on the other side.
  return distance <= Math.min(120, height * 0.12) && Math.abs(y + offset - start) > 64 ? offset : 0;
}

/** Native wheel / trackpad travel first, then a short, interruptible
 * finish. Touch snapping, links, focus and history own their own stops. */
export function createChapterPull(page: HTMLElement) {
  let intent: { start: number; direction: number; y: number; time: number; speed: number } | undefined;
  let timer: number | undefined;
  let frame: number | undefined;
  function cancel() {
    intent = undefined;
    window.clearTimeout(timer);
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  }
  function finish() {
    const gesture = intent;
    if (!gesture || isStackedLayout() || document.hidden || !page.isConnected) return cancel();
    const y = window.scrollY;
    if ((y - gesture.start) * gesture.direction <= 0) return cancel();
    const height = window.innerHeight;
    // The note itself is fixed in document flow. Its children have a
    // small scroll-linked translation and would give a moving target.
    const offsets: number[] = [];
    if (!page.hasAttribute('data-tall-opening')) offsets.push(-y);
    for (const note of page.querySelectorAll('.j-story .j-note')) {
      const box = note.getBoundingClientRect();
      if (!box.height || box.height > height) continue;
      offsets.push(box.top + (box.height - height) / 2);
    }
    const finale = page.querySelector('.j-finale')?.getBoundingClientRect();
    const closing = finale?.height ? Math.min(finale.top, document.documentElement.scrollHeight - height - y) : undefined;
    if (closing !== undefined) offsets.push(closing);
    for (const offset of offsets.sort((a, b) => Math.abs(a) - Math.abs(b))) {
      const dy = chapterPullDistance(gesture.start, y, offset, height, offset === closing);
      if (!dy) continue;
      intent = undefined;
      // Hand native travel to a Hermite curve with a matching first
      // tangent and zero exit speed. Bound large wheel deltas and start
      // a short overshoot correction from rest, never in reverse.
      const duration = 240 + Math.abs(dy) * 0.6;
      const slope = dy * gesture.direction > 0
        ? Math.min(1.65, (gesture.speed * duration) / Math.abs(dy))
        : 0;
      const began = performance.now();
      let painted = false;
      let expected = y;
      const tick = (now: number) => {
        frame = undefined;
        // A scrollbar drag, focus jump or late native momentum wins.
        if (document.hidden) return;
        if (Math.abs(window.scrollY - expected) > 1) {
          // A delayed native wheel sample landed before the first paint.
          if (!painted && (window.scrollY - y) * gesture.direction > 0) {
            intent = gesture;
            moved();
          }
          return;
        }
        painted = true;
        const t = Math.min(1, Math.max(0, (now - began) / duration));
        const progress = t * t * (3 - 2 * t) + slope * t * (1 - t) ** 2;
        expected = y + dy * progress;
        window.scrollTo({ top: expected, behavior: 'instant' });
        if (t < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
      return;
    }
    // A native wheel animation can deliver another scroll sample after
    // an unusually slow paint, even if the first stopped outside range.
    timer = window.setTimeout(cancel, 800);
  }
  function moved() {
    if (!intent) return;
    window.clearTimeout(timer);
    // WebKit can deliver wheel well before its first scroll. Only time
    // the release once the document has moved. The next frame is then
    // free to paint the correction without racing a second timer.
    const y = window.scrollY;
    if (y !== intent.y) {
      const now = performance.now();
      const elapsed = Math.max(16, now - intent.time);
      const speed = Math.max(0, ((y - intent.y) * intent.direction) / elapsed);
      intent.speed = elapsed > 80 || !intent.speed ? speed : 0.35 * intent.speed + 0.65 * speed;
      intent.time = now;
      intent.y = y;
    }
    const advanced = (y - intent.start) * intent.direction > 0;
    // WebKit can deliver the first scroll more than a second after
    // wheel when the compositor is busy. This is only an expiry for
    // unconsumed input. A scroll immediately switches to the short
    // release, and new input cancels both. Check the actual position
    // on expiry too, in case the scroll event itself is still queued.
    timer = window.setTimeout(finish, advanced ? 34 : 1600);
  }
  function wheel(event: WheelEvent, previousY: number) {
    const direction = Math.sign(event.deltaY);
    const prior = intent?.direction === direction ? intent : undefined;
    cancel();
    if (isStackedLayout() || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey ||
      Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
      (event.target instanceof Element && event.target.closest('.j-messenger'))) return;
    intent = prior ?? { start: previousY, direction, y: previousY, time: performance.now(), speed: 0 };
    moved();
  }
  return { wheel, moved, cancel };
}
