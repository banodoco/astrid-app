import * as T from 'three'
import {course,riverCourse,direction,waterLevel} from './relief'
import {type Update} from './kit'

// Little combs of white water follow the river's changing tangent and level.
// A thread narrows over the sill, then breaks up in the pool below.
export function buildCurrent(world:T.Group):Update {
 const path=course(riverCourse)
 const pos:number[]=[],sizes:number[]=[],idx:number[]=[]
 const v=new T.Vector3(), tangent=new T.Vector3()
 function point(t:number,side:number){
   path.getPoint(t,v);path.getTangent(t,tangent)
   const scale=Math.cos(v.y*Math.PI/180)
   const x=tangent.x*scale,y=tangent.y
   const r=side/Math.hypot(x,y)
   const N=direction(v.x-r*y/scale,v.y+r*x)
   return N.multiplyScalar(1+waterLevel(t)+.0125)
 }
 function thread(from:number,to:number,offset:number,width:number,seed:number,flow:number){
   const start=pos.length/3,steps=Math.max(9,Math.ceil((to-from)*285))
   for(let j=0;j<=steps;j++){
     const progress=j/steps,t=from+(to-from)*progress
     const range=Math.sin(Math.PI*progress)**.76
     const center=offset+.095*Math.sin(progress*6+seed)
     const w=range*width*(.83+.17*Math.sin(seed+progress*17))
     for(const side of [-1,1]){
       const p=point(t,center+side*w)
       pos.push(p.x,p.y,p.z)
       sizes.push(progress,range,seed,flow)
     }
     if(j){const k=start+2*j;idx.push(k-2,k-1,k,k,k-1,k+1)}
   }
 }
 for(const [a,b] of [[.089,.227],[.63,.694]]){
   for(let j=-3;j<=3;j++)thread(a+.016*Math.sin(j*4.1),b+.019*Math.cos(j*2.7),j*.63,.15+.064*Math.cos(j*2.4),j*7.9,.8+.17*Math.sin(j*4.9))
 }
 for(let i=0;i<34;i++){
   const t=.019+((.618033*i)%.943)
   if(t>.27&&t<.53)continue
   thread(t,t+.018+.008*Math.sin(6.7*i),Math.sin(i*12.23)*1.7,.117,i,.25)
 }
 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
 geo.setAttribute('stream',new T.Float32BufferAttribute(sizes,4))
 geo.setIndex(idx)
 const time={value:0},sun={value:1}
 const mat=new T.ShaderMaterial({
   transparent:true,depthWrite:false,side:T.DoubleSide,
   uniforms:{time,sun},
   vertexShader:`
    attribute vec4 stream;
    varying vec4 flow;
    void main(){flow=stream;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}
   `,
   fragmentShader:`
    varying vec4 flow;
    uniform float time;
    uniform float sun;
    void main(){
      float rapid=flow.w;
      float phase=flow.x*(9.+3.*sin(flow.z))+flow.z-time*(1.85+rapid*3.9);
      float gleam=smoothstep(-.85,.85,sin(phase));
      float coverage=flow.y*(.24+.72*gleam)*rapid;
      vec3 foam=mix(vec3(.23,.52,.62),vec3(.87,.98,.85),sun);
      gl_FragColor=vec4(foam,coverage);
      #include <colorspace_fragment>
    }
   `
 })
 const streaks=new T.Mesh(geo,mat)
 streaks.renderOrder=2
 world.add(streaks)
 return f=>{time.value=f.t;sun.value=f.day}
}
