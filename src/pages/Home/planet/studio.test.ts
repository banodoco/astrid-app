import { afterEach, describe, expect, it, vi } from 'vitest';
import { Group, type Mesh, type ShaderMaterial, type PlaneGeometry } from 'three';
import { contacts } from '../../../../public/living-planet/src/gestures.js';
import { studio, watchChannel } from '../../../../public/living-planet/src/listening.js';
import { breakLength, listeningPose } from '../../../../public/living-planet/src/listeningTime.js';
import { studioOnPlanet } from './planetTime';

describe('the artist’s listening break', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Object.assign(studio, { facing: true, ...listeningPose(0, 0) });
  });

  it('lets the artist watch for a moment before building up to a full nod', () => {
    const pose = (seconds: number) => listeningPose(.42 + 1 + seconds, 10);
    expect(pose(-.99)).toMatchObject({ open: 1, groove: 0, notes: false });
    expect(pose(0).press).toBeCloseTo(1);
    expect(pose(.5).groove).toBeLessThan(.05);
    expect(pose(1.9).notes).toBe(false);
    expect(pose(2.1).notes).toBe(true);
    expect(pose(1).groove).toBeLessThan(pose(2).groove);
    expect(pose(2).groove).toBeLessThan(pose(3).groove);
    expect(pose(3).groove).toBeLessThan(pose(4).groove);
    expect(pose(4).groove).toBe(1);
    expect(pose(10)).toMatchObject({ groove: 0, notes: false });
    expect(breakLength(10)).toBeCloseTo(11.84);
  });

  it('switches apps without input, starting at frame zero after a slow decode', () => {
    const images: { onload: () => void; src: string }[] = [];
    vi.stubGlobal('Image', class {
      onload = () => {};
      src = '';
      naturalWidth = 360;
      naturalHeight = 960;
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
    expect(images.map(image => image.src)).toEqual(['melih-0.webp?v=2']);
    expect(display.visible).toBe(true);
    expect(studio.groove).toBe(0);
    images[0].onload();
    tick(6);
    const screen = panel.getObjectByName('studio-watch-channel')?.children[0] as Mesh<PlaneGeometry, ShaderMaterial>;
    const { frame, reel } = screen.material.uniforms;
    const upload = reel.value.version;
    expect(reel.value.image).toBe(images[0]);
    expect(frame.value).toBe(-1);
    tick(7.41);
    expect(frame.value).toBe(-1);
    expect(display.visible).toBe(false);
    expect(studio.groove).toBe(0);
    tick(7.43);
    expect(frame.value).toBe(0);
    tick(11.42);
    expect(studio.groove).toBeCloseTo(1);
    expect(frame.value).toBe(60);
    expect(reel.value.version).toBe(upload);
    expect(drawImage).not.toHaveBeenCalled();
    const pulse = studio.pulse;
    tick(11.67);
    expect(studio.pulse * pulse).toBeLessThan(0);
    tick(17.9);
    expect(studio.groove).toBe(0);
    expect(display.visible).toBe(true);
    tick(18);
    tick(33, 1, 11.7);
    expect(images).toHaveLength(1);
    tick(45, 2);
    expect(images[1].src).toBe('melih-1.webp?v=2');
  });

  it('only plays the scene when the open wall faces the visitor', () => {
    expect(studioOnPlanet(Math.PI, 2.4)).toBeNull();
    const room = studioOnPlanet(0, 2.4);
    expect(room?.x).toBeCloseTo(.677, 2);
    expect(room?.y).toBeCloseTo(.48, 2);
  });

  it('never treats a tap or turn on the embedded planet as a request to open something', () => {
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
    expect(tap).not.toHaveBeenCalled();
  });
});
