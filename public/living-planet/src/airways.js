import {sin,cos,TAU} from './kit.js'

// Sweeping inclined diagonal orbit for the Wright Brothers Biplane.
// Tilted across the landing (-122 deg) hero view so the biplane glides
// diagonally through the visible frame (y in [0.61, 3.62], r in [7.46, 8.20])
// rather than flying above the viewport at zoom = 2.40.
// Synchronized angular speed (-0.275 rad/s, ~180 deg opposite the 7-bird
// Little Prince) keeps >= 15u separation from the flock at all times while
// swinging slightly wider on its upper crest to clear the Balloon House and
// staying well outside the island cliff (r <= 6.3) and Oil Derrick (r = 6.48).
const LANDING_NODE=2.1293 // 122 deg in radians
const ORBIT_OMEGA=.275
export const eaglePeriod=TAU/ORBIT_OMEGA
export function eagleRoute(t,out){
 const a=-1.78-t*ORBIT_OMEGA+.028*sin(t*.55)
 const tilt=sin(a+LANDING_NODE)
 const r=7.82+.34*tilt+.04*cos(t*.62+.5)
 const y=2.12+1.44*tilt+.07*sin(t*.78+.3)
 return out.set(r*sin(a),y,r*cos(a))
}
