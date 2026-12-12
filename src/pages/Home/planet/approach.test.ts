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
    expect(p.altitude).toBeCloseTo(17*Math.PI/180)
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

it('keeps the axis fixed through a turn, a reversal and midnight',()=>{
 const level=viewpoint(approachSeconds,0)
 for(let i=-240;i<=480;i++){
   expect(viewpoint(approachSeconds,0,0,i/10)).toEqual(level)
   expect(viewpoint(i/60,.5,Math.PI/8,i/10).altitude).toBe(level.altitude)
 }
})

it('only corrects for the initial still, without overshooting or reversing',()=>{
 for(const sign of [-1,1]){
   let previous=Math.PI/8
   for(let i=0;i<120;i++){
     const angle=sign*viewpoint(i/60,0,sign*Math.PI/8).azimuth
     expect(angle).toBeGreaterThanOrEqual(0)
     expect(angle).toBeLessThanOrEqual(previous)
     previous=angle
   }
 }
})
