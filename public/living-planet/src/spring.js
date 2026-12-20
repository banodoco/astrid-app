import {T,V,G,world,rod,cone,ring,rock,grid,ball,rand,pick,TAU,sin,cos,step,mix,moving,hot,district} from './kit.js'

const center=V(.237,3.609,1.458),radius=.216
const facing=-.26
const atWell=center.clone().add(V(-radius*sin(facing),.004,-radius*cos(facing)))
const water=-.012
function stoneCup(){
 const g=G(world,...center.toArray())
 g.name='spring-cup'
 const cup=[ [.055,-.166],[.161,-.139],[.216,-.091],[.242,-.037],[.244,-.01],[.238,0],
  [.196,0],[.186,-.008],[.177,-.044],[.149,-.083],[.012,-.089] ]
 grid(g,0xffffff,25,cup.length-1,(u,v,i,j)=>{
  const a=u*TAU
  const [r,y]=cup[j]
  const d=r+.003*sin(6*a)+.002*cos(11*a)
  return [sin(a)*d,y,cos(a)*d,new T.Color(j<5?0x96775b:j<8?0xc1a17c:0x53503e).multiplyScalar(1+.043*sin(5*a+v*3.6))]
 },true,true)
 const stem=cone(g,0x82604c,0,-.294,0,.109,.146,.367,9)
 stoneRim(g)
 for(let i=0;i<8;i++){
  const a=i*TAU/8,r=.143
  rock(g,pick([0x7c6351,0x6d563b,0x947653]),sin(a)*r,-.317+.013*cos(a),cos(a)*r,.105,.118,.093)
  if(i%2)rock(g,0x809339,sin(a)*r,-.249,cos(a)*r,.093,.061,.077)
 }
 const pool=cone(g,0x4daea4,0,water-.006,0,.188,.181,.012,28)
 pool.name='spring-water'
 pool.material=new T.MeshPhongMaterial({color:0x38a9a3,specular:0x85edef,shininess:74,emissive:0x042727})
 const ripple=G(g,-.081*sin(facing),water+.003,-.081*cos(facing))
 ripple.name='spring-ring';ripple.userData.live=true
 const halo=ring(ripple,0xb8f8db,0,0,0,.081,.004)
 halo.rotation.x=Math.PI/2
 halo.material=new T.MeshBasicMaterial({color:0xd4fff6,transparent:true,depthWrite:false})
 return age=>{
  ripple.visible=age>0&&age<.563
  if(!ripple.visible)return
  const u=age/.563
  ripple.scale.setScalar(.134+u*1.056)
  halo.material.opacity=step(0,.06,u)*step(1,.156,u)*.81
 }
}
function stoneRim(g){
 for(let j=0;j<11;j++){
  const a=j*TAU/11
  const nub=G(g,0,0,0,a)
  ball(nub,j%2?0x714e34:0xbe976c,0,-.048,.235,.011,.014,.009)
 }
 cone(g,0x775b49,0,-.16,0,.138,.132,.043,13)
}

// Short hops on and off the stone rim. The pose and the ring in the
// water both use the same local clock, even after a paused frame.
export function wellVisit(anchor,parent,feet,arms){
 const disturb=district(87251,stoneCup)
 const origin=anchor.position.clone(),end=parent.worldToLocal(atWell.clone())
 const yaw=anchor.rotation.y,phi=parent.getWorldQuaternion(new T.Quaternion())
 const baseYaw=new T.Euler().setFromQuaternion(phi,'YXZ').y
 const heading=Math.atan2(end.x-origin.x,end.z-origin.z)
 const drinkYaw=facing-baseYaw
 const back=heading+Math.PI
 let now=0,start=14.42
 const pose={flight:0,crouch:0,flap:0,sip:0,rest:0}
 const s=hot(anchor,0,.134,.027,.229,'Robin','The robin hops down from the fence, takes two sips and sings again.',()=>{
  if(now<start-.45||now-start>5.481)start=now+.163
 })
 s.focus=parent.localToWorld(origin.clone().lerp(end,.55)).add(V(0,.14,0))
 s.zoom=2.226
 moving(anchor,t=>{
  now=t
  if(t-start>31.8)start=t
  const a=t-start
  const going=step(.222,.878,a),coming=step(3.969,4.678,a)
  const air=(v,b,e)=>step(b,b+.117,v)*step(e,e-.114,v)
  const out=air(a,.215,.888),home=air(a,3.952,4.685)
  const f=pose.flight=out+home
  const rest=pose.rest=step(.712,1.086,a)*step(4.063,3.741,a)
  const drink=d=>step(0,.334,d)*step(.812,.424,d)
  pose.sip=drink(a-1.296)+drink(a-2.538)
  const contact=a<2.58?1.612:2.854
  disturb(a-contact)
  const crouch=(moment)=>step(-.156,-.01,a-moment)*step(.142,.014,a-moment)
  pose.crouch=crouch(.173)+crouch(.892)+crouch(3.904)+crouch(4.71)
  const bell=u=>4*u*(1-u)
  anchor.position.lerpVectors(origin,end,going-coming)
  anchor.position.y+=.264*bell(going)+.315*bell(coming)
  anchor.position.x-=.074*(bell(going)+bell(coming))
  const swing=mix(yaw,heading,step(-.037,.432,a))
  const turn=mix(swing,drinkYaw,step(.523,.914,a))
  const reverse=mix(turn,back,step(3.714,4.289,a))
  anchor.rotation.y=mix(reverse,yaw,step(4.315,4.81,a))
  anchor.rotation.z=-.13*out+.19*home
  feet.rotation.x=.811*f
  const beat=30.5*a
  pose.flap=f*sin(beat)
  for(const {j,root,tip} of arms){
   root.visible=f>.034
   root.rotation.y=j*1.24*(1-f)
   root.rotation.z=j*(.24+.86*pose.flap)
   root.scale.setScalar(.14+.86*f)
   tip.rotation.y=j*(.31+.261*cos(beat))
   tip.rotation.z=-j*(.222+.286*cos(beat))
  }
 })
 return pose
}