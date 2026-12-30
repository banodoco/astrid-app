import {T,G,V,world,district,grid,box,ball,cone,rod,ring,beam,rock,wood,bark,ivory,grain,brass,lamp,glow,light,moving,sin,cos,TAU,pick} from './kit.js'
import {hearth} from './hearth.js'
import {daylight} from './flow.js'

function hobbitHole(g){
 const h=G(g,0,-.029,-.62,0)
 h.name='hobbit-hole'
 district(77123,()=>{
  // Rounded earth/sod-covered brow tucked snugly into the rising rear rock slope,
  // sitting cleanly behind the recessed round door, stone arch & porthole window.
  ball(h,0x6d7f4e,0,.31,-.40,.88,.58,.52)
  for(const [x,y,z,w,ht,d,c] of [
   [-.58,.26,-.34,.40,.42,.36,0x637544],
   [.60,.24,-.32,.40,.40,.34,0x687b4a],
   [0,.66,-.42,.72,.28,.40,0x5f7141],
   [-.32,.60,-.34,.36,.22,.30,0x778952],
   [.34,.58,-.34,.34,.21,.30,0x72844d],
   [-.18,.78,-.46,.38,.18,.26,0x6d7f4e],
   [.22,.76,-.44,.34,.17,.24,0x627342]
  ])rock(h,c,x,y,z,w,ht,d,true)
  // Turf edge tufts & tiny wildflowers along the grassy eaves.
  for(const [x,y,z] of [[-.68,.50,-.16],[-.44,.70,-.22],[.16,.76,-.28],[.46,.66,-.18],[.68,.48,-.12]]){
   rock(h,pick([0x7c8e56,0x657845,0x85985c]),x,y,z,.14,.055,.12)
  }
  for(const [x,y,z,col] of [[-.48,.71,-.16,0xffcf5a],[.14,.79,-.22,0xfff2d2],[.48,.68,-.12,0xf07f52]]){
   ball(h,col,x,y,z,.024,.022,.024)
  }

  // Stone retaining boulders flanking the recessed timber entrance.
  for(const s of [-1,1]){
   for(const [ox,oy,oz,w,ht,d] of [
    [.46,.11,.24,.15,.15,.16],[.58,.13,.16,.16,.18,.18],
    [.72,.12,.04,.18,.17,.20],[.84,.11,-.12,.20,.16,.22],
    [.62,.31,.04,.14,.14,.15],[.76,.28,-.10,.17,.15,.17]
   ]){
    rock(h,pick([0x8f7e6d,0x7d6c5c,0x9c8f7e,0x867565]),s*ox,oy,oz,w,ht,d)
   }
  }
  // Curved stone doorstep slab resting flush on the camp deck, clear of the campfire ring.
  cone(h,0x9c8f7e,0,.016,.30,.32,.35,.032,14)
  cone(h,0x857666,0,.008,.30,.36,.38,.016,14)

  // Recessed warm-timber entrance surround extending cleanly back into the sod mound.
  const doorY=.34,doorR=.305,doorZ=.235
  const frame=cone(h,0x4c2f1d,0,doorY,doorZ-.065,doorR+.045,doorR+.045,.16,24)
  frame.rotation.x=Math.PI*.5

 // Iconic round sage-green timber door (0x4d6b4a) with plank seams, outer bezel ring & hinge straps.
 const door=cone(h,0x4d6b4a,0,doorY,doorZ,doorR,doorR,.042,26)
 door.rotation.x=Math.PI*.5
 const bezel=ring(h,0x344c32,0,doorY,doorZ+.020,doorR-.007,.013)
 bezel.scale.z=.9
 for(let i=-2;i<=2;i++){
  const px=i*.105
  const chord=Math.sqrt(Math.max(0,doorR*doorR-px*px))*1.88
  box(h,i%2?0x456242:0x557551,px,doorY,doorZ+.018,.094,chord,.012)
  if(i<2){
   const sx=px+.0525
   const sc=Math.sqrt(Math.max(0,doorR*doorR-sx*sx))*1.92
   box(h,0x334a31,sx,doorY,doorZ+.023,.009,sc,.008)
  }
 }
 // Forged dark-iron strap hinges with brass nailhead rivets on the left edge of the door.
 for(const hy of [doorY-.11,doorY+.11]){
  box(h,0x3a2e28,-.19,hy,doorZ+.027,.15,.025,.010)
  for(const rx of [-.14,-.19,-.24])ball(h,0xd9a84e,rx,hy,doorZ+.033,.0075)
 }
 // Gleaming brass center doorknob (0xd9a84e) with turned escutcheon collar & keyhole dot.
 const knobMat=new T.MeshPhongMaterial({color:0xd9a84e,emissive:0x422a08,emissiveIntensity:.26,shininess:135,specular:0xfff4cc})
 const plate=new T.Mesh(new T.CylinderGeometry(.034,.038,.012,18),knobMat)
 plate.rotation.x=Math.PI*.5;plate.position.set(0,doorY,doorZ+.027);h.add(plate)
 const keyhole=box(h,0x1f1916,0,doorY-.017,doorZ+.034,.008,.014,.004)
 keyhole.name='hobbit-keyhole'
 const knobStem=new T.Mesh(new T.CylinderGeometry(.014,.017,.026,12),knobMat)
 knobStem.rotation.x=Math.PI*.5;knobStem.position.set(0,doorY,doorZ+.039);h.add(knobStem)
 const knob=new T.Mesh(new T.SphereGeometry(.033,18,14),knobMat)
 knob.name='hobbit-doorknob';knob.position.set(0,doorY,doorZ+.056);h.add(knob)

 // Curved stone arch voussoirs (0x9c8f7e) with proud carved keystone framing the round sage door.
 const archN=13
 for(let i=0;i<archN;i++){
  const a=-Math.PI*.12+i*(Math.PI*1.24/(archN-1))
  const ar=doorR+.062
  const vx=ar*cos(a),vy=doorY+ar*sin(a)
  if(vy<.035)continue
  const isKey=i===Math.floor(archN/2)
  const stoneBlock=box(h,isKey?0xb2a390:i%2?0x9c8f7e:0x8c7d6c,vx,vy,doorZ+(isKey?.015:.005),isKey?.108:.092,isKey?.082:.068,isKey?.156:.144)
  stoneBlock.rotation.z=a
 }
 // Tiny mossy shoulder cushions tucked along the upper stone arch.
 for(const [mx,my,mz] of [[-.26,.61,.26],[.24,.63,.25],[.35,.49,.26]]){
  rock(h,pick([0x6b7e48,0x7c9054]),mx,my,mz,.058,.026,.048)
 }
 // Mini forged-iron lantern hook & cozy storm lantern beside the left arch cheek.
 rod(h,0x3a2e28,[-.455,.49,.20],[-.455,.49,.35],.009,.009,6)
 rod(h,0x3a2e28,[-.455,.49,.35],[-.455,.442,.35],.006,.006,6)
 lamp(h,-.455,.375,.35,.36)
  // Cozy round mullioned porthole window on the right sod cheek.
  const win=G(h,.56,.36,.165,.36)
  win.name='hobbit-window'
  const wTunnel=cone(win,0x4c2f1d,0,0,-.09,.126,.136,.18,20)
  wTunnel.rotation.x=Math.PI*.5
  const wTrim=ring(win,0x9c8f7e,0,0,0,.135,.030)
  wTrim.scale.z=1.15
  const wFrame=ring(win,0x4c2f1d,0,0,.018,.112,.015)
  wFrame.scale.z=.9
  const paneMat=new T.MeshBasicMaterial({color:0xffb854})
  const pane=new T.Mesh(new T.CircleGeometry(.108,20),paneMat)
  pane.position.z=.012;win.add(pane)
  // Cross mullions in dark bark.
 box(win,bark,0,0,.022,.226,.019,.013)
 box(win,bark,0,0,.022,.019,.226,.013)
 // Wooden window sill box with three tiny cheerful marigold & cream blooms.
 box(win,0x8e7e6e,0,-.132,.034,.21,.036,.082)
 box(win,0x5a3a24,0,-.108,.044,.16,.024,.052)
 for(const [fx,col] of [[-.048,0xe87d3a],[0,0xffcf5a],[.048,0xfff2d2]]){
  ball(win,0x557538,fx,-.091,.046,.018,.012,.018)
  ball(win,col,fx,-.079,.052,.016,.014,.016)
 }
 const winGlow=glow(win,0,0,.045,.03,.62)
 const winLight=light(win,0,0,.14,.44,1.22)
  moving(win,t=>{
   const night=1-daylight.value
   const flick=.94+.06*sin(t*2.7)
   paneMat.color.setRGB(.98*flick+.02,(.66+.14*night)*flick,(.25+.11*night)*flick)
   winGlow.scale.setScalar(.024+.012*night)
   winLight.powerFactor=(.42+1.05*night)*flick
  })

// Terracotta chimney pot tucked snugly into the left sod shoulder with stone collar,
// recessed soot-lined flue, and 6 soft billowing woodsmoke wisps.
const chim=G(h,-.34,.76,-.30)
chim.name='hobbit-chimney'
// Weathered stone flashing collar grounding the pot cleanly into the turf mound.
cone(chim,0x8c7d6c,0,.07,0,.096,.116,.10,10)
// Terracotta shaft, neck band & flared crown rim standing cleanly above the sod.
cone(chim,0xb65836,0,.155,0,.064,.082,.23,12)
cone(chim,0xa24c2e,0,.235,0,.076,.072,.022,12)
cone(chim,0x9e492b,0,.275,0,.084,.075,.042,12)
ring(chim,0xb65836,0,.295,0,.069,.016).rotation.x=Math.PI*.5
// Recessed soot-dark flue interior with a faint warm hearth glow nestled inside.
cone(chim,0x2a1f1c,0,.298,0,.056,.056,.008,12)
const flueGlow=new T.Mesh(new T.CircleGeometry(.032,12),new T.MeshBasicMaterial({color:0xd9732c,transparent:true,opacity:.38}))
flueGlow.rotation.x=-Math.PI*.5;flueGlow.position.y=.303;chim.add(flueGlow)
// Soft warm-ivory to pale-grey organic smoke puff clusters (zero crisp rings).
const smokeWarm=new T.Color(0xf2ebe0),smokeCool=new T.Color(0xdcd6ce)
const puffCount=6
const lobeLayouts=[
 [[0,0,0,.052,.044,.048],[.034,.016,.014,.041,.037,.040],[-.028,-.010,.022,.038,.034,.037]],
 [[0,0,0,.050,.045,.050],[-.032,.018,-.014,.042,.036,.039],[.026,.008,-.024,.039,.035,.038]],
 [[0,0,0,.054,.043,.049],[.024,.020,-.022,.040,.037,.038],[-.032,.004,.018,.041,.035,.039]]
]
const puffs=Array.from({length:puffCount},(_,i)=>{
 const g=G(chim,0,.315,0)
 g.name='chimney-smoke-'+i
 g.userData.live=true
 const mat=new T.MeshLambertMaterial({color:smokeWarm.clone(),transparent:true,opacity:0,depthWrite:false})
 for(const [lx,ly,lz,sx,sy,sz] of lobeLayouts[i%lobeLayouts.length]){
  const lobe=ball(g,0xf2ebe0,lx,ly,lz,sx,sy,sz)
  lobe.material=mat
  lobe.castShadow=false
  lobe.receiveShadow=false
 }
 return {g,mat}
})
moving(chim,t=>{
 for(let i=0;i<puffs.length;i++){
  const cy=(t*.19+i/puffCount)%1
  const {g,mat}=puffs[i]
  const fadeIn=Math.min(1,cy/.18)
  const tail=Math.max(0,1-Math.max(0,(cy-.18)/.82))
  mat.opacity=.38*sin(fadeIn*Math.PI*.5)*tail*tail
  mat.color.lerpColors(smokeWarm,smokeCool,cy)
  g.position.set(
   -.24*cy*cy+.032*sin(t*1.15+i*2.1),
   .315+cy*.76,
   .10*cy+.028*cos(t*.95+i*1.7)
  )
  const sc=.58+cy*1.38
  g.scale.set(sc*.96,sc*.86,sc*1.04)
  g.rotation.set(.18*sin(t*.7+i),t*.22+i*1.05,.20*cos(t*.65+i*1.3))
 }
})
})
}
function stump(g,x,z){
 const stool=G(g,x,-.029,z)
 stool.name='camp-seat'
 cone(stool,0x643821,0,.021,0,.319,.327,.042,17)
 cone(stool,0xc5894c,0,.046,0,.313,.312,.014,17)
 for(let i=0;i<3;i++)ring(stool,0x985835,0,.054,0,.166+.057*i,.006).rotation.x=Math.PI*.5
 for(let k=0;k<16;k++){
  const a=k*TAU/16
  rod(stool,k%2?bark:0x724125,[.319*cos(a),0,.319*sin(a)],[.312*cos(a),.049,.312*sin(a)],.013)
 }
}
export function camp(mink){
 const g=G(world,-2.601,.002,-4.173,3.312)
 g.name='campsite'
 // Leave a gap for the bridge at the front left corner.
 for(let i=0;i<18;i++){
  const x=(i-8.5)*.15,front=i<5?.724:.881,back=-.852
  box(g,pick([0xa56335,0x895030,wood,0x994d30]),x,-.069,(front+back)*.5,.146,.08,front-back)
  for(const z of [back+.064,front-.064])cone(g,bark,x,-.027,z,.011,.011,.005)
 }
 for(let z of [-.691,.213,.663])box(g,bark,0,-.157,z,2.648,.113,.102)
 for(let x of [-1.231,-.569,.329]){
  box(g,0x63341e,x,-.196,.169,.107,.129,1.09)
  beam(g,wood,[x,-.214,.593],[x,-.856,.016],.102)
 }
 for(let j=-2;j<=2;j++){
  const x=-1.311+.318*(j+2)
  rock(g,pick([0x80634e,0x735746,0x997558]),x,-.418,.118,.322,.305,.279)
 }
 hobbitHole(g)
 stump(g,-.798,.261);stump(g,.798,.328)
mink(g,-.798,.009,.261,1.324,1.012,'camp',null,'orange')
mink(g,.798,.01,.328,-1.438,.975,'camp',null,'orange')
 hearth(g)
}
