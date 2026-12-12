import {elevation} from './relief'
import {describe,expect,it} from 'vitest'
import * as T from 'three'
import {buildRiver} from './river'
import {score} from './score'
import {collision} from './collisionProbe'

const at=(hours:number)=>({hours,dawn:6,dusk:18,darkness:0})
function river(hour:number,fps=60){
  const world=new T.Group(),update=buildRiver(world),s=score(at(hour))
  const frame=(dt=1/fps)=>{s.tick(dt);update(s.f)}
  const run=(seconds:number)=>{for(let i=0;i<Math.round(seconds*fps);i++)frame()}
  const turn=(hour:number)=>{s.sky(at(hour));frame(0)}
  frame(0)
  const find=(name:string)=>world.getObjectByName(name)!
  const man=find('boatman'),bank=man.parent!
  const coat=find('boathouse.coat'),door=find('boathouse.door')
  const latitude=()=>Math.asin(bank.position.y/bank.position.length())*180/Math.PI
  return {world,frame,run,turn,s,man,bank,coat,door,latitude,find}
}

describe('riverbank',()=>{
  it.each([30,60])('walks both ways without disappearing outside the porch at %i fps',fps=>{
    const {turn,frame,run,latitude,bank,man,door,coat}=river(12,fps)
    // Go straight through the old longitude cutoff with no settling period.
    for(const hour of [16,17.49,17.5,19.49,19.51,22,23.99,.01,1,7.99]){
      turn(hour);frame()
      expect(man.visible).toBe(true)
      expect(latitude()).toBeCloseTo(33)
    }
    const checkRoute=(morning:boolean)=>{
      let changes=0,dist=0,swing=0
      const oldPosition=bank.position.clone(),oldRotation=bank.quaternion.clone()
      for(let i=0;i<10*fps;i++){
        const wasVisible=man.visible
        frame()
        if(wasVisible!==man.visible){
          changes++
          // The actor swaps only behind a fully closed door.
          expect(door.rotation.y).toBeCloseTo(0)
          expect(latitude()).toBeGreaterThan(56.7)
          expect(man.visible).toBe(morning)
        }
        expect(man.visible&&coat.visible).toBe(false)
        dist=Math.max(dist,oldPosition.distanceTo(bank.position))
        swing=Math.max(swing,oldRotation.angleTo(bank.quaternion))
        oldPosition.copy(bank.position);oldRotation.copy(bank.quaternion)
      }
      expect(changes).toBe(1)
      expect(dist*fps).toBeLessThan(.36)
      expect(swing*fps).toBeLessThan(5)
      expect(door.rotation.y).toBeCloseTo(0)
      expect(coat.visible).toBe(!morning)
    }
    checkRoute(false)
    turn(8);run(.21)
    expect(man.visible).toBe(false)
    checkRoute(true)
    expect(latitude()).toBeCloseTo(33)
  })
  it('plants his feet and turns back instead of snapping as dusk is reversed',()=>{
    const {turn,run,bank,man,latitude}=river(17.49)
    turn(17.5);run(4.4)
    const p=bank.position.clone(),q=bank.quaternion.clone()
    expect(latitude()).toBeGreaterThan(35)
    turn(17.49)
    expect(bank.quaternion.angleTo(q)).toBeCloseTo(0)
    run(1.68)
    expect(bank.quaternion.angleTo(q)).toBeCloseTo(0)
    run(.33)
    expect(bank.position.distanceTo(p)).toBeCloseTo(0)
    expect(bank.quaternion.angleTo(q)).toBeGreaterThan(.1)
    run(6)
    expect(latitude()).toBeCloseTo(33)
    expect(man.visible).toBe(true)
  })
  it('greets a tapped fish once, even when the mill pauses mid-crest',()=>{
    const {s,run,turn,find}=river(12)
    const fish=find('river.fish'),cap=find('boatman.cap'),ripple=find('river.ripple')
    run(14.5);s.tap('fish')
    expect(fish.visible).toBe(true)
    turn(15.5);run(.25)
    expect(cap.rotation.z).toBeGreaterThan(.42)
    run(.73)
    expect(cap.rotation.z).toBeLessThan(.05)
    expect(fish.visible).toBe(false)
    run(1.2);turn(12);run(.8)
    expect(ripple.visible).toBe(false)
    expect(fish.visible).toBe(false)
    run(2);s.tap('fish');run(.38)
    expect(fish.visible).toBe(true)
    expect(fish.position.y).toBeGreaterThan(.02)
    s.tap('fish');run(.54)
    expect(fish.visible).toBe(false)
  })
  it('leaves a tappable reflection and no sleeper on the bank at night',()=>{
    const {s,run,find,man,coat}=river(22)
    expect(man.visible).toBe(false)
    expect(coat.visible).toBe(true)
    expect(find('river.pool').parent?.userData.hit).toBe('fish')
    s.tap('fish');run(.4)
    expect(find('river.ripple').visible).toBe(true)
    expect(find('river.fish').visible).toBe(false)
    run(2)
    expect(find('river.ripple').visible).toBe(false)
    expect(coat.visible).toBe(true)
  })
})
it('shelters the cap below the boathouse roof during both crossings',()=>{
  const {turn,frame,door,man,find}=river(16,30)
  const shed=door.parent!,cap=find('boatman.cap').children[0] as T.Mesh
  const p=new T.Vector3(),matrix=new T.Matrix4()
  const positions=cap.geometry.attributes.position
  for(const hour of [18,13]){
    turn(hour)
    let highest=-Infinity
    for(let i=0;i<30*10;i++){
      frame()
      if(!man.visible)continue
      cap.updateWorldMatrix(true,false)
      shed.updateWorldMatrix(true,false)
      matrix.copy(shed.matrixWorld).invert().multiply(cap.matrixWorld)
      for(let j=0;j<positions.count;j++){
        p.fromBufferAttribute(positions,j).applyMatrix4(matrix)
        if(Math.abs(p.x)<.102&&p.z>=-.09&&p.z<=.106)highest=Math.max(highest,p.y+.16*p.z)
      }
    }
    expect(highest).toBeLessThan(.134)
  }
})


it('steps onto the porch above ground with his cap above his collar when he emerges',()=>{
  const {turn,frame,man,find,door}=river(22)
  const shed=door.parent!,cap=find('boatman.cap')
  const feet=new T.Vector3(),head=new T.Vector3()
  let onPorch=0
  turn(13.5)
  for(let i=0;i<60*6;i++){
    frame()
    if(!man.visible)continue
    shed.worldToLocal(man.getWorldPosition(feet))
    shed.worldToLocal(cap.getWorldPosition(head))
    if(feet.z<.15){
      expect(feet.y).toBeGreaterThan(.003)
      expect(head.y-feet.y).toBeGreaterThan(.048)
      if(feet.z>0)onPorch++
    }
  }
  expect(onPorch).toBeGreaterThan(12)
})
it('clears the open hinge, sloped roof and riverbank during a mid-porch reversal',()=>{
  const {turn,frame,man,door,bank,find}=river(12,30),shed=door.parent!
  const p=new T.Vector3(),v=new T.Vector3()
  let longest=0,low=1,gap=0,roof=-1,intersect=0,info='',footprint='',roofInfo=''
  const cap=find('boatman.cap').children[0] as T.Mesh
  for(const [h,n] of [[17.5,10],[17.49,10],[17.5,7],[17.3,1],[18,10]]){
   turn(h)
   for(let i=0;i<30*n;i++) {
    frame();if(!man.visible)continue
    bank.updateWorldMatrix(true,true);door.updateWorldMatrix(true,true)
    const close=shed.worldToLocal(man.getWorldPosition(p)).clone()
    for(const boot of man.children.slice(0,2)){
     for(const x of [-.008,.023]){
       boot.localToWorld(v.set(x,0,0))
       const signed=v.length()-1-elevation(v.clone().normalize())
       if(close.z>.255){
         if(signed<low){low=signed;footprint=[h,i,close.z,x].join(',')}
         gap=Math.max(gap,signed)
       }
     }
    }
    if(close.z>.245)continue
    man.traverse(o=>{
      if(!(o instanceof T.Mesh)||o.material.transparent)return
      const pose=new T.Matrix4().copy(door.matrixWorld).invert().multiply(o.matrixWorld)
      const roofPose=new T.Matrix4().copy(shed.matrixWorld).invert().multiply(o.matrixWorld)
      const verts=o.geometry.attributes.position
      for(let j=0;j<verts.count;j++){
        p.fromBufferAttribute(verts,j).applyMatrix4(pose)
        if(p.x>0&&p.x<.125&&Math.abs(p.y)<.05&&Math.abs(p.z)<.005){intersect++;if(p.x>longest){longest=p.x;info=[h,i,close.z,p.x,p.z,o===cap,door.rotation.y,p.y].join(',')}}
        if(o!==cap)continue
        p.fromBufferAttribute(verts,j).applyMatrix4(roofPose)
        if(Math.abs(p.x)<.11&&p.z>=-.18&&p.z<=.12){
           const error=p.y+.1*(p.z+.04)-.126
           if(error>roof){roof=error;roofInfo=[h,i,p.x,p.y,p.z].join(',')}
        }
      }
    })
   }
  }
  expect(low,footprint).toBeGreaterThan(-.002)
  expect(gap).toBeLessThan(.02)
  expect(intersect,info).toBe(0)
  expect(roof,roofInfo).toBeLessThan(0)
})

it('keeps both ends of each boot above the porch boards on both trips',()=>{
  const {turn,frame,man,door}=river(12,30),shed=door.parent!
  const p=new T.Vector3()
  for(const hour of [18,12]){
    turn(hour)
    let low=1,samples=0
    for(let i=0;i<300;i++){
      frame()
      if(!man.visible)continue
      for(const boot of man.children.slice(0,2))for(const x of [-.008,.023]){
        shed.worldToLocal(boot.localToWorld(p.set(x,0,0)))
        if(Math.abs(p.x)>.055||p.z<-.18||p.z>.27)continue
        const tread=p.z<.126?.014:p.z<.156?.008:p.z<.196?.0045:p.z<.234?-.002:-.0085
        low=Math.min(low,(p.y-tread)*shed.scale.y)
        if(p.z>.234)samples++
      }
    }
    expect(samples).toBeGreaterThan(30)
    expect(low).toBeGreaterThan(-.001)
  }
})

it('clears the actual shed, swinging door and steps on entry, exit and reversals',()=>{
  const {world,frame,turn,man,door}=river(12,30)
  const shed=door.parent!
  const feet=new T.Vector3()
  let samples=0
  // Sample the swinging panel and pivots more often than the walk.
  // The last two reversals put the brim directly below the lintel.
  for(const [hour,frames] of [[18,300],[12,300],[18,210],[12,30],[18,300],[12,63],[18,39],[12,300]]){
    turn(hour)
    for(let i=1;i<=frames;i++){
      frame()
      if(!man.visible)continue
      const swinging=door.rotation.y>.15&&door.rotation.y<1.6
      if(i%9!==0 && !(swinging&&i%2===0) && !(frames<=63&&i%3===0))continue
      world.updateMatrixWorld(true)
      shed.worldToLocal(man.getWorldPosition(feet))
      if(feet.z>.30)continue
      const hit=collision(man,shed)
      if(hit){
        const where=shed.worldToLocal(hit.point).toArray().join(', ')
        throw Error(`Boatman intersects shed at ${where}, hour ${hour}, frame ${i} of ${frames}`)
      }
      samples++
    }
  }
  expect(samples).toBeGreaterThan(50)
})
