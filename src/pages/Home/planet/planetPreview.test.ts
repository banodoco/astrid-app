import { afterEach, describe, expect, it, vi } from 'vitest';
import { afterFirstDraw } from './firstFrame.js';
import { gridRows, handoffCols, previewColumns, previewFrame, previewProgress, previewSteps, projectPlanet } from './planetPreview';

function silhouette(hour: number, compact: boolean) {
  const width = handoffCols, height = gridRows(width);
  const data = new Uint8ClampedArray(width * height * 4);
  projectPlanet({ width, height, data, colorSpace: 'srgb' }, hour, compact);
  return data.filter((_, i) => i % 4 === 3);
}

describe('Vision loading surface', () => {
  it.each([true, false])('tracks fractional hours through midnight (compact %s)', compact => {
    const midnight = silhouette(0, compact);
    expect(silhouette(24, compact)).toEqual(midnight);
    // Compare coverage, not colour. A fixed poster could simply get darker.
    const shortlyAfter = silhouette(.12, compact);
    const changed = shortlyAfter.filter((alpha, i) => alpha !== midnight[i]).length;
    expect(changed).toBeGreaterThan(0);
    expect(changed).toBeLessThan(200);
    expect(silhouette(9, compact)).not.toEqual(midnight);
  });

  it('uses the camera of each engine for the balloon above the island', () => {
    const balloonCenter = (hour: number, compact: boolean) => {
      const row = silhouette(hour, compact).slice(0, handoffCols * 19);
      const x = row.reduce((sum, alpha, i) => sum + alpha * (i % handoffCols), 0);
      return x / row.reduce((sum, alpha) => sum + alpha, 0) / handoffCols;
    };
    expect(balloonCenter(4, false)).toBeLessThan(.25);
    expect(balloonCenter(16, false)).toBeGreaterThan(.7);
    expect(balloonCenter(4, true)).toBeGreaterThan(.7);
    expect(balloonCenter(4, true)).toBeCloseTo(balloonCenter(16, true), 2);
  });

  it('shares the detail across the whole reveal and eases off in the last quarter', () => {
    const halfway = previewFrame(.5);
    expect(halfway.preview).toBeCloseTo(.5);
    expect(halfway.live).toBe(1);
    expect(previewFrame(.75).preview).toBeLessThan(.2);
    const widths = Array.from({ length: previewSteps + 1 }, (_, step) => previewColumns(step));
    const advances = widths.slice(1).map((w, index) => w - widths[index]);
    expect(Math.max(...advances) - Math.min(...advances)).toBeLessThanOrEqual(1);
    expect(widths[0]).toBe(44);
    expect(widths[previewSteps]).toBe(handoffCols);
  });

  it('takes 900 ms of visible motion from the first prepared frame to full detail', () => {
    let progress = 0;
    for (let frame = 0; frame < 44; frame++) progress = previewProgress(progress, 20);
    expect(progress).toBeCloseTo(880 / 900);
    expect(previewProgress(progress, 20)).toBeCloseTo(1);
  });

  it('absorbs a single stall but still hands off at full detail on a slow display', () => {
    expect(previewProgress(0, 400, 16)).toBeCloseTo(40 / 900);
    // Even six widely spaced paints must be enough to hand off the scene.
    let progress = 0;
    let previous = 0;
    const painted = new Set<number>();
    for (const elapsed of [0, 600, 570, 670, 590, 650, 540]) {
      progress = previewProgress(progress, elapsed, previous);
      previous = elapsed;
      if (progress === 1) break;
      painted.add(previewFrame(progress).step);
    }
    expect(progress).toBe(1);
    expect(painted.size).toBeGreaterThanOrEqual(5);
    expect([...painted].at(-1)).toBe(previewSteps);
  });

  it.each([16, 33, 100])('resolves once at %i ms per frame, even after a blocked frame', delta => {
    let progress = 0;
    const steps = new Set<number>();
    for (let frame = 0; frame < 60 && progress < 1; frame++) {
      const previous = previewFrame(progress);
      progress = previewProgress(progress, frame === 3 ? 400 : delta);
      const next = previewFrame(progress);
      expect(next.step).toBeGreaterThanOrEqual(previous.step);
      expect(next.step - previous.step).toBeLessThanOrEqual(2);
      expect(next.grain).toBeLessThanOrEqual(previous.grain);
      expect(next.live).toBeGreaterThanOrEqual(previous.live);
      expect(next.preview).toBeLessThanOrEqual(previous.preview);
      expect(next.preview + next.live).toBeGreaterThanOrEqual(1);
      steps.add(next.step);
    }
    expect(steps.size).toBeGreaterThanOrEqual(9);
    expect(previewFrame(progress)).toEqual({ step: previewSteps, live: 1, preview: 0, grain: 0 });
    expect(previewProgress(0, -100)).toBe(0);
    expect(previewProgress(1, delta)).toBe(1);
  });
});

describe('first GPU frame', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('waits without blocking and ignores a retired frame', () => {
    let frame = () => {};
    vi.stubGlobal('requestAnimationFrame', (tick: () => void) => { frame = tick; return 1; });
    vi.stubGlobal('cancelAnimationFrame', () => { frame = () => {}; });
    const ready = vi.fn();
    const gl = {
      SYNC_GPU_COMMANDS_COMPLETE: 0x9117, TIMEOUT_EXPIRED: 1, isContextLost: () => false,
      fenceSync: () => ({}), flush: vi.fn(), deleteSync: vi.fn(),
      clientWaitSync: vi.fn().mockReturnValue(1),
    };
    const cancel = afterFirstDraw(gl, ready);
    frame();
    expect(gl.clientWaitSync).toHaveBeenCalledWith(expect.anything(), 0, 0);
    cancel();
    frame();
    expect(ready).not.toHaveBeenCalled();
    afterFirstDraw(gl, ready);
    for (let i = 0; i < 80; i++) frame();
    expect(ready).not.toHaveBeenCalled();
    gl.clientWaitSync.mockReturnValue(2);
    frame();
    frame();
    expect(ready).toHaveBeenCalledTimes(1);
    expect(gl.deleteSync).toHaveBeenCalledTimes(2);
  });
});
