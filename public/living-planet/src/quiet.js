import {T,V,G,world,rod,ball,bark,sin,cos,TAU,step,tick,moving,district} from './kit.js'
import {canopy} from './canopy.js'
import {H} from './terrain.js'
const tx=-3.104,tz=.624
// A wind-pruned crown keeps the lens and the scout's eyes above the branches.
const height=.741
const crown=[
 [-.54,2.023,-.063,.218,.152,.266,.58],[-.395,1.961,-.169,.305,.18,.323,.511],
 [-.127,1.709,-.224,.33,.195,.276,.541],[.242,1.539,-.397,.276,.187,.226,.357],
 [.376,1.661,-.423,.207,.145,.189,.633],[-.392,1.953,.153,.338,.204,.312,.636],
 [-.227,1.979,.166,.273,.162,.236,.567],[-.062,1.908,-.119,.413,.216,.319,.526],
 [-.062,1.992,-.021,.257,.144,.188,.722],[-.405,2.083,.061,.219,.142,.219,.782]
]
function limb(p,path,width,end){
 const curve=new T.CatmullRomCurve3(path.map(q=>V(...q)))
 const count=path.length+2
 for(let i=0;i<count;i++){
  const a=curve.getPointAt(i/count),b=curve.getPointAt((i+1)/count)
  const r=width+(end-width)*i/count,s=r+(end-width)/count
  const color=width>.1?0x61341d:bark
  rod(p,color,a.toArray(),b.toArray(),r,s,9)
  if(i)ball(p,color,...a.toArray(),r*.993)
  if(width>.1)for(let k=0;k<4;k++){
   const turn=TAU*k/4+.441
   const x=a.clone().add(V(.921*r*sin(turn),0,.921*r*cos(turn)))
   const y=b.clone().add(V(.921*s*sin(turn),0,.921*s*cos(turn)))
   rod(p,k%2?0x854c2d:0x4e291b,x.toArray(),y.toArray(),.086*r,.084*s,5)
  }
 }
}
export function hillTree(){
 const ground=H(tx,tz),p=G(world,tx,ground,tz)
 p.name='hill-tree'
 p.scale.y=height
 limb(p,[[0,-.113,0],[.079,.267,.011],[.077,.458,-.031],[-.122,.872,-.081],[-.116,1.151,-.096],[.005,1.561,-.159],[-.093,1.96,-.019]],.148,.032)
 for(let i=0;i<7;i++){
  const a=i*TAU/7,u=.358*sin(a),v=.316*cos(a)
  const y=Math.min(.057,H(tx+u,tz+v)-ground-.021)/height
  limb(p,[[.062,.228,-.026],[.5*u,.036,.53*v],[u,y,v]],.088,.017)
 }
 for(const path of [
  [[.032,.499,-.043],[-.137,.794,-.084],[-.317,1.104,-.093],[-.453,1.486,-.021],[-.581,1.815,-.032]],
  [[-.254,1.016,-.078],[-.284,1.281,.026],[-.451,1.479,.181],[-.472,1.783,.151]],
  [[-.118,.959,-.089],[.066,1.218,-.177],[.307,1.324,-.268],[.354,1.588,-.407]],
  [[-.087,1.217,-.12],[-.16,1.39,.066],[-.197,1.808,.211]]
 ])limb(p,path,.073,.021)
 for(let [i,[x,y,z]] of crown.entries()){
  const a=i===0?[-.452,1.484,-.021]:i===1||i===5?[-.35,1.42,.106]:i===3||i===4?[.307,1.324,-.268]:[.005,1.561,-.159]
  const b=[(x+a[0])*.5,y-.157,(z+a[2])*.5]
  rod(p,bark,a,b,.027,.021)
  for(let j of [-1,1])rod(p,0x713a1e,b,[x+.097*j,y,z+.054],.023,.007)
 }
 canopy(p,crown,[0x243f23,0x4b8130,0xa4bb3e])
}
let clock=0,start=-20
export const stillness=t=>step(.07,.64,t-start)*step(5.59,4.656,t-start)
export function hush(crag){
 const verts=[0,0,-.067, -.036,.01,.009, 0,.021,.008, .036,.01,.009, 0,0,.071]
 const geometry=new T.BufferGeometry()
 geometry.setAttribute('position',new T.Float32BufferAttribute(verts,3))
 geometry.setIndex([0,1,2,0,2,3,1,4,2,2,4,3]);geometry.computeVertexNormals()
 const mat=new T.MeshLambertMaterial({side:T.DoubleSide})
 const leaves=new T.InstancedMesh(geometry,mat,16)
 const group=G(crag),frame=new T.Object3D()
 leaves.frustumCulled=false;group.add(leaves);group.name='sage-leaves'
 const origins=Array.from({length:leaves.count},(_,i)=>{
  const [x,y,z]=crown[(i*7)%crown.length]
  leaves.setColorAt(i,new T.Color([0x8bb636,0xa4b732,0xd5b63a,0x739637][i%4]))
  return crag.worldToLocal(V(tx+x,y*height+H(tx,tz)-.052,tz+z))
 })
 moving(group,t=>{
  clock=t
  const elapsed=t-start
  group.visible=elapsed>=0&&elapsed<6.9
  if(!group.visible)return
  for(let i=0;i<leaves.count;i++){
   const v=origins[i],a=2.4*i
   const f=(elapsed-i*.198)/(2.74+.721*sin(a))
   const u=Math.max(0,Math.min(1,f)),j=i%2===0?-1:1,wind=step(0,.48,u)
   const slide=step(.18,.94,u)
   frame.position.set(v.x*(1-wind)+wind*j*(.672+.156*sin(13*u+a)),
    v.y-.1*u-1.775*u**1.6+.093*sin(18*u+a)*wind,
    v.z*(1-slide)+slide*.846+.125*wind*cos(9*u+a))
   frame.rotation.set(8*u+a,4*u-2*a,6*u+.61*sin(7*u+a))
   frame.scale.setScalar(step(0,.067,u)*step(1,.781,u)*(.844+.281*cos(a)))
   frame.updateMatrix();leaves.setMatrixAt(i,frame.matrix)
  }
  leaves.instanceMatrix.needsUpdate=true
 })
 return ()=>{if(clock-start>5.78)start=clock}
}
