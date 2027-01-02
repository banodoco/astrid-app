import { skyLevelBounds, type PublicAstridSunTimes } from '../publicAstridSkyRender';

// The preview and compact engine share the embed's camera, in world units.
export const planetCamera = {
  elevation: .285, zoom: 2.4, center: .259, distance: 24, houseDrop: .32,
};
export function planetFocalLength(zoom: number) {
  return .918 * zoom * planetCamera.distance / (7.47 * 2.8);
}

// Project the open wall of the artist's studio into the 9:8 film, using
// the same yaw and pitch as mobilePlanet's vertex shader. Ignore its back.
export function studioOnPlanet(yaw: number, zoom: number) {
  if (Math.cos(yaw - .093) <= .62) return null;
  const { elevation, center, distance } = planetCamera;
  const x = 3.21 * Math.cos(yaw) - 3.35 * Math.sin(yaw);
  const z = 3.21 * Math.sin(yaw) + 3.35 * Math.cos(yaw);
  const y = 1.58 - center;
  const depth = distance - y * Math.sin(elevation) - z * Math.cos(elevation);
  const scale = planetFocalLength(zoom) * .5 / depth;
  return {
    x: .5 + x * scale * 8 / 9,
    y: .5 - (y * Math.cos(elevation) - z * Math.sin(elevation)) * scale,
    radius: 1.12 * scale,
  };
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
