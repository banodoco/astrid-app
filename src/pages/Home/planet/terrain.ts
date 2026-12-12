import * as T from 'three'
import {buildCurrent} from './current'
import {direction as at,elevation as ground,riverCourse,lakeCourse,waterLevel} from './relief'
import {anchor, ball, box, cyl, ease, fuse, group, type Update} from './kit'

type Point = [number, number]
const rad = Math.PI / 180
type Ring=[number,number,number,number,number?]
// Loft small angular sections along a woody bend or leaf spray, tapering at every turn.
function sweep(parent:T.Group,color:number,spine:Ring[],sides=6){
  const pos:number[]=[], indices:number[]=[]
  const points=spine.map(([x,y,z])=>new T.Vector3(x,y,z))
  for(let i=0;i<points.length;i++){
    const tangent=points[Math.min(i+1,points.length-1)].clone().sub(points[Math.max(0,i-1)]).normalize()
    const axis=tangent.clone().cross(new T.Vector3(0,0,1)).normalize()
    const z=tangent.clone().cross(axis)
    for(let j=0;j<sides;j++){
      const angle=Math.PI*2*j/sides
      const v=points[i].clone().addScaledVector(axis,Math.cos(angle)*spine[i][3])
        .addScaledVector(z,Math.sin(angle)*(spine[i][4]??spine[i][3]))
      pos.push(v.x,v.y,v.z)
      const cur=i*sides+j, next=i*sides+(j+1)%sides
      if(i) indices.push(cur-sides,next-sides,next,cur-sides,next,cur)
    }
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  const mesh=new T.Mesh(geo,new T.MeshLambertMaterial({color,flatShading:true}))
  parent.add(mesh)
}
const greens=[
  [0x465b34,0x74862f,0x99a838,0xbec64d],
  [0x304d38,0x426e44,0x68953e,0x9eae47],
  [0x90472a,0xc66a2c,0xe3983e,0xf6c75d]
]
export function windsweptTree(parent:T.Group,palette=0,variant=0){
  const a=group(parent), c=greens[palette]
  const bend=.047+.012*Math.sin(variant)
  sweep(a,0x73442a,[[0,-.013,0,.033],[.012,.025,0,.023],[bend,.071,0,.016],
    [.033,.106,.005,.014],[-.021,.151,0,.011],[-.066,.172,0,.002]],7)
  sweep(a,0x69402a,[[.036,.084,0,.013],[.003,.106,.012,.011],[-.053,.111,.022,.008],[-.106,.151,.02,.002]])
  sweep(a,0x855634,[[.038,.086,0,.012],[.057,.128,-.008,.01],[.039,.176,-.009,.006],[-.006,.197,-.012,.002]])
  sweep(a,0x825131,[[-.032,.121,.02,.008],[-.049,.154,.052,.006],[-.082,.175,.064,.002]],5)
  for(const sign of [-1,1]) {
    sweep(a,0x65402b,[[.015,.034,0,.014],[.027*sign,.011,.018,.012],[.056*sign,-.005,.028,.002]],5)
  }
  // Each spray narrows to a slightly raised point on the windward edge.
  const sprays=[
    [.059,.154,-.009,.161,.033,0],[.052,.171,-.034,.177,.04,1],
    [-.038,.123,.023,.129,.026,0],[-.058,.135,.021,.113,.024,1],
    [.041,.166,.024,.141,.032,1],[.029,.184,-.011,.168,.038,2],
    [-.042,.149,.063,.112,.023,2],[.016,.205,-.03,.099,.025,3],
    [-.015,.195,.024,.129,.025,3],[-.054,.182,.047,.077,.016,2]
  ]
  for(const [x,y,z,len,h,k] of sprays){
    const l=len*(1+.14*Math.sin(variant+81*y)), rise=.41*l+.008*Math.cos(23*z+variant)
    sweep(a,c[k],[[x,y,z,.001],[x-.2*l,y+.013,z,h*.83,h*1.35],
      [x-.53*l,y+rise*.43,z,h,h*1.52],[x-l,y+rise,z-.007,.0006]],5)
  }
  return a
}

function finish<T>(steps:Generator<void,T,void>):T {
  for(;;){
    const step=steps.next()
    if(step.done)return step.value
  }
}

export function terrainSphere():T.BufferGeometry {
  return finish(sphereSteps())
}

// Emit shared vertices directly. The old detail-53 polyhedron first produced
// 174,960 separate corners, then welded them and discarded their normals and
// UVs. Keep its exact first-visit order because the turf tint is seeded by it.
function* sphereSteps():Generator<void,T.BufferGeometry,void> {
  const divisions=54
  const positions=new Float32Array((10*divisions*divisions+2)*3)
  const triangles=new Uint16Array(60*divisions*divisions)
  const ids=new Map<number,number>()
  let next=0
  function emit(p:T.Vector3){
    // Pack the three signed 16-bit components into an exact JS integer.
    // Only the lookup key is quantized. Positions keep their full precision.
    const key=(Math.round(p.x*32767)*65536+Math.round(p.y*32767))*65536+Math.round(p.z*32767)
    let index=ids.get(key)
    if(index===undefined){
      index=ids.size
      ids.set(key,index)
      p.toArray(positions,index*3)
    }
    triangles[next++]=index
  }
  const base=new T.IcosahedronGeometry(1,0)
  const corners=base.getAttribute('position')
  // Recover the source icosahedron's coordinates before interpolation. The
  // normalized Float32 base would otherwise shift some final floats by one bit.
  const phi=(1+Math.sqrt(5))/2
  const coordinate=(x:number)=>Math.sign(x)*(Math.abs(x)>.7?phi:1)
  function corner(i:number){
    return new T.Vector3(coordinate(corners.getX(i)),coordinate(corners.getY(i)),coordinate(corners.getZ(i)))
  }
  const row=()=>Array.from({length:divisions+1},()=>new T.Vector3())
  let previous=row(),current=row()
  const left=new T.Vector3(),right=new T.Vector3()
  for(let f=0;f<corners.count;f+=3){
    yield
    // Three emits each unsubdivided face in B, C, A order.
    const a=corner(f+2),b=corner(f),c=corner(f+1)
    for(let i=0;i<=divisions;i++){
      left.copy(a).lerp(c,i/divisions)
      right.copy(b).lerp(c,i/divisions)
      const last=divisions-i
      for(let j=0;j<=last;j++)current[j].copy(left).lerp(right,last?j/last:0).normalize()
      if(i)for(let j=0;j<=last;j++){
        emit(previous[j+1]);emit(current[j]);emit(previous[j])
        if(j<last){emit(previous[j+1]);emit(current[j+1]);emit(current[j])}
      }
      const spare=previous; previous=current; current=spare
    }
  }
  base.dispose()
  const earth=new T.BufferGeometry()
  earth.setAttribute('position',new T.BufferAttribute(positions,3))
  earth.setIndex(new T.BufferAttribute(triangles,1))
  return earth
}

export function buildTerrain(world:T.Group):Update {
  return finish(buildTerrainSteps(world))
}

// Keep the trees, bridge and plants in one draw without baking 100k
// corners in a single task. Each batch uses the same local origin.
function* bakeScenery(scenery:T.Group):Generator<void,void,void>{
  const children=scenery.children.slice()
  const parts:T.BufferGeometry[]=[]
  const batch=new T.Group()
  let count=0
  for(const [i,child] of children.entries()){
    batch.add(child)
    child.traverse(o=>{
      if(o instanceof T.Mesh)count+=o.geometry.index?.count??o.geometry.attributes.position.count
    })
    if(i!==children.length-1&&(count<4096||i===children.length-2))continue
    fuse(batch)
    const mesh=batch.children.find(o=>o instanceof T.Mesh) as T.Mesh
    parts.push(mesh.geometry)
    batch.clear()
    count=0
    yield
  }
  const geometry=new T.BufferGeometry()
  const size=parts.reduce((sum,part)=>sum+part.attributes.position.count*3,0)
  for(const name of ['position','normal','color']){
    const buffer=new Float32Array(size)
    let offset=0
    for(const part of parts){
      const values=part.attributes[name].array
      buffer.set(values,offset)
      offset+=values.length
    }
    geometry.setAttribute(name,new T.BufferAttribute(buffer,3))
    yield
  }
  scenery.add(new T.Mesh(geometry,new T.MeshLambertMaterial({vertexColors:true,flatShading:true})))
}

// A caller with a frame budget can stop between small pieces of the seeded
// painting. The synchronous path drains this same generator in the same order.
export function* buildTerrainSteps(world:T.Group):Generator<void,Update,void> {
  let seed = 891
  const rng=()=> (seed = Math.imul(1664525,seed)+1013904223 >>> 0) / 4294967296
  const scenery = group(world)
  // Soft patches of local colour follow the sphere, including across midnight.
  const earth=yield* sphereSteps()
  const verts = earth.getAttribute('position'), cols:number[] = []
  const zones = [
    [127,-14,49,22,0xe5bb79], [-95,32,37,10,0x537454],
    [179,49,48,20,0x89918a], [-118,19,30,4,0x73845c], [-165,-22,19,8,0x737550], [21,22,15,3,0xcebb83],
  ].map(([x,y,a,b,c])=>({n:at(x,y),a:Math.cos(a*rad),b:Math.cos(b*rad),c:new T.Color(c)}))
  const color=new T.Color(), ridge=new T.Color(0x998e7b), p=new T.Vector3()
  const low = new T.Color(0x739449), high = new T.Color(0xc0c959)
  let tint = 1
  for(let i=0;i<verts.count;i++){
    if(i%256===0)yield
    p.fromBufferAttribute(verts,i)
    const {x,y,z}=p
    const noise = Math.sin(9*x+7*z-5*y)+.55*Math.cos(17*y+8*x+7*z)+.27*Math.sin(30*z+20*x)
    color.copy(low).lerp(high,.46+.24*noise)
    for (const {n,a,b,c} of zones) color.lerp(c,ease(n.dot(p)+.015*noise,a,b))
    const h=ground(p)
    color.lerp(ridge,ease(h,.14,.245)*.44+ease(Math.abs(y),.90,.99)*.15)
    color.multiplyScalar(.94+.096*noise+.10*Math.sin(28*x+21*z)*Math.sin(38*y+7*x))
    if(h<0)color.lerp(new T.Color(0x486935),Math.min(.5,-8*h))
    if(i%3===0) tint=.965+rng()*.07
    color.multiplyScalar(tint)
    cols.push(color.r,color.g,color.b)
    p.multiplyScalar(1+h)
    verts.setXYZ(i,p.x,p.y,p.z)
  }
  yield
  earth.setAttribute('color',new T.Float32BufferAttribute(cols,3))
  // Match Three's area-weighted normals, but split the 58,320 faces into
  // batches. Normalisation can share the subsequent stone-tint pass.
  const normal=new T.BufferAttribute(new Float32Array(verts.count*3),3)
  earth.setAttribute('normal',normal)
  const indices=earth.getIndex()!.array
  const a=new T.Vector3(),b=new T.Vector3(),n=new T.Vector3()
  for(let i=0;i<indices.length;i+=3){
    if(i%3072===0)yield
    b.fromBufferAttribute(verts,indices[i+1])
    a.fromBufferAttribute(verts,indices[i]).sub(b)
    n.fromBufferAttribute(verts,indices[i+2]).sub(b).cross(a)
    for(let j=i;j<i+3;j++){
      const offset=indices[j]*3
      normal.array[offset]+=n.x
      normal.array[offset+1]+=n.y
      normal.array[offset+2]+=n.z
    }
  }
  const tones=earth.getAttribute('color')
  for(let i=0;i<verts.count;i++){
    if(i%2048===0)yield
    p.fromBufferAttribute(verts,i).normalize()
    n.fromBufferAttribute(normal,i).normalize()
    normal.setXYZ(i,n.x,n.y,n.z)
    n.fromBufferAttribute(normal,i)
    const steep=1-p.dot(n)
    color.fromBufferAttribute(tones,i).lerp(ridge,ease(steep,.11,.345)*.86)
    color.multiplyScalar(1-.41*ease(steep,.03,.35))
    tones.setXYZ(i,color.r,color.g,color.b)
  }
  const soil=new T.MeshLambertMaterial({vertexColors:true})
  // Fine flecks run with the turf on all three axes and remain fixed during a turn.
  let grainSeed=884
  const ink=new Uint8Array(128*128*4)
  for(let i=0;i<ink.length;i+=4){
    grainSeed=(Math.imul(grainSeed,1664525)+1013904223)>>>0
    const v=grainSeed>>>24
    ink.set([v,v,v,255],i)
  }
  const grain=new T.DataTexture(ink,128,128)
  grain.magFilter=T.LinearFilter;grain.minFilter=T.LinearMipmapLinearFilter
  grain.wrapS=grain.wrapT=T.RepeatWrapping;grain.generateMipmaps=true;grain.needsUpdate=true
  soil.map=grain
  soil.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 soilPoint;\n'+shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n soilPoint=position;')
    shader.fragmentShader='varying vec3 soilPoint;\n'+shader.fragmentShader.replace('#include <map_fragment>', `
      vec3 weight=abs(normalize(soilPoint)); weight*=weight;
      vec3 q=soilPoint*2.7;
      float grain=dot(weight,vec3(texture2D(map,q.yz).r,texture2D(map,q.xz).r,texture2D(map,q.xy).r));
      float wash=texture2D(map,(q.xy+q.z*vec2(.31,.77))*.215).r;
      diffuseColor.rgb*=1.0+.41*(grain-.5)+.163*(wash-.5);
    `).replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      vec3 plane=normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition)));
      normal=normalize(mix(normal,plane,.52));
    `)
  }
  world.add(new T.Mesh(earth,soil))

  // Geodesic ribbons with a stepped margin of wet earth, pale shallows and deep water.
  const pos:number[]=[], colors:number[]=[]
  function tri(a:T.Vector3,b:T.Vector3,c:T.Vector3,tone:number,gain=1) {
    const col = new T.Color(tone).multiplyScalar(gain)
    for(const v of [a,b,c]){pos.push(v.x,v.y,v.z); colors.push(col.r,col.g,col.b)}
  }
  // Cut the near bank back from the walking route. Leave room for both paws.
  const approach:Point[]=[[10.8,34.6],[10.14,31.12],[7,32],[3,25],[-10,22],[-13.6,17.4],[-15.5,16.9],[-17,18]]
  const cottagePath:Point[]=[[-23,28],[-27.1,27.15],[-30.7,21.5],[-36.69,16.6],[-44.28,17.36],[-43.73,23.06],[-41.53,27.94],[-40,31]]
  function bankClearance(x:number,y:number) {
    let dist=10
    for(let i=1;i<approach.length;i++){
      const [a,b]=approach[i-1], [c,d]=approach[i]
      const dx=c-a, dy=d-b
      const t=Math.max(0,Math.min(1,((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy)))
      dist=Math.min(dist,Math.hypot((x-a-t*dx)*Math.cos(y*rad),y-b-t*dy))
    }
    dist=Math.min(dist,Math.hypot(x+10,y-6)-.28)
    return Math.max(1.7,dist-1.6)
  }
  const flow:number[]=[]
  function* ribbon(points:Point[],width:number,water=false,lake=false) {
    const line=new T.CatmullRomCurve3(points.map(([x,y])=>new T.Vector3(x,y,0)))
    const count=Math.ceil(line.getLength()/(water?.66:.9))
    const bands=lake?[-1.2,-1,-.82,-.63,-.44,-.22,0,.24,.49,.69,.88,1.05,1.23]:water?[-1.28,-1.06,-.88,-.60,.37,.78,1,1.22]:[-1,-.72,.8,1]
    const tones=lake?[0xc8aa6d,0x699e84,0x53b1ab,0x3da4ab,0x379ba5,0x328c98,0x318090,0x328897,0x3995a2,0x4ea7a4,0x699e84,0xc3a76a]:water?[0xb29462,0x786040,0x62b8ae,0x2d99a2,0x278791,0x65b7ae,0xc0a067]:[0xa98051,0xd3a768,0xb38b4e]
    let prev:T.Vector3[]=[],previousFlow:number[][]=[],downstream=0
    const prior=line.getPoint(0)
    for(let i=0;i<=count;i++){
      if(i%24===0)yield
      const t=i/count, p=line.getPoint(t), d=line.getTangent(t)
      const lonScale=Math.cos(p.y*rad)
      const normal=new T.Vector2(-d.y,d.x*lonScale).normalize()
      const shore=Math.sqrt(Math.max(0,1-Math.pow(Math.max(0,t-.65)/.35,2)))
      const taper=water||points===approach||points[0][0]===-23 ? 1 :
        .18+.82*ease(Math.min(t,1-t)*count,0,3.8)
      const w=width*taper*(1+(lake?.042:.067)*Math.sin(i*.65))*(lake? (1+2.42*ease(t,.07,.63))*shore:1)
      const clearance=water&&!lake?bankClearance(p.x,p.y):10
      const rowFlow:number[][]=[]
      downstream+=Math.hypot((p.x-prior.x)*lonScale,p.y-prior.y)*rad
      prior.copy(p)
      const spill=ease(t,.077,.11)-ease(t,.19,.228)+ease(t,.592,.626)-ease(t,.684,.716)
      const row=bands.map((b,j)=>{
        const near = t>.76 ? b<0 : b>0
        const offset=(near?Math.min(clearance,w):w)*b*(1+(rng()-.5)*.11)
        const v=at(p.x+offset*normal.x/lonScale,p.y+offset*normal.y)
        const edge=j===0||j===bands.length-1
        const level=lake?-.056:waterLevel(t)
        const height=water?(edge?ground(v)+.001:level+.007):ground(v)+.0058
        v.multiplyScalar(1+height)
        if(water){
          const fade=1-ease(Math.abs(b),.66,.983)
          // Current follows arc length around bends. Wind on the wider lake
          // travels in one direction, even as the shore curves round it.
          rowFlow.push(lake?[(v.x*.951+v.z*.309),-v.y,0,fade]:[offset*rad,downstream,1+spill,fade])
        }
        return v
      })
      if(i)for(let k=0;k<row.length-1;k++){
        tri(prev[k],row[k],row[k+1],tones[k],.95+.1*rng())
        tri(prev[k],row[k+1],prev[k+1],tones[k],.95+.1*rng())
        if(water)flow.push(...previousFlow[k],...rowFlow[k],...rowFlow[k+1],
          ...previousFlow[k],...rowFlow[k+1],...previousFlow[k+1])
      }
      prev=row
      previousFlow=rowFlow
    }
  }
  yield* ribbon(riverCourse,3.95,true)
  yield* ribbon(lakeCourse,3.85,true,true)
  yield* ribbon(approach,1.54)
  yield* ribbon(cottagePath,1.9)
  yield* ribbon([[-42,-13],[-50,-18],[-62,-15],[-73,-7]],1.54)
  yield* ribbon([[41,-29],[49,-32],[61,-34]],1.35)
  yield* ribbon([[-64,25],[-75,24],[-83,30],[-94,32],[-101,23],[-97,14],[-90,3]],1.04)
  yield* ribbon([[-113,2],[-121,0],[-124,-7],[-133,-14]],.97)
  yield* ribbon([[-132,-19],[-148,-2],[-157,13],[-155,25],[-159,37],[-152,49],[-160,55]],1.25)
  yield* ribbon([[87,32],[92,25],[91,14],[98,9]],1.2)
  yield* ribbon([[31,13],[36,9],[45,6],[51,2],[56,0]],1.2)
  // Scattered stone treads appear in the worn part of a steep trail.
  // Sink each lower lip into the slope and leave a broken edge of grass.
  yield
  const pavingFacet=new T.IcosahedronGeometry(.5,0)
  const paving=(points:Point[],count:number,span:number)=>{
    const trail=new T.CatmullRomCurve3(points.map(([x,y])=>new T.Vector3(x,y,0)))
    const a=new T.Vector3(),v=new T.Vector3()
    for(let i=1;i<count;i++){
      const t=i/count
      trail.getPoint(t,a);trail.getTangent(t,v)
      if(i%11===7||i%11===8)continue
      const x=a.x+.31*Math.sin(i*9),y=a.y+.2*Math.cos(i*7)
      if(points===cottagePath&&Math.abs(x+36.3)<2.5)continue
      const yaw=Math.atan2(v.y,v.x*Math.cos(y*rad))/rad-90
      const stone=anchor(scenery,x,y,yaw+Math.sin(i)*7,points===cottagePath?.002:.007)
      const w=span*(.72+.2*Math.sin(i*1.73))
      const face=ball(stone,[0xb49268,0xac8c63,0xcfac7e,0xb09777][i%4],0,-.004,0,w,.018,.036)
      face.geometry=pavingFacet
      if(i%3===0)ball(stone,0x9c854c,.54*span,-.003,.009,.019,.016,.024)
    }
  }
  paving([[-119,0],[-124,-7],[-130,-12]],8,.055)
  paving([[-140,-15],[-148,-2],[-157,13],[-155,25],[-159,37],[-152,49]],28,.051)
  paving([[-65,25],[-75,24],[-83,30],[-94,32]],16,.05)
  paving(cottagePath,14,.063)
  paving(approach,13,.05)
  yield
  const ribbons = new T.BufferGeometry()
  ribbons.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  ribbons.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  ribbons.computeVertexNormals()
  // Dry trails retain zero coverage in the shared mesh.
  const waterFlow=new Float32Array(pos.length/3*4)
  waterFlow.set(flow)
  ribbons.setAttribute('waterFlow',new T.BufferAttribute(waterFlow,4))
  const paths=new T.Mesh(ribbons,new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}))
  paths.name='River, lake and trails'
  world.add(paths)

  yield
  // Each tread follows the same arch that the makers walk.
  seed=1485755129 // Path changes should never reshuffle the foliage.
  const deck=group(scenery)
  const arch=(t:number)=>anchor(deck,-17-6*t,18+10*t,119,.008+.043*Math.sin(Math.PI*t))
  const plankAngle=(t:number)=>Math.atan(.67*Math.cos(t*Math.PI))
  for(let i=0;i<11;i++){
    const t=(i+.5)/11
    const a=arch(t)
    a.rotateZ(plankAngle(t))
    box(a,[0xb1713e,0xc1894e,0xae6636][i%3],0,-.005,0,.017/Math.cos(plankAngle(t)),.011,.125+rng()*.006)
    for(const side of [-1,1]){
      box(a,0x69402c,0,-.017,side*.048,.023/Math.cos(plankAngle(t)),.018,.016)
      // Each approach comes in from the side. Stop the rail before the turn.
      if(i<3||i>7) continue
      box(a,0xb47c48,0,.038,side*.058,.023/Math.cos(plankAngle(t)),.009,.009)
    }
  }
  for(const t of [.32,.68]){
    const a=arch(t)
    for(const side of [-1,1]){
      box(a,0x754028,0,.021,side*.058,.012,.062,.012)
      box(a,0xe0b06c,0,.053,side*.058,.014,.006,.014)
    }
  }
  // One translucent mesh follows the local curvature and fades at the edges.
  const shadePos:number[]=[], shadeRGBA:number[]=[], shadeIndices:number[]=[]
  function shade(lon:number,lat:number,rx:number,rz:number,x:number,z:number,alpha:number,rise=.0017) {
    const n=at(lon,lat), east=at(lon+90,0), south=at(lon,lat-90)
    const start=shadePos.length/3, sides=14
    for(let i=0;i<4;i++){
      const radius=[0,.36,.71,1][i]
      const opacity=alpha*[1,.81,.39,0][i]
      for(let j=0;j<sides;j++){
        const a=2*Math.PI*j/sides
        const v=n.clone().addScaledVector(east,x+rx*radius*Math.cos(a)).addScaledVector(south,z+rz*radius*Math.sin(a)).normalize()
        v.multiplyScalar(1+ground(v)+rise)
        shadePos.push(v.x,v.y,v.z)
        shadeRGBA.push(.02,.016,.028,opacity)
        if(i){
          const q=start+i*sides+j,r=start+i*sides+((j+1)%sides)
          shadeIndices.push(q-sides,r,q)
          if(i>1) shadeIndices.push(q-sides,r-sides,r)
        }
      }
    }
  }
  shade(-20,23,.145,.119,.022,.008,.72,.0075)
  shade(-20,23,.112,.09,.005,.005,.57,.0078)
  const prop=(x:number,y:number)=>anchor(scenery,x,y)
  const smallFacet=new T.IcosahedronGeometry(.5,0)
  function tree(lon:number,lat:number,scale:number,palette=0){
    const a=windsweptTree(prop(lon,lat),palette,lon+lat)
    a.scale.setScalar(scale)
    a.rotateY(1.6*(rng()-.5))
    a.scale.y*=.82+.31*rng()
    shade(lon,lat,.178*scale,.104*scale,-.012*scale,.027*scale,.43)
    shade(lon,lat,.079*scale,.053*scale,.005*scale,.004*scale,.56)
  }
  for(const [x,y,s,k] of [
    [-33,48,.84,0],[-44,45,1.15,1],[-49,40,.63,0],[35,43,.98,0],[44,39,.63,2],
    [16,-7,.67,0],[13,-13,.45,1],[-50,3,.77,1],[-45,6,.48,0],
    [22,-40,.66,0],[27,-43,.46,1],[-52,-32,1,1],[-61,-34,.59,0],
    [70,12,.78,0],[64,17,.66,2],[91,-37,.69,1],
    [-76,47,1.14,1],[-73,39,.72,1],[-119,38,1.03,1],[-125,44,.64,0],
    [-112,-16,1.01,2],[-107,-19,.69,0],[-146,6,.68,1],
    [158,5,.8,0],[154,11,.5,1],[122,26,.64,0],
  ]){
    yield
    tree(x,y,s,k)
  }

  // Weathered slabs share a sloping bedding plane. The individual fracture lines,
  // heights and lichen caps change from one outcrop to the next.
  function slab(a:T.Group,x:number,z:number,w:number,h:number,d:number,moss:boolean){
    const base=group(a,x,0,z)
    base.rotateY((rng()-.5)*.51)
    const points=[[-1,-.03],[-.65,-.79],[.23,-1],[.96,-.42],[.79,.49],[.19,.88],[-.78,.65]]
    const pos:number[]=[], col:number[]=[]
    const tone=new T.Color()
    const colors=moss?[0x706151,0x8d7f69,0x837762,0x84934a]:[0x726556,0x978573,0x8c7c6f,0xbaad91]
    function face(u:T.Vector3,v:T.Vector3,w:T.Vector3,k:number){
      tone.setHex(colors[k]).multiplyScalar(.86+.22*rng())
      for(const q of [u,v,w]){pos.push(q.x,q.y,q.z);col.push(tone.r,tone.g,tone.b)}
    }
    const slope=.21+rng()*.16
    const bands=points.map(([x,z])=>{
      const y=.78-x*slope-.12*z+.1*rng(), X=x*w*(.83+.3*rng()), Z=z*d*(.86+.25*rng())
      return [new T.Vector3(X,-.044,Z),new T.Vector3(X*.99,y*h*.49,Z),
        new T.Vector3(X*.94,y*h*.62,Z*.96),new T.Vector3(X*.8-h*.18,y*h,Z*.83)]
    })
    for(let i=0;i<points.length;i++){
      const left=bands[i], right=bands[(i+1)%points.length]
      for(let j=0;j<3;j++){
        face(left[j],right[j+1],right[j],j)
        face(left[j],left[j+1],right[j+1],j)
      }
      face(new T.Vector3(-.14*h,.84*h,0),right[3],left[3],3)
    }
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
    geo.setAttribute('color',new T.Float32BufferAttribute(col,3))
    geo.computeVertexNormals()
    base.add(new T.Mesh(geo,new T.MeshLambertMaterial({vertexColors:true,flatShading:true})))
  }
  function stones(x:number,y:number,s:number){
    const a=prop(x,y)
    a.scale.setScalar(s)
    a.rotateY(2.2*(rng()-.5))
    shade(x,y,.132*s,.079*s,.008*s,.011*s,.48,.0028)
    const height=.032+.034*rng()
    slab(a,-.009,0,.068,height,.048,rng()>.44)
    if(s>.72 || rng()>.48) slab(a,.057,.006,.034,height*.6,.037,false)
    if(s>.92) slab(a,-.027,.049,.043,height*.41,.029,true)
  }
  for(const [x,y,s] of [[21,66,1.48],[41,66,.75],[-57,63,1.12],[-131,68,1.27],[133,58,1.31],
    [-29,13,.65],[-27,15,.31],[-6,34,.45],[3,9,.53],[0,2,.29],[-32,-22,.39],
    [-2,-51,.91],[81,-50,.88],[-113,-43,1.32],[172,-43,.97],
    [45,20,1.22],[39,16,.65],[-40,9,.83],[-89,-24,.72],[94,1,.99],[135,7,.58],
    [-129,44,.53],[-149,31,.72],[-145,30,.31],[68,-25,.67],[-35,-35,.6],
  ]){
    yield
    stones(x,y,s)
  }
  // Low splinters of the same stone hold the soil on the steep side of the water.
  for(const [x,y,turn] of [[-5,32,.43],[9,25,-.48],[10,23.8,.22],[-15,26.5,.44],[-11,33,.37],[-12,31,.11],[-26,18,.73],[.8,11,.96],[-15,-1,-.7],[-2,-8,-.72],[-30,-26,-.95]]){
    yield
    const shelf=prop(x,y)
    shelf.rotateY(turn)
    shade(x,y,.095,.044,.008,.003,.34,.0055)
    slab(shelf,-.025,0,.041,.027,.023,true)
    slab(shelf,.031,.009,.022,.017,.024,false)
  }
  seed=46554429 // Keep the original scattering of meadow flowers.
  // Group blades into small clumps. Many lone strokes would obscure the figures.
  for(const [lon,lat] of [[-25,10],[8,14],[-36,4],[-39,9],[15,39],[3,-12],[24,-28],[-38,-29],
    [37,31],[56,7],[-27,50],[-5,58],[71,-26],[98,22],[160,-11],[-168,-10],[-147,29],
    [-120,28],[-81,16],[-116,-28],[-62,-23],[-99,-4],[7,-33],[29,6],[-13,33],[-44,-4],[20,-17],[28,-25],[43,-24],[53,-15],[44,1],[34,2],
    [-1,18],[0,-3],[-8,-9],[-16,-16],[-16,7],[-31,-29],[0,-24],[-3,-41]]){
    yield
    const flower = rng()>.48
    for(let i=0;i<6;i++) {
      const a=prop(lon+(rng()-.5)*8,lat+(rng()-.5)*4)
      a.scale.setScalar(.6+rng()*.52)
      for(const j of [-1,1]){
        box(a,j===1?0xc0b249:0x779136,j*.008,.009,0,.007,.024+.021*rng(),.006).rotateZ(.17-j*.44)
      }
      if(flower&&i%2===0) ball(a,0xffdb79,-.009,.029,0,.016,.013,.013).geometry=smallFacet
    }
  }
  for(const [lon,lat] of [[-10,-32],[-26,-29]]){
    const lily=anchor(scenery,lon,lat,0,.007)
    for(const [x,z,r] of [[0,0,.062],[.036,-.018,.038],[-.044,.021,.046]]){
      cyl(lily,0x719348,x,0,z,r,.002,r*.9)
    }
    if(lon===-10) {
      for(let i=0;i<5;i++){
        ball(lily,0xffecc5,.008*Math.sin(i*1.257),.006,.008*Math.cos(i*1.257),.015,.018,.012).geometry=smallFacet
      }
      ball(lily,0xe9a64a,0,.012,0,.012,.009,.012).geometry=smallFacet
    }
  }
  // Pale seed heads on the darker side of the ridge. Keep pockets of uninterrupted heath.
  for(const [lon,lat] of [
    [-171,25],[-151,19],[-162,1],[-178,-11],[156,-4],[130,11],[110,7],
    [-120,6],[-119,12],[-136,21],[-105,21],[-88,4],[-80,23],[-114,34],
    [-162,-22],[-144,-29],[-121,-23],[-93,-11],[-72,-30],
  ]) {
    yield
    const patch=prop(lon,lat)
    patch.rotateY((rng()-.5)*1.5)
    shade(lon,lat,.105,.061,0,.002,.21)
    for(let i=0;i<6;i++) {
      const x=(rng()-.5)*.167, z=(rng()-.5)*.074
      const h=.025+rng()*.048
      const blade=box(patch,i%2?0xa9aa5a:0x859d57,x,h*.36,z,.009,h,.007)
      blade.rotateZ(-.22-.21*rng())
      box(patch,0x74884a,x-.01,h*.21,z,.011,h*.86,.009).rotateZ(.45)
      if(i%2===0) {
        const bloom=ball(patch,0xead595,x+.19*h,h*.83,z,.017,.032,.013)
        bloom.geometry=smallFacet
        bloom.rotateZ(-.47)
      }
    }
  }
  for(const [x,y,size] of [[-126,23,1.3],[-120,22,.86],[-116,18,.49],[-112,18,.7],
    [-132,19,.49],[-167,-16,1.12],[-173,-15,.6],[-174,-13,.34],[-75,13,.79],[-77,12,.51]]) {
    yield
    stones(x,y,size)
    const moss=prop(x,y)
    for(const dir of [-1,1]) {
      const clump=ball(moss,dir<0?0x607a42:0x93a044,dir*.045*size,.004,.046*size,.091*size,.052*size,.068*size)
      clump.geometry=smallFacet
    }
  }
  const shadeMesh=new T.BufferGeometry()
  shadeMesh.setAttribute('position',new T.Float32BufferAttribute(shadePos,3))
  shadeMesh.setAttribute('color',new T.Float32BufferAttribute(shadeRGBA,4))
  shadeMesh.setIndex(shadeIndices)
  world.add(new T.Mesh(shadeMesh,new T.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false})))
  // The keeper walks down from a saddle to the glass bell. A few old
  // paired impressions remain where the wind has missed the slope.
  for(let i=0;i<18;i++){
    const t=i/17
    const a=prop(105+t*22+3.4*Math.sin(t*5.2),16-22*t)
    a.rotateY(-.74+.55*t)
    const s=i%2?1:-1
    const w=.009+.006*t
    ball(a,0xbe9355,w*s,.001,0,w,.003,w*1.41)
    ball(a,0xf7cf8e,w*s,.002,.006,w*.72,.002,w*.65)
  }
  yield
  yield* bakeScenery(scenery)
  yield
  return buildCurrent(world,paths)
}
