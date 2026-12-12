import {expect,it} from 'vitest'
import * as T from 'three'
import {buildTerrain} from './terrain'
import {buildDay} from './day'
import {buildNight} from './night'
import {score} from './score'

function waterClock(mesh:T.Mesh){
  const shader={...T.ShaderLib.lambert,uniforms:{}} as Parameters<T.Material['onBeforeCompile']>[0]
  ;(mesh.material as T.Material).onBeforeCompile(shader,{} as T.WebGLRenderer)
  expect(shader.vertexShader).toContain('vWater=waterFlow')
  expect(shader.fragmentShader).toContain('outgoingLight += pearl')
  return shader.uniforms.waterClock.value as T.Vector2
}

it('keeps crests on the painted water and stills every pool on the same paused frame',()=>{
  const world=new T.Group()
  const update=buildTerrain(world)
  buildDay(world)
  buildNight(world)
  const surfaces:T.Mesh[]=[]
  world.traverse(o=>{
    if(o instanceof T.Mesh&&o.geometry.hasAttribute('waterFlow'))surfaces.push(o)
  })
  expect(surfaces).toHaveLength(3)
  const [river,pond,moon]=surfaces
  expect(river.name).toBe('River, lake and trails')
  expect(pond.parent!.parent!.name).toBe('Meadow pond')
  expect(moon.name).toBe('Moon pool surface')
  const clocks=surfaces.map(waterClock)
  const positions=surfaces.map(m=>m.geometry.getAttribute('position').array.slice())
  const state=score({hours:12,dawn:6,dusk:18,darkness:0})
  state.tick(2)
  update(state.f)
  for(const clock of clocks)expect(clock.toArray()).toEqual([2,1])
  state.sky({hours:0,dawn:6,dusk:18,darkness:1})
  state.tick(0)
  update(state.f)
  for(const clock of clocks)expect(clock.toArray()).toEqual([2,0])
  for(const [index,surface] of surfaces.entries()){
    const flow=surface.geometry.getAttribute('waterFlow')
    const vertices=surface.geometry.getAttribute('position')
    expect(vertices.array.every((n:number,i:number)=>n===positions[index][i])).toBe(true)
    expect(flow.count).toBe(vertices.count)
    const active=new Set<string>()
    for(let i=0;i<flow.count;i++){
      if(!flow.getW(i))active.add('dry')
      else active.add(flow.getZ(i)>1?'falls':flow.getZ(i)>0?'river':'still')
    }
    expect(active).toEqual(new Set(surface===river?['falls','river','still','dry']:['still','dry']))
  }
})
