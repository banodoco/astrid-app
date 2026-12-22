import {T,world,G,box,ball,rock,rod,beam,cone,ring,mesh,grid,wood,grain,bark,ivory,ink,brass,stone,leaves,rand,pick,V,TAU,sin,cos,clamp,mix,step,tick,lamp,glow,light,hot,moving,glass} from './kit.js'

import {birdAge} from './skim.js'
import {flight} from './flight.js'
import {visitor,visiting} from './meadow.js'
import {duskOnRidge} from './ridge.js'
export {skyEvents} from './meteor.js'
const fireflies=[],butterflies=[]
import {openLilies} from './lily.js'
import {balloonHouse} from './balloon-house.js'
import {comfyGirl,smeagol} from './cameos.js'
export function season(day,t){
 openLilies(day)
 duskOnRidge(day,t)
 for(const b of butterflies)b.visible=day>.2||(b.name==='meadow-visitor'&&visiting(t)>0)
 for(const [p,i] of fireflies){
  p.visible=day<.82
  p.material.opacity=(1-day)*(.24+.64*(.5+.5*sin(i*72+t*2.04)))
 }
}

function sparks(parent,n,move,size,colour){
 let geom=new T.BufferGeometry(),coords=new T.BufferAttribute(new Float32Array(n*3),3)
 geom.setAttribute('position',coords)
 let mat=new T.PointsMaterial({size,color:colour,blending:T.AdditiveBlending,transparent:true,depthWrite:false})
 const swarm=new T.Points(geom,mat)
 // Animate local points inside their original frame after batching.
 const frame=G(parent)
 frame.add(swarm);frame.userData.live=true
 swarm.frustumCulled=false
 tick.push(t=>{
  for(let i=0;i<n;i++)coords.setXYZ(i,...move(i,t))
  coords.needsUpdate=true
 })
 return swarm
}
// The yellow butterfly banks out over the market when the blue bird
// takes off. Follow the derivative of that arc as it returns to the lilies.
export function pondVisitor(t,age,p){
 const drift=step(-.235,.924,age)*step(3.597,1.395,age)
 const q=t*.93
 p.set(-1.029+.362*sin(q)-.317*drift,
       .84+.153*sin(2.7*q)+.038*sin(7*q)+.257*drift,
       4.057+.139*cos(1.71*q)+1.314*drift)
 return p
}
function butterfly(x,y,z,i){
 let b=G(world,x,y,z)
 if(i===2)b.name='meadow-visitor'
 if(i===0)b.name='pond-visitor'
 const future=V()
 butterflies.push(b)
 ball(b,ink,0,0,0,.018,.024,.084)
 const c=[0xffbf29,0xf16920,0xffedd0,0x72b7d6][i%4]
 for(let j of [-1,1]){
  let wing=G(b)
  for(let [dz,w] of [[.036,.071],[-.039,.054]]){
   ball(wing,bark,w*j,0,dz,w*1.1,.012,w*.85)
   ball(wing,c,w*.927*j,0,dz,w,.016,w*.753)
  }
  moving(wing,t=>wing.rotation.z=j*(.403+(i===2?.722-.556*visiting(t):.722)*sin(16*t+2*i)))
 }
 moving(b,t=>{
  let q=i*7+t*.93
  b.position.set(x+.423*sin(q),y+.167*sin(2.7*q)+.047*sin(7*q),z+.284*cos(1.71*q))
  b.rotation.y=Math.atan2(.423*cos(q),-.486*sin(1.71*q))
  b.rotation.x=.131*cos(q*2.7)
  if(i===0){
   pondVisitor(t,birdAge,b.position)
   const turn=pondVisitor(t+.107,birdAge+.107,future).sub(b.position)
   b.rotation.y=Math.atan2(turn.x,turn.z)
   b.rotation.x=-.481*Math.tanh(turn.y*14)
  }
  if(i===2)visitor(t,b)
 })
}
export function nature(){
 flight()
 comfyGirl()
 smeagol()
 balloonHouse()
 let sites=[[-.951,.86,3.919],[-3.19,1.681,2.896],[3.91,2.908,-.866],[-4.671,1.672,-1.413],[2.949,1.657,-4.521],[-3.02,.642,-4.883],[1.226,.101,-5.218],[1.052,-.328,5.23]]
 sites.forEach(([x,y,z],i)=>{
  if(i<5)butterfly(x,y,z,i)
  const swarm=sparks(world,8,(j,t)=>{
   let a=t*(.39+.051*j)+j*5+i
   return [x+.671*sin(a),y+.227*cos(a*2.314)+.095*sin(a*4),z+.39*cos(a*1.39)]
  },.041,0xffdc61)
  fireflies.push([swarm,i])
 })
 // Terra-cotta pots at the greenhouse entrance.
 for(let i of [-1,1]){
  let p=G(world,2.085+i*.391,1.109,-4.139,0,.74)
  cone(p,0xb65228,0,.113,0,.127,.084,.185)
  cone(p,0xd47c43,0,.196,0,.139,.135,.041)
  for(let j=0;j<6;j++){
   let a=TAU*j/6
   rock(p,pick(leaves),.062*sin(a),.23,.062*cos(a),.049,.076,.052)
   ball(p,i===1?0xffc82f:0xff6352,.096*sin(a),.312,.096*cos(a),.037)
  }
 }
}