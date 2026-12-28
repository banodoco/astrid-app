import {T,world,G,box,ball,rock,rod,beam,cone,ring,mesh,grid,wood,grain,bark,ivory,ink,brass,stone,leaves,rand,pick,V,TAU,sin,cos,clamp,mix,step,tick,lamp,glow,light,hot,moving,glass} from './kit.js'

import {grottoCut,inGrotto} from './grotto.js'
import {orchardGrade} from './terrace.js'
import {district} from './kit.js'
import {stoneBlock,studioGrade,studioSteps,rimWalk,stairWalk,causeway} from './approach.js'
const {hypot,abs,max,min}=Math
const dist=(x,z,a,b,w,d)=>hypot((x-a)/w,(z-b)/d)
const noise=(x,z)=>sin(x*3+sin(z*2))*cos(z*2.7+x)*.094+cos(x*5-z*7)*.04+sin(16*x+z*14)*.018
const routeData=[
 [[-.25,-2.122,5.85],[.46,-1.438,5.53],[1.82,-.94,5.12],[2.68,-.37,4.59],[2.08,.32,4.13],[.85,.52,3.75],[-.46,.58,3.33]],
 [[-2.61,.58,3.25],[-3.5,.92,2.85],[-3.2,1.41,1.98],[-2.1,1.84,1.31],[-1.63,2.7,.7],[-.46,3.38,.21],[.95,3.49,.61]],
 [[-2.96,-1.65,4.51],[-4.29,-.84,3.15],[-5.13,-.14,1.46],[-5.12,.72,-.24],[-4.45,1.24,-1.53],[-3.5,1.96,-1.04],[-2.53,2.84,-.48],[-.54,3.39,.17]],
 [[4.7,-1.18,-2.5],[4.42,-.29,-3.31],[3.41,.44,-4.19],[2.52,.93,-4.31],[1.29,1.08,-4.16],[.95,1.7,-3.38],[1.21,2.84,-1.78],[1.58,3.46,-.6]]
]
export const villageRoad=new T.CatmullRomCurve3(routeData[0].map(a=>V(...a)))
export function nearPath(x,z,width=.32){return paths.some(path=>path.some(p=>(p.x-x)**2+(p.z-z)**2<width**2))}
const paths=routeData.map(data=>new T.CatmullRomCurve3(data.map(a=>V(...a))).getSpacedPoints(75))
const longStairCurve=new T.CatmullRomCurve3(paths[2])
export const LONG_STAIR_COUNT=Math.floor(longStairCurve.getLength()/.203)
export function longStairTread(index){
 const i=Math.max(0,Math.min(LONG_STAIR_COUNT-1,index))
 const t=(i+.5)/LONG_STAIR_COUNT
 const p=longStairCurve.getPointAt(t)
 const d=longStairCurve.getTangentAt(t)
 const lift=i>=51&&i<=54?[.021,.061,.114,.157][i-51]:0
 return {
  x:p.x,
  y:p.y+lift+.064,
  z:p.z,
  yawUp:Math.atan2(d.x,d.z),
  yawDown:Math.atan2(-d.x,-d.z),
  tangent:d
 }
}
// Shared shoreline for the riverbed and the water mesh.
export function shoreline(angle,x,z){
 return 1+.055*sin(5*angle+x)+.045*cos(7*angle+z)+.024*sin(11*angle+x*3)
}
export function H(x,z){
 let r=hypot(x,z),n=noise(x,z)
 let y=3.54-.119*r*r-.164*max(0,r-4)**2+n
 function zone(a,b,w,d,v,edge=.33){
  let q=dist(x,z,a,b,w,d)
  y=mix(y,v+n*.12,step(1+edge,1-edge,q))
 }
 zone(1.51,0,1.73,1.55,3.46)
 zone(-3.55,1.17,1.49,1.12,2.86,.19)
 zone(-1.37,-.01,.84,.86,3.38)
 zone(3.69,-.45,1.33,1.96,2.08,.21)
 zone(3,-2.41,1.02,1.05,2.09)
 zone(2.68,-3.82,1.72,.96,1.04,.21)
 zone(-2.18,-2.45,1.25,1.03,1.67)
 zone(-2.65,-4.17,1.93,1.27,-.12,.19)
 zone(2.04,-4.72,1.24,.9,-.53,.2)
 zone(3.16,3.39,1.72,1.13,.49,.17)
 zone(-2.08,4.71,1.88,1.37,-1.364,.32)
 zone(.56,4.98,1.75,1,-.914)
 zone(2.16,5.36,.92,.63,-1.18)
 zone(-1.38,3.32,2.1,.94,.58)
 zone(-.76,2.79,1.94,1,.51)
 let dd=1,py
 for(let path of paths)for(let p of path){
  let d=(x-p.x)**2+(z-p.z)**2
  if(d<dd){dd=d;py=p.y}
 }
 if(dd<1)y=mix(y,py+n*.05,step(.85,.251,Math.sqrt(dd)))
 // Keep the banks raised around the water, even where the cascade crosses a path.
 function lake(a,b,w,d,h){
  let u=(x-a)/w,v=(z-b)/d
  if(Math.abs(u)>1.45||Math.abs(v)>1.45)return
  let edge=hypot(u,v)/shoreline(Math.atan2(u,v),a,b)
  let top=h+.104+n*.44
  if(edge<1.4)y=mix(y,top,step(1.4,1.015,edge))
  y=mix(y,h-.19,step(1.048,.775,edge))
 }
 // Cut river beds after grading paths. Water surfaces sit just above the beds.
 lake(-.88,1.32,.72,.58,2.42)
 lake(-.65,2,.74,.512,1.35)
 lake(-.74,2.81,1.17,.658,.32)
 lake(-1.51,3.35,.62,.62,.32)
 lake(-.62,3.89,1.34,.576,.32)
 zone(-1.46,3.347,.426,.68,.095,.23)
 zone(-.813,1.724,.436,.258,1.26,.15)
 zone(-.582,2.392,.465,.218,.202,.18)
 if(z>4.18&&z<5.21){
   let bank=step(4.15,4.41,z)*step(5.21,4.534,z)*step(-1.346,-.875,x)*step(.86,.33,x)
   y=mix(y,.422,bank)
  }
 lake(4.527,.69,.606,.637,.82)
 zone(5.66,-.15,1,2.56,-2.42,.13)
 zone(5.44,-1.67,.92,1.04,-2.39,.16)
 lake(.17,-3.05,.84,.791,2.06)
 zone(.18,-4.96,1.12,1.48,-2.44,.12)
 zone(-1.98,-5.35,1.12,.76,-2.61,.18)
 zone(3.061,-3.673,1.102,.79,1.04,.23)
 zone(1.982,-4.985,.956,.659,-.537,.247)

 if(x<-.916&&z>4.24&&x> -3.19)y=mix(y,-1.367,step(4.24,4.58,z)*step(-.91,-1.36,x))
 // Trim the hillside behind the market counter and below the studio.
 if(x<-.51&&z>4.14){
  const u=(x+2.255)*cos(.203)-(z-4.696)*sin(.203)
  const v=(x+2.255)*sin(.203)+(z-4.696)*cos(.203)
  y=mix(y,min(y,-1.368),step(-.342,.043,v)*step(1.69,1.326,u)*step(-1.47,-1.08,u))
 }
 if(x>1.4&&z>1.85)y=studioGrade(x,z,y)
 if(x>.25&&z<0)y=orchardGrade(x,z,y)
 return y
}
// Cut each tread to the path normal at both ends. Adjacent risers share
// the same joint even where the stairs wrap sharply around the hillside.
function stairSlab(parent,curve,i,count,angle,tint,width){
 const center=parent.position
 const ends=[i/count,(i+1)/count].map(t=>{
  const point=curve.getPointAt(t).sub(center)
  const d=curve.getTangentAt(t)
  return {point,side:V(d.z,0,-d.x).normalize()}
 })
 const half=Math.min(.269,width*.29+.119)
 function corner(idx,offset,inset,y){
  const e=ends[idx],other=ends[1-idx]
  let p=e.point.clone().addScaledVector(e.side,offset)
  let q=other.point.clone().addScaledVector(other.side,offset)
  p.lerp(q,inset)
  return [p.x*cos(angle)-p.z*sin(angle),y,p.z*cos(angle)+p.x*sin(angle)]
 }
 const bottom=Math.min(-.154,ends[0].point.y-.11)
 const ring=(inset,y)=>{
  const w=half-.167*inset
  return [corner(0,-w,inset,y),corner(1,-w,inset,y),corner(1,w,inset,y),corner(0,w,inset,y)]
 }
 const low=ring(.003,bottom),lip=ring(.003,.048),top=ring(.074,.064)
 return stoneBlock(parent,tint,low,lip,top)
}
export function land(){
 let top=84,seg=408
 const rim=a=>5.91+.055*sin(13*a)+.04*sin(23*a+1)+.033*sin(36*a)
 let prev=[]
 const shell=grid(world,0xffffff,seg,top+36,(u,v,i,j)=>{
  let a=u*TAU+(i&&i<seg?rand(-.34,.34)/seg*TAU:0)
  let r=rim(a),x,z,y,c
  if(j<=top){
   r*=j===top?1:(j+(j?rand(-.32,.32):0))/top
   x=r*sin(a);z=r*cos(a);y=H(x,z)
   let slope=hypot(H(x+.05,z)-H(x-.05,z),H(x,z+.05)-H(x,z-.05))
   let k=sin(1.7*x+3*z)+cos(x*4-z*2)*.65+noise(z,x)*3
   c=new T.Color(0x626e30).lerp(new T.Color(0x9a9d41),clamp(.44+.29*k))
   c.lerp(new T.Color(0x8f776b),step(.168,.393,slope))
   if(y<-2&&r<5.87)c.set(0x816553)
   if(j===top)prev[i]=y
  }else{
   let f=(j-top)/36,b=prev[i]
   y=mix(b,-5.56,Math.sin(f*1.57))
   let q=clamp((-y-.32)/5.24)
   r*=mix(1,Math.sqrt(1-q*q),step(0,.23,f))
   r+=sin(f*Math.PI)*(.12*sin(19*a+f*7)+.09*sin(32*a-9*f)+.05*cos(f*31+a*5))
   x=r*sin(a);z=r*cos(a)
   c=new T.Color(0x74503e).lerp(new T.Color(0xab7047),.53+.26*sin(a*9)+.18*sin(f*19+sin(a*7)))
   c.lerp(new T.Color(0x6a7537),step(.525,.117,f+.088*sin(14*a)))
  }
  if(x<-.423&&x>-3.15&&z< -3.124&&y< -1.05)[x,z]=grottoCut(x,y,z)
  return [x,y,z,c.multiplyScalar(i===0||i===seg?1:rand(.94,1.06))]
 })
 shell.userData.ground=true
 for(let i=0;i<238;i++){
  let a=rand(0,TAU),x=5.84*sin(a),z=5.84*cos(a),b=H(x,z)
  let y=rand(-5.25,b-.17),r=5.78*Math.sqrt(1-clamp((-y-.32)/5.24)**2),s=rand(.09,.368)
  if(y<-1.2&&((x>4.1&&z>-2.55&&z<1.9)||(z<-4.15&&x>-3.6&&x<1.37)))continue
  let p=G(world,r*sin(a),y,r*cos(a),a)
  // Keep the rim stones and their moss below the market floor.
  if(p.position.x> -3.44&&p.position.x< -1.02&&p.position.z>4.36){
   p.position.y=Math.min(y,-1.409-s*1.74)
  }
  rock(p,pick([0x875535,0xa27655,0x805f46,0x76553c]),0,0,0,s,s*rand(.81,1.7),s*.72)
  if(y>-3&&rand()<.59)rock(p,pick(leaves),0,s*.75,.05,s*.97,s*.46,s*.61)
  if(inGrotto(p.position))world.remove(p)
 }
 for(let i=0;i<62;i++){
  let a=rand(0,TAU),b=rand(.12,1.42),r=rand(6.1,6.45),s=rand(.036,.15)
  let x=r*cos(b)*sin(a),z=r*cos(b)*cos(a)
  if((x>4.1&&z<2.6&&z> -2.98)||(z< -4.5&&Math.abs(x)<1.6))continue
  rock(world,pick(stone),x,-.21-r*sin(b)*.91,z,s,s*.81,s*.88)
 }
 // Grey and ochre masonry faces on steep escarpments
 for(let i=0;i<2320;i++){
  let x=rand(-5.6,5.6),z=rand(-5.6,5.6)
  if(hypot(x,z)>5.82)continue
  let y=H(x,z),dx=H(x+.12,z)-H(x-.12,z),dz=H(x,z+.12)-H(x,z-.12)
  if(hypot(dx,dz)<.61||paths.some(path=>path.some(t=>hypot(t.x-x,t.z-z)<.35)))continue
  if((x>4.3&&abs(z-.69)<.57)||(abs(x-.17)<.6&&z<-3)||(abs(x+.75)<.46&&z>.92&&z<2.9))continue
  if((x>1.3&&x<4.21&&z< -3.21)||(x< -1.7&&x> -3.95&&z< -3.6)||(z>3.82&&x>1))continue
  let s=rand(.108,.298),p=G(world,x,y-.24,z,Math.atan2(dx,dz))
  if(x< -4.6&&z>.24&&z<1.87&&nearPath(x,z,.47))p.scale.setScalar(.55)
  rock(p,pick(stone),0,0,0,s*1.29,s*rand(1.21,2.02),s)
  if(rand()<.71)rock(p,pick(leaves),0,s*1.28,0,s,s*.51,s)
  if(inGrotto(p.position))world.remove(p)
 }
 studioSteps();rimWalk();stairWalk()
 district(4262500856,()=>paths.forEach((path,id)=>{
  if(id===3)return
  let curve=new T.CatmullRomCurve3(path),n=Math.floor(curve.getLength()/.203)
  let post
  for(let i=0;i<n;i++){
   let t=(i+.5)/n,p=curve.getPointAt(t),d=curve.getTangentAt(t),a=Math.atan2(d.x,d.z)
   if(id===0&&((i>=17&&i<25)||i<4))continue
   let m=G(world,p.x,p.y,p.z,a)
   if(id===0)m.userData.roadTile=i
   if(id===2){
    m.userData.stepIndex=i
    // Lift the last exposed treads before they run into the stone landing.
    if(i>=51&&i<=54)m.position.y+=[.021,.061,.114,.157][i-51]
   }
   if(id!==2)m.rotation.order='YXZ',m.rotation.x=-Math.asin(d.y)
   const tint=pick([0xdcb27e,0xd1a375,0xc89764,0xe7c08a]),width=rand(.47,.56)
   if(id===2)stairSlab(m,curve,i,n,a,tint,width)
   else if(id===0&&i>=25)causeway(m,i,width,tint)
   else box(m,tint,0,-.064,0,width,.182,.221)
   if(id===2&&p.x< -4.384&&p.z<2.96&&p.z> -1.42&&i%3===0){
    const base=p.clone().add(V(cos(a)*.241,0,-sin(a)*.241))
    const top=base.clone();top.y+=.325
    const low=base.clone();low.y-=.155
    rod(world,bark,low.toArray(),top.toArray(),.037,.035)
    cone(world,grain,top.x,top.y,top.z,.043,.045,.044,8)
    top.y-=.055
    if(post){
     let last=post
     for(let j=1;j<=5;j++){
      const knot=post.clone().lerp(top,j/5)
      knot.y-=.062*sin(Math.PI*j/5)
      rod(world,0xbc904f,last.toArray(),knot.toArray(),.017,.017,6)
      last=knot
     }
    }
    post=top
   }
   if(rand()<.74){
    const chip=rock(m,0xad825b,pick([-1,1])*rand(.18,.27),id===2?.052:.022,0,.072,.032,.068)
    if(id===0&&i>=25){
     if(i>=29||i===25)m.remove(chip)
     else{
      chip.scale.multiplyScalar(.72)
      chip.position.set(Math.sign(chip.position.x)*.271,-.004,.054)
     }
    }
   }
  }
 }))
}
