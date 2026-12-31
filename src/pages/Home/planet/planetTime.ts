import { skyLevelBounds, type PublicAstridSunTimes } from '../publicAstridSkyRender';

// The preview and compact engine share the embed's camera, in world units.
export const planetCamera = {
  elevation: .285, zoom: 2.4, center: .259, distance: 24, houseDrop: .32,
};
export function planetFocalLength(zoom: number) {
  return .918 * zoom * planetCamera.distance / (7.47 * 2.8);
}

// The poster's view is the 16:00 meridian. A horizontal drag advances
// one hour per 15 degrees in the scene, including across midnight.
export function planetAngle(hour: number) {
  return ((-122 + (hour - 16) * 15 + 540) % 360) - 180;
}

export function planetSun({ sunrise, sunset }: PublicAstridSunTimes) {
  const { firstLight, fullDark } = skyLevelBounds({ sunrise, sunset });
  return {
    sunrise,
    sunset,
    before: sunrise - firstLight,
    after: fullDark - sunset,
  };
}
