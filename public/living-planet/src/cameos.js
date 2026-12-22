import {T,world,G,box,ball,rock,rod,cone,ring,mesh,bark,wood,leaves,pick,rand,V,TAU,sin,cos,clamp,mix,step,hot,moving,district} from './kit.js'
import {H,longStairTread} from './terrain.js'
import {ripple,daylight} from './flow.js'

// Sculpted cupped fennec ear geometry extending along +Y, front concave dish on +Z.
function fennecEarGeometry(length,width,thick,recess=false){
 const segU=16,segV=14
 const pos=[],idx=[]
 for(let iv=0;iv<=segV;iv++){
  const v=iv/segV
  const env=sin(Math.pow(v,.68)*Math.PI)
  const pole=v===0||v===1?.002:1
  const hw=width*(.28+.72*env)*(1-.14*v)*pole
  const th=thick*pole
  const y=v*length
  const curveZ=-.022*sin(v*Math.PI)+(recess?.009:0)
  for(let iu=0;iu<=segU;iu++){
   const a=(iu/segU)*TAU
   const cx=cos(a),cz=sin(a)
   let z
   if(recess){
    z=curveZ+(cz>0?cz*th*.22:cz*th*.55)-.015*(1-cx*cx)*env*pole
   }else{
    const frontScoop=cz>0?cz*th*.26-.024*(1-cx*cx)*env*pole:cz*th
    z=curveZ+frontScoop
   }
   pos.push(cx*hw,y,z)
  }
 }
 const stride=segU+1
 for(let iv=0;iv<segV;iv++){
  for(let iu=0;iu<segU;iu++){
   const a=iv*stride+iu,b=a+1,c=a+stride,d=c+1
   idx.push(a,c,d,a,d,b)
  }
 }
 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
 geo.setIndex(idx)
 geo.computeVertexNormals()
 return geo
}

// Smooth tailored sleeveless A-line dress geometry (closed underside & rounded hem).
function aLineDressGeometry(){
 const profile=[
  [0.001,0.012],
  [0.155,0.008],
  [0.174,0.002],
  [0.180,0.014],
  [0.176,0.036],
  [0.165,0.105],
  [0.150,0.185],
  [0.134,0.252],
  [0.122,0.296],
  [0.098,0.318],
  [0.068,0.324],
  [0.001,0.322],
 ].map(([r,y])=>new T.Vector2(r,y))
 const geo=new T.LatheGeometry(profile,20)
 const p=geo.attributes.position
 const cols=new Float32Array(p.count*3)
 for(let i=0;i<p.count;i++){
  const y=p.getY(i)
  const shade=mix(.93,1.04,step(.01,.28,y))
  cols[i*3]=shade
  cols[i*3+1]=shade*.992
  cols[i*3+2]=shade
 }
 geo.setAttribute('color',new T.Float32BufferAttribute(cols,3))
 geo.computeVertexNormals()
 return geo
}

export function comfyGirl(){
 return district(913241,()=>{
 // Placed on the scenic lower-to-mid front-left stretch of the long curving stone
 // staircase (treads 4..19 of routeData[2]), hopping playfully down one step at a
 // time and walking briskly back up, clearly visible from both Front and Front-Left views.
 const STEP_MIN=4,STEP_MAX=19
 const treads=[]
 for(let i=STEP_MIN;i<=STEP_MAX;i++){
  const tr=longStairTread(i)
  // Offset toward the open outer/center-left side of each tread away from the
  // inner cliff wall and ditch, blending gently inward beside the outer fence posts (treads 12..19).
  const nx=cos(tr.yawUp),nz=-sin(tr.yawUp)
  const lat=mix(.105,.034,step(10,12,i))
 // Keep bottom landing spin (tread 4) centered squarely on slab 4.
 const along=0
 treads.push({...tr,x:tr.x+nx*lat+sin(tr.yawUp)*along,z:tr.z+nz*lat+cos(tr.yawUp)*along})
}
 const topTread=treads[treads.length-1]
 const site=G(world,topTread.x,topTread.y,topTread.z,topTread.yawDown,.84)
 site.name='comfy-girl'
 site.userData.live=true

 const EAR_YELLOW=0xfbe85e
 const EAR_INNER=0xf8f2a6
 const EAR_SHADE=0xebd044
 const SKIN=0xfff2e2
 const DRESS_PINK=0xffa6d5
 const DRESS_HEM=0xf491c6
 const EYE_BLUE=0x1d6fe2
 const EYE_DARK=0x101f36
 const EYE_WHITE=0xffffff
 const SMILE=0x3a2428
 const BLUSH=0xffc2d7
 const NOSE=0xd9a894

// Sturdy little cream legs & rounded paws pivoted at the hips for hopping & stair striding.
// Exact paw geometry bottom at rx=0 is -0.199 - 0.044 = -0.243 in leg space, so hipBaseY = 0.243
// seats both soles flush at local y = 0.000 on every stone stair tread.
const CG_SCALE=.84
const HIP_BASE_Y=.243
function comfySoleOffset(rx){
 const c=cos(rx),s=sin(rx)
 return -.199*c-.024*s-Math.hypot(.044*c,.074*s)
}
const legs=[]
for(const j of [-1,1]){
 const lx=j*.088
 const leg=G(site,lx,HIP_BASE_Y,0)
 leg.name=j<0?'comfy-leg-left':'comfy-leg-right'
 leg.userData.live=true
 rod(leg,SKIN,[0,0,0],[0,-.187,.006],.048,.040,12)
 ball(leg,SKIN,0,-.199,.024,.054,.044,.074)
 // Subtle soft paw-toe crease hint at front of each paw.
 ball(leg,0xf4e2ce,0,-.211,.082,.024,.018,.020)
 legs.push({leg,j})
}
  // Animated upper body: pastel pink sleeveless A-line dress + cheerful arms + head.
  const body=G(site,0,.205,0)
  body.name='comfy-girl-body'
  body.userData.live=true

  const dressGeo=aLineDressGeometry()
  mesh(body,dressGeo,DRESS_PINK,0,0,0)
  // Soft tonal pink hem piping for extra maquette crispness & shadow catch.
  const hem=ring(body,DRESS_HEM,0,.014,0,.174,.013)
  hem.rotation.x=Math.PI*.5
  // Sleeveless bodice collar trim & warm-cream neck.
  const collar=ring(body,DRESS_HEM,0,.312,0,.094,.012)
  collar.rotation.x=Math.PI*.5
  cone(body,SKIN,0,.352,0,.052,.064,.088,14)
  for(const j of [-1,1])ball(body,SKIN,j*.116,.282,.004,.042,.042,.040)

  // Playful fluffy bright-yellow fennec tail peeking out behind the pink dress.
  const tail=G(body,0,.085,-.195)
  tail.name='comfy-girl-tail'
  tail.userData.live=true
  rod(tail,EAR_YELLOW,[0,0,0],[0,.035,-.145],.046,.074,12)
  ball(tail,EAR_YELLOW,0,.048,-.165,.076,.068,.082)
  ball(tail,EAR_INNER,0,.072,-.228,.054,.050,.062)

  // Cheerful outstretched cream arms waving warmly.
  const arms=[]
  for(const j of [-1,1]){
   const arm=G(body,j*.118,.285,.006)
   arm.name=j<0?'comfy-arm-left':'comfy-arm-right'
   arm.userData.live=true
   const elbow=[j*.125,.058,.032]
   const hand=[j*.235,.142,.068]
   rod(arm,SKIN,[0,0,0],elbow,.038,.033,10)
   ball(arm,SKIN,...elbow,.034)
   rod(arm,SKIN,elbow,hand,.033,.029,10)
   ball(arm,SKIN,...hand,.040,.038,.038)
   // Tiny cheerful thumb bump on the inner top edge of each hand.
   ball(arm,SKIN,hand[0]-j*.024,hand[1]+.026,hand[2]+.012,.017,.016,.016)
   arms.push({arm,j})
  }

  // Adorable warm-cream head with big cobalt-blue eyes, cheek hair-tufts, and huge fennec ears.
  const head=G(body,0,.388,.008)
  head.name='comfy-girl-head'
  head.userData.live=true

  // Pale warm-cream face sphere.
  ball(head,SKIN,0,.145,0,.184,.170,.174)
  // Soft bright-yellow hair cap crowning the top & back of her head.
  ball(head,EAR_YELLOW,0,.184,-.028,.186,.152,.174)
  ball(head,EAR_YELLOW,0,.122,-.116,.168,.126,.110)
  // Sweet side-parted yellow bangs across the upper brow (leaving eyes wide & open).
  for(const [bx,by,bz,rx,ry,rz,sx,sy,sz] of [
   [-.072,.268,.112,.18,-.22,.34,.092,.054,.068],
   [.064,.272,.114,.16,.24,-.30,.096,.054,.068],
   [-.004,.284,.128,.24,0,.08,.062,.042,.054],
   [-.142,.215,.068,.08,-.35,.52,.072,.076,.066],
   [.142,.215,.068,.08,.35,-.52,.072,.076,.066],
  ]){
   const lock=ball(head,EAR_YELLOW,bx,by,bz,sx,sy,sz)
   lock.rotation.set(rx,ry,rz)
  }

  // Iconic fluffy yellow cheek hair-tufts flaring softly around both cheeks!
  for(const j of [-1,1]){
   const tuftSpecs=[
    [j*.176,.112,.044,j*.256,.106,.056,.042,.014],
    [j*.172,.078,.052,j*.248,.052,.064,.040,.012],
    [j*.154,.052,.048,j*.212,.016,.058,.034,.011],
   ]
   for(const [ax,ay,az,bx,by,bz,r0,r1] of tuftSpecs){
    rod(head,EAR_YELLOW,[ax,ay,az],[bx,by,bz],r0,r1,10)
    ball(head,EAR_YELLOW,ax,ay,az,r0*.98)
   }
   // Subtle warm-yellow shadow fluff under the back cheek locks.
   ball(head,EAR_SHADE,j*.156,.068,-.028,.056,.054,.056)
  }

  // Huge dramatically flared bright-yellow fennec ears with pale-yellow recessed inner cups!
  const outerEarGeo=fennecEarGeometry(.44,.148,.056,false)
  const innerEarGeo=fennecEarGeometry(.36,.102,.034,true)
  const ears=[]
  for(const j of [-1,1]){
   const ear=G(head,j*.118,.244,-.008)
   ear.name=j<0?'comfy-ear-left':'comfy-ear-right'
   ear.userData.live=true
   mesh(ear,outerEarGeo,EAR_YELLOW,0,0,0)
   mesh(ear,innerEarGeo,EAR_INNER,0,.032,.012)
   // Cute little fluffy yellow ear-base hair tuft sprigs inside the lower ear opening.
   for(let k=0;k<2;k++){
    rod(ear,EAR_YELLOW,[-j*.032,.038+k*.042,.024],[j*.042,.066+k*.046,.032],.018,.006,7)
   }
   ear.rotation.order='YXZ'
   ear.rotation.y=j*.22
   ear.rotation.x=.06
   ear.rotation.z=-j*.58
   ears.push({ear,j})
  }

  // Big cheerful bright cobalt-blue round eyes with dark pupils & tiny white catchlights.
  const eyes=G(head,0,.148,.154)
  eyes.name='comfy-girl-eyes'
  eyes.userData.live=true
  for(const j of [-1,1]){
   const ex=j*.072
   // Bright cobalt-blue round iris.
   ball(eyes,EYE_BLUE,ex,.006,.004,.044,.049,.022)
   // Crisp dark pupil centered cleanly.
   ball(eyes,EYE_DARK,ex,.004,.017,.024,.028,.015)
   // Primary & secondary tiny white specular catchlights.
   ball(eyes,EYE_WHITE,ex-.012,.019,.025,.011,.011,.009)
   ball(eyes,EYE_WHITE,ex+.012,-.009,.024,.0055,.0055,.0055)
  }

  // Soft rose cheek blush, tiny warm nose dot, and sweet little dark curved smile.
  for(const j of [-1,1])ball(head,BLUSH,j*.108,.102,.142,.026,.014,.012)
  ball(head,NOSE,0,.122,.176,.011,.009,.010)
  const smilePts=[
   [-.038,.099,.157],
   [-.020,.088,.167],
   [0,.085,.170],
   [.020,.088,.167],
   [.038,.099,.157],
  ]
  for(let i=0;i<smilePts.length-1;i++){
   rod(head,SMILE,smilePts[i],smilePts[i+1],.0065,.0065,7)
  }

 // Shortest-arc angle interpolation (never wraps/snaps across +/-PI).
 function lerpAngle(a,b,f){
  const d=((b-a)%TAU+TAU*1.5)%TAU-Math.PI
  return a+d*f
 }

 // Expressive stair choreography (16.5s cycle across 15 steps):
 //   0.00 -  7.50s : Bouncy one-step-at-a-time hop down (0.50s/step) with squash/stretch & floppy ears
 //   7.50 -  9.20s : Cheeky bottom-landing celebratory spin + double-bounce wave
 //   9.20 - 15.20s : Brisk energetic alternating-stride walk back up (0.40s/step)
 //  15.20 - 16.50s : Smooth turn around at top landing + excited peek downhill
 const HOPS=treads.length-1 // 15 step transitions
 const HOP_DT=.50,DOWN_END=HOPS*HOP_DT // 7.50s
 const SPIN_END=DOWN_END+1.70          // 9.20s
 const WALK_DT=.40,UP_END=SPIN_END+HOPS*WALK_DT // 15.20s
 const PERIOD=UP_END+1.30              // 16.50s

 moving(site,t=>{
  const u=t%PERIOD
  let sx=topTread.x,sy=topTread.y,sz=topTread.z,syaw=topTread.yawDown
  let bodyY=.205,bodyRx=0,bodyRz=0,bodyScaleY=1
  let headRx=-.04,headRy=0,headRz=0
  let tailRx=.12,tailRy=.28*sin(t*4.6)
  let earLift=0,earFlop=0,earPitch=.06
 let legLx=0,legRx=0,legPosLy=HIP_BASE_Y,legPosRy=HIP_BASE_Y
 let armLx=-.06,armRx=-.06,armLz=-.12,armRz=.12,armLy=0,armRy=0
 const pinLegY=(targetY,siteY,rx)=>(targetY-siteY)/CG_SCALE-comfySoleOffset(rx)

 if(u<DOWN_END){
  // PHASE 1: GROUNDED, SPRINGY ONE-STEP-AT-A-TIME HOP DOWN!
  // Paws stay firmly planted on fromT (f=0..0.24) and toT (f=0.74..1.00) at 0.000u gap,
  // with a crisp nimble hop arc in between.
  const k=Math.min(HOPS-1,Math.floor(u/HOP_DT))
  const f=(u-k*HOP_DT)/HOP_DT
  const fromT=treads[HOPS-k],toT=treads[HOPS-1-k]
  const move=step(.24,.74,f)
  const air=clamp((f-.24)/.50)
  const arc=4*air*(1-air)

  sx=mix(fromT.x,toT.x,move)
  sz=mix(fromT.z,toT.z,move)
  sy=mix(fromT.y,toT.y,move)+.098*arc
  syaw=lerpAngle(fromT.yawDown,toT.yawDown,move)

  // Cute anticipation crouch -> nimble mid-air stretch -> grounded landing rebound!
  const crouch=f<.24?sin((f/.24)*Math.PI):0
  const land=f>.74?sin(((f-.74)/.26)*Math.PI):0
  bodyScaleY=1+.095*arc-.11*crouch-.12*land
  bodyY=.205-.026*crouch-.024*land+.010*arc
  const hopDir=k%2===0?1:-1
  bodyRx=.14*crouch+.08*land-.06*arc
  bodyRz=.05*hopDir*arc

  // Delayed-inertia yellow fennec ears bouncing joyfully on every single tread!
  earLift=.18*arc-.10*crouch-.11*land
  earFlop=.09*sin((f-.28)*TAU)
  earPitch=.08+.10*sin((f-.24)*TAU)
  // Outstretched cream arms flapping happily for balance mid-hop!
  const flap=.42*arc-.16*crouch-.12*land
  armLz=-(.14+flap)
  armRz=.14+flap
  armLx=-.14*arc+.14*crouch
  armRx=-.14*arc+.14*crouch
  armLy=-.10*arc
  armRy=.10*arc

  // Grounded soles during crouch & landing; neat playful tuck mid-hop.
  legLx=-.34*arc+.12*crouch+.06*land
  legRx=-.34*arc+.12*crouch+.06*land
  if(f<=.24){
   legPosLy=pinLegY(fromT.y,sy,legLx)
   legPosRy=pinLegY(fromT.y,sy,legRx)
  }else if(f>=.74){
   legPosLy=pinLegY(toT.y,sy,legLx)
   legPosRy=pinLegY(toT.y,sy,legRx)
  }else{
   legPosLy=HIP_BASE_Y+.028*arc
   legPosRy=HIP_BASE_Y+.028*arc
  }

  headRx=-.06+.10*crouch-.08*arc+.08*land
  headRy=.09*hopDir*arc
  headRz=.062*hopDir*sin((f-.18)*Math.PI)
  tailRx=.16+.22*arc
  tailRy=.36*sin(t*7.2)
 }else if(u<SPIN_END){
  // PHASE 2: CHEEKY CELEBRATORY SPIN & DOUBLE-BOUNCE AT THE BOTTOM LANDING!
  const p=(u-DOWN_END)/(SPIN_END-DOWN_END)
  const bot=treads[0]
  const bounceRaw=p<.66?Math.abs(sin((p/.66)*Math.PI*2)):0
  const bounce=bounceRaw*step(.68,.56,p)
  sx=bot.x;sz=bot.z
  sy=bot.y+.078*bounce
  if(p<.72){
   // Full joyful 360-degree celebratory spin!
   syaw=bot.yawDown+TAU*step(.08,.70,p)
  }else{
   // Settle cleanly facing uphill ready for the brisk climb back up!
   syaw=lerpAngle(bot.yawDown,bot.yawUp,step(.72,.98,p))
  }
  bodyScaleY=1+.06*bounce-.045*(1-bounce)
  bodyY=.205+.010*bounce
  bodyRz=.085*sin(p*TAU*2)
  earLift=.16*bounce
  earFlop=.09*sin(t*12)
  const wave=sin(t*11)
  armLz=-(.34+.20*wave)
  armRz=.34-.20*wave
  armLx=-.18+.15*cos(t*11)
  armRx=-.18-.15*cos(t*11)
  legLx=-.18*bounce
  legRx=-.18*bounce
  if(bounce<.02){
   legPosLy=pinLegY(bot.y,sy,legLx)
   legPosRy=pinLegY(bot.y,sy,legRx)
  }else{
   legPosLy=HIP_BASE_Y+.012*bounce
   legPosRy=HIP_BASE_Y+.012*bounce
  }
  headRx=-.10+.06*bounce
  headRz=.11*sin(p*TAU*2)
  tailRy=.48*sin(t*10.5)
 }else if(u<UP_END){
  // PHASE 3: GROUNDED ALTERNATING-STRIDE WALK BACK UP THE STAIRS!
  // On every single step, the planted stance foot stays pinned flush at 0.000u on its stone
  // tread (fromT during f=0..0.50, toT during f=0.50..1.00) while the swing foot steps up cleanly!
  const k=Math.min(HOPS-1,Math.floor((u-SPIN_END)/WALK_DT))
  const f=((u-SPIN_END)-k*WALK_DT)/WALK_DT
  const fromT=treads[k],toT=treads[k+1]
  const move=step(.10,.92,f)
  const lift=sin(f*Math.PI)
  const leftSwing=k%2===0
  const side=leftSwing?1:-1
  const stride=side*lift

  sx=mix(fromT.x,toT.x,move)
  sz=mix(fromT.z,toT.z,move)
  sy=mix(fromT.y,toT.y,step(.18,.88,f))
  syaw=lerpAngle(fromT.yawUp,toT.yawUp,move)

  // Energetic uphill lean, alternating grounded strides & opposing rhythmic arm swing!
  bodyY=.205+.008*lift
  bodyRx=.14+.038*lift
  bodyRz=.055*stride
  bodyScaleY=1+.022*lift

  // Swing foot rises over riser & plants on toT at f=0.50; trailing foot holds fromT then pulls up to toT.
  let swingRx,stanceRx,swingTargetY,stanceTargetY
  if(f<.5){
   const p=f/.5 // 0..1: lead foot swings from fromT onto toT while stance foot stays planted on fromT
   const ps=step(0,1,p)
   swingRx=mix(0,-.48,ps)
   stanceRx=mix(0,.28,ps)
   swingTargetY=mix(fromT.y,toT.y,ps)+.042*sin(p*Math.PI)
   stanceTargetY=fromT.y
  }else{
   const p=(f-.5)/.5 // 0..1: lead foot is now planted on toT while trailing foot lifts cleanly over riser onto toT
   const ps=step(0,1,p)
   swingRx=mix(-.48,0,ps)
   stanceRx=mix(.28,0,ps)
   swingTargetY=toT.y
   stanceTargetY=mix(fromT.y,toT.y,step(0,.70,p))+.052*sin(p*Math.PI)
  }
  if(leftSwing){
   legLx=swingRx;legRx=stanceRx
   legPosLy=pinLegY(swingTargetY,sy,legLx)
   legPosRy=pinLegY(stanceTargetY,sy,legRx)
  }else{
   legRx=swingRx;legLx=stanceRx
   legPosRy=pinLegY(swingTargetY,sy,legRx)
   legPosLy=pinLegY(stanceTargetY,sy,legLx)
  }

  armLx=-.14+.46*stride
  armRx=-.14-.46*stride
  armLz=-.12-.05*lift
  armRz=.12+.05*lift

  headRx=-.12+.04*lift
  headRy=.07*stride
  headRz=-.06*stride
  earLift=.06*lift
  earFlop=.055*stride
  earPitch=.10+.04*lift
  tailRx=.20+.07*lift
  tailRy=.34*sin(t*6.4)
 }else{
  // PHASE 4: SMOOTH GROUNDED TURN AROUND AT THE TOP LANDING & EXCITED PEEK DOWNHILL!
  const p=(u-UP_END)/(PERIOD-UP_END)
  const peek=p>.68?sin(((p-.68)/.32)*Math.PI):0
  sx=topTread.x;sz=topTread.z
  sy=topTread.y+.032*peek
  // Turn smoothly around via the front-facing side toward downhill!
  syaw=lerpAngle(topTread.yawUp,topTread.yawDown,step(.10,.72,p))
  bodyRx=mix(.14,.04,step(0,.45,p))+.08*peek
  bodyRz=.07*sin(p*TAU)
  bodyScaleY=1+.04*peek
  earLift=.11*peek
  earFlop=.08*sin(t*9)
  armLz=-(.16+.16*peek)
  armRz=.16+.16*peek
  headRx=-.06+.10*peek
  headRy=.16*sin(p*TAU)
  tailRy=.38*sin(t*7.5)
  legPosLy=peek<.02?pinLegY(topTread.y,sy,legLx):HIP_BASE_Y
  legPosRy=peek<.02?pinLegY(topTread.y,sy,legRx):HIP_BASE_Y
 }

 site.position.set(sx,sy,sz)
 site.rotation.y=syaw

 const bodyScaleXZ=1/Math.sqrt(Math.max(.75,bodyScaleY))
 body.position.y=bodyY
 body.rotation.set(bodyRx,0,bodyRz)
 body.scale.set(bodyScaleXZ,bodyScaleY,bodyScaleXZ)

 head.rotation.set(headRx,headRy,headRz)
 tail.rotation.set(tailRx,tailRy,0)

 legs[0].leg.rotation.x=legLx;legs[0].leg.position.y=legPosLy
 legs[1].leg.rotation.x=legRx;legs[1].leg.position.y=legPosRy

 arms[0].arm.rotation.set(armLx,armLy,armLz)
 arms[1].arm.rotation.set(armRx,armRy,armRz)
  // Perky ear wiggle with lively follow-through!
  const perk=step(.72,.98,sin(t*1.7+.9))*sin(t*14)*.075
  for(const {ear,j} of ears){
   const flare=Math.min(.64,Math.max(.30,.58-earLift+earFlop*.5))
   ear.rotation.z=-j*flare+j*perk*.85
   ear.rotation.x=earPitch
  }

  // Natural joyful blink every ~3.8 seconds.
  const blinkCycle=(t+1.3)%3.85
  const blink=step(0,.055,blinkCycle)*step(.16,.085,blinkCycle)
  eyes.scale.y=1-.92*blink
 })

 const spot=hot(site,0,.62,0,.58,'Comfy Girl','The cheerful fennec fox girl hops playfully down the curving stone stairs one step at a time, then marches back up.')
 spot.zoom=2.08
 buildKodamaGrove()
 buildDreadPirateMink()
 return site
 })
}

// Storybook mini-grove of 4 smaller hillside trees right beside Comfy Girl's stairs,
// inhabited by 5 playful Princess Mononoke Kodama tree spirits peeking & head-rattling!
function buildKodamaGrove(){
 return district(913245,()=>{
  const grove=G(world,0,0,0)
  grove.name='kodama-grove'

  const foliagePal=[0x6d7d34,0x7e8e3c,0x5c6d2c,0x8ea044,0x536328]
  const mossPal=[0x4c682e,0x5d7936,0x3f5826]
  const fernPal=[0x4d7330,0x648c3a,0x3f6327]

  // Build a smaller, storybook-gnarled hillside tree (~0.55-0.75x of the giant island oaks)
  // with surface-hugging roots, open lower trunk sightlines for hiding Kodama, and lush tiered foliage.
  function miniTree(x,z,s,leanX,leanZ){
   const base=H(x,z)
   const p=G(grove,x,base,z,0,s)
   p.name='kodama-tree'
   const r0=.148
   const mid=[leanX*.35,.72,leanZ*.35]
   const top=[leanX*.75,1.46,leanZ*.75]
   // Deep anchor & gnarled slender trunk.
   rod(p,bark,[0,-.75,0],mid,r0*1.28,r0*.95,9)
   rod(p,wood,mid,top,r0*.95,.074,9)
   // Flared mossy surface roots hugging the hillside terrain cleanly.
   for(let i=0;i<6;i++){
    const a=TAU*i/6+rand(-.18,.18)
    let len=.46,off=0
    for(let tr=0;tr<4;tr++){
     off=(H(x+len*s*sin(a),z+len*s*cos(a))-base)/s
     if(off>-.24)break
     len*=.70
    }
    const toe=[len*sin(a),Math.min(.11,off-.04),len*cos(a)]
    rod(p,i%2?wood:bark,[0,.28,0],toe,r0*.64,.022,7)
   }
   // Mossy root knoll cushions tucked around the base.
   for(let i=0;i<3;i++){
    const a=TAU*i/3+.4
    rock(p,pick(mossPal),.16*sin(a),.05,.16*cos(a),.18,.08,.16)
   }
   // Open storybook branches lifting layered low-poly olive/sage foliage crowns cleanly overhead.
   for(let i=0;i<6;i++){
    const a=TAU*i/6+rand(-.22,.22)
    const reach=rand(.38,.66)
    const bx=top[0]+reach*sin(a),bz=top[2]+reach*cos(a),by=rand(1.28,1.56)
    const elbow=[mix(mid[0],bx,.56),by-.24,mix(mid[2],bz,.56)]
    rod(p,i%2?bark:wood,[mid[0],.92,mid[2]],elbow,.078,.052,7)
    rod(p,wood,elbow,[bx,by,bz],.054,.028,7)
    for(let j=0;j<4;j++){
     const r=rand(.21,.34)
     rock(p,pick(foliagePal),bx+rand(-.18,.18),by+rand(-.04,.22),bz+rand(-.18,.18),r,r*.74,r,j===0)
    }
   }
   // Soft crowning dome puffs.
   for(let j=0;j<8;j++){
    rock(p,pick(foliagePal),top[0]+rand(-.38,.38),rand(1.52,1.82),top[2]+rand(-.34,.34),.36,.28,.34)
   }
   return {group:p,x,y:base,z,s}
  }

  // Dainty arching woodland fern cluster to frame mossy roots & the fern-peeking Kodama.
  function fernCluster(x,y,z,scale=1,count=6){
   const f=G(grove,x,y,z,0,scale)
   for(let i=0;i<count;i++){
    const a=TAU*i/count+rand(-.18,.18)
    const len=rand(.16,.24),h=rand(.12,.18)
    const mid=[sin(a)*len*.55,h*.82,cos(a)*len*.55]
    const tip=[sin(a)*len,h*.55,cos(a)*len]
    const col=pick(fernPal)
    rod(f,col,[0,.01,0],mid,.014,.010,5)
    rod(f,col,mid,tip,.010,.003,5)
    // Pair of little frond leaflets along the arching stem.
    const px=cos(a)*.028,pz=-sin(a)*.028
    for(const s of [-1,1]){
     const leaf=box(f,col,mid[0]+px*s,mid[1],mid[2]+pz*s,.038,.006,.022)
     leaf.rotation.set(.25,a+s*.45,.18*s)
    }
   }
   return f
  }

  // 4 smaller storybook trees stepping gently up the lush inner hillside flank right next to
  // Comfy Girl's stairs (strictly outside her cleared corridor & off routeData[1]).
  const treeA=miniTree(-2.82,3.58,.38,-.08,.06)  // Lower-stair sentry (beside treads 3..5)
  const treeB=miniTree(-3.10,2.52,.35,-.06,.08)  // Mid-hillside moss knoll (above treads 8..10)
  const treeC=miniTree(-3.86,2.38,.39,-.10,.05)  // Upper-mid terrace lookout (beside treads 12..13)
  const treeD=miniTree(-4.28,1.48,.34,-.05,.07)  // High terrace companion (beside treads 17..18)

  // Add a charming low perch bough on Tree C facing out toward the stairs for Rattler #4!
  rod(treeC.group,bark,[-.02,.52,.04],[-.34,.62,.36],.075,.046,8)
  rock(treeC.group,mossPal[0],-.22,.63,.24,.12,.055,.11)

  // Shared luminous moon-white / bone-ivory Kodama material with gentle pale-mint night glow!
  const kodamaMat=new T.MeshLambertMaterial({
   color:0xf2f6ee,
   emissive:0x9ae8c2,
   emissiveIntensity:.16
  })
  const kodamaDarkMat=new T.MeshBasicMaterial({color:0x151a17})

 // Shared reusable smooth spheres baked into 3 merged local BufferGeometries per spirit
 // (1 body+limbs mesh, 1 white head mesh, 1 dark face-dots mesh): 65+50 -> 15+10 draws (-90!).
 const kOrb=new T.SphereGeometry(1,14,10)
 const kDot=new T.SphereGeometry(1,10,8)

 // Inline local BufferGeometry merger preserving exact positions, normals, and smooth shading.
 function mergeLocalParts(parts){
  const m4=new T.Matrix4(),nm3=new T.Matrix3()
  const posV=new T.Vector3(),nrmV=new T.Vector3(),sclV=new T.Vector3()
  const eul=new T.Euler(),quat=new T.Quaternion()
  let totalVerts=0
  for(const p of parts){
   const src=p.geo
   totalVerts+=src.index?src.index.count:src.attributes.position.count
  }
  const positions=new Float32Array(totalVerts*3)
  const normals=new Float32Array(totalVerts*3)
  let out=0
  for(const p of parts){
   posV.set(p.x,p.y,p.z)
   eul.set(p.rx||0,p.ry||0,p.rz||0)
   quat.setFromEuler(eul)
   sclV.set(p.sx,p.sy,p.sz)
   m4.compose(posV,quat,sclV)
   nm3.getNormalMatrix(m4)
   const src=p.geo
   const pa=src.attributes.position,na=src.attributes.normal
   const idx=src.index
   const count=idx?idx.count:pa.count
   for(let i=0;i<count;i++){
    const vi=idx?idx.getX(i):i
    posV.fromBufferAttribute(pa,vi).applyMatrix4(m4)
    nrmV.fromBufferAttribute(na,vi).applyNormalMatrix(nm3).normalize()
    const o=out*3
    positions[o]=posV.x;positions[o+1]=posV.y;positions[o+2]=posV.z
    normals[o]=nrmV.x;normals[o+1]=nrmV.y;normals[o+2]=nrmV.z
    out++
   }
  }
  const merged=new T.BufferGeometry()
  merged.setAttribute('position',new T.BufferAttribute(positions,3))
  merged.setAttribute('normal',new T.BufferAttribute(normals,3))
  return merged
 }

 // Cache merged body geometry per pose ('stand', 'sit', 'peek') plus shared head & face-dots geos.
 const bodyGeoCache=new Map()
 function kodamaBodyGeo(pose){
  if(bodyGeoCache.has(pose))return bodyGeoCache.get(pose)
  const parts=[
   // Plump pear-shaped lower belly & slender chest + short neck.
   {geo:kOrb,x:0,y:.32,z:0,sx:.25,sy:.28,sz:.24},
   {geo:kOrb,x:0,y:.53,z:0,sx:.185,sy:.21,sz:.18},
   {geo:kOrb,x:0,y:.69,z:0,sx:.095,sy:.09,sz:.095},
  ]
  // Tiny stubby legs & arms adapted to pose ('stand', 'sit', or 'peek').
  for(const j of [-1,1]){
   if(pose==='sit'){
    parts.push({geo:kOrb,x:j*.12,y:.14,z:.16,rx:.22,sx:.078,sy:.076,sz:.15})
   }else{
    parts.push({geo:kOrb,x:j*.11,y:.10,z:.02,sx:.082,sy:.12,sz:.088})
   }
   parts.push({
    geo:kOrb,
    x:j*.22,y:.48,z:pose==='peek'?.14:.06,
    rx:pose==='peek'?-.88:-.35,
    rz:-j*(pose==='peek'?.36:.26),
    sx:.068,sy:.135,sz:.068
   })
  }
  const geo=mergeLocalParts(parts)
  bodyGeoCache.set(pose,geo)
  return geo
 }

 const kodamaHeadGeo=mergeLocalParts([
  // Slightly oversized smooth oval head with subtle Miyazaki asymmetry + soft cheek fullness.
  {geo:kOrb,x:0,y:.26,z:0,rz:.05,sx:.33,sy:.35,sz:.30},
  {geo:kOrb,x:-.06,y:.21,z:.03,sx:.28,sy:.26,sz:.26},
  {geo:kOrb,x:.06,y:.23,z:.02,sx:.27,sy:.25,sz:.26},
 ])

 // ICONIC 3 ASYMMETRICAL DARK HOLLOW OVAL DOTS:
 // Left eye (slightly taller oval), Right eye (smaller rounder & slightly lower), tiny 'o' mouth!
 const kodamaDotsGeo=mergeLocalParts([
  {geo:kDot,x:-.112,y:.305,z:.276,rz:.12,sx:.064,sy:.082,sz:.030},
  {geo:kDot,x:.104,y:.278,z:.280,rz:-.08,sx:.052,sy:.062,sz:.030},
  {geo:kDot,x:.012,y:.158,z:.284,rz:.04,sx:.040,sy:.048,sz:.028},
 ])

 // Sculpt one adorable Princess Mononoke Kodama tree spirit (3 draws: body, white head, dark dots).
 function makeKodama(parent,x,y,z,yaw,scale,pose='stand'){
  const root=G(parent,x,y,z,yaw,scale)
  root.name='kodama-spirit'
  root.userData.live=true

  const body=G(root,0,0,0)
  body.userData.live=true
  const bodyMesh=new T.Mesh(kodamaBodyGeo(pose),kodamaMat)
  bodyMesh.castShadow=true
  bodyMesh.receiveShadow=true
  body.add(bodyMesh)

  const head=G(body,0,.74,0)
  head.userData.live=true
  const headMesh=new T.Mesh(kodamaHeadGeo,kodamaMat)
  headMesh.castShadow=true
  headMesh.receiveShadow=true
  head.add(headMesh)

  const dotsMesh=new T.Mesh(kodamaDotsGeo,kodamaDarkMat)
  head.add(dotsMesh)

  return {root,body,head}
 }

  // Yaw helper pointing a Kodama toward Comfy Girl's stairs / Front-Left viewer.
  const faceToward=(fx,fz,tx,tz)=>Math.atan2(tx-fx,tz-fz)

  // 1) TRUNK PEEKER #1 — hiding behind Tree A's trunk, peeking shyly sideways toward Comfy Girl!
  const yawA=faceToward(treeA.x,treeA.z,-3.65,3.88)
  const p1=G(grove,treeA.x-sin(yawA)*.07,treeA.y+.03,treeA.z-cos(yawA)*.07,yawA)
  p1.userData.live=true
  const k1=makeKodama(p1,0,0,0,0,.175,'peek')
  moving(p1,t=>{
   const cyc=(t+.4)%6.4
   // Smooth peek-out (1.2..4.4s) -> curious head tilt -> shy duck back behind trunk!
   const out=step(.8,1.55,cyc)*step(4.95,4.25,cyc)
   const curious=step(1.6,2.15,cyc)*step(4.15,3.6,cyc)
   k1.root.position.set(mix(.01,.115,out),mix(0,.018,out),mix(-.01,.055,out))
   k1.body.rotation.z=-.26*out
   k1.head.rotation.set(-.05*out,.18*out,.28*curious+.06*sin(t*5.2)*curious)
  })

  // 2) TRUNK PEEKER #2 — hiding behind Tree B's trunk, peeking out from the opposite side!
  const yawB=faceToward(treeB.x,treeB.z,-4.22,3.24)
  const p2=G(grove,treeB.x-sin(yawB)*.06,treeB.y+.04,treeB.z-cos(yawB)*.06,yawB)
  p2.userData.live=true
  const k2=makeKodama(p2,0,0,0,0,.17,'peek')
  moving(p2,t=>{
   const cyc=(t+3.1)%7.4
   const out=step(1.0,1.75,cyc)*step(5.6,4.85,cyc)
   const curious=step(1.85,2.4,cyc)*step(4.75,4.15,cyc)
   k2.root.position.set(mix(-.01,-.11,out),mix(0,.016,out),mix(-.01,.052,out))
   k2.body.rotation.z=.25*out
   k2.head.rotation.set(-.04*out,-.16*out,-.30*curious+.05*sin(t*4.8)*curious)
  })

  // Iconic Princess Mononoke Kodama head-tilt rattle animation helper:
  // slow dreamy ~65-deg sideways tilt -> brief crisp high-frequency wooden rattle -> cheerful snap upright!
  function animateRattler(k,t,period,phase,dir){
   const u=((t+phase)%period)/period
   let rz=0,ry=0,rx=0,hop=0
   if(u<.26){
    // Calm watchful breathing & gentle gaze toward Comfy Girl.
    rz=.05*sin(t*2.1)
    ry=.08*sin(t*1.3+phase)
   }else if(u<.48){
    // Slow curious sideways tilt to ~65 degrees (~1.13 rad)!
    const p=step(.26,.48,u)
    rz=dir*1.12*p
    ry=dir*.12*p
    rx=.06*p
   }else if(u<.74){
    // Iconic playful rapid head rattle wobble!
    const env=step(.48,.53,u)*step(.74,.69,u)
    rz=dir*1.12+.17*sin(t*31+phase)*env
    ry=dir*.12+.14*cos(t*27+phase)*env
    rx=.06+.06*sin(t*23)*env
   }else if(u<.88){
    // Cheerful crisp snap back upright with tiny springy overshoot & happy body bounce!
    const p=(u-.74)/.14
    const snap=1-Math.exp(-8*p)*cos(p*Math.PI*2.2)
    rz=dir*1.12*(1-snap)
    ry=dir*.12*(1-step(0,.6,p))
    hop=.016*sin(p*Math.PI)
   }else{
    rz=.04*sin(t*2.1)
   }
   k.head.rotation.set(rx,ry,rz)
   k.body.position.y=hop
   k.body.rotation.z=-rz*.08
  }

  // 3) HEAD-RATTLER #3 — sitting perched on Tree C's mossy front root facing the stairs!
  const yawC=faceToward(treeC.x,treeC.z,-4.65,2.60)
  const rx3=treeC.x+sin(yawC)*.14,rz3=treeC.z+cos(yawC)*.14
  const k3=makeKodama(grove,rx3,H(rx3,rz3)+.02,rz3,yawC+.18,.18,'sit')
  moving(k3.root,t=>animateRattler(k3,t,5.8,.7,1))

  // 4) HEAD-RATTLER #4 — perched up on Tree C's low mossy bough right beside Rattler #3!
  const bx4=treeC.x-.23*treeC.s,by4=treeC.y+.65*treeC.s,bz4=treeC.z+.24*treeC.s
  const k4=makeKodama(grove,bx4,by4,bz4,yawC-.14,.165,'sit')
  moving(k4.root,t=>animateRattler(k4,t,6.7,3.4,-1))

  // 5) FERN / ROCK PEEKER #5 — tucked behind a mossy stone & fern tuft beside lower treads 4..5,
  // popping its glowing round head & tiny hands up to watch Comfy Girl, tilting curiously, then ducking!
  const fx5=-3.06,fz5=3.44,fy5=H(fx5,fz5)
  const yaw5=faceToward(fx5,fz5,-3.78,3.74)
  // Mossy rock & lush fern fronds directly in front of Peeker #5 so it genuinely hides behind them.
  rock(grove,mossPal[1],fx5+sin(yaw5)*.08,fy5+.05,fz5+cos(yaw5)*.08,.11,.085,.095)
  fernCluster(fx5+sin(yaw5)*.05,fy5,fz5+cos(yaw5)*.05,.92,7)
  fernCluster(treeA.x-.12,H(treeA.x-.12,treeA.z+.06),treeA.z+.06,.78,5)
  fernCluster(treeD.x+.08,H(treeD.x+.08,treeD.z+.10),treeD.z+.10,.76,5)
  const p5=G(grove,fx5,fy5-.04,fz5,yaw5)
  p5.userData.live=true
  const k5=makeKodama(p5,0,0,0,0,.175,'peek')
  moving(p5,t=>{
   const cyc=(t+1.9)%6.9
   const up=step(.9,1.55,cyc)*step(5.2,4.55,cyc)
   const curious=step(1.65,2.2,cyc)*step(4.45,3.85,cyc)
   const rattleEnv=step(2.6,2.8,cyc)*step(3.55,3.35,cyc)
   k5.root.position.y=mix(-.03,.095,up)
   k5.head.rotation.set(-.08*up,.16*sin(t*1.9)*curious,(.38*sin(t*1.6)+.14*sin(t*29)*rattleEnv)*curious)
   // Gentle shared dusk & night luminescence driven directly by daylight.value!
   const nightGlow=Math.pow(clamp(1-daylight.value),1.25)
   kodamaMat.emissiveIntensity=mix(.14,.76,nightGlow)*(.93+.07*sin(t*2.2))
  })

  // Standalone inspection hotspot for the Forest Spirits grove.
  const spot=hot(grove,-3.48,1.35,2.85,.72,'Forest Spirits','Shy pale Kodama tree spirits hide behind four small hillside trees beside the stairs, peeking out and rattling their tilted heads as Comfy Girl hops past.')
  spot.zoom=2.12
  return grove
 })
}

// The Dread Pirate Roberts Mink (The Princess Bride): an orange Astrid mink in Westley's
// black bandit costume climbing hand-over-hand up a taut hemp rope on the sheer rocky
// cliff face just right of Pip & Milo's Tea Picnic and directly below the Artist's Studio!
function buildDreadPirateMink(){
 return district(913248,()=>{
  // Cliff-face local frame at az = 39.5 deg, r = 6.20:
  //   site origin (3.944, 0, 4.784), +Z outward toward Front/Front-Right, -Z into sheer rock,
  //   plumb vertical climbing rope running strictly along site (x = 0, z = 0).
  const AZ=39.5*Math.PI/180
  const R_ROPE=6.20
  const siteX=R_ROPE*sin(AZ),siteZ=R_ROPE*cos(AZ)
  const site=G(world,siteX,0,siteZ,AZ)
  site.name='dread-pirate-mink-cliff'

  // Exact raycast-measured sheer stone wall surface z_wall(y) in site-local coords (z < 0 is rock).
  // Measured across left boot (x=-0.09) and right boot (x=+0.09) from y=-0.34 down to y=-1.30.
  const WALL_SAMPLES=[
   [-0.34,-0.038,-0.051],
   [-0.40,-0.043,-0.059],
   [-0.46,-0.102,-0.047],
   [-0.52,-0.084,-0.032],
   [-0.58,-0.075,-0.036],
   [-0.64,-0.074,-0.044],
   [-0.70,-0.066,-0.051],
   [-0.76,-0.061,-0.047],
   [-0.82,-0.055,-0.039],
   [-0.88,-0.049,-0.030],
   [-0.94,-0.043,-0.077],
   [-1.00,-0.037,-0.090],
   [-1.06,-0.032,-0.127],
   [-1.12,-0.077,-0.120],
   [-1.18,-0.133,-0.130],
   [-1.24,-0.217,-0.210],
  [-1.30,-0.261,-0.293],
  [-1.36,-0.299,-0.298],
  [-1.42,-0.299,-0.086],
  [-1.48,-0.299,-0.092],
  [-1.54,-0.303,-0.167],
  [-1.60,-0.307,-0.343],
  [-1.66,-0.310,-0.360],
  [-1.72,-0.325,-0.379],
 ]
  function cliffWallZ(y,siteSide){
   const col=siteSide<0?1:2
   if(y>=WALL_SAMPLES[0][0])return WALL_SAMPLES[0][col]
   const last=WALL_SAMPLES.length-1
   if(y<=WALL_SAMPLES[last][0])return WALL_SAMPLES[last][col]
   for(let i=0;i<last;i++){
    const a=WALL_SAMPLES[i],b=WALL_SAMPLES[i+1]
    if(y<=a[0]&&y>=b[0]){
     const f=(a[0]-y)/(a[0]-b[0])
     return mix(a[col],b[col],f)
    }
   }
   return WALL_SAMPLES[last][col]
  }

  // Palette — Astrid orange fur & cream (both registered in finishes.js `nap`), plus Westley's black bandit kit.
  const FUR=0xf26b21
  const CREAM=0xffedca
  const PAW=0x412422
  const MASK_BLK=0x1b1c20
  const SCARF_BLK=0x1f2126
  const SHIRT_BLK=0x222429
  const SHIRT_TRIM=0x2d3038
  const BREECHES=0x25272d
  const BELT_BRN=0x3a281e
  const BOOT_BLK=0x211b19
  const BRASS=0xe8a248
  const STEEL=0xc9d0d8
  const NOSE_INK=0x321f24
  const ROPE_HEMP=0xc4a46b
  const ROPE_DARK=0xa8864e
  const IRON=0x3b3f47

  // === 1. TOP CLIFF-EDGE ANCHOR POST, IRON PITON & TAUT CLIMBING ROPE ===
  // Driven solidly into the flat grassy Studio terrace brow at site (0, 0.494, -0.65)
  // -> world (3.530, 0.494, 4.283), completely clear of Studio porch, steps, and Tea Picnic!
  const postBase=[0,.20,-.65]
  const postTop=[0,.72,-.69] // leaned slightly back into the bank against rope tension
  rod(site,bark,postBase,postTop,.044,.038,9)
  rod(site,IRON,[0,.64,-.683],[0,.70,-.689],.044,.042,9)
  ball(site,BRASS,0,.728,-.692,.022,.014,.022)
  // Forged iron mooring ring bolted to the front of the anchor post.
  const topRing=ring(site,IRON,0,.60,-.645,.036,.009)
  topRing.rotation.y=Math.PI*.5
  // Hemp clove-hitch wraps knotted around the post + spare coil resting on the grassy brow.
  for(let k=0;k<3;k++){
   const wrap=ring(site,k===1?ROPE_DARK:ROPE_HEMP,0,.57+k*.024,-.677-k*.002,.047,.011)
   wrap.rotation.x=Math.PI*.5+.10
  }
  for(let k=0;k<2;k++){
   const coil=ring(site,k?ROPE_DARK:ROPE_HEMP,.115,.505+k*.018,-.64,.058-k*.008,.012)
   coil.rotation.x=Math.PI*.5
  }
  // Secondary forged iron piton & guide ring driven cleanly into the mossy stone brow lip.
  rod(site,IRON,[0,-.27,-.11],[0,-.18,-.045],.014,.011,7)
  const lipRing=ring(site,IRON,0,-.18,-.032,.024,.007)
  lipRing.rotation.y=Math.PI*.5

  // Upper taut rope run draping smoothly from anchor post over the brow lip onto the plumb axis.
  const upperRopePts=[
   [0,.595,-.640],
   [0,.508,-.585],
   [0,.270,-.480],
   [0,-.085,-.365],
   [0,-.132,-.145],
   [0,-.180,-.032],
   [0,-.220,0],
  ]
  for(let i=0;i<upperRopePts.length-1;i++){
   rod(site,ROPE_HEMP,upperRopePts[i],upperRopePts[i+1],.0135,.0135,8)
  }
  // Plumb vertical climbing rope hugging the sheer stone face from y = -0.22 down to y = -2.14.
  const ROPE_TOP_Y=-.22,ROPE_BOT_Y=-2.14
  rod(site,ROPE_HEMP,[0,ROPE_TOP_Y,0],[0,ROPE_BOT_Y,0],.0135,.0135,8)
  // Subtle braided climbing grip knots / whipped bands along the taut vertical line.
  for(let ky=-.42;ky>=-1.96;ky-=.28){
   const kband=ring(site,ROPE_DARK,0,ky,0,.0145,.0055)
   kband.rotation.x=Math.PI*.5
  }
  // Weighted figure-8 stopper knot & neat hemp tassel at the hanging bottom end.
  ball(site,ROPE_HEMP,0,ROPE_BOT_Y-.005,0,.026,.024,.026)
  ball(site,ROPE_DARK,0,ROPE_BOT_Y-.026,0,.022,.020,.022)
  rod(site,ROPE_HEMP,[0,ROPE_BOT_Y-.038,0],[0,ROPE_BOT_Y-.105,0],.012,.018,7)

  // === 2. SCULPTED ORANGE ASTRID MINK IN DREAD PIRATE ROBERTS COSTUME ===
  // Scale = 0.78 matching Astrid village minks; facing -Z in site-space (toward rope & cliff).
  const S=.78
  const actor=G(site,0,-1.20,.165,Math.PI,S)
  actor.name='dread-pirate-mink'
  actor.userData.live=true

  // Exact 2-bone analytical IK solver (zero per-frame heap allocations).
  const ARM_L1=.205,ARM_L2=.215
  const LEG_L1=.215,LEG_L2=.225
  const _vD=V(),_vDir=V(),_vPole=V(),_vE=V(),_vU=V(),_vF=V(),_vSide=V(),_vUp=V(),_vPLoc=V()
  const _mRot=new T.Matrix4(),_qInvU=new T.Quaternion()
  const _mActor=new T.Matrix4(),_mTorso=new T.Matrix4(),_mSiteToActor=new T.Matrix4(),_mSiteToTorso=new T.Matrix4()
  const _eActor=new T.Euler(0,0,0,'YXZ'),_qActor=new T.Quaternion()
  const _eTorso=new T.Euler(0,0,0,'YXZ'),_qTorso=new T.Quaternion()
  const _vPosA=V(),_vPosT=V(0,.245,0),_vScaleA=V(S,S,S),_vOne=V(1,1,1)
  const _vTgt=V(),_vPoleArg=V()

  function orientBoneZ(qOut,dir,upHint){
   _vUp.copy(upHint)
   _vSide.crossVectors(_vUp,dir)
   if(_vSide.lengthSq()<1e-6){
    _vUp.set(0,1,0)
    _vSide.crossVectors(_vUp,dir)
    if(_vSide.lengthSq()<1e-6){
     _vUp.set(1,0,0)
     _vSide.crossVectors(_vUp,dir)
    }
   }
   _vSide.normalize()
   _vUp.crossVectors(dir,_vSide).normalize()
   _mRot.makeBasis(_vSide,_vUp,dir)
   qOut.setFromRotationMatrix(_mRot)
  }

  function solveLimb2Bone(sh,tgt,l1,l2,poleHint,qUpperOut,qLowerOut){
   _vD.subVectors(tgt,sh)
   const rawDist=_vD.length()
   const minD=Math.abs(l1-l2)+.014
   const maxD=l1+l2-.003
   const d=Math.min(maxD,Math.max(minD,rawDist))
   if(rawDist<1e-6)_vDir.set(0,0,1)
   else _vDir.copy(_vD).multiplyScalar(1/rawDist)

   _vPole.copy(poleHint).addScaledVector(_vDir,-poleHint.dot(_vDir))
   if(_vPole.lengthSq()<1e-6)_vPole.set(0,1,0)
   else _vPole.normalize()

   const cosA=Math.min(1,Math.max(-1,(l1*l1+d*d-l2*l2)/(2*l1*d)))
   const sinA=Math.sqrt(Math.max(0,1-cosA*cosA))
   _vE.copy(sh).addScaledVector(_vDir,l1*cosA).addScaledVector(_vPole,l1*sinA)

   _vU.subVectors(_vE,sh).normalize()
   orientBoneZ(qUpperOut,_vU,_vPole)

   _vF.subVectors(tgt,_vE)
   if(_vF.lengthSq()<1e-8)_vF.copy(_vU)
   else _vF.normalize()
   _qInvU.copy(qUpperOut).invert()
   _vF.applyQuaternion(_qInvU).normalize()
   _vPLoc.copy(_vPole).applyQuaternion(_qInvU)
   orientBoneZ(qLowerOut,_vF,_vPLoc)
  }

  // --- Torso: matte-black billowing pirate shirt, open V-neck, leather belt & miniature rapier ---
  const TORSO_Y=.245
  const torso=G(actor,0,TORSO_Y,0)
  torso.name='dread-pirate-torso'
  torso.userData.live=true

  // Dark breeches pelvis base.
  ball(torso,BREECHES,0,.028,-.018,.168,.138,.154)
  // Billowing matte-black pirate shirt (gently bloused over the waist belt, broader shoulders).
  rod(torso,SHIRT_BLK,[0,.068,-.016],[0,.312,.010],.182,.152,14)
  ball(torso,SHIRT_BLK,0,.118,.006,.188,.110,.166)
  ball(torso,SHIRT_BLK,0,.278,.008,.168,.102,.146)
  // Soft draped cloth fold ribs along the back & chest so the black shirt catches moonlight & sun.
  for(const j of [-1,1]){
   rod(torso,SHIRT_TRIM,[j*.078,.095,-.145],[j*.068,.290,-.118],.042,.034,8)
   ball(torso,SHIRT_BLK,j*.142,.298,.012,.068,.062,.064) // puffed pirate shoulder caps
  }
  // Open V-neck collar revealing warm Astrid orange fur & cream throat!
  rod(torso,FUR,[0,.320,.008],[0,.495,.034],.090,.074,12)
  rod(torso,CREAM,[0,.290,.076],[0,.478,.056],.072,.054,12)
  for(const j of [-1,1]){
   // Open pirate shirt collar lapels framing the V-neck.
   rod(torso,SHIRT_TRIM,[j*.028,.245,.150],[j*.102,.352,.072],.024,.028,8)
   rod(torso,SHIRT_BLK,[j*.098,.350,.068],[j*.085,.352,-.085],.028,.026,8)
  }
  // Tiny V-neck lacing cord accents.
  for(let k=0;k<2;k++){
   rod(torso,0x5a5e68,[-.034,.272+k*.032,.148],[.034,.272+k*.032,.148],.006,.006,6)
  }
  // Dark leather pirate belt cinched cleanly at the waist with gleaming brass buckle!
  const belt=ring(torso,BELT_BRN,0,.076,-.008,.178,.028)
  belt.rotation.x=Math.PI*.5
  belt.scale.set(1.04,.94,1.15)
  // Gleaming brass belt buckle at front + brass hip studs.
  box(torso,BRASS,0,.078,.168,.072,.056,.024)
  box(torso,BELT_BRN,0,.078,.174,.036,.028,.018)
  ball(torso,BRASS,-.148,.078,.092,.014)
  ball(torso,BRASS,.148,.078,.092,.014)

  // Miniature Rapier Sword strapped neatly at his left hip (+X in actor-local -> camera-left outward flank)
  // angled dashingly backward & down so the gleaming steel blade & brass basket hilt shine cleanly!
  const sword=G(torso,.182,.072,-.018)
  sword.name='dread-pirate-rapier'
 sword.userData.live=true
  sword.rotation.set(.58,.24,-.22)
  // Leather sword frog & belt hanger loop.
  rod(sword,BELT_BRN,[-.015,.038,.015],[0,-.045,-.018],.024,.020,8)
  // Swept-hilt gleaming brass basket guard, quillons, leather grip & spherical brass pommel!
  rod(sword,BELT_BRN,[0,.015,.010],[0,.135,.010],.018,.016,8) // leather grip
  ball(sword,BRASS,0,.152,.010,.025)                           // brass pommel
  rod(sword,BRASS,[-.078,.006,.010],[.078,.006,.010],.010,.010,7) // crossguard quillons
  const cup=ring(sword,BRASS,0,.022,.010,.048,.010)           // swept brass basket cup
  cup.rotation.x=Math.PI*.5
  const knuckleBow=ring(sword,BRASS,0,.078,.044,.048,.008)    // brass knuckle bow
  knuckleBow.rotation.y=Math.PI*.5
  // Gleaming miniature steel rapier blade (0xc9d0d8) + slim dark leather frog cuff & brass chape!
  rod(sword,BELT_BRN,[0,-.006,.010],[0,-.095,.010],.022,.018,8)
  rod(sword,BRASS,[0,-.095,.010],[0,-.112,.010],.020,.017,8)
  rod(sword,STEEL,[0,-.110,.010],[0,-.495,.010],.014,.004,6)
  ball(sword,STEEL,0,-.500,.010,.005)

  // Long sleek orange Astrid mink tail with dark coffee tip curling out behind him for balance!
  const tail=G(torso,0,-.006,-.122)
  tail.name='dread-pirate-tail'
  tail.userData.live=true
  const tailPts=[
   [0,0,0],
   [.032,-.042,-.135],
   [.088,-.062,-.275],
   [.122,-.028,-.405],
   [.105,.046,-.515],
   [.058,.118,-.585],
  ]
  for(let i=0;i<5;i++){
   const r0=.066-i*.009,r1=.057-i*.009,segCol=i>=3?PAW:FUR
   rod(tail,segCol,tailPts[i],tailPts[i+1],r0,r1,10)
   ball(tail,i>=4?PAW:FUR,...tailPts[i],r0)
  }
  ball(tail,PAW,...tailPts[5],.022)

  // --- Head: sleek orange Astrid mink + black headscarf/bandana + black bandit eye-mask ---
  const head=G(torso,0,.535,.044)
  head.name='dread-pirate-head'
  head.userData.live=true

  // Sleek mustelid skull & tapered orange muzzle + warm cream lower jaw/chin (matching folk.js!).
  ball(head,FUR,0,.024,-.018,.156,.144,.176)
  ball(head,FUR,0,.038,.082,.110,.088,.104)
  rod(head,FUR,[0,.014,.062],[0,-.004,.306],.092,.044,14)
  ball(head,FUR,0,.002,.214,.068,.052,.088)
  ball(head,CREAM,0,-.048,.100,.106,.064,.120)
  ball(head,CREAM,0,-.036,.222,.055,.038,.080)
  ball(head,CREAM,0,-.070,.042,.084,.052,.084)
  ball(head,NOSE_INK,0,-.004,.316,.036,.027,.029)

  // Sleek black headscarf / pirate bandana wrapping the crown & back of his head cleanly.
  ball(head,SCARF_BLK,0,.066,-.036,.160,.128,.172)
  ball(head,SCARF_BLK,0,.022,-.116,.148,.112,.112)
  // Crisp folded headband rim angling rakishly across his brow above the mask.
  const browBand=ring(head,SHIRT_TRIM,0,.082,-.014,.152,.024)
  browBand.rotation.x=Math.PI*.5-.22
  browBand.scale.set(1.02,1.12,.92)
 // Cute small rounded orange Astrid mink ears (live-rigged so they pin back in alarm on the slip!).
 const ears=[]
 for(const j of [-1,1]){
  const ear=G(head,j*.140,.114,-.036)
  ear.name=j>0?'dread-pirate-ear-left':'dread-pirate-ear-right'
  ear.userData.live=true
  ear.rotation.order='YXZ'
  ear.rotation.set(0,j*.22,-j*.38)
  ball(ear,FUR,j*.004,.004,0,.054,.052,.034)
  ball(ear,PAW,j*.008,.002,.019,.036,.033,.018)
  ears.push({ear,j})
 }
  // Fitted black bandit eye-mask (0x1b1c20) hugging across snout bridge & around both eyes!
  const maskWrap=ring(head,MASK_BLK,0,.042,.004,.148,.034)
  maskWrap.rotation.x=Math.PI*.5+.04
  maskWrap.scale.set(1.02,1.14,1.18)
  box(head,MASK_BLK,0,.044,.152,.178,.066,.056)
  for(const j of [-1,1]){
   const patch=ball(head,MASK_BLK,j*.088,.044,.134,.068,.048,.048)
   patch.rotation.y=j*.36
  }
  // Expressive eyes & white catchlights peeking crisply through the black bandit eye-mask!
  const eyes=G(head,0,.046,.158)
  eyes.name='dread-pirate-eyes'
  eyes.userData.live=true
  for(const j of [-1,1]){
   ball(eyes,0xffffff,j*.084,0,.008,.025,.029,.016)
   ball(eyes,NOSE_INK,j*.084,0,.018,.019,.023,.014)
   ball(eyes,0xffffff,j*.080,.010,.028,.0085)
  }
  // Tied black bandana & mask knot at the nape + two cute fluttering black mask tails!
  ball(head,MASK_BLK,0,.028,-.188,.042,.038,.038)
  const maskTails=G(head,0,.026,-.196)
  maskTails.name='dread-pirate-mask-tails'
  maskTails.userData.live=true
  const tailRibbonL=G(maskTails,.018,.004,0)
  tailRibbonL.userData.live=true
  rod(tailRibbonL,MASK_BLK,[0,0,0],[.068,-.042,-.185],.019,.014,6)
  rod(tailRibbonL,MASK_BLK,[.068,-.042,-.185],[.125,-.078,-.315],.014,.006,6)
  const tailRibbonR=G(maskTails,-.018,-.004,0)
  tailRibbonR.userData.live=true
  rod(tailRibbonR,MASK_BLK,[0,0,0],[-.062,-.064,-.175],.019,.014,6)
  rod(tailRibbonR,MASK_BLK,[-.062,-.064,-.175],[-.118,-.112,-.305],.014,.006,6)

  // --- Articulated 2-Bone Arms: billowing black pirate sleeves + furred wrists + gripping paws ---
  const arms=[]
  for(const j of [1,-1]){ // j=+1 mink left (+X local), j=-1 mink right (-X local)
   const shLocal=V(j*.136,.304,.024)
   const arm=G(torso,shLocal.x,shLocal.y,shLocal.z)
   arm.name=j>0?'dread-pirate-arm-left':'dread-pirate-arm-right'
   arm.userData.live=true

   const upper=G(arm,0,0,0)
   upper.userData.live=true
   // Billowing black pirate upper sleeve with puffed gather near elbow.
   rod(upper,SHIRT_BLK,[0,0,0],[0,0,ARM_L1],.064,.056,10)
   ball(upper,SHIRT_BLK,0,0,ARM_L1*.55,.070,.066,.082)
   ball(upper,SHIRT_TRIM,0,0,ARM_L1,.054)

   const fore=G(upper,0,0,ARM_L1)
   fore.userData.live=true
   // Rolled-up black cuff -> orange Astrid mink forearm -> dark gripping paw wrapped around rope!
   rod(fore,SHIRT_BLK,[0,0,0],[0,0,ARM_L2*.46],.055,.046,10)
   const cuff=ring(fore,SHIRT_TRIM,0,0,ARM_L2*.46,.048,.012)
   rod(fore,FUR,[0,0,ARM_L2*.46],[0,0,ARM_L2*.88],.042,.034,10)
   // Curled gripping mink paw centered dead-on (0, 0, ARM_L2) so it wraps the taut rope!
   ball(fore,PAW,0,0,ARM_L2,.044,.044,.046)
   arms.push({arm,upper,fore,shLocal,j})
  }

  // --- Articulated 2-Bone Legs: dark breeches + cuffed dark leather pirate climbing boots ---
  const legs=[]
  for(const j of [1,-1]){ // j=+1 mink left (-X in site), j=-1 mink right (+X in site)
   const hipLocal=V(j*.102,.258,0)
   const leg=G(actor,hipLocal.x,hipLocal.y,hipLocal.z)
   leg.name=j>0?'dread-pirate-leg-left':'dread-pirate-leg-right'
   leg.userData.live=true

   const thigh=G(leg,0,0,0)
   thigh.userData.live=true
   rod(thigh,BREECHES,[0,0,0],[0,0,LEG_L1],.078,.062,10)
   ball(thigh,BREECHES,0,0,LEG_L1,.062)

   const shin=G(thigh,0,0,LEG_L1)
   shin.userData.live=true
   // Dark breeches knee -> turned-down dark leather pirate boot cuff -> sturdy climbing boot!
   rod(shin,BREECHES,[0,0,0],[0,0,LEG_L2*.30],.058,.052,10)
   const bootCuff=ring(shin,0x332a26,0,0,LEG_L2*.32,.058,.014)
   rod(shin,BOOT_BLK,[0,0,LEG_L2*.32],[0,0,LEG_L2*.90],.056,.048,10)
   // Rounded dark leather climbing boot sole bracing squarely against the cliff rock at (0,0,LEG_L2)!
   ball(shin,BOOT_BLK,0,-.016,LEG_L2-.014,.054,.068,.044)
   legs.push({leg,thigh,shin,hipLocal,j,siteSide:-j})
  }

 // === 3. HEROIC CLIMB & SCARY 4-BEAT ROPE SLIP-AND-FALL CHOREOGRAPHY (17.90s loop) ===
 //   0.00 -  9.60s : Steady athletic hand-over-hand climb up (4 pulls, Y_LOW -> Y_HIGH)
 //   9.60 - 12.10s : Cocky top-of-cliff pause — cheeky glance over shoulder ("As you wish!")
 //  12.10 - 12.75s : Beat 1 — Sudden right-boot slip-off, startled jerk, pinned ears & ~0.25s micro-hang!
 //  12.75 - 13.57s : Beat 2 — Scary t^2 gravity-accelerated plummet, frantic bicycling legs & upward tail!
 //  13.57 - 15.75s : Beat 3 — Hard last-second two-paw catch, elastic arrest bounce & pendulum swing!
 //  15.75 - 17.90s : Beat 4 — ~1.5s breathless recovery, sheepish glance around & boot re-plant!
 const Y_LOW=-1.20
 const Y_HIGH=-.68
 const CLIMB_STEPS=4
 const STEP_DT=2.40
 const CLIMB_END=CLIMB_STEPS*STEP_DT //  9.60s
 const PAUSE_END=CLIMB_END+2.50      // 12.10s
 const SLIP_END=PAUSE_END+.65        // 12.75s
 const FALL_END=SLIP_END+.82         // 13.57s
 const CATCH_END=FALL_END+2.18       // 15.75s
 const PERIOD=CATCH_END+2.15         // 17.90s
 const DY_STEP=(Y_HIGH-Y_LOW)/CLIMB_STEPS // 0.130u per hand-over-hand pull
 const Y_HANG=Y_HIGH-.044            // -0.724u at end of micro-hang
 const Y_CATCH_HIT=Y_LOW-.020        // -1.220u at catch arrest impact

 actor.rotation.order='YXZ'
 torso.rotation.order='YXZ'
 head.rotation.order='YXZ'

 moving(actor,t=>{
  const u=t%PERIOD
  let ay=Y_LOW,ax=0,swingZ=0,ary=0
  let torsoRx=-.11,torsoRy=0,torsoRz=0
  let headRx=-.26,headRy=0,headRz=0
  let handYL=Y_LOW+.34,handYR=Y_LOW+.47
  let handScrape=0
  let bootYL=Y_LOW+.06,bootYR=Y_LOW-.01
  let bootLiftL=0,bootLiftR=0
  let airMixL=0,airMixR=0
  let bootAirZL=.16,bootAirZR=.16
  let bootSplayL=0,bootSplayR=0
  let tailSway=.26*sin(t*3.2),tailPitch=.22
  let earPin=0,eyeWide=0,ribbonUp=0,swordJolt=0,recoverBlink=0

  if(u<CLIMB_END){
   // PHASE 1 — ATHLETIC HAND-OVER-HAND ROPE CLIMB UP!
   const k=Math.min(CLIMB_STEPS-1,Math.floor(u/STEP_DT))
   const f=(u-k*STEP_DT)/STEP_DT
   const y0=Y_LOW+k*DY_STEP
   const y1=y0+DY_STEP
   const leftReaches=k%2===0
   const reachP=step(.04,.44,f)
   const haulP=step(.36,.94,f)
   const footP=step(.14,.62,f)
   const footArc=sin(clamp((f-.14)/.48)*Math.PI)
   const effort=sin(clamp((f-.36)/.58)*Math.PI)

   ay=mix(y0,y1,haulP)
   const side=leftReaches?1:-1
   ax=.012*side*effort
   ary=.06*side*effort
   torsoRx=-.11-.05*effort
   torsoRy=-.14*side*(reachP*(1-haulP*.5))
   torsoRz=.065*side*effort
   headRx=-.26+.06*effort
   headRy=-.10*side*effort
   headRz=-.05*side*effort
   tailSway=.32*sin(t*4.6)+.14*side*effort
   tailPitch=.22+.09*effort

   const lowHold=y0+.34
   const midHold=y0+.47
   const hiHold=y1+.47
   if(leftReaches){
    handYR=midHold
    handYL=mix(lowHold,hiHold,reachP)
    bootYL=y0+.06
    bootYR=mix(y0-.01,y1+.06,footP)
    bootLiftR=.036*footArc
   }else{
    handYL=midHold
    handYR=mix(lowHold,hiHold,reachP)
    bootYR=y0+.06
    bootYL=mix(y0-.01,y1+.06,footP)
    bootLiftL=.036*footArc
   }
  }else if(u<PAUSE_END){
   // PHASE 2 — CHEEKY TOP-OF-CLIFF PAUSE & GLANCE BACK OVER SHOULDER ("As you wish!")
   const p=(u-CLIMB_END)/(PAUSE_END-CLIMB_END)
   const lookEnv=step(.14,.36,p)*step(.94,.76,p)
   const breath=sin(p*TAU*1.5)*step(0,.12,p)*step(1,.88,p)
   const footSettle=step(.02,.20,p)
   const footHop=sin(clamp((p-.02)/.18)*Math.PI)
   ay=Y_HIGH+.007*breath
   torsoRx=mix(-.11,-.12,step(0,.2,p))+.02*breath
   torsoRy=.32*lookEnv
   torsoRz=.05*lookEnv
   headRx=mix(mix(-.26,-.22,step(0,.2,p)),.06,lookEnv)+.03*breath
   headRy=1.24*lookEnv+.06*sin(t*3.1)*lookEnv
   headRz=-.14*lookEnv
   handYL=Y_HIGH+.34
   handYR=Y_HIGH+.47
   bootYL=Y_HIGH+.06
   bootYR=mix(Y_HIGH-.07,Y_HIGH+.01,footSettle)
   bootLiftR=.028*footHop
   tailSway=.32*sin(t*3.8)
   tailPitch=.24+.08*lookEnv
  }else if(u<SLIP_END){
   // BEAT 3A — SUDDEN SLIP-OFF! Right boot kicks out into empty air, startled head jerk,
   // orange ears pin flat back, wide eyes & brief ~0.25s micro-hang before losing traction!
   const p=(u-PAUSE_END)/(SLIP_END-PAUSE_END)
   const slipR=step(0,.28,p)
   const hang=step(.26,.64,p)
   const loseGrip=step(.68,1,p)
   const jolt=sin(clamp(p/.58)*Math.PI)
   const scramble=sin(p*TAU*3.5)*hang

   ay=Y_HIGH-.032*hang-.012*loseGrip
   ax=.024*jolt-.010*loseGrip
   swingZ=.044*slipR+.026*hang
   ary=-.14*jolt+.06*loseGrip
   torsoRx=mix(-.12,-.16,slipR)+.04*loseGrip
   torsoRy=.16*jolt
   torsoRz=-.16*jolt+.04*scramble
   // Startled head jerk down-right toward his slipping boot, then alarmed drop!
   headRx=mix(-.22,.34,step(.03,.24,p))+.12*loseGrip
   headRy=-.38*jolt+.10*scramble
   headRz=.15*jolt
   earPin=step(.03,.22,p)
   eyeWide=step(.02,.16,p)
   ribbonUp=.45*hang+.40*loseGrip
   swordJolt=-.18*jolt-.10*loseGrip

   // Right boot slips violently off the stone and kicks out into open air!
   airMixR=slipR
   bootYR=mix(Y_HIGH+.01,Y_HIGH-.15,slipR)+.032*scramble
   bootAirZR=.19+.055*slipR+.025*scramble
   bootSplayR=.032*slipR
   // Left boot scrambles briefly on the cliff face, then peels off into micro-hang!
   airMixL=step(.34,.72,p)
   bootYL=mix(Y_HIGH+.06,Y_HIGH-.07,airMixL)-.03*loseGrip
   bootAirZL=.14+.03*loseGrip
   bootSplayL=.016*airMixL

   // Paws yank taut as weight drops onto arms, then start losing purchase right before the plummet.
   handYL=mix(Y_HIGH+.34,ay+.51,step(.18,1,p))
   handYR=mix(Y_HIGH+.47,ay+.45,step(.25,1,p))
   handScrape=.35*loseGrip
   tailPitch=mix(.24,.74,slipR)+.22*loseGrip
   tailSway=.44*sin(t*14)*slipR
  }else if(u<FALL_END){
   // BEAT 3B — SCARY GRAVITY-ACCELERATED PLUMMET DOWN THE ROPE (t^2 velocity)!
   // Legs bicycle frantically in mid-air, dark-tipped tail streams straight upward,
   // head stares down in terror & paws scrape wildly down the hemp!
   const tau=u-SLIP_END
   const q=tau/(FALL_END-SLIP_END)
   const fallCurve=.12*q+.88*q*q
   ay=mix(Y_HANG,Y_CATCH_HIT,fallCurve)
   const midEnv=sin(q*Math.PI)
   swingZ=mix(.070,.062,q)+.022*midEnv
   ax=-.010*(1-q)+.018*sin(q*TAU*2.4)*midEnv
   ary=.06*(1-q)+.12*sin(q*TAU*2.2)*midEnv

   torsoRx=mix(-.12,-.08,q)+.04*sin(tau*22)*midEnv
   torsoRy=.10*sin(tau*18)*midEnv
   torsoRz=.13*sin(tau*20)*midEnv
   headRx=.52+.06*sin(tau*19)
   headRy=.19*sin(tau*17)*midEnv
   headRz=.11*cos(tau*16)*midEnv
   earPin=1
   eyeWide=1
   ribbonUp=mix(.85,1.0,step(0,.2,q))
   swordJolt=-.28-.14*q+.06*sin(tau*24)

   // Frantic opposite-phase bicycling legs in open air, smoothly extending right into catch impact!
   const kickIn=step(0,.16,q)
   const preCatch=step(.86,1,q)
   const phi=tau*28.5
   const cycYL=ay-.025+.105*sin(phi)
   const cycYR=ay-.025+.105*sin(phi+Math.PI)
   const cycZL=.175+.088*cos(phi)
   const cycZR=.175+.088*cos(phi+Math.PI)
   airMixL=1
   airMixR=1
   bootYL=mix(mix(Y_HIGH-.10,cycYL,kickIn),ay-.085,preCatch)
   bootYR=mix(mix(Y_HIGH-.15,cycYR,kickIn),ay-.095,preCatch)
   bootAirZL=mix(mix(.17,cycZL,kickIn),.215,preCatch)
   bootAirZR=mix(mix(.245,cycZR,kickIn),.225,preCatch)
   bootSplayL=.028*(1-.5*preCatch)
   bootSplayR=.028*(1-.5*preCatch)

   // Paws clawing & scraping wildly down the rope before slamming shut at q -> 1!
   handScrape=mix(.35,1.0,step(0,.14,q))*(1-step(.88,1,q))
   const pawFlail=sin(tau*24)*handScrape
   handYL=ay+.51+.048*pawFlail
   handYR=ay+.45-.048*pawFlail

   // Dark-tipped orange mink tail streaming straight upward in the slipstream!
   tailPitch=mix(.96,1.24,step(0,.25,q))+.08*sin(tau*26)
   tailSway=.24*sin(tau*21)
  }else if(u<CATCH_END){
   // BEAT 3C — HARD LAST-SECOND TWO-PAW CATCH, ELASTIC ARREST BOUNCE & PENDULUM SWING!
   const tau=u-FALL_END
   const c=tau/(CATCH_END-FALL_END)
   const endFade=step(1,.86,c)

   // Sharp springy vertical arrest bounce (dips to -1.305u then rebounds cleanly to Y_LOW)!
   const yOsc=(-.020*cos(11.5*tau)-.126*sin(11.5*tau))*Math.exp(-3.1*tau)*endFade
   ay=Y_LOW+yOsc

   // Realistic C-infinity damped pendulum swing outward (+0.11u) & back against the cliff face!
   // Strictly >= 0 so hips, torso & boots NEVER penetrate rock on the return swing!
   const swingWave=.062*Math.exp(-5.0*tau)+.165*Math.pow(sin(3.65*tau),2)*Math.exp(-1.42*tau)
   swingZ=swingWave*endFade+.018*step(.76,1,c)
   const swingVel=cos(3.65*tau)*sin(3.65*tau)*Math.exp(-1.42*tau)*endFade
   const dampLat=Math.exp(-1.48*tau)*endFade
   ax=.036*sin(4.7*tau)*dampLat
   ary=.21*sin(4.2*tau+.35)*dampLat

   // Torso pitches gently with the pendulum while keeping head & snout cleanly clear of the stone!
   torsoRx=mix(-.08,-.15,step(.06,.58,c))+.65*swingZ+.20*yOsc
   torsoRy=-.14*sin(4.2*tau)*dampLat
   torsoRz=-.16*sin(4.7*tau)*dampLat

   // Head whiplash on arrest impact -> startled look -> breathless slump by end of swing!
   const whip=Math.exp(-4.2*tau)*sin(9.5*tau)*endFade
   headRx=mix(.52,.18,step(.08,.65,c))+.22*whip-.14*Math.exp(-2.8*tau)*cos(6.5*tau)*endFade
   headRy=-.22*sin(4.2*tau)*dampLat
   headRz=.14*sin(4.7*tau)*dampLat
   earPin=mix(1.0,.52,step(.38,1.0,c))
   eyeWide=1-step(.36,.84,c)
   ribbonUp=Math.exp(-2.4*tau)*endFade
   swordJolt=(-.42*cos(8.5*tau)+.25*sin(8.5*tau))*Math.exp(-2.6*tau)*endFade

   // Both paws CLAMPED HARD onto the vertical rope with tiny elastic hemp give!
   handScrape=0
   handYL=Y_LOW+.49+.22*yOsc
   handYR=Y_LOW+.43+.22*yOsc

   // Legs dangle & trail the pendulum swing with phase-lagged follow-through, bending softly on cliff return!
   const dangleMix=1-step(.78,1.0,c)
   const legLag=-.055*swingVel
   const kneeCushion=step(.52,.78,c)*(1-step(.78,1.0,c))*.04
   airMixL=dangleMix
   airMixR=dangleMix
   bootYL=mix(Y_LOW+.02,ay-.085+.095*(1-Math.exp(-2.2*tau))+.05*Math.abs(swingVel)+kneeCushion,dangleMix)
   bootYR=mix(Y_LOW-.02,ay-.095+.085*(1-Math.exp(-2.2*tau))-.04*swingVel+kneeCushion,dangleMix)
   bootAirZL=.165+swingZ*1.25+legLag+.022*sin(4.7*tau)*dampLat
   bootAirZR=.175+swingZ*1.25-legLag-.022*sin(4.7*tau)*dampLat
   bootLiftL=.035*(1-dangleMix)
   bootLiftR=.035*(1-dangleMix)
   bootSplayL=.014*dangleMix
   bootSplayR=.014*dangleMix

   // Tail whips down from straight-up into a dramatic damped follow-through!
   tailPitch=.22+1.02*Math.exp(-2.5*tau)*cos(5.4*tau)*endFade+.6*swingZ
   tailSway=.46*sin(4.6*tau+.5)*dampLat+.18*sin(t*3.2)*(1-dampLat)
  }else{
   // BEAT 3D — BREATHLESS RECOVERY (~1.5s catching breath & sheepish glances),
   // then firmly re-planting both boots on the stone & resuming his heroic climb!
   const tau=u-CATCH_END
   const p=tau/(PERIOD-CATCH_END)
   const pantEnv=step(0,.08,p)*step(.74,.14,p)
   const pant=sin(tau*10.2)*pantEnv

   ay=Y_LOW+.010*pant
   swingZ=.018*(1-step(.62,.92,p))
   torsoRx=mix(-.15,-.11,step(.64,1,p))-.042*pant
   torsoRz=.03*sin(p*TAU)*step(.18,.32,p)*step(.76,.62,p)

   // Sheepish glances left & right ("Did anyone see that?!") before looking heroically up!
   const peekL=sin(clamp((p-.18)/.24)*Math.PI)
   const peekR=sin(clamp((p-.42)/.24)*Math.PI)
   const lookUp=step(.62,.92,p)
   headRx=mix(.18,-.32,lookUp)+.06*step(.88,1,p)+.04*pant
   headRy=.62*peekL-.54*peekR
   headRz=-.10*peekL+.09*peekR

   // Ears slowly un-pin from rattled flat-back with a cute sheepish perk twitch!
   const earUnpin=step(.06,.54,p)
   const earTwitch=-.14*sin(clamp((p-.52)/.16)*Math.PI)
   earPin=Math.max(0,.52*(1-earUnpin)+earTwitch)
   // One relieved slow blink while catching his breath!
   recoverBlink=step(.10,.15,p)*step(.24,.18,p)

   // Re-plant left boot, then right boot firmly against the rock face!
   const plantL=step(.58,.78,p)
   const plantR=step(.70,.90,p)
   bootYL=mix(Y_LOW+.02,Y_LOW+.06,plantL)
   bootYR=mix(Y_LOW-.02,Y_LOW-.01,plantR)
   bootLiftL=.035*(1-plantL)+.014*sin(plantL*Math.PI)
   bootLiftR=.035*(1-plantR)+.014*sin(plantR*Math.PI)

   // Reset two-paw grip smoothly to exact Phase 1 start hold (handYL=Y_LOW+.34, handYR=Y_LOW+.47).
   const gripReset=step(.66,.96,p)
   handYL=mix(Y_LOW+.49,Y_LOW+.34,gripReset)
   handYR=mix(Y_LOW+.43,Y_LOW+.47,gripReset)

   tailPitch=.22+.03*pant
   tailSway=.26*sin(t*3.2)
  }

  // Clamp hand targets strictly inside the vertical plumb rope span [ROPE_BOT_Y+0.12, ROPE_TOP_Y-0.01].
  handYL=Math.min(ROPE_TOP_Y-.01,Math.max(ROPE_BOT_Y+.12,handYL))
  handYR=Math.min(ROPE_TOP_Y-.01,Math.max(ROPE_BOT_Y+.12,handYR))

  // Exact rock wall depths at both boot elevations + safe cliff clearance during slip & pendulum swing!
  const wallZL=cliffWallZ(bootYL,-1)
  const wallZR=cliffWallZ(bootYR,1)
  const wallZMid=.5*(wallZL+wallZR)
  const wallBodyZ=Math.max(wallZMid,cliffWallZ(ay+.18,-1),cliffWallZ(ay+.18,1),cliffWallZ(ay+.48,-1),cliffWallZ(ay+.48,1))
  const azBase=Math.min(.202,Math.max(.148,wallBodyZ+.236))
  const az=Math.max(wallBodyZ+.236,azBase+swingZ)

  // Apply actor, torso, head, ears, rapier & tail transforms.
  actor.position.set(ax,ay,az)
  actor.rotation.set(0,Math.PI+ary,0)
  torso.rotation.set(torsoRx,torsoRy,torsoRz)
  head.rotation.set(headRx,headRy,headRz)
  tail.rotation.set(tailPitch,tailSway,0)
  sword.rotation.set(.58+swordJolt,.24,-.22)

  for(const e of ears){
   e.ear.rotation.set(-.48*earPin,e.j*(.22+.72*earPin),-e.j*(.38+.54*earPin))
  }

  // Lively cliff-breeze flutter on the two tied black bandit mask tails (streaming upward during plummet!).
  const fSpeed=1+1.9*ribbonUp
  const flutter=sin(t*7.8*fSpeed)*(.16+.12*ribbonUp)+sin(t*13.4*fSpeed+1.1)*.07
  const flutter2=cos(t*7.1*fSpeed+.6)*(.18+.12*ribbonUp)+sin(t*12.2*fSpeed)*.07
  tailRibbonL.rotation.set(.12+.92*ribbonUp+.14*flutter,.18*(1-.5*ribbonUp)+.22*flutter,.08*flutter2)
  tailRibbonR.rotation.set(.08+.92*ribbonUp+.16*flutter2,-.16*(1-.5*ribbonUp)-.20*flutter2,-.09*flutter)

  // Natural cheeky blink (suppressed during wide-eyed terror, plus relieved blink during recovery!).
  const blinkC=(t+.8)%4.1
  const autoBlink=eyeWide>.05?0:step(0,.055,blinkC)*step(.16,.085,blinkC)
  const blink=Math.max(autoBlink,recoverBlink)
  eyes.scale.set(1+.16*eyeWide,(1+.24*eyeWide)*(1-.92*blink),1)

  // Build exact actor & torso local matrices for analytical 2-bone IK!
  _vPosA.set(ax,ay,az)
  _eActor.set(0,Math.PI+ary,0,'YXZ')
  _qActor.setFromEuler(_eActor)
  _mActor.compose(_vPosA,_qActor,_vScaleA)
  _mSiteToActor.copy(_mActor).invert()

  _eTorso.set(torsoRx,torsoRy,torsoRz,'YXZ')
  _qTorso.setFromEuler(_eTorso)
  _mTorso.compose(_vPosT,_qTorso,_vOne)
  _mSiteToTorso.multiplyMatrices(_mActor,_mTorso).invert()

  // Solve Left & Right Arm 2-bone IK directly onto the plumb vertical rope (site x=0, z=0)!
  for(const a of arms){
   const hy=a.j>0?handYL:handYR
   const jiggle=handScrape>0?sin(t*29+a.j*1.7)*handScrape:0
   const hx=-a.j*(.003+.010*handScrape)+.006*jiggle
   const hz=.004+.014*handScrape+.006*Math.abs(jiggle)
   _vTgt.set(hx,hy,hz).applyMatrix4(_mSiteToTorso)
   _vPoleArg.set(a.j*.88,-.38,-.24)
   solveLimb2Bone(a.shLocal,_vTgt,ARM_L1,ARM_L2,_vPoleArg,a.upper.quaternion,a.fore.quaternion)
  }

  // Solve Left & Right Leg 2-bone IK onto the rock face (or kicking/dangling cleanly in open air)!
  for(const l of legs){
   const isLeft=l.j>0
   const by=isLeft?bootYL:bootYR
   const lift=isLeft?bootLiftL:bootLiftR
   const airMix=isLeft?airMixL:airMixR
   const airZ=isLeft?bootAirZL:bootAirZR
   const splay=isLeft?bootSplayL:bootSplayR
   const wz=isLeft?wallZL:wallZR
   // Boot sole surface kisses the rock cleanly (+0.016u sole pad) when braced; stays strictly clear when airborne!
   const rockZ=wz+.016+lift
   const bz=Math.max(wz+.016,mix(rockZ,Math.max(wz+.026,airZ),airMix))
   _vTgt.set(l.siteSide*(.088+splay),by,bz).applyMatrix4(_mSiteToActor)
   _vPoleArg.set(l.j*.78,.62,.28)
   solveLimb2Bone(l.hipLocal,_vTgt,LEG_L1,LEG_L2,_vPoleArg,l.thigh.quaternion,l.shin.quaternion)
  }
 })

  // Standalone inspection hotspot tracking Dread Pirate Mink smoothly up and down the cliff!
  const spot=hot(actor,0,.46,0,.56,'Dread Pirate Mink','As you wish — a masked mink scaling the Cliffs of Insanity, hand over hand.')
  spot.zoom=2.15
  return site
 })
}

export function smeagol(){
 return district(913242,()=>{
  // Low mossy bank boulder nestled in the calm south-east cove of the rear waterfall pool
  // backLake (center 0.18, -2.22, -4.714), kept cleanly off the cliff/bank wall and bank
  // outcrops while staying well clear of the waterfall plunge (0.17, -4.33) and spill lip.
  const bx=.35,by=-2.22,bz=-5.51,yaw=-.34
  const leapDist=.50
  const splashWorldX=bx+sin(yaw)*leapDist
  const splashWorldZ=bz+cos(yaw)*leapDist

  const site=G(world,bx,by,bz,yaw)
  site.name='smeagol-pool'

  // Grounded low mossy bank boulder extending solidly into the pool bed (y = -0.58 to +0.16).
  const rockCol=[0x5b544c,0x6a6258,0x4f4942,0x635b52]
  const mossCol=[0x4d6131,0x5c7138,0x405328]
  rock(site,rockCol[0],0,-.24,-.04,.34,.38,.36,true)
  rock(site,rockCol[1],.02,.03,-.02,.28,.15,.27,true)
  rock(site,rockCol[2],-.14,-.18,-.18,.22,.28,.22)
  rock(site,rockCol[3],.16,-.16,-.14,.21,.24,.23)
  rock(site,rockCol[1],.14,-.06,.10,.16,.13,.15)
  rock(site,rockCol[0],-.18,-.09,.08,.15,.12,.14)
  // Flat-ish natural mossy perch cap (top surface right at y = +0.16).
  cone(site,0x676056,0,.115,0,.21,.26,.09,11)
  // Lush dark damp moss draped along the shoulders & rear of the boulder.
  for(const [mx,my,mz,mw,mh,md] of [
   [-.12,.135,-.12,.13,.042,.12],
   [.12,.130,-.11,.14,.044,.12],
   [0,.145,-.16,.16,.046,.11],
   [.16,.072,.08,.10,.038,.10],
   [-.15,.065,.06,.10,.036,.09],
  ]){
   rock(site,pick(mossCol),mx,my,mz,mw,mh,md)
  }
  // A few dark damp reeds tucked behind the boulder so it feels rooted in the grotto bank.
  for(let i=0;i<5;i++){
   const rx=-.14+i*.07,rz=-.24+rand(-.04,.03)
   rod(site,pick([0x51642b,0x637632,0x445724]),[rx,-.06,rz],[rx+rand(-.05,.05),rand(.22,.38),rz+rand(-.06,.02)],.013,.003,5)
  }

  // Sméagol palette: pale parchment-grey wiry body, dark tattered loincloth, luminous pale-blue eyes.
  const SKIN=0xd4ccb8
  const SKIN_SHADE=0xc5bca6
  const HEAD_SKIN=0xdad2be
  const LOIN=0x3e3932
  const LOIN_DARK=0x2e2a24
  const HAIR=0x3b352d
  const MOUTH=0x3c2e2a

 const actor=G(site,0,.176,0)
  actor.name='smeagol-actor'
  actor.userData.live=true

  // Skinny bent frog-crouched legs gripping the mossy boulder.
  const legs=[]
  for(const j of [-1,1]){
   const leg=G(actor,j*.082,.155,-.025)
   leg.name=j<0?'smeagol-leg-left':'smeagol-leg-right'
   leg.userData.live=true
   const knee=[j*.068,.008,.138]
   const ankle=[j*.028,-.132,.028]
   rod(leg,SKIN,[0,0,0],knee,.034,.026,9)
   ball(leg,SKIN_SHADE,...knee,.029,.028,.030)
   rod(leg,SKIN,knee,ankle,.025,.019,9)
   // Splayed bony foot & three grasping toes gripping the rock surface (bottom at local y = -0.155 -> actor y = 0).
   ball(leg,SKIN_SHADE,ankle[0],ankle[1]-.010,ankle[2]+.026,.026,.014,.044)
   for(let t=-1;t<=1;t++){
    rod(leg,SKIN_SHADE,[ankle[0]+t*.012,ankle[1]-.012,ankle[2]+.042],[ankle[0]+t*.024,ankle[1]-.018,ankle[2]+.088],.0085,.005,6)
   }
   legs.push({leg,j})
  }

  // Hunched wiry torso with bony spine ridge, ribcage & dark tattered loincloth.
  const torso=G(actor,0,.165,-.035)
  torso.name='smeagol-torso'
  torso.userData.live=true

  // Dark tattered loincloth wrapping pelvis with uneven ragged hanging flaps.
  cone(torso,LOIN,0,.015,0,.088,.098,.095,12)
  const cord=ring(torso,LOIN_DARK,0,.058,0,.086,.011)
  cord.rotation.x=Math.PI*.5
  for(const [fx,fy,fz,fw,fh,fd,rx,rz] of [
   [0,-.038,.082,.082,.088,.018,-.16,.06],
   [-.042,-.034,.068,.044,.076,.016,-.10,-.14],
   [.048,-.032,.062,.042,.068,.016,-.12,.16],
   [0,-.042,-.084,.094,.092,.018,.18,-.05],
  ]){
   const scrap=box(torso,LOIN,fx,fy,fz,fw,fh,fd)
   scrap.rotation.set(rx,0,rz)
  }

  // Lean concave abdomen & narrow bony ribcage.
  rod(torso,SKIN,[0,.058,.006],[0,.235,.038],.064,.078,12)
  ball(torso,SKIN,0,.205,.038,.082,.072,.068)
  // Protruding bony spine vertebrae ridge down his hunched back.
  for(let i=0;i<5;i++){
   const f=i/4
   ball(torso,SKIN_SHADE,0,.082+f*.168,-.044-sin(f*Math.PI)*.024,.022,.024,.026)
  }
  // Subtle rib ridges & protruding bony shoulder blades.
  for(const j of [-1,1]){
   for(let r=0;r<3;r++){
    rod(torso,SKIN_SHADE,[j*.058,.155+r*.026,-.012],[j*.042,.150+r*.026,.082],.012,.009,6)
   }
   ball(torso,SKIN_SHADE,j*.062,.232,-.028,.034,.032,.028)
   // Collarbone ridge.
   rod(torso,SKIN_SHADE,[0,.262,.062],[j*.088,.244,.036],.012,.010,6)
  }
  // Thin forward-craned neck.
  rod(torso,SKIN,[0,.252,.038],[0,.318,.098],.036,.032,10)

 // Articulated 2-bone gaunt arms (shoulder -> upperArm -> bony elbow -> forearm -> splayed claw palm)
 // enabling true analytical 2-bone IK rock-surface hand contact during Phases 4a/4b/4c!
 const ARM_L1=.145,ARM_L2=.165
 const _vS=V(),_vT=V(),_vD=V(),_vDir=V(),_vPole=V(),_vE=V(),_vU=V(),_vF=V(),_vSide=V(),_vUp=V()
 const _mRot=new T.Matrix4(),_qUpper=new T.Quaternion(),_qFore=new T.Quaternion(),_qInvU=new T.Quaternion()
 const _mActor=new T.Matrix4(),_mTorso=new T.Matrix4(),_mSiteToTorso=new T.Matrix4()
 const _mSiteToArm=new T.Matrix4(),_eActor=new T.Euler(0,0,0,'YXZ'),_qActor=new T.Quaternion(),_qTorso=new T.Quaternion(),_vOne=V(1,1,1)
 const _vPosA=V(),_vPosT=V(0,.165,-.035)

 function orientBoneZ(qOut,dir,upHint){
  _vUp.copy(upHint)
  _vSide.crossVectors(_vUp,dir)
  if(_vSide.lengthSq()<1e-6){
   _vUp.set(0,0,1)
   _vSide.crossVectors(_vUp,dir)
  }
  _vSide.normalize()
  _vUp.crossVectors(dir,_vSide).normalize()
  _mRot.makeBasis(_vSide,_vUp,dir)
  qOut.setFromRotationMatrix(_mRot)
 }

 // Exact 2-bone analytical IK in a target local space (either arm-local for rest pose or torso-local for rock holds).
 function solveTwoBone(sh,tgt,poleHint,qUpperOut,qForeOut){
  _vD.subVectors(tgt,sh)
  const rawDist=_vD.length()
  const minD=Math.abs(ARM_L1-ARM_L2)+.014
  const maxD=ARM_L1+ARM_L2-.003
  const d=Math.min(maxD,Math.max(minD,rawDist))
  if(rawDist<1e-6)_vDir.set(0,0,1)
  else _vDir.copy(_vD).multiplyScalar(1/rawDist)

  _vPole.copy(poleHint).addScaledVector(_vDir,-poleHint.dot(_vDir))
  if(_vPole.lengthSq()<1e-6)_vPole.set(0,1,0)
  else _vPole.normalize()

  const cosA=Math.min(1,Math.max(-1,(ARM_L1*ARM_L1+d*d-ARM_L2*ARM_L2)/(2*ARM_L1*d)))
  const sinA=Math.sqrt(Math.max(0,1-cosA*cosA))
  _vE.copy(sh).addScaledVector(_vDir,ARM_L1*cosA).addScaledVector(_vPole,ARM_L1*sinA)

  _vU.subVectors(_vE,sh).normalize()
  orientBoneZ(qUpperOut,_vU,_vPole)

  _vF.subVectors(tgt,_vE)
  if(_vF.lengthSq()<1e-8)_vF.copy(_vU)
  else _vF.normalize()
  _qInvU.copy(qUpperOut).invert()
  _vF.applyQuaternion(_qInvU).normalize()
  orientBoneZ(qForeOut,_vF,_vPole.clone().applyQuaternion(_qInvU))
 }

 const arms=[]
 for(const j of [-1,1]){
  const shLocal=V(j*.098,.238,.036)
  const arm=G(torso,shLocal.x,shLocal.y,shLocal.z)
  arm.name=j<0?'smeagol-arm-left':'smeagol-arm-right'
  arm.userData.live=true

  const upper=G(arm,0,0,0)
  upper.name=j<0?'smeagol-upper-left':'smeagol-upper-right'
  upper.userData.live=true
  rod(upper,SKIN,[0,0,0],[0,0,ARM_L1],.024,.019,8)
  ball(upper,SKIN_SHADE,0,0,ARM_L1,.022)

  const fore=G(upper,0,0,ARM_L1)
  fore.name=j<0?'smeagol-fore-left':'smeagol-fore-right'
  fore.userData.live=true
  rod(fore,SKIN,[0,0,0],[0,0,ARM_L2],.019,.014,8)
  // Bony palm & 4 splayed grasping claw-like fingers anchored right at wrist/palm (0, 0, ARM_L2).
  ball(fore,SKIN_SHADE,0,0,ARM_L2,.020,.014,.021)
  for(let f=0;f<4;f++){
   const s=(f-1.5)*.013
   const mid=[s*1.1,-.004,ARM_L2+.024]
   const tip=[s*1.35,-.014,ARM_L2+.044]
   rod(fore,SKIN_SHADE,[0,0,ARM_L2],mid,.006,.0045,5)
   rod(fore,SKIN_SHADE,mid,tip,.0045,.0032,5)
  }

  // Precompute default bent-elbow rest quaternions matching Sméagol's iconic crouched stance.
  const restUpperQ=new T.Quaternion(),restForeQ=new T.Quaternion()
  solveTwoBone(V(0,0,0),V(j*.018,-.158,.188),V(j*.85,-.25,-.35),restUpperQ,restForeQ)
  upper.quaternion.copy(restUpperQ)
  fore.quaternion.copy(restForeQ)

  arms.push({arm,upper,fore,shLocal,restUpperQ,restForeQ,j})
 }

  // Slightly oversized expressive pale head with wide luminous pale-blue eyes & wispy crown hair!
  const head=G(torso,0,.325,.108)
  head.name='smeagol-head'
  head.userData.live=true

  // Pale parchment cranium, gaunt cheeks, narrow chin, and brow ridge.
  ball(head,HEAD_SKIN,0,.062,-.005,.118,.112,.122)
  ball(head,SKIN,0,-.022,.038,.068,.064,.074)
  ball(head,SKIN_SHADE,0,.088,.076,.094,.032,.048)
  for(const j of [-1,1])ball(head,SKIN_SHADE,j*.068,.012,.064,.038,.034,.036)

  // Large luminous wide pale-blue eyes (0x8cc9e8) with dark pinprick pupils & bright catchlights!
  const irisMat=new T.MeshLambertMaterial({
   color:0x8cc9e8,emissive:0x367396,emissiveIntensity:.38
  })
  const irisGeo=new T.SphereGeometry(.034,14,10)
  for(const j of [-1,1]){
   const ex=j*.046,ey=.048,ez=.096
   // Shadowed sunken eye socket rim.
   ball(head,SKIN_SHADE,ex,ey-.002,ez-.012,.040,.038,.026)
   const iris=new T.Mesh(irisGeo,irisMat)
   iris.position.set(ex,ey,ez)
   iris.scale.set(1.0,1.06,.72)
   iris.name=j<0?'smeagol-eye-left':'smeagol-eye-right'
   head.add(iris)
   // Dark pinprick pupil + tiny white specular catchlight.
   ball(head,0x14181e,ex,ey,.116,.011,.012,.009)
   ball(head,0xffffff,ex-.009,ey+.012,.118,.0065,.0065,.006)
  }

  // Tiny sharp pointed nose & eager grimacing mouth.
  const nose=cone(head,SKIN_SHADE,0,.018,.124,.006,.020,.042,8)
  nose.rotation.x=Math.PI*.48
  for(const [ax,ay,az,bx,by,bz] of [
   [-.034,-.026,.096,0,-.034,.106],
   [0,-.034,.106,.034,-.026,.096],
  ])rod(head,MOUTH,[ax,ay,az],[bx,by,bz],.007,.007,6)

  // Pointed little ears.
  for(const j of [-1,1]){
   const ear=cone(head,SKIN,j*.124,.044,-.006,.008,.034,.066,8)
   ear.rotation.z=-j*1.22
   ear.rotation.y=-j*.25
   ball(head,SKIN_SHADE,j*.108,.038,.004,.018,.022,.014)
  }

  // 5 wispy dark hair strands (0x3b352d) arching organically across his bare crown.
  const strands=[
   [[0,.168,.028],[.008,.208,-.042],[.015,.162,-.122]],
   [[-.034,.162,.018],[-.058,.198,-.048],[-.072,.146,-.115]],
   [[.036,.160,.022],[.062,.194,-.045],[.078,.142,-.112]],
   [[-.016,.170,.052],[-.028,.216,-.012],[-.036,.178,-.094]],
   [[.020,.168,.046],[.032,.210,-.020],[.046,.166,-.104]],
  ]
  for(const [p0,p1,p2] of strands){
   rod(head,HAIR,p0,p1,.0065,.0045,5)
   rod(head,HAIR,p1,p2,.0045,.0025,5)
  }

 // Shiny wriggling silver fish (0xc9dce6) split into 3 clean bite chunks (head, mid-body, tail)
 // wrapping a tiny white cartoon fishbone spine + 3 tiny curved ribs (0xeee8dc)!
 const fish=G(torso,0,.175,.285)
 fish.name='smeagol-fish'
 fish.userData.live=true
 fish.visible=false
 const silverMat=new T.MeshPhongMaterial({
  color:0xc9dce6,emissive:0x1b2c38,emissiveIntensity:.18,
  shininess:120,specular:0xffffff
 })
 const dorsalMat=new T.MeshPhongMaterial({
  color:0x6c8ea3,shininess:95,specular:0xdff4ff
 })
 const boneMat=new T.MeshLambertMaterial({
  color:0xeee8dc,emissive:0x2b2924,emissiveIntensity:.16
 })
 const biteMat=new T.MeshLambertMaterial({
  color:0x9e1f26,emissive:0x2d070a,emissiveIntensity:.22
 })
 const eyeMat=new T.MeshBasicMaterial({color:0x131b22})
 // Watertight sliced ellipsoid builder with analytic outer normals so intact chunks read as one seamless fish.
 const slicedEllipsoid=(rx,ry,rz,x0,x1,segsX=6,segsR=14)=>{
  const pos=[],nrm=[],idx=[]
  const addVert=(x,y,z,nx,ny,nz)=>{
   pos.push(x,y,z);nrm.push(nx,ny,nz)
   return pos.length/3-1
  }
  for(let ix=0;ix<=segsX;ix++){
   const x=mix(x0,x1,ix/segsX)
   const tx=clamp(x/rx,-1,1)
   const s=Math.sqrt(Math.max(0,1-tx*tx))
   for(let ir=0;ir<=segsR;ir++){
    const th=(ir/segsR)*TAU
    const y=ry*s*sin(th),z=rz*s*cos(th)
    const nx=x/(rx*rx),ny=y/(ry*ry),nz=z/(rz*rz)
    const nl=Math.hypot(nx,ny,nz)||1
    addVert(x,y,z,nx/nl,ny/nl,nz/nl)
   }
  }
  const stride=segsR+1
  for(let ix=0;ix<segsX;ix++){
   for(let ir=0;ir<segsR;ir++){
    const a=ix*stride+ir,b=a+1,c=a+stride,d=c+1
    idx.push(a,c,b,b,c,d)
   }
  }
  const addCap=(xc,dir)=>{
   const tx=clamp(xc/rx,-1,1),s=Math.sqrt(Math.max(0,1-tx*tx))
   if(s<1e-3)return
   const ctr=addVert(xc,0,0,dir,0,0)
   const base=pos.length/3
   for(let ir=0;ir<=segsR;ir++){
    const th=(ir/segsR)*TAU
    addVert(xc,ry*s*sin(th),rz*s*cos(th),dir,0,0)
   }
   for(let ir=0;ir<segsR;ir++){
    if(dir>0)idx.push(ctr,base+ir+1,base+ir)
    else idx.push(ctr,base+ir,base+ir+1)
   }
  }
  if(x0>-rx+1e-4)addCap(x0,-1)
  if(x1<rx-1e-4)addCap(x1,1)
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  geo.setAttribute('normal',new T.Float32BufferAttribute(nrm,3))
  geo.setIndex(idx)
  return geo
 }
 const makeBiteCap=(parent,xc,name)=>{
  const tx=clamp(xc/.105,-1,1),s=Math.sqrt(Math.max(0,1-tx*tx))
  const cap=new T.Mesh(new T.CircleGeometry(1,14),biteMat)
  cap.position.set(xc+.0008,0,0)
  cap.rotation.y=Math.PI*.5
  cap.scale.set(.021*s,.035*s,1)
  cap.name=name
  cap.userData.live=true
  cap.visible=false
  parent.add(cap)
  return cap
 }
 // Chunk 1: Head chunk (x: +0.030 .. +0.105) with dark eyes & front dorsal ridge.
 const fishChunkHead=G(fish,0,0,0)
 fishChunkHead.name='smeagol-fish-chunk-head'
 fishChunkHead.userData.live=true
 const headBody=new T.Mesh(slicedEllipsoid(.105,.040,.024,.030,.105,6,14),silverMat)
 headBody.castShadow=true
 fishChunkHead.add(headBody)
 const headDorsal=new T.Mesh(slicedEllipsoid(.078,.020,.016,.030,.078,4,10),dorsalMat)
 headDorsal.position.y=.024
 fishChunkHead.add(headDorsal)
 for(const s of [-1,1]){
  const eye=new T.Mesh(new T.SphereGeometry(.0075,8,6),eyeMat)
  eye.position.set(.066,.008,s*.018)
  fishChunkHead.add(eye)
 }
 // Chunk 2: Mid-body chunk (x: -0.034 .. +0.030) with main dorsal fin, pectoral fins & raw bite face.
 const fishChunkMid=G(fish,0,0,0)
 fishChunkMid.name='smeagol-fish-chunk-mid'
 fishChunkMid.userData.live=true
 const midBody=new T.Mesh(slicedEllipsoid(.105,.040,.024,-.034,.030,6,14),silverMat)
 midBody.castShadow=true
 fishChunkMid.add(midBody)
 const midDorsal=new T.Mesh(slicedEllipsoid(.078,.020,.016,-.034,.030,5,10),dorsalMat)
 midDorsal.position.y=.024
 fishChunkMid.add(midDorsal)
 for(const s of [-1,1]){
  const fin=new T.Mesh(new T.ConeGeometry(.016,.038,5),silverMat)
  fin.position.set(.018,-.018,s*.022)
  fin.rotation.set(s*.5,0,1.2)
  fishChunkMid.add(fin)
 }
 const biteCapMid=makeBiteCap(fishChunkMid,.030,'smeagol-fish-bite-mid')
 // Chunk 3: Tail chunk (x: -0.105 .. -0.034) with articulated wriggling forked silver tail fin & raw bite face.
 const fishChunkTail=G(fish,0,0,0)
 fishChunkTail.name='smeagol-fish-chunk-tail'
 fishChunkTail.userData.live=true
 const tailBody=new T.Mesh(slicedEllipsoid(.105,.040,.024,-.105,-.034,6,14),silverMat)
 tailBody.castShadow=true
 fishChunkTail.add(tailBody)
 const tailDorsal=new T.Mesh(slicedEllipsoid(.078,.020,.016,-.078,-.034,4,10),dorsalMat)
 tailDorsal.position.y=.024
 fishChunkTail.add(tailDorsal)
 const biteCapTail=makeBiteCap(fishChunkTail,-.034,'smeagol-fish-bite-tail')
 const fishTail=G(fishChunkTail,-.095,0,0)
 fishTail.name='smeagol-fish-tail'
 fishTail.userData.live=true
 for(const s of [-1,1]){
  const lobe=new T.Mesh(new T.ConeGeometry(.022,.064,6),silverMat)
  lobe.position.set(-.028,s*.018,0)
  lobe.rotation.z=Math.PI*.5+s*.42
  lobe.scale.z=.38
  fishTail.add(lobe)
 }
 // Tiny comical white cartoon fishbone skeleton (0xeee8dc) nested cleanly inside the 3 chunks!
 const fishBones=G(fish,0,0,0)
 fishBones.name='smeagol-fish-bones'
 fishBones.userData.live=true
 fishBones.visible=false
 const spine=new T.Mesh(new T.CylinderGeometry(.0042,.0052,.167,8),boneMat)
 spine.rotation.z=Math.PI*.5
 spine.position.set(-.0115,0,0)
 spine.castShadow=true
 fishBones.add(spine)
 const skullNub=new T.Mesh(new T.SphereGeometry(1,8,6),boneMat)
 skullNub.position.set(.072,0,0)
 skullNub.scale.set(.011,.010,.008)
 fishBones.add(skullNub)
 // 3 curved cartoon rib pairs hugging the spine (revealed progressively across Chomps 1, 2, 3).
 for(const [rx,ry] of [[.044,.024],[.010,.028],[-.022,.023]]){
  for(const s of [-1,1]){
   const ribCurve=new T.CatmullRomCurve3([
    V(rx-.009,ry,s*.003),
    V(rx+.001,ry*.45,s*.011),
    V(rx+.002,0,s*.010),
    V(rx+.001,-ry*.45,s*.011),
    V(rx-.009,-ry,s*.003),
   ])
   const rib=new T.Mesh(new T.TubeGeometry(ribCurve,10,.0036,6,false),boneMat)
   rib.castShadow=true
   fishBones.add(rib)
  }
 }
 // Tiny white forked tailbone V-prongs (kept hidden until Chomp 3 bites off the silver tail fin!).
 const fishTailBone=G(fishBones,-.095,0,0)
 fishTailBone.name='smeagol-fish-tailbone'
 fishTailBone.userData.live=true
 fishTailBone.visible=false
 for(const s of [-1,1]){
  const prong=new T.Mesh(new T.CylinderGeometry(.0024,.0042,.042,6),boneMat)
  prong.position.set(-.018,s*.010,0)
  prong.rotation.z=Math.PI*.5+s*.48
  fishTailBone.add(prong)
 }

 // Water splash FX at the plunge point (0, 0.015, 0.50) in site local coords:
 // expanding white splash rings + 5 ballistic flying water droplets!
 const plungeZ=.50
 const splash=G(site,0,.015,plungeZ)
 splash.name='smeagol-splash'
 splash.userData.live=true
 const ringMatOuter=new T.MeshBasicMaterial({color:0xedfaff,transparent:true,opacity:0,depthWrite:false})
 const ringMatInner=new T.MeshBasicMaterial({color:0xc9f2ff,transparent:true,opacity:0,depthWrite:false})
 const ringOuter=new T.Mesh(new T.TorusGeometry(.16,.024,6,22),ringMatOuter)
 ringOuter.rotation.x=Math.PI*.5
 ringOuter.userData.live=true
 splash.add(ringOuter)
 const ringInner=new T.Mesh(new T.TorusGeometry(.09,.018,6,18),ringMatInner)
 ringInner.rotation.x=Math.PI*.5
 ringInner.userData.live=true
 splash.add(ringInner)

 // Trailing concentric swimming wake rings pulsing on the water surface as Sméagol swims!
 const swimRings=[0,.5].map((offset,i)=>{
  const mat=new T.MeshBasicMaterial({color:0xd8f8ff,transparent:true,opacity:0,depthWrite:false})
  const m=new T.Mesh(new T.TorusGeometry(.11,.015,6,20),mat)
  m.rotation.x=Math.PI*.5
  m.position.set(0,.014,plungeZ)
  m.userData.live=true
  m.name='smeagol-swim-ring-'+i
  m.visible=false
  site.add(m)
  return {m,mat,offset}
 })

 const dropGeo=new T.SphereGeometry(.024,8,6)
 const drops=[
  {ang:.2,vr:.34,vy:1.18,delay:0},
  {ang:1.45,vr:.40,vy:1.32,delay:.03},
  {ang:2.75,vr:.32,vy:1.10,delay:.01},
  {ang:4.05,vr:.42,vy:1.26,delay:.04},
  {ang:5.25,vr:.36,vy:1.22,delay:.02},
 ].map((d,i)=>{
  const mat=new T.MeshBasicMaterial({color:0xe4f9ff,transparent:true,opacity:0,depthWrite:false})
  const m=new T.Mesh(dropGeo,mat)
  m.userData.live=true
  m.name='smeagol-drop-'+i
  splash.add(m)
  return {...d,m,mat}
 })

// 6 tiny stylized crimson bite droplet spheres (0xb81820) bursting 5 at a time on each chomp!
const biteFX=G(site,0,0,0)
biteFX.name='smeagol-bite-fx'
biteFX.userData.live=true
const biteDropGeo=new T.SphereGeometry(.015,7,6)
const biteDropDefs=[
 {vx:-.46,vy:1.08,vz:.34},
 {vx:.44,vy:1.18,vz:.38},
 {vx:-.18,vy:1.34,vz:.46},
 {vx:.22,vy:1.26,vz:.52},
 {vx:.02,vy:1.02,vz:.62},
 {vx:-.32,vy:1.22,vz:.56},
]
const biteDrops=biteDropDefs.map((d,i)=>{
 const mat=new T.MeshBasicMaterial({color:0xb81820,transparent:true,opacity:0,depthWrite:false})
 const m=new T.Mesh(biteDropGeo,mat)
 m.name='smeagol-bite-drop-'+i
 m.userData.live=true
 m.visible=false
 biteFX.add(m)
 return {...d,m,mat}
})

 // Curved open-pool swimming loop entirely inside backLake, well clear of the waterfall
 // plunge and rear spill lip, returning upright strictly outside the water-facing rock face!
 const swimCurve=new T.CatmullRomCurve3([
  V(0,0,plungeZ),
  V(.07,0,.64),
  V(.03,0,.75),
  V(-.04,0,.76),
  V(-.06,0,.70),
  V(-.03,0,.62),
  V(0,0,.47),
 ])
 // Exact fixed site-local rock-surface handholds on the solid mossy boulder cap (y = 0.160):
 // Facing -Z (ary = -PI), left arm (j=-1) is on site +X and right arm (j=+1) is on site -X!
 const handHoldL=V(.112,.166,.174)
 const handHoldR=V(-.112,.166,.174)
 const crownHoldL=V(.088,.170,.028)
 const crownHoldR=V(-.088,.170,.028)
 const _ikTargetL=V(),_ikTargetR=V(),_poleL=V(),_poleR=V()
 const localToWorldXZ=(lx,lz)=>[
  bx+lx*cos(yaw)+lz*sin(yaw),
  bz-lx*sin(yaw)+lz*cos(yaw),
 ]

 // Expressive 5-phase ~13.5s fishing & swimming loop with true exterior mantle climb:
 //   0.00 -  4.20s : Stalking crouched low on mossy boulder, darting glances & twitching fingers
 //   4.20 -  5.20s : Grounded spring coil & forward head-first dive into backLake + splash & ripple
 //   5.20 -  8.20s : Active prone swimming loop in pool -> fish snatch -> upright arrival outside rock wall
 //   8.20 - 10.65s : Exterior mantle climb (4a grip rim -> 4b vertical haul -> 4c knee-over-rim -> 4d turn & transfer)
//  10.65 - 13.50s : Triumphant catch: 3 eager chomps (head -> mid -> tail), crimson droplets, bone toss & reset
 const PERIOD=13.5
 const PERCH_Y=.180
 let lastSplashCycle=-1,lastSwimRipple1=-1,lastSwimRipple2=-1

 actor.rotation.order='YXZ'
 moving(actor,t=>{
  const cycleIdx=Math.floor(t/PERIOD)
  const u=t-cycleIdx*PERIOD

  // Trigger real backLake shader ripples on dive entry (u=5.08s) and gently mid-swim!
  if(u>=5.08&&u<5.45&&lastSplashCycle!==cycleIdx){
   lastSplashCycle=cycleIdx
   ripple(splashWorldX,by,splashWorldZ,t,.95)
  }
  if(u>=6.25&&u<6.55&&lastSwimRipple1!==cycleIdx){
   lastSwimRipple1=cycleIdx
   const p=swimCurve.getPointAt(.35)
   const [wx,wz]=localToWorldXZ(p.x,p.z)
   ripple(wx,by,wz,t,.45)
  }
  if(u>=7.25&&u<7.55&&lastSwimRipple2!==cycleIdx){
   lastSwimRipple2=cycleIdx
   const p=swimCurve.getPointAt(.68)
   const [wx,wz]=localToWorldXZ(p.x,p.z)
   ripple(wx,by,wz,t,.42)
  }

  // Continuous pose state across all 5 phases.
  let ax=0,ay=PERCH_Y,az=0,arx=.06,ary=0,arz=0
  let trx=.52,hrx=-.24,hry=0,hrz=0
  let armLx=.36,armRx=.36,armLz=-.06,armRz=.06
  let legLx=0,legRx=0,legLz=0,legRz=0
 let fishOn=false,fishScale=0,fishInMouth=false,fishBlend=0
 let chompCount=0,fishPull=0,biteShiftX=0,tossPhase=0
  let ikBlendL=0,ikBlendR=0
  if(u<4.2){
   // PHASE 1 — STALKING: low breathing crouch, darting head glances & twitching grasping fingers.
   const env=step(0,.30,u)*step(4.2,3.88,u)
   ay=PERCH_Y+.005*(1-cos(t*2.4))*.5*env
   trx=.52+.035*sin(t*2.4)*env
   const twitch=step(.35,.92,sin(t*1.45))
   hry=(.22*sin(t*1.9)+.16*sin(t*5.4)*twitch)*env
   hrx=-.24+.06*sin(t*2.7)*env
   hrz=.13*sin(t*2.3+.7)*env
   armLx=.36+(.09*sin(t*6.2)-.05*sin(t*7.8))*env
   armRx=.36+(.09*sin(t*6.2)+.05*sin(t*7.8))*env
   const spread=.06+.05*sin(t*4.1)*env
   armLz=-spread;armRz=spread
  }else if(u<4.62){
   // PHASE 2a — COIL: crouches taut like a spring while keeping both feet planted ON TOP of the mossy cap!
   const c=step(4.2,4.62,u)
   ay=mix(PERCH_Y,PERCH_Y+.008,c)
   az=mix(0,-.04,c)
   arx=mix(.06,.16,c)
   trx=mix(.52,.80,c)
   hrx=mix(-.24,-.44,c)
   armLx=armRx=mix(.36,.68,c)
   const spread=mix(.06,.22,c)
   armLz=-spread;armRz=spread
   legLx=legRx=mix(0,-.14,c)
  }else if(u<5.2){
   // PHASE 2b — FORWARD DIVE: head-first parabolic arc into the open pool!
   const f=clamp((u-4.62)/.58)
   const arc=4*f*(1-f)
   az=mix(-.04,plungeZ,f)
   ay=mix(PERCH_Y+.008,-.03,f)+.42*arc
   arx=mix(.16,.94,step(.08,.92,f))
   trx=mix(.80,.18,step(.15,.85,f))
   hrx=mix(-.44,-.68,step(.35,1,f))
   armLx=armRx=mix(.68,-1.16,step(.05,.62,f))+.14*step(.62,1,f)
   armLz=mix(-.22,-.18,f);armRz=mix(.22,.18,f)
   legLx=legRx=mix(-.14,.72,step(.12,.95,f))+.34*sin(f*Math.PI)
  }else if(u<8.2){
   // PHASE 3 — ACTIVE SWIMMING LOOP IN BACKLAKE -> UPRIGHT ARRIVAL STRICTLY OUTSIDE ROCK FACE!
   const sw=clamp((u-5.2)/3.0)
   const pos=swimCurve.getPointAt(sw)
   const tan=swimCurve.getTangentAt(sw)
   const rawH=Math.atan2(tan.x,tan.z)
   const refH=-Math.PI*sw
   const heading=rawH+Math.round((refH-rawH)/TAU)*TAU
   // Blend smoothly from dive heading (0) at entry and into rock-facing (-PI) at exit.
   const entryBlend=step(0,.14,sw),exitBlend=step(.58,1,sw)
   ary=mix(0,heading,entryBlend)
   ary=mix(ary,-Math.PI,exitBlend)

   // Smoothly brake & pitch upright BEFORE nearing the outer rock wall so body, head & arms stay strictly outside!
   const approach=step(.38,.90,sw)
   const strokeEnv=entryBlend*(1-approach)
   const stroke=(u-5.2)*5.4
   const lunge=step(6.45,6.68,u)*step(6.95,6.68,u) // quick eager fish snatch around u=6.68s!
   ax=pos.x
   az=pos.z
   ay=mix(-.03,-.095,approach)+(.012*sin(stroke*2)-.01*lunge)*strokeEnv
   arx=mix(.94,.06,approach)+(.05*sin(stroke*2)+.06*lunge)*strokeEnv
   arz=.12*sin(stroke)*strokeEnv
   trx=mix(.18,.10,approach)+.04*sin(stroke*2)*strokeEnv

   // Pale head craned clearly above the water surface peering hungrily ahead!
   hrx=mix(-.68,-.28,approach)+(.08*sin(stroke*2)+.14*lunge)*strokeEnv
   hry=.12*sin(stroke)*strokeEnv
   hrz=-.09*sin(stroke)*strokeEnv

   // Alternating reaching arm pulls through water, lifting smoothly above waterline outside the rock face on arrival!
   const pullL=sin(stroke),pullR=sin(stroke+Math.PI)
   const flareL=cos(stroke),flareR=cos(stroke+Math.PI)
   const swimArmL=-.88-.42*pullL-.14*lunge
   const swimArmR=-.88-.42*pullR-.14*lunge
   const baseArmL=mix(-1.02,swimArmL,entryBlend)
   const baseArmR=mix(-1.02,swimArmR,entryBlend)
   const baseAzL=mix(-.18,-(.26+.24*Math.max(0,flareL)),entryBlend)
   const baseAzR=mix(.18,.26+.24*Math.max(0,flareR),entryBlend)
   armLx=mix(baseArmL,-.92,approach)
   armRx=mix(baseArmR,-.92,approach)
   armLz=mix(baseAzL,-.14,approach)
   armRz=mix(baseAzR,.14,approach)

   // Reach forward onto the exact rock rim handholds right as he arrives at the boulder edge!
   const reachGrab=step(.78,.99,sw)
   if(reachGrab>0){
    ikBlendL=reachGrab;ikBlendR=reachGrab
    _ikTargetL.copy(handHoldL)
    _ikTargetR.copy(handHoldR)
   }

   // Alternating frog/flutter leg kicks trailing behind him in the water!
   legLx=mix(.72+.18*sin(stroke*2)*entryBlend,.66,approach)
   legRx=mix(.72+.18*sin(stroke*2+Math.PI)*entryBlend,.66,approach)

   // Snatches the wriggling silver fish mid-swim (~6.65s) & clamps it in his jaws!
   fishOn=u>=6.62
   fishScale=step(6.62,6.82,u)
   fishInMouth=true
  }else if(u<8.7){
   // PHASE 4a — GRIP & BRACE ON TOP RIM (EXACT 2-BONE IK LOCKED ON ROCK!):
   // Both bony hands stay physically planted directly on handHoldL/handHoldR on the mossy
   // top rim while he draws close outside the rock face, peering up over the edge!
   const k=clamp((u-8.2)/.50)
   const ks=step(0,1,k)
   ax=0
   az=mix(.47,.42,ks)
   ay=mix(-.095,-.065,ks)
   arx=mix(.06,.12,ks)
   ary=-Math.PI
   arz=.04*sin(k*Math.PI)
   trx=mix(.10,.30,ks)
   hrx=mix(-.28,-.32,ks)
   hry=.05*sin(k*Math.PI)

   ikBlendL=1;ikBlendR=1
   _ikTargetL.copy(handHoldL)
   _ikTargetR.copy(handHoldR)

   legLx=.66+.10*sin(k*TAU)
   legRx=.66-.10*sin(k*TAU)

   fishOn=true;fishScale=1;fishInMouth=true
  }else if(u<9.45){
   // PHASE 4b — VERTICAL PULL-UP OUTSIDE ROCK FACE (EXACT 2-BONE IK LOCKED ON ROCK!):
   // Both claws stay 100% glued to handHoldL/handHoldR as his elbows bend sharply outward
   // and haul his gaunt hunched body up outside the rock face until waist clears the rim!
   const k=clamp((u-8.7)/.75)
   const ks=step(0,1,k)
   ax=0
   az=mix(.42,.36,ks)
   ay=mix(-.065,.165,ks)
   arx=mix(.12,.22,ks)
   ary=-Math.PI
   arz=.06*sin(k*TAU)
   trx=mix(.30,.86,ks)
   hrx=mix(-.32,-.64,ks)
   hry=.05*sin(k*TAU)

   ikBlendL=1;ikBlendR=1
   _ikTargetL.copy(handHoldL)
   _ikTargetR.copy(handHoldR)

   // Alternating skinny leg kicks bracing cleanly against the outer rock face without penetrating.
   legLx=mix(.66,.36,ks)+.14*sin(k*TAU)
   legRx=mix(.66,.36,ks)-.14*sin(k*TAU)

   fishOn=true;fishScale=1;fishInMouth=true
  }else if(u<10.15){
   // PHASE 4c — KNEE-OVER-RIM MANTLE (ONE HAND STEPS AT A TIME ACROSS THE MOSSY CROWN!):
   // Staying crouched low on all fours like Gollum, left hand creeps across the flat mossy cap
   // to crownHoldL while right holds handHoldR, then right hand creeps to crownHoldR while knees
   // lift cleanly UP & OVER the rim!
   const k=clamp((u-9.45)/.70)
   const ks=step(0,1,k)
   ax=0
   az=mix(.36,.06,ks)
   ay=mix(.165,PERCH_Y,ks)+.016*sin(k*Math.PI)
   arx=mix(.22,.18,ks)
   ary=mix(-Math.PI,-Math.PI*.92,step(.68,1,k))
   const stepL=sin(clamp((k-.04)/.52)*Math.PI)
   const stepR=sin(clamp((k-.38)/.56)*Math.PI)
   arz=.07*(stepL-stepR)
   trx=mix(.86,.96,ks)
   hrx=mix(-.64,-.56,ks)

   // Step left hand (k=0.14..0.42) then right hand (k=0.44..0.74) gliding flush along the mossy top!
   const handStepL=step(.14,.42,k)
   const handStepR=step(.44,.74,k)
   ikBlendL=1;ikBlendR=1
   _ikTargetL.lerpVectors(handHoldL,crownHoldL,handStepL)
   _ikTargetL.y+=.002*sin(handStepL*Math.PI)
   _ikTargetR.lerpVectors(handHoldR,crownHoldR,handStepR)
   _ikTargetR.y+=.002*sin(handStepR*Math.PI)

   legLx=mix(.36,0,step(.04,.58,k))-.94*stepL
   legRx=mix(.36,0,step(.38,.96,k))-.98*stepR
   legLz=-.24*stepL
   legRz=.24*stepR

   fishOn=true;fishScale=1;fishInMouth=true
  }else if(u<10.65){
   // PHASE 4d — FINISH TURN ON TOP OF BOULDER & TRANSFER FISH FROM JAW TO BOTH CLUTCHING HANDS!
   const k=clamp((u-10.15)/.50)
   const ks=step(0,1,k)
   az=mix(.06,0,step(0,.5,k))
   ay=PERCH_Y+.014*sin(k*Math.PI)
   arx=mix(.18,-.05,ks)
   ary=mix(-Math.PI*.92,0,ks) // continuous smooth pivot out to 0 facing the open pool!
   trx=mix(.96,.18,ks)
   hrx=mix(-.56,.14,ks)
   armLx=armRx=mix(.10,-.62,ks)
   armLz=mix(-.08,.16,ks)
   armRz=mix(.08,-.16,ks)
   // Smoothly release hands from mossy crown holds into clutching the wriggling silver fish!
   const rel=1-step(0,.34,k)
   ikBlendL=rel;ikBlendR=rel
   _ikTargetL.copy(crownHoldL)
   _ikTargetR.copy(crownHoldR)
   fishOn=true;fishScale=1
   fishInMouth=true;fishBlend=ks
 }else if(u<12.42){
  // PHASE 5a — TRIUMPHANT CATCH & 3-CHUNK CHOMP FEAST (head -> mid -> tail -> white fishbone skeleton!):
  // Beats: 10.65-10.92 triumph lift | 10.92-11.42 Chomp 1 | 11.42-11.92 Chomp 2 | 11.92-12.42 Chomp 3
  const env=step(10.65,10.88,u)*step(12.42,12.30,u)
  const biteTimes=[11.08,11.58,12.08]
  let dip=0,chew=0,pull=0,shiftX=0
  for(let bi=0;bi<3;bi++){
   const bt=u-biteTimes[bi]
   if(bt>=0)chompCount=bi+1
   // Anticipate & pull fish straight into mouth right before each bite; quick release afterward.
   const p=step(-.16,0,bt)*(1-step(.05,.22,bt))
   pull=Math.max(pull,p)
   // Sharp head-dip chomp impulse right at bt = 0!
   const d=step(-.06,.01,bt)*(1-step(.01,.11,bt))
   dip=Math.max(dip,d)
   // Rapid eager chewing jaw/head wiggle immediately after each bite!
   const cw=step(.04,.09,bt)*(1-step(.26,.34,bt))
   chew+=cw*Math.sin(Math.max(0,bt-.04)*48)
   // Slide the specific chunk being bitten (head +X, mid 0, tail -X) right in front of his mouth.
   if(p>.001)shiftX+=(bi===0?-.055:bi===2?.055:0)*p
  }
  fishPull=pull
  biteShiftX=shiftX
  const joy=t*5.4
  ay=PERCH_Y+.010*Math.abs(sin(joy))*env+.014*dip
  arx=-.05+.03*sin(joy)*env+.08*dip
  arz=.05*sin(t*3.8)*env+.045*chew
  trx=.18+.04*sin(t*4.6)*env+.16*dip+.035*Math.abs(chew)
  hrx=.14+.05*sin(t*5.2)*env+.24*dip+.10*chew
  hry=.12*sin(t*3.4)*env+.16*chew
  hrz=.07*cos(t*3.8)*env+.08*chew
  armLx=armRx=-.62-.34*pull+.05*sin(t*7.2)*env*(1-pull)
  armLz=.16;armRz=-.16
  fishOn=true;fishScale=1
 }else{
  // PHASE 5b — TOSS BARE WHITE FISHBONES OVER BOULDER EDGE & SMOOTHLY RESET FOR STALKING AT u=13.5s!
  const throwSwing=step(12.42,12.56,u)*(1-step(12.56,12.82,u))
  const r=step(12.60,PERIOD,u)
  ay=PERCH_Y
  arx=mix(-.05,.06,r)+.07*throwSwing
  trx=mix(.18,.52,r)-.10*throwSwing
  hrx=mix(.14,-.24,r)-.14*throwSwing
  armLx=armRx=mix(-.62,.36,r)-.62*throwSwing
  armLz=mix(.16,-.06,r)
  armRz=mix(-.16,.06,r)
 chompCount=u<12.94?3:0
 tossPhase=clamp((u-12.46)/.48)
 fishScale=1-step(.74,1.0,tossPhase)
 fishOn=u<12.94&&fishScale>.02
}

  actor.position.set(ax,ay,az)
  actor.rotation.set(arx,ary,arz)
  torso.rotation.x=trx
  head.rotation.set(hrx,hry,hrz)

  legs[0].leg.rotation.set(legLx,0,legLz)
  legs[1].leg.rotation.set(legRx,0,legRz)
  // Apply FK arm rotations or exact 2-bone analytical IK locking hands onto the rock surface!
  if(ikBlendL>0||ikBlendR>0){
   _eActor.set(arx,ary,arz,'YXZ')
   _qActor.setFromEuler(_eActor)
   _vPosA.set(ax,ay,az)
   _mActor.compose(_vPosA,_qActor,_vOne)
   _qTorso.setFromAxisAngle(V(1,0,0),trx)
   _mTorso.compose(_vPosT,_qTorso,_vOne)
   _mSiteToTorso.multiplyMatrices(_mActor,_mTorso).invert()
  }
  for(let i=0;i<2;i++){
   const a=arms[i]
   const blend=i===0?ikBlendL:ikBlendR
   const fkX=i===0?armLx:armRx
   const fkZ=i===0?armLz:armRz
   if(blend<=0){
    a.arm.rotation.set(fkX,0,fkZ)
    a.upper.quaternion.copy(a.restUpperQ)
    a.fore.quaternion.copy(a.restForeQ)
   }else{
    a.arm.rotation.set(fkX*(1-blend),0,fkZ*(1-blend))
    // Transform site-local rock handhold into torso-local space, then into arm-local space.
    const siteTgt=i===0?_ikTargetL:_ikTargetR
    _vT.copy(siteTgt).applyMatrix4(_mSiteToTorso)
    _vT.sub(a.shLocal)
    if(blend<1){
     const qArmInv=new T.Quaternion().setFromEuler(a.arm.rotation).invert()
     _vT.applyQuaternion(qArmInv)
    }
    // Outward & slightly upward/back elbow pole so elbows flex dramatically outward like a real climber!
    const pole=i===0?_poleL:_poleR
    pole.set(a.j*1.15,.35,-.55)
    solveTwoBone(_vS.set(0,0,0),_vT,pole,_qUpper,_qFore)
    if(blend>=1){
     a.upper.quaternion.copy(_qUpper)
     a.fore.quaternion.copy(_qFore)
    }else{
     a.upper.quaternion.copy(a.restUpperQ).slerp(_qUpper,blend)
     a.fore.quaternion.copy(a.restForeQ).slerp(_qFore,blend)
    }
   }
  }

 // Progressive 3-chunk fish body + comical white fishbone skeleton state.
 fish.visible=fishOn
 fishChunkHead.visible=chompCount<1
 fishChunkMid.visible=chompCount<2
 fishChunkTail.visible=chompCount<3
 biteCapMid.visible=chompCount===1
 biteCapTail.visible=chompCount===2
 fishBones.visible=fishOn&&chompCount>=1
 fishTailBone.visible=fishOn&&chompCount>=3
 if(fishOn){
  fish.scale.setScalar(fishScale)
  const avgArm=(armLx+armRx)*.5
  const handY=.238-.158*cos(avgArm)-.188*sin(avgArm)
  const handZ=.036-.158*sin(avgArm)+.188*cos(avgArm)+.008
  // Mouth anchor in torso space (right in front of head's grimacing jaw).
  const mouthY=.325-.028*cos(hrx)-.118*sin(hrx)
  const mouthZ=.108-.028*sin(hrx)+.118*cos(hrx)
  if(fishInMouth){
   const b=fishBlend
   fish.position.set(.012*sin(t*5.5)*(1-b*.5),mix(mouthY,handY,b),mix(mouthZ,handZ,b))
   fish.rotation.set(.12*sin(t*14),.18*sin(t*3.8),.26*sin(t*24))
  }else if(tossPhase>0){
   // Arc & tumble bare white fishbone skeleton cleanly off the boulder front into backLake!
   const tk=tossPhase
   fish.position.set(.08*tk,handY+.34*tk-.68*tk*tk,handZ+.46*tk)
   fish.rotation.set(tk*9.5,tk*5.2,tk*7.8)
  }else{
   const p=fishPull
   fish.position.set(
    .014*sin(t*3.8)*(1-p)+biteShiftX,
    mix(handY,mouthY-.012,p),
    mix(handZ,mouthZ+.018,p)
   )
   const wriggle=chompCount<3?1:.22
   fish.rotation.set(.12*sin(t*14)*wriggle,.18*sin(t*3.8)*wriggle,.26*sin(t*24)*wriggle)
  }
  if(fishChunkTail.visible)fishTail.rotation.y=.48*sin(t*32)
 }

 // Animate 5 tiny ballistic crimson droplets bursting outward from Sméagol's mouth on each of the 3 chomps!
 let activeBite=-1,activeBt=99
 const biteTimesFX=[11.08,11.58,12.08]
for(let bi=0;bi<3;bi++){
 const bt=u-biteTimesFX[bi]
 if(bt>=0&&bt<.48){activeBite=bi;activeBt=bt}
}
biteFX.visible=activeBite>=0
const biteOrigins=[[.015,.516,.253],[.015,.530,.255],[-.020,.534,.256]]
for(let i=0;i<biteDrops.length;i++){
 const d=biteDrops[i]
 // Rotate the 5-of-6 active slot per bite so every chomp pops exactly 5 droplets and all 6 meshes are used.
 const slot=(i+Math.max(0,activeBite))%biteDrops.length
 const isActive=activeBite>=0&&slot<5
 if(isActive){
  const dt=activeBt
  const [bx0,by0,bz0]=biteOrigins[activeBite]
  const ox=bx0+Math.sin(slot*2.3+activeBite)*.010
  const dy=by0+d.vy*dt-2.85*dt*dt
  if(dy>.015){
   d.m.visible=true
   d.m.position.set(ox+d.vx*dt,dy,bz0+d.vz*dt)
   const sc=clamp(1-dt/.46)*1.12
   d.m.scale.set(sc*.88,sc*1.18,sc*.88)
   d.mat.opacity=.95*clamp(1-dt/.42)
  }else{
   d.m.visible=false
   d.mat.opacity=0
  }
 }else{
  d.m.visible=false
  d.mat.opacity=0
 }
}

  // Animate trailing concentric swimming wake rings during active swimming & early rim grip!
  const swimming=u>=5.2&&u<8.85
  for(const sr of swimRings){
   sr.m.visible=swimming
   if(swimming){
    const ph=((u-5.2)*.95+sr.offset)%1
    const swSample=clamp(((u-5.2)-ph*.45)/3.0)
    const wp=swimCurve.getPointAt(swSample)
    sr.m.position.set(wp.x,.014,wp.z)
    const sc=.45+2.35*Math.pow(ph,.72)
    sr.m.scale.set(sc,sc,1)
    const env=step(5.2,5.45,u)*step(8.85,8.20,u)
    sr.mat.opacity=.58*env*Math.pow(1-ph,1.35)
   }else{
    sr.mat.opacity=0
   }
  }

  // Animate dive splash rings & flying droplets from u = 5.08s to 6.33s.
  const st=u-5.08
  const splashing=st>=0&&st<1.25
  splash.visible=splashing
  if(splashing){
   const sp=clamp(st/1.15)
   const scOut=.35+2.65*Math.pow(sp,.65)
   ringOuter.scale.set(scOut,scOut,1)
   ringMatOuter.opacity=.88*Math.pow(1-sp,1.45)

   const sp2=clamp((st-.08)/.95)
   const scIn=.25+2.15*Math.pow(sp2,.7)
   ringInner.scale.set(scIn,scIn,1)
   ringMatInner.opacity=st>.08?.72*Math.pow(1-sp2,1.5):0

   for(const d of drops){
    const dt=st-d.delay
    const dy=dt>0?d.vy*dt-2.15*dt*dt:-1
    if(dy>-.02){
     d.m.visible=true
     d.m.position.set(cos(d.ang)*d.vr*dt,dy,sin(d.ang)*d.vr*dt)
     const s=clamp(1-dt/.62)*1.05
     d.m.scale.set(s*.85,s*1.25,s*.85)
     d.mat.opacity=.92*clamp(1-dt/.58)
    }else{
     d.m.visible=false
     d.mat.opacity=0
    }
   }
  }
 })

 const spot=hot(site,0,.36,.15,.62,'Sméagol','Crouched on a mossy boulder by the waterfall pool, Sméagol dives in, swims a loop to snatch a silver fish, and climbs back onto his rock.')
 spot.zoom=2.05
 return site
 })
}
