import {T,district,world,G,box,ball,rock,rod,beam,cone,ring,mesh,grid,wood,grain,bark,ivory,ink,brass,stone,leaves,rand,pick,V,TAU,sin,cos,clamp,mix,step,tick,lamp,glow,light,hot,moving,glass} from './kit.js'
import {H,nearPath} from './terrain.js'

import {insideShop} from './shop.js'
import {wildflowers} from './wildflowers.js'
import {orchardStair} from './terrace.js'
function grasses(){
 // Triangular, tapered blades instead of thousands of individual meshes.
 const positions=[],colors=[],indices=[]
 function blade(x,y,z,h,angle){
  const w=h*rand(.078,.15),bend=h*rand(.145,.463)
  let lo=new T.Color(0x637627),hi=new T.Color(pick([0x9ca832,0xc1b846,0xbac043,0x8ea52b]))
  if(nearPath(x,z,.33)||insideShop(x,z,.093))return
  const n=positions.length/3
  positions.push(x-w*cos(angle),y,z+w*sin(angle),x+w*cos(angle),y,z-w*sin(angle),x+sin(angle)*bend,y+h,z+cos(angle)*bend)
  colors.push(...lo,...lo,...hi);indices.push(n,n+1,n+2,n+2,n+1,n)
 }
 for(let i=0;i<2950;i++){
  let x=rand(-5.87,5.87),z=rand(-5.87,5.87)
  if(Math.hypot(x,z)>5.861||nearPath(x,z,.275))continue
  let y=H(x,z)
  if(y< -1.762||Math.abs(H(x+.066,z)-y)+Math.abs(H(x,z+.066)-y)>.134)continue
  if(z>1.02&&x>-2.19&&x<.47&&z<4.45)continue
  if(x>1.6&&z>2.4&&z<4.285||x>4.01&&z<1.3||x< -1.1&&z<-3.41||x>1&&z< -3.38)continue
  if(Math.sin(4*x+1.2*z)+Math.cos(2.7*z-x)<-.37)continue
  for(let j=0;j<8;j++){
   const u=x+rand(-.078,.078),v=z+rand(-.079,.079)
   const base=H(u,v)
   blade(u,base-.023,v,rand(.061,.17),rand(0,TAU))
  }
 }
 let geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(positions,3))
 geo.setAttribute('color',new T.Float32BufferAttribute(colors,3))
 geo.setIndex(indices)
 const normals=new Float32Array(positions.length)
 for(let i=1;i<normals.length;i+=3)normals[i]=1
 geo.setAttribute('normal',new T.BufferAttribute(normals,3))
 const grass=mesh(world,geo,0xffffff),breeze={value:0}
 const height=new Float32Array(positions.length/3)
 for(let i=2;i<height.length;i+=3)height[i]=positions[3*i+1]-positions[3*i-2]
 geo.setAttribute('bladeHeight',new T.BufferAttribute(height,1))
 grass.material=new T.MeshLambertMaterial({vertexColors:true});grass.receiveShadow=true
 grass.material.onBeforeCompile=s=>{
  s.uniforms.breeze=breeze
  s.vertexShader='uniform float breeze;attribute float bladeHeight;\n'+s.vertexShader
   .replace('#include <begin_vertex>',`#include <begin_vertex>
    float phase=dot(position.xz,vec2(2.62,1.18))-breeze*2.51;
    float gust=.15+.28*sin(phase)+.11*sin(phase*2.1+position.x*7.);
    transformed.xz+=bladeHeight*vec2(gust,.33*gust+.07*cos(phase*3.));
    transformed.y-=.37*bladeHeight*gust*gust;
   `)
 }
 tick.push(t=>breeze.value=t)
}
export function trails(){
 wildflowers();orchardStair(H);district(2063516413,trailDetails)
}
function trailDetails(){
 grasses()
 for(let i=0;i<7;i++){
  let p=G(world,4.357-.126*i,.016-.148*i,4.051+.091*i,.781)
  rock(p,pick(stone.slice(0,4)),0,0,.01,.394,.497,.321)
  rock(p,pick(leaves),0,.326,.039,.335,.136,.305)
 }
 for(let j of [-1,1]){
  let p=G(world,4.531,-1.398,-2.423,2.141)
  rock(p,pick(stone),.21*j,-.321,0,.316,.434,.296)
 }
 // Raised verge gives the small observer a seat next to the path.
 let shelf=G(world,1.812,-1.13,5.644,.288)
 for(let j=0;j<8;j++)rock(shelf,pick(stone.slice(0,4)),rand(-.348,.383),rand(-.312,-.206),rand(-.129,.142),.256,.263,.259)
 for(let i=0;i<8;i++)rock(shelf,pick(leaves),rand(-.354,.368),-.136,.152,.122,.094,.095)
}