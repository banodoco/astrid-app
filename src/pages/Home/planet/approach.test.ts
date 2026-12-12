import {describe,expect,it} from 'vitest'
import {approachSeconds,viewpoint} from './approach'
describe('approach',()=>{
  it('settles without overshooting or changing the final sight line',()=>{
    let last=Infinity
    for(let i=0;i<180;i++){
      const {distance}=viewpoint(i/60,0)
      expect(distance).toBeLessThanOrEqual(last)
      expect(distance).toBeGreaterThanOrEqual(1)
      last=distance
    }
    const p=viewpoint(approachSeconds,0)
    expect(p.distance).toBe(1)
    expect(p.azimuth).toBeCloseTo(0)
    expect(p.altitude).toBeCloseTo(Math.PI/15)
  })
  it('pulls back just a little while scrolling',()=>{
    expect(viewpoint(3,1).distance).toBeCloseTo(1.085)
    expect(viewpoint(3,0)).toEqual(viewpoint(22,0))
  })
})

it('opens on the meridian of the nearest still and resolves to the local sky',()=>{
  for(const meridian of [-Math.PI/8,0,Math.PI/8]){
    const first=viewpoint(0,0,meridian)
    expect(first.azimuth).toBeCloseTo(meridian)
    expect(first.distance).toBeCloseTo(1)
    expect(viewpoint(approachSeconds,0,meridian)).toEqual(viewpoint(3,0))
  }
})

it('frames the high ridges and descends smoothly to the meadow across the date line',()=>{
 const angle=(h:number)=>viewpoint(approachSeconds,0,0,h).altitude
 expect(angle(12)).toBeCloseTo(Math.PI/6)
 expect(angle(0)).toBeCloseTo(angle(24))
 expect(angle(6)).toBeCloseTo(Math.PI/15)
 for(let i=0;i<240;i++) expect(Math.abs(angle(i/10)-angle((i+1)/10))).toBeLessThan(.016)
 expect(viewpoint(0,0,Math.PI/12,13).altitude).toBeCloseTo(angle(12))
})
