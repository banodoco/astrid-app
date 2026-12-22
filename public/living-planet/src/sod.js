import {T,G,world,grid,rod,box,rock,ball,beam,wood,bark,grain,leaves,rand,pick,sin,cos,step,district} from './kit.js'
import {hanging} from './undergrowth.js'

// A continuous layer of sod sits on the sloping rafters, with exposed
// timber at the eaves. Surface coordinates are shared by the plants.
const mound=(u,z)=>2.419-.721*u+.032*sin(6*u+5*z)+.017*cos(15*z-5.4*u)+.015*sin(23*u-11*z)
export function roof(p){
 district(73414,()=>{
  for(const j of [-1,1]){
   const edge=(v)=>.912+.034*sin(v*16)+.021*cos(v*23)
   for(let i=0;i<7;i++){
    let x=(i+.5)*.201*j,y=2.28-.72*Math.abs(x)
    box(p,i%2?wood:grain,x,y,0,.253,.108,1.88).rotation.z=-j*.621
   }
   for(let z of [-.973,.973])beam(p,z<0?wood:grain,[0,2.325,z],[j*1.46,1.263,z],.129,.13)
   beam(p,bark,[j*.81,1.586,.72],[j*1.192,1.046,.72],.091)
   const point=(u,v)=>{
    const x=u*(1.401+.022*sin(v*13)),z=(2*v-1)*edge(u)
    return [x*j,mound(x,z),z]
   }
   grid(p,0xffffff,22,22,(u,v)=>{
    const q=point(u,v)
    const c=new T.Color(0x637024).lerp(new T.Color(0xa0a43b),.416+.293*cos(7*v-5*u)+rand(-.117,.149))
    return [...q,c]
   },j<0,true)
   for(let side of [0,1,2]){
    grid(p,0x626225,22,1,(u,v)=>{
     const q=side<2?point(u,side):point(1,u)
     q[1]-=.104*v
     return q
    },(side===1)===(j===1))
   }
   for(let i=0;i<44;i++){
    const x=rand(.029,1.37),z=rand(-.883,.862),y=mound(x,z),a=j*x
    const tuft=rock(p,pick(leaves),a,y+.008,z,rand(.053,.139),rand(.036,.079),rand(.083,.149))
    tuft.rotation.z=-j*.611
    for(let k=0;k<3;k++){
     const u=a+rand(-.064,.064),v=z+rand(-.067,.067),h=rand(.052,.143)
     const b=[u,mound(Math.abs(u),v)-.009,v]
     const t=[u+j*.052,b[1]+h,v+rand(-.061,.041)]
     rod(p,pick([0x93a430,0x9eac36,0x94a334,0x778730]),b,t,.012,.001,4)
     if(k===1&&i%5===1)ball(p,i%2?0xffbc35:0xffedbf,...t,.021,.019,.024)
    }
   }
   for(const [d,w,h] of [[.206,.34,.417],[1.147,.239,.28]]){
    hanging(p,d*j,2.421-.721*d,1.014,0,w,h,5)
   }
   hanging(p,j*1.398,1.397,.116,j*Math.PI/2,.733,.28,7)
  }
  for(let i=0;i<12;i++){
   const z=(i-5.5)*.151
   rock(p,pick(leaves),0,mound(0,z),z,.147,.071,.125)
  }
 })
}
