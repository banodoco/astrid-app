import {T,V,world,spots} from './kit.js'

// A static district can contain hundreds of thousands of triangles. Group
// nearby index ranges into small boxes and reject whole branches at once.
// Groups that move retain their local geometry; only the ray changes frame.
const cache=new WeakMap()
const p=V(),q=V(),r=V(),hit=V(),ray=new T.Ray(),inverse=new T.Matrix4()
function prepare(geo){
 const index=geo.index?.array,xyz=geo.attributes.position
 const end=index?.length??xyz.count
 const chunk=144
 const read=(v,i)=>v.fromBufferAttribute(xyz,index?index[i]:i)
 const boxes=[]
 for(let start=0;start<end;start+=chunk){
  const bounds=new T.Box3(),stop=Math.min(end,start+chunk)
  for(let i=start;i<stop;i++)bounds.expandByPoint(read(p,i))
  boxes.push({bounds,start,stop})
 }
 function combine(first,last){
  if(last===first+1)return boxes[first]
  const middle=(first+last)>>1
  const a=combine(first,middle),b=combine(middle,last)
  return {bounds:a.bounds.clone().union(b.bounds),a,b}
 }
 const tree=combine(0,boxes.length)
 const result={tree,read}
 cache.set(geo,result)
 return result
}
function blocked(node,read,side,limit){
 const b=node.bounds
 if(!b.containsPoint(ray.origin)&&(!ray.intersectBox(b,hit)||hit.distanceToSquared(ray.origin)>limit))return false
 if(node.a)return blocked(node.a,read,side,limit)||blocked(node.b,read,side,limit)
 for(let i=node.start;i<node.stop;i+=3){
  read(p,i);read(q,i+1);read(r,i+2)
  const at=side===T.BackSide?ray.intersectTriangle(r,q,p,true,hit):
   ray.intersectTriangle(p,q,r,side===T.FrontSide,hit)
  if(at&&at.distanceToSquared(ray.origin)<limit)return true
 }
 return false
}
const scratch=[],caster=new T.Raycaster()
function rays(o,cast){
 if(!o.visible)return false
 if(o.isMesh&&!o.material.transparent&&!o.isInstancedMesh){
  const geo=o.geometry
  if(geo.isInstancedBufferGeometry)return false
  if(!geo.boundingSphere)geo.computeBoundingSphere()
  const sphere=geo.boundingSphere
  p.copy(sphere.center).applyMatrix4(o.matrixWorld)
  const radius=sphere.radius*o.matrixWorld.getMaxScaleOnAxis()
  if(cast.ray.distanceSqToPoint(p)>radius*radius||cast.ray.origin.distanceTo(p)>cast.far+radius)return false
  if((geo.index?.count??geo.attributes.position.count)>1200&&!o.userData.live){
   const {tree,read}=cache.get(geo)||prepare(geo)
   inverse.copy(o.matrixWorld).invert()
   q.copy(cast.ray.direction).multiplyScalar(cast.far).add(cast.ray.origin).applyMatrix4(inverse)
   ray.copy(cast.ray).applyMatrix4(inverse)
   return blocked(tree,read,o.material.side,ray.origin.distanceToSquared(q))
  }
  scratch.length=0
  o.raycast(cast,scratch)
  if(scratch.length)return true
 }
 for(let i=0;i<o.children.length;i++)if(rays(o.children[i],cast))return true
 return false
}
export function warmPicking(){
 world.traverse(o=>{
  if(!o.isMesh||o.material.transparent||o.isInstancedMesh||o.geometry.isInstancedBufferGeometry)return
  const geo=o.geometry
  if((geo.index?.count??geo.attributes.position.count)>1200&&!o.userData.live&&!cache.has(geo))prepare(geo)
 })
}
export function occluded(cast){return rays(world,cast)}

const test=V()
export function targetAt(camera,ndc,width,height,minRadius=22){
 let best,score=1
 for(const s of spots){
  const v=test.copy(s.pos).applyMatrix4(s.p.matrixWorld)
  const depth=v.distanceTo(camera.position)
  const radius=.5*s.r*height*camera.projectionMatrix.elements[5]/depth
  v.project(camera)
  if(v.z< -1||v.z>1)continue
  const dx=(v.x-ndc.x)*.5*width,dy=(v.y-ndc.y)*.5*height
  const hitRadius=Math.max(minRadius,1.09*radius)
  const d=(dx*dx+dy*dy)/(hitRadius*hitRadius)
  if(d>=score)continue
  caster.setFromCamera(v,camera)
  caster.far=depth-(s.r*1.284+.028)
  if(occluded(caster))continue
  best=s;score=d
 }
 return best
}
