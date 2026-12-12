import type { PublicAstridSkySession } from '../publicAstridSkySession';

export const globeRatio = .79 / 1.15;
export const wrap24 = (h: number) => ((h % 24) + 24) % 24;
export const turnHour = (start: number, dx: number, diameter: number) => wrap24(start + 12 * dx / diameter);
export function formatHour(hour: number) {
  const minutes = Math.round(wrap24(hour) * 60) % 1440;
  const pad = (n: number) => String(n).padStart(2, '0');
  return pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60);
}

type Sample = { at: number; x: number };
type Drag = {
  id: number; x: number; y: number; start: number; diameter: number; at: number;
  lastX: number; excursion: number; dragging: boolean;
  artwork: Element;
  captured?: () => void;
  braking: boolean; history: Sample[];
};

// Average recent movement, in globe diameters per second, so a phone and a
// desktop share the same feel. Reversing the stroke sheds the old momentum.
function releaseSpeed(drag: Drag, now: number) {
  const first = drag.history[0];
  const last = drag.history[drag.history.length - 1];
  const elapsed = last.at - first.at;
  const dx = last.x - first.x;
  if (elapsed < 12 || elapsed > 180 || Math.abs(dx) < 12) return 0;
  // A deliberate hold at the endpoint means "stay here".
  const grip = Math.min(1, Math.max(0, (100 - (now - last.at)) / 70));
  const speed = 1000 * Math.abs(dx) / (elapsed * drag.diameter);
  const threshold = Math.max(.65, 220 / drag.diameter);
  // Ease into a ceiling of 1.5 diameters/s. Even the quickest flick
  // carries at most another 4.88 clock hours over 0.97 seconds.
  const excess = Math.max(0, speed * grip - threshold);
  return Math.sign(dx) * 1.5 * Math.tanh(excess / 1.5);
}

// Exact integral of exponential drag plus a small constant friction term.
// Speed reaches zero at a finite time, without a final snap or frame-rate bias.
function coastFrom(hour: number, speed: number) {
  const tau = .32, friction = .075;
  const initial = Math.abs(speed) + friction;
  const duration = tau * Math.log(initial / friction);
  let previous: number | undefined;
  let t = 0;
  return (now: number) => {
    const elapsed = Math.max(0, (now - (previous ?? now)) / 1000);
    previous = now;
    // Drop time lost to stalls instead of jumping to the far side. Since
    // velocity only decreases, this bounds each visible step to 12 degrees.
    const velocity = initial * Math.exp(-t / tau) - friction;
    const step = velocity > 0 ? 12 / (180 * velocity) : duration;
    t = Math.min(duration, t + Math.min(elapsed, step));
    const distance = initial * tau * (1 - Math.exp(-t / tau)) - friction * t;
    return { hour: wrap24(hour + Math.sign(speed) * 12 * distance), done: t >= duration };
  };
}

export function attachDial(surface: HTMLElement, session: PublicAstridSkySession,
  actions: { steer?(active: boolean): void; tap(x: number, y: number): void; capture?(x: number, y: number): (() => void) | undefined },
  announce: () => void,
  allowCoast = true,
) {
  let drag: Drag | undefined;
  let frame = 0;
  let pending: number | undefined;
  let released = false;
  let coast: ReturnType<typeof coastFrom> | undefined;
  let ownWrite = false;
  let steering = false;
  const steer = (value: boolean) => {
    if (steering === value) return;
    steering = value;
    actions.steer?.(value);
  };
  const clearDrag = () => {
    const id = drag?.id;
    drag = undefined;
    delete surface.dataset.dragging;
    if (id !== undefined && surface.hasPointerCapture?.(id)) surface.releasePointerCapture(id);
  };
  const cancel = () => {
    steer(false);
    clearDrag();
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    pending = undefined;
    released = false;
    coast = undefined;
  };
  const flush = (now: number) => {
    frame = 0;
    const spin = coast?.(now);
    const value = spin?.hour ?? pending;
    pending = undefined;
    if (value !== undefined && Math.abs(session.getSnapshot().hours - value) > 1e-8) {
      ownWrite = true;
      try { session.setManualHours(value); } finally { ownWrite = false; }
    }
    if (coast && !spin?.done) {
      frame = requestAnimationFrame(flush);
    } else {
      coast = undefined;
      if (released) { steer(false); announce(); }
      released = false;
    }
  };
  // A preview change supersedes a drag. A replay tick is allowed until first user write.
  let previous = session.getSnapshot();
  const unsubscribe = session.subscribe(() => {
    const next = session.getSnapshot();
    if (!next.visible || next.reducedMotion !== previous.reducedMotion ||
        (!ownWrite && (next.settings !== previous.settings || (!!next.replay && !previous.replay)))) cancel();
    previous = next;
  });
  const start = (e: PointerEvent) => {
    if (drag || !e.isPrimary || e.button !== 0 || !(e.target instanceof Node) ||
        !surface.contains(e.target)) { cancel(); return; }
    // A stable stage can own a gesture across the poster-to-WebGL handoff.
    // The projected diameter belongs to its scaled artwork, not the stage.
    const live = surface.querySelector('.astrid-vision-planet-canvas');
    const artwork = live?.getBoundingClientRect().width ? live : surface.querySelector('img') ?? surface;
    const r = artwork.getBoundingClientRect();
    const diameter = r.height * globeRatio;
    if (!diameter) return;
    // A wing can travel a finger-width before release, even beyond the rim.
    const captured = actions.capture?.(e.clientX, e.clientY);
    if (!captured && Math.hypot(e.clientX - r.left - r.width/2, e.clientY - r.top - r.height/2) > diameter*.64) return;
    const braking = !!coast;
    // The new grab can arrive before the first post-release frame. Stop the
    // coast, but commit the previous finger's endpoint before anchoring again.
    if (braking) { coast = undefined; released = false; }
    if (frame) { cancelAnimationFrame(frame); flush(e.timeStamp); }
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, start: session.getSnapshot().hours, diameter,
      at: e.timeStamp, lastX: e.clientX, excursion: 0, dragging: false,
      artwork, captured, braking, history: [{ at: e.timeStamp, x: e.clientX }] };
  };
  const move = (e: PointerEvent) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    // Count the furthest displacement. Small touch jitter should not add up
    // to a drag just because the device samples at a higher frequency.
    drag.excursion = Math.max(drag.excursion, Math.hypot(dx, dy));
    // Some devices round only the final pointerup coordinates. Keep the
    // precise release position, but don't treat subpixel rounding as reversal.
    const delta = Math.abs(e.clientX - drag.lastX);
    if (delta > 0 && (e.type !== 'pointerup' || delta >= 1)) {
      const samples = drag.history;
      const last = samples[samples.length - 1];
      if (samples.length > 1 && (e.clientX - last.x) * (last.x - samples[samples.length - 2].x) < 0) {
        samples.splice(0, samples.length - 1);
      }
      samples.push({ at: e.timeStamp, x: e.clientX });
      while (samples.length > 2 && e.timeStamp - samples[0].at > 96) samples.shift();
    }
    const previousX = drag.lastX;
    drag.lastX = e.clientX;
    if (!drag.dragging) {
      if (Math.hypot(dx, dy) < 8) return;
      if (Math.abs(dx) <= 1.3 * Math.abs(dy)) { cancel(); return; }
      drag.dragging = true;
      steer(true);
      surface.dataset.dragging = 'true';
      if (e.type === 'pointermove') surface.setPointerCapture?.(e.pointerId);
    }
    // Integrate each part of the gesture at the scale actually displayed.
    // Zooming in mid-drag must not stretch earlier samples or fling the globe.
    const diameter = drag.artwork.getBoundingClientRect().height * globeRatio;
    if (diameter > 0 && diameter !== drag.diameter) {
      drag.start = turnHour(drag.start, previousX - drag.x, drag.diameter);
      drag.x = previousX;
      drag.diameter = diameter;
    }
    pending = turnHour(drag.start, e.clientX - drag.x, drag.diameter);
    if (!frame) frame = requestAnimationFrame(flush);
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== drag?.id) return;
    move(e);
    if (!drag) return;
    if (drag.dragging) {
      released = true;
      const speed = releaseSpeed(drag, e.timeStamp);
      if (allowCoast && speed && pending !== undefined && !session.getSnapshot().reducedMotion) {
        coast = coastFrom(pending, speed);
      }
    } else if (drag.braking) {
      steer(false);
      announce();
    } else if (drag.excursion < 6 && e.timeStamp - drag.at < 300) {
      if (drag.captured) drag.captured();
      else actions.tap(e.clientX, e.clientY);
    }
    clearDrag();
  };
  // A touch on the poster initially has implicit capture. Moving capture to
  // its stage sends a bubbling lostpointercapture from that child.
  const lost = (e: PointerEvent) => {
    if (e.target === surface && e.pointerId === drag?.id) cancel();
  };
  const abort = new AbortController();
  const options = { signal: abort.signal, passive: true, capture: true };
  window.addEventListener('pointerdown', start, options);
  window.addEventListener('pointermove', move, options);
  window.addEventListener('pointerup', end, options);
  window.addEventListener('pointercancel', cancel, options);
  surface.addEventListener('lostpointercapture', lost, options);
  // During pointerdown the previously focused button blurs. Listening in
  // capture phase would cancel the new drag when focus leaves that button.
  window.addEventListener('blur', cancel, { signal: abort.signal });
  for (const name of ['scroll', 'resize', 'pagehide']) window.addEventListener(name, cancel, options);
  return () => { abort.abort(); unsubscribe(); cancel(); };
}
