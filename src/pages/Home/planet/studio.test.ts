import { afterEach, describe, expect, it, vi } from 'vitest';
import { Group } from 'three';
import { contacts } from '../../../../public/living-planet/src/gestures.js';
import { studio, watchChannel } from '../../../../public/living-planet/src/listening.js';
import { studioOnPlanet } from './planetTime';

describe('the artist’s listening break', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Object.assign(studio, { facing: true, open: 0, groove: 0, pulse: 0, sway: 0, beats: 0 });
  });

  it('switches apps without input, starting at frame zero after a slow decode', () => {
    const images: { onload: () => void; src: string }[] = [];
    vi.stubGlobal('Image', class {
      onload = () => {};
      src = '';
      naturalWidth = 360;
      naturalHeight = 512;
      constructor() { images.push(this); }
    });
    const drawImage = vi.fn();
    const context = new Proxy({ drawImage }, {
      get: (target, key) => key === 'drawImage' ? target.drawImage : () => {},
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    const panel = new Group();
    const display = new Group();
    const watch = watchChannel(panel, display);
    const tick = (t: number, cycle = 0, remaining = 20) => watch(t, { cycle, remaining, u: 2 }, 8);
    studio.facing = false;
    tick(2);
    expect(images).toHaveLength(0);
    studio.facing = true;
    tick(3);
    tick(5);
    expect(images.map(image => image.src)).toEqual(['melih-0.webp']);
    expect(display.visible).toBe(true);
    expect(studio.groove).toBe(0);
    images[0].onload();
    tick(6);
    expect(drawImage.mock.calls[0].slice(0, 5)).toEqual([images[0], 0, 0, 36, 64]);
    tick(8);
    expect(studio.groove).toBe(1);
    expect(display.visible).toBe(false);
    const pulse = studio.pulse;
    tick(8.25);
    expect(studio.pulse * pulse).toBeLessThan(0);
    tick(17);
    expect(studio.groove).toBe(0);
    expect(display.visible).toBe(true);
    tick(18);
    tick(33, 1, 2);
    expect(images).toHaveLength(1);
    tick(45, 2);
    expect(images[1].src).toBe('melih-1.webp');
  });

  it('only offers the close-up on the open side of the cottage', () => {
    expect(studioOnPlanet(Math.PI, 2.4)).toBeNull();
    const room = studioOnPlanet(0, 2.4);
    expect(room?.x).toBeCloseTo(.677, 2);
    expect(room?.y).toBeCloseTo(.48, 2);
  });

  it('keeps the optional close-up distinct from a scroll, turn or cancellation', () => {
    const tap = vi.fn();
    const gesture = contacts({ embed: true, tap, orbit: vi.fn(), zoom: vi.fn() });
    const down = { pointerId: 1, pointerType: 'touch', clientX: 20, clientY: 50 };
    gesture.down(down);
    gesture.move({ ...down, clientY: 80 });
    gesture.up(down);
    gesture.down(down);
    gesture.move({ ...down, clientX: 45 });
    gesture.up(down);
    gesture.down(down);
    gesture.up(down, true);
    expect(tap).not.toHaveBeenCalled();
    gesture.down(down);
    gesture.up(down);
    expect(tap).toHaveBeenCalledTimes(1);
  });
});
