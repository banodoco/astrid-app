import {T,G,V,world,cone,rod,rock,ball,grid,pick,stone,rand,sin,cos,TAU,step,moving,tick,light,glow,hot} from './kit.js'

let now=0,burst=-20
export function kindle(t){return step(0,.163,t-burst)*step(2.84,.379,t-burst)}

// A cluster of tapered 3D flame surfaces. Height and angle stay in the
// vertex data, so the moving crests remain visible from every azimuth.
function tongues(fire){
 const pos=[],params=[],indices=[]
 const slices=10,layers=12
 for(let i=0;i<=6;i++){
  const a=i*2.4,r=i===0?0:.085,height=i===0?.382:.176+.096*(.5+.5*sin(3.46*i))
  const radius=i===0?.086:.051+.011*sin(i*1.29)
  const first=pos.length/3
  for(let k=0;k<=layers;k++)for(let j=0;j<slices;j++){
   const f=k/layers,q=j*TAU/slices
   const width=radius*(1-f**1.14)*(.834+.22*sin(f*5))
   pos.push(r*sin(a)+width*sin(q),.105+f*height,r*cos(a)+width*cos(q))
   params.push(f,q,a,height)
   const p=first+k*slices+j,n=first+k*slices+(j+1)%slices
   if(k)indices.push(p-slices,n-slices,p,p,n-slices,n)
  }
 }
 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
 geo.setAttribute('flame',new T.Float32BufferAttribute(params,4))
 geo.setIndex(indices)
 const clock={value:0},lift={value:0}
 const mat=new T.ShaderMaterial({
  uniforms:{clock,lift},side:T.DoubleSide,
  vertexShader:`
   attribute vec4 flame;
   uniform float clock,lift;
   varying vec3 pulse;
   void main(){
    float f=flame.x,phase=flame.z;
    float wave=sin(clock*9.8-phase*1.873-f*3.4)+.44*cos(13.1*clock+phase-.6*f);
    vec3 point=position;
    float elongate=.88+.18*wave+.575*lift;
    point.y=.105+flame.w*f*elongate;
    point.xz+=f*f*vec2(.032+.056*sin(clock*5.8+phase-3.1*f),.053*cos(clock*6.47-phase-2.*f));
    point.xz+=.019*f*vec2(sin(phase),cos(phase))*wave;
    pulse=vec3(f+.061*wave,sin(flame.y*2.+clock*7.9-f*8.),flame.w);
    gl_Position=projectionMatrix*modelViewMatrix*vec4(point,1.);
   }`,
  fragmentShader:`
   varying vec3 pulse;
   uniform float lift;
   void main(){
    float height=pulse.x+.054*pulse.y;
    float core=1.-smoothstep(.22,.65,height+.073*pulse.y);
    vec3 color=mix(vec3(2.48,.22,.009),vec3(3.04,1.02,.039),1.-smoothstep(.45,.99,height));
    color=mix(color,vec3(3.52,2.62,.82),core);
    color+=vec3(.281,.137,.053)*lift;
    gl_FragColor=vec4(color,1.);
   }`
 })
 const mesh=new T.Mesh(geo,mat);mesh.name='campfire'
 mesh.frustumCulled=false
 fire.add(mesh)
 tick.push(t=>{clock.value=t;lift.value=kindle(t)})
}

// Dimming additive embers, clipped to soft circles instead of square points.
// The scattered ash follows a helix at a different rate for each particle.
function embers(fire){
 const geometry=new T.BufferGeometry(),positions=[],sparks=[]
 for(let i=0;i<49;i++){
  positions.push(0,0,0);sparks.push(rand(),rand(),rand(),rand())
 }
 geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3))
 geometry.setAttribute('seed',new T.Float32BufferAttribute(sparks,4))
 const clock={value:0},age={value:100}
 const material=new T.ShaderMaterial({
  uniforms:{clock,age},transparent:true,depthWrite:false,blending:T.AdditiveBlending,
  vertexShader:`
   uniform float clock,age;
   attribute vec4 seed;
   varying float intensity;
   void main(){
    bool transient=seed.w>.34;
    float f=transient ? clamp((age-seed.y*.38)/(.84+seed.x*1.25),0.,1.) : fract(seed.y+clock*(.44+.52*seed.z));
    float turn=seed.z*43.+f*5.+.78*sin(seed.x*15.+f*9.);
    float radius=.052+.059*seed.x+f*(transient?.192:.053);
    float rise=transient ? (1.6+1.3*seed.y)*f-.77*f*f : (.49+.44*seed.x)*f;
    vec3 p=vec3(radius*cos(turn)+.168*f*f,.181+rise,radius*sin(turn)+.072*f);
    vec4 eye=modelViewMatrix*vec4(p,1.);
    intensity=smoothstep(.0,.118,f)*(1.-smoothstep(.34,1.,f))*(.77+.23*sin(18.*clock+14.*seed.x));
    gl_Position=projectionMatrix*eye;
    gl_PointSize=clamp((1.61+seed.z*2.2)*projectionMatrix[1][1]*6./(-eye.z),1.,8.);
   }`,
  fragmentShader:`
   varying float intensity;
   void main(){
    float d=length(gl_PointCoord-.5);
    gl_FragColor=vec4(vec3(2.12,.692,.112),intensity*(1.-smoothstep(.14,.5,d)));
   }`
 })
 const points=new T.Points(geometry,material)
 points.frustumCulled=false;points.name='camp-sparks';fire.add(points)
 tick.push(t=>{clock.value=t;age.value=t-burst})
}

export function hearth(g){
 const fire=G(g,0,-.029,.419)
 fire.name='ember-circle'
 tick.push(t=>now=t)
 for(let i=0;i<13;i++){
  const a=TAU*i/13,r=.286+.008*sin(i*2.18)
  rock(fire,pick(stone),r*sin(a),.054,r*cos(a),.079,.069+.011*sin(a*5),.076)
 }
 cone(fire,0x362522,0,.014,0,.249,.24,.026,16)
 for(let j of [-1,1]){
  rod(fire,0x4b281d,[j*.139,.058,-.182],[j*.139,.058,.182],.046)
  rod(fire,0x60301c,[-.199,.121,j*.116],[.201,.121,j*.116],.04)
  for(let k of [-1,1]){
   ball(fire,0xbf7846,j*.139,.058,.182*k,.041,.043,.008)
   ball(fire,0xac6339,.202*k,.121,j*.116,.009,.035,.035)
  }
 }
 for(let i=0;i<13;i++){
  const a=i*TAU/13
  rock(fire,pick([0xb74115,0xd25d1e,0xaf3220]),.093*sin(a),.059,.093*cos(a),.052,.037,.05)
 }
 tongues(fire)
 embers(fire)
 const flare=glow(fire,0,.252,0,.025,1.482)
 const l=light(fire,0,.344,0,1.264,1.861)
 tick.push(t=>{
  const w=.102*sin(t*9.8)+.042*cos(13.1*t)+.05*sin(t*6.47)
  l.powerFactor=.94+w+.741*kindle(t)
  flare.scale.setScalar(.017+.004*w)
 })
 hot(g,0,.401,.431,.819,'Campfire','One friend warms a mug. The other toasts a marshmallow. Tap the fire to send sparks into the sky.',()=>{
  if(now-burst>1.47)burst=now
 })
}
