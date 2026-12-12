import {describe,expect,it} from 'vitest'
import * as T from 'three'
import {buildAir} from './air'
import {score} from './score'

const dusk={hours:18,darkness:.4,dawn:6,dusk:18}
function dock(){
  const world=new T.Group(),clock=score(dusk),update=buildAir(world)
  const advance=(frames=1)=>{
    for(let i=0;i<frames;i++){clock.tick(.1);update(clock.f)}
  }
  advance()
  const balloons=world.children.find(o=>o.userData.hit==='library')!.children.find(o=>o.userData.hit==='balloons')!
  const home=balloons.parent!
  return {advance,clock,balloons,home}
}

describe('suspended library',()=>{
  it('pulls the lines taut before lifting and spends the crossing above the trees',()=>{
    const {advance,clock,home,balloons}=dock()
    const start=home.position.clone(),knot=balloons.quaternion.clone()
    clock.tap('library')
    advance(2)
    expect(knot.angleTo(balloons.quaternion)).toBeGreaterThan(.03)
    expect(home.position.distanceTo(start)).toBeLessThan(.001)
    let held=0,previous=0
    const rail=new T.Vector3(0,0,1)
    for(let i=0;i<140;i++){
      advance()
      const west=-home.position.dot(rail)
      expect(west).toBeGreaterThanOrEqual(previous-.0002)
      previous=west
      if(home.position.length()>1.4)held++
    }
    expect(held).toBeGreaterThan(65)
    const end=home.position.clone()
    expect(end.length()).toBeCloseTo(1.008)
    advance(650)
    expect(home.position.distanceTo(end)).toBeLessThan(.0001)
  })
  it('lets the cabin hang below the knot through a dial reversal and land on the same boardwalk',()=>{
    const {advance,clock,home}=dock()
    const start=home.position.clone(),facing=home.quaternion.clone()
    clock.tap('library')
    advance(69)
    expect(home.quaternion.angleTo(facing)).toBeGreaterThan(.3)
    const mid=home.position.clone()
    clock.sky({...dusk,hours:5});advance()
    expect(home.position.distanceTo(mid)).toBeLessThan(.02)
    clock.sky(dusk);advance(100)
    clock.tap('balloons')
    advance(142)
    expect(home.position.distanceTo(start)).toBeLessThan(.0001)
    expect(home.quaternion.angleTo(facing)).toBeLessThan(.001)
  })
})
