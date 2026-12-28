import * as T from 'three'
import {stock} from './finishes.js'

// The solid material has no texture UVs. Merge only coincident positions
// with matching normals. A cap and the cylinder wall remain a sharp edge.
const shapes=new WeakMap()
function layout(g){
 if(shapes.has(g))return shapes.get(g)
 const {position,normal,color}=g.attributes
 const count=position.count,index=g.index?.array
 let layout={count,index}
 if(index&&!color&&(g.type==='CylinderGeometry'||g.type==='SphereGeometry'||g.type==='TorusGeometry')){
  const map=new Map(),sample=[],remap=new Uint32Array(count)
  for(let i=0;i<count;i++){
   const key=[position.getX(i),position.getY(i),position.getZ(i),
    normal.getX(i),normal.getY(i),normal.getZ(i)].map(a=>Math.round(a*1e7)).join(',')
   if(!map.has(key)){map.set(key,sample.length);sample.push(i)}
   remap[i]=map.get(key)
  }
  if(sample.length<count)layout={count:sample.length,index:index.map(i=>remap[i]),sample}
 }
 shapes.set(g,layout)
 return layout
}

// All positions are still float32. Shape, depth and the CPU intersection
// tests therefore share the same coordinates. Other attributes are 16-bit
// normalized numbers decoded by the solid material in finishes.js.
export function packGeometry(nodes,inverse){
 if(!nodes.length)return
 const mat=new T.Matrix4(),nm=new T.Matrix3(),v=new T.Vector3()
 let nv=0,ni=0
 for(const o of nodes){
  const {count,index}=layout(o.geometry)
  nv+=count
  ni+=index?.length??count
 }
 const pos=new Float32Array(nv*3),norm=new Int16Array(nv*3),col=new Uint16Array(nv*3)
 const idx=nv<65536?new Uint16Array(ni):new Uint32Array(ni)
 const fibre=new Int16Array(nv*4)
 let base=0,k=0
 for(const o of nodes){
  mat.multiplyMatrices(inverse,o.matrixWorld)
  nm.getNormalMatrix(mat)
  const {attributes:a}=o.geometry,{count,index,sample}=layout(o.geometry)
  const local=stock(o),tint=o.userData.tint
  const red=tint.r*32767.5,green=tint.g*32767.5,blue=tint.b*32767.5
  for(let n=0;n<count;n++){
   const i=sample?sample[n]:n,j=(base+n)*3
   if(local){
    const off=(base+n)*4
    for(let axis=0;axis<3;axis++){
     const b=(axis+local.k)%3
     const s=a.position.getComponent(i,b)*local.scale[b]
     fibre[off+axis]=Math.round(Math.max(-8,Math.min(8,s))*4095.875)
    }
    fibre[off+3]=Math.round(local.id*4095.875)
   }
   v.fromBufferAttribute(a.position,i).applyMatrix4(mat).toArray(pos,j)
   v.fromBufferAttribute(a.normal,i).applyNormalMatrix(nm)
   norm[j]=Math.round(v.x*32767)
   norm[j+1]=Math.round(v.y*32767)
   norm[j+2]=Math.round(v.z*32767)
   if(a.color){
    col[j]=Math.round(Math.min(65535,red*a.color.getX(i)))
    col[j+1]=Math.round(Math.min(65535,green*a.color.getY(i)))
    col[j+2]=Math.round(Math.min(65535,blue*a.color.getZ(i)))
   }else{
    col[j]=Math.round(red)
    col[j+1]=Math.round(green)
    col[j+2]=Math.round(blue)
   }
  }
  if(index)for(let i=0;i<index.length;i++)idx[k++]=base+index[i]
  else for(let i=0;i<count;i++)idx[k++]=base+i
  base+=count
 }
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.BufferAttribute(pos,3))
 g.setAttribute('normal',new T.BufferAttribute(norm,3,true))
 g.setAttribute('color',new T.BufferAttribute(col,3,true))
 g.setAttribute('stock',new T.BufferAttribute(fibre,4,true))
 g.setIndex(new T.BufferAttribute(idx,1))
 return g
}