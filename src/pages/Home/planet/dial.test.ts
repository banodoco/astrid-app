// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPublicAstridSkySession } from '../publicAstridSkySession';
import { attachDial, formatHour, globeRatio, turnHour } from './dial';

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach(stop => stop()); vi.restoreAllMocks(); });

function setup({ allowCoast = true, reducedMotion = false, pointerType = 'mouse', wrapped = false } = {}) {
  const session = createPublicAstridSkySession({ environment: { visible: true, reducedMotion, phone: false } });
  session.setManualHours(23.5);
  const write = vi.spyOn(session, 'setManualHours');
  const target = document.createElement(wrapped || reducedMotion ? 'img' : 'canvas');
  const canvas = document.body.appendChild(wrapped ? document.createElement('div') : target);
  if (wrapped) canvas.appendChild(target);
  const d = 300 / globeRatio;
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, d, d));
  const actions = { steer: vi.fn(), capture: vi.fn(), tap: vi.fn() };
  const announce = vi.fn();
  let callback: FrameRequestCallback | undefined;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(fn => { callback = fn; return 1; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { callback = undefined; });
  const dispose = attachDial(canvas, session, actions, announce, allowCoast);
  cleanups.push(() => { dispose(); canvas.remove(); });
  function pointer(type: string, x = 0, y = 0, at = 0) {
    const event = new PointerEvent('pointer' + type, {
      pointerId: 1, pointerType, clientX: 190 + x, clientY: 190 + y, isPrimary: true,
    });
    Object.defineProperty(event, 'timeStamp', { value: at });
    (canvas.firstElementChild ?? canvas).dispatchEvent(event);
  }
  function frame(at = 0) {
    const run = callback;
    callback = undefined;
    run?.(at);
    return session.getSnapshot().hours;
  }
  function flick(dx = 60, hold = 0) {
    pointer('down');
    pointer('move', dx / 2, 0, 40);
    pointer('move', dx, 0, 80);
    pointer('up', dx, 0, 80 + hold);
  }
  return { session, pointer, write, actions, announce, frame, dispose, flick, surface: canvas };
}

describe('planet dial', () => {
  it('maps two diameters to one day and wraps in both directions', () => {
    expect(turnHour(23.5, 50, 300)).toBe(1.5);
    expect(turnHour(1.5, -50, 300)).toBe(23.5);
    expect(turnHour(12, 600, 300)).toBe(12);
    expect(formatHour(23.999)).toBe('00:00');
  });
  it('keeps the moving wing under the initial press, unless the visitor drags', () => {
    const { pointer, actions } = setup();
    const wing = vi.fn();
    actions.capture.mockReturnValue(wing);
    pointer('down', 165, 118);
    pointer('up', 166, 118, 130);
    expect(wing).toHaveBeenCalledTimes(1);
    pointer('down');
    pointer('move', 32);
    pointer('up', 32);
    expect(wing).toHaveBeenCalledTimes(1);
    expect(actions.tap).not.toHaveBeenCalled();
  });
  it('batches drag updates and commits the released position without tapping', () => {
    const { pointer, write, actions, announce, frame } = setup();
    pointer('down');
    pointer('move', 12);
    pointer('move', 24);
    pointer('up', 50);
    expect(write).not.toHaveBeenCalled();
    frame();
    expect(write).toHaveBeenCalledExactlyOnceWith(1.5);
    expect(actions.tap).not.toHaveBeenCalled();
    expect(announce).toHaveBeenCalledTimes(1);
  });
  it('lets vertical scrolling win, ignores ambiguous motion and keeps taps separate', () => {
    const { pointer, write, actions, frame } = setup();
    pointer('down'); pointer('move', 0, 200); pointer('up', 40, 200);
    pointer('down'); pointer('up', 7);
    pointer('down'); pointer('up', 1);
    frame();
    expect(actions.tap).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
  });
  it('continues a drag when the pause button loses focus, but cancels on window blur', () => {
    const { pointer, write, frame } = setup();
    const button = document.body.appendChild(document.createElement('button'));
    cleanups.push(() => button.remove());
    button.focus();
    pointer('down');
    button.blur();
    pointer('move', 50);
    pointer('up', 50);
    frame();
    expect(write).toHaveBeenCalledExactlyOnceWith(1.5);
    pointer('down');
    pointer('move', 100);
    window.dispatchEvent(new Event('blur'));
    pointer('up', 100);
    frame();
    expect(write).toHaveBeenCalledTimes(1);
  });
  it('drops pending work on preview takeover and cancellation', () => {
    const { session, pointer, write, frame } = setup();
    pointer('down'); pointer('move', 40);
    session.patchSettings({ hours: 1 });
    frame();
    pointer('down'); pointer('move', 45); pointer('cancel');
    frame();
    expect(write).not.toHaveBeenCalled();
    expect(session.getSnapshot().hours).toBe(1);
  });
  it.each(['mouse', 'touch'])('slows a %s flick across midnight, then settles and announces once', pointerType => {
    const { frame, flick, write, announce, actions } = setup({ pointerType });
    flick();
    const start = frame(80);
    const a = frame(180), b = frame(280), c = frame(380);
    expect(start).toBeCloseTo(1.9);
    expect(a).toBeGreaterThan(start);
    expect(b - a).toBeLessThan(a - start);
    expect(c - b).toBeLessThan(b - a);
    expect(c).toBeGreaterThan(b);
    expect(announce).not.toHaveBeenCalled();
    for (let t = 400; t < 1500; t += 20) frame(t);
    const end = frame(1500);
    expect(end).toBeGreaterThan(c);
    const writes = write.mock.calls.length;
    expect(frame(2000)).toEqual(end);
    expect(write).toHaveBeenCalledTimes(writes);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(actions.tap).not.toHaveBeenCalled();
  });

  it('ignores subpixel rounding on touch release when estimating velocity', () => {
    const { frame, pointer } = setup({ pointerType: 'touch' });
    pointer('down');
    pointer('move', 60.25, 0, 80);
    pointer('up', 60, 0, 85);
    const released = frame(90);
    expect(released).toBeCloseTo(1.9);
    expect(frame(200)).toBeGreaterThan(released);
  });

  it('keeps a fast phone swipe from landing back on the starting meridian', () => {
    const { frame, flick, announce } = setup({ pointerType: 'touch' });
    // A 245 px swipe across this 300 px disc used to complete a full turn.
    flick(245);
    const released = frame(80);
    expect(released).toBeCloseTo(9.3);
    for (let t = 96; t <= 992; t += 16) frame(t);
    expect(announce).not.toHaveBeenCalled();
    for (let t = 1008; t <= 1088; t += 16) frame(t);
    const stopped = frame(1104);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(stopped - released).toBeGreaterThan(4.5);
    expect(stopped - released).toBeLessThan(5);
    expect(frame(1600)).toBe(stopped);
  });

  it.each([-1, 1])('bounds a stalled coast in direction %i without skipping ahead', direction => {
    const { frame, flick, announce } = setup();
    flick(245 * direction);
    const released = frame(80);
    let last = released;
    for (const t of [680, 696, 896, 1346, 1796, 2246, 2696, 3146, 3596, 4046, 4496, 4946]) {
      const current = frame(t);
      const step = (current - last) * direction;
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step * 15).toBeLessThanOrEqual(12);
      if (t === 680) expect(step).toBeGreaterThan(0);
      if (t === 696) expect(step).toBeLessThan(.3);
      last = current;
    }
    expect(announce).toHaveBeenCalledTimes(1);
    expect((last - released) * direction).toBeCloseTo(4.88, 2);
  });

  it('coasts in the release direction, farther at speed, independent of frame rate', () => {
    const distance = (dx: number, interval: number) => {
      const { frame, flick, dispose } = setup();
      flick(dx);
      const start = frame(0);
      for (let t = interval; t < 1600; t += interval) frame(t);
      const end = frame(1700);
      dispose();
      return end - start;
    };
    expect(distance(60, 33)).toBeCloseTo(distance(60, 8), 6);
    expect(distance(60, 16)).toBeGreaterThan(distance(35, 16));
    expect(distance(-60, 16)).toBeCloseTo(-distance(60, 16), 6);
  });

  it.each([
    { mode: 'slow placement', dx: 16 },
    { mode: 'held release', dx: 60, hold: 125 },
    { mode: 'paused', dx: 60, allowCoast: false },
    { mode: 'reduced-motion poster', dx: 60, reducedMotion: true },
  ])('does not overshoot on $mode', ({ dx, hold, allowCoast, reducedMotion }) => {
    const { frame, flick, write, announce } = setup({ allowCoast, reducedMotion });
    flick(dx, hold);
    frame(90);
    expect(frame(1600)).toBeCloseTo(turnHour(23.5, dx, 300));
    expect(write).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('brakes immediately on contact, suppressing the brake tap but allowing a fresh one', () => {
    const { frame, pointer, flick, actions } = setup({ pointerType: 'touch' });
    flick();
    frame(80);
    const held = frame(180);
    pointer('down', 0, 0, 185);
    expect(frame(200)).toBe(held);
    pointer('up', 0, 0, 215);
    expect(frame(500)).toBe(held);
    expect(actions.tap).not.toHaveBeenCalled();
    pointer('down', 0, 0, 520); pointer('up', 0, 0, 575);
    expect(actions.tap).toHaveBeenCalledTimes(1);
  });

  it('can reverse a spinning globe with one grab, starting at its current position', () => {
    const { frame, pointer, flick, actions } = setup();
    flick();
    frame(80);
    const held = frame(140);
    pointer('down', 0, 0, 150);
    pointer('move', -15, 0, 260);
    pointer('up', -15, 0, 265);
    expect(frame(300)).toBeCloseTo(held - .6);
    expect(frame(600)).toBeCloseTo(held - .6);
    expect(actions.tap).not.toHaveBeenCalled();
  });

  it.each(['external selection', 'scroll', 'unmount'])('cancels the coast on %s', reason => {
    const { frame, flick, write, session, dispose } = setup();
    flick();
    frame(80); frame(140);
    if (reason === 'unmount') dispose();
    else if (reason === 'scroll') window.dispatchEvent(new Event('scroll'));
    else session.patchSettings({ hours: 16.75 });
    const latest = session.getSnapshot().hours;
    expect(frame(300)).toBe(latest);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('accepts a short tap with tiny back-and-forth touch sensor noise', () => {
    const { pointer, actions, write, frame } = setup({ pointerType: 'touch' });
    pointer('down');
    for (let t = 1; t < 9; t++) pointer('move', t % 2 ? 1 : -1, 0, t * 9);
    pointer('up', 0, 0, 82);
    frame(90);
    expect(actions.tap).toHaveBeenCalledExactlyOnceWith(190, 190);
    expect(write).not.toHaveBeenCalled();
  });

  it('keeps the released longitude when the next grab beats the first slow frame', () => {
    const { pointer, actions, frame, flick, announce } = setup({ pointerType: 'touch' });
    flick();
    pointer('down', 0, 0, 88);
    pointer('up', 0, 0, 96);
    expect(frame(200)).toBeCloseTo(1.9);
    expect(frame(1600)).toBeCloseTo(1.9);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(actions.tap).not.toHaveBeenCalled();
  });

  it('uses the last direction of a continuous reversing stroke', () => {
    const { pointer, frame } = setup();
    pointer('down'); pointer('move', 75, 0, 60); pointer('move', 42, 0, 92);
    pointer('up', 40, 0, 101);
    expect(frame(105)).toBeCloseTo(1.1);
    expect(frame(210)).toBeLessThan(1.1);
    expect(frame(315)).toBeGreaterThan(23);
    for (let t = 331; t < 1900; t += 16) frame(t);
    const stop = frame(1900);
    expect(stop).toBeGreaterThan(20);
    expect(stop).toBeLessThan(22);
    expect(frame(2400)).toBe(stop);
  });

  it('drops a cancelled touch without launching its release velocity', () => {
    const { pointer, frame, write, actions, announce } = setup({ pointerType: 'touch' });
    pointer('down'); pointer('move', 30, 0, 40);
    const held = frame(50);
    pointer('move', 60, 0, 70); pointer('cancel', 60, 0, 75); pointer('up', 60, 0, 90);
    expect(frame(1300)).toBe(held);
    expect(actions.tap).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('carries a touch through poster handoff and ignores loss of child capture', () => {
    const { surface, pointer, frame, actions } = setup({ wrapped: true, pointerType: 'touch' });
    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 265, 265));
    pointer('down');
    pointer('move', 30);
    expect(surface.dataset.dragging).toBe('true');
    const poster = surface.firstElementChild!;
    poster.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: 1, bubbles: true }));
    const live = document.createElement('canvas');
    live.className = 'astrid-vision-planet-canvas';
    const width = 400 / globeRatio;
    vi.spyOn(live, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, width * 1.24, width));
    surface.prepend(live);
    pointer('up', 50);
    expect(surface.dataset.dragging).toBeUndefined();
    expect(frame()).toBeCloseTo(1.5);
    pointer('down'); pointer('up', 50);
    expect(frame()).toBeCloseTo(3);
    pointer('down'); pointer('up');
    expect(actions.tap).toHaveBeenCalledTimes(1);
  });
});

it('preserves earlier movement as the planet grows under a drag', () => {
  const { pointer, frame, surface } = setup({ allowCoast: false });
  pointer('down');
  pointer('move', 30);
  expect(frame()).toBeCloseTo(.7);
  const size = 600 / globeRatio;
  vi.mocked(surface.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, size, size));
  pointer('up', 60);
  expect(frame()).toBeCloseTo(1.3);
});

it('counts inertia, a held brake and cancellation as part of the same turn',()=>{
 const {pointer,actions,flick,frame}=setup()
 flick()
 frame(90);frame(120)
 expect(actions.steer.mock.calls).toEqual([[true]])
 pointer('down',0,0,130)
 frame(5000)
 expect(actions.steer.mock.calls).toEqual([[true]])
 pointer('up',0,0,5100)
 expect(actions.steer.mock.calls).toEqual([[true],[false]])
 flick()
 for(let n=0;n<100;n++)frame(5200+n*17)
 expect(actions.steer.mock.calls).toEqual([[true],[false],[true],[false]])
 pointer('down');pointer('move',15);pointer('cancel')
 expect(actions.steer).toHaveBeenLastCalledWith(false)
})
