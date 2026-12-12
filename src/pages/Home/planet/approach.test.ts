import {expect,it} from 'vitest'
import {viewpoint} from './approach'

it('keeps the same axis and longitude through the whole scroll retreat',()=>{
  for(let i=0;i<=100;i++){
    const pose=viewpoint(i/100)
    expect(pose.altitude).toBeCloseTo(17*Math.PI/180)
    expect(pose.azimuth).toBe(0)
    expect(pose.distance).toBeCloseTo(1+.085*i/100)
  }
})
