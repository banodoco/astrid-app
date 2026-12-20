import {T,world,G,box,ball,rock,rod,beam,cone,ring,mesh,grid,wood,grain,bark,ivory,ink,brass,stone,leaves,rand,pick,V,TAU,sin,cos,clamp,mix,step,tick,lamp,glow,light,hot,moving,glass} from './kit.js'

import {cascade,whitewater,overflow} from './cascade.js'
import {district} from './kit.js'
import {suspension} from './crossing.js'
import {robin} from './flight.js'
import {banks,headwaters} from './banks.js'
import {pond} from './fishing.js'
import {shoreline} from './terrain.js'

import {garden,paperLamp} from './blossom.js'
import {occluded} from './picking.js'
import {wet,ripple} from './flow.js'
import {lily} from './lily.js'
import {gardenPool,inlets} from './garden-pool.js'

const pools=[]
export function touchWater(camera,ndc){
 const ray=new T.Raycaster()
 ray.setFromCamera(ndc,camera)
 const hit=ray.intersectObjects(pools,false)[0]
 if(!hit)return false
 // Only test occlusion on a click inside a projected pool.
 ray.far=hit.distance-.008
 if(occluded(ray))return false
 const {x,y,z}=hit.point
 ripple(x,y,z)
 return true
}

export function rivers(){
 const frost=0xd8f6f4
 // Each row describes a source, heading, height, width and forward travel.
 const cascades=[[-.85,2.42,1.56,.23,1.07,.87,.51],[-.62,1.35,2.21,.13,1.03,.91,.5],
  [4.68,.82,.69,Math.PI/2,3.03,1.04,.64],[.17,2.06,-3.41,Math.PI,4.28,1.15,.92]]
 function pool(x,y,z,w,d,pads=0){
  let p=G(world,x,y,z)
  const outlet=cascades.find(c=>c[1]===y)
  const feed=cascades.find(c=>Math.abs(c[1]-c[4]-y)<.001)
  let impact=null
  if(feed){
   let [a,,b,r,,width,reach]=feed
   impact=new T.Vector4(a+sin(r)*reach,b+cos(r)*reach,r,width*.41)
  }
  function radius(u){
   let r=y<-2?1:shoreline(u*TAU,x,z)
   if(y===-2.22&&cos(u*TAU)<0)r=Math.min(r,-1.175/(d*cos(u*TAU)))
   if(!outlet)return r
   const [a,,b,turn,,,reach]=outlet
   let along=w*sin(TAU*u)*sin(turn)+d*cos(TAU*u)*cos(turn)
   // Stop the horizontal pool under the curved lip, before it cuts through the sheet.
   let cut=(a-x)*sin(turn)+(b-z)*cos(turn)+reach*.33
   return along>0?Math.min(r,cut/along):r
  }
  if(y===.32){
   if(pads)pools.push(wet(gardenPool(p),0,impact,'garden'))
  }else{
   pools.push(wet(grid(p,0xffffff,76,12,(u,v)=>{
   let r=v*radius(u)
   return [sin(TAU*u)*r*w,0,cos(TAU*u)*r*d,new T.Color(0x087599).lerp(new T.Color(0x52dcc0),v*v)]
  }),0,impact,y<-2?'lower':null))
  grid(p,0xffffff,76,6,(u,v)=>{
   let r=(1-v*.46)*radius(u)
   return [sin(TAU*u)*r*w,-v*.77,cos(TAU*u)*r*d,new T.Color(0x376b6b).lerp(new T.Color(0x554b40),step(.01,.38,v))]
  })
  }
  let ripples=G(p)
  ripples.name='shimmers'
  for(let i=0;i<15;i++){
   let a=rand(0,TAU),r=rand(.18,.94)*radius(a/TAU)
   ball(ripples,pick([0xa0dddd,0x6ad5d8,frost]),w*r*sin(a),.005,d*r*cos(a),rand(.018,.077),.004,rand(.006,.013))
  }
  moving(ripples,t=>ripples.scale.set(1+.039*sin(2*t+x),1,1+.049*cos(t)))
  for(let i=0;i<pads;i++){
   let a=i*2.4,r=rand(.3,.82),px=w*r*sin(a),pz=d*r*cos(a)
   let colour=pick([0x92ad3a,0x6f973c,0x9fbb50])
   if(impact&&Math.hypot(x+px-impact.x,z+pz-impact.y)<.65)continue
   lily(p,i,a,colour)
  }
 }
 pool(-.88,2.42,1.32,.74,.58);pool(-.65,1.35,2,.78,.54)
 for(const [i,[x,z,w,d]] of inlets.entries())pool(x,.32,z,w,d,i===2?6:0)
 pool(4.527,.82,.69,.626,.641);pool(pond.x,pond.y,pond.z,pond.width,pond.depth,9)
 pool(.17,2.06,-3.05,.86,.8);pool(.18,-2.22,-4.714,1.098,1.34,4)
 for(const spec of cascades)cascade(...spec)
 whitewater(cascades)
 // Give bridge details their own sequence, independent from the spray.
 district(445386933,garden)
 banks();headwaters()
 overflow()
 bridge(-1.53,.63,3.31,-.04,2.25,.43)
 district(17363,suspension)
}
function bridge(x,y,z,a,len,rise){
 let p=G(world,x,y,z,a),deck=t=>rise*(1-(2*t-1)**2)
 p.name='red-bridge';p.userData.live=true
 robin(p,len*.5,.562,.32,-1.041,1.224,1.88)
 for(let i=0;i<17;i++){
  let t=(i+.5)/17
  box(p,pick([wood,grain,0xb56e3e]),len*(t-.5),deck(t),0,len/17-.007,.12,.72).rotation.z=Math.atan(4*rise*(1-2*t)/len)
 }
 for(let side of [-1,1]){
  let z=.32*side
  for(let i=0;i<=4;i++){
   let t=i/4,x=len*(t-.5),y=deck(t)
   rod(p,0xb42c20,[x,y-.18,z],[x,y+.49,z],.05);cone(p,brass,x,y+.467,z,.058,.058,.046)
   if(side===1&&(i===1||i===3))paperLamp(p,x,y+.614,z)
   else ball(p,0x54242a,x,y+.513,z,.052)
   if(i<4){
    let b=x+len/4,h=deck(t+.25)
    for(let j=0;j<4;j++){
      let q=x+j*len/16
      rod(p,0xc6331e,[q,deck(t+j/16)+.393,z],[q+len/16,deck(t+(j+1)/16)+.393,z],.043)
     }
     beam(p,0xb42c20,[x,y+.18,z],[b,h+.18,z],.034,.038)
    beam(p,bark,[x,y-.09,z],[b,h-.09,z],.11,.085)
   }
   if(i===0||i===4){
    rod(p,wood,[x,y,z],[x,-.49,z],.081)
   }
  }
 }
}