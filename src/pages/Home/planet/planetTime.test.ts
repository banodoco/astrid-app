import { describe, expect, it } from 'vitest';
import { lightAt } from '../../../../public/living-planet/src/daylight.js';
import { skyState } from '../publicAstridSkyRender';
import { planetAngle, planetSun } from './planetTime';

describe('the Vision planet and the local clock', () => {
  it('uses the same orientation for the same hour on either side of midnight', () => {
    expect(planetAngle(16)).toBe(-122);
    expect(planetAngle(0)).toBe(planetAngle(24));
    for (let hour = 0; hour < 24; hour++) {
      expect((planetAngle(hour + 1) - planetAngle(hour) + 360) % 360).toBe(15);
    }
  });

  it.each([
    { sunrise: 4.1, sunset: 21.75 },
    { sunrise: 8.67, sunset: 15.6 },
    { sunrise: 6.25, sunset: 18.25 },
    { sunrise: 12, sunset: 12 },
    { sunrise: -0.01, sunset: 24.01 },
  ])('matches the page from sunrise $sunrise through sunset $sunset', (times) => {
    const solar = planetSun(times);
    for (let hour = -1; hour <= 25; hour += 0.125) {
      const darkness = skyState((hour + 24) % 24, times).night;
      const light = lightAt(hour, solar);
      expect(light.night).toBeCloseTo(darkness, 8);
      expect(light.day).toBeCloseTo(1 - darkness, 8);
    }
  });
});
