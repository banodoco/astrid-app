import {describe, it, expect} from 'vitest'
import * as T from 'three'
import {buildCarvings} from './carvings'
import {score} from './score'
import {collision} from './collisionProbe'
import {elevation} from './relief'

const at=(hours:number)=>({hours, darkness:0,dawn:6,dusk:18})

function stage(h:number){
  const world=new T.Group(),update=buildCarvings(world),s=score(at(h))
  const run=(frames:number)=>{
    for(let i=0;i<frames;i++){s.tick(1/30);update(s.f)}
  }
  run(1)
  return {world,run,s,fig:world.getObjectByName('Fig')!,pip:world.getObjectByName('Pippin')!}
}

describe('the quarry',()=>{
  it('lets both residents cross a shift change without disappearing on a moving dial',()=>{
    const {fig,pip,s,run}=stage(8)
    for(let i=0;i<80;i++){
      s.sky(at(8-i*.02));run(1)
      expect(fig.visible&&pip.visible).toBe(true)
      expect(fig.position.z).toBeCloseTo(.018)
    }
    run(83)
    expect(pip.position.z).toBeLessThan(fig.position.z)
    const p=pip.position.clone()
    s.sky(at(8));run(2)
    expect(pip.position.distanceTo(p)).toBeLessThan(.001)
    run(110)
    expect(pip.position.z).toBeCloseTo(.018)
    expect(fig.visible&&pip.visible).toBe(true)
  })
  it('finishes the trip behind the shutter, then emerges before walking back',()=>{
    const {fig,pip,s,run}=stage(7.5)
    s.sky(at(7));run(250)
    for(const resident of [fig,pip]){
      expect(resident.visible).toBe(false)
      expect(resident.position.z).toBeLessThan(-.13)
    }
    s.sky(at(7.5));run(41)
    expect(fig.visible).toBe(true)
    expect(fig.position.z).toBeLessThan(-.13)
    run(230)
    expect(fig.position.z).toBeCloseTo(.018)
    expect(pip.position.z).toBeCloseTo(.018)
  })
  it('reacts to a tap even while the mill owns the scene clock',()=>{
    const {fig,pip,s,run}=stage(10.75)
    const head=pip.rotation.y,start=fig.position.x
    s.tap('quarry');run(34)
    expect(pip.rotation.y-head).toBeGreaterThan(.28)
    expect(fig.position.x-start).toBeGreaterThan(.06)
  })

  it('keeps feet, chests and noses above the actual hillside through both turns',()=>{
    const {world,s,fig,pip,run}=stage(12)
    const point=new T.Vector3()
    // Sample the shift change, a reversal at the crest and both directions
    // through the shelter. Check the posed surfaces, including each sole.
    for(const [hour,frames] of [[12,12],[20,132],[12,48],[20,210],[12,282]]){
      s.sky(at(hour))
      for(let i=0;i<frames;i+=6){
        if(hour===12&&i===0)s.tap('quarry')
        run(6)
        world.updateMatrixWorld(true)
        for(const actor of [fig,pip]){
          if(!actor.visible)continue
          let closest=Infinity
          // Head, bib, near and far arms, thighs and feet. The rig handles
          // the flexible tail separately from the weight-bearing stance.
          for(const index of [0,2,4,5,6,7,8,9])actor.children[index].traverseVisible(mesh=>{
            if(!(mesh instanceof T.Mesh))return
            const vertices=mesh.geometry.attributes.position
            for(let j=0;j<vertices.count;j++){
              point.fromBufferAttribute(vertices,j).applyMatrix4(mesh.matrixWorld)
              const gap=point.length()-1-elevation(point.normalize())
              if(gap<0)throw Error(JSON.stringify({actor:actor.name,hour,i,index,gap}))
              closest=Math.min(closest,gap)
            }
          })
          if(actor.position.z===.018)expect(closest).toBeLessThan(.01)
        }
      }
    }
  },15000)
})

describe('resident continuity during a spin',()=>{
  it('keeps Daniel on his route through both old visibility cutoffs',()=>{
    const {world,s,run}=stage(16)
    const daniel=world.getObjectByName('Daniel')!
    s.sky(at(19.2));run(90)
    const p=daniel.position.clone()
    expect(p.z).toBeGreaterThan(.06)
    for(const h of [23.49,23.51,0,6,9,10,19,17]){
      s.sky(at(h));run(1)
      expect(daniel.visible).toBe(true)
      expect(daniel.position.distanceTo(p)).toBeLessThan(.001)
    }
    run(110)
    expect(daniel.position.z).toBeCloseTo(.05)
    s.sky(at(19));run(195)
    expect(daniel.visible).toBe(false)
    expect(daniel.position.z).toBeCloseTo(.245)
  })
  it('starts on separate mats and never places a sleeper back at the plinth during a spin',()=>{
    const {fig,pip,s,run}=stage(1)
    expect(fig.position.x).toBeGreaterThan(pip.position.x)
    for(const actor of [fig,pip]){
      expect(actor.visible).toBe(false)
      expect(actor.position.z).toBeLessThan(-.13)
    }
    for(const h of [4,8,10,18.3,1,7.5]){
      s.sky(at(h));run(1)
      expect(fig.visible||pip.visible).toBe(false)
    }
    run(110)
    expect(fig.visible&&pip.visible).toBe(true)
    const a=fig.position.clone(),b=pip.position.clone()
    for(const h of [18.1,23,2,4,8]){
      s.sky(at(h));run(1)
      expect(fig.position.distanceTo(a)).toBeLessThan(.001)
      expect(pip.position.distanceTo(b)).toBeLessThan(.001)
    }
  })
})

it('preserves the dimensions of the small hand tool and shutter while closing',()=>{
  const {world,s,run}=stage(12)
  const tool=world.getObjectByName('Quarry chisel')!
  const shutter=world.getObjectByName('Quarry shutter')!
  expect(tool.scale.toArray()).toEqual([.056,.008,.008])
  s.sky(at(20))
  for(let i=0;i<270;i++){
    run(1)
    expect(shutter.scale.y).toBeLessThanOrEqual(.063)
    expect(tool.scale.length()).toBeLessThan(.06)
  }
  expect(tool.scale.length()).toBe(0)
  expect(shutter.scale.y).toBeCloseTo(.063)
})

// Test the posed vertices in the court frame. The root alone cannot detect
// sweeping a nose or the tip of a tail into the block while turning.
function geometryBox(obj:T.Object3D,court:T.Object3D){
  const inv=court.matrixWorld.clone().invert(),p=new T.Vector3(),mat=new T.Matrix4(),bounds=new T.Box3()
  obj.traverse(mesh=>{
    if(!(mesh instanceof T.Mesh)||mesh.material.transparent)return
    mat.multiplyMatrices(inv,mesh.matrixWorld)
    const a=mesh.geometry.attributes.position
    for(let i=0;i<a.count;i++)bounds.expandByPoint(p.fromBufferAttribute(a,i).applyMatrix4(mat))
  })
  return bounds
}

it('keeps posed noses, tails and tools clear on every leg including mid-turn reversals',()=>{
  const {world,s,fig,pip,run}=stage(8),court=fig.parent!
  world.updateMatrixWorld()
  const plinth=geometryBox(world.getObjectByName('Quarry plinth')!,court)
  const sculpture=geometryBox(world.getObjectByName('Quarry statue')!,court)
  for(const [h,frames] of [[8,425],[6,140],[8,60],[6,130],[8,60],[6,230],[8,290],[18,270],[17,300]]){
    s.sky(at(h))
    for(let n=0;n<frames;n++){
      if(n===61)s.tap('quarry')
      run(1)
      if(n%2!==0)continue
      court.updateWorldMatrix(true,true)
      for(const actor of [fig,pip]){
        for(const mesh of actor.children){
          if(mesh instanceof T.Mesh&&mesh.material.transparent)continue
          const box=geometryBox(mesh,court)
          // The stones along the millstream project into the west turn.
          if(mesh.name==="Pippin head")expect(box.min.x).toBeGreaterThan(-.2)
          if(box.intersectsBox(plinth)||box.intersectsBox(sculpture)){
            throw new Error(JSON.stringify({name:actor.name,part:mesh.name,i:actor.children.indexOf(mesh),h,n,box,plinth,sculpture}))
          }
        }
      }
    }
  }
})

it('stays inside the opening when using the mats',()=>{
 const {world,s,fig,pip,run}=stage(8),bunk=world.getObjectByName('Quarry shutter')!.parent!
 const v=new T.Vector3(),mat=new T.Matrix4(),worst=[0,0,0,0]
 for(const [h,frames] of [[6,270],[8,270],[6,137],[8,28],[6,47],[8,34],[6,180],[8,114],[6,39],[8,137]]){
   s.sky(at(h))
   for(let i=0;i<frames;i++){
     run(1)
     fig.parent!.updateWorldMatrix(true,true)
     const inv=bunk.matrixWorld.clone().invert()
     if(geometryBox(fig,bunk).intersectsBox(geometryBox(pip,bunk)))throw new Error(JSON.stringify({i,h,fig:geometryBox(fig,bunk),pip:geometryBox(pip,bunk)}))
     for(const actor of [fig,pip])actor.traverse(mesh=>{
      if(!(mesh instanceof T.Mesh)||mesh.material.transparent)return
      mat.multiplyMatrices(inv,mesh.matrixWorld)
      const a=mesh.geometry.attributes.position
      for(let j=0;j<a.count;j++){
        v.fromBufferAttribute(a,j).applyMatrix4(mat)
        if(v.z>.074||Math.abs(v.x)>.113)continue
        const violation=[Math.abs(v.x)-.095,v.y-.075,-.072-v.z,.006-v.y]
        for(let k=0;k<4;k++)if(violation[k]>worst[k]){worst[k]=violation[k]}
      }
     })
   }
 }
 expect(worst).toEqual([0,0,0,0])
})

it('lands both blows on the tool with the mallet clear of Fig’s face',()=>{
  const {world,fig,run}=stage(8),court=fig.parent!
  const mallet=world.getObjectByName('Quarry mallet')!,head=world.getObjectByName('Fig head')!,tip=world.getObjectByName('Quarry chisel')!
  for(let n=1;n<380;n++){
    court.updateWorldMatrix(true,true)
    const hammer=geometryBox(mallet,court)
    if(hammer.intersectsBox(geometryBox(head,court)))throw new Error(JSON.stringify({n,hammer,head:geometryBox(head,court)}))
    if(n===137||n===209)expect(hammer.intersectsBox(geometryBox(tip,court))).toBe(true)
    run(1)
  }
})

it('passes through the canvas entrance, staying above the boards and between the poles',()=>{
  const {world,s,run}=stage(16)
  const actor=world.getObjectByName('Daniel')!,tent=world.getObjectByName('Daniel tent')!
  const v=new T.Vector3(),mat=new T.Matrix4(),worst=[0,0,0],where=['','','']
  for(const [h,frames] of [[20,200],[16,210],[20,108],[16,45],[20,76],[16,52],[20,84],[16,60],[20,60],[16,201]]){
    s.sky(at(h))
    for(let i=0;i<frames;i++){
      run(1)
      actor.parent!.updateWorldMatrix(true,true)
      const inv=tent.matrixWorld.clone().invert()
      actor.traverse(mesh=>{
        if(!(mesh instanceof T.Mesh)||mesh.material.transparent)return
        mat.multiplyMatrices(inv,mesh.matrixWorld)
        const a=mesh.geometry.attributes.position
        for(let j=0;j<a.count;j++){
          v.fromBufferAttribute(a,j).applyMatrix4(mat)
          if(v.z<-.083)continue
          const violation=[Math.abs(v.x)+.75*v.y-.104,v.z-.082,.001-v.y]
          for(let k=0;k<3;k++)if(violation[k]>worst[k]){
            worst[k]=violation[k]
            where[k]=JSON.stringify({h,i,local:v,child:actor.children.indexOf(mesh)})
          }
        }
      })
    }
  }
  expect(worst,where.join(' ')).toEqual([0,0,0])
})

it('checks real solid surfaces at either doorway in both directions and through turnarounds',()=>{
  const {world,s,fig,pip,run}=stage(16)
  const daniel=world.getObjectByName('Daniel')!,tent=world.getObjectByName('Daniel tent')!
  const shelter=world.getObjectByName('Quarry shelter')!.parent!
  const tower=world.getObjectByName('Derrick tower')!
  const tin=world.getObjectByName('Daniel tin')!,lid=world.getObjectByName('Daniel lid')!
  for(const [h,frames] of [[20,260],[16,270],[20,108],[16,39],[20,120],[16,42],[20,110],[16,88],[20,33],[16,192]]){
    s.sky(at(h))
    for(let i=0;i<frames;i++){
      run(1)
      if(i%4)continue
      world.updateMatrixWorld(true)
      for(const [actor,set] of [[fig,shelter],[pip,shelter],[daniel,tent],[daniel,tower],[daniel,tin],[daniel,lid]]){
        if(actor!==daniel&&actor.position.z>-.18)continue
        if(actor===daniel&&set!==tent&&actor.position.z>.19)continue
        const hit=collision(actor,set)
        if(hit){
          const local=set.worldToLocal(hit.point).toArray()
          throw new Error(JSON.stringify({actor:actor.name,obstacle:set.name||hit.obstacle.parent!.name,h,i,local}))
        }
      }
    }
  }
},20000)
