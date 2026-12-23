import {T,V,G,world,rand,sin,cos,TAU,light,step,tick} from './kit.js'

// Individually cut prisms share a single shader. Store one fixed phase
// per crystal, so a flash sweeps through the seam in depth order.
export function vein(p){
 const pos=[],parameters=[],normal=[]
 const time={value:0},age={value:20}
 let start=-40
 function cluster(x,y,z,size,n,blue=false){
  for(let i=0;i<n;i++){
   const a=i*2.4,r=i===0?0:size*rand(.278,.576)
   const h=size*(i===0?1:rand(.37,.849)),w=size*rand(.137,.193)
   const axis=V(.781*r*sin(a)/size,1,.766*r*cos(a)/size).normalize()
   const u=V(1,0,0).cross(axis).normalize(),v=axis.clone().cross(u)
   const base=V(x+r*sin(a),y-.021,z+r*cos(a))
   const vertex=(j,b)=>{
    const q=j*TAU/6+a
    const extent=b?.837:1
    return base.clone().addScaledVector(axis,b?h*(.706+.041*sin(a+j)):0)
     .addScaledVector(u,w*sin(q)*extent).addScaledVector(v,w*cos(q)*extent)
   }
   const tip=base.clone().addScaledVector(axis,h).addScaledVector(v,w*.16)
   const phase=rand(0,6.28)
   function facet(a,b,c){
    const N=b.clone().sub(a).cross(c.clone().sub(a)).normalize()
    for(const q of [a,b,c]){
     pos.push(q.x,q.y,q.z)
     normal.push(N.x,N.y,N.z)
     parameters.push((q.y-base.y)/h,phase,blue?1:0)
    }
   }
   for(let j=0;j<6;j++){
    const a=vertex(j,0),b=vertex(j+1,0),c=vertex(j,1),d=vertex(j+1,1)
    facet(a,c,b);facet(c,d,b);facet(c,tip,d)
   }
  }
 }
 cluster(.511,.064,.372,.336,6)
 cluster(-.481,.101,-.289,.276,5,true)
 cluster(-.473,-.04,.713,.154,4)
 cluster(.117,.023,-.996,.58,9)
 cluster(-.077,1.293,.821,.213,5)
 const geo=new T.BufferGeometry()
 for(const [k,a] of Object.entries({position:pos,normal,details:parameters}))geo.setAttribute(k,new T.Float32BufferAttribute(a,3))
 const mat=new T.ShaderMaterial({
  uniforms:{time,age},side:T.DoubleSide,
  vertexShader:`
   attribute vec3 details;
   varying vec3 data,local,N,sight;
   void main(){
    data=details;
    local=position;
    N=normalMatrix*normal;
    vec4 eye=modelViewMatrix*vec4(position,1.);
    sight=-eye.xyz;
    gl_Position=projectionMatrix*eye;
   }`,
  fragmentShader:`
   uniform float time,age;
   varying vec3 data,local,N,sight;
   void main(){
    vec3 n=normalize(N)*(gl_FrontFacing?1.:-1.);
    vec3 dir=normalize(sight);
    float edge=pow(1.-clamp(dot(n,dir),0.,1.),3.);
    float f=data.x;
    float phase=data.y;
    float t=age-1.18+local.z*.84;
    float flash=smoothstep(-.42,.06,t)*(1.-smoothstep(.18,2.84,t));
    float flank=dot(n,vec3(.37,.69,.58))*.31+.563;
    float stria=.047*cos(f*27.+phase+sin(72.*local.x));
    float band=fract(f*.66-time*.173+phase);
    float glint=pow(max(0.,dot(reflect(-dir,n),normalize(vec3(-.31,.47,.91)))),19.);
    float spark=(1.-smoothstep(.0,.053,abs(band-.41)))*smoothstep(.52,.84,flank);
    vec3 root=mix(vec3(.24,.057,.008),vec3(.015,.141,.198),data.z);
    vec3 tip=mix(vec3(1.38,.662,.121),vec3(.21,.977,1.13),data.z);
    vec3 body=mix(root,tip,clamp(.26+f*.844+stria,0.,1.))*(.22+flank*.83+.071*sin(time*2.+phase));
    vec3 hot=mix(vec3(1.,.56,.19),vec3(.18,.871,1.),data.z);
    body+=hot*(.43*edge+flash*(1.36+.32*cos(5.*time+phase))*(.58+.47*f));
    body+=vec3(1.,.874,.679)*(glint+spark)*(.54+flash);
    gl_FragColor=vec4(body,1.);
   }`
 })
 const jewels=new T.Mesh(geo,mat)
 jewels.name='crystal-seam';p.add(jewels)
 const bounce=light(p,.086,.392,-.626,.671,1.843)
 const amber=new T.Color(0xffa23a),sun=new T.Color(0xffcd74)
 tick.push(t=>{
  time.value=t
  const dt=age.value=t-start
  const wave=step(.691,1.824,dt)*step(5.179,2.176,dt)
  bounce.color.copy(amber).lerp(sun,wave)
  bounce.powerFactor=.719+.09*sin(t*1.37)+wave*2.056
 })
 return ()=>{if(age.value>2)start=time.value}
}
