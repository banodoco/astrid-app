import {T,grid,rod,tick,sin} from './kit.js'
import {localLights} from './local-light.js'

// One continuous patch. The weave, printed code mark, stitched hems and
// narrow piping share the same cloth coordinates as the moving surface.
export const awningBack=x=>-.674+.781*Math.max(0,x+.124)
export function cloth(u,v){
 const x=(u-.5)*2.271,z=awningBack(x),q=z+(.735-z)*v
 return [x,1.506-.093*v-.151*sin(u*Math.PI)-.056*sin(v*Math.PI),q]
}
export function awning(g){
 const panel=grid(g,0xffffff,36,18,cloth)
 panel.name='makers-awning'
 panel.castShadow=panel.receiveShadow=true
 const timer={value:0}
 const motion=`
  vec3 transformed=position;
  float rear=-.674+.781*max(0.,position.x+.124);
  vec2 fabric=vec2(position.x/2.271+.5,(position.z-rear)/(.735-rear));
  float x=position.x,z=position.z;
  float loose=sin(3.14159265*fabric.x);
  float hem=smoothstep(.51,1.,fabric.y);
  float breeze=sin(x*5.3-z*2.7-windTime*2.9);
  float wave=.47+.36*breeze+.17*cos(x*11.71+z*3.2-windTime*3.371);
  transformed.y+=loose*wave*(.017+.042*hem);
  transformed.z-=loose*hem*(.006+.016*breeze);
 `
 const fabric=new T.MeshLambertMaterial({side:T.DoubleSide,color:0xffffff})
 fabric.onBeforeCompile=s=>{
  s.uniforms.windTime=timer
  localLights(s)
  s.vertexShader='uniform float windTime;varying vec2 patchCoord;\n'+s.vertexShader
   .replace('#include <begin_vertex>',motion+'patchCoord=fabric;')
  s.fragmentShader=`
   varying vec2 patchCoord;
   float dash(vec2 p,vec2 a,vec2 b){
    vec2 v=b-a;
    return length(p-a-v*clamp(dot(v,p-a)/dot(v,v),.0,1.));
   }
   float traceInk(float d,float r,float w){
    return 1.-smoothstep(r-w,r+w,d);
   }
  `+s.fragmentShader.replace('#include <color_fragment>',`
   #include <color_fragment>
   vec2 q=patchCoord;
   float rear=-.674+.781*max(0.,(q.x-.5)*2.271+.124);
   vec2 p=vec2((q.x-.5)*2.271,mix(rear,.735,q.y)-.388);
   vec2 h=vec2(abs(p.x),abs(p.y));
   float w=max(.0001,length(fwidth(p))*.47);
   float logo=min(dash(h,vec2(.245,.0),vec2(.124,.084)),
                  dash(p,vec2(-.042,.141),vec2(.042,-.141)));
   float mark=traceInk(logo,.019,w);
   vec2 edge=min(q,1.-q)*vec2(2.271,.735-rear);
   float border=min(edge.x,edge.y);
   float seam=traceInk(abs(border-.067),.009,w)+traceInk(border,.019,w);
   float stitch=abs(fract(31.*q.x)-.5);
   float cord=traceInk(abs(edge.y-.038),.004,w)*(1.-smoothstep(.21,.33,stitch));
   vec3 rust=vec3(.358,.038,.011);
   float warp=sin(422.*p.y+sin(37.*p.x))*cos(377.*p.x);
   float threads=.079*warp*(1.-smoothstep(.003,.017,w));
   vec3 linen=mix(vec3(.547,.283,.113),vec3(.804,.581,.317),smoothstep(.02,.77,q.y));
   linen*=.98+threads+.023*sin(9.*p.x+7.*p.y)+.021*cos(37.*p.x+6.*p.y);
   linen=mix(linen,rust,clamp(seam*.88+mark,0.,1.));
   linen=mix(linen,vec3(.255,.109,.06),cord*.78);
   diffuseColor.rgb*=linen;
  `)
 }
 panel.material=fabric
 // Use the very same deformation in the shadow pass.
 const depth=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking,side:T.DoubleSide})
 depth.onBeforeCompile=s=>{
  s.uniforms.windTime=timer
  s.vertexShader='uniform float windTime;\n'+s.vertexShader.replace('#include <begin_vertex>',motion)
 }
 panel.customDepthMaterial=depth
 tick.push(t=>timer.value=t)
 for(const j of [0,1])for(let i=0;i<10;i++)rod(g,0xd8a866,cloth(j,i/10),cloth(j,(i+1)/10),.013)
}