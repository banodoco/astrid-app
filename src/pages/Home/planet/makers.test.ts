import {collision} from './collisionProbe'
import {buildRiver} from './river'
import {elevation} from './relief'
import {describe,expect,it} from 'vitest'
import {Group,Matrix4,Mesh,Quaternion,Vector3} from 'three'
import {buildMakers} from './makers'
import {score} from './score'

const sky=(hours:number)=>({hours, darkness:0,dawn:6,dusk:18})

describe('mill crossing',()=>{
 it('keeps the tails and noses clear of the door during closing and threshold reversals',()=>{
   const world=new Group()
   const update=buildMakers(world)
   const door=world.getObjectByName('Mill door')!
   const skins:Mesh[]=[]
   for(const name of ['Cora','Rowan']){
     world.getObjectByName(name)!.traverse(o=>{
       if(o instanceof Mesh&&!o.material.transparent)skins.push(o)
     })
   }
   expect(skins.length).toBeGreaterThan(0)
   const inv=new Matrix4(),local=new Matrix4(),p=new Vector3()
   // The door is a disc hinged at its left edge. Test the actual posed
   // skin against the disc in the moving door's own coordinate system.
   for(const reverseAt of [10.05,10.43,11,11.38,13.6]){
     const s=score(sky(16.75))
     s.f.home=8
     for(let frame=0;frame<850;frame++){
       if(s.f.home>=reverseAt-.00001&&s.f.away)s.sky(sky(16.5))
       s.tick(1/60)
       update(s.f)
       if(s.f.home<8)break
       world.updateMatrixWorld(true)
       inv.copy(door.matrixWorld).invert()
       for(const skin of skins){
         local.multiplyMatrices(inv,skin.matrixWorld)
         const a=skin.geometry.attributes.position
         for(let j=0;j<a.count;j++){
           p.fromBufferAttribute(a,j).applyMatrix4(local)
           if(p.z>-.006&&p.z<.014&&(p.x-.08)**2+p.y*p.y<.083**2)
             throw new Error('Door intersects a maker at '+s.f.home)
         }
       }
     }
     expect(s.f.home).toBeLessThan(8)
   }
 })
 it.each([30,60])('keeps both walkers continuous across cuts and reversals at %i fps',fps=>{
   const world=new Group()
   const update=buildMakers(world)
   const s=score(sky(16.75))
   update(s.f)
   const walkers=['Cora','Rowan'].map(name=>({
     root:world.getObjectByName(name)!,last:new Vector3(),pose:new Quaternion()
   }))
   let fastest=0,turn=0
   function run(hour:number,frames:number){
     s.sky(sky(hour))
     for(let i=0;i<frames;i++){
       for(const w of walkers){
         w.last.copy(w.root.position)
         w.pose.copy(w.root.quaternion)
       }
       s.tick(1/fps);update(s.f)
       for(const w of walkers){
         fastest=Math.max(fastest,w.last.distanceTo(w.root.position)*fps)
         turn=Math.max(turn,w.pose.angleTo(w.root.quaternion)*fps)
       }
     }
   }
   run(16.75,7*fps)
   for(const hour of [19.3,1,7,12,16.8,16.55,16.76,16.7])run(hour,1)
   expect(s.f.home).toBeCloseTo(7)
   run(14,2*fps)
   run(19.25,6*fps)
   run(16.7,2*fps)
   run(16.76,12*fps)
   expect(s.f.home).toBe(19)
   run(5.9,1)
   run(6.3,5*fps)
   run(12,18*fps)
   expect(s.f.home).toBe(0)
   // Physical travel stays within one stride per frame even on steep banks.
   expect(fastest).toBeLessThan(.65)
   expect(turn).toBeLessThan(20)
 })
})
it('keeps the makers separated with hind paws on the bank and both roots on the cottage floor',()=>{
  const world=new Group(),update=buildMakers(world),s=score(sky(16.75))
  const walkers=['Cora','Rowan'].map(n=>world.getObjectByName(n)!)
  const door=world.getObjectByName('Mill door')!,room=door.parent!
  let low=1,info='',minGap=9,gapInfo='',mx=0,pose=''
  const p=new Vector3()
  for(let i=0;i<60*13;i++){
    s.tick(1/60);update(s.f);world.updateMatrixWorld(true)
    const gap=walkers[0].position.distanceTo(walkers[1].position)
    if(gap<minGap){minGap=gap;gapInfo=i/60+''}
    for(const walker of walkers){
      const inRoom=room.worldToLocal(p.copy(walker.position)).clone()
      const clearance=walker.position.length()-1-elevation(walker.position.clone().normalize())
      if(inRoom.z<.18&&Math.abs(inRoom.x)<.11&&Math.abs(inRoom.y-.009)>mx){mx=Math.abs(inRoom.y-.009);pose=[walker.name,i/60,inRoom.x,inRoom.y,inRoom.z].join(',')}
      walker.traverse(o=>{
        if(!(o instanceof Mesh)||o.material.transparent||o.scale.x!==.031)return
        p.set(0,-.5,0).applyMatrix4(o.matrixWorld)
        const height=p.length()-1-elevation(p.clone().normalize())
        if(height<low){low=height;info=[walker.name,i/60,clearance,inRoom.z].join(',')}
      })
    }
  }
  expect(low,info).toBeGreaterThan(.0001)
  expect(low).toBeLessThan(.01)
  expect(minGap,gapInfo).toBeGreaterThan(.07)
  expect(mx,pose).toBeLessThan(.006)
})
it.each([30,60])('sweeps rear contacts in both directions and through a held turn at %i fps',fps=>{
  const world=new Group(),update=buildMakers(world),s=score(sky(16.75))
  const walkers=['Cora','Rowan'].map(n=>world.getObjectByName(n)!)
  const p=new Vector3()
  let low=1,info='',fast=0
  const previous=walkers.map(w=>w.position.clone())
  const pass=(seconds:number)=>{
    for(let i=0;i<seconds*fps;i++){
      s.tick(1/fps);update(s.f);world.updateMatrixWorld(true)
      for(const [j,w] of walkers.entries()){
        if(i>0)fast=Math.max(fast,w.position.distanceTo(previous[j])*fps)
        previous[j].copy(w.position)
        w.traverse(o=>{
          if(!(o instanceof Mesh)||o.material.transparent||o.scale.x!==.031)return
          p.set(0,-.5,0).applyMatrix4(o.matrixWorld)
          const h=p.length()-1-elevation(p.clone().normalize())
          if(h<low){low=h;info=[w.name,s.f.home,h].join(',')}
        })
      }
    }
  }
  pass(10.47);s.sky(sky(16.55));pass(1.3);s.sky(sky(17));pass(4)
  s.sky(sky(16.5));pass(16)
  expect(s.f.home).toBe(0)
  expect(low).toBeLessThan(.01)
  expect(low,info).toBeGreaterThan(.0001)
  expect(fast).toBeLessThan(.65)
})
it('braces the actual front rim with a paw as the wheel catches and the peg seats',()=>{
  const world=new Group(),update=buildMakers(world),s=score(sky(12))
  const wheel=world.getObjectByName('Mill wheel')!
  const cora=world.getObjectByName('Cora')!
  const forelimbs:Mesh[]=[]
  cora.traverse(o=>{
    if(o instanceof Mesh && o.geometry.attributes.color && o.geometry.attributes.position.count===5*8*6)forelimbs.push(o)
  })
  expect(forelimbs).toHaveLength(2)
  const p=new Vector3(),transform=new Matrix4()
  for(const at of [2.4,3.7,8.65,10.6,12.25]){
    s.f.mill=at;update(s.f);world.updateMatrixWorld(true)
    let nearest=Infinity
    for(const arm of forelimbs){
      transform.copy(wheel.matrixWorld).invert().multiply(arm.matrixWorld)
      const points=arm.geometry.attributes.position
      // Last skin section goes from the paw pad to the tip. The front rim
      // consists of twelve individual wooden bars, so test in each bar's frame.
      for(let j=points.count-48;j<points.count;j++){
        p.fromBufferAttribute(points,j).applyMatrix4(transform)
        for(let i=0;i<12;i++){
          const a=i*Math.PI/6,x=p.x*Math.cos(a)+p.y*Math.sin(a),y=p.y*Math.cos(a)-p.x*Math.sin(a)
          nearest=Math.min(nearest,Math.hypot(Math.max(0,Math.abs(x)-.024),
            Math.max(0,Math.abs(y-.087)-.0075),Math.max(0,Math.abs(p.z-.025)-.004)))
        }
      }
    }
    expect(nearest,'paw clearance at '+at).toBeLessThan(.001)
  }
})

it('clears the wheel on departure and the high bank at both ends of the bridge crossing',()=>{
  const world=new Group(),update=buildMakers(world),s=score(sky(12))
  const wheel=world.getObjectByName('Mill wheel')!
  const workers=['Rowan','Cora'].map(name=>{
    const rig=world.getObjectByName(name)!.children[0]
    return {head:rig.children[0].children[0] as Mesh,tail:world.getObjectByName(name+'.tail') as Mesh}
  })
  const p=new Vector3(),inv=new Matrix4()
  for(const hour of [17,12]){
    s.sky(sky(hour))
    let wheelGap=1,bankGap=1,trailGap=1
    for(let i=0;i<30*13;i++){
      s.tick(1/30);update(s.f);world.updateMatrixWorld(true)
      inv.copy(wheel.matrixWorld).invert()
      for(const [j,{head,tail}] of workers.entries()){
        const t=s.f.home-j*.94
        const byWheel=j===0&&t>2.45&&t<3.32,byBridge=t>7.23&&t<7.88
        if(!byWheel&&!byBridge){
          if(t>3.5&&t<9.78){
            const pos=tail.geometry.attributes.position
            for(let k=0;k<pos.count;k+=16){
              p.fromBufferAttribute(pos,k).applyMatrix4(tail.matrixWorld)
              trailGap=Math.min(trailGap,p.length()-1-elevation(p.normalize()))
            }
          }
          continue
        }
        for(const mesh of [head,tail]){
          const pos=mesh.geometry.attributes.position
          for(let k=0;k<pos.count;k+=9){
            p.fromBufferAttribute(pos,k).applyMatrix4(mesh.matrixWorld)
            if(byBridge)bankGap=Math.min(bankGap,p.length()-1-elevation(p.normalize()))
            if(byWheel){
              p.applyMatrix4(inv)
              wheelGap=Math.min(wheelGap,Math.max(Math.hypot(p.x,p.y)-.109,Math.abs(p.z)-.028))
            }
          }
        }
      }
    }
    expect(trailGap).toBeGreaterThan(-.004)
    expect(wheelGap).toBeLessThan(1)
    expect(bankGap).toBeLessThan(1)
    expect(wheelGap).toBeGreaterThan(0)
    expect(bankGap).toBeGreaterThan(0)
  }
})

describe('solid buildings on the mill route',()=>{
  it.each(['mill','cottage'])('clears the %s on both trips and when turning back',stage=>{
    const world=new Group(),update=buildMakers(world),s=score(sky(12))
    const {f}=s
    const mill=stage==='mill'
    const workers=['Cora','Rowan'].map(n=>world.getObjectByName(n)!)
    const buildings=[world.getObjectByName(mill?'Water mill':'Makers’ cottage')!]
    if(mill){
      // The service path rounds the far post of the neighbouring boathouse.
      const river=buildRiver(world)
      river(f)
      buildings.push(world.getObjectByName('boathouse.door')!.parent!)
    }
    function check(){
      update(f)
      world.updateMatrixWorld(true)
      for(const actor of workers)for(const building of buildings){
        const hit=collision(actor,building)
        if(hit)throw new Error([actor.name,hit.actor.name,building.name||'boathouse',f.home,
          f.away?'inbound':'outbound',building.worldToLocal(hit.point).toArray()].join(' '))
      }
    }
    // Sweep each region in both directions. The mill is stopped here, so
    // neither worker should have a paw braced against a moving spoke.
    const start=mill?0:7,end=mill?5.4:16
    f.dt=1/10
    for(const away of [true,false]){
      f.away=away
      for(let i=0;i<=(end-start)*10;i++){
        f.home=away?start+i/10:end-i/10
        check()
      }
    }
    // Reverse right beside the wheel, in the arch and in the sleeping room.
    // These are actual 180 degree sweeps. Checking only the endpoints misses
    // the long tail crossing sideways through the jamb.
    const turns=mill?[1.32,1.8,2.1,2.82,3.55,4.35]:[7.62,8.35,9.3,9.98,10.22,10.63,11.27,12.12,12.72,13.4]
    f.dt=.07
    for(const h of turns){
      f.home=h
      for(const away of [true,false]){
        f.away=away
        for(let i=0;i<5;i++){f.t+=f.dt;check()}
      }
    }
  },15000)
})

it('takes a push after repair and sends a single wave without rewinding the wheel',()=>{
  const world=new Group(),update=buildMakers(world),s=score(sky(12))
  const wheel=world.getObjectByName('Mill wheel')!
  const run=(frames:number)=>{for(let i=0;i<frames;i++){s.tick(.05);update(s.f)}}
  run(500)
  const start=wheel.rotation.z
  s.tap('mill');run(10)
  expect(s.f.crest).toBeCloseTo(-.05)
  s.tap('mill');run(12)
  expect(s.f.crest).toBeCloseTo(.55)
  run(18)
  expect(start-wheel.rotation.z).toBeGreaterThan(3)
  expect(s.f.mill).toBe(24)
  run(12);s.tap('mill');run(20)
  expect(s.f.crest).toBeCloseTo(.45)
})
