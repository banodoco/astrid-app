import * as T from 'three'
import {heightAt} from './relief'
export type Frame={
  // The longitude and light are immediate. Routines sample an hour only
  // once the visitor has stopped steering for their own reaction time.
  routine:(delay:number)=>number,
  hour:number, day:number, dawn:number,dusk:number,t:number,dt:number,mill:number,home:number,away:boolean,crest:number,focus:string,linger:(id:string)=>number,age:(id:string)=>number,near:(center:number,range?:number)=>boolean,elapsed:(id:string)=>number}
export type Update=(f:Frame)=>void
export function anchor(parent:T.Object3D, lon:number,lat:number, yaw=0,h=0):T.Group{
 const a=group(parent);return place(a,lon,lat,yaw,h)
}
export function place<Obj extends T.Object3D>(a:Obj,lon:number,lat:number,yaw=0,h=0){
 const d=Math.PI/180
 a.rotation.set(-lat*d,lon*d,0,'YXZ')
 a.position.set(0,0,1+h+heightAt(lon,lat)).applyQuaternion(a.quaternion)
 a.rotateX(Math.PI/2);a.rotateY(yaw*d);return a
}
export function group(parent:T.Object3D,x=0,y=0,z=0){const a=new T.Group();a.position.set(x,y,z);parent.add(a);return a}
export function hit(obj:T.Object3D,id:string){obj.userData.hit=id}
export const clamp=(n:number)=>Math.max(0,Math.min(1,n))
export function ease(t:number,start=0,end=1){const a=clamp((t-start)/(end-start));return a*a*(3-2*a)}
const shapes={box:new T.BoxGeometry(),ball:new T.IcosahedronGeometry(.5,1),cyl:new T.CylinderGeometry(.5,.5,1,10)}
function primitive(geo:T.BufferGeometry){
 return (parent:T.Object3D,color:number,x:number,y:number,z:number,width:number,height:number,depth:number)=>{
 const mesh=new T.Mesh(geo,new T.MeshLambertMaterial({color,flatShading:true}))
 mesh.position.set(x,y,z);mesh.scale.set(width,height,depth);parent.add(mesh);return mesh
 }
}
export const box=primitive(shapes.box), ball=primitive(shapes.ball), cyl=primitive(shapes.cyl)
export function shadow(parent:T.Object3D,x:number,z:number,rx:number,rz:number,y=.002,opacity=.24){
 const mesh=new T.Mesh(new T.CircleGeometry(1,16),new T.MeshBasicMaterial({color:0x23162a,transparent:true,opacity,depthWrite:false}))
 mesh.position.set(x,y,z);mesh.scale.set(rx,rz,1);mesh.rotation.x=-Math.PI/2;parent.add(mesh);return mesh
}
export function fuse(root:T.Group){
 // Bake transforms and colors in one pass, so a group of carved parts costs one draw.
 const items:T.Mesh[]=[];let count=0
 root.traverse(o=>{if(o instanceof T.Mesh&&o.visible&&o.material instanceof T.MeshLambertMaterial&&!o.material.transparent&&!o.material.map){
 items.push(o);count+=o.geometry.index?.count??o.geometry.attributes.position.count
 }})
 if(items.length<2)return root
 root.updateWorldMatrix(true,true)
 const inv=root.matrixWorld.clone().invert(),mat=new T.Matrix4(),v=new T.Vector3(),normal=new T.Matrix3()
 const pts=new Float32Array(count*3),rgb=new Float32Array(count*3),norms=new Float32Array(count*3)
 let i=0
 for(const m of items){
 const {attributes:a,index}=m.geometry
 mat.multiplyMatrices(inv,m.matrixWorld);normal.getNormalMatrix(mat)
 const c=(m.material as T.MeshLambertMaterial).color
 for(let j=0;j<(index?.count??a.position.count);j++){
 const k=index?index.getX(j):j
 v.fromBufferAttribute(a.position,k).applyMatrix4(mat).toArray(pts,i)
 if(a.normal)v.fromBufferAttribute(a.normal,k).applyNormalMatrix(normal).toArray(norms,i)
 if(a.color)v.fromBufferAttribute(a.color,k).multiply(new T.Vector3(c.r,c.g,c.b)).toArray(rgb,i)
 else c.toArray(rgb,i)
 i+=3
 }
 m.removeFromParent()
 }
 const geo=new T.BufferGeometry()
 for(const [name,arr] of Object.entries({position:pts,normal:norms,color:rgb}))geo.setAttribute(name,new T.BufferAttribute(arr,3))
 root.add(new T.Mesh(geo,new T.MeshLambertMaterial({vertexColors:true,flatShading:true})))
 return root
}
