import {finish} from './finishes.js'
import {packGeometry} from './packing.js'
import * as T from 'three'
export {T}
export const V=(...p)=>new T.Vector3(...p), TAU=2*Math.PI,{sin,cos}=Math
let seed=92371
// Isolate each district's random sequence so edits don't move distant details.
export function district(seedValue,build){
 const previous=seed
 seed=seedValue
 try{return build()}finally{seed=previous}
}
export const rand=(a=0,b=1)=>a+(b-a)*((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)
export const pick=a=>a[Math.floor(rand()*a.length)], clamp=x=>Math.min(1,Math.max(0,x)), mix=(a,b,t)=>a+(b-a)*t
export function step(a,b,x){let t=clamp((x-a)/(b-a));return t*t*(3-2*t)}
export const wood=0x955632, grain=0xc88245,bark=0x623822,ivory=0xffe4b3,ink=0x321f24,brass=0xe8a248
export const stone=[0x897165,0xa08267,0x75655e,0x967c72,0xc49e7c,0x665653],leaves=[0x788137,0x84923b,0x656f2e,0x596729,0x95a33f]
export const world=new T.Group(),tick=[],spots=[],lights=[],glows=[]
export const solid=new T.MeshLambertMaterial({vertexColors:true})
finish(solid)
export const glass=new T.MeshPhongMaterial({color:0xb5eee2,transparent:true,opacity:.26,shininess:60,depthWrite:false,side:T.DoubleSide})
export function G(parent,x=0,y=0,z=0,r=0,s=1){
 const obj=new T.Group()
 obj.position.set(x,y,z);obj.rotation.y=r;obj.scale.setScalar(s);parent.add(obj)
 return obj
}
export function moving(obj,fn){obj.userData.live=true;tick.push(fn);return obj}
export function hot(p,x,y,z,r,title,desc,action){
 const spot={p,pos:V(x,y,z),r,title,desc,action}
 spots.push(spot)
 return spot
}
export function mesh(p,geo,col,x=0,y=0,z=0,sx=1,sy=1,sz=1){
 let m=new T.Mesh(geo,solid);m.userData.tint=new T.Color(col)
 m.position.set(x,y,z);m.scale.set(sx,sy,sz);p.add(m);return m
}
const cube=new T.BoxGeometry(), orb=new T.SphereGeometry(1,12,9),small=new T.IcosahedronGeometry(1,0), stones=[]
for(let i=0;i<9;i++){
 const geo=new T.DodecahedronGeometry(1,i>5?1:0),a=geo.attributes.position
 for(let j=0;j<a.count;j++){
  let x=a.getX(j),y=a.getY(j),z=a.getZ(j),d=1+.09*sin(46*x+11*z+37*y+i)
  a.setXYZ(j,x*d,Math.sign(y)*Math.pow(Math.abs(y),.74)*d,z*d)
 }
 geo.computeVertexNormals();stones.push(geo)
}
export const box=(p,c,x,y,z,w,h,d)=>mesh(p,cube,c,x,y,z,w,h,d)
export const ball=(p,c,x,y,z,w,h=w,d=w)=>mesh(p,w<.037?small:orb,c,x,y,z,w,h,d)
export function rock(p,c,x,y,z,w,h=w,d=w,fine=false){
 let m=mesh(p,w<.09?small:stones[Math.floor(rand(fine?6:0,fine?9:6))],c,x,y,z,w,h,d)
 m.rotation.set(rand(-.13,.13),rand(-.6,.6),rand(-.14,.14));return m
}
const tubes=new Map()
export function cone(p,c,x,y,z,r,b,h,n=10){
 let k=b+'/'+r+'/'+n
 if(!tubes.has(k))tubes.set(k,new T.CylinderGeometry(r,b,h,n))
 let geo=tubes.get(k)
 return mesh(p,geo,c,x,y,z,1,h/geo.parameters.height,1)
}
export function ring(p,c,x,y,z,r,b){
 return mesh(p,new T.TorusGeometry(r,b,6,24),c,x,y,z)
}
const up=V(0,1,0)
function span(p,c,a,b,r,t,n,isBox){
 const v=V(...b).sub(V(...a)),o=V(...a).lerp(V(...b),.5),l=v.length()
 if(l<1e-6)return G(p)
 let m=isBox?box(p,c,...o,r,l,t):cone(p,c,...o,t,r,l,n)
 m.quaternion.setFromUnitVectors(up,v.normalize());return m
}
export const rod=(p,c,a,b,r,t=r,n=8)=>span(p,c,a,b,r,t,n,false)
export const beam=(p,c,a,b,w,d=w)=>span(p,c,a,b,w,d,0,true)
export function grid(p,c,n,m,point,flip=false,flat=false){
 let v=[],idx=[],colors=[]
 for(let j=0;j<=m;j++)for(let i=0;i<=n;i++){
  let [x,y,z,col]=point(i/n,j/m,i,j)
  v.push(x,y,z);colors.push(...new T.Color(col??0xffffff))
  if(i*j){let a=j*(n+1)+i,b=a-n-1;idx.push(b-1,a-1,a,b-1,a,b)}
 }
 let g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute(v,3));g.setAttribute('color',new T.Float32BufferAttribute(colors,3))
 g.setIndex(flip?idx.reverse():idx);if(flat)g=g.toNonIndexed();g.computeVertexNormals()
 return mesh(p,g,c)
}
export function light(p,x,y,z,power=1,range=2){
 let l=new T.PointLight(0xff9b36,power,range,1.65)
 l.position.set(x,y,z);p.add(l);lights.push([l,power]);return l
}
const shine=new T.MeshBasicMaterial({color:0xffed9e})
let halo
export function glow(p,x,y,z,r=.12,size=1){
 const bulb=ball(p,ivory,x,y,z,r);bulb.material=shine
 if(!halo){
  const cn=document.createElement('canvas');cn.width=cn.height=128
  let ctx=cn.getContext('2d'),g=ctx.createRadialGradient(64,64,0,64,64,64)
  for(let [a,b] of [[0,1],[.14,.6],[.36,.22],[.7,.046],[1,0]])g.addColorStop(a,'rgba(255,155,48,'+b+')')
  ctx.fillStyle=g;ctx.fillRect(0,0,128,128);halo=new T.CanvasTexture(cn);halo.colorSpace=T.SRGBColorSpace
 }
 let s=new T.Sprite(new T.SpriteMaterial({map:halo,blending:T.AdditiveBlending,depthWrite:false,transparent:true}))
 s.scale.setScalar(size);s.position.set(x,y,z);p.add(s);glows.push(s)
 return bulb
}
export function lamp(p,x,y,z,s=1){
 let a=G(p,x,y,z,0,s)
 cone(a,bark,0,.13,0,.045,.15,.11,6);cone(a,bark,0,-.12,0,.126,.105,.055,6)
 glow(a,0,0,0,.103,1.16).scale.y=.145
 for(let i of [-1,1])for(let j of [-1,1])rod(a,wood,[i*.076,-.13,j*.076],[i*.076,.095,j*.076],.012)
 ring(a,bark,0,.2,0,.05,.013)
}
// Collapse static meshes in the local frame of each animated part. A part
// flagged noReceiveShadow/noCastShadow (airborne flyers, thin cords) keeps
// those flags on its packed mesh and every nested live child, so the 15 Hz
// shadow map can never stipple a fast orbit with stale self-shadow.
export function batch(root,nr=root.userData.noReceiveShadow===true,nc=root.userData.noCastShadow===true){
 root.updateWorldMatrix(true,true)
 const nodes=[],parts=[]
 function visit(o,r,c){
  r=r||o.userData.noReceiveShadow===true;c=c||o.userData.noCastShadow===true
  if(o.userData.live){
   if(o.isMesh&&o.material===solid){o.material=new T.MeshLambertMaterial({color:o.userData.tint});o.receiveShadow=!r;if(c)o.castShadow=false}
   parts.push(o);return
  }
  if(o.isMesh&&o.material===solid)nodes.push(o)
  else if(!o.isGroup)parts.push(o)
  else o.children.forEach(k=>visit(k,r,c))
 }
 root.children.forEach(o=>visit(o,nr,nc))
 const inv=root.matrixWorld.clone().invert(),mat=new T.Matrix4()
 const g=packGeometry(nodes,inv)
 for(let p of parts){if(p.userData.live&&p.isGroup)batch(p,nr||p.userData.noReceiveShadow===true,nc||p.userData.noCastShadow===true)
  if(!p.userData.live)root.attach(p)}
 for(let s of spots)if(s.p!==root&&root.getObjectById(s.p.id)&&!parts.some(o=>o.getObjectById(s.p.id))){
  s.pos.applyMatrix4(s.p.matrixWorld).applyMatrix4(inv);s.p=root
 }
 const anchors=parts.map(o=>{
  if(!o.userData.live||o.parent===root)return o
  const frame=new T.Group()
  mat.multiplyMatrices(inv,o.parent.matrixWorld).decompose(frame.position,frame.quaternion,frame.scale)
  frame.add(o)
  return frame
 })
 root.clear();anchors.forEach(o=>root.add(o))
 if(!g)return
 const m=new T.Mesh(g,solid);m.castShadow=!nc;m.receiveShadow=!nr;root.add(m)
}