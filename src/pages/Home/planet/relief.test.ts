import {describe,expect,it} from 'vitest'
import {course,heightAt,riverCourse,waterLevel} from './relief'

describe('terrain continuity',()=>{
  it('keeps the riverbed below the water all the way to the lake',()=>{
    const river=course(riverCourse)
    for(let i=0;i<=500;i++){
      const t=i/500,p=river.getPoint(t)
      expect(heightAt(p.x,p.y)).toBeLessThanOrEqual(waterLevel(t)+.0001)
    }
  })
  it('leaves no abrupt ledges on the walking routes',()=>{
    for(const points of [
      [[7,37],[7,32],[3,25],[-10,22],[-17,18],[-23,28],[-30,26],[-36,21],[-41,21],[-37,31]],
      [[-17.5,33],[-21,57]],[[61,-34],[44,-32]]
    ]){
      const samples=course(points).getPoints(500).map(p=>heightAt(p.x,p.y))
      const steps=samples.slice(1).map((height,i)=>Math.abs(height-samples[i]))
      expect(Math.max(...steps)).toBeLessThan(.004)
    }
  })
  it('keeps both balloon landing places level',()=>{
    expect(heightAt(-90,2)).toBeCloseTo(0,4)
    expect(heightAt(-113,1)).toBeCloseTo(0,4)
  })
})
