import {T,G,TAU,grid,rod,ball,sin,cos,moving,step} from './kit.js'
import {waveLift} from './flow.js'

// Anchors are in world space. Leave room under the bridge for the
// stone footings, the bird's skim and the angler's silver fish.
const garden=[
 [-.574,4.073,.121],[-.02,3.818,.088],[-1.482,4.008,.109],
 [.18,4.086,.123],[-.737,3.611,.102],[-1.047,4.092,.115]]
const pier={
 1:[5.611,-1.319,.141],2:[4.527,-.018,.111],4:[5.165,-.985,.117],
 6:[5.447,-.397,.116],7:[5.055,-.585,.101],8:[5.501,1.586,.135]}
const rear={1:[.702,-5.407,.141],3:[.776,-4.135,.134]}
const flowers=[]
export function openLilies(day){
 for(const [corolla,phase] of flowers){
  const f=step(.105+.086*phase,.827+.08*phase,day)
  const radius=.481+.519*f
  corolla.scale.set(radius,1.55-.55*f,radius)
 }
}

function flower(pad,a){
 const bloom=G(pad,0,.002,0,a)
 bloom.name='lily-bloom'
 bloom.userData.live=true
 flowers.push([bloom,sin(a)])
 for(let k=0;k<2;k++)for(let j=0;j<8-k;j++){
  const leaf=G(bloom,0,.003+k*.009,0,TAU*(j+.5*k)/(8-k))
  const tip=new T.Color(k?0xffe9d0:0xffa9b4)
  const mid=new T.Color(k?0xff957a:0xe85985)
  // The two tapering halves meet at a shallow crease.
  const section=(u,v)=>{
   let x=2*u-1
   let w=(.024-.004*k)*Math.pow(Math.max(.002,sin(v*Math.PI)),.64)
   let y=.007+.052*v*v+.013*x*x*sin(v*Math.PI)+.018*k*v
   return [x*w,y,.011+(.083-k*.026)*v,mid.clone().lerp(tip,v)]
  }
  grid(leaf,0xffffff,4,5,section)
  grid(leaf,0xdf8185,4,5,section,true)
 }
 for(let j=0;j<9;j++){
  const u=TAU*j/9
  ball(bloom,0xffb22c,.02*sin(u),.044,.02*cos(u),.009,.016,.009)
 }
 ball(bloom,0xffda51,0,.044,0,.022,.018,.022)
}

export function lily(p,i,a,colour){
 const {x:cx,y,z:cz}=p.position
 const [x,z,r]=(y>0?garden:y===-2.21?pier:rear)[i]
 const pad=G(p,x-cx,.013,z-cz,a)
 pad.name='water-lily'
 pad.userData={radius:r,padIndex:i}
 const edge=u=>.226+5.841*u
 const profile=(u,v)=>{
  const b=edge(u),flute=sin(5*b+a)
  const scallop=.974+.023*flute+.009*cos(8*b)
  const h=.004*v*v+.003*flute*v**3
  return [v*r*scallop*sin(b),h,v*r*scallop*cos(b)]
 }
 grid(pad,colour,32,4,(u,v)=>[...profile(u,v),
  new T.Color(0xa2ba80).lerp(new T.Color(0xffffff),v)])
 grid(pad,0x67823c,32,1,(u,v)=>{
  const q=profile(u,1-v*.076)
  q[1]-=.024*v
  return q
 })
 for(let j=0;j<7;j++){
  const b=(.5+j)/7,end=profile(b,.831)
  end[1]+=.001
  rod(pad,0xc4d470,[0,.001,0],end,.00265,.0008,4)
 }
 if(i%3===2)flower(pad,a)
 else{
  const drop=profile(.32,.63)
  ball(pad,0xacf0ce,drop[0],drop[1]+.003,drop[2],.011,.007,.01)
  ball(pad,0xfffbd7,drop[0]-.004,drop[1]+.009,drop[2]+.002,.004)
 }
 moving(pad,t=>{
  const wave=waveLift(x,y,z,t)
  pad.position.y=.013+.0017*sin(2.34*t+a)+.0039*wave
  pad.rotation.x=.017*sin(2.79*t+a)+.021*wave
  pad.rotation.z=.012*cos(2.43*t+x*5)-.015*wave
 })
}
