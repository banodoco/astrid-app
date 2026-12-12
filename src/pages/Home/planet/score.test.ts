import {describe,expect,it} from 'vitest'
import {score,dist} from './score'
const sky=(hours:number)=>({hours, darkness:0,dawn:6,dusk:18})
function advance(s:ReturnType<typeof score>,seconds:number,fps=60){
 for(let i=0;i<seconds*fps;i++)s.tick(1/fps)
}
describe('one day on the globe',()=>{
 it('travels the short way past midnight',()=>{
   expect(dist(23.5,.5)).toBe(1)
   expect(dist(0,0)).toBe(0)
 })
 it.each([30,60])('keeps the worked peg and allows a single crest at %i fps',fps=>{
   const s=score(sky(12))
   advance(s,8,fps);s.sky(sky(13.25));advance(s,7,fps)
   expect(s.f.crest).toBeCloseTo(.6,1)
   s.tap('fish');expect(s.f.age('fish')).toBe(Infinity)
   advance(s,12,fps)
   s.sky(sky(21));advance(s,4,fps);s.sky(sky(12));advance(s,4,fps)
   expect(s.f.mill).toBe(24)
   expect(s.f.home).toBe(0)
 })
 it('stops progress on hidden scenes and holds a turn before retracing steps',()=>{
   const s=score(sky(16.75))
   advance(s,6)
   s.sky(sky(16.6));advance(s,.3)
   expect(s.f.home).toBeCloseTo(6)
   advance(s,1);expect(s.f.home).toBeCloseTo(5.1,1)
   expect(s.f.elapsed('stars')).toBe(0)
   s.sky(sky(0));advance(s,10);expect(s.f.home).toBe(19)
   expect(s.f.elapsed('stars')).toBeCloseTo(9.6,1)
 })
 it('enters after the walk without replaying and accepts a polar fallback',()=>{
   const s=score({...sky(18),dawn:NaN,dusk:NaN})
   expect([s.f.home,s.f.dawn,s.f.dusk]).toEqual([19,6,18])
 })
})

describe('residents keep their places during a turn',()=>{
 it('ignores a fast spin over midnight and repeated dusk crossings',()=>{
   const s=score(sky(16.75))
   advance(s,7)
   const start=s.f.home
   for(const hour of [19.25,22,0,3,7,9,13,16.76,16.74,16.77,16.72]){
     s.sky(sky(hour));s.tick(1/60)
     expect(s.f.home).toBe(start)
     expect(s.f.away).toBe(true)
     expect(s.f.focus).toBe('turn')
   }
   advance(s,.3)
   expect(s.f.away).toBe(false)
   expect(s.f.home).toBe(start)
   advance(s,.5)
   expect(s.f.home).toBeCloseTo(6.6,1)
 })
 it('walks on both sides of the old hard cutoffs, including a large dial jump',()=>{
   const s=score(sky(16.75))
   advance(s,5)
   s.sky(sky(19.2));advance(s,1)
   expect(s.f.home).toBeCloseTo(5.6,1)
   s.sky(sky(14.2));advance(s,1)
   expect(s.f.home).toBeCloseTo(5,1)
   s.sky(sky(20));advance(s,1)
   expect(s.f.home).toBeCloseTo(5.6,1)
 })
 it('lets a dawn visitor turn back, and gates work until both animals return',()=>{
   const s=score(sky(6))
   expect(s.f.home).toBe(19)
   s.sky(sky(6.3));advance(s,3)
   expect(s.f.home).toBeCloseTo(16.4,1)
   s.sky(sky(6));advance(s,1.5)
   expect(s.f.home).toBeCloseTo(17.5,1)
   s.sky(sky(12));advance(s,8)
   expect(s.f.mill).toBe(0)
   s.tap('tea');advance(s,.5)
   expect(s.f.elapsed('tea')).toBeGreaterThan(.45)
   expect(s.f.focus).toBe('tea')
   advance(s,12)
   expect(s.f.home).toBe(0)
   expect(s.f.mill).toBeGreaterThan(0)
 })
 it('does not consume an unrelated scene while its own residents travel out of sight',()=>{
   const s=score(sky(12))
   s.sky(sky(21));advance(s,2)
   expect(s.f.elapsed('studio')).toBeCloseTo(1.6,1)
   expect(s.f.focus).toBe('')
 })
})

it('lets other visible residents work through the mill repair and evening walk',()=>{
 const s=score(sky(10.75))
 advance(s,4)
 expect(s.f.focus).toBe('mill')
 expect(s.f.elapsed('quarry')).toBeCloseTo(4)
 s.sky(sky(16.75))
 advance(s,3)
 expect(s.f.focus).toBe('home')
 expect(s.f.elapsed('tea')).toBeGreaterThan(2.5)
 expect(s.f.elapsed('stars')).toBe(0)
})

it('releases the fish even if the mill turns out of view during the surge',()=>{
 const s=score(sky(12))
 advance(s,14.5)
 s.sky(sky(14.5))
 advance(s,15)
 s.tap('fish')
 expect(s.f.age('fish')).toBe(0)
 expect(s.f.mill).toBe(24)
})
