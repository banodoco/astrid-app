import {DataTexture,RGIntegerFormat,UnsignedIntType,ShaderChunk,Vector3} from 'three'

// One RG32UI texel per unit cube. Each word holds four six-bit indices;
// the high byte of R holds the count (9 means overflow, never truncate).
const cells=16*12*16,words=new Uint32Array(2*cells)
const texture=new DataTexture(words,16,12*16,RGIntegerFormat,UnsignedIntType)
const lamps=[],position=new Vector3()
// Keep exact membership even for overflowing cells. Only repack cells in
// the symmetric difference of the previous and current lamp footprints.
const masks=new Uint32Array(cells)
function toggle(cell,bit){
 let mask=masks[cell]^=bit
 let a=0,b=0,n=0
 while(mask&&n<8){
  const index=31-Math.clz32(mask&-mask)
  if(n<4)a|=index<<(6*n)
  else b|=index<<(6*(n-4))
  mask&=mask-1;n++
 }
 words[cell*2]=a|((mask?9:n)<<24)
 words[cell*2+1]=b
}
function patch(lamp,bit){
 const {light,center}=lamp
 light.getWorldPosition(position)
 if(center.equals(position)&&lamp.radius===light.distance)return false
 // Pad the broad phase for float32 world/view roundoff. The shader still
 // applies Three's exact view-space cutoff, including infinite reach.
 const r=light.distance>0?light.distance+.0001:Infinity
 const x=position.x+8,y=position.y+6,z=position.z+8
 const x0=Math.max(0,Math.floor(x-r)),x1=Math.min(15,Math.floor(x+r))
 const y0=Math.max(0,Math.floor(y-r)),y1=Math.min(11,Math.floor(y+r))
 const z0=Math.max(0,Math.floor(z-r)),z1=Math.min(15,Math.floor(z+r))
 let changed=false
 for(let k=Math.min(z0,lamp.z0);k<=Math.max(z1,lamp.z1);k++){
  const dz=Math.max(0,k-z,z-k-1)
  for(let j=Math.min(y0,lamp.y0);j<=Math.max(y1,lamp.y1);j++){
   const dy=Math.max(0,j-y,y-j-1),limit=r*r-dz*dz-dy*dy
   for(let i=Math.min(x0,lamp.x0);i<=Math.max(x1,lamp.x1);i++){
    const dx=Math.max(0,i-x,x-i-1),cell=i+16*(j+12*k)
    if((dx*dx<=limit)===!!(masks[cell]&bit))continue
    toggle(cell,bit);changed=true
   }
  }
 }
 center.copy(position);lamp.radius=light.distance
 lamp.x0=x0;lamp.x1=x1;lamp.y0=y0;lamp.y1=y1;lamp.z0=z0;lamp.z1=z1
 return changed
}
export function updateLights(){
 let changed=false
 for(let i=0;i<lamps.length;i++)if(patch(lamps[i],1<<i))changed=true
 if(changed)texture.needsUpdate=true
}

const prepared=new WeakSet()
export function prepareMaterials(scene){
 const materials=new Set()
 scene.traverse(o=>{
  if(Array.isArray(o.material))o.material.forEach(m=>materials.add(m))
  else if(o.material)materials.add(o.material)
 })
 for(const m of materials){
  if(prepared.has(m)||(!m.isMeshLambertMaterial&&!m.isMeshPhongMaterial))continue
  prepared.add(m)
  // Preserve each stock, wind and water variant's original program key.
  const compile=m.onBeforeCompile,key=m.customProgramCacheKey()
  m.customProgramCacheKey=()=>key
  m.onBeforeCompile=function(s,renderer){
   compile.call(this,s,renderer)
   if(!s.uniforms.lampCells)localLights(s)
  }
 }
}

// All planet point lights are unshadowed and share the mirror layers.
// Three's stable light sort therefore preserves visible traversal order.
export function prepareLights(scene){
 scene.traverseVisible(light=>{
  if(light.isPointLight)lamps.push({light,center:new Vector3(),
   x0:16,x1:-1,y0:12,y1:-1,z0:16,z1:-1})
 })
 if(lamps.length>32)lamps.length=0 // shader uses the original loop
 updateLights()
 texture.needsUpdate=true
}

const chunk=ShaderChunk.lights_fragment_begin
const start=chunk.indexOf('#pragma unroll_loop_start'),end=chunk.indexOf('#pragma unroll_loop_end',start)+'#pragma unroll_loop_end'.length
const local=chunk.slice(0,start)+`
 vec3 lampWorld=cameraPosition+geometryPosition*mat3(viewMatrix);
 ivec3 cell=ivec3(floor(lampWorld))+ivec3(8,6,8);
 uvec2 list=uvec2(9u<<24u,0u);
 if(all(greaterThanEqual(cell,ivec3(0)))&&all(lessThan(cell,ivec3(16,12,16))))
  list=texelFetch(lampCells,ivec2(cell.x,cell.y+12*cell.z),0).rg;
 int count=int(list.x>>24u);
 bool full=count>8;
 if(full)count=NUM_POINT_LIGHTS;
 for(int slot=0;slot<count;++slot){
  uint packedIds=slot<4?list.x:list.y;
  int id=full?slot:int((packedIds>>uint(6*(slot&3)))&63u);
  pointLight=pointLights[id];
  vec3 toLamp=pointLight.position-geometryPosition;
  if(pointLight.distance<=0.0||dot(toLamp,toLamp)<pointLight.distance*pointLight.distance){
   getPointLightInfo( pointLight, geometryPosition, directLight );
   RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
 }
`+chunk.slice(end)
export function localLights(s){
 // Leave Three's unrolled loop intact for shadow samplers or a scene
 // larger than the CPU bitset. No draws occur until batching is complete.
 if(!s.numPointLights||s.numPointLights>32||s.numPointLightShadows)return
 s.uniforms.lampCells={value:texture}
 s.fragmentShader='uniform highp usampler2D lampCells;\n'+s.fragmentShader.replace('#include <lights_fragment_begin>',local)
}
