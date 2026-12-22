import {G,V,rod,ball,cone,wood,moving,sin,cos,step} from './kit.js'
import {MINK_BONES as B} from './folk.js'

// This little spectator watches the approaching hiker. The rock has a
// fixed pose, so its world-to-local transform can be cached before batching.
export function greeting(p,body,head,traveler,{coat:fur,paw}){
 const frame=p.matrixWorld
 p.updateWorldMatrix(true,false)
 const fromWorld=frame.clone().invert(),focus=V()
 const {shoulder,neck,bodyYSit}=B
 cone(body,0x217667,0,neck.y-.011,0,.19,.204,.061,16)
 cone(body,0x4aab93,0,neck.y-.037,0,.207,.212,.025,16)
 const left=[-.207,bodyYSit+.184,B.elbow.z+.001],knee=[-.146,bodyYSit+.084,B.chestZ-.002]
 rod(p,fur,[-shoulder.x-.009,bodyYSit+shoulder.y-.008,shoulder.z+.034],left,.073,.061)
 rod(p,fur,left,knee,.061,.042)
 ball(p,paw,...knee,.052)
 const elbow=[.317,bodyYSit+.256,B.elbow.z+.014]
 rod(p,fur,[shoulder.x+.009,bodyYSit+shoulder.y-.016,shoulder.z+.028],elbow,.071,.054)
 ball(p,fur,...elbow,.056)
 const arm=G(p,...elbow)
 arm.name='greeting-arm'
 rod(arm,fur,[0,0,0],[0,.192,0],.054,.042)
 ball(arm,paw,0,.199,0,.051,.061,.047).name='wave-paw'
 arm.rotation.order='ZXY'
 moving(arm,t=>{
  traveler.localToWorld(focus.set(0,B.bodyYStand+B.headY-.09,B.headZ+.006)).applyMatrix4(fromWorld)
  const distance=Math.hypot(focus.x,focus.z)
  const near=step(1.539,.947,distance)
  head.rotation.order='YXZ'
  head.rotation.y=.89*Math.tanh(Math.atan2(focus.x,focus.z)*1.24)
  head.rotation.x=-.728*Math.atan2(focus.y-(bodyYSit+B.headY-.012),distance)+.029*cos(1.795*t)
  arm.rotation.x=2.364-2.166*near
  arm.rotation.z=.305-.571*near+.293*sin(t*9.3)*near
 })
}
