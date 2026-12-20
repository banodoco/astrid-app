import {T,V,G,rock,rand,pick,district,mix,sin,cos} from './kit.js'
import {stoneBlock} from './approach.js'
import {hanging} from './undergrowth.js'

// The cave landing turns into a shallow shelf instead of protruding
// straight out into space. Each joint shares the previous stone's edge.
const cross=[
 [[-.424,.601],[.379,.601]],
 [[-.338,.806],[.391,.741]],
 [[-.202,.993],[.435,.787]],
 [[.047,1.102],[.501,.822]],
 [[.313,1.144],[.584,.837]]
]
const umber=[0x77553c,0x6a4932,0x895c3d,0x8c6047,0x705343]
const tiles=[0xb08668,0xcb9c73,0xaf8362,0xad7350,0xb4845f]
function slabs(p){
 for(let i=0;i<cross.length-1;i++){
  const y=-.013-.087*i
  const [l,r]=cross[i],[a,b]=cross[i+1]
  const at=(a,b,f)=>[mix(a[0],b[0],f),mix(a[1],b[1],f)]
  const split=[0,.41+.057*sin(i*4),1]
  for(let j=0;j<2;j++){
   const from=split[j]+.013,to=split[j+1]-.009
   const corners=[at(l,r,from),at(a,b,from),at(a,b,to),at(l,r,to)]
   const center=corners.reduce((v,[x,z])=>v.add(V(.25*x,0,.25*z)),V())
   const ring=(h,t)=>corners.map(([x,z])=>[mix(x,center.x,t),h,mix(z,center.z,t)])
   const tile=stoneBlock(p,tiles[(i*2+j)%5],ring(y-.204,.016),ring(y-.024,0),ring(y,.148))
   tile.name='mine-step'
  }
 }
}
function ledge(p){
 const base=G(p)
 base.name='outer-seam'
 // A single tapering foundation. The lowest courses recede into the
 // hemisphere and the loose rocks at the sides vary the outline.
 for(const [y,z,w,h,d] of [
  [-.307,.109,1.154,.227,.739],[-.528,.153,1.206,.266,.758],
  [-.789,-.064,1.052,.319,.769],[-1.021,-.337,1.021,.329,.646],
  [-1.302,-.648,.91,.32,.672],[-1.617,-.944,.777,.28,.584]
 ]){
  const m=rock(base,pick(umber),.004,y,z,w,h,d,true)
  m.rotation.set(.04,.04,.034)
 }
 for(const [x,y,z,w,h,d] of [
  [-.353,-.234,.603,.422,.166,.236],[.096,-.468,.819,.514,.187,.331],
  [.455,-.513,.813,.444,.187,.311],[.599,-.365,.591,.454,.18,.327],
  [-.671,-.312,.404,.477,.222,.41],[-.813,-.58,.401,.344,.334,.393],
  [.786,-.563,.377,.442,.316,.374],[.385,-.69,.577,.478,.25,.305],
  [-.287,-.644,.51,.538,.239,.259],[-.241,-.934,.246,.511,.217,.29]
 ]){
  const r=rock(base,pick(umber),x,y,z,w,h,d)
  r.rotation.set(.08,rand(-.28,.28),rand(-.074,.074))
 }
 // Flat stones and ground cover on both sides of the path.
 for(let side of [-1,1]){
  for(let i=0;i<15;i++){
   const a=i*2.4,s=rand(.046,.135)
   const x=(.755+.141*cos(a))*side
   const y=side<0?-.081-.126*i/14:-.127-.127*i/14
   const z=.633+.164*sin(a)
   rock(p,pick(umber),x,y,z,s,s*.935,s*1.28)
   if(i%4===0)rock(p,pick([0x79833a,0x7d8c35,0x6b712d]),x,y+s*.694,z+.018,s,.048,s)
  }
 }
 hanging(p,.753,-.246,.811,.482,.247,.379,3)
 hanging(p,-.623,-.161,.771,-.632,.294,.381,3)
}
export function recess(p){
 district(420759,()=>{
  slabs(p)
  ledge(p)
 })
}