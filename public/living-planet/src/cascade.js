import {T,G,V,world,district,grid,rock,rod,rand,pick,sin,cos,clamp,step,tick} from './kit.js'
import {wet,daylight} from './flow.js'

const time={value:0}
tick.push(t=>time.value=t)

// One GPU instance stream for all plunge pools. A bubble is born in the
// falling sheet, grows as it drifts, and dissolves back into the water.
// Faster grains follow ballistic arcs whose duration controls their height.
export function whitewater(cascades){
 district(40851,()=>{
  const origin=[],path=[],mist=[]
  for(const [x,y,z,a,h,w,len] of cascades){
   const high=h>2
   const sx=sin(a),sz=cos(a)
   const at=(u,v)=>[x+u*sz+(len+v)*sx,y-h,z-u*sx+(len+v)*sz]
   for(let i=0;i<(high?124:78);i++){
    const bubble=i<(high?58:37)
    const r=bubble?rand(.043,.106):rand(.01,.026)
    const life=bubble?rand(.67,1.33):rand(.224,high?.586:.421)
    const u=rand(-.535,.535)*w
    const dx=rand(-.156,.156)+u*.25,dz=rand(.15,bubble?.32:.476)*(high?1:.68)
    origin.push(...at(u,rand(-.066,.068)),bubble?-r:r)
    path.push(dx*sz+dz*sx,-dx*sx+dz*sz,life,rand())
   }
   for(let i=0;i<(high?21:9);i++)mist.push(...at(rand(-.52,.52)*w,rand(.049,.248)),rand())
  }
  const foam=new T.InstancedBufferGeometry().copy(new T.IcosahedronGeometry(1,1))
  foam.instanceCount=origin.length/4
  foam.setAttribute('source',new T.InstancedBufferAttribute(new Float32Array(origin),4))
  foam.setAttribute('motion',new T.InstancedBufferAttribute(new Float32Array(path),4))
  const shine=new T.MeshPhongMaterial({color:0xdbfafe,shininess:42,specular:0x76adbc})
  shine.onBeforeCompile=s=>{
   s.uniforms.poolTime=time
   s.vertexShader='uniform float poolTime; attribute vec4 source,motion;\n'+s.vertexShader.replace('#include <begin_vertex>',`
    float f=fract(poolTime/motion.z+motion.w);
    float gate=4.*f*(1.-f);
    float r=abs(source.w);
    bool bubble=source.w<0.;
    float size=r*(bubble ? sqrt(gate) : 1.-pow(f,5.));
    float height=bubble ? (.63*gate-.38)*r : 1.226*gate*motion.z*motion.z;
    vec3 stretch=bubble ? vec3(1.2,.82,1.) : vec3(.88,1.+.93*abs(f*2.-1.),.88);
    vec3 transformed=source.xyz+vec3(f*motion.x,height,f*motion.y)+position*size*stretch;
   `)
   s.fragmentShader=s.fragmentShader.replace('#include <opaque_fragment>',`
    outgoingLight+=vec3(.019,.047,.085);
    #include <opaque_fragment>
   `)
  }
  const flecks=new T.Mesh(foam,shine)
  flecks.name='plunge-foam';flecks.frustumCulled=false;flecks.raycast=()=>{}
  world.add(flecks)
  const veil=new T.InstancedBufferGeometry().copy(new T.PlaneGeometry(1,1))
  veil.instanceCount=mist.length/4
  veil.setAttribute('source',new T.InstancedBufferAttribute(new Float32Array(mist),4))
  const mat=new T.ShaderMaterial({
   uniforms:{time,daylight},transparent:true,depthWrite:false,blending:T.AdditiveBlending,
   vertexShader:`
    uniform float time;
    attribute vec4 source;
    varying float fade;
    varying vec2 local;
    void main(){
     float f=fract(time*(.45+.38*source.w)+source.w*32.);
     fade=sin(3.14159*f);
     local=uv*2.-1.;
     vec4 view=modelViewMatrix*vec4(source.xyz,1.);
     view.xy+=position.xy*vec2(.51,.71)*(.57+f);
     view.xy+=vec2(sin(6.2*source.w+f)*.17,.49+.11*source.w)*f;
     gl_Position=projectionMatrix*view;
    }`,
   fragmentShader:`
    uniform float daylight;
    varying float fade;
    varying vec2 local;
    void main(){
     float v=max(0.,1.-dot(local,local));
     gl_FragColor=vec4(mix(vec3(.21,.47,.91),vec3(.66,.85,.89),daylight),.073*fade*v*v);
    }`
  })
  const splash=new T.Mesh(veil,mat)
  splash.name='water-mist';splash.frustumCulled=false;splash.raycast=()=>{}
  world.add(splash)
 })
}

// All faces of a fall use the same local frame, height, clock and material.
// Join the side sheets with the center, keeping the separate edge normals.
function joinSheets(p,h,sheets){
 const combined=new T.BufferGeometry()
 for(const key of ['position','normal','color']){
  const input=sheets.map(o=>o.geometry.attributes[key])
  const data=new Float32Array(input.reduce((size,a)=>size+a.array.length,0))
  let offset=0
  for(const a of input){data.set(a.array,offset);offset+=a.array.length}
  combined.setAttribute(key,new T.BufferAttribute(data,3))
 }
 const idx=[]
 let base=0
 for(const o of sheets){
  for(const n of o.geometry.index.array)idx.push(n+base)
  base+=o.geometry.attributes.position.count
  o.removeFromParent();o.geometry.dispose()
 }
 combined.setIndex(idx)
 const m=wet(new T.Mesh(combined,null),h)
 m.name='cascade';p.add(m)
}

export function cascade(x,y,z,turn,h,w,len){
 const p=G(world,x,y,z,turn),tall=h>2
 function stream(u,v){
  const shoulder=step(.0,.176,v),low=step(.51,1,v)
  const spread=1-.126*sin(v*Math.PI)+.113*low
  const offset=(.034*sin(18*u+3*v)+.019*cos(35*u-5*v))*shoulder
  const brim=(.032*sin(u*12)+.021*cos(u*27))*(1-v)
  return [(u-.5)*w*spread+.041*sin(6.7*v+u*4.2)*shoulder,
    -h*v*v+.017-.049*low,len*(1-(1-v)**(tall?7:5))+offset+brim]
 }
 const deep=new T.Color(0x07628a),pale=new T.Color(0x9ce4f3)
 const tint=(u,v)=>deep.clone().lerp(pale,clamp(.323+.188*sin(u*17+v*2)+.121*cos(u*43-v*2)+.28*v))
 const faces=[]
 const sheet=(n,m,point,flip)=>faces.push(grid(p,0xffffff,n,m,point,flip))
 sheet(56,38,(u,v)=>[...stream(u,v),tint(u,v)])
 for(const j of [0,1]){
  sheet(2,38,(u,v)=>{
   let a=stream(j,v);a[2]-=u*.132
   return [...a,tint(j,v).multiplyScalar(1-.29*u)]
  },j===1)
  if(!tall)continue
  // Thin flows separate from the sides at different speeds.
  for(let k=0;k<2;k++){
   const dir=j*2-1,phase=turn+k*2.35+dir
   sheet(4,29,(u,v)=>{
    const speed=1-(1-v)**(5+k*4)
    const width=.067*(1-.67*v)+.008*sin(v*14+phase)
    const q=v*(1-.073*k)
    const r=stream(j,q)
    r[0]+=(u-.5)*width+dir*(.019+.065*k+.033*sin(phase+v*6))*step(0,.35,v)
    r[1]=-h*v*v+.014-.035*step(.73,1,v)
    r[2]=len*speed+(.011+.083*k)*step(0,.55,v)+.019*sin(5*v+phase+3*u)
    return [...r,tint(j,.51+u*.4)]
   })
  }
 }
 joinSheets(p,h,faces)
 if(tall)district(7803+Math.round(h*100),()=>{
  // Dark stones continue behind the sheet across the whole cut.
  // Viewed from the side the water leaves a rock sill, not a flat tank.
  district(71286,()=>{
   const damp=[0x504942,0x56554d,0x64594e,0x73614d]
   for(let i=0;i<5;i++){
    const x=(i-2)*w*.207
    const out=.33*len+.048*cos(4*i)
    const r=rock(p,pick(damp),x,-.289+rand(-.058,.017),out,.235,.247,.188)
    r.rotation.y=rand(-.19,.19)
    rock(p,pick(damp),x-.053,-.654+rand(-.087,.063),out*.663,.249,.314,.233)
    const cap=rock(p,pick(damp),x,-.129,out+.047,.167,.081,.123)
    cap.rotation.y=rand(-.27,.27)
   }
  })
  // Form the notch in the rock on both sides of the source.
  for(let j of [-1,1]){
   const edge=j*w/2
   for(let i=0;i<5;i++){
    const a=edge+j*rand(.075,.16),b=-i*.135+rand(-.071,.034),c=len*.17+rand(-.13,.103)
    rock(p,pick([0x735e50,0x645443,0x948066,0x87735d]),a,b,c,.15+rand(0,.111),.211,.241)
    if(i===0){
     rock(p,0x849134,a,b+.14,c,.19,.082,.194)
     for(let f=0;f<7;f++)rod(p,pick([0x748336,0x9ba237,0xa49026]),[a,b+.17,c],[a+rand(-.136,.136),b+rand(.24,.45),c+rand(-.148,.148)],.019,.003,5)
    }
   }
  }
 })
}

const spillCurve=new T.CatmullRomCurve3([
 [ .014,5.757],[ .002,5.966],[-.051,6.098],[-.297,6.177],
 [-.557,6.113],[-.855,5.787],[-1.167,5.368],[-1.454,4.996],
 [-1.76,4.551],[-1.979,4.031],[-2.217,3.253]
].map(([y,z])=>V(0,y,z-5.806)))
// The stream rounds the rim and runs back into the lower hemisphere.
// Its last cross-section is deliberately below the surface of the rock.
export function outflow(u,v,target=V()){
 const edge=u-.5
 const shift=step(.11,.96,v)
 const q=v+.026*sin(u*29+v*2.9)*shift*(1-v)
 spillCurve.getPoint(q,target)
 target.x=edge*(1.039-.194*step(.084,.675,v)-.313*shift)+.068*shift+.033*sin(v*9.2+u*5.716)*shift
 const striation=.022*sin(u*33+v*3)+.013*sin(u*14.8)+.009*cos(u*71+v*6)
 target.y+=striation*step(.45,.82,v)+.12*shift*edge*edge
 target.z+=striation-.117*edge*edge+.109*shift*sin(u*7.5+1.34)
 return target
}
export function overflow(){
 const p=G(world,.18,-2.224,-5.806,Math.PI)
 const stream=V()
 const lip=(u,v)=>{
  outflow(u,v,stream)
  const c=new T.Color(0x0b7795).lerp(new T.Color(0x92e5e7),clamp(.42+.21*sin(23*u)+.102*sin(38*u+3*v)-.29*v))
  return [stream.x,stream.y,stream.z,c]
 }
 district(1367,()=>{
  district(56830,()=>{
   for(let j of [-1,1])for(let i=0;i<11;i++){
    const t=.326+i*.05,d=outflow(j<0?0:1,t)
    const m=rock(p,pick([0x514a47,0x725a49,0x684d3a]),d.x+.098*j,d.y+.066,d.z-.347,
     rand(.114,.194),rand(.134,.201),rand(.154,.218))
    m.rotation.x=.1+1.2*step(.35,.911,t)
   }
  })
  for(const j of [-1,1])for(let i=0;i<5;i++){
   const x=j*(.615-.025*i)+.012*i,y=-.096-i*.151,z=.115-.049*i-.017*i*i
   rock(p,pick([0x736356,0x726151,0x65564c]),x,y,z,rand(.14,.208),rand(.206,.244),.169)
   if(i===0){
    rock(p,0x778632,x,.036,z,.154,.062,.193)
    for(let k=0;k<5;k++)rock(p,0x536d29,x+rand(-.077,.077),-.048*k+.046,z+.132,.061,.076,.061)
   }
  }
 })
 const faces=[grid(p,0xffffff,41,43,lip)]
 for(const j of [0,1]){
  faces.push(grid(p,0xffffff,3,43,(u,v)=>{
   const r=lip(j,v)
   r[2]-=u*(.071+.049*step(.28,.634,v))
   r[1]+=u*.123*step(.5,.912,v)
   r[3].multiplyScalar(1-u*.68)
   return r
  },j===1))
 }
 for(const j of [-1,1]){
  faces.push(grid(p,0xffffff,3,28,(u,v)=>{
   const q=.079+.791*v
   const a=lip(j<0?0:1,q)
   const branch=step(.022,.28,v)*step(.937,.596,v)
   const ripple=.048*sin(6.77*v+.75*j)*branch
   a[0]+=j*(-.031+branch*.032+ripple+.067*(u-.5))
   a[2]+=branch*(.063+.037*sin(6*v+.7*u))-.016
   a[1]-=.042*v*branch
   return a
  }))
 }
 joinSheets(p,2.217,faces)
}
