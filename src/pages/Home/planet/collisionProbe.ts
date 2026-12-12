/** Test-only contact probe for the painted sets. Works on the baked triangles
 * (including hollow arches), so collision shapes cannot drift from the art. */
import * as T from 'three'

type Face = { tri:T.Triangle, box:T.Box3 }
type Tree = { box:T.Box3, faces?:Face[], branches?:Tree[] }
const cache = new WeakMap<T.Mesh,{ matrix:T.Matrix4, positions:T.BufferAttribute|T.InterleavedBufferAttribute, version:number, tree:Tree }>()
function partition(faces:Face[]):Tree {
  const box=new T.Box3()
  for(const f of faces)box.union(f.box)
  if(faces.length<=8)return {box,faces}
  const size=box.getSize(new T.Vector3())
  const axis=size.x>size.y&&size.x>size.z?'x':size.y>size.z?'y':'z'
  faces.sort((a,b)=>(a.box.min[axis]+a.box.max[axis])-(b.box.min[axis]+b.box.max[axis]))
  const mid=faces.length>>1
  return {box,branches:[partition(faces.slice(0,mid)),partition(faces.slice(mid))]}
}
function vertices(m:T.Mesh){
  const pos=m.geometry.attributes.position
  return Array.from({length:pos.count},(_,i)=>new T.Vector3().fromBufferAttribute(pos,i).applyMatrix4(m.matrixWorld))
}
function triangles(m:T.Mesh,points:T.Vector3[],visit:(tri:T.Triangle)=>boolean){
  const index=m.geometry.index
  const get=(i:number)=>points[index?index.getX(i):i]
  for(let i=0;i<(index?.count??points.length);i+=3){
    if(visit(new T.Triangle(get(i),get(i+1),get(i+2))))return true
  }
  return false
}
function structure(m:T.Mesh){
  const positions=m.geometry.attributes.position
  const version='version' in positions?positions.version:positions.data.version
  const last=cache.get(m)
  if(last&&last.positions===positions&&last.version===version&&last.matrix.equals(m.matrixWorld))return last.tree
  const faces:Face[]=[]
  triangles(m,vertices(m),tri=>{
    faces.push({tri,box:new T.Box3().setFromPoints([tri.a,tri.b,tri.c])})
    return false
  })
  const tree=partition(faces)
  cache.set(m,{matrix:m.matrixWorld.clone(),positions,version,tree})
  return tree
}
function solids(root:T.Object3D){
  const list:T.Mesh[]=[]
  root.traverseVisible(o=>{
    if(o instanceof T.Mesh && o.material.visible!==false && !o.material.transparent)list.push(o)
  })
  return list
}
// Detect a surface crossing, allowing coplanar contact such as feet on a sill.
// Both directions matter when a thin rail passes through a broader face.
export function collision(actor:T.Object3D,building:T.Object3D){
  const obstacles=solids(building).map(mesh=>({mesh,tree:structure(mesh)}))
  const point=new T.Vector3(), ray=new T.Ray(), bounds=new T.Box3()
  function pierces(a:T.Triangle,b:T.Triangle){
    function edge(start:T.Vector3,end:T.Vector3){
      ray.origin.copy(start)
      ray.direction.subVectors(end,start)
      const length=ray.direction.lengthSq()
      ray.direction.normalize()
      return !!ray.intersectTriangle(b.a,b.b,b.c,false,point)&&point.distanceToSquared(start)<=length
    }
    return edge(a.a,a.b)||edge(a.b,a.c)||edge(a.c,a.a)
  }
  function contact(tri:T.Triangle,node:Tree):boolean{
    if(!node.box.intersectsBox(bounds))return false
    if(node.branches)return node.branches.some(child=>contact(tri,child))
    return node.faces!.some(f=>bounds.intersectsBox(f.box)&&(pierces(tri,f.tri)||pierces(f.tri,tri)))
  }
  for(const mesh of solids(actor)){
    const points=vertices(mesh)
    const box=new T.Box3().setFromPoints(points)
    for(const obstacle of obstacles){
      if(!box.intersectsBox(obstacle.tree.box))continue
      if(triangles(mesh,points,tri=>{
        bounds.setFromPoints([tri.a,tri.b,tri.c])
        return contact(tri,obstacle.tree)
      }))return {actor:mesh,obstacle:obstacle.mesh,point}
    }
  }
  return null
}
