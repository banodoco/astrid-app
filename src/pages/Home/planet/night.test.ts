import {describe,expect,it} from 'vitest'
import * as T from 'three'
import {buildNight} from './night'
import {buildTerrain} from './terrain'
import {buildThicket} from './thicket'
import {buildAir} from './air'
import {buildMakers} from './makers'
import {buildRiver} from './river'
import {buildDay} from './day'
import {buildCarvings} from './carvings'
import {viewpoint} from './approach'
import {score} from './score'
import {collision} from './collisionProbe'
import {elevation} from './relief'

const sky=(hours:number)=>({hours,dawn:6,dusk:18,darkness:1})
// Acceptance is staggered. Include the wait in the sampled window, so the
// first step is still observed and the last stride is never cut off.
const wait={Oriel:1.42,Sable:1.1,Fern:1.64,Sienna:1.24,Fennec:1.82}
const frames=(delay:number,travel:number,dt=.05)=>Math.ceil((delay+travel)/dt)
function garden(hour=3.5) {
  const world=new T.Group()
  const run=buildNight(world),s=score(sky(hour))
  const tick=(dt:number)=>{s.tick(dt);run(s.f)}
  const advance=(seconds:number)=>{
    for(let i=0;i<Math.round(seconds*20);i++)tick(.05)
  }
  const get=(name:string)=>world.getObjectByName(name)!
  const turn=(hour:number)=>{s.sky(sky(hour));tick(.05)}
  tick(0)
  return {world,advance,get,turn,s}
}

describe('Sheep at the bell',()=>{
  it('keeps the trick dormant through watering, hovering, other taps and turns',()=>{
    const {advance,get,turn,s}=garden()
    const wool=get('Nose'),start=wool.position.clone()
    const bell=get('Bell'),open=bell.rotation.z
    s.f.linger=()=>1
    s.tap('moth')
    for(let i=0;i<80;i++){
      advance(.2)
      if(i===40)turn(6)
      if(i===60)turn(3.5)
      expect(wool.position.equals(start)).toBe(true)
      expect(bell.rotation.z).toBeCloseTo(open)
      expect(get('Nose print').visible).toBe(false)
    }
  })
  it.each(['rose','sheep'])('answers a %s tap once and allows a later visit',id=>{
    const {advance,get,s}=garden()
    const nose=get('Nose'),start=nose.position.clone()
    const glass=get('Bell'),angle=glass.rotation.z
    s.tap(id);advance(.1)
    expect(nose.position.y).toBeGreaterThan(start.y)
    expect(glass.rotation.z).toBeLessThan(angle)
    advance(1.25)
    expect(nose.position.z).toBeLessThan(start.z-.04)
    s.tap(id==='rose'?'sheep':'rose')
    advance(.85)
    expect(glass.rotation.z).toBeCloseTo(0)
    expect(get('Nose print').visible).toBe(true)
    advance(1.4)
    expect(nose.position.equals(start)).toBe(true)
    expect(glass.rotation.z).toBeCloseTo(angle)
    advance(6)
    s.tap(id);advance(1.3)
    expect(nose.position.z).toBeLessThan(start.z-.04)
  })
  it('links the two fleeces to the sheep target and Sable to the rose',()=>{
    const {get,world}=garden()
    const path=(n:T.Object3D)=>{
      for(let o:T.Object3D|null=n;o;o=o.parent)if(o.userData.hit)return o.userData.hit
    }
    const patch=get('Nose').parent!
    expect(path(get('Grazer'))).toBe('sheep')
    expect(path(get('Nose'))).toBe('sheep')
    expect(path(patch)).toBe('sheep')
    expect(path(get('Bell'))).toBe('rose')
    expect(path(get('Sable'))).toBe('rose')
    world.rotation.y=(3.5-12)*Math.PI/12
    world.updateMatrixWorld(true)
    const camera=new T.Vector3(0,Math.sin(Math.PI/15),Math.cos(Math.PI/15)).multiplyScalar(5.58)
    for(const obj of [patch,get('Grazer'),get('Nose')]){
      const aim=obj.localToWorld(new T.Vector3(0,.028,0)).sub(camera).normalize()
      const ray=new T.Raycaster(camera,aim)
      ray.camera=new T.PerspectiveCamera(28,1,.1,12)
      ray.camera.position.copy(camera);ray.camera.lookAt(0,0,0);ray.camera.updateMatrixWorld()
      const hit=ray.intersectObject(world,true).find(r=>r.object.visible&&r.object instanceof T.Mesh)
      expect(path(hit!.object)).toBe('sheep')
    }
  })
  it('leaves the latch closed while Sable sleeps',()=>{
    const {get,s,advance}=garden(9)
    s.tap('sheep');advance(1.35)
    expect(get('Bell').rotation.z).toBe(0)
    expect(get('Sable').visible).toBe(false)
  })
})

describe('Sleep routes stay continuous during a turn',()=>{
  it.each([
    ['Sable',9,17],['Sienna',0,8],['Fennec',0,9],['Fern',21,18],
  ] as const)('waits for %s’s own wake-up delay before emerging',(name,bedtime,awake)=>{
    const {turn,get,advance}=garden(bedtime)
    const actor=get(name)
    turn(awake)
    advance(wait[name]-.1)
    expect(actor.visible).toBe(false)
    advance(.1)
    expect(actor.visible).toBe(true)
  })
  it.each([
    ['Oriel',4,4.5,6],['Sable',8,8.6,9.3],['Sienna',21.9,22.2,2.7],
    ['Fennec',23.5,.1,2.7],['Fern',19,20.5,1],
  ] as const)('keeps %s on the route through a turn and reversal',(name,awake,asleep,edge)=>{
    const {turn,get,advance}=garden(awake)
    const resident=get(name)
    if(name==='Fern')advance(2.2) // Let Fern reach the listening spot before measuring the return.
    expect(resident.visible).toBe(true)
    turn(asleep);advance(wait[name]-.1)
    const start=resident.position.clone()
    advance(1.45)
    const pos=resident.position.clone(),q=resident.quaternion.clone()
    expect(pos.distanceTo(start)).toBeGreaterThan(.01)
    turn(edge)
    expect(resident.visible).toBe(true)
    expect(resident.position.distanceTo(pos)).toBeLessThan(.02)
    turn(awake)
    expect(resident.quaternion.angleTo(q)).toBeLessThan(.45)
    advance(wait[name]+3.5)
    expect(resident.visible).toBe(true)
    expect(resident.position.distanceTo(start)).toBeLessThan(.01)
    turn(asleep);advance(wait[name]+4.9)
    expect(resident.visible).toBe(name==='Oriel')
    expect(resident.position.distanceTo(start)).toBeGreaterThan(.1)
  })
})

describe('Overnight routes',()=>{
  it('takes Fern around the seed from either side and pauses when the dial moves',()=>{
    for(const seconds of [0,5.7,12]){
      const {get,turn,advance}=garden(18)
      advance(seconds)
      const fern=get('Fern')
      turn(20.3)
      for(let i=0;i<frames(wait.Fern,5.4);i++){
        if(i===frames(wait.Fern,1.65)){
          const p=fern.position.clone()
          expect(p.z).toBeGreaterThan(-.10)
          expect(Math.abs(p.z)).toBeGreaterThan(.01)
          for(const hour of [22.8,23.99,.01,3.8,8.5,10,20.3])turn(hour)
          expect(fern.position.distanceTo(p)).toBeLessThan(.001)
        }
        advance(.05)
        expect(Math.hypot(fern.position.x,fern.position.z)).toBeGreaterThan(.119)
      }
      expect(fern.visible).toBe(false)
      expect(fern.position.distanceTo(new T.Vector3(.154,.027,-.126))).toBeLessThan(.005)
    }
  })
  it('keeps Oriel on the steps, visible in the shelter and back on the blanket at waking',()=>{
    const {get,turn,advance}=garden(4)
    const oriel=get('Oriel'),start=oriel.position.clone()
    const ledge=oriel.parent!,lamp=get('Watch lamp')
    const ground=[get('Watch steps'),ledge.parent!.children[0]]
    const ray=new T.Raycaster()
    const route=(hour:number)=>{
      turn(hour)
      let prev=oriel.position.clone(),q=oriel.quaternion.clone()
      for(let i=0;i<frames(wait.Oriel,5.6);i++){
        advance(.05)
        ledge.parent!.updateWorldMatrix(true,true)
        const {x,z,y}=oriel.position
        expect(oriel.visible).toBe(true)
        if(i%4===0){
          expect(collision(oriel,get('Watch canopy'))?.point).toBeUndefined()
          expect(collision(oriel,lamp)?.point).toBeUndefined()
        }
        expect(Math.hypot(x-lamp.position.x,z-lamp.position.z)).toBeGreaterThan(.05)
        expect(oriel.position.distanceTo(prev)).toBeLessThan(.011)
        expect(oriel.quaternion.angleTo(q)).toBeLessThan(.41)
        if(x<-.245&&z>-.055){
          const nose=oriel.children[0].localToWorld(new T.Vector3(.039,-.002,0))
          expect(ledge.worldToLocal(nose).z).toBeLessThan(.08)
          expect(oriel.quaternion.angleTo(q)).toBeLessThan(.2)
        }
        prev.copy(oriel.position);q.copy(oriel.quaternion)
        ray.set(ledge.localToWorld(new T.Vector3(x,.2,z)),new T.Vector3(0,-1,0).transformDirection(ledge.matrixWorld))
        const height=.2-ray.intersectObjects(ground,true)[0].distance
        expect(Math.abs(height-y)).toBeLessThan(.009)
      }
    }
    route(4.25)
    expect(oriel.position.z).toBeLessThan(-.08)
    expect(oriel.children[0].position.y).toBeLessThan(.025)
    const cold=garden(9).get('Oriel')
    expect(cold.visible).toBe(true)
    expect(oriel.position.distanceTo(cold.position)).toBeLessThan(.001)
    expect(oriel.quaternion.angleTo(cold.quaternion)).toBeLessThan(.01)
    route(13.25)
    expect(oriel.position.distanceTo(start)).toBeLessThan(.001)
  })
  it('clears the desk and opens both studio doors before their residents enter',()=>{
    const {get,turn,advance}=garden(21)
    function inspectPassage(hour:number){
      turn(hour)
      const crossed=new Set<string>()
      for(let i=0;i<frames(wait.Fennec,5.1);i++){
        advance(.05)
        for(const [name,door] of [['Sienna','Study door'],['Fennec','Loft door']]){
          const {x,z}=get(name).position
          expect(z).toBeGreaterThan(.032)
          if(z>.205&&z<.249){
            crossed.add(name)
            expect(Math.abs(Math.abs(x)-.09)).toBeLessThan(.013)
            expect(Math.abs(get(door).position.x)).toBeLessThan(.02)
          }
          // Include all animated vertices. A curled mink still has a long tail.
          if(z>.254&&Math.abs(get(door).position.x)>.02){
            const actor=get(name)
            actor.updateWorldMatrix(true,true)
            const local=actor.parent!.matrixWorld.clone().invert()
            const point=new T.Vector3()
            let min=Infinity,max=-Infinity
            actor.traverse(node=>{
              if(!(node instanceof T.Mesh)||node.material.transparent)return
              const attr=node.geometry.attributes.position
              const transform=local.clone().multiply(node.matrixWorld)
              for(let j=0;j<attr.count;j++){
                point.fromBufferAttribute(attr,j).applyMatrix4(transform)
                min=Math.min(min,point.z);max=Math.max(max,point.z)
              }
            })
            expect(min).toBeGreaterThan(get(door).position.z+.004)
            expect(max).toBeLessThan(.475)
          }
        }
      }
      expect([...crossed]).toEqual(hour===0?['Sienna','Fennec']:hour===8?['Sienna']:['Fennec'])
    }
    inspectPassage(0)
    for(const name of ['Sienna','Fennec']){
      expect(get(name).visible).toBe(false)
      expect(get(name).position.z).toBeGreaterThan(.17)
    }
    inspectPassage(8)
    expect(get('Sienna').visible).toBe(true)
    expect(get('Fennec').visible).toBe(false)
    inspectPassage(8.5)
    expect(get('Fennec').visible).toBe(true)
  })
  it('clears the actual studio walls, both sliding doors and the bench, even on reversals',()=>{
    const {get,world,turn,advance,s}=garden(21)
    const studio=get('Studio')
    s.tap('studio')
    const complete=frames(wait.Fennec,5,.15)
    // A reversal on the way out leads back to the outbound starting
    // position, one tail length closer to the door than the sleeping spot.
    for(const [hour,steps,endZ] of [[21,17],[0,20],[21,complete,.073],[0,complete,.377],
      [21,20],[0,complete,.326],[21,complete,.073]] as const){
      turn(hour)
      for(let i=0;i<steps;i++){
        advance(.15)
        world.updateMatrixWorld(true)
        for(const name of ['Sienna','Fennec']){
          const hit=collision(get(name),studio)
          expect(hit?.point,name+' at '+hour+' step '+i).toBeUndefined()
        }
      }
      for(const name of ['Sienna','Fennec']){
        const actor=get(name)
        if(steps===20){
          expect(actor.visible).toBe(true)
          expect(actor.position.z).toBeGreaterThan(.08)
          expect(actor.position.z).toBeLessThan(.32)
        }else if(endZ!==undefined){
          expect(actor.visible).toBe(hour===21)
          expect(actor.position.z).toBeCloseTo(endZ)
        }
      }
    }
  },15000)
  it('uses the open ends of both burrows and keeps all five walkers above the terrain',()=>{
    const {get,world,turn,advance}=garden(3.5)
    const p=new T.Vector3()
    const complete=frames(wait.Fennec,5.1)
    for(const [hour,steps] of [[9,complete],[17,complete],[21,complete],[18,57],[21,47],[0,complete],[8,complete]]){
      turn(hour)
      for(let i=0;i<steps;i++){
        advance(.05)
        world.updateMatrixWorld(true)
        for(const name of ['Sable','Fern','Oriel','Sienna','Fennec']){
          const actor=get(name)
          if(!actor.visible)continue
          for(const node of [actor,actor.children[6],actor.children[9]]){
            node.getWorldPosition(p)
            expect(p.length()-1-elevation(p.normalize()),name+' at '+hour).toBeGreaterThan(0)
          }
          if(name==='Sable'||name==='Fern'){
            actor.children[0].getWorldPosition(p)
            expect(p.length()-1-elevation(p.normalize())).toBeGreaterThan(.023)
            const chest=actor.children[2] as T.Mesh
            for(const id of [0,222,365]){
              p.fromBufferAttribute(chest.geometry.attributes.position,id).applyMatrix4(chest.matrixWorld)
              expect(p.length()-1-elevation(p.normalize())).toBeGreaterThan(0)
            }
          }
        }
        if(i%3===0){
          for(const [actor,shelter] of [['Sable','Sandstone den'],['Fern','Hollow log']]){
            expect(collision(get(actor),get(shelter))?.point,actor+' at '+hour+' step '+i).toBeUndefined()
          }
        }
      }
    }
  },15000)
})

function publicCamera(){
  const {world,get,s,turn,advance}=garden()
  const prepare=[buildTerrain,buildThicket,buildAir,buildMakers,buildRiver,buildDay,buildCarvings].map(fn=>fn(world))
  const camera=new T.PerspectiveCamera(2*Math.atan(Math.tan(13*Math.PI/180)*1.15)*180/Math.PI,1,.1,16)
  const radius=Math.sqrt(1+1/Math.pow(.79*Math.tan(13*Math.PI/180),2))
  const ray=new T.Raycaster()
  function rotate(h:number){
    turn(h)
    for(const run of prepare)run(s.f)
    world.rotation.y=(h-12)*Math.PI/12
    world.updateMatrixWorld(true)
    const {distance,altitude,azimuth}=viewpoint(0)
    camera.position.setFromSphericalCoords(radius*distance,Math.PI/2-altitude,azimuth)
    camera.lookAt(0,0,0);camera.updateMatrixWorld()
  }
  function project(name:string){
    return get(name).localToWorld(new T.Vector3(0,.039,0)).project(camera)
  }
  function pick(name:string,disc:number,dx=0,dy=0){
    const p=project(name),size=disc*1.15/.79
    const px=(v:number,offset:number)=>((Math.round((1+v)*size/2)+offset)*2/size)-1
    ray.setFromCamera(new T.Vector2(px(p.x,dx),px(p.y,dy)),camera)
    for(const hit of ray.intersectObject(world,true)){
      let tag='',visible=true
      for(let node:T.Object3D|null=hit.object;node;node=node.parent){
        if(!node.visible)visible=false
        tag=tag||node.userData.hit
      }
      if(visible&&tag)return tag
      if(visible&&hit.object instanceof T.Mesh&&!hit.object.material.transparent)return 'blocked'
    }
    return 'none'
  }
  function exposed(name:string){
    const actor=get(name)
    world.updateMatrixWorld(true)
    ray.camera=camera
    ray.set(camera.position,actor.children[0].getWorldPosition(new T.Vector3()).sub(camera.position).normalize())
    const first=ray.intersectObject(world,true).find(h=>{
      if(!(h.object instanceof T.Mesh)||h.object.material.transparent)return false
      for(let p:T.Object3D|null=h.object;p;p=p.parent)if(!p.visible)return false
      return true
    })
    for(let p:T.Object3D|null=first?.object??null;p;p=p.parent)if(p===actor)return true
    return false
  }
  return {rotate,pick,advance,s,get,world,exposed}
}
describe('Midnight proportions',()=>{
  it('can see Oriel cross the whole ledge at dawn and emerge on the evening side',()=>{
    const {rotate,advance,exposed,get}=publicCamera()
    for(const hour of [4.25,22]){
      rotate(hour)
      for(let i=0;i<frames(wait.Oriel,5,.2);i++){
        advance(.2)
        expect(exposed('Oriel'),hour+' at '+(i+1)*.2).toBe(true)
      }
      expect(get('Oriel').position.z).toBeCloseTo(hour===22?0:-.088)
    }
  })
  it('keeps the short scope pinned to the tripod and the eyecup and lever within reach',()=>{
    const {get,world,advance,s,turn}=garden(0)
    const telescope=get('Telescope'),stand=get('Tripod'),lever=get('Focus lever')
    const oriel=get('Oriel'),head=oriel.children[0]
    const point=(o:T.Object3D,x=0,y=0,z=0)=>o.localToWorld(new T.Vector3(x,y,z))
    const eye=()=>point(head,.019,.006,.014)
    const cup=()=>point(telescope,-.1155)
    const length=cup().distanceTo(point(telescope,.12))
    expect(length).toBeGreaterThan(.14)
    expect(length).toBeLessThan(.154)
    expect(oriel.scale.x).toBe(1.08)
    const quill=get('Watch quill')
    const resting=quill.position.clone()
    function checkGrip(writing=false){
      world.updateMatrixWorld(true)
      if(!writing)expect(cup().distanceTo(eye())).toBeLessThan(.012)
      const knob=oriel.worldToLocal(writing?point(quill,-.012,.035,-.005):point(lever,-.052,-.049,.03))
      const v=new T.Vector3()
      let separation=Infinity
      for(const limb of oriel.children){
        if(!(limb instanceof T.Mesh)||limb.material.transparent)continue
        const attr=limb.geometry.attributes.position
        for(let i=0;i<attr.count;i++)
          separation=Math.min(separation,v.fromBufferAttribute(attr,i).applyMatrix4(limb.matrix).distanceTo(knob))
      }
      expect(separation).toBeLessThan(.009)
    }
    checkGrip()
    s.tap('stars');advance(.35)
    expect(lever.rotation.x).toBeGreaterThan(.6)
    checkGrip()
    advance(1)
    expect(cup().distanceTo(eye())).toBeGreaterThan(.02)
    expect(quill.position.distanceTo(resting)).toBeLessThan(.001)
    advance(1.2)
    checkGrip()
    for(const hour of [4.5,4]){
      turn(hour)
      for(let i=0;i<frames(wait.Oriel,4.8,.2);i++){
        advance(.2)
        expect(point(telescope).distanceTo(point(stand,0,.155))).toBeLessThan(.001)
      }
      expect(telescope.position.y).toBeCloseTo(hour===4?.114:.114*.31)
    }
    checkGrip()
    s.f.elapsed=id=>id==='stars'?85.3:0
    advance(.05)
    expect(quill.position.distanceTo(resting)).toBeGreaterThan(.04)
    checkGrip(true)
  })
  it('keeps the enlarged slab on the lake and tappable across the night sky',()=>{
    const {get,pick,rotate}=publicCamera()
    const slab=get('Monolith')
    const mesh=slab.children[0] as T.Mesh
    mesh.geometry.computeBoundingBox()
    const size=mesh.geometry.boundingBox!.getSize(new T.Vector3())
    expect(size.x).toBeCloseTo(.136)
    expect(size.y).toBeCloseTo(.31)
    expect(slab.parent!.position.length()).toBeCloseTo(1.004)
    for(const h of [0,1.5,3]){
      rotate(h)
      for(const d of [237,288,500])expect(pick('Monolith',d)).toBe('monolith')
    }
  })
})
describe('Phone-scale sheep encounter',()=>{
  it('lets a tap on Sable trigger the same rescue from the rose garden',()=>{
    const {rotate,pick,s,get,advance}=publicCamera()
    rotate(3.5)
    for(const d of [237,288,500])expect(pick('Sable',d)).toBe('rose')
    s.tap(pick('Sable',288))
    advance(1.3)
    expect(get('Nose').position.z).toBeLessThan(-.06)
  })
  it('picks the two fleeces through the tilted glass, respecting the foreground',()=>{
    const {rotate,pick}=publicCamera()
    for(const hour of [1.5,2,2.5,3,3.5,4,4.5,5,5.5,6]){
      rotate(hour)
      for(const name of ['Grazer','Nose']){
        for(const disc of [237,288,500])expect(pick(name,disc),name+' at '+hour+' / '+disc).toBe('sheep')
        if(hour>=2.5&&hour<=5.5){
          for(const [x,y] of [[-4,0],[4,0],[0,-4],[0,4]])
            expect(pick(name,288,x,y),name+' at '+hour+' / '+x+','+y).toBe('sheep')
        }
      }
    }
  })
  it('touches the outside of the bell where the print forms, then releases it',()=>{
    const {s,advance,get,world}=garden()
    const muzzle=()=>get('Nose').children[1].localToWorld(new T.Vector3(.024,-.004,0))
    const glass=get('Bell')
    const print=get('Nose print')
    s.tap('sheep')
    for(let i=0;i<34;i++){
      advance(.1);world.updateMatrixWorld(true)
      const nose=muzzle()
      const p=glass.worldToLocal(nose.clone())
      expect(Math.hypot(p.x-.072,p.z)).toBeGreaterThan(.073)
      if(i===13){
        expect(print.visible).toBe(true)
        expect(nose.distanceTo(print.getWorldPosition(new T.Vector3()))).toBeLessThan(.013)
      }
    }
    expect(muzzle().distanceTo(print.getWorldPosition(new T.Vector3()))).toBeGreaterThan(.08)
  })
  it('holds a step across a spin, ignores competing taps and resumes without restarting',()=>{
    const {advance,get,turn,s}=garden()
    s.tap('sheep');advance(.77)
    const nose=get('Nose'),p=nose.position.clone()
    turn(12);advance(6);turn(3.5)
    expect(nose.position.z).toBeCloseTo(p.z)
    advance(.8)
    expect(nose.position.z).toBeLessThan(-.06)
    s.tap('rose');advance(2.6)
    expect(nose.position.z).toBeCloseTo(.012)
    expect(get('Nose print').visible).toBe(true)
    s.tap('sheep');advance(1.3)
    expect(nose.position.z).toBeLessThan(-.06)
  })
})

describe('Resident continuity at the old visibility cutoffs',()=>{
  it.each([
    ['Oriel',4.24,4.25,12.5],['Sable',8.49,8.5,13],['Fern',20.24,20.25,6],
    ['Sienna',21.99,22,10],['Fennec',23.66,23.67,9],
  ] as const)('keeps %s in place while turning across the back of the globe',(name,awake,bedtime,far)=>{
    const {turn,get,advance}=garden(awake)
    const actor=get(name)
    if(name==='Fern')advance(2.2)
    turn(bedtime);advance(wait[name]-.1)
    const start=actor.position.clone()
    advance(1.9)
    const position=actor.position.clone(),heading=actor.quaternion.clone()
    expect(position.distanceTo(start)).toBeGreaterThan(.01)
    turn(far);turn(awake)
    expect(actor.visible).toBe(true)
    expect(actor.position.distanceTo(position)).toBeLessThan(.001)
    expect(actor.quaternion.angleTo(heading)).toBeLessThan(.01)
    let step=0,swing=0
    for(let i=0;i<frames(wait[name],4);i++){
      advance(.05)
      step=Math.max(step,actor.position.distanceTo(position))
      swing=Math.max(swing,actor.quaternion.angleTo(heading))
      position.copy(actor.position)
      heading.copy(actor.quaternion)
    }
    expect(step).toBeLessThan(.021)
    expect(swing).toBeLessThan(.46)
    expect(actor.visible).toBe(true)
    expect(actor.position.distanceTo(start)).toBeLessThan(.01)
  })
})
