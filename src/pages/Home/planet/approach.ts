import { ease } from './kit'

export const approachSeconds = 1.65
const latitude=17*Math.PI/180

// The axis stays fixed through the whole turn. Only the opening still may
// need a short correction from its rounded longitude to the visitor's time.
export function viewpoint(seconds:number, retreat:number, meridian=0, _hour?:number) {
  return {
    distance:1+.085*retreat,
    azimuth:seconds>=approachSeconds?0:meridian*(1-ease(seconds,0,approachSeconds)),
    altitude:latitude,
  }
}
