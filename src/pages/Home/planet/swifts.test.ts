import {expect,it} from 'vitest'
import * as T from 'three'
import {buildSwifts} from './swifts'
import {score} from './score'
import {flightAspect,viewpoint} from './approach'

function flock(){
  const world=new T.Group(),update=buildSwifts(world)
  const s=score({hours:10,darkness:0,dawn:6,dusk:18})
  const step=()=>{s.tick(.05);update(s.f)}
  update(s.f)
  return {birds:world.children,step,s}
}

it.each([false,true])('circles and keeps the wings in frame, responding to taps %s',(tapping)=>{
  const {birds,step,s}=flock()
  const radius=Math.sqrt(1+1/Math.pow(.79*Math.tan(13*Math.PI/180),2))
  const cam=new T.PerspectiveCamera(2*Math.atan(Math.tan(13*Math.PI/180)*1.15)*180/Math.PI,flightAspect,.1,16)
  cam.position.setFromSphericalCoords(radius,Math.PI/2-viewpoint(0).altitude,0)
  cam.lookAt(0,0,0);cam.updateMatrixWorld()
  const v=new T.Vector3(),p=new T.Vector3(),box=new T.Box3()
  const last=birds.map(b=>b.position.clone())
  let edge=0,advance=0
  for(let i=0;i<600;i++){
    if(tapping&&i%52===0)s.tap('swifts')
    step()
    birds.forEach((bird,j)=>{
      const pos=bird.position,prev=last[j]
      if(!j)advance+=Math.atan2(pos.x*prev.z-pos.z*prev.x,pos.x*prev.x+pos.z*prev.z)
      expect(pos.distanceTo(prev)).toBeLessThan(.04)
      prev.copy(pos)
      box.setFromObject(bird,true)
      for(let n=0;n<8;n++){
        p.set(n&1?box.max.x:box.min.x,n&2?box.max.y:box.min.y,n&4?box.max.z:box.min.z)
        for(let k=0;k<24;k++){
          v.copy(p).applyAxisAngle(bird.up,k*Math.PI/12).project(cam)
          edge=Math.max(edge,Math.abs(v.x),Math.abs(v.y))
        }
      }
    })
  }
  expect(advance).toBeCloseTo(2*Math.PI)
  expect(edge).toBeLessThan(1)
})

it('lifts the leader, spreads the followers and rejoins the same route',()=>{
  const a=flock(),b=flock()
  a.s.tap('swifts')
  for(let i=0;i<52;i++){
    a.step();b.step()
    if(i===22){
      expect(a.birds[0].position.length()-b.birds[0].position.length()).toBeGreaterThan(.075)
      for(const j of [1,2])expect(a.birds[j].position.distanceTo(b.birds[j].position)).toBeGreaterThan(.07)
    }
  }
  a.birds.forEach((bird,i)=>expect(bird.position.distanceTo(b.birds[i].position)).toBeLessThan(.0001))
})
