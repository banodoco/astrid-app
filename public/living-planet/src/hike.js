import {T,V,G,ball,box,rod,ring,cone,wood,bark,brass,ivory,ink,moving,sin,cos,step,mix,clamp} from './kit.js'
import {MINK_BONES as B} from './folk.js'
import {villageRoad} from './terrain.js'
const up=V(0,1,0)
const high=.431,low=.15,walkingSteps=14,turnSteps=6,stanceX=.092,soleR=.048,legSeg=.112

function bone(part,a,b){
 const d=b.clone().sub(a)
 part.position.copy(a)
 part.scale.y=d.length()
 part.quaternion.setFromUnitVectors(up,d.normalize())
}

// World-space footprints. Do not steer the stance foot with the hips.
// The same construction handles both ramps and the six short pivot steps.
function mark(at,yaw,side,scale){
 const c=villageRoad.getPointAt(at),t=villageRoad.getTangentAt(at)
 const n=up.clone().addScaledVector(t,-t.y).normalize()
 const z=V(cos(yaw),0,-sin(yaw)).cross(n).normalize()
 const x=n.clone().cross(z)
 const q=new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x,n,z))
 const p=c.clone().addScaledVector(x,stanceX*side*scale)
 p.y+=(.027+scale*soleR)/n.y
 return {p,q}
}
function plan(back,side,scale){
 const station=u=>mix(high,low,back?1-u:u)
 const angle=u=>{
  const t=villageRoad.getTangentAt(station(u))
  return Math.atan2(t.x,t.z)+(back?0:Math.PI)
 }
 const walk=Array.from({length:walkingSteps+1},(_,i)=>mark(station(i/walkingSteps),angle(i/walkingSteps),side,scale))
 const turn=Array.from({length:turnSteps+1},(_,i)=>mark(station(1),angle(1)+(back?1:-1)*Math.PI*i/turnSteps,side,scale))
 return {walk,turn}
}
function footfall(list,phase,side,lift){
 const k=(phase+(side>0?1:0))%2
 const fixed=Math.round(phase-k+1)
 const mark=i=>list[Math.max(0,Math.min(list.length-1,i))]
 const a=mark(fixed-2),b=mark(fixed),f=step(0,1,k)
 const p=a.p.clone().lerp(b.p,f)
 p.y+=k<1?lift*sin(k*Math.PI)**1.35:0
 const q=a.q.clone().slerp(b.q,f)
 return {p,q}
}
export function walkRoad(p,body,legs,head){
 const scale=p.scale.x
 for(let leg of legs)leg.plan=[plan(false,leg.side,scale),plan(true,leg.side,scale)]
 function pose(t){
  const cycle=(t+7.85)%16,back=cycle>=8,u=cycle%8
  const steps=clamp(u/4.8)*(walkingSteps+1),cursor=clamp((steps-.5)/walkingSteps)
  const at=mix(high,low,back?1-cursor:cursor)
  const center=villageRoad.getPointAt(at),tangent=villageRoad.getTangentAt(at)
  const pivot=clamp((u-5.22)/2.17)*(turnSteps+1),turn=clamp((pivot-.5)/turnSteps)
  const yaw=Math.atan2(tangent.x,tangent.z)+(back?0:Math.PI)+(back?1:-1)*turn*Math.PI
  const turning=u>=5.22,ph=turning?pivot:steps
  const bob=(turning?.008:.014)*sin(ph*Math.PI)**2
  p.position.copy(center);p.position.y+=.037
  p.rotation.y=yaw
  body.rotation.z=(turning?.024:.042)*sin(ph*Math.PI)
  const read=step(4.09,4.84,u)*step(5.88,5.01,u)+.77*step(6.73,7.48,u)*step(8,7.62,u)
  head.rotation.x=.047+.22*read+.024*sin(steps*Math.PI)
  head.rotation.y=.073*sin(t*2.3)+.175*sin(turn*Math.PI)*(back?1:-1)
  const inv=p.quaternion.clone().invert()
  const samples=legs.map(leg=>{
   const track=leg.plan[back?1:0]
   const {p:ankle,q}=footfall(turning?track.turn:track.walk,ph,leg.side,turning?.024:.046)
   ankle.sub(p.position).applyQuaternion(inv).divideScalar(scale)
   return {leg,ankle,q}
  })
  const y0=samples[0].ankle.y,y1=samples[1].ankle.y
  const lowAnkle=.5*(y0+y1)-.5*Math.hypot(y0-y1,.02)
  const pelvisY=(lowAnkle-.052)*.85+bob
  body.position.y=B.bodyYStand+pelvisY
  for(const {leg:{side,thigh,knee:kneeCap,shin,boot},ankle,q} of samples){
   const hip=V(side*stanceX,B.hip.y+pelvisY,B.hip.z)
   const d=ankle.clone().sub(hip)
   const sagLen=Math.hypot(d.y,d.z)
   const rawBend=Math.sqrt(Math.max(.0002,legSeg*legSeg-sagLen*sagLen*.25))
   const bend=.044*Math.tanh(rawBend/.044)
   const forward=V(0,d.z,-d.y).normalize()
   const knee=hip.clone().lerp(ankle,.5).addScaledVector(forward,bend)
   bone(thigh,hip,knee);bone(shin,knee,ankle)
   kneeCap.position.copy(knee)
   boot.quaternion.copy(inv).multiply(q)
   boot.position.copy(ankle)
  }
 }
 pose(0);moving(p,pose)
}

// The folded paper, thumb positions and ink share one frame so the fingers
// stay on the paper through every step. The trail connects across two folds.
const glove=0x45241e,rust=0xa54423,leather=0x723b24
export function travelPack(body){
 const bag=G(body,0,B.shoulder.y-.046,-B.torsoRadius+.027)
 bag.name='satchel'
 box(bag,0x984627,0,0,0,.327,.194,.153).name='bag-body'
 for(const j of [-1,1]){
  rod(bag,0x9d4929,[.15*j,-.069,-.021],[.15*j,.087,-.021],.047)
  rod(bag,bark,[.105*j,.079,-.079],[.105*j,-.089,-.079],.019)
  box(bag,brass,.105*j,-.045,-.096,.045,.042,.008)
  box(bag,leather,.105*j,-.045,-.102,.023,.023,.005)
  rod(body,leather,[j*(B.shoulder.x-.01),B.shoulder.y+.024,-B.torsoRadius-.001],[j*(B.shoulder.x-.015),B.neck.y+.003,B.chestZ-.099],.029)
  rod(body,leather,[j*.132,.136,.15],[j*(B.shoulder.x-.015),B.neck.y+.003,B.chestZ-.099],.023)
  rod(body,leather,[j*.132,.136,.15],[j*.163,.142,-.127],.021)
 }
 box(bag,0xca6431,0,.05,-.086,.332,.09,.025)
 box(bag,0x783d23,0,.006,-.088,.318,.014,.027)
 ball(bag,brass,0,.013,-.11,.023,.023,.01)
 // A rolled blanket with two leather ties.
 let roll=G(bag,0,.14,-.093)
 roll.name='blanket-roll'
 rod(roll,0xf6d8a1,[-.225,0,0],[.225,0,0],.088,.088,14)
 for(let j of [-1,1]){
  rod(roll,bark,[.119*j,0,0],[.147*j,0,0],.093,.093,14)
  box(roll,brass,.133*j,.004,-.094,.032,.038,.008)
  ring(roll,0xc58c54,.227*j,0,0,.059,.007).rotation.y=Math.PI/2
  rod(roll,0xc48f56,[.226*j,0,0],[.229*j,0,0],.029)
  ball(roll,0xffe6bd,.23*j,.005,.009,.014)
 }
}

export function trailMap(body,{coat}){
 const {shoulder,elbow:e}=B
 const paper=G(body,0,B.hand.y-.002,B.chestZ+.138)
 paper.rotation.x=.58
 paper.name='trail-map'
 const w=.129,h=.219
 const folds=[]
 for(let i=-1;i<=1;i++){
  const panel=G(paper,i*w*.982,0,i*.013,i===0?0:-.207)
  folds.push(panel)
  box(panel,i===0?0xffe9b6:0xecc78d,0,0,0,w,h,.009).name='map-sheet'
  for(let j of [-1,1]){
   box(panel,0xb67246,0,.094*j,.005,w-.002,.007,.003)
   box(panel,0xc69055,0,.094*j,-.005,w-.002,.006,.003)
  }
  // Sketched river, footpath, trees and destination, on the reading side.
  for(let k=0;k<6;k++){
   const f=n=>(i+1)*6+n
   const pt=(n,d)=>[-w*.5+n*w/6,.036*sin(.61*f(n))+(d?.028:-.018),-.007]
   rod(panel,0x4b9b9a,pt(k,0),pt(k+1,0),.008)
   if(k%2===0)rod(panel,0xb94d2a,pt(k,1),pt(k+1,1),.005)
  }
  if(i<1)for(let j=0;j<2;j++){
   const x=(j*2-1)*.026,y=.069
   rod(panel,0x567341,[x,y-.011,-.008],[x,y+.014,-.008],.014,.002,5)
  }
 }
 for(let j of [-1,1])rod(folds[2],rust,[.011,.043+.021*j,-.009],[.046,.043-.021*j,-.009],.006)
 const seal=folds[1]
 ring(seal,rust,0,0,.006,.047,.005)
 for(let i=0;i<8;i++){
  let a=i*Math.PI/4,d=i%2?.029:.066
  rod(seal,i%2?leather:rust,[0,0,.008],[d*sin(a),d*cos(a),.008],.012,.002,5)
 }
 ball(seal,brass,0,0,.015,.012)
 for(let j of [-1,1]){
  const paw=G(paper,j*.183,-.024,.013*j)
  ball(paw,glove,0,0,0,.047,.052,.052).name='map-paw'
  ball(paw,0x5d3225,-.024*j,.028,.029,.021,.028,.025)
  const dest=paw.position.clone().applyQuaternion(paper.quaternion).add(paper.position)
  const elbow=[j*(e.x-.014),e.y-.001,e.z+.032]
  rod(body,coat,[j*(shoulder.x-.004),shoulder.y-.006,shoulder.z+.02],elbow,.077,.064)
  ball(body,coat,...elbow,.064)
  rod(body,coat,elbow,dest.toArray(),.066,.051)
  const cuff=dest.clone().lerp(V(...elbow),.267)
  rod(body,0xaf5328,cuff.toArray(),dest.clone().lerp(V(...elbow),.19).toArray(),.056)
 }
}
