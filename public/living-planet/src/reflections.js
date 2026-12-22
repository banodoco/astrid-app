import {T,world,V,step} from './kit.js'
import {daylight,gardenSurface,lowerSurface} from './flow.js'

// The lower ponds differ in height by only .01. Share a mirror and draw
// just the objects near the water, never the pools or the full planet.
const eye=new T.PerspectiveCamera(),focus=V()
const plane=new T.Plane(),clip=new T.Vector4(),corner=new T.Vector4(),up=V(0,1,0)
function surface(level,layer,names,uniforms,limit){
 const target=new T.WebGLRenderTarget(1,1)
 uniforms.mirror.value=target.texture
 return {level,layer,names,uniforms,target,limit}
}
const garden=surface(.32,1,['red-bridge','cherry-grove'],gardenSurface,846)
const lower=surface(-2.215,2,['east-pier','suspension-bridge','hammock-landing','silver-fish'],lowerSurface,704)
let ready=false
function draw(renderer,scene,camera,aim,b,weight){
 const {level,layer,uniforms,target,limit}=b
 uniforms.mirrorWeight.value=weight*step(level,level+1,camera.position.y)
 if(!uniforms.mirrorWeight.value)return
 const {width:w,height:h}=renderer.domElement
 const scale=Math.min(.64,limit/Math.max(w,h))
 target.setSize(Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)))
 eye.layers.set(layer)
 eye.position.copy(camera.position);eye.position.y=2*level-eye.position.y
 focus.copy(aim);focus.y=2*level-(aim.y+.259)
 eye.lookAt(focus)
 eye.updateMatrixWorld()
 const projection=eye.projectionMatrix.copy(camera.projectionMatrix)
 // Oblique near plane removes the submerged pier legs and the hidden
 // part of the fish from the reflection without duplicating materials.
 plane.set(up,-level+.003).applyMatrix4(eye.matrixWorldInverse)
 clip.set(...plane.normal.toArray(),plane.constant)
 corner.set(Math.sign(clip.x),Math.sign(clip.y),1,1).applyMatrix4(camera.projectionMatrixInverse)
 clip.multiplyScalar(2/clip.dot(corner))
 const e=projection.elements
 e[2]=clip.x;e[6]=clip.y;e[10]=clip.z+1;e[14]=clip.w
 eye.projectionMatrixInverse.copy(projection).invert()
 uniforms.projection.value.multiplyMatrices(projection,eye.matrixWorldInverse)
 renderer.setRenderTarget(target)
 renderer.render(scene,eye)
}
export function reflectWater(renderer,scene,camera,aim,day){
 daylight.value=day
 if(!ready){
  for(const {layer,names} of [garden,lower]){
   for(const name of names)world.getObjectByName(name).traverse(o=>o.layers.enable(layer))
   scene.traverse(o=>{if(o.isLight)o.layers.enable(layer)})
  }
  ready=true
 }
 const shadows=renderer.shadowMap.autoUpdate
 renderer.shadowMap.autoUpdate=false
 const {x,z}=camera.position
 draw(renderer,scene,camera,aim,garden,step(-3,2,z))
 draw(renderer,scene,camera,aim,lower,step(1,8,Math.max(x,-z)))
 renderer.shadowMap.autoUpdate=shadows
}
