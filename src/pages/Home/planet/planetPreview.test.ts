import { describe, expect, it } from 'vitest';
import { gridRows, handoffCols, previewProgress, projectPlanet } from './planetPreview';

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

  it('accelerates on readiness without consuming blocked time or restarting', () => {
    const partial = previewProgress(.25, 16, false);
    expect(partial).toBeGreaterThan(.25);
    expect(previewProgress(partial, 16, true)).toBeGreaterThan(previewProgress(partial, 16, false));
    expect(previewProgress(partial, 5000, true)).toBeLessThan(partial + .15);
    expect(previewProgress(partial, -5, false)).toBe(partial);
    let quick = 0;
    for (let frame = 0; frame < 20; frame++) quick = previewProgress(quick, 16, true);
    expect(quick).toBe(1);
    expect(previewProgress(quick, 16, false)).toBe(1);
  });
});
