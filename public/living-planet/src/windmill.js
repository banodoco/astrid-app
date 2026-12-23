import {T,G,V,world,district,mesh,ball,rod,cone,ring,beam,grid,box,rock,wood,bark,grain,stone,leaves,brass,pick,rand,sin,cos,TAU,hot,moving,light,glow,glows} from './kit.js'
import {H} from './terrain.js'
import {robin} from './flight.js'
import {human} from './folk.js'

const DECK_Y=.14
const DECK_W=2.20,DECK_D=1.50,DECK_ZC=.12 // z in [-0.63, +0.87]
const WING_X=-1.46,WING_W=.70,WING_D=.96,WING_Z=-.04
const WALK_Z=.66,WALK_MIN=-.80,WALK_MAX=.78
const DERRICK_X=-.36,DERRICK_Z=-.04
const CEDAR=0x5c4230,CEDAR_DARK=0x4a3425,CEDAR_MID=0x664935
const PLANK_TONES=[0x735640,0x6a4e39,0x7c5d45,0x624733]
const CLIFF_STONE=[0x6a594d,0x5a4b41,0x7a6556,0x4f433b,0x856e5c]
const BASALT_DEEP=[0x232226,0x2a282c,0x1d1d21,0x312e32]
const BASALT_MID=[0x3c383b,0x464041,0x343134,0x4f4744]
const MOSS_TONES=[0x5f6f2c,0x6d7f34,0x506026,0x7b8d39]
const IRON=0x3b3d42,IRON_DARK=0x2c2e33,IRON_LIGHT=0x50535a

// Monumental cliffside rig perched lower on the rocky cliffside bulge, wedged on top of
// a bold protruding dark basalt oil-rock crag (sightline between cave & stairs at -122°).
const RIG_DEG=-102.5,RIG_R=6.48,RIG_Y=-1.68,RIG_YAW=-105*Math.PI/180,RIG_SCALE=1.08
const FLARE_X=1.22,FLARE_Z=-.16

let flareSurge=0,wind=0

function pennant(){
 const x=3.137,z=-.098,p=G(world,x,H(x,z),z,.486)
 p.name='mill-banner'
 rod(p,bark,[0,-.189,0],[0,2.18,0],.047,.043)
 rod(p,wood,[-.102,2.059,0],[.773,2.059,0],.036)
 cone(p,grain,0,2.19,0,.061,.059,.051)
 ball(p,brass,0,2.255,0,.054)
 for(let h of [2.024,1.999,2.102])cone(p,0xeabaa5,0,h,0,.057,.057,.019)
 for(let i=0;i<4;i++)ring(p,brass,.135+i*.176,2.047,0,.048,.011).rotation.y=Math.PI*.5
 const geo=new T.PlaneGeometry(1,1,12,16)
 const mat=new T.MeshLambertMaterial({color:0xffffff,side:T.DoubleSide})
 // Draw the small cream profile directly in the cloth coordinates.
 mat.onBeforeCompile=s=>{
  s.vertexShader='varying vec2 cloth;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\ncloth=uv;')
  s.fragmentShader=`
   varying vec2 cloth;
   float oval(vec2 p,vec2 c,vec2 radii){
    return length((p-c)/radii)-1.;
   }
   float stroke(vec2 p,vec2 a,vec2 b){
    vec2 d=b-a;
    return length(p-a-d*clamp(dot(p-a,d)/dot(d,d),0.,1.));
   }
   float fill(float d){
    float aa=max(fwidth(d)*.63,.0001);
    return 1.-smoothstep(-aa,aa,d);
   }
  `+s.fragmentShader.replace('#include <color_fragment>',`
   #include <color_fragment>
   vec2 p=(cloth-vec2(.51,.522))*vec2(1.,1.24);
   vec3 cinnabar=vec3(.584,.121,.027);
   float profile=min(oval(p,vec2(-.069,.116),vec2(.189,.155)),oval(p,vec2(-.188,.242),vec2(.066)));
   float nose=stroke(p,vec2(.057,.103),vec2(.254,.054))-.126+.22*max(0.,p.x);
   float neck=stroke(p,vec2(-.098,.116),vec2(-.243,-.264))-.11+.18*p.y;
   float chin=oval(p,vec2(.129,-.234),vec2(.208,.237));
   float mark=fill(max(min(min(profile,nose),neck),-chin));
   float dotEye=fill(length(p-vec2(.008,.16))-.034);
   float dotNose=fill(length(p-vec2(.302,.083))-.039);
   float dotEar=fill(length(p-vec2(-.183,.237))-.032);
   float seam=fill(abs(min(cloth.x,1.-cloth.x)-.048)-.009)+fill(abs(cloth.y-.948)-.008);
   vec3 dye=mix(cinnabar,vec3(1.,.841,.551),mark*(1.-clamp(dotEye+dotNose+dotEar,0.,1.)));
   diffuseColor.rgb=mix(dye,vec3(.958,.489,.184),.61*min(1.,seam));
  `)
 }
 const flag=new T.Mesh(geo,mat)
 flag.name='wind-cloth';flag.castShadow=flag.receiveShadow=true
 p.add(flag)
 const pos=geo.attributes.position,uv=geo.attributes.uv
 moving(flag,t=>{
  const amplitude=.71+flareSurge*.16
  for(let i=0;i<pos.count;i++){
   const u=uv.getX(i),v=1-uv.getY(i)
   const y=v*(.794-.126*(1-Math.abs(2*u-1)))
   const wave=sin(5.4*v-3.1*wind+2.13*u)
   const bend=amplitude*y*(.21+.136*wave)
   pos.setXYZ(i,.108+.576*u+bend*.52,2.009-y+.068*bend+.009*sin(8*u+wind)*v,
    y*amplitude*(.23*wave+.056*cos(7.7*u+wind)))
  }
  pos.needsUpdate=true;geo.computeVertexNormals()
 })
}

// Tidy scenic hilltop lookout left behind on the summit where the derrick used to stand.
function summitLookout(site){
 const sx=site.position.x,sy=site.position.y,sz=site.position.z
 const localY=(lx,lz)=>H(sx+lx,sz+lz)-sy

 // Rustic weathered cedar lookout bench facing outward toward the valley view.
 const bx=-.14,bz=.08,by=localY(bx,bz)
 const bench=G(site,bx,by,bz,-.72)
 bench.name='summit-bench'
 for(const ex of [-.34,.34]){
  // Grounded cedar trestle legs extending gently below the turf so nothing hovers.
  beam(bench,CEDAR_DARK,[ex,-.10,.11],[ex,.27,.09],.052,.056)
  beam(bench,CEDAR_DARK,[ex,-.10,-.11],[ex,.27,-.09],.052,.056)
  beam(bench,CEDAR,[ex,.12,-.12],[ex,.12,.12],.042,.044)
 }
 beam(bench,CEDAR_DARK,[-.34,.11,0],[.34,.11,0],.042,.044)
 for(let i=0;i<3;i++){
  const pz=(i-1)*.095
  box(bench,PLANK_TONES[i%PLANK_TONES.length],0,.29,pz,.88,.044,.082)
  for(const ex of [-.34,.34])ball(bench,IRON_DARK,ex,.314,pz,.009)
 }

 // Gentle arc of flat stepping flagstones leading toward the waving mink pennant.
 const steps=[
  [.40,-.04,.22,.16,.18],
  [.76,-.06,.19,.15,-.22],
  [1.12,-.08,.21,.16,.12],
 ]
 for(const [fx,fz,w,d,rot] of steps){
  const fy=localY(fx,fz)
  const slab=rock(site,pick(stone),fx,fy-.01,fz,w,.042,d,true)
  slab.rotation.y=rot
 }

 // Low mossy hilltop boulders & turf tufts softening the lookout clearing.
 const boulders=[
  [-.68,-.34,.26,.16,.22,true],
  [-.54,-.58,.18,.11,.17,false],
  [.26,-.52,.22,.13,.19,true],
  [.68,.46,.19,.10,.17,false],
  [-.32,.48,.16,.09,.15,false],
 ]
 for(const [rx,rz,w,h,d,mossy] of boulders){
  const ry=localY(rx,rz)
  rock(site,pick(stone),rx,ry+.01,rz,w,h,d,true)
  if(mossy){
   rock(site,pick(MOSS_TONES),rx+rand(-.04,.04),ry+h*.62,rz+rand(-.03,.03),w*.72,.048,d*.68)
  }
 }
}

// Bold, organic protruding dark basalt oil-rock outcrop/crag thrust out of the curved cliff
// shell directly beneath the derrick & wellhead, with fractured oil-seam fissure, glistening
// crude seep, and battered cedar trestle piers anchored deeply into the rock (0 floating toes).
function cliffFoundation(g){
 // Helper to place layered fractured rock wedges angled naturally outward.
 const wedge=(pal,x,y,z,w,h,d,rx=0,ry=0,rz=0,fine=false)=>{
  const m=rock(g,pick(pal),x,y,z,w,h,d,fine)
  m.rotation.set(rx,ry,rz)
  return m
 }

 // 1. Massive deep basalt core anchoring the entire outcrop back into the curved cliff shell
 //    (reaches z = -1.65..-2.05 underneath to stay buried inside the sphere curve from every angle).
 const coreLayers=[
  // [x, y, z, w, h, d, rx, ry, rz]
  [-.34,-.24,-.48,.96,.52,.82,-.08,.12,.04],  // upper shelf directly under wellhead
  [-.36,-.34,.14,.84,.48,.76,-.14,.06,-.03],  // bold protruding nose directly under derrick front
  [-.38,-.66,-.28,.98,.58,.92,-.10,-.08,.05], // thick central basalt belly
  [-.34,-.94,.06,.74,.52,.68,-.18,.11,-.04],  // jutting lower-front crag brow
  [-.36,-1.18,-.62,.92,.62,.98,.08,.04,.02],  // deep mid-keel plunging into planet curve
  [-.38,-1.54,-.98,.78,.60,.96,.16,-.09,.03], // deep lower fang embedded into lower cliff wall
  [-.32,-1.86,-1.32,.58,.52,.82,.22,.05,-.04],// tapered keel toe inside lower shell
 ]
 for(const [x,y,z,w,h,d,rx,ry,rz] of coreLayers){
  wedge(BASALT_DEEP,x,y,z,w,h,d,rx,ry,rz,true)
 }

 // 2. Stratified fractured dark basalt shoulder columns & jutting horizontal rock ledges
 //    framing the front outcrop face so it reads unmistakably like thrust oil-bearing rock.
 const basaltLedges=[
  // Left outcrop flanks (supporting left derrick bent & wing transition)
  [-.96,-.22,-.32,.52,.42,.66,-.06,.24,.08],
  [-.98,-.56,-.04,.46,.40,.58,-.15,-.18,.10],
  [-.92,-.92,-.52,.54,.50,.72,.04,.16,-.06],
  [-1.08,-1.32,-.96,.52,.48,.78,.12,-.12,.05],
  [-.76,-.38,.44,.38,.36,.44,-.18,.28,.08],
  [-.78,-.82,.34,.34,.38,.42,-.12,-.22,-.06],
  [-.68,-1.28,-.22,.40,.46,.48,.06,.18,.04],
  // Right outcrop flanks (supporting walking beam Sampson post, crank & flare shoulder)
  [.32,-.26,-.28,.58,.44,.72,-.08,-.16,-.05],
  [.38,-.58,.12,.52,.40,.62,-.16,.14,-.08],
  [.34,-.96,-.46,.58,.52,.78,.05,-.12,.06],
  [.42,-1.38,-.94,.56,.50,.82,.14,.10,-.04],
  [.08,-.36,.50,.36,.36,.44,-.20,-.24,-.06],
  [.06,-.84,.38,.32,.40,.42,-.14,.20,.05],
  [.82,-.34,-.44,.52,.44,.68,-.04,.18,-.06],
  [.86,-.72,-.22,.46,.42,.62,-.12,-.20,.08],
  [.84,-1.14,-.76,.50,.48,.76,.10,.12,-.05],
  [.92,-1.56,-1.22,.46,.46,.76,.18,-.14,.04],
  // Outer right basalt spur anchoring the gas flare stack
  [FLARE_X,-.22,FLARE_Z-.16,.38,.42,.52,-.06,.20,-.08],
  [FLARE_X,-.58,FLARE_Z-.36,.42,.44,.58,.04,-.18,.05],
  [FLARE_X,-.98,FLARE_Z-.68,.40,.46,.68,.12,.14,-.04],
  [FLARE_X,-1.36,FLARE_Z-1.08,.36,.42,.68,.18,-.10,.06],
 // Outer left wing basalt/slate buttress (under supply barrel & crate)
  [-1.48,-.24,-.26,.48,.42,.62,-.06,-.16,.06],
  [-1.50,-.66,-.58,.52,.48,.74,.05,.18,-.05],
  [-1.46,-1.12,-1.02,.50,.50,.82,.14,-.12,.04],
  [-1.42,-1.52,-1.38,.44,.44,.78,.20,.10,-.06],
  // Bold forward protruding nose ledges visibly jutting beneath the front boardwalk edge
  [-.36,-.14,.64,.52,.22,.36,-.12,.08,.02],
  [-.72,-.22,.56,.34,.24,.30,-.16,.32,.10],
  [.04,-.22,.58,.36,.24,.32,-.14,-.28,-.09],
  [-.34,-.56,.62,.44,.30,.38,-.20,-.06,.04],
  [-.38,-1.04,.38,.36,.32,.36,-.18,.16,-.06],
 ]
 for(const [x,y,z,w,h,d,rx,ry,rz] of basaltLedges){
  wedge(BASALT_MID,x,y,z,w,h,d,rx,ry,rz,true)
 }

 // 3. Warm cliff-slate rear collar stones blending the dark basalt outcrop organically back
 //    into the planet's terracotta-grey cliff shell so it looks born from the escarpment.
 for(let i=0;i<9;i++){
  const rx=-1.68+i*.40
  wedge(CLIFF_STONE,rx,-.08,-.72,.38,.42,.48,rand(-.08,.08),rand(-.2,.2),rand(-.08,.08),true)
  wedge(CLIFF_STONE,rx,-.58,-1.02,.42,.48,.58,rand(-.06,.08),rand(-.25,.25),rand(-.06,.06),true)
  wedge(CLIFF_STONE,rx,-1.16,-1.38,.44,.52,.66,rand(.04,.12),rand(-.2,.2),rand(-.06,.06),true)
  if(i%2===0)rock(g,pick(MOSS_TONES),rx+rand(-.05,.05),.12,-.68,.24,.078,.18)
 }

 // 4. Sunlit olive moss cushions tucked sparingly on basalt ledges for Astrid warmth & contrast.
 const mossSpots=[
  [-1.36,-.02,-.08,.22,.055,.16],
  [-1.08,-.36,.18,.19,.048,.14],
  [-.82,-.06,.48,.16,.045,.12],
  [.24,-.08,.56,.18,.046,.13],
  [.68,-.14,.18,.20,.05,.15],
  [1.04,-.06,-.24,.18,.048,.14],
  [-.62,-.78,.48,.15,.044,.12],
  [.18,-.82,.42,.15,.042,.12],
 ]
 for(const [mx,my,mz,w,h,d] of mossSpots){
  rock(g,pick(MOSS_TONES),mx,my,mz,w,h,d)
 }

 // 5. Jagged dark glistening oil-seam fissure & seep pool cutting down the protruding basalt
 //    face right beneath the wellhead so the rig visibly draws oil straight out of this rock!
 const oilMat=new T.MeshPhongMaterial({color:0x0c0d10,specular:0x8a643d,shininess:125})
 const addOil=(geo,x,y,z,sx,sy,sz,rx=0,ry=0,rz=0)=>{
  const m=new T.Mesh(geo,oilMat)
  m.position.set(x,y,z);m.scale.set(sx,sy,sz);m.rotation.set(rx,ry,rz)
  m.name='oil-seam';m.castShadow=false;m.receiveShadow=true
  g.add(m)
  return m
 }
 const seepBox=new T.BoxGeometry(),seepOrb=new T.SphereGeometry(1,10,8)
 // Deep vertical fracture groove splitting the front basalt brow directly below DERRICK_X.
 addOil(seepBox,DERRICK_X,-.28,.69,.095,.46,.18,-.10,.06,.09)
 addOil(seepBox,DERRICK_X-.03,-.64,.67,.078,.42,.16,-.16,-.04,-.12)
 addOil(seepBox,DERRICK_X+.01,-.98,.52,.062,.34,.14,-.20,.08,.10)
 // Glistening wet oil seep pool pooling on the front basalt ledge & glistening under the flare.
 addOil(seepOrb,DERRICK_X,-.04,.58,.24,.045,.20,0,.15,0)
 addOil(seepOrb,DERRICK_X+.02,-.42,.74,.14,.048,.11,.12,-.10,0)
 addOil(seepOrb,DERRICK_X-.02,-.84,.60,.11,.042,.09,.18,.12,0)
 // Diagonal crude trickle veins hugging the basalt cheek stones.
 addOil(seepBox,DERRICK_X+.14,-.18,.63,.032,.26,.09,-.12,.14,-.44)
 addOil(seepBox,DERRICK_X-.15,-.32,.60,.028,.24,.08,-.10,-.16,.38)

 // 6. Battered heavy cedar trestle bents anchored solidly INTO the protruding basalt ledges
 //    and deep back into the cliff shell (every post terminates well inside solid stone).
 const bents=[
  {x:-1.64,topZ:.34,botZ:-.68,botY:-1.20},
  {x:-1.00,topZ:.62,botZ:-.52,botY:-1.22},
  {x:-.36,topZ:.62,botZ:-.38,botY:-1.18},
  {x:.30,topZ:.62,botZ:-.48,botY:-1.22},
  {x:.96,topZ:.62,botZ:-.58,botY:-1.24},
 ]
 const topY=.02
 for(const b of bents){
  // Primary battered front raker leg plunging back & down into the basalt crag.
  beam(g,CEDAR,[b.x,topY,b.topZ],[b.x,b.botY,b.botZ],.088,.088)
  // Secondary steep rear anchor post embedded deep into the rear rock collar.
  beam(g,CEDAR_DARK,[b.x,topY,-.48],[b.x,b.botY-.12,-.96],.082,.082)
  // Horizontal timber tie caps & mid-height cross-ledger ties locking bent into rock.
  for(const ly of [-.28,-.64,-.96]){
   const f=(topY-ly)/(topY-b.botY)
   const fz=b.topZ+(b.botZ-b.topZ)*f
   const bz=-.48+(-.96+.48)*f
   beam(g,CEDAR_MID,[b.x,ly,fz+.03],[b.x,ly,bz-.14],.058,.062)
  }
  // Iron bolt cap plates at the top trestle beam joints.
  box(g,IRON,b.x,-.02,b.topZ,.115,.075,.115)
 }

 // Horizontal cribbing logs & diagonal sway bracing spanning across the front trestle face.
 const mainXs=[-1.00,-.36,.30,.96]
 for(const ly of [-.34,-.72]){
  const f=(topY-ly)/(topY+1.22)
  const zf=.62+(-.48-.62)*f
  beam(g,CEDAR_DARK,[-1.04,ly,zf],[1.00,ly,zf],.056,.062)
 }
 // Wing horizontal ties connecting the left supply wing bent cleanly into the main rig bent.
 for(const ly of [-.32,-.68]){
  const f=(topY-ly)/(topY+1.20)
  const zw=.34+(-.68-.34)*f
  const zm=.62+(-.52-.62)*f
  beam(g,CEDAR_DARK,[-1.68,ly,zw],[-1.00,ly,zm],.052,.056)
 }
 // Diagonal X-bracing between adjacent main trestle bays.
 for(let i=0;i<mainXs.length-1;i++){
  const x0=mainXs[i],x1=mainXs[i+1]
  const y0=.00,y1=-.72
  const z0=.62,z1=.62+(-.48-.62)*((topY-y1)/(topY+1.22))
  beam(g,CEDAR_DARK,[x0,y0,z0],[x1,y1,z1],.038,.042)
  beam(g,CEDAR_DARK,[x1,y0,z0],[x0,y1,z1],.042,.036)
  ball(g,IRON,(x0+x1)*.5,(y0+y1)*.5,(z0+z1)*.5,.022)
 }
 // Diagonal timber & iron knee-braces tying the flare stack shoulder into the right bent.
 beam(g,CEDAR_DARK,[.96,-.48,.08],[FLARE_X,-.02,FLARE_Z],.056,.058)
 beam(g,CEDAR_DARK,[.96,-.90,-.32],[FLARE_X,-.48,FLARE_Z-.16],.052,.054)
}

function platform(g){
 // Main heavy drilling deck (x in [-1.10, +1.10], z in [-.63, +.87]) with generous front
 // boardwalk lane at z = WALK_Z (.66) for Daniel to pace cleanly in front of the derrick.
 const w=DECK_W,d=DECK_D,zc=DECK_ZC
 // Heavy cross-stringers supporting the timber drilling deck & projecting front walkway.
 for(const sz of [-.50,-.16,.18,.50,.76]){
  box(g,CEDAR_DARK,0,.04,sz,w+.06,.088,.118)
 }
 // Individual weathered planks with unique procedural wood grain IDs.
 const n=14
 for(let i=0;i<n;i++){
  const px=-w/2+(i+.5)*(w/n)
  const plank=box(g,PLANK_TONES[i%PLANK_TONES.length],px,.11,zc,w/n-.012,.06,d)
  plank.userData.board=i+1
  for(const sz of [-.54,.44,.78])ball(g,IRON_DARK,px,DECK_Y+.003,sz,.013)
 }
 // Distinct slight wear-runner boardwalk boards along Daniel's front pacing lane (flush at DECK_Y).
 for(const [bx,bw] of [[-.84,.12],[.82,.12]]){
  box(g,IRON_DARK,bx,DECK_Y+.004,WALK_Z,.022,.008,.18)
 }
 // Heavy front timber bumper curb along the cliff overlook edge (low so Daniel's boots stay clear).
 box(g,CEDAR_DARK,0,.105,zc+d/2+.028,w+.08,.09,.068)
 // Subtle corner iron tie-down bollards flanking the overlook curb.
 for(const ex of [-w/2+.04,w/2-.04]){
  rod(g,CEDAR_DARK,[ex,DECK_Y-.02,zc+d/2+.028],[ex,DECK_Y+.19,zc+d/2+.028],.028,.024)
  ball(g,IRON_DARK,ex,DECK_Y+.195,zc+d/2+.028,.026)
 }

 // Left timber wing deck tucked against the rock wall for the barrel & crate.
 const wx=WING_X,ww=WING_W,wd=WING_D,wz=WING_Z
 for(const sz of [-.42,-.04,.34]){
  box(g,CEDAR_DARK,wx,.04,sz,ww+.06,.08,.105)
 }
 const wn=5
 for(let i=0;i<wn;i++){
  const px=wx-ww/2+(i+.5)*(ww/wn)
  const plank=box(g,PLANK_TONES[(i+2)%PLANK_TONES.length],px,.11,wz,ww/wn-.012,.06,wd)
  plank.userData.board=16+i
  for(const sz of [-.41,.36])ball(g,IRON_DARK,px,DECK_Y+.003,sz,.012)
 }
 // Outer bumper sill along left wing front edge.
 box(g,CEDAR_DARK,wx,.095,wz+wd/2+.02,ww+.04,.07,.055)

 // Low rustic timber safety rail on the outer left wing corner & front-left edge
 // (keeps the entire front boardwalk & center sightline wide open for Daniel & the rig).
 const posts=[[-1.76,.42],[-1.76,-.42]]
 for(const [px,pz] of posts){
  rod(g,CEDAR_DARK,[px,DECK_Y-.02,pz],[px,DECK_Y+.30,pz],.024,.021)
  ball(g,IRON_DARK,px,DECK_Y+.305,pz,.024)
 }
 beam(g,CEDAR_MID,[-1.76,DECK_Y+.24,.42],[-1.76,DECK_Y+.24,-.42],.028,.028)
 beam(g,CEDAR_MID,[-1.76,DECK_Y+.12,.42],[-1.76,DECK_Y+.12,-.42],.022,.022)
}

function derrick(g,cx,cz){
 // Tapered four-leg weathered cedar tower with layered girts and X-bracing.
 const tiers=[DECK_Y,.64,1.14,1.62,2.06,2.48]
 const halfW=[.44,.38,.315,.255,.195,.145]
 const corners=[[-1,-1],[1,-1],[1,1],[-1,1]]
 const cornerAt=(i,k)=>[cx+corners[k][0]*halfW[i],tiers[i],cz+corners[k][1]*halfW[i]]

 // Base iron anchor shoes and tapered timber legs.
 for(let k=0;k<4;k++){
  const base=cornerAt(0,k)
  box(g,IRON,base[0],DECK_Y+.028,base[2],.13,.056,.13)
  for(const bx of [-.045,.045])for(const bz of [-.045,.045]){
   ball(g,IRON_DARK,base[0]+bx,DECK_Y+.06,base[2]+bz,.012)
  }
  for(let i=0;i<tiers.length-1;i++){
   const a=cornerAt(i,k),b=cornerAt(i+1,k)
   const legW=.068-i*.005
   beam(g,CEDAR,a,b,legW,legW)
   // Iron gusset bands at every tier joint.
   if(i>0)box(g,IRON,a[0],a[1],a[2],legW+.022,.038,legW+.022)
  }
 }

 // Horizontal girts and diagonal X-bracing on each bay and face.
 // Leave the lower +x face (face index 1, bays 0-1) open for the walking beam.
 for(let i=0;i<tiers.length-1;i++){
  for(let f=0;f<4;f++){
   const k0=f,k1=(f+1)%4
   const a0=cornerAt(i,k0),a1=cornerAt(i,k1)
   const b0=cornerAt(i+1,k0),b1=cornerAt(i+1,k1)
   // Horizontal girt across the top of each bay.
   beam(g,CEDAR_MID,b0,b1,.04,.044)
   if(f===1&&i<2)continue
   // Offset brace thickness subtly so crossing diagonals read cleanly.
   beam(g,CEDAR_DARK,a0,b1,.025,.034)
   beam(g,CEDAR_DARK,a1,b0,.032,.024)
   // Mid-crossing iron bolt plate.
   const mx=(a0[0]+a1[0]+b0[0]+b1[0])*.25
   const my=(a0[1]+b1[1])*.5
   const mz=(a0[2]+a1[2]+b0[2]+b1[2])*.25
   ball(g,IRON,mx,my,mz,.018)
  }
 }

 // Crown walkway platform near the top of the tower.
 const wy=2.39,wr=.24
 for(let i=0;i<4;i++){
  const pz=cz-wr+.06+i*(wr*2-.12)/3
  const p=box(g,CEDAR_MID,cx,wy,pz,wr*2+.08,.03,.11)
  p.userData.board=20+i
 }
 for(const k of corners){
  rod(g,CEDAR_DARK,[cx+k[0]*(wr+.02),wy,cz+k[1]*(wr-.02)],[cx+k[0]*(wr+.02),wy+.16,cz+k[1]*(wr-.02)],.016)
 }
 for(let f=0;f<4;f++){
  const a=corners[f],b=corners[(f+1)%4]
  beam(g,CEDAR_MID,[cx+a[0]*(wr+.02),wy+.15,cz+a[1]*(wr-.02)],[cx+b[0]*(wr+.02),wy+.15,cz+b[1]*(wr-.02)],.019,.019)
 }

 // Crown bolster beams & compact iron crown pulley block (~y=2.66).
 const cy=2.51
 for(const oz of [-.085,.085]){
  beam(g,CEDAR_DARK,[cx-.23,cy,cz+oz],[cx+.23,cy,cz+oz],.06,.066)
 }
 box(g,IRON,cx,cy+.05,cz,.24,.048,.22)
 for(const oz of [-.078,.078]){
  box(g,IRON_DARK,cx,cy+.115,cz+oz,.13,.13,.026)
 }
 // Rotating iron sheave wheel inside the crown block.
 const sheave=G(g,cx,cy+.125,cz)
 sheave.name='crown-sheave';sheave.userData.live=true
 ring(sheave,IRON_LIGHT,0,0,0,.09,.022)
 rod(sheave,IRON_DARK,[0,0,-.1],[0,0,.1],.024)
 ball(sheave,brass,0,0,.106,.019)
 ball(sheave,brass,0,0,-.106,.019)
 for(let s=0;s<4;s++){
  const a=s*TAU/4
  rod(sheave,IRON,[0,0,0],[.08*cos(a),.08*sin(a),0],.012)
 }
 // Thin hoist cable hanging down through the derrick shaft.
 rod(g,IRON_DARK,[cx-.065,cy+.12,cz],[cx-.065,.42,cz],.009)
 rod(g,IRON_DARK,[cx+.065,cy+.12,cz],[cx+.065,1.02,cz],.009)

 // Wooden ladder climbing cleanly up the outer front (+z) face to clear the crown walkway lip.
 const ladBotZ=cz+halfW[0]+.068,ladTopZ=cz+wr+.062
 const ladTopY=wy+.18
 for(const lx of [-.075,.075]){
  beam(g,CEDAR_MID,[cx+lx,DECK_Y,ladBotZ],[cx+lx,ladTopY,ladTopZ],.024,.026)
 }
 // Iron standoff brackets tying ladder rails neatly to the tower girts.
 for(const f of [.28,.62,.90]){
  const sy=DECK_Y+f*(ladTopY-DECK_Y)
  const sz=ladBotZ+f*(ladTopZ-ladBotZ)
  const towerZ=cz+halfW[0]+f*(halfW[tiers.length-1]-halfW[0])
  for(const lx of [-.075,.075])rod(g,IRON_DARK,[cx+lx,sy,towerZ],[cx+lx,sy,sz],.008,.008,6)
 }
 const rungs=11
 for(let i=0;i<rungs;i++){
  const f=(i+.5)/rungs
  const ry=DECK_Y+f*(wy-.02-DECK_Y)
  const rz=ladBotZ+f*(ladTopZ-ladBotZ)
  rod(g,grain,[cx-.075,ry,rz],[cx+.075,ry,rz],.011)
 }

 return sheave
}

function wellhead(g,cx,cz){
 // Cracked dark basalt tooth-stones ringing the wellhead hole so the iron casing looks driven
 // straight down through fractured oil-bearing rock beneath the planks.
 for(let i=0;i<7;i++){
  const a=i*TAU/7+.22
  const m=rock(g,pick(BASALT_DEEP),cx+.21*cos(a),DECK_Y+.018,cz+.21*sin(a),.078,.052,.068,true)
  m.rotation.set(rand(-.18,.18),a,rand(-.2,.2))
 }
 // Iron base flange, casing pipe, valve wheel and stuffing box under the derrick.
 cone(g,IRON_DARK,cx,DECK_Y+.022,cz,.19,.21,.044,12)
 // Sub-deck iron casing plunging straight down through the deck timbers deep into the basalt crag.
 cone(g,IRON_DARK,cx,-.22,cz,.092,.106,.72,12)
 cone(g,IRON,cx,-.02,cz,.115,.122,.055,12)
 for(let i=0;i<6;i++){
  const a=i*TAU/6
  ball(g,IRON_LIGHT,cx+.145*cos(a),DECK_Y+.048,cz+.145*sin(a),.013)
 }
 cone(g,IRON,cx,DECK_Y+.16,cz,.072,.082,.26,12)
 cone(g,IRON_LIGHT,cx,DECK_Y+.3,cz,.092,.092,.034,12)
 cone(g,IRON_DARK,cx,DECK_Y+.345,cz,.048,.062,.07,10)
 // Side valve pipe & small brass handwheel.
 rod(g,IRON,[cx,DECK_Y+.17,cz],[cx+.19,DECK_Y+.17,cz+.08],.028)
 const vw=G(g,cx+.2,DECK_Y+.17,cz+.085,.4)
 ring(vw,0x8f3a26,0,0,0,.052,.011)
 for(let k=0;k<3;k++){
  const a=k*TAU/3
  rod(vw,brass,[0,0,0],[.05*cos(a),.05*sin(a),0],.007)
 }
 // Horizontal gas feed pipe running neatly along the rear deck edge straight to the flare stack.
 rod(g,IRON_DARK,[cx+.05,DECK_Y+.032,cz-.11],[cx+.05,DECK_Y+.032,-.44],.022)
 rod(g,IRON_DARK,[cx+.05,DECK_Y+.032,-.44],[FLARE_X,DECK_Y+.032,-.44],.022)
 rod(g,IRON_DARK,[FLARE_X,DECK_Y+.032,-.44],[FLARE_X,DECK_Y+.032,FLARE_Z],.022)
 rod(g,IRON_DARK,[FLARE_X,DECK_Y+.032,FLARE_Z],[FLARE_X,.04,FLARE_Z],.022)
}
function pumpJack(g,wx,wz,sheave){
 // Walking beam pivots on the Sampson post beside the derrick's open +x side.
 const px=.24,py=.88
 // Heavy A-frame Sampson post anchored on the platform.
 for(const oz of [-.085,.085]){
  beam(g,CEDAR,[px-.16,DECK_Y,wz+oz],[px-.02,py-.02,wz+oz],.052,.056)
  beam(g,CEDAR,[px+.16,DECK_Y,wz+oz],[px+.02,py-.02,wz+oz],.052,.056)
 }
 beam(g,CEDAR_DARK,[px-.14,.48,wz-.085],[px+.14,.48,wz-.085],.036,.04)
 beam(g,CEDAR_DARK,[px-.14,.48,wz+.085],[px+.14,.48,wz+.085],.036,.04)
 box(g,IRON,px,py-.02,wz,.14,.055,.23)
 rod(g,brass,[px,py,wz-.13],[px,py,wz+.13],.024)

 // Animated walking beam.
 const pivot=G(g,px,py,wz)
 pivot.name='walking-beam'
 const leftEnd=wx-px // -0.60, straight over the wellhead center
 const rightEnd=.52
 beam(pivot,CEDAR_MID,[leftEnd+.03,.025,0],[rightEnd,.025,0],.074,.086)
 beam(pivot,CEDAR_DARK,[leftEnd+.05,-.018,0],[rightEnd-.03,-.018,0],.042,.064)
 // Iron center saddle strap and tail pin bracket.
 box(pivot,IRON,0,.01,0,.11,.12,.116)
 box(pivot,IRON_DARK,rightEnd,.01,0,.07,.09,.108)
 rod(pivot,brass,[rightEnd,.01,-.075],[rightEnd,.01,.082],.02)
 cone(pivot,IRON_LIGHT,rightEnd,.01,.062,.028,.028,.026,10).rotation.x=Math.PI*.5

 // Curved timber/iron horsehead at the wellhead nose.
 const headX=leftEnd
 for(let i=0;i<5;i++){
  const a=-.45+i*.225
  const b=a+.225
  const r=.13
  beam(pivot,CEDAR_DARK,[headX+.08-r*cos(a),r*sin(a),0],[headX+.08-r*cos(b),r*sin(b),0],.04,.092)
 }
 box(pivot,IRON_DARK,headX+.01,.025,0,.045,.12,.108)

 // Cast-iron counterweight block mounted on the tail end.
 box(pivot,IRON_DARK,rightEnd-.14,-.06,0,.18,.12,.14)
 ball(pivot,IRON_LIGHT,rightEnd-.14,-.06,.075,.018)
 ball(pivot,IRON_LIGHT,rightEnd-.14,-.06,-.075,.018)

 // Crank wheel stand & spinning wooden band wheel with iron rim.
 const cx=.76,cy=.44
 for(const oz of [-.12,.12]){
  beam(g,CEDAR,[cx-.16,DECK_Y,wz+oz],[cx,cy,wz+oz],.042,.042)
  beam(g,CEDAR,[cx+.16,DECK_Y,wz+oz],[cx,cy,wz+oz],.042,.042)
 }
 const crank=G(g,cx,cy,wz)
 crank.name='crank-wheel';crank.userData.live=true
 ring(crank,IRON_DARK,0,0,0,.155,.022)
 cone(crank,CEDAR_MID,0,0,0,.135,.135,.046,16).rotation.x=Math.PI/2
 for(let k=0;k<4;k++){
  const a=k*TAU/4
  beam(crank,CEDAR_DARK,[0,0,.028],[.13*cos(a),.13*sin(a),.028],.024,.024)
 }
 // Iron crank pin at r=0.115.
 const crankR=.115
 rod(crank,brass,[crankR,0,-.06],[crankR,0,.092],.02)
 cone(crank,IRON_LIGHT,crankR,0,.062,.028,.028,.026,10).rotation.x=Math.PI*.5

 // Dynamic pitman rod linking the walking-beam tail pin to the crank pin.
 const pitman=box(g,CEDAR_DARK,px+rightEnd,(py+cy)*.5,wz+.062,.038,1,.034)
 pitman.userData.live=true
 pitman.name='pitman-arm'

 // Vertical iron sucker rod stroking cleanly into the wellhead stuffing box.
 const rodLen=.62
 const sucker=G(g,wx,.5,wz)
 sucker.name='sucker-rod';sucker.userData.live=true
 rod(sucker,IRON_DARK,[0,-rodLen*.5,0],[0,rodLen*.5,0],.017)
 rod(sucker,IRON_LIGHT,[0,rodLen*.36,0],[0,rodLen*.36+.036,0],.029)
 box(sucker,IRON,0,rodLen*.5-.006,0,.068,.024,.095)
 for(const oz of [-.032,.032])rod(sucker,IRON_DARK,[0,rodLen*.5,oz],[0,rodLen*.5+.14,oz],.0065,.0065,6)
 rod(sucker,brass,[0,rodLen*.5-.02,0],[0,rodLen*.5+.025,0],.028)

 // Drive beam, crank, pitman, sucker rod and crown sheave on one shared phase.
 let phase=0,speed=0
 const up=V(0,1,0),aPt=V(),bPt=V(),dir=V()
 moving(pivot,(t,dt)=>{
  speed+=(flareSurge-speed)*(1-Math.exp(-dt*5))
  phase+=dt*(1.35+speed*.75+.08*sin(t*.4))
  wind+=dt*(1+flareSurge*.45)
  flareSurge*=Math.exp(-dt*.85)

  const stroke=sin(phase)
  const ang=.19*stroke
  pivot.rotation.z=ang
  crank.rotation.z=phase

  // Horsehead tip vertical position drives the vertical sucker rod.
  const topY=py+leftEnd*sin(ang)
  sucker.position.y=topY-rodLen*.5

  // Gently rock the crown sheave in rhythm with the beam.
  sheave.rotation.z=ang*1.8

  // Lock pitman rod exactly between tail pin and crank pin.
  aPt.set(px+rightEnd*cos(ang),py+rightEnd*sin(ang),wz+.062)
  bPt.set(cx+crankR*cos(phase),cy+crankR*sin(phase),wz+.062)
  dir.subVectors(bPt,aPt)
  const len=dir.length()
  pitman.position.copy(aPt).lerp(bPt,.5)
  pitman.scale.set(.038,len,.034)
  pitman.quaternion.setFromUnitVectors(up,dir.normalize())
 })
 return ()=>sin(phase)
}

function flareFlameGeo(radius,height){
 // Teardrop flame lathe profile, rounded at the base and tapered to a crisp tip.
 const pts=[]
 for(let i=0;i<=10;i++){
  const f=i/10
  const r=radius*Math.pow(1-f,.78)*sin(Math.pow(f,.48)*Math.PI*.96)
  pts.push(new T.Vector2(Math.max(.002,r),f*height))
 }
 const geo=new T.LatheGeometry(pts,10)
 // Subtle curve in the upper tip so the flame licks with the breeze.
 const pos=geo.attributes.position
 for(let i=0;i<pos.count;i++){
  const y=pos.getY(i),f=y/height
  pos.setX(i,pos.getX(i)+f*f*.032)
 }
 geo.computeVertexNormals()
 return geo
}

function flareStack(g,fx,fz,getStroke){
 // Basalt & iron collar anchored firmly onto the outer right basalt rock spur.
 cone(g,pick(BASALT_MID),fx,-.04,fz,.16,.22,.28,8)
 cone(g,IRON_DARK,fx,.10,fz,.098,.12,.085,10)
 const topY=1.56
 rod(g,IRON,[fx,.10,fz],[fx,topY,fz],.038,.03)
 for(const hy of [.48,.96,1.34]){
  cone(g,IRON_LIGHT,fx,hy,fz,.046,.046,.032,10)
 }
 // Flared burner nozzle with iron arrestor struts & faint blue-hot base gas ring.
 cone(g,IRON_DARK,fx,topY+.04,fz,.06,.034,.095,12)
 ring(g,IRON_LIGHT,fx,topY+.085,fz,.056,.011).rotation.x=Math.PI*.5
 for(let i=0;i<3;i++){
  const a=i*TAU/3
  rod(g,IRON_LIGHT,[fx+.056*cos(a),topY+.08,fz+.056*sin(a)],[fx+.058*cos(a),topY+.135,fz+.058*sin(a)],.0055,.0045,6)
 }
 ring(g,IRON_LIGHT,fx,topY+.132,fz,.058,.006).rotation.x=Math.PI*.5
 const gasRing=new T.Mesh(new T.TorusGeometry(.042,.0085,8,16),new T.MeshBasicMaterial({color:0x4b94ec,transparent:true,opacity:.78}))
 gasRing.rotation.x=Math.PI*.5;gasRing.position.set(fx,topY+.089,fz);gasRing.name='flare-gas-ring';g.add(gasRing)
 // Layered flickering flame tongue (Astrid-orange outer + amber mid + gold-white core).
 const tip=G(g,fx,topY+.075,fz)
 tip.name='gas-flare'
 tip.userData.live=true
 const outerMat=new T.MeshBasicMaterial({color:0xf26b21,transparent:true,opacity:.88,depthWrite:false})
 const midMat=new T.MeshBasicMaterial({color:0xffa03b})
 const coreMat=new T.MeshBasicMaterial({color:0xfff1c4})
 const outer=new T.Mesh(flareFlameGeo(.105,.38),outerMat)
 const mid=new T.Mesh(flareFlameGeo(.068,.27),midMat)
 const core=new T.Mesh(flareFlameGeo(.038,.16),coreMat)
 outer.name='flare-outer'
 tip.add(outer,mid,core)

 // Glow halo sprite + warm point light pulsing with flame & walking-beam stroke.
 const bulb=glow(tip,0,.13,0,.044,1.26)
 const haloSprite=glows[glows.length-1]
 const warm=light(tip,0,.22,0,1.72,4.9)
 // 4 tiny rising warm ember motes swirling up from the flare tip.
 const emberGeo=new T.IcosahedronGeometry(.016,0)
 const emberMat=new T.MeshBasicMaterial({color:0xffb84d})
 const embers=[]
 for(let i=0;i<4;i++){
  const m=new T.Mesh(emberGeo,emberMat)
  m.userData.live=true
  m.name='flare-ember'
  tip.add(m)
  embers.push({mesh:m,offset:i*.25,radius:.055+.025*(i%2),dir:i%2?1:-1})
 }

 moving(tip,t=>{
  const flick=.5+.5*sin(t*11.3)+.28*cos(t*17.7)
  const beat=.5+.5*getStroke()
  const surge=flareSurge
  const lift=1+.18*flick+.12*beat+.52*surge

  outer.scale.set(1+.08*sin(t*14.1)+.18*surge,lift,1+.08*cos(t*12.7)+.18*surge)
  outer.rotation.z=.11*sin(t*6.4)+.06
  mid.scale.set(1+.06*cos(t*15.3)+.14*surge,lift*.95,1+.06*sin(t*13.2)+.14*surge)
  mid.rotation.z=.09*sin(t*7.8+1.1)+.04
  core.scale.set(1+.05*sin(t*19.2),1+.14*flick+.26*surge,1+.05*cos(t*18.1))

  bulb.scale.setScalar(.038+.009*flick+.018*surge)
  if(haloSprite)haloSprite.scale.setScalar(1.2+.24*flick+.12*beat+.78*surge)
  warm.powerFactor=.9+.22*flick+.16*beat+.95*surge

  for(const e of embers){
   const u=(t*(.68+.34*surge)+e.offset)%1
   const turn=e.offset*TAU+u*4.2*e.dir
   const rad=e.radius+u*.16
   e.mesh.position.set(rad*cos(turn)+u*.06,.2+u*(.68+.32*surge),rad*sin(turn))
   e.mesh.scale.setScalar(Math.max(.05,(1-u)*(.9+.35*surge)))
  }
 })
}

function campDetail(g){
 // Iron oil barrel & small timber crate resting squarely on the left deck wing.
 const bx=WING_X+.24,bz=-.36
 cone(g,0x343238,bx,DECK_Y+.15,bz,.11,.11,.3,14)
 for(const ry of [.05,.15,.25]){
  ring(g,IRON_LIGHT,bx,DECK_Y+ry,bz,.112,.009).rotation.x=Math.PI*.5
 }
 cone(g,brass,bx+.052,DECK_Y+.302,bz-.038,.014,.016,.016,8)
 // Nudge crate back beside the oil barrel on the rear-left wing so the front-left deck stays wide open for the cat.
 box(g,CEDAR_MID,WING_X-.10,DECK_Y+.085,-.32,.19,.17,.16)

 // Little tin lunchbox & enamel mug tucked beside the crank stand, clear of Daniel's boardwalk.
 const lx=.92,lz=.26
 const lb=G(g,lx,DECK_Y,lz,-.42)
 box(lb,0x6e7b82,0,.048,0,.15,.082,.092)
 cone(lb,0x7d8b92,0,.092,0,.044,.044,.148,10).rotation.z=Math.PI*.5
 ball(lb,brass,0,.085,.048,.009)
 ring(lb,IRON_DARK,0,.132,0,.022,.005)
 // Tiny coffee mug.
 cone(lb,0xd8d0be,.115,.032,.01,.026,.024,.064,10)
 cone(lb,0x2b1d17,.115,.058,.01,.02,.02,.008,10)
}

// Smooth periodic angle lerp helper.
const smooth=(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t)}
const lerp=(a,b,t)=>a+(b-a)*t

// Build Old-Man-sized Daniel Plainview (local 1.04 * RIG_SCALE 1.08 = 1.123 world scale)
// reusing human(..., 'oilman') and upgrading legs/arms to articulated pivots so he paces
// thoughtfully back & forth along the front boardwalk, pausing to look up at the beam & flare.
function pacedDaniel(g){
 const pants=0x262528,boot=0x382820,coat=0x2c2b2e,coatDark=0x232225,skin=0xdba988
 const daniel=human(g,WALK_MIN,DECK_Y,WALK_Z,1.38,1.04,'oilman')
 daniel.name='daniel-plainview'
 daniel.userData.live=true
 const state={x:WALK_MIN,sip:0,pause1:0,u:0}

 const {body,head}=daniel.userData
 body.userData.live=true

 // Wrap head so our thoughtful pause look-up layers cleanly on top of folk.js's idle glance.
 const headMount=G(body,head.position.x,head.position.y,head.position.z)
 headMount.name='oilman-head-mount';headMount.userData.live=true
 head.position.set(0,0,0)
 headMount.add(head)

 // Remove the 8 static leg/boot meshes on daniel (keep body) and the 10 static arm meshes on body.
 for(const ch of [...daniel.children])if(ch.isMesh)daniel.remove(ch)
 const headIdx=body.children.indexOf(headMount)
 for(const armMesh of body.children.slice(Math.max(0,headIdx-10),headIdx)){
  if(armMesh.isMesh)body.remove(armMesh)
 }

 // Articulated hip & knee leg rigs matching folk.js proportions; flat boot bottom sits at y=0.
 const HIP_Y=.455,L_THIGH=.200,L_SHIN=.203,BOOT_R=.044
 const makeLeg=side=>{
  const hip=G(daniel,side*.080,HIP_Y,0)
  hip.name=side<0?'oilman-leg-l':'oilman-leg-r';hip.userData.live=true
  rod(hip,pants,[0,0,0],[0,-L_THIGH,0],.072,.058)
  ball(hip,pants,0,-L_THIGH,0,.058)
  const knee=G(hip,0,-L_THIGH,0)
  knee.userData.live=true
  rod(knee,pants,[0,0,0],[0,-L_SHIN,0],.056,.044)
  const foot=G(knee,0,-L_SHIN,0)
  foot.userData.live=true
  const shoe=ball(foot,boot,0,-(.052-BOOT_R),.036,.050,BOOT_R,.092)
  shoe.name='oilman-boot'
  return {hip,knee,foot}
 }
 const leftLeg=makeLeg(-1),rightLeg=makeLeg(1)

 // Articulated shoulder & elbow arm rigs matching folk.js proportions.
 const makeArm=side=>{
  const sh=G(body,side*.156,.305,.005)
  sh.name=side<0?'oilman-arm-l':'oilman-arm-r';sh.userData.live=true
  rod(sh,coat,[0,0,0],[side*.046,-.156,.018],.056,.048)
  ball(sh,coat,side*.046,-.156,.018,.048)
  const el=G(sh,side*.046,-.156,.018)
  el.userData.live=true
  rod(el,coat,[0,0,0],[-side*.022,-.122,.088],.047,.036)
 rod(el,coatDark,[-side*.016,-.098,.070],[-side*.022,-.122,.088],.040,.039)
 if(side>0){
  // Tailored right palm cradling the narrow outside waist/stem of the tulip milkshake glass.
  ball(el,skin,-side*.022,-.122,.088,.032,.025,.032).name='oilman-hand'
 }else{
  ball(el,skin,-side*.022,-.122,.088,.038,.038,.042).name='oilman-hand'
 }
 return {sh,el}
}
 const leftArm=makeArm(-1),rightArm=makeArm(1)

// Build a classic 1950s fluted soda-fountain tulip milkshake perched cleanly in Daniel's right hand:
// glossy fluted clear glass, creamy strawberry shake, swirled whipped cream, maraschino cherry,
// and an extra-long bent red-and-white striped straw aligned straight to his lips on sip.
function buildMilkshake(handParent,x,y,z){
 const cup=G(handParent,x,y,z)
 cup.name='daniel-milkshake'
 cup.userData.live=true

 const glassMat=new T.MeshPhongMaterial({
  color:0xe8f6fb,specular:0xffffff,shininess:120,
  transparent:true,opacity:.38,depthWrite:false,side:T.DoubleSide
 })
 const rimMat=new T.MeshPhongMaterial({
  color:0xf2fbff,specular:0xffffff,shininess:140,
  transparent:true,opacity:.56,depthWrite:false,side:T.DoubleSide
 })

 // Continuous fluted soda-fountain tulip glass (pedestal foot -> stem -> fluted bowl -> flared lip).
 const profile=[
  [0,-.076],[.044,-.076],[.047,-.070],[.039,-.061],[.018,-.050],
  [.016,-.036],[.022,-.026],[.038,-.012],[.040,.018],[.046,.062],
  [.054,.104],[.062,.136],[.064,.144],[.059,.144]
 ].map(([r,py])=>new T.Vector2(r,py))
 const glassGeo=new T.LatheGeometry(profile,36)
 const gp=glassGeo.attributes.position
 for(let i=0;i<gp.count;i++){
  const px=gp.getX(i),py=gp.getY(i),pz=gp.getZ(i)
  const r=Math.hypot(px,pz)
  if(r>.012&&py>-.022&&py<.138){
   const mask=smooth(-.022,.004,py)*smooth(.140,.118,py)
   const f=1+.048*Math.cos(12*Math.atan2(pz,px))*mask
   gp.setX(i,px*f);gp.setZ(i,pz*f)
  }
 }
 glassGeo.computeVertexNormals()
 const glassMesh=new T.Mesh(glassGeo,glassMat)
 glassMesh.name='milkshake-glass'
 glassMesh.userData.live=true
 glassMesh.castShadow=false
 glassMesh.receiveShadow=false
 glassMesh.renderOrder=3
 cup.add(glassMesh)

 const glassRim=new T.Mesh(new T.TorusGeometry(.061,.0042,8,28),rimMat)
 glassRim.name='milkshake-rim'
 glassRim.rotation.x=Math.PI/2
 glassRim.position.y=.142
 glassRim.userData.live=true
 glassRim.castShadow=false
 glassRim.receiveShadow=false
 glassRim.renderOrder=4
 cup.add(glassRim)

 // Creamy pastel-strawberry milkshake liquid inset slightly inside the fluted glass wall (solid -> batched).
 const shakeCol=0xf5bfd0
 const shakeStops=[
  [-.022,.018],[-.009,.032],[.018,.0345],[.062,.0405],[.104,.0485],[.128,.0545]
 ]
 const shakeR=v=>{
  const t=v*(shakeStops.length-1),k=Math.min(shakeStops.length-2,Math.floor(t)),f=t-k
  return [lerp(shakeStops[k][1],shakeStops[k+1][1],f),lerp(shakeStops[k][0],shakeStops[k+1][0],f)]
 }
 grid(cup,shakeCol,18,shakeStops.length-1,(u,v)=>{
  const a=u*TAU,[r,sy]=shakeR(v)
  return [r*sin(a),sy,r*cos(a)]
 },true)
 cone(cup,shakeCol,0,.128,0,.0545,.0545,.004,18)

 // Puffy swirled white whipped cream dome mounded above the rim.
 const cream=0xfffaf2
 ball(cup,cream,0,.138,0,.054,.025,.054)
 for(let i=0;i<7;i++){
  const a=i*TAU/7+.15
  ball(cup,cream,.038*cos(a),.138,.038*sin(a),.025,.021,.025)
 }
 ball(cup,cream,0,.161,0,.043,.025,.043)
 for(let i=0;i<5;i++){
  const a=i*TAU/5+.42
  ball(cup,cream,.025*cos(a),.162,.025*sin(a),.021,.019,.021)
 }
 ball(cup,cream,.002,.184,-.002,.030,.023,.030)
 ball(cup,cream,.006,.201,-.004,.017,.018,.017)
 const peak=cone(cup,cream,.010,.214,-.006,.004,.012,.018,10)
 peak.rotation.z=-.28

 // Glossy bright-red maraschino cherry perched on the front-left cream swirl + curved stem.
 const cherryMat=new T.MeshPhongMaterial({color:0xd92028,specular:0xffe4e4,shininess:105})
 const cherry=new T.Mesh(new T.SphereGeometry(.020,14,12),cherryMat)
 cherry.name='milkshake-cherry'
 cherry.position.set(-.024,.192,.024)
 cherry.userData.live=true
 cup.add(cherry)
 rod(cup,0x5a181a,[-.025,.208,.025],[-.034,.234,.029],.0024,.0018,6)
 rod(cup,0x5a181a,[-.034,.234,.029],[-.045,.250,.032],.0018,.0014,6)

 // Extra-long bent red-and-white striped straw emerging clear of the cherry and angling to Daniel's lips.
 const sWhite=0xffffff,sRed=0xd92626,sR=.0078
 const stripedRod=(p0,p1,segs,offset=0)=>{
  const v0=V(...p0),v1=V(...p1)
  for(let i=0;i<segs;i++){
   const a=v0.clone().lerp(v1,i/segs),b=v0.clone().lerp(v1,(i+1)/segs)
   rod(cup,(i+offset)%2?sRed:sWhite,[a.x,a.y,a.z],[b.x,b.y,b.z],sR,sR,10)
  }
 }
const sBot=[.010,.014,.006],sBend=[-.004,.278,-.008],sTip=[-.036,.257,-.124]
 // Sub-segment inside the shake/cream and tall crisp striped shaft up to the bendy elbow.
 stripedRod(sBot,sBend,16,0)
 // Crisp ribbed accordion elbow turning smoothly toward Daniel's mouth.
 const dirA=V(...sBend).sub(V(...sBot)).normalize()
 const dirB=V(...sTip).sub(V(...sBend)).normalize()
 const upAxis=V(0,1,0)
 for(let i=0;i<3;i++){
  const f=i/2,dir=dirA.clone().lerp(dirB,f).normalize()
  const rib=ring(cup,i%2?sRed:sWhite,sBend[0],sBend[1],sBend[2],sR*1.12,.0028)
  rib.quaternion.setFromUnitVectors(upAxis,dir)
  rib.position.addScaledVector(dir,(i-1)*.0055)
 }
// Upper sipping arm terminating cleanly at Daniel's lips (head-local (0,-0.068,0.132) at SIP pose).
stripedRod(sBend,sTip,6,1)

return cup
}
// Body-frame offset from right palm center to glass axis so the palm & wrapped fingers always
// cradle the outside of the narrow fluted stem/waist with zero hand-through-glass clipping.
const HAND_LOCAL=V(-.022,-.122,.088)
const CUP_OFFSET=V(-.026,.041,.054)
const cup=buildMilkshake(rightArm.el,HAND_LOCAL.x+CUP_OFFSET.x,HAND_LOCAL.y+CUP_OFFSET.y,HAND_LOCAL.z+CUP_OFFSET.z)
{
 // Sculpt 4 curled fingers + opposable thumb wrapping cleanly outside the glass stem/waist.
 // Compute exact local glass outer radius (with flutes) so zero vertices touch the glass or liquid.
 const gripProfile=[
  [0,-.076],[.044,-.076],[.047,-.070],[.039,-.061],[.018,-.050],
  [.016,-.036],[.022,-.026],[.038,-.012],[.040,.018],[.046,.062]
 ]
 const stemMaxR=(y,rTube)=>{
  let mx=.016
  for(let k=-4;k<=4;k++){
   const yy=y+k*rTube/4
   for(let i=0;i<gripProfile.length-1;i++){
    const [r0,y0]=gripProfile[i],[r1,y1]=gripProfile[i+1]
    if(yy>=y0&&yy<=y1){
     let r=lerp(r0,r1,(yy-y0)/(y1-y0||1))
     if(yy>-.022)r*=1.048
     if(r>mx)mx=r
     break
    }
   }
  }
  return mx
 }
 const grip=G(cup,0,0,0)
 grip.name='oilman-hand-grip'
 const addArc=(pts,rStart,rEnd,name)=>{
  for(let i=0;i<pts.length-1;i++){
   const f0=i/(pts.length-1),f1=(i+1)/(pts.length-1)
   const r0=lerp(rStart,rEnd,f0),r1=lerp(rStart,rEnd,f1)
   rod(grip,skin,pts[i],pts[i+1],r0,r1,8).name=name
   ball(grip,skin,pts[i+1][0],pts[i+1][1],pts[i+1][2],r1).name=name
  }
 }
 const ptAt=(r,ang,y)=>[r*sin(ang),y,r*cos(ang)]
 // Right palm angle around glass axis (atan2(0.026, -0.054) ≈ +2.693 rad); fingers sweep forward around +X -> +Z -> -X.
 const palmAng=Math.atan2(-CUP_OFFSET.x,-CUP_OFFSET.z)
 const buildCurledFinger=(y0,y1,rb,rt,dAng,steps,name)=>{
  const pts=[],dStep=Math.abs(dAng)/steps,chordPad=1/Math.cos(dStep*.5)
  for(let i=0;i<=steps;i++){
   const f=i/steps,y=lerp(y0,y1,f),rtLoc=lerp(rb,rt,f),ang=palmAng+(i===0?Math.sign(dAng)*.18:dAng*f)
   const rHug=stemMaxR(y,rtLoc)*chordPad+rtLoc+.0022
   const rBridge=lerp(i===0?.049:rHug+.008,rHug,smooth(0,.42,f))
   pts.push(ptAt(Math.max(rHug,rBridge),ang,y))
  }
  addArc(pts,rb,rt,name)
 }
 // 4 curled fingers hugging outside the narrow waist/stem (index -> pinky).
 buildCurledFinger(-.030,-.031,.0048,.0038,-2.85,6,'oilman-hand-finger')
 buildCurledFinger(-.036,-.037,.0050,.0040,-3.05,6,'oilman-hand-finger')
 buildCurledFinger(-.042,-.043,.0048,.0039,-2.95,6,'oilman-hand-finger')
 buildCurledFinger(-.048,-.049,.0044,.0036,-2.65,6,'oilman-hand-finger')
 // Opposable thumb curving gently outside the back-left side of the waist.
 buildCurledFinger(-.038,-.031,.0052,.0042,1.52,5,'oilman-hand-thumb')
}
const _qEl=new T.Quaternion(),_qBody=new T.Quaternion(),_vCup=new T.Vector3()
rightArm.sh.rotation.order='YXZ'
rightArm.el.rotation.order='YXZ'

 // Exact local Y offset of boot bottom given (hipAngle, kneeAngle) so stance foot stays flush on DECK_Y.
 const bootBottomY=(hipA,kneeA)=>{
  const kneeY=HIP_Y-L_THIGH*cos(hipA)
  const ankleY=kneeY-L_SHIN*cos(hipA+kneeA)
  return ankleY-.052
 }

 // 16-second calm pacing cycle:
 // 0.0–5.2s walk right (6 measured paces)  |  5.2–7.8s pause & listen looking up at beam/flare
 // 7.8–8.3s smooth turn left               |  8.3–13.5s walk left (6 measured paces)
 // 13.5–15.5s pause & listen looking up    |  15.5–16.0s smooth turn right
 const PERIOD=16.0,PACE_HZ=1.1538 // 6 steps in 5.2s (half-cycle per pace -> 3 full gait cycles)
 moving(daniel,t=>{
  const u=((t%PERIOD)+PERIOD)%PERIOD
 let x=WALK_MIN,yaw=1.38,walkAmt=0,gait=0,lookUp=0,lookSide=0,sip=0,sipNod=0

  if(u<5.2){
   const f=u/5.2
   const eased=lerp(f,smooth(0,1,f),.22)
   x=lerp(WALK_MIN,WALK_MAX,eased)
   yaw=1.38 // facing right & slightly outward toward viewer
   walkAmt=smooth(0,.35,u)*smooth(5.2,4.82,u)
   gait=u*PACE_HZ*Math.PI
  }else if(u<7.8){
   x=WALK_MAX
   const p=u-5.2
   // Turn to a 3/4 profile glancing back up toward the rocking walking beam & gas flare.
   const turnIn=smooth(0,.65,p),turnOut=smooth(2.6,2.05,p)
   yaw=lerp(1.38,-1.72,turnIn)
  // Sip on Pause #1 (longest pause, right milkshake arm faces front camera!) so drinking feels occasional.
  sip=smooth(.55,.98,p)*smooth(2.35,1.92,p)
  sipNod=smooth(1.92,2.20,p)*smooth(2.58,2.30,p)
  lookUp=turnIn*turnOut*(1-.92*sip)
  lookSide=.22*turnIn*turnOut*(1-sip)
  if(flareSurge>.25)lookSide=-.52*(1-sip)
  }else if(u<8.3){
   x=WALK_MAX
   yaw=lerp(-1.72,-1.38,smooth(7.8,8.3,u))
  }else if(u<13.5){
   const w=u-8.3
   const f=w/5.2
   const eased=lerp(f,smooth(0,1,f),.22)
   x=lerp(WALK_MAX,WALK_MIN,eased)
   yaw=-1.38 // facing left & slightly outward toward viewer
   walkAmt=smooth(0,.35,w)*smooth(5.2,4.82,w)
   gait=w*PACE_HZ*Math.PI
  }else if(u<15.5){
   x=WALK_MIN
   const p=u-13.5
   const turnIn=smooth(0,.60,p),turnOut=smooth(2.0,1.55,p)
   yaw=lerp(-1.38,1.72,turnIn)
   lookUp=turnIn*turnOut
   lookSide=-.22*turnIn*turnOut
  }else{
   x=WALK_MIN
   yaw=lerp(1.72,1.38,smooth(15.5,16.0,u))
  }

  // Natural alternating stride & knee bend (smoothly zeroed during thoughtful pauses).
  const s=sin(gait)
  const lLift=Math.max(0,-cos(gait))
  const rLift=Math.max(0,cos(gait))
  const hipAmp=.33*walkAmt
  const lHip=-s*hipAmp,rHip=s*hipAmp
  const lKnee=(.06+.32*lLift)*walkAmt
  const rKnee=(.06+.32*rLift)*walkAmt

  leftLeg.hip.rotation.x=lHip
  leftLeg.knee.rotation.x=lKnee
  leftLeg.foot.rotation.x=-(lHip+lKnee) // keep soles horizontal
  rightLeg.hip.rotation.x=rHip
  rightLeg.knee.rotation.x=rKnee
  rightLeg.foot.rotation.x=-(rHip+rKnee)

 // Counter-swinging left arm; right arm cradles milkshake upright while walking and raises smoothly to sip.
 const armAmp=.28*walkAmt
 leftArm.sh.rotation.x=s*armAmp-.04*lookUp
 leftArm.sh.rotation.z=-.05
 leftArm.el.rotation.x=-.14-.14*Math.max(0,s)*walkAmt-.08*lookUp

 const carrySway=-.045*s*walkAmt
 rightArm.sh.rotation.x=lerp(-.16+carrySway,-.52,sip)
 rightArm.sh.rotation.y=lerp(-.06,-.30,sip)
 rightArm.sh.rotation.z=lerp(.04,-.10,sip)
 rightArm.el.rotation.x=lerp(-.32-.03*Math.max(0,-s)*walkAmt,-.08,sip)
 rightArm.el.rotation.y=lerp(0,-.28,sip)
 rightArm.el.rotation.z=0

 // Thoughtful pause look-up blended cleanly into a steady smug sip posture locked on the straw tip.
 headMount.rotation.order='YXZ'
 headMount.rotation.y=lerp(lookSide,0,sip)
 headMount.rotation.x=lerp(-.24*lookUp-.05*Math.min(1,flareSurge)+.05*sipNod,.06,sip)
 headMount.rotation.z=lerp(-.07*lookUp,0,sip)

 // Damp folk.js's idle head glance cleanly to zero during the sip so the straw tip stays locked on his lips.
 head.rotation.x*=1-sip
 head.rotation.y*=1-sip
 head.rotation.z*=1-sip

// Exact ground-lock: lowest boot bottom sits strictly flush on DECK_Y across every frame!
const minFoot=Math.min(bootBottomY(lHip,lKnee),bootBottomY(rHip,rKnee))
daniel.position.set(x,DECK_Y-minFoot,WALK_Z)
daniel.rotation.y=yaw

// Keep the milkshake strictly upright in Daniel's body frame & offset cleanly outside his right palm
// across every step, turn, and sip (zero hand-through-glass clipping).
daniel.updateMatrixWorld(true)
rightArm.el.getWorldQuaternion(_qEl)
body.getWorldQuaternion(_qBody)
cup.quaternion.copy(_qEl).invert().multiply(_qBody)
_vCup.copy(CUP_OFFSET).applyQuaternion(cup.quaternion)
cup.position.copy(HAND_LOCAL).add(_vCup)
  state.x=x
  state.sip=sip
  state.pause1=u>=5.2&&u<7.8?smooth(5.2,5.65,u)*smooth(7.8,7.35,u):0
  state.u=u
 })
 return state
}

// Sculpt the iconic Psychedelic Three-Eyed Surrealist Cat sitting cleanly on the front-left
// deck wing, watching Daniel Plainview pace and slurp his milkshake in utter bewilderment.
function psychedelicCat(g,danielState){
 const CAT_X=-1.38,CAT_Z=.22,CAT_YAW=1.12
 const FUR_WHITE=0xf4f0e4,FUR_SHADE=0xe3dccb
 const JACKET_GOLD=0xe09f24,JACKET_DARK=0xc48216,BUTTON_DARK=0x9c6210
 const COLLAR_CREAM=0xf8efc8
 const CRAVAT_CORAL=0xe06e7c,CRAVAT_DEEP=0xc75464
 const MASK_GOLD=0xe8a828,MASK_WARM=0xd69018
 const EYE_CORAL=0xe87282,EYE_CORAL_RIM=0xc85566
 const EYE_CYAN=0x3898c8,EYE_CYAN_LIGHT=0x76cff2
 const PUPIL_DARK=0x1b1520,SPEC_WHITE=0xfffdf8,NOSE_PINK=0xe06878
 const SWIRL_GOLD=0xe8a828,SWIRL_CORAL=0xe06e7c,SWIRL_BLUE=0x3898c8,SWIRL_CREAM=0xf6ebd0

 const smoothOrb=new T.SphereGeometry(1,14,10)
 const orb=(p,c,x,y,z,rx,ry=rx,rz=rx)=>mesh(p,smoothOrb,c,x,y,z,rx,ry,rz)
 const swirlRibbon=(p,c,pts,r0,r1)=>{
  for(let i=0;i<pts.length-1;i++){
   const f0=i/(pts.length-1),f1=(i+1)/(pts.length-1)
   const ra=lerp(r0,r1,f0),rb=lerp(r0,r1,f1)
   rod(p,c,pts[i],pts[i+1],ra,rb,8)
   orb(p,c,pts[i+1][0],pts[i+1][1],pts[i+1][2],rb*1.06)
  }
  orb(p,c,pts[0][0],pts[0][1],pts[0][2],r0*1.05)
 }

 const cat=G(g,CAT_X,DECK_Y,CAT_Z,CAT_YAW)
 cat.name='psychedelic-cat'
 cat.userData.live=true

 // 1. Grounded seated lower base, tucked white haunches & planted front paws (flush at y = 0).
 const baseSeat=cone(cat,JACKET_DARK,0,.036,-.018,.104,.112,.072,16)
 baseSeat.scale.z=.88
 for(const j of [-1,1]){
  // Tucked furry white haunches & grounded hind paws peeking beneath the jacket hem.
  orb(cat,FUR_WHITE,j*.090,.052,.014,.046,.048,.058)
  orb(cat,FUR_WHITE,j*.096,.020,.060,.029,.020,.042)
  for(const t of [-1,1])orb(cat,FUR_SHADE,j*.096+t*.010,.013,.094,.009,.011,.011)
  // Upright white cat forearms & neat front paws resting strictly flush on DECK_Y (y = 0).
  rod(cat,FUR_WHITE,[j*.066,.132,.072],[j*.054,.025,.114],.027,.022,10)
  orb(cat,FUR_WHITE,j*.054,.022,.122,.030,.022,.037)
  for(const t of [-1,0,1]){
   orb(cat,FUR_WHITE,j*.054+t*.013,.014,.152-Math.abs(t)*.005,.010,.012,.012)
  }
 }

 // 2. Curling white cat tail sweeping gracefully back & onto the deck (+x local stays well inside wing).
 const tailPivot=G(cat,.022,.048,-.092)
 tailPivot.name='cat-tail'
 tailPivot.userData.live=true
 const tailPts=[
  [0,0,0],[.050,.004,-.050],[.112,.020,-.076],[.168,.058,-.066],
  [.194,.116,-.032],[.178,.176,-.008],[.136,.212,-.020],[.116,.196,-.044],
 ]
 swirlRibbon(tailPivot,FUR_WHITE,tailPts,.024,.016)
 orb(tailPivot,FUR_SHADE,.112,.012,-.076,.019,.013,.019)

 // 3. Mustard-gold collared jacket, wide cream shirt collar & coral-pink ruffled cravat.
 const body=G(cat,0,.060,-.005)
 body.name='cat-body'
 body.userData.live=true

 const torso=cone(body,JACKET_GOLD,0,.114,-.005,.092,.118,.228,18)
 torso.scale.z=.88
 orb(body,JACKET_GOLD,0,.212,-.004,.112,.050,.086)
 // Cream shirt front visible inside the open jacket V.
 box(body,COLLAR_CREAM,0,.148,.078,.054,.138,.026)
 // Jacket lapels, side pockets & dark-gold buttons.
 for(const j of [-1,1]){
  orb(body,JACKET_GOLD,j*.095,.200,.004,.044,.042,.044)
  rod(body,JACKET_DARK,[j*.078,.218,.066],[j*.028,.090,.098],.020,.015,8)
  rod(body,JACKET_GOLD,[j*.068,.220,.068],[j*.024,.098,.099],.017,.013,8)
  const pocket=box(body,JACKET_DARK,j*.086,.064,.058,.044,.016,.024)
  pocket.rotation.y=j*.55
  // Draped mustard-gold sleeves curving down to meet the white cat wrists.
  rod(body,JACKET_GOLD,[j*.096,.202,.006],[j*.100,.118,.052],.037,.032,10)
  rod(body,JACKET_GOLD,[j*.100,.118,.052],[j*.070,.068,.084],.032,.029,10)
  const cuff=ring(body,JACKET_DARK,j*.070,.068,.084,.028,.009)
  cuff.rotation.set(.85,j*.35,0)
 }
 for(const by of [.088,.052])orb(body,BUTTON_DARK,0,by,.106,.009)

 // Wide pointed cream shirt collar flaring boldly over the jacket shoulders.
 cone(body,COLLAR_CREAM,0,.236,.006,.074,.090,.052,16)
 const neckRoll=ring(body,COLLAR_CREAM,0,.250,-.004,.078,.017)
 neckRoll.rotation.x=Math.PI*.5
 for(const j of [-1,1]){
  const wing=box(body,COLLAR_CREAM,j*.072,.222,.062,.088,.054,.018)
  wing.rotation.set(.38,-j*.42,-j*.34)
  const tip=cone(body,COLLAR_CREAM,j*.104,.202,.080,.003,.030,.054,4)
  tip.scale.z=.45
  tip.rotation.set(.52,-j*.32,-j*2.18)
 }

 // Coral-pink ruffled cravat / neck scarf nestled at the throat center.
 orb(body,CRAVAT_CORAL,0,.214,.090,.034,.028,.026)
 for(const j of [-1,1]){
  rod(body,CRAVAT_DEEP,[j*.058,.226,.064],[0,.214,.092],.017,.015,8)
 }
 const jabotTiers=[
  [.188,.098,.038,.022,.018,CRAVAT_CORAL],
  [.162,.102,.034,.020,.017,CRAVAT_DEEP],
  [.136,.100,.028,.018,.015,CRAVAT_CORAL],
 ]
 for(const [jy,jz,jw,jh,jd,col] of jabotTiers){
  orb(body,col,0,jy,jz,jw,jh,jd)
  for(const j of [-1,1]){
   const ruffle=orb(body,col===CRAVAT_CORAL?CRAVAT_DEEP:CRAVAT_CORAL,j*jw*.78,jy+.003,jz-.003,jw*.54,jh*.84,jd*.82)
   ruffle.rotation.z=-j*.32
  }
 }

 // 4. Expressive animated cat head (tracking Daniel with perplexed sideways tilt).
 const headPivot=G(body,0,.256,.014)
 headPivot.name='cat-head'
 headPivot.userData.live=true
 headPivot.rotation.order='YXZ'

 // White furry neck, cranium, plump cheeks & feline cheek fur tufts.
 cone(headPivot,FUR_WHITE,0,.016,-.006,.054,.064,.058,12)
 orb(headPivot,FUR_WHITE,0,.102,0,.128,.112,.110)
 for(const j of [-1,1]){
  orb(headPivot,FUR_WHITE,j*.104,.072,.036,.054,.048,.052)
  const tuftA=cone(headPivot,FUR_WHITE,j*.136,.066,.024,.003,.020,.044,5)
  tuftA.rotation.set(0,j*.25,-j*1.68)
  const tuftB=cone(headPivot,FUR_SHADE,j*.132,.088,.012,.003,.017,.036,5)
  tuftB.rotation.set(0,j*.20,-j*1.42)
 }

 // Pointy white cat ears (animated for confused ear-flatten during Daniel's milkshake sip).
 const makeEar=side=>{
  const ear=G(headPivot,side*.088,.182,-.010)
  ear.name=side<0?'cat-ear-r':'cat-ear-l'
  ear.userData.live=true
  orb(ear,FUR_WHITE,0,.004,0,.035,.024,.028)
  const outer=cone(ear,FUR_WHITE,0,.048,0,.005,.043,.102,6)
  outer.scale.z=.62
  const inner=cone(ear,0xeba0aa,0,.042,.013,.003,.025,.068,5)
  inner.scale.z=.44
  ear.rotation.set(.08,side*.16,-side*.26)
  return ear
 }
 const earL=makeEar(1),earR=makeEar(-1)

 // White muzzle pads, coral-pink nose, slightly-open perplexed mouth with tiny sharp teeth & whiskers.
 for(const j of [-1,1]){
  orb(headPivot,FUR_WHITE,j*.029,.056,.102,.034,.026,.030)
 }
 const nose=orb(headPivot,NOSE_PINK,0,.071,.125,.018,.013,.014)
 nose.rotation.x=.20
 const noseTip=cone(headPivot,NOSE_PINK,0,.064,.125,.011,.003,.011,5)
 noseTip.rotation.x=.22
 rod(headPivot,FUR_SHADE,[0,.062,.122],[0,.046,.118],.003,.0025,5)

 // Expressive slightly-open perplexed mouth with tiny sharp white canine fangs & incisors.
 orb(headPivot,PUPIL_DARK,0,.031,.102,.028,.021,.020)
 orb(headPivot,NOSE_PINK,0,.021,.112,.014,.008,.010)
 orb(headPivot,FUR_WHITE,0,.010,.098,.036,.018,.028)
 for(const j of [-1,1]){
  // Upper sharp white fangs pointing down.
  cone(headPivot,SPEC_WHITE,j*.017,.041,.117,.0048,.0010,.013,6)
  cone(headPivot,SPEC_WHITE,j*.006,.044,.119,.0035,.0014,.008,5)
  // Lower tiny sharp teeth pointing up.
  cone(headPivot,SPEC_WHITE,j*.011,.019,.114,.0010,.0038,.009,5)
 }

 // Crisp sweeping white whiskers (3 arched whiskers per cheek).
 for(const j of [-1,1]){
  for(let k=-1;k<=1;k++){
   const p0=[j*.054,.058+k*.010,.104]
   const p1=[j*.124,.062+k*.014,.108]
   const p2=[j*.190,.048+k*.018,.094]
   rod(headPivot,SPEC_WHITE,p0,p1,.0032,.0022,6)
   rod(headPivot,SPEC_WHITE,p1,p2,.0022,.0012,6)
  }
 }

 // 5. Dripping golden-mustard surrealist mask framing all three eyes + hanging paint drips.
 orb(headPivot,MASK_GOLD,0,.156,.078,.058,.052,.048)
 orb(headPivot,MASK_GOLD,0,.114,.088,.048,.036,.036)
 for(const j of [-1,1]){
  orb(headPivot,MASK_GOLD,j*.064,.116,.078,.064,.050,.048)
  orb(headPivot,MASK_WARM,j*.104,.122,.048,.038,.042,.042)
 }
 // 7 organic hanging golden-mustard paint drips trickling unevenly down cheeks & nose bridge.
 const drips=[
  [-.108,.098,.062,-.110,.052,.064,.012,MASK_WARM],
  [.108,.098,.062,.110,.060,.064,.011,MASK_WARM],
  [-.080,.092,.088,-.082,.056,.090,.013,MASK_GOLD],
  [.080,.092,.088,.082,.064,.090,.012,MASK_GOLD],
  [-.044,.096,.104,-.044,.074,.107,.010,MASK_GOLD],
  [.044,.096,.104,.044,.070,.107,.0105,MASK_WARM],
  [.008,.108,.114,.008,.084,.118,.0105,MASK_GOLD],
 ]
 for(const [x0,y0,z0,x1,y1,z1,r,col] of drips){
  rod(headPivot,col,[x0,y0,z0],[x1,y1,z1],r*.72,r*.88,8)
  orb(headPivot,col,x1,y1,z1,r,r*1.18,r*.92)
 }

 // 6. THREE iconic bulging round eyes: two big coral-pink outer eyes + cerulean-blue center third eye.
 const makeOuterEye=side=>{
  const eye=G(headPivot,side*.068,.114,.096)
  eye.name=side<0?'cat-eye-r':'cat-eye-l'
  eye.userData.live=true
  eye.rotation.y=side*.30
  ring(eye,MASK_WARM,0,0,-.004,.041,.009)
  orb(eye,EYE_CORAL,0,0,.006,.038,.037,.032)
  ring(eye,EYE_CORAL_RIM,0,0,.021,.029,.005)
  orb(eye,0x5ec0e4,0,0,.028,.019,.019,.010)
  orb(eye,PUPIL_DARK,0,0,.035,.0115,.0115,.007)
  orb(eye,SPEC_WHITE,side*.009,.012,.039,.0062)
  orb(eye,SPEC_WHITE,-side*.008,-.009,.038,.0032)
  return eye
 }
 const eyeL=makeOuterEye(1),eyeR=makeOuterEye(-1)

 const eyeC=G(headPivot,0,.158,.098)
 eyeC.name='cat-third-eye'
 eyeC.userData.live=true
 eyeC.rotation.x=-.14
 const thirdRim=ring(eyeC,MASK_WARM,0,0,-.003,.034,.008)
 thirdRim.scale.y=1.12
 orb(eyeC,EYE_CYAN,0,0,.006,.030,.034,.026)
 orb(eyeC,EYE_CYAN_LIGHT,0,0,.023,.018,.020,.009)
 orb(eyeC,PUPIL_DARK,0,0,.029,.0095,.0105,.006)
 orb(eyeC,SPEC_WHITE,.008,.011,.033,.0055)
 orb(eyeC,SPEC_WHITE,-.007,-.008,.032,.0028)

 // 7. Wild psychedelic surrealist crown swirl bursting compactly out the top of his head.
 const crown=G(headPivot,0,.190,-.004)
 crown.name='cat-crown-swirl'
 crown.userData.live=true
 // Melted organic base pools merging crown into mask.
 orb(crown,SWIRL_GOLD,0,.012,.006,.082,.034,.072)
 orb(crown,SWIRL_CORAL,-.038,.024,-.008,.048,.030,.046)
 orb(crown,SWIRL_BLUE,.038,.026,-.010,.046,.030,.044)
 // Sweeping psychedelic tendrils & curling volutes in golden-mustard, coral-pink, cerulean-blue & cream.
 swirlRibbon(crown,SWIRL_GOLD,[
  [.028,.016,.024],[.076,.050,.018],[.114,.098,-.004],[.094,.144,-.014],[.052,.146,.004],[.058,.118,.012]
 ],.026,.012)
 swirlRibbon(crown,SWIRL_CORAL,[
  [-.028,.018,.020],[-.080,.054,.010],[-.118,.102,-.010],[-.092,.146,-.016],[-.048,.140,.006],[-.058,.114,.012]
 ],.026,.012)
 swirlRibbon(crown,SWIRL_BLUE,[
  [0,.020,-.028],[.022,.072,-.054],[.010,.132,-.042],[-.014,.162,-.010],[.018,.154,.016]
 ],.025,.012)
 swirlRibbon(crown,SWIRL_CREAM,[
  [-.044,.024,.032],[-.070,.070,.032],[-.044,.114,.022]
 ],.015,.008)
 swirlRibbon(crown,SWIRL_GOLD,[
  [.046,.026,-.026],[.078,.072,-.038],[.046,.116,-.026]
 ],.016,.008)
 // Sculpted surrealist melted droplets accenting the crown silhouette.
 const crownBlobs=[
  [.098,.058,.034,.018,SWIRL_CORAL],
  [-.098,.056,.032,.018,SWIRL_BLUE],
  [.062,.132,-.042,.016,SWIRL_CORAL],
  [-.056,.132,-.044,.016,SWIRL_GOLD],
  [0,.156,.014,.015,SWIRL_CREAM],
 ]
 for(const [bx,by,bz,br,bc] of crownBlobs)orb(crown,bc,bx,by,bz,br,br*1.12,br)

 // Tiny miniature cat-head crest peeking cheekily out of the front-center of the psychedelic crown!
 const mini=G(crown,0,.084,.030)
 mini.name='cat-mini-crest'
 orb(mini,FUR_WHITE,0,0,0,.033,.029,.028)
 orb(mini,MASK_GOLD,0,.008,.018,.022,.012,.014)
 orb(mini,NOSE_PINK,0,-.005,.028,.0045,.0035,.004)
 orb(mini,EYE_CYAN,0,.015,.026,.0055)
 orb(mini,PUPIL_DARK,0,.015,.031,.0025)
 for(const j of [-1,1]){
  const me=cone(mini,FUR_WHITE,j*.022,.030,-.002,.002,.013,.028,5)
  me.rotation.z=-j*.28
  orb(mini,EYE_CORAL,j*.013,.005,.025,.0075)
  orb(mini,PUPIL_DARK,j*.013,.005,.031,.0032)
 }

 // 8. Hilariously perplexed animation tracking Daniel Plainview + extra bewilderment during milkshake sip!
 let catStartle=0
 const blinkPulse=(time,period,offset)=>{
  const ph=((time+offset)%period+period)%period
  return ph<.15?sin(ph/.15*Math.PI):0
 }
 moving(cat,(t,dt)=>{
  catStartle*=Math.exp(-Math.max(0,dt)*1.8)
  const dx=danielState.x-CAT_X
  const dz=WALK_Z-CAT_Z
  const sip=danielState.sip
  const pause1=danielState.pause1
  const bewilder=Math.min(1,sip+.35*pause1+catStartle)

  // Smoothly turn head to lock all three wide eyes directly onto Daniel as he paces the deck.
  const targetYaw=Math.atan2(dx,dz)-CAT_YAW
  const dist=Math.hypot(dx,dz)
  const lookUp=-Math.min(.28,Math.atan2(.42+.10*sip,dist)*.64)

  // Classic perplexed sideways head-tilt (~±0.26 rad), cranking even further during Daniel's milkshake sip!
  const baseTilt=.25*Math.tanh((danielState.x+.06)*1.4)+.030*sin(t*1.65)
  const sipExtraTilt=(.13*sip+.04*pause1+.12*catStartle)+.032*sin(t*8.8)*sip
  headPivot.rotation.y=targetYaw+.028*sin(t*1.35)
  headPivot.rotation.x=lookUp-.05*sip+.022*sin(t*2.1)
  headPivot.rotation.z=baseTilt+sipExtraTilt

  // Subtle confused forward lean & breathing on body (paws remain locked flush on DECK_Y).
  body.rotation.x=.025+.065*sip+.020*sin(t*1.9)
  body.rotation.z=.035*sip+.012*sin(t*1.1)
  body.scale.y=1+.014*cos(t*1.9)

  // Confused airplane-ear flatten intensifying right when Daniel lifts and slurps his milkshake.
  const earDrop=.22*bewilder+.03*sin(t*3.6)
  earL.rotation.z=-.26-earDrop
  earR.rotation.z=.26+earDrop
  earL.rotation.x=.08-.14*bewilder
  earR.rotation.x=.08-.14*bewilder

  // Independent blinking: stunned unblinking wide stare during peak sip + double-blink right after!
  const postSipBlink=danielState.u>=7.32&&danielState.u<7.72?Math.abs(sin((danielState.u-7.32)/.20*Math.PI)):0
  const outerBlink=sip>.35?0:Math.max(blinkPulse(t,3.9,.7),postSipBlink)
  const thirdBlink=sip>.55?0:blinkPulse(t,5.3,2.1)
  const outerWide=1+.09*bewilder
  const thirdWide=1+.13*bewilder
  eyeL.scale.set(outerWide,Math.max(.08,outerWide*(1-.90*outerBlink)),1)
  eyeR.scale.set(outerWide,Math.max(.08,outerWide*(1-.90*outerBlink)),1)
  eyeC.scale.set(thirdWide,Math.max(.08,thirdWide*(1-.90*thirdBlink)),1)

  // Subtle surrealist crown sway & bewildered tail quiver.
  crown.rotation.z=-.045*sin(t*2.4)-.04*sip*sin(t*7.2)
  crown.scale.y=1+.022*sin(t*2.2)+.03*sip
  tailPivot.rotation.y=.10*sin(t*1.8)+.09*sin(t*7.4)*bewilder
  tailPivot.rotation.z=.045*cos(t*1.4)+.04*cos(t*8.2)*bewilder
 })

 hot(g,CAT_X,DECK_Y+.38,CAT_Z,.48,'Perplexed Cat','Three wide eyes locked on Daniel Plainview, utterly bewildered by the milkshake.',()=>{
  catStartle=1
 })
}

function oilDerrick(){
 const th=RIG_DEG*Math.PI/180
 const g=G(world,RIG_R*sin(th),RIG_Y,RIG_R*cos(th),RIG_YAW,RIG_SCALE)
 g.name='oil-derrick-site'

 cliffFoundation(g)
 platform(g)
 const sheave=derrick(g,DERRICK_X,DERRICK_Z)
 wellhead(g,DERRICK_X,DERRICK_Z)
 const getStroke=pumpJack(g,DERRICK_X,DERRICK_Z,sheave)
 flareStack(g,FLARE_X,FLARE_Z,getStroke)
 campDetail(g)
 const danielState=pacedDaniel(g)
 district(1850041222,()=>psychedelicCat(g,danielState))

 hot(g,.02,1.15,.16,2.05,'Oil Derrick','The walking beam nods through dusk as Daniel paces the deck and listens to the rock.',()=>{
  flareSurge=1.15
 })
}

export function windmill(fence){
 // Keep summit 'mill-site', fence ring, robin perch (for spring.js), and mink pennant intact.
 const site=G(world,1.51,3.456,-.019)
 site.name='mill-site'
 const boundary=G(site,0,0,0,.703)
 fence(boundary,Array.from({length:11},(_,i)=>{let a=-1.41+i*.417;return[1.462*sin(a),0,1.366*cos(a)]}))
 const perch=-1.41
 robin(boundary,1.462*sin(perch),.423,1.366*cos(perch),-.557,1.131,.39)
 pennant()
 district(1850040888,()=>summitLookout(site))

 // Build the relocated cliffside Oil Derrick + Daniel inside its own isolated RNG district.
 district(1850040999,oilDerrick)
}
