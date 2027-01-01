import { isStackedLayout } from '../publicAstridLayout';

// Once an example has opened, its own reading position wins. Before the
// handoff, let a deliberate departure continue to the adjacent heading.
// A short nudge returns to the current one. There is no unclaimed gap.
export function chapterPullDistance(
  start: number,
  y: number,
  target: number,
  changed: boolean,
  adjacent?: number,
) {
  const offset = target - y;
  if (Math.abs(offset) < 1) return 0;
  if (!changed && adjacent !== undefined && (y - start) * offset < 0) {
    const interval = Math.abs(adjacent - target);
    const threshold = Math.min(150, Math.max(76, interval * 0.14));
    if (Math.abs(offset) >= threshold && (adjacent - y) * (y - start) > 0) return adjacent - y;
  }
  return offset;
}

type Gesture = {
  start: number;
  direction: number;
  y: number;
  time: number;
  speed: number;
  wheelTime: number;
  interval: number;
  delta: number;
  peak: number;
  falling: number;
  pending: number;
  released: boolean;
  target?: number;
  adjacent?: number;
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
  let destination = 0;

  function cancel() {
    intent = undefined;
    changed = false;
    window.clearTimeout(timer);
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  }

  // A falling series of wheel deltas identifies the coast before the OS
  // stops sending input. A slow but steady swipe still belongs to the reader.
  function coasting(g: Gesture) {
    return g.falling >= 2 && g.delta <= Math.min(g.peak * 0.68, window.innerHeight * 0.04);
  }

  function finish() {
    const g = intent;
    if (!g || isStackedLayout() || document.hidden || !page.isConnected) return cancel();
    const y = window.scrollY;
    if (y !== g.y) {
      moved();
      return requestRead();
    }
    if ((y - g.start) * g.direction <= 0) return cancel();
    g.released = true;
    // A flick can still be passing intermediate chapters. Wait for the
    // director's decision at this position, never a previous frame's.
    if (g.target === undefined) return requestRead();
    const dy = chapterPullDistance(g.start, y, g.target, changed, g.adjacent);
    window.clearTimeout(timer);
    if (!dy) {
      // WebKit can split a wheel tick across several slow paints.
      changed = false;
      g.released = false;
      timer = window.setTimeout(cancel, 800);
      return;
    }
    destination = y + dy;
    const direction = Math.sign(dy);
    const forward = direction === g.direction;
    // Match incoming velocity at the join and reach zero at the heading.
    // The upper slope bound keeps the Hermite curve monotone on short trips.
    const duration = Math.min(565, 190 + Math.abs(dy) * 0.48);
    const slope = forward ? Math.min(2.6, g.speed * duration / Math.abs(dy)) : 0;
    const join = performance.now();
    const began = Math.max(g.time, join - 16);
    expected = y;
    const tick = (now: number) => {
      if (document.hidden || !page.isConnected) return cancel();
      const actual = window.scrollY;
      const native = (actual - expected) * direction;
      // Let the browser provide as much of each frame as it already has.
      // Never add a second velocity on top of residual trackpad momentum.
      if (native < -1 || (destination - actual) * direction < -1 || (!forward && native > 1)) {
        frame = undefined;
        moved();
        return requestRead();
      }
      const t = Math.min(1, Math.max(0, (now - began) / duration));
      const progress = t * t * (3 - 2 * t) + slope * t * (1 - t) ** 2;
      const arrived = Math.abs(dy * (1 - progress)) < 1;
      const ideal = arrived ? destination : y + dy * progress;
      expected = actual;
      if ((ideal - actual) * direction > 0) {
        expected = ideal;
        window.scrollTo({ top: expected, behavior: 'instant' });
      }
      if (arrived) cancel();
      else frame = requestAnimationFrame(tick);
    };
    // If the release was detected between paints, use the elapsed part
    // of this frame. Waiting for the next RAF adds a visible stationary
    // frame on a busy example change.
    if (forward && join - began >= 8) tick(join);
    else frame = requestAnimationFrame(tick);
  }

  function moved() {
    const g = intent;
    if (!g || frame !== undefined) return;
    const y = window.scrollY;
    if (y === g.y) return;
    window.clearTimeout(timer);
    const now = performance.now();
    const elapsed = Math.max(8, now - g.time);
    const distance = (y - g.y) * g.direction;
    const speed = Math.max(0, distance / elapsed);
    g.speed = elapsed > 80 || !g.speed ? speed : 0.35 * g.speed + 0.65 * speed;
    g.time = now;
    g.y = y;
    g.pending = Math.max(0, g.pending - distance);
    g.target = undefined;
    g.released = false;
    // A discrete mouse wheel has no falling tail. Give it one paint,
    // or a little longer for a steady sequence on a slower device.
    // Wait for split wheel packets only while travel is unaccounted for.
    const grace = Math.min(48, Math.max(22, g.interval * 1.4));
    timer = window.setTimeout(finish, g.pending > 1 ? 128 : grace);
  }

  function wheel(event: WheelEvent, previousY: number) {
    if (isStackedLayout() || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey ||
      (event.target instanceof Element && event.target.closest('.j-messenger'))) return cancel();
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    const direction = Math.sign(event.deltaY);
    const delta = Math.abs(event.deltaY) * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1);
    const now = performance.now();
    const prior = intent?.direction === direction && now - intent.wheelTime < 120 ? intent : undefined;
    if (frame !== undefined) {
      // A diminishing tail stays on the same curve. A stronger burst or
      // any reversal hands control back on this very event.
      if (prior && (destination - expected) * direction > 0 &&
          (coasting(prior) || delta < prior.delta * 0.85) &&
          delta <= Math.min(40, prior.delta * 1.15 + 1)) {
        prior.delta = delta;
        prior.wheelTime = now;
        return;
      }
      cancelAnimationFrame(frame);
      frame = undefined;
      previousY = expected;
      intent = undefined;
    }
    if (!intent || !prior) {
      intent = {
        start: previousY, direction, y: previousY, time: now, speed: 0,
        wheelTime: now, interval: 0, delta, peak: delta, falling: 0, pending: delta, released: false,
      };
    } else {
      if (delta < intent.delta) intent.falling++;
      else if (delta > intent.delta + 1) intent.falling = 0;
      intent.peak = Math.max(intent.peak, delta);
      intent.delta = delta;
      intent.interval = now - intent.wheelTime;
      intent.wheelTime = now;
      intent.pending = delta;
    }
    window.clearTimeout(timer);
    // Expire unconsumed input only. A real scroll starts the short fallback.
    timer = window.setTimeout(finish, intent.y === intent.start ? 1600 : 32);
    moved();
  }

  function present(y: number, target: number | undefined, switched: boolean, adjacent?: number) {
    if (!intent) return;
    changed ||= switched;
    if (frame !== undefined) {
      if (target === undefined) return cancel();
      if (!switched || Math.abs(target - destination) < 1) return;
      // Late momentum can carry a skip into a different chapter.
      cancelAnimationFrame(frame);
      frame = undefined;
    }
    if (y !== intent.y) moved();
    intent.target = target ?? y;
    intent.adjacent = adjacent;
    // Turn back only after release. Forward motion can take over while
    // the trackpad is still coasting, using the very same landing rule.
    const dy = chapterPullDistance(intent.start, y, intent.target, changed, adjacent);
    if (intent.released || (coasting(intent) && dy * intent.direction > 0)) finish();
  }

  function reversed(y: number, travel: number, margin: number) {
    return !!intent && frame === undefined && travel * intent.direction < 0 && (y - intent.start) * intent.direction >= margin;
  }
  return {
    wheel, moved, present, cancel, reversed,
    get active() { return !!intent; },
    get direction() { return intent?.direction ?? 0; },
    get caughtUp() { return !!intent && (intent.pending <= 1 || coasting(intent)); },
  };
}
