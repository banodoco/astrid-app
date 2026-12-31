import {localLights} from './local-light.js'
import {T,V,rand,sin,cos,TAU,tick,step} from './kit.js'

// Leafy masses carry their own low-frequency silhouette. Tiny folded
// leaves share the same vertex field so the edge moves with the branch.
const breeze={value:0}
tick.push(t=>breeze.value=t)
const foliage=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide})
foliage.onBeforeCompile=s=>{
  localLights(s)
 s.uniforms.breeze=breeze
 s.vertexShader='uniform float breeze;attribute float flexibility;\n'+s.vertexShader.replace('#include <begin_vertex>',`
  vec3 transformed=position;
  float q=2.1*position.x+1.33*position.z-1.362*breeze;
  float gust=sin(q)+.38*cos(2.34*q+.87*breeze);
  float rustle=sin(q*6.24-3.*breeze+position.y*8.);
  transformed.xz+=vec2(.019,.011)*gust*min(1.,flexibility);
  transformed.y+=.0068*gust+.008*rustle*max(0.,flexibility-1.);
 `)
}
const hull=new T.IcosahedronGeometry(1,1).attributes.position
export function canopy(p,clusters,tones=[0x374d21,0x59712b,0x96a037]){
 const pos=[],norm=[],color=[],flex=[]
 const deep=new T.Color(tones[0]),leaf=new T.Color(tones[1]),lit=new T.Color(tones[2])
 const tint=(value)=>value<.5?deep.clone().lerp(leaf,Math.max(0,value*2)):leaf.clone().lerp(lit,Math.min(1,(value-.5)*2))
 function tri(a,b,c,shade,weight=1){
  const face=b.clone().sub(a).cross(c.clone().sub(a)).normalize()
  for(const q of [a,b,c]){
   pos.push(q.x,q.y,q.z);norm.push(...face.toArray())
   color.push(shade.r,shade.g,shade.b)
   flex.push(q===b?weight:1)
  }
 }
 for(const [x,y,z,w,h,d,tone=.5] of clusters){
  const seed=rand(0,TAU)
  function profile(u,v,s){
   const r=1+.081*sin(4.4*u-6*v+seed)*sin(5.37*s+1.39*v)+.051*sin(8.3*s-3.3*u+5.9*v)
   return V(x+u*w*r,y+v*h*r,z+s*d*r)
  }
  const corner=i=>profile(hull.getX(i),hull.getY(i),hull.getZ(i))
  for(let i=0;i<hull.count;i+=3){
   const a=corner(i),b=corner(i+1),c=corner(i+2)
   const value=tone+.305*((a.y+b.y+c.y)/3-y)/h+rand(-.072,.087)
   tri(a,b,c,tint(value))
  }
  const count=Math.max(16,Math.round(136*w*d))
  for(let i=0;i<count;i++){
   const a=seed+2.399*i,k=rand(-.86,.84),r=Math.sqrt(1-k*k)
   const side=V(cos(a),0,-sin(a)),out=V(sin(a),0,cos(a))
   const size=rand(.061,.132)*Math.min(1,w*3.8)
   const origin=profile(sin(a)*r,k,cos(a)*r).addScaledVector(out,-.058)
   origin.y-=.039*k
   const middle=origin.clone().addScaledVector(out,size*.714)
   middle.y+=size*(.266+k*.68)
   const tip=middle.clone().addScaledVector(out,size*.681)
   tip.y-=size*(.493-k*.48)
   const left=middle.clone().addScaledVector(side,size*.581),right=middle.clone().addScaledVector(side,-size*.581)
   left.y-=size*.317;right.y-=size*.316
   const value=tone+.271*k+rand(-.029,.239)
   tri(origin,middle,left,tint(value),1.4)
   tri(origin,right,middle,tint(value-.063))
   tri(left,middle,tip,tint(value-.049),1.53)
   tri(middle,right,tip,tint(value-.111),1.87)
  }
 }
 const geo=new T.BufferGeometry()
 for(const [key,arr] of Object.entries({position:pos,normal:norm,color}))geo.setAttribute(key,new T.Float32BufferAttribute(arr,3))
 geo.setAttribute('flexibility',new T.Float32BufferAttribute(flex,1))
 const mesh=new T.Mesh(geo,foliage)
 mesh.name='living-crown'
 mesh.castShadow=mesh.receiveShadow=true
 p.add(mesh)
 return mesh
}
