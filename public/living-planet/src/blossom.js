import {T,world,G,rod,rock,ball,cone,ring,light,glow,rand,pick,V,TAU,sin,cos,step,tick} from './kit.js'
import {H} from './terrain.js'
import {ripple} from './flow.js'
const cherry=0x552a31,lacquer=0xae3422
export function paperLamp(parent,x,y,z){
 const g=G(parent,x,y,z)
 cone(g,cherry,0,.137,0,.041,.159,.089,8)
 cone(g,lacquer,0,-.111,0,.097,.077,.051,8)
 cone(g,0xf2b552,0,.195,0,.023,.044,.042)
 const bulb=glow(g,0,0,0,.098,1.19)
 bulb.scale.y=.132
 bulb.material=new T.MeshBasicMaterial({color:0xffdf85})
 bulb.material.onBeforeCompile=s=>{
  s.vertexShader='varying vec3 shell;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nshell=position;')
  s.fragmentShader='varying vec3 shell;\n'+s.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
   float rib=pow(abs(sin(19.*shell.y)),9.);
   float edge=1.-smoothstep(.0,1.,abs(shell.y));
   diffuseColor.rgb=mix(vec3(.96,.139,.033),vec3(1.6,1.07,.45),edge)*(1.-.27*rib);
  `)
 }
 for(let i of [-1,1])ring(g,cherry,0,.094*i,0,.074,.009).rotation.x=Math.PI/2
 light(g,0,.015,.07,.439,1.265)
}

// Five cupped petals with a cream rim and a rose throat. Shared geometry
// keeps the clusters light enough to include in the water reflection.
function blossomGeo(){
 let pos=[],col=[],idx=[]
 for(let j=0;j<5;j++){
  let a=TAU*j/5,n=pos.length/3
  for(const [x,y,z,c] of [[0,.12,0,0xc62155],[-.398,.58,.16,0xfe7297],[-.22,1,.34,0xffe5e7],
    [0,.881,.33,0xffacbb],[.23,1,.34,0xfff1db],[.398,.58,.16,0xff96b8],[0,.574,.072,0xff9fba]]){
   pos.push(x*cos(a)+y*sin(a),y*cos(a)-x*sin(a),z);col.push(...new T.Color(c))
  }
  for(let i=0;i<6;i++)idx.push(n+6,n+(i+1)%6,n+i)
 }
 let g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
 g.setAttribute('color',new T.Float32BufferAttribute(col,3))
 g.setIndex(idx);g.computeVertexNormals()
 return g
}
function drifting(root){
 const geo=new T.SphereGeometry(1,6,4)
 const petals=new T.InstancedMesh(geo,new T.MeshLambertMaterial({emissive:0x34101e}),39)
 const frame=new T.Object3D()
 let seeds=Array.from({length:petals.count},(_,i)=>{
  petals.setColorAt(i,new T.Color(pick([0xff86af,0xffced3,0xffacc3,0xffeee0])))
  return {x:rand(-2.98,-2.11),z:rand(2.88,3.29),y:rand(1.81,2.26),size:rand(.031,.062),
   delay:rand(),speed:rand(.088,.165),phase:rand(0,TAU),end:rand(-1.36,-.71),last:1}
 })
 root.add(petals);petals.frustumCulled=false
 tick.push(t=>{
  seeds.forEach((s,i)=>{
   let f=(s.delay+t*s.speed)%1,u=Math.min(1,f/.68),wave=sin(s.phase+u*10),a=step(0,.8,u)
   let x=s.x+(s.end-s.x)*u+.141*wave+.107*(f-.68)
   let z=s.z+(3.79+.197*sin(s.phase)-s.z)*a+.096*sin(16*u+s.phase)*(1-u)+.28*Math.max(f-.68,0.)
   // A crosswind carries the petals over the near railing before they settle.
   z+=.639*sin(Math.PI*u)**2
   let y=.337+(s.y-.337)*(1-u**1.72)+.13*wave*(1-u)
   if(i%7===0&&s.last<.68&&f>=.68)ripple(x,.32,z,t,.28)
   s.last=f
   frame.position.set(x,y,z)
   frame.rotation.set((1-u)*sin(u*18+s.phase)*2,s.phase+f*6,(1-u)*cos(u*28+s.phase))
   const r=s.size*step(0,.11,f)*step(1,.86,f)
   frame.scale.set(r,.007,r*.573);frame.updateMatrix()
   petals.setMatrixAt(i,frame.matrix)
  })
  petals.instanceMatrix.needsUpdate=true
 })
}
export function garden(){
 const root=G(world);root.userData.live=true;root.name='cherry-grove'
 const x=-2.952,z=2.869,y=H(x,z)
 const p=G(root,x,y,z)
 rod(p,cherry,[0,-.19,0],[-.143,.563,-.091],.139,.101)
 rod(p,cherry,[-.143,.526,-.091],[.143,.955,.021],.104,.077)
 for(let i=0;i<5;i++)rod(p,cherry,[0,.158,0],[.326*sin(i*1.26),-.071,.313*cos(i*1.26)],.076,.019)
 const flowers=new T.InstancedMesh(blossomGeo(),new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide,emissive:0x1c0311}),520)
 const bud=new T.Object3D(),axis=V(0,0,1)
 let count=0
 const crown=[[-.612,1.026,.071,.35],[-.446,1.291,-.071,.436],[.071,1.544,-.09,.471],
  [.566,1.436,-.056,.419],[.932,1.333,.077,.337],[1.185,1.254,.097,.213],[.22,1.127,.302,.314],[-.274,1.17,.293,.28]]
 for(let [cx,cy,cz,r] of crown){
  let elbow=[cx*.566,cy-.26,cz*.67]
  rod(p,cherry,cx<0?[-.143,.55,-.091]:[.13,.925,.014],elbow,.057,.039)
  rod(p,cherry,elbow,[cx,cy,cz],.045,.02)
  for(let j=0;j<13;j++){
   const az=j*2.4,h=2*(j+.5)/13-1,side=Math.sqrt(1-h*h)
   let a=cx+side*r*.81*cos(az),b=cy+h*r*.48,c=cz+side*r*.65*sin(az)
   let size=r*rand(.32,.55)
   rock(p,pick(h>0?[0xe86791,0xf889a1,0xffabc0]:[0x9c3357,0xb83a62,0xd85c82]),a,b,c,size,size*.78,size)
   for(let k=0;k<5;k++){
    let d=V(cos(az)+rand(-1,1),h+rand(-.2,1.15),sin(az)+rand(-1,1)).normalize()
    bud.position.set(a+d.x*size*.96,b+d.y*size*.77,c+d.z*size*.96)
    bud.quaternion.setFromUnitVectors(axis,d);bud.rotateZ(rand(0,TAU))
    bud.scale.setScalar(rand(.044,.103));bud.updateMatrix()
    flowers.setMatrixAt(count++,bud.matrix)
   }
  }
 }
 flowers.count=count;p.add(flowers)
 drifting(root)
}
