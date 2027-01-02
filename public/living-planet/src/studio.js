import {studio,earcupNotes} from './listening.js'
import {T,G,V,box,cone,rod,beam,ball,ring,rock,mesh,moving,district,wood,grain,bark,ivory,brass,ink,sin,cos,mix,step,TAU} from './kit.js'
import {MINK_BONES as B} from './folk.js'

import {typePose,gpuState} from './starwork.js'

// Seat, paws and keyboard share a frame. Local +z points to the screen.
const scale=1.04
const chestnut=0x713c27,cushion=0xb94a21,trim=0xe58b46,shoe=0x402521
export function studioFrame(room){
 sdTowerRig(room)
 const frame=G(room,.358,B.seatY,.341,-2.205,scale)
 frame.name='studio-seat-frame'
 return frame
}
function pillow(p,c,x,y,z,w,h,d,r){
 let f=new T.Shape(),l=-w/2+r,b=-h/2+r
 f.moveTo(l+r,b);f.lineTo(-l-r,b);f.quadraticCurveTo(-l,b,-l,b+r)
 f.lineTo(-l,-b-r);f.quadraticCurveTo(-l,-b,-l-r,-b)
 f.lineTo(l+r,-b);f.quadraticCurveTo(l,-b,l,-b-r)
 f.lineTo(l,b+r);f.quadraticCurveTo(l,b,l+r,b)
 let geo=new T.ExtrudeGeometry(f,{depth:d-2*r,bevelSize:r,bevelThickness:r,bevelSegments:3,curveSegments:4})
 geo.center()
 return mesh(p,geo,c,x,y,z)
}
export function chair(frame){
 const p=G(frame),floorY=(.04-B.seatY)/scale
 p.name='studio-chair'
 // Four splayed feet, shallow seat pan, upholstered pad and a short backrest.
 for(let j of [-1,1]){
  for(let k of [-1,1]){
   let z=-.054+k*.132
   rod(p,chestnut,[j*.195,floorY,z+k*.025],[j*.17,-.088,z],.026,.034)
   cone(p,brass,j*.195,floorY+.015,z+k*.025,.028,.027,.03)
  }
  rod(p,chestnut,[j*.169,-.067,-.267],[j*.169,.309,-.334],.027)
 }
 pillow(p,grain,0,-.088,-.054,.498,.366,.047,.011).rotation.x=-Math.PI/2
 pillow(p,cushion,0,-.025,-.065,.531,.394,.093,.026).rotation.x=-Math.PI/2
 pillow(p,trim,0,-.043,-.065,.534,.395,.012,.004).rotation.x=-Math.PI/2
 let back=G(p,0,.305,-.331)
 back.rotation.x=-.176
 pillow(back,chestnut,0,0,-.023,.477,.311,.069,.015)
 pillow(back,cushion,0,.012,.017,.476,.327,.087,.022)
 for(let j of [-1,1])ball(back,brass,j*.155,-.086,-.06,.015)
}
// The pelvis is stationary. Only the free end of the tail moves, well
// beyond the far edge of the cushion. Follow the curved edge, then drop.
export function artistTail(frame,{coat,tailTip}){
 const {tailRoot}=B
 const p=G(frame);p.name='studio-tail'
 const anchors=[[tailRoot.x-.081,B.bodyYSit+tailRoot.y+.002,tailRoot.z+.023],[-.192,.151,-.112],[-.287,.138,-.118],
  [-.366,.084,-.143],[-.398,-.025,-.132],[-.437,-.169,-.111],[-.525,-.217,-.066]]
 const curve=new T.CatmullRomCurve3(anchors.map(a=>V(...a)))
 const pts=curve.getSpacedPoints(18)
 for(let k=0;k<18;k++){
  const r=.079-.00185*k
  rod(p,coat,pts[k].toArray(),pts[k+1].toArray(),r,r-.00185,12)
  ball(p,coat,...pts[k],r)
 }
 const tip=G(p,...pts[18])
 rod(tip,tailTip,[0,0,0],[-.079,.006,.064],.046,.036)
 ball(tip,tailTip,-.079,.006,.064,.036)
 moving(tip,t=>tip.rotation.y=.204*sin(t*1.7)+.42*studio.sway)
 earcupNotes(frame)
}
export function headphones(head){
 const frame=G(head,0,B.ear.y-.105,B.ear.z+.057)
 const width=B.ear.x+.081
 frame.name='artist-headphones'
 for(let i=0;i<16;i++){
  const pad=(a,z)=>[width*cos(a),.273*sin(a),z-.049*sin(a)]
  const a=i*Math.PI/16,b=(i+1)*Math.PI/16
  rod(frame,chestnut,pad(a,0),pad(b,0),.021,.021)
  rod(frame,brass,pad(a,.019),pad(b,.019),.008,.008,6)
 }
 for(const j of [-1,1]){
  ball(frame,ivory,j*(width-.023),-.013,0,.056,.124,.116)
  ball(frame,0x85432b,j*(width+.016),-.013,0,.037,.094,.088)
  rod(frame,0x754026,[j*(width+.024),-.013,0],[j*(width+.063),-.013,0],.065,.056,16)
  const trim=ring(frame,brass,j*(width+.06),-.013,0,.056,.005)
  trim.rotation.y=Math.PI/2
  // A small pulse of gold leads the notes out of the earcups.
  const gleam=new T.MeshBasicMaterial({color:0xffe691,transparent:true,depthWrite:false})
  const flash=new T.Mesh(new T.TorusGeometry(.062,.005,6,24),gleam)
  flash.rotation.copy(trim.rotation);flash.position.copy(trim.position)
  frame.add(flash)
  moving(flash,()=>{
   const intensity=step(-.4,.74,studio.pulse)*studio.groove
   flash.visible=intensity>.01
   gleam.opacity=.84*intensity
   flash.scale.setScalar(1+.26*intensity)
  })
  for(let k=0;k<4;k++){
   const a=k*Math.PI/4
   const x=.036*sin(a),y=.036*cos(a)
   rod(frame,ivory,[j*(width+.066),x-.013,y],[j*(width+.066),-x-.013,-y],.003,.003,5)
  }
 }
}
export function artistLimb(p,j,{coat,paw:glove}){
 const {shoulder,bodyYSit}=B,floorY=(.04-B.seatY)/scale
 const leg=G(p);leg.name='studio-leg'
 const knee=[j*(B.knee.x-.02),bodyYSit-.099,B.knee.z+.173],toe=[j*(B.foot.x-.018),floorY+.057,.251]
 rod(leg,0x8b4e2c,[j*(B.hip.x-.015),bodyYSit-.048,B.hip.z],knee,.094,.081)
 ball(leg,0x8b4e2c,...knee,.081)
 rod(leg,0x94562f,knee,toe,.076,.051)
 cone(leg,0xab7046,j*.117,-.164,.246,.066,.061,.045)
 ball(leg,shoe,toe[0],toe[1],toe[2]+.036,.076,.057,.111).name='studio-shoe'
 // Keep the wrist anchored to the active key, not to the breathing torso.
 const shRel=[j*(shoulder.x-.004),shoulder.y-.018,shoulder.z+.018]
 const shRest=[shRel[0],bodyYSit+shRel[1],shRel[2]]
 const elbow=[j*.215,.312,.192]
 let arm,shPivot=null,body=null
 if(j>0){
 // Articulate the left arm from the shoulder so the mink can lean down-left and whack the ATX tower top.
  body=p.children.find(c=>Math.abs(c.position.y-bodyYSit)<1e-4)||null
  shPivot=G(p,...shRest)
  shPivot.name='artist-left-shoulder'
  shPivot.userData.live=true
  shPivot.rotation.order='YXZ'
  const elOff=[elbow[0]-shRest[0],elbow[1]-shRest[1],elbow[2]-shRest[2]]
  rod(shPivot,coat,[0,0,0],elOff,.083,.068)
  ball(shPivot,coat,...elOff,.069)
  arm=G(shPivot,...elOff)
 }else{
  rod(p,coat,shRest,elbow,.083,.068)
  ball(p,coat,...elbow,.069)
  arm=G(p,...elbow)
 }
 const w=[-j*.123,(.609-B.seatY)/scale+.0275+.048-elbow[1],.301]
 rod(arm,coat,[0,0,0],[-j*.109,.023,.269],.067,.041)
 rod(arm,ivory,[-j*.077,.027,.19],[-j*.098,.026,.246],.061,.054).name='artist-cuff'
 rod(arm,grain,[-j*.096,.026,.239],[-j*.099,.026,.248],.055,.054)
 const paw=ball(arm,glove,...w,.053,.048,.062)
 paw.name='studio-paw'
 paw.userData.side=j
 arm.name='typing-arm'
 const leanEuler=new T.Euler(0,0,0,'XYZ'),shVec=V(...shRel)
 moving(arm,t=>{
  const {key,gap}=typePose(t,j)
  // At full pressure the wrist is level and the lower pole meets
  // the cap exactly. Lift before making any sideways movement.
  arm.rotation.order='YXZ'
  const baseRx=-Math.asin((key+gap)/w[2])
  const baseRy=.031*sin(2.31*t+j)*gap/.0173
 if(j>0){
  const gs=gpuState(t),r=gs.reach,act=Math.max(r,gs.lift)
  // Natural seated forward-left lean during PC tower double-whack, tracking shoulder seamlessly.
  const lRx=.30*r-.063*studio.groove+.086*studio.pulse,lRy=.02*r,lRz=-.32*r-.047*studio.sway
  if(body){
   body.rotation.x+=lRx
   body.rotation.y=lRy
   body.rotation.z=lRz
  }
  leanEuler.set(lRx,lRy,lRz,'XYZ')
  shVec.set(shRel[0],shRel[1],shRel[2]).applyEuler(leanEuler)
  shPivot.position.set(shVec.x,bodyYSit+shVec.y,shVec.z)
  shPivot.rotation.set(.243*r-.18*gs.lift,.2878*r,0)
  arm.rotation.x=baseRx*(1-act)-.4233*r-.42*gs.lift+.16*gs.whack-.16*studio.groove+.123*studio.pulse
  arm.rotation.y=baseRy*(1-r)+.7061*r
  arm.rotation.z=-.08*gs.lift
 }else{
   arm.rotation.x=baseRx
   arm.rotation.y=baseRy
   arm.rotation.z=0
  }
 })
}
export function keyboard(frame){
 let g=G(frame,0,(.609-B.seatY)/scale,.493)
 g.name='studio-keyboard'
 box(g,ink,0,.007,0,.438,.014,.146)
 for(let i=0;i<3;i++)for(let j=-4;j<=4;j++){
  let key=box(g,j===4&&i===0?brass:ivory,j*.046,.021,(i-1)*.044,.039,.013,.037)
  if(i===1&&Math.abs(j)===2){
   key.name='active-key';key.userData.side=Math.sign(j)
   moving(key,t=>{key.position.y=.021+typePose(t,key.userData.side).key})
  }
 }
}

// Small bandaid helper: pill-shaped tan fabric strip with pale gauze center pad & stitch dots.
function bandaid(parent,x,y,z,face,twist,len=.072,wid=.021){
 const b=G(parent,x,y,z)
 if(face==='front'){b.rotation.order='ZXY';b.rotation.set(Math.PI/2,0,twist)}
 else if(face==='right'){b.rotation.order='ZYX';b.rotation.set(0,twist,-Math.PI/2)}
 else b.rotation.set(0,twist,-.016)
 const tan=0xd9b38c,gauze=0xf4efe6,dot=0xbd946c,th=.0040
 box(b,tan,0,0,0,len,th,wid)
 for(const s of [-1,1])cone(b,tan,s*len*.5,0,0,wid*.5,wid*.5,th,10)
 box(b,gauze,0,.0008,0,len*.36,th+.001,wid*.76)
 for(const sx of [-1,1])for(const sz of [-1,1])
  ball(b,dot,sx*len*.32,.0022,sz*wid*.22,.0020)
 return b
}

// Build a 7-blade axial PC fan centered at (0,0,0) spinning around local +z (opposing pitch via dir=+1/-1).
function axialFan(parent,x,y,z,radius,bladeCol,hubCol,dir=1,name='pc-fan'){
 const hub=G(parent,x,y,z)
 hub.name=name
 hub.userData.live=true
 const cap=cone(hub,hubCol,0,0,0,radius*.30,radius*.30,.007,12)
 cap.rotation.x=Math.PI/2
 ball(hub,0x8c93a0,0,0,.0042,radius*.10)
 const n=7
 for(let i=0;i<n;i++){
  const a=i*TAU/n
  const blade=box(hub,bladeCol,cos(a)*radius*.56,sin(a)*radius*.56,.0008,radius*.64,radius*.27,.0032)
  blade.rotation.set(.32*dir,0,a)
 }
 return hub
}

// Hardcore Stable Diffusion open-side ATX Mid-Tower PC + RTX 3090 Founders Edition seated flush on the
// studio floorboards (y=0.040) under/beside the left side of the desk, with removed glass side panel leaning
// at ~14 deg against the left wall for airflow, white floor surge strip, braided cables to the ComfyUI monitor,
// anti-sag wooden prop, criss-crossed bandaids, and 14s overheat/OOM/double-whack cycle.
export function sdTowerRig(room){
 return district(1102077,()=>{
  const FLOOR_Y=.040
  const tx=-.40,ty=FLOOR_Y,tz=.465,tRot=-.34
  const D=.345,W=.200,H=.495 // towerTopY = 0.040 + 0.495 = 0.535
  const cR=cos(tRot),sR=sin(tRot)
  const t2r=(lx,ly,lz)=>[tx+lx*cR+lz*sR,ty+ly,tz-lx*sR+lz*cR]
  const caseBlack=0x1b1e24,caseDeep=0x13161c,trayCol=0x232730,fanCol=0x2b303a
  const coolerSilver=0x9ea5b0,coolerFinDark=0x575e69,copper=0xc4733d
  const feGunmetal=0xa6a198,feFin=0x16181c,feFinRib=0x262b33

  // === 1. REMOVED SIDE PANEL LEANING AT ~14 DEG AGAINST THE LEFT STUDIO WALL (for airflow!) ===
  const panelH=.445,panelW=.295,panelT=.014,tilt=14*Math.PI/180
  const sidePanel=G(room,-1.0539,.2576,.402)
  sidePanel.name='tower-side-panel'
  sidePanel.rotation.z=tilt
  const railW=.022
  // Matte-black steel perimeter frame + corner mounting brackets & thumbscrew tabs
  box(sidePanel,caseBlack,0,panelH*.5-railW*.5,0,panelT,railW,panelW)
  box(sidePanel,caseBlack,0,-panelH*.5+railW*.5,0,panelT,railW,panelW)
  box(sidePanel,caseBlack,0,0,panelW*.5-railW*.5,panelT,panelH-2*railW,railW)
  box(sidePanel,caseBlack,0,0,-panelW*.5+railW*.5,panelT,panelH-2*railW,railW)
  for(const sy of [-1,1])for(const sz of [-1,1]){
   box(sidePanel,0x2a2f3a,.003,sy*(panelH*.5-.026),sz*(panelW*.5-.026),.010,.022,.022)
   ball(sidePanel,0x8d95a3,.009,sy*(panelH*.5-.026),sz*(panelW*.5-.026),.0055)
  }
  // Tinted dark tempered-glass window pane + subtle diagonal sheen accent
  const paneMat=new T.MeshPhongMaterial({
   color:0x2c3847,emissive:0x0b1118,emissiveIntensity:.35,
   transparent:true,opacity:.36,shininess:95,specular:0xc8ddf2,depthWrite:false,side:T.DoubleSide
  })
  const pane=new T.Mesh(new T.BoxGeometry(.004,panelH-2*railW+.004,panelW-2*railW+.004),paneMat)
  pane.name='tower-side-glass';pane.castShadow=false;pane.receiveShadow=false
  sidePanel.add(pane)
  const sheenMat=new T.MeshBasicMaterial({color:0xd8e8f8,transparent:true,opacity:.11,depthWrite:false})
  const sheen=new T.Mesh(new T.PlaneGeometry(.032,.26),sheenMat)
  sheen.position.set(.0035,.02,-.01);sheen.rotation.set(0,Math.PI/2,.42)
  sheen.castShadow=false;sheen.receiveShadow=false
  sidePanel.add(sheen)

  // === 2. WHITE SURGE-PROTECTOR POWER STRIP ON FLOOR UNDER DESK + BRAIDED CABLES TO MONITOR ===
  const strip=G(room,-.74,FLOOR_Y,.02,.28)
  strip.name='studio-power-strip'
  box(strip,0xe8e4dc,0,.012,0,.176,.024,.052)
  box(strip,0xd6d1c7,0,.003,0,.180,.006,.056)
  for(let i=0;i<4;i++){
   const ox=-.044+i*.032
   box(strip,0x2a2e36,ox,.0245,0,.018,.004,.024)
   // Plug 0 (PC PSU) & Plug 2 (Monitor power) seated snugly in outlets
   if(i===0||i===2){
    box(strip,0x1f2228,ox,.038,0,.024,.026,.026)
    rod(strip,0x2a2e36,[ox,.048,0],[ox,.058,-.010],.006,.005,6)
   }
  }
  // Tiny glowing red rocker power switch on left end of surge strip
  box(strip,0x262930,-.074,.024,0,.016,.006,.018)
  const swMat=new T.MeshBasicMaterial({color:0xf03828})
  const sw=new T.Mesh(new T.BoxGeometry(.012,.005,.014),swMat)
  sw.position.set(-.074,.027,0);sw.castShadow=false;sw.receiveShadow=false
  strip.add(sw)

  const cables=G(room)
  cables.name='tower-cables'
  const runCable=(pts,col,rad)=>{
   for(let i=0;i<pts.length-1;i++){
    rod(cables,col,pts[i],pts[i+1],rad,rad,7)
    ball(cables,col,...pts[i],rad*1.04)
   }
   ball(cables,col,...pts[pts.length-1],rad*1.04)
  }
  // Wall cord from white surge strip to left studio baseboard
  runCable([[-.82,FLOOR_Y+.014,.045],[-.93,FLOOR_Y+.010,.065],[-1.09,FLOOR_Y+.012,.035],[-1.11,FLOOR_Y+.065,.020]],0xe0dcd2,.0075)
  // Thick braided PSU power cord: tower rear-bottom -> floor -> surge strip plug 0
  const psuOut=t2r(-D*.5,.076,-.024)
  runCable([
   psuOut,
   t2r(-D*.5-.042,.058,-.028),
   [-.66,FLOOR_Y+.012,.29],
   [-.74,FLOOR_Y+.012,.17],
   [-.78,FLOOR_Y+.042,.032]
  ],0x1e2128,.0105)
  // Braided DisplayPort cable: 3090 rear I/O -> sweeps cleanly under/behind desk -> climbs up to ComfyUI monitor!
  const dpOut=t2r(-D*.5,.215,.012)
  runCable([
   dpOut,
   t2r(-D*.5-.050,.185,-.012),
   [-.65,.12,.20],
   [-.68,.09,-.12],
   [-.62,.11,-.475],
   [-.46,.36,-.475],
   [-.39,.66,-.465],
   [-.36,.86,-.37],
   [-.345,.90,-.308]
  ],0x22262e,.0098)
  // Secondary braided USB/peripheral cable bundled cleanly alongside DisplayPort to behind monitor/desk
  const usbOut=t2r(-D*.5,.342,-.042)
  runCable([
   usbOut,
   t2r(-D*.5-.044,.295,-.055),
   [-.62,.17,.16],
   [-.64,.12,-.16],
   [-.58,.15,-.475],
   [-.43,.42,-.475],
   [-.36,.68,-.44],
   [-.33,.83,-.31]
  ],0x2d323c,.0072)
  // Monitor power cord from surge strip plug 2 neatly up behind the desk to ComfyUI monitor
  runCable([
   [-.718,FLOOR_Y+.042,.004],
   [-.72,FLOOR_Y+.014,-.24],
   [-.66,.08,-.475],
   [-.49,.38,-.475],
   [-.40,.72,-.43],
   [-.37,.88,-.308]
  ],0x1c1f26,.0078)

  // === 3. OPEN-SIDE MATTE-BLACK ATX MID-TOWER CASE + RTX 3090 FOUNDERS EDITION ===
  const towerRoot=G(room,tx,ty,tz,tRot)
  towerRoot.name='sd-tower-rig'
  const towerBody=G(towerRoot)
  towerBody.name='sd-tower-body'
  towerBody.userData.live=true

  // 4 matte-rubber case feet with metallic trim rings seated flush at local y=0 (room y=0.040)
  for(const sx of [-1,1])for(const sz of [-1,1]){
   cone(towerBody,0x111318,sx*.132,.009,sz*.070,.018,.020,.018,12)
   ring(towerBody,0x6e7582,sx*.132,.015,sz*.070,.018,.0022).rotation.x=Math.PI/2
  }

  // Hollow structural ATX chassis walls so the open +z side looks genuinely deep & authentic!
  // Bottom floor plate (y=0.018..0.032)
  box(towerBody,caseBlack,0,.025,0,D-.002,.014,W-.002)
  // Top steel roof panel (y=0.478..0.495 -> exact top at local H=0.495 -> room y=0.535)
  box(towerBody,caseBlack,0,.4865,0,D,.017,W)
  // Magnetic top mesh dust filter + front-top power button & USB 3.0 header
  box(towerBody,caseDeep,-.018,.4955,0,.210,.003,.132)
  box(towerBody,0x2a2f3a,.126,.496,.038,.018,.004,.018)
  box(towerBody,0x3574c4,.126,.496,-.012,.010,.0035,.018)
  box(towerBody,0x3574c4,.126,.496,-.036,.010,.0035,.018)
  // Solid closed back-side panel (-z) & rear I/O steel wall (-x)
  box(towerBody,caseBlack,0,.255,-W*.5+.008,D-.002,.450,.016)
  box(towerBody,caseBlack,-D*.5+.008,.255,0,.016,.450,W-.002)
  // Rear exhaust honeycomb vent + silver motherboard I/O shield + PSU rear socket
  box(towerBody,caseDeep,-D*.5-.001,.368,.008,.005,.098,.098)
  box(towerBody,0x7f8692,-D*.5-.001,.342,-.048,.005,.104,.032)
  box(towerBody,caseDeep,-D*.5-.001,.076,-.012,.006,.068,.112)

  // Open-side (+z) perimeter steel bezel lip + 4 empty corner thumbscrew standoffs (side panel removed!)
  box(towerBody,caseBlack,0,.034,W*.5-.006,D-.004,.014,.012)
  box(towerBody,caseBlack,0,.474,W*.5-.006,D-.004,.014,.012)
  box(towerBody,caseBlack,-D*.5+.009,.255,W*.5-.006,.016,.446,.012)
  box(towerBody,caseBlack,D*.5-.009,.255,W*.5-.006,.016,.446,.012)
  for(const sx of [-1,1])for(const sy of [.052,.458])
   ball(towerBody,0x8b92a0,sx*(D*.5-.012),sy,W*.5+.001,.0048)

  // Front dark mesh intake bezel (+x) with 2 softly spinning front intake fans + warm amber power LED!
  const fX=D*.5
  box(towerBody,caseBlack,fX-.007,.456,0,.018,.044,W)
  box(towerBody,caseBlack,fX-.007,.052,0,.018,.046,W)
  for(const sz of [-1,1])box(towerBody,caseBlack,fX-.007,.255,sz*(W*.5-.012),.018,.442,.024)
  // Dark recessed intake backing & horizontal fine mesh louver bars
  box(towerBody,caseDeep,fX-.014,.255,0,.008,.368,W-.044)
  for(let i=0;i<11;i++)
   box(towerBody,0x22262f,fX+.001,.095+i*.032,0,.004,.0055,W-.048)
  // 2 spinning front intake fans visible through the front mesh (+x)
  const frontFans=[]
  for(const [idx,fy] of [[0,.205],[1,.348]]){
   const fMount=G(towerBody,fX-.004,fy,0)
   fMount.rotation.y=Math.PI/2
   ring(fMount,0x232831,0,0,-.002,.058,.006)
   ring(fMount,0xc97b36,0,0,.001,.054,.0022)
   frontFans.push(axialFan(fMount,0,0,.002,.053,fanCol,0x373d49,idx===0?1:-1,'front-intake-fan-'+idx))
  }
  // Subtle warm amber/orange front power LED perched on upper front bezel
  const pwrLedMat=new T.MeshBasicMaterial({color:0xff9838})
  const pwrLed=new T.Mesh(new T.BoxGeometry(.006,.010,.022),pwrLedMat)
  pwrLed.name='tower-power-led';pwrLed.position.set(fX+.003,.462,.052)
  pwrLed.castShadow=false;pwrLed.receiveShadow=false;pwrLed.userData.live=true
  towerBody.add(pwrLed)
  const pwrHaloMat=new T.MeshBasicMaterial({color:0xff9838,transparent:true,opacity:.28,depthWrite:false})
  const pwrHalo=new T.Mesh(new T.SphereGeometry(.016,8,6),pwrHaloMat)
  pwrHalo.position.set(fX+.005,.462,.052);pwrHalo.castShadow=false;pwrHalo.receiveShadow=false;pwrHalo.userData.live=true
  towerBody.add(pwrHalo)

  // Bottom matte-black PSU shroud (y=0.032..0.128) with subtle "850W" amber badge accent
  box(towerBody,0x16191f,-.010,.080,.002,.306,.096,.168)
  box(towerBody,0x232832,-.010,.128,.002,.304,.004,.166)
  box(towerBody,0x262b35,-.086,.076,.087,.082,.042,.004)
  box(towerBody,0xd99b44,-.086,.084,.0895,.058,.009,.003)
  box(towerBody,0x949ba8,-.086,.069,.0895,.046,.006,.003)

  // ATX Motherboard Tray & PCB (0x232730) with silver VRM heatsinks, CMOS coin & 24-pin cable
  box(towerBody,trayCol,-.022,.298,-.072,.254,.312,.014)
  box(towerBody,0x1c2028,-.026,.298,-.063,.236,.292,.005)
  // VRM heatsinks & chipset cover
  box(towerBody,0x6d7480,-.118,.382,-.053,.024,.092,.016)
  box(towerBody,0x6d7480,-.056,.428,-.053,.086,.022,.016)
  box(towerBody,0x343a46,.042,.215,-.055,.046,.046,.012)
  ball(towerBody,0xcdd2dc,-.098,.268,-.058,.009,.009,.004)
  // 24-pin braided ATX cable curving cleanly from right edge of motherboard
  rod(towerBody,0x1b1e25,[.095,.332,-.052],[.124,.325,-.062],.010,.010,7)
  rod(towerBody,0x1b1e25,[.124,.325,-.062],[.128,.265,-.072],.010,.010,7)

  // Chunky Silver Fin-Stack CPU Tower Cooler (0x9ea5b0 + 4 copper heatpipe tips + side cooling fan!)
  const cpu=G(towerBody,-.046,.368,-.020)
  cpu.name='cpu-tower-cooler'
  box(cpu,coolerFinDark,0,0,0,.074,.090,.072)
  for(let i=0;i<7;i++){
   const fy=-.042+i*.014
   box(cpu,coolerSilver,0,fy,0,.078,.0055,.076)
  }
  // Brushed top cap plate + 4 copper heatpipe tips protruding cleanly on top/front
  box(cpu,0xb2b9c4,0,.047,0,.079,.006,.077)
  for(const sx of [-.024,-.008,.008,.024]){
   cone(cpu,copper,sx,.054,.018,.0045,.0045,.012,8)
   cone(cpu,copper,sx,.054,-.018,.0045,.0045,.012,8)
   ball(cpu,copper,sx,.060,.018,.0046)
   ball(cpu,copper,sx,.060,-.018,.0046)
  }
  // Clipped matte-black 120mm side fan on the right flank of the CPU heatsink
  box(cpu,0x20242c,.045,0,0,.014,.086,.072)
  ring(cpu,0x333945,.052,0,0,.034,.0045).rotation.y=Math.PI/2

  // 2 Glowing RAM Sticks standing right beside the CPU tower cooler!
  const ramCols=[0xb580ff,0xffb357]
  for(let i=0;i<2;i++){
   const rx=.024+i*.021
   box(towerBody,0x1d2129,rx,.368,-.046,.009,.088,.026)
   const barMat=new T.MeshBasicMaterial({color:ramCols[i]})
   const bar=new T.Mesh(new T.BoxGeometry(.0075,.084,.0065),barMat)
   bar.name='ram-glow-'+i;bar.position.set(rx,.368,-.031)
   bar.castShadow=false;bar.receiveShadow=false;bar.userData.live=true
   towerBody.add(bar)
  }

  // === 4. CHUNKY RTX 3090 FOUNDERS EDITION (Vertical Showcase Mount facing straight out the open side!) ===
  const gpu=G(towerBody,-.008,.222,.036)
  gpu.name='rtx-3090-fe'
  // Dense matte-black heatsink core + 15 crisp vertical radiator fin ribs (0x16181c / 0x262b33)
  box(gpu,feFin,0,0,0,.256,.104,.048)
  for(let i=-7;i<=7;i++){
   const fx=i*.0168
   if(Math.abs(Math.abs(fx)-.068)<.036)continue
   box(gpu,feFinRib,fx,0,.0245,.0042,.094,.005)
  }
  // Rear steel PCIe bracket & flat black PCIe riser ribbon connecting back to motherboard
  box(gpu,0x646b77,-.133,0,0,.008,.110,.056)
  box(gpu,0x171a20,-.048,-.036,-.052,.098,.012,.082)
  // Braided 12-pin GPU power cable arching from top of 3090 down cleanly into PSU shroud
  rod(gpu,0x1b1e25,[.038,.056,.004],[.058,.082,-.020],.0085,.0085,7)
  rod(gpu,0x1b1e25,[.058,.082,-.020],[.078,.045,-.055],.0085,.0085,7)
  rod(gpu,0x1b1e25,[.078,.045,-.055],[.082,-.092,-.058],.0085,.0085,7)

  // Iconic Champagne-Gunmetal Hourglass X-Frame (0xa6a198) wrapping the 3090 FE!
  box(gpu,feGunmetal,0,.052,0,.266,.011,.056)
  box(gpu,feGunmetal,0,-.052,0,.266,.011,.056)
  box(gpu,feGunmetal,-.128,0,0,.012,.112,.056)
  box(gpu,feGunmetal,.128,0,0,.012,.112,.056)
  // Diagonal X-frame hourglass arms crossing cleanly at center between the twin fans
  beam(gpu,feGunmetal,[-.066,.050,.0265],[0,0,.028],.013,.0075)
  beam(gpu,feGunmetal,[-.066,-.050,.0265],[0,0,.028],.013,.0075)
  beam(gpu,feGunmetal,[.066,.050,.0265],[0,0,.028],.013,.0075)
  beam(gpu,feGunmetal,[.066,-.050,.0265],[0,0,.028],.013,.0075)
  box(gpu,feGunmetal,0,0,.0275,.028,.024,.008)

  // Twin opposing spinning black axial fans (moving!) framed by champagne-gunmetal rings
  const gpuFans=[]
  for(const [idx,fx,dir] of [[0,-.068,1],[1,.068,-1]]){
   const cav=cone(gpu,0x111318,fx,0,.0235,.041,.041,.008,16)
   cav.rotation.x=Math.PI/2
   ring(gpu,feGunmetal,fx,0,.0265,.0425,.0052)
   gpuFans.push({hub:axialFan(gpu,fx,0,.0275,.039,0x252a33,0x3c424d,dir,'gpu-3090-fan-'+idx),dir})
  }

  // Crisp white/green-to-red status LED strip on the top-front edge of the 3090!
  const greenCol=new T.Color(0x2ee06b),redCol=new T.Color(0xff2828),offRedCol=new T.Color(0x4a0b0b)
  const ledMat=new T.MeshBasicMaterial({color:0x2ee06b})
  const ledMesh=new T.Mesh(new T.BoxGeometry(.054,.0075,.0075),ledMat)
  ledMesh.name='gpu-led';ledMesh.position.set(0,.054,.0295)
  ledMesh.castShadow=false;ledMesh.receiveShadow=false;ledMesh.userData.live=true
  gpu.add(ledMesh)
  const ledHaloMat=new T.MeshBasicMaterial({color:0x2ee06b,transparent:true,opacity:.34,depthWrite:false})
  const ledHalo=new T.Mesh(new T.SphereGeometry(.024,10,8),ledHaloMat)
  ledHalo.name='gpu-led-halo';ledHalo.position.set(0,.054,.032);ledHalo.scale.set(1.55,.55,.65)
  ledHalo.castShadow=false;ledHalo.receiveShadow=false;ledHalo.userData.live=true
  gpu.add(ledHalo)

  // 3 criss-crossed tan fabric bandaids slapped right onto the overheating 3090 shroud!
  bandaid(gpu,.002,-.002,.033,'front',.56,.068,.019)
  bandaid(gpu,-.002,.002,.036,'front',-.54,.068,.019)
  bandaid(gpu,.092,.059,.006,'top',-.38,.056,.018)

  // Tiny wooden dowel + stacked block GPU anti-sag prop wedged cleanly under outer-right corner of 3090!
  // Spans flush from PSU shroud top (y=0.128) to 3090 bottom rail (y=0.166)
  const prop=G(towerBody,.098,.128,.036)
  prop.name='gpu-antisag-prop'
  box(prop,wood,0,.006,0,.028,.012,.028)
  cone(prop,grain,0,.023,0,.0085,.0092,.022,10)
  box(prop,0x1d2027,0,.036,0,.020,.004,.020)

  // === 5. STEAM PUFFS & ORANGE SPARKS BILLOWING OUT THE OPEN SIDE PANEL AROUND THE 3090 ===
  const puffGeo=new T.SphereGeometry(.038,10,8)
  const steamPuffs=[]
  for(let i=0;i<6;i++){
   const mat=new T.MeshBasicMaterial({color:0xf6f8fc,transparent:true,opacity:0,depthWrite:false})
   const m=new T.Mesh(puffGeo,mat)
   m.name='gpu-steam-'+i
   m.castShadow=false;m.receiveShadow=false;m.userData.live=true;m.visible=false
   towerRoot.add(m)
   steamPuffs.push({m,mat})
  }
  const sparkGeo=new T.OctahedronGeometry(.013,0)
  const sparkCols=[0xffa434,0xff681c,0xffe074]
  const sparks=sparkCols.map((col,i)=>{
   const mat=new T.MeshBasicMaterial({color:col,transparent:true,opacity:0,depthWrite:false})
   const m=new T.Mesh(sparkGeo,mat)
   m.name='gpu-spark-'+i
   m.castShadow=false;m.receiveShadow=false;m.userData.live=true;m.visible=false
   towerRoot.add(m)
   return {m,mat}
  })

  // === 6. SYNC 3090 FANS, FRONT FANS, RATTLE, RED OOM LED, STEAM, SPARKS & TOWER WHACK SQUASH ===
  let lastT=null,fanA=0,frontA=0
  moving(towerRoot,t=>{
   const dt=lastT===null?0:Math.max(0,Math.min(.1,t-lastT));lastT=t
   const gs=gpuState(t),u=gs.u
   // Twin 3090 FE fan angular speed: brisk healthy -> sputtering -> stalled -> roaring back up!
   let omega=16.5
   if(u>=9.0&&u<11.2)omega=Math.max(0,(1-(u-9.0)/2.2)*(11+8.5*sin(u*19)))
   else if(u>=11.2&&u<13.35)omega=.9*gs.whack
   else if(u>=13.35)omega=16.5*step(13.35,13.75,u)
   fanA+=omega*dt
   for(const {hub,dir} of gpuFans)hub.rotation.z=dir*fanA+.12*sin(t*29)*gs.rattle
   // Softly spinning front intake fans (slow slightly during crash, revive crisply)
   const fOmega=mix(6.8,1.8,gs.crashed)
   frontA+=fOmega*dt
   frontFans[0].rotation.z=frontA
   frontFans[1].rotation.z=-frontA*.92

   // Tower shudder/rattle + crisp downward squash & rebound on each left-paw top whack!
   const wobble=gs.rattle*.0085
   const bounce=Math.sin(gs.whack*Math.PI)*.018
   towerBody.position.set(
    wobble*sin(t*47),
    Math.abs(sin(t*39))*wobble*.35,
    wobble*cos(t*43)
   )
   towerBody.rotation.set(
    wobble*2.4*sin(t*41),
    wobble*1.8*cos(t*37),
    wobble*3.1*sin(t*53)+.022*gs.whack
   )
   const sy=1-.024*gs.whack+bounce*.35
   const sxz=1+.016*gs.whack-bounce*.18
   towerBody.scale.set(sxz,sy,sxz)

   // 3090 Status LED strip: emerald green -> frantic blinking crimson red -> emerald green!
   if(gs.green>.5){
    ledMat.color.copy(greenCol)
    ledHaloMat.color.copy(greenCol)
    ledHaloMat.opacity=.30+.06*sin(t*3.2)
   }else{
    ledMat.color.copy(offRedCol).lerp(redCol,gs.redBlink)
    ledHaloMat.color.copy(redCol)
    ledHaloMat.opacity=.10+.48*gs.redBlink
   }
   pwrHaloMat.opacity=.24+.06*sin(t*2.4)

   // 6 soft white steam puffs billowing straight OUT of the open side panel (+z) around the 3090!
   for(let i=0;i<steamPuffs.length;i++){
    const {m,mat}=steamPuffs[i]
    if(gs.steam<.01){m.visible=false;mat.opacity=0;continue}
    m.visible=true
    const cy=(t*.72+i/steamPuffs.length)%1
    const swayX=.038*sin(t*3.4+i*1.9)*cy
    const swayZ=.028*cos(t*2.9+i*2.3)*cy
    m.position.set(-.010+(i%3-1)*.044+swayX,.225+cy*.36,.085+cy*.16+swayZ)
    const sc=.48+cy*1.18
    m.scale.set(sc,sc*.90,sc)
    mat.opacity=.58*gs.steam*Math.sin(cy*Math.PI)
   }

   // 3 orange spark glints popping out of the open side around the 3090 on overheat & each paw whack!
   const sparkAct=Math.max(gs.whack,gs.steam>.45?(gs.steam-.45)*1.1:0)
   for(let i=0;i<sparks.length;i++){
    const {m,mat}=sparks[i]
    if(sparkAct<.04){m.visible=false;mat.opacity=0;continue}
    m.visible=true
    const cy=gs.whack>.08?Math.min(1,1-gs.whack*.75+.15*i):(t*2.1+i*.33)%1
    const ang=i*TAU/3+.5+t*.9
    const rad=(.03+.095*cy)*(.65+.7*gs.whack)
    const yArc=.235+(.15*cy-.13*cy*cy)*(.8+.7*gs.whack)
    m.position.set(-.008+cos(ang)*rad,yArc,.095+Math.abs(sin(ang))*rad*.9+.05*cy)
    m.rotation.set(t*9+i,t*11+i*2,0)
    const sc=(.68+.65*gs.whack)*(1-.55*cy)
    m.scale.setScalar(Math.max(.001,sc))
    mat.opacity=Math.min(1,sparkAct*1.15*(1-cy*.75))
   }
  })
  return towerRoot
 })
}
