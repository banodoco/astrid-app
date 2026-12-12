import {it,expect} from 'vitest'
import * as T from 'three'
import {buildPlane} from './plane'
import {score} from './score'
import {elevation} from './relief'
import {buildTerrain} from './terrain'
import {collision} from './collisionProbe'
import {flightAspect,viewpoint} from './approach'

it('lifts once from the straight runners and stays clear of the ridge until final approach',()=>{
  const world=new T.Group(),update=buildPlane(world)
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

function airport(hour:number){
  const world=new T.Group(),update=buildPlane(world)
  const s=score({hours:hour,darkness:0,dawn:6,dusk:18})
  const plane=world.getObjectByName('fabric flyer')!
  update(s.f)
  const start=plane.position.clone()
  const run=(steps:number)=>{
    for(let i=0;i<steps;i++){s.tick(.05);update(s.f)}
  }
  return {s,plane,start,run}
}

it('does not start while the dial is held, and pauses longer overnight',()=>{
  const {s,plane,start,run}=airport(9)
  s.steer(true);run(800)
  expect(plane.position.distanceTo(start)).toBeLessThan(.0001)
  s.steer(false);run(55)
  expect(plane.position.distanceTo(start)).toBeLessThan(.0001)
  run(80)
  expect(plane.position.length()).toBeGreaterThan(1.3)
  const night=airport(1)
  night.run(400)
  expect(night.plane.position.distanceTo(night.start)).toBeLessThan(.0001)
  night.run(100)
  expect(night.plane.position.length()).toBeGreaterThan(1.3)
  night.run(1000)
  expect(night.plane.position.distanceTo(night.start)).toBeLessThan(.0001)
  night.run(360)
  expect(night.plane.position.length()).toBeGreaterThan(1.3)
})

it('completes one revolution during a spin, rests on the rails, then flies again',()=>{
  const {s,plane,start,run}=airport(10)
  const heading=plane.quaternion.clone()
  run(60)
  let rotation=0,previous=Math.atan2(start.x,start.z),maxStep=0,maxTurn=0
  for(let i=0;i<640;i++){
    if(i===90||i===100||i===110)s.tap('plane')
    if(i===98)s.steer(true)
    if(i===240)s.steer(false)
    const p=plane.position.clone(),q=plane.quaternion.clone()
    run(1)
    maxStep=Math.max(maxStep,p.distanceTo(plane.position))
    maxTurn=Math.max(maxTurn,q.angleTo(plane.quaternion))
    const lon=Math.atan2(plane.position.x,plane.position.z)
    rotation+=Math.atan2(Math.sin(lon-previous),Math.cos(lon-previous))
    previous=lon
    if(i>60&&i<575)expect(plane.position.length()).toBeGreaterThan(1.35)
    const lat=Math.asin(plane.position.y/plane.position.length())*180/Math.PI
    if(lon<-1.35&&lon>-2.22)expect(lat).toBeLessThan(-10)
    if(lon>1.5&&lon<2.45)expect(lat).toBeLessThan(-5)
  }
  expect(rotation).toBeCloseTo(-2*Math.PI,4)
  expect(maxStep).toBeLessThan(.036)
  expect(maxTurn).toBeLessThan(.24)
  expect(plane.position.distanceTo(start)).toBeLessThan(.0001)
  expect(plane.quaternion.angleTo(heading)).toBeLessThan(.001)
  run(120)
  expect(plane.position.distanceTo(start)).toBeLessThan(.0001)
  run(100)
  expect(plane.position.length()).toBeGreaterThan(1.35)
})

it('keeps nose, skids and both wing tips in the live frame at every longitude',()=>{
  const {plane,run}=airport(12)
  const radius=Math.sqrt(1+1/Math.pow(.79*Math.tan(13*Math.PI/180),2))
  const {altitude}=viewpoint(0)
  const cam=new T.PerspectiveCamera(2*Math.atan(Math.tan(13*Math.PI/180)*1.15)*180/Math.PI,flightAspect,.1,16)
  cam.position.setFromSphericalCoords(radius,Math.PI/2-altitude,0)
  cam.lookAt(0,0,0);cam.updateMatrixWorld()
  const point=new T.Vector3(),v=new T.Vector3()
  let maxX=0,maxY=0
  run(60)
  for(let i=0;i<320;i++){
    run(2);plane.updateMatrixWorld(true)
    // Project the bounding box at 15-degree intervals as the user turns.
    const bounds=new T.Box3().setFromObject(plane,true)
    for(let j=0;j<8;j++){
      point.set(j&1?bounds.max.x:bounds.min.x,j&2?bounds.max.y:bounds.min.y,j&4?bounds.max.z:bounds.min.z)
      for(let k=0;k<24;k++){
        v.copy(point).applyAxisAngle(plane.up,k*Math.PI/12).project(cam)
        maxX=Math.max(maxX,Math.abs(v.x))
        maxY=Math.max(maxY,Math.abs(v.y))
      }
    }
  }
  expect(maxX).toBeLessThan(1)
  expect(maxY).toBeLessThan(1)
})

it('flies clear of the actual canopy and shoreline during the full trip',()=>{
  const {plane,run,s}=airport(9),scenery=new T.Group()
  buildTerrain(scenery)
  scenery.updateMatrixWorld(true)
  const v=new T.Vector3()
  const issues:string[]=[]
  for(let i=0;i<948;i++){
    if(i===705)s.tap('plane')
    run(1);plane.updateMatrixWorld(true)
    const hit=collision(plane,scenery)
    if(hit){
      const lat=Math.asin(v.copy(hit.point).normalize().y)*180/Math.PI
      const lon=Math.atan2(v.x,v.z)*180/Math.PI
      issues.push([i,lat.toFixed(2),lon.toFixed(2),hit.point.length().toFixed(3)].join(" "))
    }
  }
  expect(issues).toEqual([])
},20000)
