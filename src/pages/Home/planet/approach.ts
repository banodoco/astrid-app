import { ease } from './kit'

// The camera comes over the horizon in a shallow arc. Its final eye line
// matches the poster, picking and the resting layout, at every local hour.
export const approachSeconds = 1.85
export function viewpoint(seconds:number, retreat:number,meridian=0,hour=6) {
  const u=ease(seconds,0,approachSeconds)
  const arc=Math.sin(Math.PI*u)
  // Look over the high mill and observatory ridges, then follow the
  // descending trail toward the meadow and harbour. Keep the centre fixed.
  const local=(hour-12*meridian*(1-u)/Math.PI+24)%24
  const ridge=(.5+.5*Math.cos(local*Math.PI/6))**1.5
  const meadow=ease(local,6,9)*(1-ease(local,9,12))
  return {
    distance:1+.085*retreat,
    azimuth:meridian*(1-u)+.036*arc,
    altitude:Math.PI/15+ridge*Math.PI/10-.091*meadow+.018*arc-.043*retreat,
  }
}
