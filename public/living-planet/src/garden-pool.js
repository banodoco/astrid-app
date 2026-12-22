import {T,mesh,mix,grid,rock,world,G,step,sin,cos,district,pick} from './kit.js'
import {shoreline} from './terrain.js'

// Cutting a single horizontal sheet against the three inlets avoids
// overlapping reflective surfaces and submerged walls through open water.
export const inlets=[[-.74,2.81,1.21,.675],[-1.51,3.35,.68,.64],[-.62,3.89,1.35,.567]]
export function waterline(x,z){
 let k=2
 for(const [cx,cz,w,d] of inlets){
  const u=(x-cx)/w,v=(z-cz)/d
  const r=Math.hypot(u,v)/shoreline(Math.atan2(u,v),cx,cz)
  k=Math.min(k,r)
 }
 // The market sits just below this lip. Tuck the boundary into
 // the stone without leaving water hanging over the awning.
 const rim=bankFront(x)-.046
 if(x<-.593&&x>-1.811)k=Math.max(k,1+(z-rim)*1.24)
 return k
}

function bankFront(x){
 return 4.303+.128*step(-1.75,-1.024,x)+.012*cos(x*24)
}
function overhang(){
 const bank=G(world)
 bank.name='pond-ledge'
 // Closed section. The outer face slopes back under the ledge so
 // that the awning posts can reach the wall below it.
 grid(bank,0xffffff,31,8,(u,v,i,j)=>{
  const x=mix(-1.956,-.406,u)
  const rim=bankFront(x)
  const height=.411+.022*sin(14*x)+.008*cos(27*x)
  const radius=step(-1.665,-1.112,x)
  const depth=.156+.093*radius
  const deep=-.112-.706*radius
  const [dy,y,c]=[
   [-depth,.045,0x655448],[-depth,.257,0x6a6a57],[-depth*.581,height-.018,0x879636],
   [-.032,height,0x758537],[.014,height-.058,0x78734d],[.018,.204,0x987457],
   [-.051,-.017,0x846949],[-.143,deep,0x6b513f],[-depth,.045,0x655448]
  ][j]
  // Fade both ends into the surrounding hillside.
  const end=step(0,.133,u)*step(1,.842,u)
  return [x,mix(.281,y,end),rim+dy,c]
 },false,true)
 for(let i=0;i<11;i++){
  const x=-1.766+i*.105,z=bankFront(x)-.046
  const h=.396+.028*sin(i*3.78)
  rock(bank,pick([0x83705b,0x716455,0x87644f]),x,h-.103,z+.036,.107,.128,.069)
  if(i%3!==1)rock(bank,pick([0x68762c,0x899336,0x8a9f3b]),x,h-.016,z+.038,.098,.053,.077)
 }
}

export function gardenPool(p){
 district(19452,overhang)
 const vertices=[],colours=[],idx=[],crossings=new Map()
 const blue=new T.Color(0x087599),jade=new T.Color(0x52dcc0)
 function vertex(x,z,r){
  const index=vertices.length/3
  vertices.push(x-p.position.x,0,z-p.position.z)
  colours.push(...blue.clone().lerp(jade,r*r))
  return index
 }
 function clip(a,b){
  if(a.r>1)return clip(b,a)
  const key=a.id*10000+b.id
  if(!crossings.has(key)){
   const u=(1-a.r)/(b.r-a.r)
   crossings.set(key,vertex(mix(a.x,b.x,u),mix(a.z,b.z,u),1))
  }
  return crossings.get(key)
 }
 function face(a,b,c){
  if(a.r>1&&b.r>1&&c.r>1)return
  const ring=[],tri=[a,b,c]
  for(let i=0;i<3;i++){
   const first=tri[i],next=tri[(i+1)%3]
   if(first.r<=1)ring.push(first.index)
   if((first.r<=1)!==(next.r<=1))ring.push(clip(first,next))
  }
  for(let j=2;j<ring.length;j++)idx.push(ring[0],ring[j-1],ring[j])
 }
 const width=71,prev=[]
 for(let j=0;j<57;j++){
  let left,old
  for(let i=0;i<width;i++){
   const x=-2.385+i*.048,z=1.981+j*.048,r=waterline(x,z)
   const v={x,z,r,id:j*width+i,index:r<=1?vertex(x,z,r):-1}
   if(i&&j){face(old,left,v);face(old,v,prev[i])}
   left=v;old=prev[i];prev[i]=v
  }
 }
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
 g.setAttribute('color',new T.Float32BufferAttribute(colours,3))
 g.setIndex(idx)
 g.computeVertexNormals()
 const surface=mesh(p,g,0xffffff)
 surface.name='sakura-pool'
 return surface
}
