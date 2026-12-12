import {describe,it,expect} from 'vitest'
import * as T from 'three'
import {buildAir} from './air'
import {score} from './score'
import {elevation} from './relief'
import {flightAspect,viewpoint} from './approach'
const at=(hours:number)=>({hours, darkness:1,dawn:6,dusk:18})
function study(h:number){
 const world=new T.Group(),update=buildAir(world),s=score(at(h))
 const run=(seconds:number)=>{
   for(let i=0;i<seconds*10;i++){s.tick(.1);update(s.f)}
 }
 const find=(id:string)=>{
    const a:T.Object3D[]=[]
    world.traverseVisible(o=>{if(o.userData.hit===id)a.push(o)})
    return a
 }
 return {find,s,run,world}
}
describe('night sky',()=>{
 it('one library lands through a reversal, with no duplicate after two taps',()=>{
   const {run,find,s}=study(20.5)
   run(2)
   const balloons=find('balloons')[0],home=balloons.parent!
   expect(home.position.length()).toBeCloseTo(1.008)
   s.tap('library');run(7)
   expect(home.position.length()).toBeGreaterThan(1.09)
   s.tap('balloons');run(1);s.tap('balloons');run(1)
   expect(balloons.children.filter(o=>o.visible)).toHaveLength(12)
   s.sky(at(22.75));run(4);s.sky(at(20));run(15)
   expect(find('balloons')).toHaveLength(1)
   expect(home.position.length()).toBeCloseTo(1.008)
   expect(Math.atan2(home.position.x,home.position.z)*180/Math.PI).toBeCloseTo(-113)
 })
 it('keeps the dock and courier quiet at midnight while the night flight passes',()=>{
    const {find,run}=study(0)
    run(1)
    const grounded=['courier','samara'].map(id=>find(id)[0])
    const starts=grounded.map(g=>g.position.clone())
    run(60)
    grounded.forEach((g,i)=>expect(g.position.distanceTo(starts[i])).toBeLessThan(.0001))
    expect(find('moth')).toHaveLength(0)
    expect(find('balloons')[0].parent!.position.length()).toBeCloseTo(1.008)
 })
})

describe('the dial preserves a flight already in progress',()=>{
  it('does not drop the courier while turning through the old viewing cutoff',()=>{
    const {run,find,s}=study(6.5)
    run(6)
    const courier=find('courier')[0]
    expect(courier).toBeDefined()
    s.sky(at(12.1));run(.3)
    expect(find('courier')[0]).toBe(courier)
    s.sky(at(6.5));run(9)
    expect(find('courier')[0]).toBe(courier)
    expect(Math.atan2(courier.position.x,courier.position.z)*180/Math.PI).toBeCloseTo(128)
  })
  it('keeps the perched moth until it has folded away',()=>{
    const {run,find,s}=study(3.5)
    run(21)
    const moth=find('moth')[0]
    expect(moth).toBeDefined()
    s.sky(at(5.2));run(.2)
    expect(find('moth')[0]).toBe(moth)
    run(2)
    expect(find('moth')).toHaveLength(0)
  })
  it('walks the librarian inside instead of removing the figure at 22:30',()=>{
    const {run,find,s}=study(22.4)
    run(1)
    const home=find('balloons')[0].parent!
    const lark=home.getObjectByName('Lark')!
    s.sky(at(22.6));run(.2)
    expect(lark.visible).toBe(true)
    run(1)
    expect(lark.position.x).toBeCloseTo(-.113)
    run(1.7)
    expect(lark.position.x).toBeGreaterThan(-.06)
    run(2)
    expect(lark.visible).toBe(false)
    expect(lark.position.z).toBeLessThan(0)
  })
})

describe('the morning mooring',()=>{
  it('keeps the house and reader together through morning scrubs and a committed return',()=>{
    const {run,find,s}=study(23)
    run(.1)
    const home=find('balloons')[0].parent!,start=home.position.clone()
    const lark=home.getObjectByName('Lark')!
    expect(lark.visible).toBe(false)
    for(const hour of [6,7.49,7.51,8,11,22.55,7.55,8]){
      s.sky(at(hour));run(.1)
      expect(home.position.distanceTo(start)).toBeLessThan(.0001)
      expect(lark.visible).toBe(false)
    }
    run(6)
    expect(lark.visible).toBe(true)
    run(65)
    expect(home.position.distanceTo(start)).toBeLessThan(.0001)
    s.tap('balloons');run(8)
    expect(home.position.distanceTo(start)).toBeGreaterThan(.01)
    s.sky(at(20.5))
    let maxStep=0
    for(let i=0;i<145;i++){
      const before=home.position.clone()
      run(.1)
      maxStep=Math.max(maxStep,home.position.distanceTo(before))
    }
    expect(maxStep).toBeLessThan(.06)
    expect(Math.atan2(home.position.x,home.position.z)*180/Math.PI).toBeCloseTo(-90)
    expect(find('balloons')).toHaveLength(1)
  })
})

describe('physical landings',()=>{
  it.each([
    ['plane',9,58,27],['courier',6.5,128,-4],['samara',18,-96,22]
  ] as const)('keeps the same %s through spins, repeated taps and landing',(id,h,lon,lat)=>{
    const {s,run,find}=study(h)
    run(1);s.tap(id)
    const flyer=find(id)[0]
    const before=flyer.position.clone()
    let maxStep=0,maxTurn=0,highest=0
    for(let i=0;i<145;i++){
      if(i===14||i===20||i===32||i===69||i===85)s.tap(id)
      if(i===10||i===35||i===80)s.sky(at(i===35?h:23))
      const q=flyer.quaternion.clone()
      run(.1)
      maxStep=Math.max(maxStep,before.distanceTo(flyer.position))
      highest=Math.max(highest,flyer.position.length())
      maxTurn=Math.max(maxTurn,q.angleTo(flyer.quaternion))
      before.copy(flyer.position)
      expect(flyer.visible).toBe(true)
      expect(flyer.scale.toArray()).toEqual([1,1,1])
    }
    expect(maxStep).toBeLessThan(.085)
    expect(maxTurn).toBeLessThan(.55)
    expect(highest).toBeGreaterThan(1.23)
    expect(Math.atan2(before.x,before.z)*180/Math.PI).toBeCloseTo(lon)
    expect(Math.asin(before.y/before.length())*180/Math.PI).toBeCloseTo(lat)
    run(2)
    expect(flyer.position.distanceTo(before)).toBeLessThan(.0001)
  })
  it('lines up with the rails before gliding down the final stretch',()=>{
    const {s,run,find}=study(8.75)
    run(.5)
    const plane=find('plane')[0]
    const dock=plane.position.clone()
    const heading=new T.Vector3(1,0,0).applyQuaternion(plane.quaternion)
    s.tap('plane');run(10.7)
    const start=plane.position.clone()
    expect(start.distanceTo(dock)).toBeGreaterThan(.04)
    let last=start.distanceTo(dock)
    for(let i=0;i<14;i++){
      const nose=new T.Vector3(1,0,0).applyQuaternion(plane.quaternion)
      // Project into the tangent plane to measure heading independently of pitch.
      const up=plane.position.clone().normalize()
      const forward=nose.projectOnPlane(up)
      const rails=heading.clone().projectOnPlane(up)
      expect(forward.angleTo(rails)).toBeLessThan(.1)
      run(.1)
      const now=plane.position.distanceTo(dock)
      expect(now).toBeLessThanOrEqual(last+1e-6)
      last=now
    }
    expect(last).toBeLessThan(.0001)
  })
  it('leaves one letter by the rose while Reed flies back to the orchard',()=>{
    const {world,find,run}=study(6.5)
    run(25)
    const letter=world.getObjectByName('folded letter')!,p=letter.position.clone()
    expect(Math.atan2(p.x,p.z)*180/Math.PI).toBeCloseTo(130)
    run(90)
    const flock=find('courier')[0]
    expect(Math.atan2(flock.position.x,flock.position.z)*180/Math.PI).toBeCloseTo(94)
    expect(letter.position.distanceTo(p)).toBeLessThan(.0001)
  })
})

describe('requesting departures',()=>{
  it.each([12,20])('starts from the spool or plane while the clock says %i',h=>{
    const {run,find,s}=study(h)
    run(.4)
    if(h===12)expect(s.f.focus).toBe('mill')
    const [craft,rack,spool]=find('plane')
    expect(spool).toBeDefined()
    const start=craft.position.clone()
    s.tap(spool.userData.hit)
    run(.8)
    expect(craft.position.distanceTo(start)).toBeGreaterThan(.01)
    s.tap('plane');run(3)
    expect(craft.position.length()).toBeGreaterThan(1.2)
    run(9)
    expect(craft.position.distanceTo(start)).toBeLessThan(.0001)
    s.tap(rack.userData.hit);run(2)
    expect(craft.position.distanceTo(start)).toBeGreaterThan(.07)
  })

  it.each(['library','balloons'])('launches on %s and accepts a return while unloading',id=>{
    const {run,find,s}=study(12)
    run(.4)
    const cluster=find('balloons')[0],cabin=cluster.parent!
    const start=cabin.position.clone()
    expect(cabin.userData.hit).toBe('library')
    s.tap(id);run(1)
    expect(cluster.children.filter(c=>c.visible)).toHaveLength(14)
    expect(cabin.position.distanceTo(start)).toBeGreaterThan(.025)
    run(13.3)
    const dock=cabin.position.clone()
    expect(dock.distanceTo(start)).toBeGreaterThan(.3)
    s.tap('library');run(.5);s.tap('balloons');run(.8)
    expect(cabin.position.distanceTo(dock)).toBeLessThan(.0001)
    run(3)
    expect(cabin.position.distanceTo(dock)).toBeGreaterThan(.07)
    run(14)
    expect(cabin.position.distanceTo(start)).toBeLessThan(.0001)
  })

  it('never sends the house out or back without a tap, even while the plane is flying',()=>{
    const {run,find,s}=study(18)
    run(.1)
    const house=find('balloons')[0].parent!,start=house.position.clone()
    run(75)
    expect(house.position.distanceTo(start)).toBeLessThan(.0001)
    s.sky(at(12));run(12)
    expect(find('plane')[0].position.length()).toBeGreaterThan(1.3)
    s.tap('library');run(1.5)
    expect(house.position.distanceTo(start)).toBeGreaterThan(.04)
    run(13)
    const dock=house.position.clone()
    expect(dock.distanceTo(start)).toBeGreaterThan(.3)
    for(const h of [23,7.8,8,17,20.5,0,12]){
      s.sky(at(h));run(20)
      expect(house.position.distanceTo(dock)).toBeLessThan(.0001)
    }
    s.tap('balloons');run(15)
    expect(house.position.distanceTo(start)).toBeLessThan(.0001)
  })

  it.each([[8.75,'plane',12],[10,'plane',12],[12,'plane',12],[18,'balloons',14],[20.5,'balloons',14]] as const)(
    'launches on tap at %s and keeps the local %s pass clear of the upper crop',(h,id,duration)=>{
      const {find,run,world,s}=study(h)
      run(1)
      const craft=id==='balloons'?find(id)[0].parent!:find(id)[0]
      const origin=craft.position.clone()
      const {distance,altitude,azimuth}=viewpoint(0)
      const radius=Math.sqrt(1+1/Math.pow(.79*Math.tan(13*Math.PI/180),2))
      const camera=new T.PerspectiveCamera(2*Math.atan(Math.tan(13*Math.PI/180)*1.15)*180/Math.PI,1,.1,16)
      camera.position.setFromSphericalCoords(radius*distance,Math.PI/2-altitude,azimuth)
      camera.lookAt(0,0,0);camera.updateMatrixWorld()
      world.rotation.y=(h-12)*Math.PI/12
      run(1)
      expect(craft.position.distanceTo(origin)).toBeLessThan(.0001)

      const central=h===8.75||h===18
      if(central){
        world.updateMatrixWorld(true)
        const ray=new T.Raycaster()
        for(const target of id==='balloons'?[craft.children[0],craft.children[1]]:[craft,find('plane')[2]]){
          const center=(target.userData.hit==='plane'?target.getWorldPosition(new T.Vector3()):new T.Box3().setFromObject(target).getCenter(new T.Vector3())).project(camera)
          ray.setFromCamera(new T.Vector2(center.x,center.y),camera)
          let hit=''
          const first=ray.intersectObject(world,true)[0]
          for(let o:T.Object3D|null=first?.object;o;o=o.parent)hit=hit||o.userData.hit
          expect(hit).toBe(target.userData.hit)
        }
      }
      s.tap(id)
      let highest=0,maxStep=0,clearance=Infinity,right=-Infinity
      const pt=new T.Vector3()
      for(let i=0;i<(duration+3)*10;i++){
        if(i===30)expect(craft.position.distanceTo(origin)).toBeGreaterThan(.025)
        const prev=craft.position.clone()
        run(.1)
        maxStep=Math.max(maxStep,prev.distanceTo(craft.position))
        craft.updateWorldMatrix(true,true)
        craft.traverseVisible(o=>{
          if(!(o instanceof T.Mesh))return
          const a=o.geometry.attributes.position
          for(let j=0;j<a.count;j+=13){
            pt.fromBufferAttribute(a,j).applyMatrix4(o.matrixWorld)
            if(central){
              const d=pt.length()-1
              if(d<.17){
                const gap=d-elevation(pt.clone().normalize().applyAxisAngle(world.up,-world.rotation.y))
                clearance=Math.min(clearance,gap)
              }
            }
            pt.project(camera)
            highest=Math.max(highest,pt.y)
            right=Math.max(right,pt.x)
          }
        })
      }
      // At the two central viewing hours also check the right crop and
      // sample the airframe against the actual slopes at both ends.
      if(central){
        expect(clearance).toBeGreaterThan(0)
        expect(right).toBeLessThan(.33)
      }
      expect(maxStep).toBeLessThan(.085)
      expect(highest).toBeLessThan(.55)
      const end=craft.position.clone()
      run(3)
      expect(craft.position.distanceTo(end)).toBeLessThan(.0001)
    })
})

it('keeps the entire flying library inside the drawing buffer on either horizon',()=>{
  const {world,find,run,s}=study(20.5)
  run(1);s.tap('library')
  const craft=find('balloons')[0].parent!
  expect(craft.userData.airborne).toBe(true)
  const radius=Math.sqrt(1+1/Math.pow(.79*Math.tan(13*Math.PI/180),2))
  const camera=new T.PerspectiveCamera(2*Math.atan(Math.tan(13*Math.PI/180)*1.15)*180/Math.PI,flightAspect,.1,16)
  camera.position.setFromSphericalCoords(radius,Math.PI/2-viewpoint(0).altitude,0)
  camera.lookAt(0,0,0);camera.updateMatrixWorld()
  const point=new T.Vector3()
  let left=0,right=0
  for(let i=0;i<70;i++){
    run(.2)
    for(const hour of [13.5,23.25]){
      world.rotation.y=(hour-12)*Math.PI/12
      craft.updateWorldMatrix(true,true)
      craft.traverseVisible(node=>{
        if(!(node instanceof T.Mesh))return
        const a=node.geometry.attributes.position
        const matrix=camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse).multiply(node.matrixWorld)
        for(let j=0;j<a.count;j++){
          point.fromBufferAttribute(a,j).applyMatrix4(matrix)
          left=Math.min(left,point.x)
          right=Math.max(right,point.x)
        }
      })
    }
    world.rotation.y=0
  }
  expect(left).toBeLessThan(-.85)
  expect(right).toBeGreaterThan(.85)
  expect(Math.max(-left,right)).toBeLessThan(.99)
})
