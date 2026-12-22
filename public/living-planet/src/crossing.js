import {T,G,V,world,box,rod,beam,cone,ring,rock,lamp,light,wood,grain,bark,brass,pick,rand,sin,cos,step,mix,TAU,district,moving,hot,grid,ivory,ball} from './kit.js'
import {stoneBlock} from './approach.js'

export const bridgeLevel=-.428
const h=bridgeLevel,u0=-1.222,u1=1.221,len=u1-u0
const catenary=t=>.661*(Math.cosh(1.58*(t-.5))-Math.cosh(.79))
export function bridgePoint(t,side=0){
 const a=.0598
 return V(u0+t*len-a*side,h+catenary(t),5.221+.146*t+side)
}

function peg(p,at,height=.436){
 const high=at.clone(),low=at.clone()
 high.y+=height;low.y-=.152
 rod(p,wood,low.toArray(),high.toArray(),.049,.043,9)
 cone(p,bark,high.x,high.y,high.z,.049,.048,.038)
 cone(p,brass,high.x,high.y+.019,high.z,.036,.046,.018)
 for(let i of [0,1,2,3])cone(p,0xcd9e69,high.x,high.y-.069-.017*i,high.z,.05,.05,.016,11)
 high.y-=.086
 return high
}
function rope(p,a,b,dip=.042,r=.018){
 let last=a
 for(let i=1;i<=7;i++){
  const q=a.clone().lerp(b,i/7)
  q.y-=dip*sin(Math.PI*i/7)
  rod(p,0xc29864,last.toArray(),q.toArray(),r)
  last=q
 }
}
function landing(p){
 // First three risers face along the bridge. The final landing is
 // trimmed to the rotated front plank of the campsite.
 const edges=[1.221,1.368,1.515,1.662,1.822,1.982,2.131]
 const rear=x=>5.113-(x-1.405)*Math.tan(.170407)
 for(let i=0;i<edges.length-1;i++){
  const a=edges[i],b=edges[i+1],y=h+(Math.min(i,3)+1)*.10025
  const bounds=[[a,i===0?5.081:rear(a)+.009],[a,5.668],[b,5.668],[b,rear(b)+.009]]
  const line=(height,inset)=>bounds.map(([x,z],j)=>{
   const [u,v]=bounds[(j+2)%4]
   return [x+inset*(u-x),height,z+inset*(v-z)]
  })
  const m=stoneBlock(p,pick([0xb27542,wood,grain]),line(y-.139,.007),line(y-.012,.007),line(y,.028))
  m.name='camp-tread'
  for(let z of [rear(a)+.068,5.612])cone(p,bark,(a+b)/2,y+.002,z,.012,.012,.004,7)
 }
 for(let z of [5.203,5.558]){
  beam(p,bark,[1.193,-.542,z],[1.717,-.151,z],.081,.101)
  beam(p,bark,[1.709,-.16,z],[2.129,-.16,z],.094,.124)
 }
 const corner=V(2.116,-.027,5.608)
 const b=peg(p,V(1.696,-.027,5.608),.361),c=peg(p,corner,.361)
 rope(p,b,c,.027)
 rope(p,b,V(1.207,-.025,5.633),.081)
 const d=peg(p,V(2.116,-.027,5.255),.351)
 rope(p,c,d,.023)
 for(const u of [1.691,2.067])beam(p,wood,[u,-.179,5.529],[u,-.682,4.834],.079)
}
export function suspension(){
 // Local +x travels from the hammock to the camp. Local +z faces out.
 const p=G(world,0,0,0,Math.PI)
 p.name='suspension-bridge';p.userData.live=true
 const n=17
 for(let i=0;i<n;i++){
  const t=(i+.5)/n,a=bridgePoint(i/n),b=bridgePoint((i+1)/n),v=bridgePoint(t)
  const plank=G(p,v.x,v.y,v.z,-.0597)
  plank.rotation.order='YXZ'
  plank.rotation.z=Math.atan2(b.y-a.y,len/n)
  box(plank,pick([wood,0xb56e3e,grain,0x90512c]),0,-.043,0,a.distanceTo(b)-.005,.086,.608)
  for(let j of [-1,1])cone(plank,bark,0,.001,.237*j,.012,.012,.004)
 }
 for(let j of [-1,1]){
  let last=null
  for(let i=0;i<=4;i++){
   const t=i*.25,at=bridgePoint(t,j*.267)
   const q=peg(p,at,i===0||i===4?.511:.396)
   if(last){
    rope(p,last,q,.057,.019)
    const h=V(0,.17,0)
    rope(p,last.clone().sub(h),q.clone().sub(h),.052,.013)
    for(let k=1;k<4;k++){
     const u=k/4,r=last.clone().lerp(q,u),d=.057*sin(u*Math.PI)
     r.y-=d
     const bottom=bridgePoint(t-.25+.25*u,j*.266)
     bottom.y-=.047
     rod(p,0x95633f,r.toArray(),bottom.toArray(),.009)
    }
   }
   last=q
  }
  let a=bridgePoint(0,.236*j);a.y-=.094
  for(let i=1;i<=n;i++){
   const b=bridgePoint(i/n,.236*j);b.y-=.094
   rod(p,bark,a.toArray(),b.toArray(),.043)
   a=b
  }
  const te=bridgePoint(1,.244*j),th=bridgePoint(0,.244*j)
  for(const [pt,dir] of [[te,1],[th,-1]]){
   const base=pt.clone();base.y-=.646
   rod(p,wood,pt.toArray(),base.toArray(),.069)
   const brace=pt.clone().add(V(-.428*dir,-.283,0))
   beam(p,bark,base.toArray(),brace.toArray(),.077)
   beam(p,wood,base.toArray(),[pt.x+.41*dir,-.739,pt.z-.236],.095)
  }
 }
 landing(p)
}

function sling(p){
 const g=G(p,0,.875,-.136)
 g.name='hammock'
 const half=.707
 const cloth=(u,v)=>{
  const f=Math.sin(u*Math.PI),curve=v*2-1
  return [(u-.5)*1.226,-.082-f*(.572-.162*curve*curve),curve*.282*(.482+.518*f)]
 }
 for(const face of [-1,1]){
  grid(g,0xffffff,38,18,(u,v)=>{
   const [x,y,z]=cloth(u,v)
   const edge=Math.abs(v-.5)
   const color=edge>.464?0xc46a3b:edge>.409?0xcd874f:
     Math.abs(u-.191)<.02||Math.abs(u-.809)<.02?0xffcb78:0xffe6c0
   return [x,y+.008*face,z,new T.Color(color)]
  },face<0)
 }
 for(let j of [-1,1]){
  const target=V(half*j,0,0)
  const u=j===-1?0:1
  rod(g,wood,cloth(u,0),cloth(u,1),.017)
  for(let k=0;k<7;k++)rod(g,0xd5aa76,cloth(u,k/6),target.toArray(),.006)
  for(let k=1;k<=24;k++)rod(g,0xe4b779,cloth((k-1)/24,u),cloth(k/24,u),.012)
  for(let k=2;k<18;k++){
   const [x,y,z]=cloth(k/20,u)
   rod(g,0xffe1aa,[x,y,z],[x+.01,y-.059,z+.017*j],.007,.003)
  }
 }
 // The embroidered cushion is part of the swinging frame.
 const cushion=G(g,-.307,-.425,-.018)
 cushion.rotation.z=-.781
 ball(cushion,0xd56039,0,0,0,.166,.069,.189)
 for(const x of [-.086,.086])ball(cushion,0xffcb76,x,.034,0,.011,.032,.137)
 sleepingRobot(g,p)
 let now=0,start=-40
 moving(g,t=>{
  now=t
  const dt=t-start
  g.rotation.x=.058*sin(t*1.706)+.384*Math.exp(-dt*.396)*sin(dt*3.811)
 })
 hot(p,0,.432,-.085,.509,'Hammock','A little retro tin robot snoozing peacefully in the shade — tap to give the hammock a gentle rock.',()=>start=now)
}

let sleepZTex=null
function zTexture(){
 if(sleepZTex)return sleepZTex
 if(typeof document==='undefined')return null
 const cn=document.createElement('canvas');cn.width=cn.height=128
 const ctx=cn.getContext('2d')
 if(!ctx)return null
 ctx.clearRect(0,0,128,128)
 // Soft warm night-readable halo behind the crisp vintage Z glyph.
 const grd=ctx.createRadialGradient(64,64,10,64,64,58)
 grd.addColorStop(0,'rgba(255,244,214,0.34)')
 grd.addColorStop(0.55,'rgba(255,236,196,0.12)')
 grd.addColorStop(1,'rgba(255,236,196,0)')
 ctx.fillStyle=grd;ctx.fillRect(0,0,128,128)
 // Bold retro-block Z drawn with dark espresso outline + warm cream-ivory fill
 // so it reads cleanly against both daylight blue sky and midnight stars.
 ctx.lineJoin='round';ctx.lineCap='round'
 const trace=()=>{
  ctx.beginPath()
  ctx.moveTo(28,30);ctx.lineTo(100,30);ctx.lineTo(100,47)
  ctx.lineTo(54,84);ctx.lineTo(102,84);ctx.lineTo(102,102)
  ctx.lineTo(26,102);ctx.lineTo(26,85);ctx.lineTo(72,48)
  ctx.lineTo(28,48);ctx.closePath()
 }
 trace()
 ctx.strokeStyle='#24191e';ctx.lineWidth=13;ctx.stroke()
 ctx.fillStyle='#fff8e8';ctx.fill()
 // Subtle inner highlight along the top bar.
 ctx.fillStyle='rgba(255,255,255,0.65)'
 ctx.fillRect(32,33,64,5)
 sleepZTex=new T.CanvasTexture(cn)
 sleepZTex.colorSpace=T.SRGBColorSpace
 return sleepZTex
}

function roundedBox(parent,col,x,y,z,w,h,d,r){
 const iw=Math.max(.004,w-2*r),id=Math.max(.004,d-2*r)
 box(parent,col,x,y,z,iw,h,d)
 box(parent,col,x,y,z,w,h,id)
 for(const sx of [-1,1])for(const sz of [-1,1]){
  cone(parent,col,x+sx*(w*.5-r),y,z+sz*(d*.5-r),r,r,h,8)
 }
}

function ribbedSegment(parent,a,b,r,segs,redCol,blueCol){
 const va=V(...a),vb=V(...b),dir=vb.clone().sub(va)
 const len=dir.length()
 if(len<1e-5)return
 rod(parent,0x2a313a,a,b,r*.72,r*.72,8)
 const up=V(0,1,0),quat=new T.Quaternion().setFromUnitVectors(up,dir.clone().normalize())
 const segH=len/segs*.78
 for(let i=0;i<segs;i++){
  const f=(i+.5)/segs
  const pt=va.clone().lerp(vb,f)
  const col=i%2===0?redCol:blueCol
  const c=cone(parent,col,pt.x,pt.y,pt.z,r,r,segH,10)
  c.quaternion.copy(quat)
 }
}

function pincerHand(parent,x,y,z,rx,ry,rz,redCol,silverCol){
 const h=G(parent,x,y,z)
 h.rotation.set(rx,ry,rz)
 cone(h,redCol,0,0,0,.021,.021,.018,10)
 box(h,silverCol,0,.014,0,.034,.012,.016)
 for(const s of [-1,1]){
  rod(h,silverCol,[s*.015,.018,0],[s*.022,.036,0],.0065,.006,7)
  rod(h,silverCol,[s*.022,.036,0],[s*.010,.050,0],.0055,.0045,7)
 }
 return h
}

function sleepingRobot(hammockClothGroup,landingParent=hammockClothGroup.parent){
 return district(17369,()=>{
  const TIN_BLUE=0x5db6d6
  const TIN_BLUE_DEEP=0x4496b5
  const TIN_MINT=0xd4e8d8
  const TIN_RED=0xb82428
  const TIN_RED_DARK=0x88171b
  const EYE_RED=0xa82024
  const DARK_IRON=0x1e2228
  const SILVER=0xcfd6dc
  const METER_CYAN=0x62d2e8
  const SCOPE_AMBER=0xe8a838

  // Nestled cleanly inside the hammock catenary cradle:
  // +y in bot = toward hammock -x (head on cushion); +z in bot = hammock +y (face/chest up);
  // +x in bot = hammock -z (robot's left, inner side); -x in bot = hammock +z (robot's right, viewer side).
  const cradle=G(hammockClothGroup,.118,-.504,.002)
  cradle.name='sleeping-robot-cradle'
  cradle.rotation.x=.24

  const bot=G(cradle,0,0,0)
  bot.name='sleeping-tin-robot'
  bot.rotation.order='YXZ'
  bot.rotation.y=Math.PI*.5
  bot.rotation.x=-Math.PI*.5

  // Live breathing upper body (torso + arms + head) synced to hammock sway.
  const torso=G(bot,0,0,0)
  torso.name='robot-torso'
  torso.userData.live=true
  const torsoBasePitch=.39
  torso.rotation.x=torsoBasePitch

  // Chunky crimson-red riveted waist belt.
  roundedBox(torso,TIN_RED,0,.014,0,.208,.056,.132,.020)
  box(torso,TIN_RED_DARK,0,-.015,0,.198,.008,.126)
  box(torso,TIN_RED_DARK,0,.043,0,.198,.008,.126)
  box(torso,SILVER,0,.014,.069,.048,.038,.012)
  box(torso,DARK_IRON,0,.014,.074,.026,.020,.005)
  for(const sx of [-1,1]){
   ball(torso,SILVER,sx*.056,.014,.068,.0065)
   ball(torso,SILVER,sx*.090,.014,.060,.0065)
   ball(torso,SILVER,sx*.106,.014,0,.0065)
  }

  // Boxy sky-blue stamped-tin torso casing with rounded edges.
  roundedBox(torso,TIN_BLUE,0,.152,0,.224,.214,.136,.018)
  box(torso,TIN_BLUE_DEEP,0,.260,0,.196,.010,.114)
  for(const sx of [-1,1]){
   for(let k=0;k<3;k++){
    box(torso,TIN_BLUE_DEEP,sx*.114,.118+k*.032,0,.005,.011,.064)
   }
  }

  // Pale mint-cream riveted chest plate.
  box(torso,TIN_BLUE_DEEP,0,.152,.069,.186,.182,.008)
  box(torso,TIN_MINT,0,.152,.073,.176,.172,.010)
  for(const sx of [-1,1])for(const sy of [.078,.226]){
   ball(torso,SILVER,sx*.076,sy,.079,.0055)
  }

  // Backlit turquoise-blue chest meter display + 4 vertical dial bars.
  box(torso,DARK_IRON,0,.193,.079,.134,.044,.010)
  const meterMat=new T.MeshBasicMaterial({color:METER_CYAN})
  const meterPane=new T.Mesh(new T.BoxGeometry(.122,.034,.005),meterMat)
  meterPane.position.set(0,.193,.0835)
  meterPane.castShadow=false;meterPane.receiveShadow=false
  torso.add(meterPane)
  box(torso,DARK_IRON,0,.181,.0865,.110,.0035,.003)
  const barHeights=[.015,.024,.018,.027]
  for(let i=0;i<4;i++){
   const bx=-.039+i*.026,bh=barHeights[i]
   box(torso,DARK_IRON,bx,.182+bh*.5,.087,.009,bh,.004)
   if(i===3)box(torso,TIN_RED,bx,.182+bh-.003,.0878,.010,.006,.004)
  }

  // Recessed dark oscilloscope screen with pulsing warm amber sine wave.
  box(torso,SILVER,0,.113,.079,.084,.054,.008)
  box(torso,DARK_IRON,0,.113,.081,.076,.046,.008)
  const scopeMat=new T.MeshBasicMaterial({color:SCOPE_AMBER})
  const scopeGroup=G(torso,0,.113,.0865)
  scopeGroup.name='robot-oscilloscope-wave'
  scopeGroup.userData.live=true
  const scopeSegs=12,waveW=.064
  const scopeSegGeo=new T.BoxGeometry(waveW/scopeSegs*1.28,.0046,.0035)
  const scopeDots=[]
  for(let i=0;i<scopeSegs;i++){
   const u=(i+.5)/scopeSegs
   const seg=new T.Mesh(scopeSegGeo,scopeMat)
   seg.position.set((u-.5)*waveW,.012*sin(u*TAU*1.15),0)
   seg.castShadow=false;seg.receiveShadow=false
   scopeGroup.add(seg)
   scopeDots.push([seg,u])
  }

  // Two round silver dial knobs flanking the oscilloscope.
  for(const sx of [-1,1]){
   const kx=sx*.065,ky=.113
   const washer=cone(torso,DARK_IRON,kx,ky,.079,.0175,.0175,.006,12)
   washer.rotation.x=Math.PI*.5
   const knob=cone(torso,SILVER,kx,ky,.084,.0145,.0155,.011,12)
   knob.rotation.x=Math.PI*.5
   const tick=box(torso,DARK_IRON,kx+sx*.004,ky+.004,.090,.0035,.010,.003)
   tick.rotation.z=-sx*.55
   ball(torso,TIN_RED,kx-sx*.005,ky-.005,.090,.0032)
  }

  // Ribbed silver/iron neck connecting torso to head.
  cone(torso,DARK_IRON,0,.279,.002,.031,.033,.038,10)
  for(let k=0;k<3;k++)cone(torso,SILVER,0,.268+k*.010,.002,.040,.040,.006,12)

  // Boxy rounded tin head propped cozily on the embroidered terracotta cushion.
  const head=G(torso,0,.296,.008)
  head.name='robot-head'
  head.userData.live=true
  head.scale.setScalar(1.10)
  head.rotation.order='YXZ'
  const headBasePitch=.48
  head.rotation.x=headBasePitch
  head.rotation.y=-.42
  head.rotation.z=.05
  // Sky-blue rounded tin head shell.
  roundedBox(head,TIN_BLUE,0,.086,0,.206,.164,.148,.022)
  box(head,TIN_BLUE,0,.171,0,.166,.011,.112)
  box(head,TIN_BLUE_DEEP,0,.004,0,.176,.008,.120)

  // Pale mint-cream front faceplate + corner rivets.
  box(head,TIN_BLUE_DEEP,0,.086,.073,.172,.134,.008)
  box(head,TIN_MINT,0,.086,.077,.164,.126,.010)
  for(const sx of [-1,1])for(const sy of [.032,.140]){
   ball(head,SILVER,sx*.071,sy,.083,.0045)
  }

  // Crimson-red over-the-head band + round ear-cup headphones.
  const bandPts=[]
  for(let i=0;i<=10;i++){
   const a=Math.PI*(i/10)
   bandPts.push([cos(a)*.114,.096+sin(a)*.093,0])
  }
  for(let i=0;i<bandPts.length-1;i++){
   rod(head,TIN_RED,bandPts[i],bandPts[i+1],.0145,.0145,8)
  }
  box(head,TIN_RED,0,.186,0,.118,.018,.040)
  for(const sx of [-1,1]){
   box(head,SILVER,sx*.111,.132,0,.014,.024,.026)
   const pad=cone(head,TIN_RED_DARK,sx*.107,.086,0,.045,.045,.016,14)
   pad.rotation.z=Math.PI*.5
   const cup=cone(head,TIN_RED,sx*.120,.086,0,.041,.043,.020,14)
   cup.rotation.z=Math.PI*.5
   ball(head,TIN_RED,sx*.128,.086,0,.015,.035,.035)
   const hub=cone(head,SILVER,sx*.141,.086,0,.015,.015,.007,12)
   hub.rotation.z=Math.PI*.5
  }

  // Two round dark-crimson sleepy eyes with half-closed drowsy eyelids & subtle warm night glow.
  const eyeMat=new T.MeshLambertMaterial({color:EYE_RED,emissive:0x8e1418,emissiveIntensity:.58})
  const eyeGeo=new T.SphereGeometry(1,12,9)
  for(const sx of [-1,1]){
   const ex=sx*.044,ey=.108
   const bezel=cone(head,SILVER,ex,ey,.084,.0275,.0275,.007,14)
   bezel.rotation.x=Math.PI*.5
   const eye=new T.Mesh(eyeGeo,eyeMat)
   eye.position.set(ex,ey,.087)
   eye.scale.set(.0235,.0235,.0095)
   eye.castShadow=false;eye.receiveShadow=false
   head.add(eye)
   // Drowsy upper eyelid half-closing the round crimson eye.
   const lid=box(head,TIN_BLUE_DEEP,ex,ey+.013,.0925,.050,.017,.011)
   lid.rotation.z=-sx*.08
   const lash=box(head,DARK_IRON,ex,ey+.004,.094,.048,.004,.008)
   lash.rotation.z=-sx*.08
  }
  // Small dark triangular nose (apex pointing cleanly up).
  const nose=cone(head,DARK_IRON,0,.076,.086,.013,.013,.011,3)
  nose.rotation.x=-Math.PI*.5

  // Wide dark rectangular grille mouth with vertical silver grille teeth.
  box(head,SILVER,0,.044,.083,.104,.028,.008)
  box(head,DARK_IRON,0,.044,.086,.096,.021,.008)
  for(let i=-2;i<=2;i++){
   box(head,SILVER,i*.016,.044,.0895,.004,.019,.005)
  }
  box(head,SILVER,0,.044,.089,.092,.003,.004)

  // Relaxed sleeping arms with crimson shoulder caps & ribbed crimson/blue accordion sleeves.
  for(const sx of [-1,1]){
   ball(torso,TIN_RED,sx*.124,.214,.002,.033,.034,.033)
   const bolt=cone(torso,SILVER,sx*.154,.214,.002,.011,.011,.007,10)
   bolt.rotation.z=Math.PI*.5
  }
  // Robot left arm (+x, inner side): tucked lazily up behind/beside his tin head on the cushion.
  const lSh=[.134,.218,.002],lEl=[.172,.286,.004],lWr=[.118,.356,.032]
  ribbedSegment(torso,lSh,lEl,.022,4,TIN_RED,TIN_BLUE)
  ball(torso,TIN_RED,...lEl,.024)
  ribbedSegment(torso,lEl,lWr,.020,4,TIN_BLUE,TIN_RED)
  pincerHand(torso,lWr[0],lWr[1],lWr[2],.15,0,.78,TIN_RED,SILVER)

  // Robot right arm (-x, viewer side): resting casually along his side & across his crimson belt
  // (strictly below the chest meters so the turquoise display & amber oscilloscope stay 100% unobstructed).
  const rSh=[-.134,.210,.002],rEl=[-.158,.112,.012],rWr=[-.076,.028,.076]
  ribbedSegment(torso,rSh,rEl,.022,4,TIN_RED,TIN_BLUE)
  ball(torso,TIN_RED,...rEl,.024)
  ribbedSegment(torso,rEl,rWr,.020,4,TIN_BLUE,TIN_RED)
  pincerHand(torso,rWr[0],rWr[1],rWr[2],.22,-.35,-1.18,TIN_RED,SILVER)

  // Boxy sky-blue tin legs & chunky crimson boots extending along the rising +x hammock curve.
  const legs=[
   {sx:1,hipX:.058,thighRx:-.60,thighRz:.05,shinRx:-.32,shinRy:-.06,footRx:.06,footRz:.07},
   {sx:-1,hipX:-.052,thighRx:-.72,thighRz:-.03,shinRx:-.28,shinRy:.08,footRx:.08,footRz:-.08}
  ]
  for(const L of legs){
   const hip=G(bot,L.hipX,-.026,-.004)
   hip.rotation.order='YXZ'
   hip.rotation.x=L.thighRx
   hip.rotation.z=L.thighRz
   const axle=cone(hip,DARK_IRON,0,0,0,.022,.022,.042,10)
   axle.rotation.z=Math.PI*.5
   roundedBox(hip,TIN_BLUE,0,-.074,0,.064,.134,.066,.011)
   box(hip,TIN_MINT,0,-.074,.034,.038,.082,.005)
   ball(hip,TIN_RED,0,-.148,0,.029,.028,.029)

   const shin=G(hip,0,-.148,0)
   shin.rotation.order='YXZ'
   shin.rotation.x=L.shinRx
   shin.rotation.y=L.shinRy
   roundedBox(shin,TIN_BLUE,0,-.076,0,.058,.140,.060,.010)
   box(shin,TIN_BLUE_DEEP,0,-.076,0,.062,.016,.064)
   cone(shin,SILVER,0,-.150,0,.030,.030,.014,12)

   // Chunky crimson-red tin boot resting relaxed at the foot end of the hammock.
   const boot=G(shin,0,-.164,0)
   boot.rotation.x=L.footRx
   boot.rotation.z=L.footRz
   roundedBox(boot,TIN_RED,0,-.022,.024,.068,.048,.112,.014)
   box(boot,TIN_RED_DARK,0,-.048,.024,.070,.010,.114)
   box(boot,SILVER,0,-.020,.080,.048,.022,.008)
   ball(boot,SILVER,L.sx*.035,-.018,0,.0055)
  }

  // Three crisp rising, gently drifting "Z" sprites floating up from above his tin head
  // in the upright hammock-landing frame so they drift skyward naturally even when rocked.
  const zzz=G(landingParent,0,0,0)
  zzz.name='robot-sleep-zzz'
  zzz.userData.live=true
  zzz.userData.noCastShadow=true
  zzz.userData.noReceiveShadow=true
  const tex=zTexture()
  const zSprites=[]
  for(let i=0;i<3;i++){
   const mat=new T.SpriteMaterial({map:tex,transparent:true,depthWrite:false,opacity:0})
   const sp=new T.Sprite(mat)
   sp.name='robot-z-'+i
   sp.castShadow=false;sp.receiveShadow=false
   sp.userData.live=true
   zzz.add(sp)
   zSprites.push(sp)
  }

  // Forehead/mouth origin in hammockClothGroup's local frame for Z emission.
  // Drifts gently up and toward the open center between the oak canopy and lantern post.
  const headEmitLocal=V(-.055,-.215,.220)
  const pivotY=.875,pivotZ=-.136
  const scopeColor=new T.Color()

  moving(torso,t=>{
   // Calm 4.8s sleeping breath cycle.
   const cycle=t*TAU/4.8
   const inhale=.5-.5*cos(cycle)
   torso.position.z=.0075*inhale
   torso.rotation.x=torsoBasePitch+.022*inhale
   head.rotation.x=headBasePitch-.026*inhale+.012*sin(cycle*.5)
   // Gentle warm amber oscilloscope sine wave & sleepy crimson eye pulse.
   const pulse=.84+.16*sin(t*2.45)
   scopeColor.setHex(SCOPE_AMBER).multiplyScalar(pulse)
   scopeMat.color.copy(scopeColor)
   for(let i=0;i<scopeDots.length;i++){
    const [seg,u]=scopeDots[i]
    seg.position.y=.0125*sin(u*TAU*1.15-t*1.65)*(.88+.12*inhale)
   }
   eyeMat.emissiveIntensity=.48+.24*(.5+.5*sin(cycle))

   // Track live hammock swing angle for the Z spawn point, then drift vertically upward
   // into the open sky alcove between the oak tree and lantern post.
   const rx=hammockClothGroup.rotation.x
   const ox=headEmitLocal.x
   const oy=pivotY+headEmitLocal.y*cos(rx)-headEmitLocal.z*sin(rx)
   const oz=pivotZ+headEmitLocal.y*sin(rx)+headEmitLocal.z*cos(rx)
   for(let i=0;i<3;i++){
    const sp=zSprites[i]
    const u=((t/4.8+i/3)%1+1)%1
    const rise=.07+u*.58
    const driftX=.28*u+.045*sin(u*TAU+i*2.1)
    const driftZ=.16*u+.028*cos(u*TAU*.85+i*1.6)
    sp.position.set(ox+driftX,oy+rise,oz+driftZ)
    const s=u<.55?mix(.44,1.0,step(0,.55,u)):mix(1.0,.85,step(.55,1,u))
    sp.scale.setScalar(.195*s)
    sp.material.opacity=.94*step(0,.14,u)*(1-step(.72,1,u))
    sp.material.rotation=.16*sin(u*TAU+i*1.9)-.07
   }
  })
  return bot
 })
}
export function hammock(tree){
 const p=G(world,2.106,bridgeLevel,-5.10,Math.PI)
 p.name='hammock-landing';p.userData.live=true
 for(let i=0;i<12;i++){
  const x=(i-5.5)*.147
  const edge=.451-.063*step(.4,.87,-x)
  box(p,pick([wood,grain,0xa56232,0xbe7743]),x,-.042,(edge-.449)*.5,.141,.084,edge+.449)
  for(const z of [edge-.071,-.388])cone(p,bark,x,.002,z,.011,.011,.004,6)
 }
 for(const z of [-.291,.301])box(p,bark,0,-.128,z,1.709,.107,.078)
 for(const x of [-.651,-.276,.274,.714]){
  const a=V(x,-.137,.343),b=V(x,-.772,-.181)
  beam(p,wood,a.toArray(),b.toArray(),.092)
  rod(p,bark,[x,-.116,-.176],b.toArray(),.056)
 }
 // Stone toe follows the curved side of the planet, under the planks.
 for(const [x,z] of [[1.286,-5.119],[1.769,-5.174],[2.183,-5.069],[2.623,-5.022],[2.847,-4.794]]){
  for(let i=0;i<4;i++){
   const r=1-.02*i
   rock(world,pick([0x796958,0x896852,0x93765c,0x80674e]),x*r,-.831-i*.373,z*r,.342,.317,.337)
  }
  rock(world,0x768536,x,-.583,z-.131,.286,.081,.211)
 }
 for(const j of [-1,1]){
  const x=.742*j
  rod(p,bark,[x,-.14,-.136],[x,1.046,-.136],.059)
  for(let k=0;k<5;k++)cone(p,0xc68c4b,x,.831+.022*k,-.136,.068,.068,.019)
  cone(p,grain,x,1.033,-.136,.067,.069,.041)
 }
 sling(p)
 lamp(p,.742,1.175,-.136,.831)
 light(p,.742,1.133,-.103,.729,1.951)
 const oak=tree(2.924,-5.014,.783,'oak',-.525)
 oak.scale.z*=.783
}
