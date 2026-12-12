import {it,expect} from 'vitest'
import * as T from 'three'
import {buildAir} from './air'
import {score} from './score'
import {elevation} from './relief'

it('lifts once from the straight runners and stays clear of the ridge until final approach',()=>{
  const world=new T.Group(),update=buildAir(world)
  const s=score({hours:8.75,darkness:0,dawn:6,dusk:18})
  const plane=world.getObjectByName('fabric flyer')!
  update(s.f)
  const start=plane.position.clone(),point=new T.Vector3()
  s.tap('plane')
  let min=Infinity,previous=start.length(),aloft=0
  const forward=new T.Vector3(1,0,0).applyQuaternion(plane.quaternion)
  const railNormal=start.clone().normalize()
  const lateral=new T.Vector3().crossVectors(forward,railNormal)
  for(let i=1;i<=240;i++){
    if(i===90||i===135)s.tap('plane')
    s.tick(.05);update(s.f)
    plane.updateMatrixWorld(true)
    const radius=plane.position.length()
    const moved=plane.position.clone().sub(start)
    if(i===4)expect(moved.length()).toBeLessThan(.0001)
    if(i===17){
      expect(moved.dot(forward)).toBeGreaterThan(.02)
      expect(Math.abs(moved.dot(lateral))).toBeLessThan(.002)
      expect(Math.abs(moved.dot(railNormal))).toBeLessThan(.0001)
    }
    // A single climb and flare. A tap during cruise cannot lower the craft.
    if(i<=120)expect(radius).toBeGreaterThanOrEqual(previous-.00001)
    else expect(radius).toBeLessThanOrEqual(previous+.00001)
    previous=radius
    if(radius>1.3)aloft+=.05
    if(radius>1.2)continue
    let gap=Infinity
    plane.traverse(o=>{
      if(!(o instanceof T.Mesh))return
      const a=o.geometry.attributes.position
      for(let j=0;j<a.count;j++){
        point.fromBufferAttribute(a,j).applyMatrix4(o.matrixWorld)
        gap=Math.min(gap,point.length()-1-elevation(point.normalize()))
      }
    })
    min=Math.min(min,gap)
  }
  expect(min).toBeGreaterThan(.004)
  expect(aloft).toBeGreaterThan(7.5)
  expect(plane.position.distanceTo(start)).toBeLessThan(.0001)
})

it('flies once on its own and then waits on the rack for a deliberate replay',()=>{
  const world=new T.Group(),update=buildAir(world)
  const s=score({hours:10,darkness:0,dawn:6,dusk:18})
  const plane=world.getObjectByName('fabric flyer')!
  update(s.f)
  const start=plane.position.clone()
  for(let i=1;i<=950;i++){
    s.tick(.1);update(s.f)
    if(i===80)expect(plane.position.length()).toBeGreaterThan(1.3)
    if(i>150)expect(plane.position.distanceTo(start)).toBeLessThan(.0001)
  }
  s.tap('plane')
  for(let i=0;i<38;i++){s.tick(.1);update(s.f)}
  expect(plane.position.length()).toBeGreaterThan(1.3)
})
