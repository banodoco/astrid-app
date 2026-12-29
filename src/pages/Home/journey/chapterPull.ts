import { isStackedLayout } from '../publicAstridLayout';

// Only finish an approach to a reading position. A wheel step away from
// centre must always escape, even when it sits inside the same radius.
export function chapterPullDistance(start: number, y: number, offset: number, height: number) {
  const distance = Math.abs(offset);
  if (distance < 1 || distance > Math.min(168, height * 0.18)) return 0;
  if (Math.abs(y - start) < 3) return 0;
  if ((y - start) * offset > 0) return offset;
  // A trackpad can coast a few pixels past the centre. Correct a small
  // overshoot only if the gesture began well on the other side.
  return distance <= 36 && Math.abs(y + offset - start) > 48 ? offset : 0;
}

/** Native wheel / trackpad travel first, then a short, interruptible
 * finish. Touch snapping, links, focus and history own their own stops. */
export function createChapterPull(page: HTMLElement) {
  let intent: { start: number; direction: number } | undefined;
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
    for (const note of page.querySelectorAll('.j-story .j-note')) {
      const box = note.getBoundingClientRect();
      if (!box.height || box.height > height) continue;
      const offset = box.top + (box.height - height) / 2;
      const dy = chapterPullDistance(gesture.start, y, offset, height);
      if (!dy) continue;
      intent = undefined;
      const began = performance.now();
      const duration = 180 + Math.abs(dy) * 0.75;
      let expected = y;
      const tick = (now: number) => {
        frame = undefined;
        // A scrollbar drag, focus jump or late native momentum wins.
        if (Math.abs(window.scrollY - expected) > 1 || document.hidden) return;
        const t = Math.min(1, Math.max(0, (now - began) / duration));
        expected = y + dy * t * t * (3 - 2 * t);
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
    const advanced = (window.scrollY - intent.start) * intent.direction > 0;
    timer = advanced ? window.setTimeout(finish, 110) : window.setTimeout(cancel, 800);
  }
  function wheel(event: WheelEvent, previousY: number) {
    const direction = Math.sign(event.deltaY);
    const start = intent?.direction === direction ? intent.start : previousY;
    cancel();
    if (isStackedLayout() || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey ||
      Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
      (event.target instanceof Element && event.target.closest('.j-messenger'))) return;
    intent = { start, direction };
    moved();
  }
  return { wheel, moved, cancel };
}
