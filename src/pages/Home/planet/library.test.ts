import {describe,expect,it} from 'vitest'
import * as T from 'three'
import {buildAir} from './air'
import {collision} from './collisionProbe'
import {score} from './score'

const dusk={hours:18,darkness:.4,dawn:6,dusk:18}
function dock(dt=.1){
  const world=new T.Group(),clock=score(dusk),update=buildAir(world)
  const advance=(frames=1)=>{
    for(let i=0;i<frames;i++){clock.tick(dt);update(clock.f)}
  }
  advance()
  const balloons=world.children.find(o=>o.userData.hit==='library')!.children.find(o=>o.userData.hit==='balloons')!
  const home=balloons.parent!
  return {advance,clock,balloons,home,world}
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

describe('library porch',()=>{
  it('rests the full-size cabin on the planks at both moorings',()=>{
    const {advance,clock,home,world}=dock()
    const pads=world.children.filter(o=>o.name==='Library dock')
    expect(pads).toHaveLength(2)
    expect(pads.every(p=>!p.userData.hit)).toBe(true)
    for(const pad of pads){
      world.updateMatrixWorld(true)
      for(const axis of home.getWorldScale(new T.Vector3()).toArray())expect(axis).toBeCloseTo(1)
      const up=home.position.clone().normalize()
      const ray=new T.Raycaster(home.position.clone().addScaledVector(up,.04),up.negate())
      const board=ray.intersectObject(pad,true)[0].point
      const floor=home.localToWorld(new T.Vector3(0,-.001,0))
      expect(floor.distanceTo(board)).toBeLessThan(.001)
      if(pad===pads[0]){clock.tap('library');advance(143)}
    }
  })

  it('clears the boards, rail, door, lectern and walls while entering, coming out and changing course',()=>{
    const {advance,world,clock,home}=dock(1/30)
    const reader=home.getObjectByName('Lark')!
    const cabin=home.getObjectByName('Library cabin')!
    const lectern=home.children[2]
    let frame=0
    const sample=(hours:number,frames:number)=>{
      clock.sky({...dusk,hours})
      for(let i=0;i<frames*3;i++){
        advance();frame++
        world.updateMatrixWorld(true)
        if(!reader.visible)continue
        for(const target of [cabin,lectern]){
          const overlap=collision(reader,target)
          if(overlap){
            const pt=home.worldToLocal(overlap.point)
            throw Error([frame,target===cabin?'cabin':'lectern',pt.toArray(),reader.position.toArray(),reader.rotation.y].join(' '))
          }
        }
      }
    }
    sample(23,54)
    expect(reader.visible).toBe(false)
    sample(12,54)
    expect(reader.visible).toBe(true)
    sample(23,29);sample(12,31)
    sample(23,20);sample(12,65)
    expect(reader.visible).toBe(true)
  })
})
