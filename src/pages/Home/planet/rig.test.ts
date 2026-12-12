import {expect, it} from 'vitest'
import * as T from 'three'
import {buildDay} from './day'
import {buildNight} from './night'
import {elevation} from './relief'
import {score} from './score'

it('supports the moving tails on the meadow and rose banks independently of the view',()=>{
  const world=new T.Group()
  new T.Scene().add(world)
  const day=buildDay(world),night=buildNight(world)
  const sky=(hours:number)=>({hours, darkness:hours>18?1:0,dawn:6,dusk:18})
  const state=score(sky(12)), p=new T.Vector3(), local=new T.Matrix4(), inv=new T.Matrix4()
  const names=['bramble','clover','juniper','Sable','Pip','Milo','maple']
  const tails=names.map(name=>world.getObjectByName(name)!.children[3] as T.Mesh)
  const minimum=names.map(()=>Infinity)
  for(const [hour,frames] of [[12,1],[20,110],[9.5,120],[20,42],[9,20],[20,90]]){
    state.sky(sky(hour))
    for(let i=0;i<frames;i++){
      world.rotation.y=(hour-12)*Math.PI/12
      state.tick(.1)
      day(state.f);night(state.f)
      world.updateMatrixWorld(true)
      inv.copy(world.matrixWorld).invert()
      tails.forEach((tail,k)=>{
        if(!tail.parent!.visible)return
        const a=tail.geometry.attributes.position
        local.multiplyMatrices(inv,tail.matrixWorld)
        // Sample the lower arc of each ring from the tail root to the tip.
        for(let j=0;j<a.count;j+=3){
          p.fromBufferAttribute(a,j).applyMatrix4(local)
          minimum[k]=Math.min(minimum[k],p.length()-1-elevation(p.normalize()))
        }
      })
    }
  }
  for(const [k,low] of minimum.entries()){
    expect(Number.isFinite(low)).toBe(true)
    expect(low,names[k]).toBeGreaterThan(-.003)
  }
},30000)
