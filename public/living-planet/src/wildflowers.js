import {T,V,world,rand,pick,sin,cos,TAU,district,tick} from './kit.js'
import {insideShop} from './shop.js'
import {H,nearPath} from './terrain.js'

// Build each stem, both leaves and the flower into one mesh. Height
// above each root drives a small shared displacement in the breeze.
export function wildflowers(){
 district(296187,()=>{
  const pos=[],col=[],weights=[]
  let soil=0
  function tri(a,b,c,color){
   const tint=new T.Color(color)
   for(const v of [a,b,c]){
    pos.push(...v.toArray())
    col.push(tint.r,tint.g,tint.b)
    weights.push(Math.max(0,v.y-soil))
   }
  }
  function flower(x,z,height,tint){
   soil=H(x,z)
   const a=rand(0,TAU)
   const p=V(x,soil-.034,z),head=V(x+.032*cos(a),soil+height,z+.032*sin(a))
   const west=p.clone().add(V(-.008,0,0)),east=p.clone().add(V(.008,0,0))
   tri(west,east,head,0x728523)
   tri(p.clone().add(V(0,0,-.008)),p.clone().add(V(0,0,.008)),head,0x698025)
   for(let j=0;j<3;j++){
    const angle=a+j*2.4
    const root=p.clone().lerp(head,j*.133+.142),r=rand(.047,.103)
    const tip=root.clone().add(V(cos(angle)*r,.048+.035*j,sin(angle)*r))
    const side=V(sin(angle),0,-cos(angle)).multiplyScalar(.026)
    const mid=root.clone().lerp(tip,.494)
    mid.y+=.037
    tri(root,mid.clone().add(side),tip,pick([0x71942f,0x618023,0x899635]))
    tri(root,tip,mid.clone().sub(side),0x889636)
   }
   const normal=V(.332*sin(a),.79,.534+.154*cos(a)).normalize()
   const u=V(1,0,0).cross(normal).normalize(),v=u.clone().cross(normal)
   const petals=5+Math.floor(rand(0,2)),r=rand(.035,.054)
   const bud=head.clone().addScaledVector(normal,.017)
   const point=(d,t,h)=>head.clone().addScaledVector(u,r*d*sin(t)).addScaledVector(v,r*d*cos(t)).addScaledVector(normal,h)
   for(let i=0;i<petals;i++){
    const turn=a+i*TAU/petals
    const x1=point(.71,turn-.46,.004),x2=point(.74,turn+.46,.004)
    const tip=point(1,turn,.017)
    tri(head,x1,tip,tint);tri(head,tip,x2,tint)
    tri(bud,point(.42,turn,.007),point(.42,turn+TAU/petals,.007),0xffac23)
   }
  }
  for(const [x,z,n] of [
   [.717,1.458,11],[1.87,1.319,12],[1.326,1.842,8],[.533,2.962,8],[1.269,2.912,6],
   [-2.36,1.897,11],[-2.841,2.44,10],[-2.129,3.868,8],[1.34,4.216,7],
   [.922,4.701,9],[1.143,4.921,7],[2.471,5.159,10],[-1.736,5.426,9],[-1.226,5.521,10],
   [1.293,5.631,7],[-.213,4.59,6],[-4.326,1.531,7],[-4.854,.804,9],
   [-4.489,-.818,12],[-1.487,-1.389,9],[2.604,-2.492,8],[-.988,-2.053,9]
  ]){
   const tone=pick([0xfffae2,0xffeed3,0xffab2d,0xff7e36])
   for(let i=0;i<n;i++){
    const a=x+rand(-.197,.204),b=z+rand(-.15,.156),y=H(a,b)
    if(Math.hypot(a,b)>5.836||nearPath(a,b,.352))continue
    if(Math.abs(y-H(x,z))>.124||Math.abs(H(a+.046,b)-H(a-.046,b))+.7*Math.abs(H(a,b+.046)-H(a,b-.046))>.115)continue
    const before=weights.length
    flower(a,b,rand(.107,.217),i%3?tone:0xffedc6)
    // Preserve the distribution in other districts while excluding
    // every part of any flower rooted under the market or its step.
    if(insideShop(a,b,.106)){
     weights.length=before
     pos.length=col.length=before*3
    }
   }
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  geo.setAttribute('color',new T.Float32BufferAttribute(col,3))
  geo.setAttribute('rootHeight',new T.Float32BufferAttribute(weights,1))
  geo.computeVertexNormals()
  const wind={value:0}
  const mat=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide})
  mat.onBeforeCompile=s=>{
   s.uniforms.wind=wind
   s.vertexShader='attribute float rootHeight;uniform float wind;\n'+s.vertexShader.replace('#include <begin_vertex>',`
    vec3 transformed=position;
    float phase=dot(position.xz,vec2(2.62,1.18))-wind*2.51;
    float drift=.078+.113*sin(phase)+.05*sin(phase*2.1+position.x*7.);
    transformed.xz+=vec2(1.,.373)*rootHeight*drift;
   `)
  }
  const petals=new T.Mesh(geo,mat)
  petals.name='meadow-blooms';petals.receiveShadow=true
  world.add(petals)
  tick.push(t=>wind.value=t)
 })
}
