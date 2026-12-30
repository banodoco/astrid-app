import {T,G,V,world,rod,cone,beam,box,rock,lamp,light,wood,grain,bark,brass,stone,district,rand,pick,sin,mix,step} from './kit.js'
import {stoneBlock} from './approach.js'

export const floor=1.124
const lower=[
 [4.951,-1.239,-2.296],[5.148,-1.168,-2.524],[5.011,-.925,-2.99],
 [4.656,-.514,-3.524],[4.278,-.047,-3.99],[3.889,.512,-4.367],
 [3.597,.926,-4.442],[3.369,floor,-4.368]
]
const higher=[
 [1.631,floor,-4.368],[1.382,1.196,-4.262],[1.259,1.453,-3.955],
 [1.239,1.932,-3.364],[1.228,2.232,-2.824],[.955,2.781,-2.024],
 [.708,3.218,-1.486],[.651,3.487,-.883]
]
function flight(points,n,half){
 const path=new T.CatmullRomCurve3(points.map(p=>V(...p)))
 const ends=Array.from({length:n+1},(_,i)=>{
  const p=path.getPointAt(i/n),d=path.getTangentAt(i/n)
  const right=V(d.z,0,-d.x).normalize()
  return {p,right,edge:j=>p.clone().addScaledVector(right,half*j)}
 })
 const treads=ends.slice(1).map((b,i)=>{
  const a=ends[i]
  const level=mix(a.p.y,b.p.y,.61)
  return {level,a,b,corners:[a.edge(-1),b.edge(-1),b.edge(1),a.edge(1)]}
 })
 return {treads,ends}
}
export const dockFlight=flight(lower,23,.213),hillFlight=flight(higher,23,.211)
export function onTerrace(x,z,pad=0){
 return x>1.101-pad&&x<4.024+pad&&z< -3.005+pad&&z> -4.561-pad
}
export function orchardGrade(x,z,y){
 if(x<.273||x>5.72||z>-.184||z< -4.9)return y
 if(z< -2.821&&x<4.21){
  const side=step(.985,1.156,x)*step(4.21,3.974,x)
  const inside=side*step(-2.821,-3.036,z)*step(-4.683,-4.34,z)
  y=mix(y,Math.min(y,floor-.101),inside)
 }
 const stairs=x>3.023?dockFlight:x<1.923?hillFlight:null
 if(!stairs)return y
 for(const {a,b,level} of stairs.treads){
  const px=x-a.p.x,pz=z-a.p.z
  if(px*px+pz*pz>.277)continue
  const dx=b.p.x-a.p.x,dz=b.p.z-a.p.z
  const t=Math.max(0,Math.min(1,(px*dx+pz*dz)/(dx*dx+dz*dz)))
  const d=Math.hypot(px-t*dx,pz-t*dz)
  y=mix(y,Math.min(y,level-.097),step(.339,.232,d))
 }
 return y
}
function rail(p,ends,side,stride,start,stop){
 let prev
 for(let i=start;i<=stop;i+=stride){
  const e=ends[i],base=e.edge(side*.92),top=base.clone()
  top.y+=.381
  base.y-=.186
  rod(p,bark,base.toArray(),top.toArray(),.034)
  cone(p,grain,top.x,top.y,top.z,.044,.044,.046)
  for(let k=0;k<3;k++)cone(p,0xdca85f,top.x,top.y-.046-k*.019,top.z,.038,.038,.016,9)
  top.y-=.067
  if(prev){
   let anchor=prev
   for(let j=1;j<=5;j++){
    const q=prev.clone().lerp(top,j/5);q.y-=.055*sin(Math.PI*j/5)
    rod(p,0xc88947,anchor.toArray(),q.toArray(),.016)
    anchor=q
   }
  }
  prev=top
 }
}
function run(stair,timber,ground){
 const p=G(world),{ends,treads}=stair
 p.name=timber?'orchard-stair':'ridge-stair'
 treads.forEach(({level,a,b,corners},i)=>{
  const o=G(p,0,level,0)
  o.name='orchard-step'
  const rim=(y,f)=>corners.map((q,j)=>{
   const r=corners[(j+2)%4]
   return [mix(q.x,r.x,f),y,mix(q.z,r.z,f)]
  })
  const color=timber?pick([0xb27848,0xc78d52,0xc1864e]):pick([0xc58959,0xce9867,0xd9a776,0xe0b483])
  const bottom=timber?-.085:-.284
  stoneBlock(o,color,rim(bottom,.008),rim(-.014,.008),rim(0,.034))
  if(!timber){
   const y=Math.min(...corners.map(q=>ground(q.x,q.z)))-level-.12
   if(y<-.27){
    const base=(h,inset)=>corners.map((q,k)=>{
     const r=corners[3-k]
     return [mix(q.x,r.x,inset),h,mix(q.z,r.z,inset)]
    })
    stoneBlock(o,pick([0x89715d,0x937864,0x9b815f]),base(y,.049),base(-.222,.037),base(-.172,.07))
   }
   return
  }
  for(const j of [-1,1]){
   const v=a.edge(.685*j),w=b.edge(.685*j)
   v.y-=.152;w.y-=.152
   beam(p,bark,v.toArray(),w.toArray(),.068,.137)
   const nail=v.clone().lerp(w,.5)
   cone(o,0x60311e,nail.x,.002,nail.z,.011,.011,.004,6)
  }
  if(i>1&&i%3===0){
   const out=a.edge(-.985),base=out.clone(),high=out.clone()
   high.y-=.088;base.y-=.412
   rod(p,wood,base.toArray(),high.toArray(),.049)
   const brace=a.edge(2.16);brace.y-=.687
   beam(p,bark,high.toArray(),brace.toArray(),.077)
   const pad=a.edge(1.6)
   rock(p,pick(stone),pad.x,pad.y-.742,pad.z,.383,.414,.368)
  }
 })
 if(timber)rail(p,ends,-1,3,2,20)
 else rail(p,ends,-1,3,2,11)
}
export function orchardStair(ground){
 district(377531,()=>{
  run(dockFlight,true,ground);run(hillFlight,false,ground)
  // Level boardwalk from the upper landing to the greenhouse door.
  const walk=G(world,2.50,floor,-4.368)
  walk.name='potting-walk'
  for(let i=0;i<11;i++){
   let x=(i-5)*.158
   box(walk,pick([0xb67842,grain,wood]),x,-.042,0,.154,.084,.435)
   for(const j of [-1,1])cone(walk,0x673a26,x,.002,.163*j,.011,.011,.005,6)
  }
  for(const z of [-.157,.153])box(walk,bark,0,-.126,z,1.794,.098,.077)
  for(const x of [-.777,-.178,.61]){
   rod(walk,wood,[x,-.196,.038],[x,-.947,.484],.072,.06)
   beam(walk,bark,[x,-.101,-.148],[x,-.573,.311],.067)
  }
  const peg=G(walk,.891,0,.264)
  rod(peg,bark,[0,-.201,0],[0,.304,0],.037)
  lamp(peg,0,.397,0,.723);light(peg,0,.423,0,.472,1.531)
 })
}
