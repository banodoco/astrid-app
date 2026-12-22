import {T,V,G,box,ball,cone,grid,ring,rod,bark,wood,grain,brass,ivory,light,lamp,mix,sin,cos,TAU,tick} from './kit.js'
import {daylight} from './flow.js'

const time={value:0},flare={value:0}
tick.push(t=>time.value=t)
export function catchLight(pulse){flare.value=pulse}

// A recessed opening, with glazing on the exterior and folded linen on the
// room side. The visible shapes behind the window are the studio itself.
export function eastWindow(room){
 const p=G(room,1.207,.724,.075,Math.PI/2)
 p.name='east-window'
 for(const j of [-1,1]){
  box(p,bark,.299*j,0,-.044,.062,.649,.156)
  box(p,wood,.298*j,0,.036,.069,.623,.063)
  box(p,grain,0,.305*j,.042,.747,.066,.189)
  box(p,bark,0,.283*j,-.073,.619,.045,.096)
  box(p,grain,.261*j,0,.016,.012,.531,.063)
  box(p,brass,.313*j,-.278,.144,.023,.013,.017)
  for(const k of [-1,1])ball(p,brass,.297*j,.231*k,.071,.009)
 }
 box(p,wood,0,0,.043,.541,.034,.038)
 box(p,wood,0,0,.044,.036,.538,.041)
 box(p,grain,0,-.314,.109,.776,.066,.227)
 box(p,bark,0,-.352,.069,.738,.021,.169)
 const pane=new T.Mesh(new T.PlaneGeometry(.548,.552),new T.ShaderMaterial({
  transparent:true,depthWrite:false,side:T.DoubleSide,
  uniforms:{day:daylight,time,flare},
  vertexShader:`
   varying vec2 st;
   varying vec3 eye,N;
   void main(){
    vec4 v=modelViewMatrix*vec4(position,1.);
    eye=-v.xyz;
    N=normalMatrix*normal;
    st=uv;
    gl_Position=projectionMatrix*v;
   }`,
  fragmentShader:`
   varying vec2 st;
   varying vec3 eye,N;
   uniform float time,day,flare;
   void main(){
    vec3 dir=normalize(eye);
    float angle=abs(dot(normalize(N),dir));
    float fresnel=pow(1.-angle,3.);
    vec3 sky=reflect(-dir,normalize(N));
    float line=st.x-.497*st.y+.264*sky.x;
    float strip=smoothstep(.014,.059,line)*(1.-smoothstep(.08,.106,line));
    strip+=smoothstep(.131,.139,line)*(1.-smoothstep(.146,.158,line));
    vec2 q=st-.5;
    float glow=(1.-smoothstep(.0,.713,length(q)))*(.929+.041*sin(time*1.7));
    vec3 gold=vec3(1.33,.537,.126);
    vec3 tea=vec3(.551,.156,.044);
    vec3 colour=mix(tea,gold,glow);
    colour+=.52*flare*glow*vec3(1.,.72,.313);
    colour=mix(colour,vec3(.417,.684,.862),fresnel*day*.726);
    colour+=vec3(.464,.617,.744)*strip*(.372+.624*day);
    float alpha=.286+.207*glow+.174*(1.-day)+.138*fresnel+.123*strip;
    gl_FragColor=vec4(colour,alpha);
   }`
 }))
 pane.name='window-glass'
 pane.position.z=.012
 p.add(pane)
 rod(p,brass,[-.344,.271,-.14],[.344,.271,-.14],.016)
 const cloth=new T.MeshLambertMaterial({side:T.DoubleSide,vertexColors:true})
 for(const j of [-1,1]){
  const fold=grid(p,0xffffff,14,10,(u,v)=>{
   const sag=sin(Math.PI*v)
   const w=.143-.063*sag
   const x=j*(.282-w*(1-u)+.022*sag)
   const y=.248-.493*v+.027*v*v*cos(15*u)
   const z=-.14+.019*cos(15*u)*(.92-.29*sag)
   const tint=v>.88?0xb36f3a:0xfde4ae
   return [x,y,z,new T.Color(tint).multiplyScalar(.919+.081*sin(13*u))]
  })
  fold.material=cloth;fold.receiveShadow=true
  for(let i=0;i<3;i++)ring(p,grain,j*(.149+.057*i),.262,-.137,.023,.005).rotation.y=Math.PI/2
  rod(p,0xac4026,[j*.199,-.015,-.123],[j*.299,-.009,-.123],.012)
 }
 planter(p)
 // Wall bracket down the return side of the roof.
 rod(p,bark,[.674,.429,-.042],[.853,.429,.196],.027)
 rod(p,bark,[.853,.429,.196],[.853,.366,.196],.009)
 lamp(p,.853,.221,.196,.814)
 const spill=light(p,-.044,.076,.329,.491,1.369)
 tick.push(()=>spill.powerFactor=.978-.469*daylight.value+.243*flare.value)
}

function planter(p){
 const pot=G(p,-.193,-.281,.145)
 cone(pot,0xc35d32,0,.057,0,.078,.057,.114,13)
 cone(pot,0xec9953,0,.105,0,.084,.081,.024,13)
 cone(pot,0x4d301d,0,.117,0,.073,.075,.006,13)
 for(let i=0;i<7;i++){
  const a=i*2.4,u=.056*sin(a),v=.054*cos(a)
  const blade=ball(pot,i%2?0x60732c:0x87a439,u,.139+.017*sin(i*1.2),v,.021,.022,.073)
  blade.rotation.set(-.52-.216*cos(i),a,0,'YXZ')
 }
 for(let j=0;j<3;j++){
  const x=(j-1)*.047,y=.222+.038*sin(2*j)
  rod(pot,0x6b832b,[0,.114,0],[x,y,.024],.006,.004,5)
  for(let k=0;k<5;k++){
   const a=k*TAU/5
   ball(pot,j===1?ivory:0xffca71,x+.017*sin(a),y+.017*cos(a),.028,.013)
  }
  ball(pot,0xff922c,x,y,.04,.011)
 }
}