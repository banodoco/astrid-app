// Live canvas width relative to height. Keep the sky at the sides of
// the disc large enough for the canopy at the widest point of its orbit.
export const flightAspect = 1.24

// Dragging changes longitude alone. Scrolling gently draws the camera back.
export function viewpoint(retreat:number) {
  return { distance: 1 + .085 * retreat, azimuth: 0, altitude: 17 * Math.PI / 180 }
}
