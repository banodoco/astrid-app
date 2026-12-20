import {T,V,G,world,box,rod,cone,rock,ball,ring,bark,brass,grain,ivory,ink,rand,pick,cos,sin,TAU,step,mix,hot,moving,district} from './kit.js'
import {H} from './terrain.js'
const chocolate=0x56382d,cream=0xfff1d5
const flock=[
 [3.267,.047,.882,.872],[2.926,-.576,2.644,.793],[3.172,.807,.607,.831],
 [3.831,-.638,-.394,.736],[3.357,-1.328,1.357,.894]
]
const stag=[3.331,-2.106,1.984]
export function grazed(x,z){
 if(Math.hypot(x-stag[0],z-stag[1])<.524)return true
 return flock.some(([a,b])=>Math.abs(x-a)<.299&&Math.abs(z-b)<.286)
}
function toe(g,x,z){
 const v=g.localToWorld(V(x,0,z))
 v.y=H(v.x,v.z)
 return g.worldToLocal(v).y
}
function eyes(h,x,y,z,r,phase){
 const pair=G(h,0,y,z)
 for(let j of [-1,1]){
  ball(pair,0x27181b,j*x,0,0,r,r*1.13,r*.89)
  ball(pair,0xfff7d8,j*(x+.25*r),r*.4,r*.71,.268*r)
 }
 moving(pair,t=>{
  const f=(t+phase*3.12)%4.683
  pair.scale.y=1-.957*step(0,.07,f)*step(.174,.097,f)
 })
}
function sheep(x,z,yaw,s,index){
 const g=G(world,x,H(x,z),z,yaw,s)
 g.name='woolly'
 const wool=[cream,0xf6dfb8,0xfff4df,cream,0xffe9c8][index]
 for(let j of [-1,1])for(let k of [-1,1]){
  const u=j*.131,v=k*.17+j*.021,foot=toe(g,u,v)
  rod(g,chocolate,[u,foot+.021,v],[j*.127,.268,k*.156],.026,.044)
  cone(g,ink,u,foot+.021,v,.031,.037,.048,7).name='hoof'
  ball(g,wool,u,.196,v,.068,.086,.069)
 }
 ball(g,wool,0,.349,0,.243,.223,.311)
 for(let k=0;k<22;k++){
  const h=(k+.5)/22,r=Math.sqrt(1-(h*2-1)**2),a=2.4*k
  rock(g,wool,.201*sin(a)*r,.164+.36*h,.253*cos(a)*r,.114,.114,.122)
 }
 rock(g,wool,0,.361,-.341,.098,.091,.092)
 const neck=G(g,0,.364,.179)
 neck.name='grazing'
 const h=G(neck,0,-.022,.121)
 ball(h,0x80534a,0,0,0,.133,.145,.148)
 ball(h,0x95695b,0,-.055,.095,.103,.092,.108)
 ball(h,chocolate,0,-.035,.185,.054,.042,.038).name='sheep-nose'
 eyes(h,.084,.027,.112,.023,index+.18)
 for(let j of [-1,1]){
  ball(h,chocolate,j*.149,.052,-.017,.085,.048,.039).rotation.z=-j*.357
  ball(h,0xcc8d73,j*.164,.039,.007,.058,.028,.029).rotation.z=-j*.357
  rock(h,wool,j*.072,.125,.014,.088,.076,.102)
 }
 rock(h,wool,0,.129,.072,.086,.068,.081)
 if(index===4){
  cone(h,0xb63c17,0,-.11,-.082,.119,.101,.045,14)
  cone(h,brass,0,-.151,.021,.021,.048,.063)
 }
 const phase=index*1.978
 // Sample the grass across the grazing arc once. On rising ground,
 // a small reduction in pitch keeps the muzzle clear of the turf.
 let incline=0
 for(const a of [-.29,0,.29])for(const r of [.156,.192]){
  incline=Math.max(incline,toe(g,r*sin(a),.179+r*cos(a)))
 }
 const graze=.96-5*Math.max(0,incline-.017)
 moving(neck,t=>{
  const f=.61*sin(t*(1.056+.087*index)+phase)+.39*cos(t*.641+phase)
  const down=step(-.398,.551,f)
  neck.rotation.order='YXZ'
  neck.rotation.y=.189*sin(.913*t+phase)+.103*sin(.63*t)
  neck.rotation.x=.016+graze*down+.031*sin(t*5.28+phase)
  neck.rotation.z=.051*cos(.573*t+phase)
 })
}
function wolfSheep(x,z,yaw,s){
 const wolfDark=0x3b404b,wolfCoat=0x484e5a,wolfMid=0x4f5664,wolfLeg=0x444954,wolfPaw=0x282b31
 const wolfTail=0x4c525e,wolfPale=0xb8bcc4,wolfTip=0xd8d6cf,earPink=0xb88688
 const cordBrown=0x8a643d,cordKnot=0x725030,sclera=0xf8f8f5,pupilInk=0x18191d,fangWhite=0xfffdf6
 const g=G(world,x,H(x,z),z,yaw,s*1.04)
 g.name='wolf-sheep'
 // Dark charcoal-grey wolf legs & splayed canine paws clearly visible beneath the sheepskin skirt.
 for(let j of [-1,1])for(let k of [-1,1]){
  const u=j*.136,v=k*.192+j*.014,foot=toe(g,u,v)
  const knee=[j*.138,.178,k*.186+(k<0?-.044:.012)]
  rod(g,wolfCoat,[j*.13,.315,k*.178],knee,.046,.032)
  ball(g,wolfLeg,...knee,.033)
  rod(g,wolfLeg,knee,[u,foot+.034,v+.016],.031,.023)
  ball(g,wolfPaw,u,foot+.024,v+.032,.038,.023,.052).name='wolf-paw'
  for(let t of [-1,0,1])ball(g,wolfPaw,u+t*.018,foot+.015,v+.068-Math.abs(t)*.009,.013,.011,.018)
 }
 // Lean wolf torso & pale belly tucked inside the draped fleece cloak.
 ball(g,wolfDark,0,.305,.015,.168,.132,.275)
 ball(g,wolfPale,0,.248,.025,.118,.072,.225)
 rod(g,wolfCoat,[0,.32,.17],[0,.38,.255],.095,.082)
 // Oversized cream sheepskin cloak (0xfff1d5 uses finishes.js nap wool shader).
 ball(g,cream,0,.415,-.015,.248,.192,.332)
 for(let k=0;k<24;k++){
  const h=.22+.76*((k+.5)/24),r=Math.sqrt(Math.max(0,1-(h*2-1)**2)),a=2.4*k
  rock(g,cream,.212*sin(a)*r,.215+.365*h,-.015+.272*cos(a)*r,.112,.106,.118)
 }
 for(let i=0;i<7;i++){
  const ang=-1.25+i*(2.5/6)
  rock(g,cream,.135*sin(ang),.395+.118*cos(ang),.218-.025*Math.abs(sin(ang)),.068,.064,.068)
 }
 // Fake little wool tail-puff lifted high on the cloak rump above the real wolf tail.
 rock(g,cream,0,.445,-.342,.088,.082,.084)
 // Brown hemp tie-cord cinched around the neck opening with tied bow & hanging ends.
 const cord=ring(g,cordBrown,0,.384,.228,.138,.017)
 cord.rotation.x=-.36
 ball(g,cordKnot,0,.262,.286,.023,.021,.021)
 for(let j of [-1,1]){
  const loop=ring(g,cordBrown,j*.036,.259,.293,.024,.009)
  loop.rotation.set(.18,j*.42,-j*.24)
  rod(g,cordBrown,[j*.011,.252,.287],[j*.042,.174,.302],.0085,.0065)
  ball(g,cordKnot,j*.042,.17,.303,.011)
 }
 // Sneaky bushy dark-grey wolf tail with pale brush tip poking out beneath the wool skirt.
 const tail=G(g,0,.325,-.275)
 tail.name='wolf-tail'
 rod(tail,wolfLeg,[0,0,0],[0,-.012,-.11],.042,.06)
 ball(tail,wolfTail,0,.008,-.195,.076,.072,.14).rotation.x=.32
 ball(tail,wolfCoat,0,.032,-.17,.054,.054,.095)
 ball(tail,wolfTip,0,.042,-.305,.062,.056,.086).rotation.x=.28
 cone(tail,wolfTip,0,.068,-.378,.004,.045,.102,8).rotation.x=-Math.PI/2+.36
 // Suspicious shifty-eyed wolf head & neck.
 const neck=G(g,0,.392,.212)
 neck.name='wolf-neck'
 const head=G(neck,0,.012,.118)
 head.name='wolf-head'
 head.userData.live=true
 ball(head,wolfCoat,0,.026,-.012,.126,.122,.146)
 for(let j of [-1,1]){
  ball(head,0x555c6a,j*.082,-.024,-.028,.046,.042,.062)
  ball(head,wolfPale,j*.072,-.048,.012,.042,.032,.058)
 }
 // Floppy woolly hood edge perched across his crown behind his brows.
 rock(head,cream,0,.122,-.062,.118,.072,.112)
 for(let j of [-1,1])rock(head,cream,j*.092,.094,-.068,.082,.066,.094)
 rock(head,cream,0,.104,.014,.09,.048,.062)
 // Elongated sly wolf snout, pale lower jaw, dark smirk, black nose & cheeky white canine fang.
 rod(head,wolfMid,[0,-.008,.072],[0,-.034,.258],.074,.042,10)
 ball(head,wolfCoat,0,-.004,.146,.054,.04,.114)
 for(let j of [-1,1]){
  ball(head,wolfPale,j*.032,-.054,.164,.034,.026,.074)
  rod(head,0x1a1c22,[j*.046,-.052,.118],[j*.036,-.058,.228],.0105,.0085,6)
 }
 rod(head,wolfPale,[0,-.068,.064],[0,-.074,.228],.052,.028,10)
 ball(head,pupilInk,0,-.028,.27,.036,.028,.032).name='wolf-nose'
 ball(head,0x677080,-.011,-.016,.294,.009,.006,.006)
 const fang=cone(head,fangWhite,.042,-.072,.198,.013,.002,.04,7)
 fang.rotation.set(.12,0,-.08)
 // Pointy triangular dark-grey wolf ears poking straight up behind the woolly hood.
 const ears=[]
 for(let j of [-1,1]){
  const ear=G(head,j*.086,.112,-.032)
  ear.userData.live=true
  cone(ear,wolfCoat,0,.088,0,.006,.058,.182,5).scale.z=.56
  cone(ear,earPink,0,.078,.022,.004,.037,.136,5).scale.z=.34
  ball(ear,wolfDark,0,.012,.005,.044,.032,.036)
  ears.push([ear,j])
 }
 // Expressive shifty eyes (crisp white sclera + sliding dark pupils) & narrowed suspicious brows.
 const pupils=[],brows=[],lids=[]
 for(let j of [-1,1]){
  const socket=G(head,j*.066,.038,.108)
  socket.rotation.y=j*.22
  ball(socket,wolfPaw,0,0,-.004,.046,.037,.022)
  ball(socket,sclera,0,0,.004,.043,.032,.02)
  const pupil=G(socket,0,0,.019)
  pupil.userData.live=true
  ball(pupil,pupilInk,0,0,0,.0165,.019,.012)
  ball(pupil,0xffffff,.005,.006,.009,.0052)
  pupils.push(pupil)
  const brow=G(socket,-j*.004,.029,.015)
  brow.userData.live=true
  rod(brow,0x343944,[-.035,0,0],[.035,0,0],j<0?.0085:.012,j<0?.012:.0085,8)
  brows.push([brow,j])
  const lid=G(socket,0,-.026,.013)
  lid.userData.live=true
  rod(lid,wolfCoat,[-.035,0,0],[.035,0,0],.0075,.0075,6)
  lids.push(lid)
 }
 // Sample meadow slope across the longer wolf snout's grazing arc to keep muzzle clear of turf.
 let incline=0
 for(const a of [-.29,0,.29])for(const r of [.24,.36]){
  incline=Math.max(incline,toe(g,r*sin(a),.212+r*cos(a)))
 }
 const graze=.8-4*Math.max(0,incline-.012)
 const period=8.5
 let wolfClock=0,wolfCaught=-20
 moving(neck,t=>{
  wolfClock=t
  const u=t%period
  const caught=t-wolfCaught
  const busted=caught>=0&&caught<3.6?step(0,.18,caught)*step(3.6,3.1,caught):0
  const up=Math.max(step(3.2,4.2,u)*(1-step(6.8,7.35,u)),busted)
  const grazeAmt=1-up
  const squint=Math.max(step(3.9,4.35,u)*(1-step(6.65,6.95,u)),busted*step(.3,.55,caught))
  const baseDart=-step(4.2,4.42,u)+2*step(5.4,5.64,u)-step(6.55,6.78,u)
  const dart=mix(baseDart,sin(caught*11),busted)
  const headTurn=mix(.16*(-step(4.35,4.75,u)+2*step(5.55,5.95,u)-step(6.6,6.95,u)),.14*sin(caught*7),busted)
  const munch=grazeAmt*(.042*sin(t*6.8)+.015*cos(t*13.6))
  const blink=grazeAmt*(step(1.5,1.56,u)*step(1.68,1.61,u)+step(7.85,7.91,u)*step(8.03,7.96,u))
  neck.rotation.order='YXZ'
  neck.rotation.x=-.05+graze*grazeAmt+munch
  neck.rotation.y=.08*sin(t*.9)*grazeAmt
  neck.rotation.z=.03*cos(t*.7)*grazeAmt
  head.rotation.order='YXZ'
  head.rotation.y=headTurn
  head.rotation.x=-.09*up+.04*squint
  head.rotation.z=.085*dart+.03*sin(t*1.1)*grazeAmt
  const dx=.021*dart,dz=.019-.005*dart*dart
  for(const p of pupils){p.position.x=dx;p.position.z=dz}
  for(const [b,j] of brows){
   b.position.y=.029-.009*squint-.023*blink
   b.rotation.z=j*(.16+.24*squint)
  }
  for(const l of lids)l.position.y=-.026+.008*squint+.018*blink
  for(const [e,j] of ears){
   const flick=.14*sin((u-5.4)*24)*step(5.38,5.42,u)*step(5.68,5.58,u)
   e.rotation.z=-j*(.26-.14*up)+j*flick
   e.rotation.x=-.12+.26*up
  }
 })
 moving(tail,t=>{
  const u=t%period
  const caught=t-wolfCaught
  const busted=caught>=0&&caught<3.6?step(0,.18,caught)*step(3.6,3.1,caught):0
  const up=Math.max(step(3.2,4.2,u)*(1-step(6.8,7.35,u)),busted)
  const squint=Math.max(step(3.9,4.35,u)*(1-step(6.65,6.95,u)),busted*step(.3,.55,caught))
  tail.rotation.order='YXZ'
  tail.rotation.x=-.18+.32*up
  tail.rotation.y=(.04+.44*squint)*sin(t*9.5)
  tail.rotation.z=.16*squint*sin(t*9.5)
 })
 hot(g,0,.52,.06,.52,'Totally Normal Sheep','Baa. Nothing suspicious here. Just five completely ordinary meadow sheep.',()=>{
  if(wolfClock-wolfCaught>4.2)wolfCaught=wolfClock
 })
}

// The butterfly can touch the moving beak even after geometry batching.
// Track the head's transform instead of replaying a fixed path in space.
let head,last=-30,clock=0,roostYaw=1.984
const rest=V()
const approach=t=>step(.18,1.43,t-last)*step(4.87,3.168,t-last)
export function visitor(t,b){
 if(!head)return
 const f=approach(t)
 if(!f)return
 head.updateWorldMatrix(true,false)
 head.localToWorld(rest.set(0,-.012,.238))
 b.position.lerp(rest,f)
 b.position.y+=.243*4*f*(1-f)
 b.rotation.x*=1-f
 const aim=roostYaw+Math.PI
 b.rotation.y+=Math.atan2(sin(aim-b.rotation.y),cos(aim-b.rotation.y))*f
}
export function visiting(t){return approach(t)}
function sickleFeather(parent,col,yaw,height,reach,thick,drop){
 const f=G(parent,0,0,0,yaw)
 const p0=[0,0,0]
 const p1=[0,height*.58,-reach*.30]
 const p2=[0,height,-reach*.74]
 const p3=[0,height-drop,-reach]
 rod(f,col,p0,p1,thick,thick*.94,7)
 rod(f,col,p1,p2,thick*.94,thick*.72,7)
 rod(f,col,p2,p3,thick*.72,thick*.22,6)
 const vane1=ball(f,col,0,height*.78,-reach*.54,thick*.72,thick*1.32,reach*.30)
 vane1.rotation.x=.46
 const vane2=ball(f,col,0,height-drop*.48,-reach*.86,thick*.56,thick*1.05,reach*.20)
 vane2.rotation.x=-.42
}
function joviRooster(x,z,a){
 const combRed=0xe02230,combDeep=0xc21826,combHi=0xf23442,wattleRed=0xe0262b
 const frameBlue=0x2864d8,frameHi=0x4080f2,templeCyan=0x28c6e6
 const beakGold=0xf0d264,beakLow=0xdfb238,beakHi=0xf8e080
 const bodyOrange=0xf07824,bodyGold=0xf2c230,crownGold=0xf2a62c
 const breastMag=0xb82498,neonMag=0xd628a8,plumeCyan=0x22b8d8,tailIndigo=0x1d255e
 const collarBlk=0x1b1e24,legGold=0xe8b848,legShade=0xd6a034,clawDark=0x4d3420
 const g=G(world,x,H(x,z),z,a,.60)
 g.name='joviex-rooster'

 // Articulated golden chicken legs & grounded 3-toed feet (+ rear hallux & rooster spur).
 const legs=[]
 for(let j of [-1,1]){
  const leg=G(g,j*.082,.295,-.012)
  leg.name=j<0?'rooster-leg-l':'rooster-leg-r'
  leg.userData.live=true
  // Feathered sunset-orange & gold drumstick cuff emerging from the belly.
  ball(leg,bodyOrange,0,-.016,.004,.054,.066,.060)
  cone(leg,bodyGold,0,-.066,-.004,.044,.026,.056,9)
  // Avian reverse-knee tarsus & hock joint.
  rod(leg,legGold,[0,-.066,-.005],[0,-.132,-.030],.019,.015,8)
  ball(leg,legShade,0,-.132,-.030,.018)
  rod(leg,legGold,[0,-.132,-.030],[0,-.282,.010],.0155,.0135,8)
  const spur=cone(leg,0xf5dc8a,0,-.224,-.026,.0025,.0085,.030,6)
  spur.rotation.x=-1.12
  // Grounded ankle pad & splayed 3-toed chicken foot + rear hallux (sole kisses y = 0).
  ball(leg,legShade,0,-.283,.010,.018,.012,.019)
  for(const [ang,len] of [[-.44,.078],[0,.094],[.44,.078]]){
   const tx=sin(ang)*len,tz=.012+cos(ang)*len
   rod(leg,legGold,[0,-.284,.012],[tx,-.285,tz],.0105,.008,6)
   ball(leg,0xf3ca60,tx*.58,-.283,.012+cos(ang)*len*.58,.0098)
   rod(leg,clawDark,[tx,-.285,tz],[sin(ang)*(len+.021),-.288,.012+cos(ang)*(len+.021)],.0068,.0018,5)
  }
  rod(leg,legGold,[0,-.283,.006],[0,-.285,-.044],.009,.0068,6)
  ball(leg,clawDark,0,-.286,-.049,.0062)
  legs.push([leg,j])
 }

 // Plump synthwave rooster torso, folded wings, black-and-cyan zippered jacket collar & tail fan.
 const body=G(g,0,.315,0)
 body.name='rooster-body'
 body.userData.live=true
 const torso=ball(body,bodyOrange,0,.076,-.014,.166,.154,.226)
 torso.rotation.x=-.22
 const saddle=ball(body,0xf29f28,0,.144,-.054,.134,.100,.166)
 saddle.rotation.x=.14
 ball(body,bodyGold,0,.004,.018,.138,.104,.186)
 ball(body,breastMag,0,.096,.124,.134,.128,.116)
 // Layered magenta-violet breast hackles cascading across the puffed chest.
 for(let i=0;i<7;i++){
  const ang=-.84+i*(1.68/6),ca=cos(ang),sa=sin(ang)
  const hack=ball(body,i%2?neonMag:breastMag,sa*.108,.076+.024*ca,.148+.054*ca,.044,.064,.034)
  hack.rotation.set(-.28,ang,sa*.18)
 }
 // Bright cyan-teal shoulder plumes framing the upper flanks.
 for(let j of [-1,1]){
  const sh=ball(body,plumeCyan,j*.124,.152,.072,.042,.054,.076)
  sh.rotation.set(-.34,j*.26,-j*.28)
 }

 // Cool miniature black upturned jacket collar with neon-cyan piping & silver zipper pull.
 const collarBase=G(body,0,.174,.102)
 collarBase.rotation.x=.22
 for(let i=0;i<9;i++){
  const ang=-2.55+i*(5.10/8)
  const r=.096,cx=sin(ang)*r,cz=cos(ang)*r
  const seg=box(collarBase,collarBlk,cx,.024,cz,.052,.058,.020)
  seg.rotation.set(.18,ang,0)
  const pipe=box(collarBase,plumeCyan,cx*1.04,.054,cz*1.04,.054,.010,.022)
  pipe.rotation.set(.18,ang,0)
 }
 // V-front black lapels with cyan edge trim & central zipper seam.
 for(let j of [-1,1]){
  const lapel=box(body,collarBlk,j*.038,.146,.202,.042,.068,.022)
  lapel.rotation.set(-.36,j*.26,-j*.28)
  const trim=box(body,plumeCyan,j*.024,.148,.214,.010,.072,.012)
  trim.rotation.set(-.36,j*.22,-j*.26)
 }
 const zipStrip=box(body,collarBlk,0,.096,.216,.024,.094,.016)
 zipStrip.rotation.x=-.36
 const zipTeeth=box(body,0xcad6e4,0,.098,.224,.0065,.082,.006)
 zipTeeth.rotation.x=-.36
 const silverMat=new T.MeshPhongMaterial({color:0xe2ecf6,emissive:0x222c38,emissiveIntensity:.22,specular:0xffffff,shininess:165})
 const zipPull=new T.Mesh(new T.BoxGeometry(.014,.024,.008),silverMat)
 zipPull.position.set(0,.134,.228)
 zipPull.rotation.x=-.26
 zipPull.castShadow=false
 body.add(zipPull)

 // Folded synthwave wings (sunset orange, gold, electric cyan & deep indigo primary tips).
 const wings=[]
 for(let j of [-1,1]){
  const wing=G(body,j*.148,.104,.022)
  wing.userData.live=true
  const wTop=ball(wing,bodyOrange,j*.024,.014,-.054,.050,.090,.144)
  wTop.rotation.set(-.22,-j*.12,j*.14)
  const wMid=ball(wing,bodyGold,j*.030,-.012,-.084,.042,.068,.126)
  wMid.rotation.set(-.28,-j*.10,j*.12)
  const fCols=[plumeCyan,neonMag,tailIndigo,tailIndigo]
  for(let k=0;k<4;k++){
   const fl=ball(wing,fCols[k],j*(.028-.004*k),-.032+.014*k,-.125-.026*k,.022,.028,.078)
   fl.rotation.set(-.24-.08*k,-j*.10,j*.12)
  }
  wings.push([wing,j])
 }

 // Lush arched fan of curved synthwave rooster tail sickle feathers.
 const tail=G(body,0,.142,-.182)
 tail.name='rooster-tail'
 tail.userData.live=true
 // Fluffy saddle-hackle cushion bridging rump to tail fan.
 ball(tail,bodyOrange,0,-.006,.024,.078,.066,.064)
 for(let j of [-1,1])ball(tail,bodyGold,j*.058,.012,.014,.044,.040,.056)
 // 9 layered curved sickle plumes: crimson & magenta hero center, cyan mid, deep indigo outer!
 sickleFeather(tail,combRed,    0,    .34,.29,.028,.12)
 sickleFeather(tail,neonMag,  -.15,   .31,.27,.026,.11)
 sickleFeather(tail,neonMag,   .15,   .31,.27,.026,.11)
 sickleFeather(tail,plumeCyan,-.31,   .27,.25,.025,.095)
 sickleFeather(tail,plumeCyan, .31,   .27,.25,.025,.095)
 sickleFeather(tail,tailIndigo,-.46,  .22,.22,.024,.082)
 sickleFeather(tail,tailIndigo, .46,  .22,.22,.024,.082)
 sickleFeather(tail,bodyGold,  -.58,  .16,.18,.020,.060)
 sickleFeather(tail,breastMag,  .58,  .16,.18,.020,.060)

 // Proud feathered rooster neck rising cleanly from the black jacket collar.
 const neck=G(body,0,.168,.102)
 neck.name='rooster-neck'
 neck.userData.live=true
 rod(neck,bodyOrange,[0,-.012,0],[0,.174,.042],.086,.066,12)
 rod(neck,bodyGold,[0,.008,.042],[0,.166,.070],.054,.044,10)
 for(let j of [-1,1]){
  for(let k=0;k<3;k++){
   const pl=ball(neck,k===1?plumeCyan:k===0?breastMag:plumeCyan,j*(.074-.006*k),.038+.048*k,.012+.014*k,.034,.044,.046)
   pl.rotation.set(-.34,j*.28,-j*.30)
  }
 }
 for(let k=0;k<3;k++){
  const nape=ball(neck,k%2?neonMag:breastMag,0,.042+.048*k,-.056+.010*k,.054,.042,.046)
  nape.rotation.x=.42
 }

 // Expressive rooster head: crimson scalloped comb, red wattles, golden curved beak & Wayfarer shades!
 head=G(neck,0,.180,.045)
 head.name='rooster-head'
 head.userData.live=true
 ball(head,crownGold,0,.018,.008,.092,.094,.102)
 ball(head,bodyOrange,0,.044,-.018,.080,.076,.090)
 // Cyan-teal cheek side plumes & magenta nape tuft.
 for(let j of [-1,1]){
  const ch=ball(head,plumeCyan,j*.086,-.010,-.010,.038,.046,.056)
  ch.rotation.set(-.20,j*.32,-j*.34)
  const ch2=ball(head,plumeCyan,j*.078,-.036,-.026,.030,.036,.048)
  ch2.rotation.set(-.32,j*.24,-j*.28)
 }
 const tuft=ball(head,breastMag,0,.004,-.086,.054,.048,.056)
 tuft.rotation.x=.45

 // Big vibrant crimson-red scalloped comb (5 layered lobes sweeping back over his crown).
 const comb=G(head,0,.084,.004)
 comb.name='rooster-comb'
 comb.userData.live=true
 rod(comb,combDeep,[0,.006,.068],[0,.014,-.088],.024,.022,8)
 const lobes=[
  [.066,.044,.024,.054,.032,.36],
  [.030,.070,.026,.076,.036,.16],
  [-.012,.086,.028,.090,.040,-.06],
  [-.054,.074,.026,.080,.038,-.32],
  [-.092,.044,.023,.060,.034,-.62]
 ]
 for(const [lz,ly,sx,sy,sz,rx] of lobes){
  const lobe=ball(comb,combRed,0,ly,lz,sx,sy,sz)
  lobe.rotation.x=rx
  ball(comb,combHi,0,ly+sy*.62,lz+sin(rx)*sy*.24,sx*.68,sy*.26,sz*.62).rotation.x=rx
 }

 // Bright red teardrop cheek wattles hanging beneath the golden beak.
 const wattles=[]
 for(let j of [-1,1]){
  const w=G(head,j*.038,-.042,.086)
  w.userData.live=true
  rod(w,wattleRed,[0,0,0],[j*.008,-.036,.004],.016,.024,8)
  ball(w,wattleRed,j*.010,-.044,.005,.025,.030,.022)
  wattles.push([w,j])
 }

 // Warm golden curved rooster beak (upper hooked mandible + snug lower mandible).
 rod(head,beakGold,[0,.008,.086],[0,-.002,.166],.044,.026,10)
 rod(head,beakGold,[0,-.002,.162],[0,-.022,.232],.026,.005,8)
 ball(head,beakHi,0,.016,.122,.034,.022,.054)
 rod(head,beakLow,[0,-.032,.086],[0,-.035,.192],.033,.008,8)
 rod(head,0x5c3416,[0,-.017,.102],[0,-.024,.188],.014,.006,6)

 // Expressive dark eyes subtly peeking behind the Wayfarer shades.
 for(let j of [-1,1]){
  ball(head,0x1b1218,j*.068,.026,.078,.022,.024,.018)
  ball(head,0xfff9e6,j*.073,.032,.092,.0075)
 }

 // Signature Retro Wayfarer Sunglasses: cobalt-blue frames, cyan temple arms & gleaming dual-band synthwave lenses!
 const shades=G(head,0,.026,.116)
 shades.name='wayfarer-shades'
 // Iconic winged cobalt-blue Wayfarer brow bar & nose bridge.
 box(shades,frameBlue,0,.042,0,.246,.020,.022)
 box(shades,frameHi,0,.052,.003,.240,.006,.016)
 box(shades,frameBlue,0,.026,.002,.038,.018,.020)
 for(let j of [-1,1])ball(shades,0xeef6ff,j*.112,.042,.012,.0055,.0045,.0035)
 // Gleaming Phong synthwave lenses: deep-violet upper horizon + bright neon-magenta lower reflection + specular slash.
 const lensTopMat=new T.MeshPhongMaterial({color:0x1e1040,emissive:0x1a0940,emissiveIntensity:.42,specular:0xaad8ff,shininess:175})
 const lensBotMat=new T.MeshPhongMaterial({color:0xe028c8,emissive:0x9c168c,emissiveIntensity:.48,specular:0xffffff,shininess:195})
 const lensGlintMat=new T.MeshPhongMaterial({color:0xffd4ff,emissive:0xd46cff,emissiveIntensity:.56,specular:0xffffff,shininess:220})
 const topGeo=new T.BoxGeometry(.082,.032,.010)
 const botGeo=new T.BoxGeometry(.076,.028,.010)
 const glintGeo=new T.BoxGeometry(.011,.050,.006)
 for(let j of [-1,1]){
  const rim=G(shades,j*.064,.006,.002,-j*.12)
  // Trapezoidal cobalt-blue Wayfarer rim around each lens.
  box(rim,frameBlue,0,-.032,0,.086,.014,.020)
  const outer=box(rim,frameBlue,j*.046,.002,0,.016,.072,.020)
  outer.rotation.z=-j*.10
  const inner=box(rim,frameBlue,-j*.044,.002,0,.014,.070,.020)
  inner.rotation.z=j*.08
  // Dual-band synthwave lens inside the rim.
  const topLens=new T.Mesh(topGeo,lensTopMat)
  topLens.position.set(0,.014,.002)
  topLens.castShadow=false
  rim.add(topLens)
  const botLens=new T.Mesh(botGeo,lensBotMat)
  botLens.position.set(0,-.014,.0025)
  botLens.castShadow=false
  rim.add(botLens)
  const glint=new T.Mesh(glintGeo,lensGlintMat)
  glint.position.set(-.014,.002,.008)
  glint.rotation.z=-.44
  glint.castShadow=false
  rim.add(glint)
  // Bright cyan/teal retro temple arms sweeping back along his cheeks.
  const arm=box(shades,templeCyan,j*.112,.036,-.078,.016,.022,.158)
  arm.rotation.y=j*.08
  const earTip=box(shades,templeCyan,j*.100,.016,-.168,.014,.018,.044)
  earTip.rotation.set(.74,j*.08,0)
 }

 // Sunny grazed meadow foraging loop (~0.35u radius around former stag clearing, clear of sheep/wolf/fence/trees).
 const stops=[
  [3.16,-2.02],
  [3.36,-2.16],
  [3.22,-2.35],
  [3.02,-2.18]
 ]
 const segDur=5.6,nStops=stops.length
 let walkT=0,prevT=0
 moving(g,t=>{
  clock=t
  const f=approach(t+.15)
  if(t<prevT)walkT=t
  else walkT+=Math.min(.1,t-prevT)*(1-.95*f)
  prevT=t

  const idx=Math.floor(walkT/segDur)%nStops
  const next=(idx+1)%nStops
  const u=walkT-Math.floor(walkT/segDur)*segDur
  const p0=stops[idx],p1=stops[next]
  const p2=stops[(next+1)%nStops]

  // 1) Strut phase (u: 0..2.2s): jaunty walk from p0 to p1 with chicken head-bob.
  const moveFrac=step(.12,2.15,u)
  const walking=step(.06,.24,u)*(1-step(2.02,2.24,u))*(1-f)
  const rx=mix(p0[0],p1[0],moveFrac)
  const rz=mix(p0[1],p1[1],moveFrac)
  const strideYaw=Math.atan2(p1[0]-p0[0],p1[1]-p0[1])
  const nextYaw=Math.atan2(p2[0]-p1[0],p2[1]-p1[1])
  const turnTurn=step(4.95,5.55,u)
  const dYaw=Math.atan2(sin(nextYaw-strideYaw),cos(nextYaw-strideYaw))
  const targetYaw=strideYaw+dYaw*turnTurn
  roostYaw=targetYaw
  const groundY=H(rx,rz)
  const stridePhase=moveFrac*4*TAU
  const stepBounce=walking*.014*Math.abs(sin(stridePhase))
  g.position.set(rx,groundY,rz)
  g.rotation.y=targetYaw

  // 2) Peck phase (u: 2.25..4.35s): brisk 2-3x ground pecks (raising synthwave tail fan!).
  const peckCount=idx%2===0?3:2
  let peckTap=0
  if(u>2.25&&u<4.35){
   const pu=(u-2.25)/2.10
   const cell=pu*peckCount
   const local=cell-Math.floor(cell)
   // Crisp fast down-tap and snappy rebound for unmistakable chicken pecking.
   peckTap=step(.08,.36,local)*step(.86,.44,local)
  }
  const peckEnv=step(2.18,2.45,u)*(1-step(4.15,4.48,u))*(1-f)
  const peck=peckTap*(1-f)

  // 3) Upright cool shades swagger phase (u: 4.35..5.6s) + comb pop bounce!
  const swagger=step(4.32,4.62,u)*(1-step(5.38,5.60,u))*(1-f)
  const popT=Math.max(0,u-4.28)
  const combPop=popT<1.1?Math.exp(-popT*4.8)*sin(popT*20)*(1-f):0

  // Alternating articulated chicken legs: planted foot stays grounded at H(x,z), swinging foot lifts cleanly.
  for(const [leg,j] of legs){
   const ph=stridePhase+(j<0?0:Math.PI)
   const rotX=walking*.32*sin(ph)
   const lift=Math.max(0,cos(ph))
   leg.rotation.x=rotX
   leg.position.y=.295+walking*.036*lift
  }

  // Body pitches forward during pecks (lifting the arched synthwave tail fan!), swaggers while strutting.
  body.rotation.order='YXZ'
  body.rotation.x=.04+peckEnv*.22+peck*.46-.08*f
  body.rotation.z=walking*.062*sin(stridePhase)+swagger*.04*sin(t*3.2)
  body.position.y=.315+stepBounce-peck*.052

  // Classic rhythmic chicken head-bob during stride, brisk dip on peck, cool tilted swagger upright!
  const headBob=walking*.22*sin(stridePhase*2)
  neck.rotation.order='YXZ'
  neck.rotation.x=-.04+headBob+peckEnv*.26+peck*.74-.14*f
  neck.rotation.y=swagger*.22*sin(u*3.6)+walking*.05*sin(stridePhase)
  neck.rotation.z=swagger*.05*cos(u*2.8)

  head.rotation.order='YXZ'
  head.rotation.x=-headBob*.65+peck*.34-swagger*.08-.18*f
  head.rotation.y=mix(swagger*.34*sin(u*4.2+idx)+.08*sin(t*1.4),-.06+.04*cos(3.2*t),f)
  head.rotation.z=mix(swagger*.16*cos(u*3.4+idx)+walking*.04*sin(stridePhase),.12,f)

  // Happy comb bounce & wattle swing.
  comb.rotation.z=.18*combPop+walking*.07*sin(stridePhase*2)+.03*sin(t*4.5)
  comb.rotation.x=-.08*headBob-.12*peck
  for(const [w,j] of wattles){
   w.rotation.z=j*(.12+.10*Math.abs(combPop)+walking*.08*sin(stridePhase))
   w.rotation.x=-.14*peck
  }

  // Glorious synthwave tail fan flares proudly high on every peck & wags cheerfully while strutting!
  tail.rotation.order='YXZ'
  tail.rotation.x=-.04+.14*peckEnv+.20*peck+.06*sin(t*3.4)
  tail.rotation.y=(.08+walking*.14)*sin(t*5.4)
  tail.rotation.z=walking*.07*sin(stridePhase)

  // Subtle wing balance puff on peck & strut.
  for(const [wing,j] of wings){
   wing.rotation.z=-j*(.03+peck*.10+walking*.04*Math.abs(sin(stridePhase)))
   wing.rotation.x=-peck*.08
  }
 })

 hot(g,0,.58,.08,.56,"Joviex's Rooster",'Cool shades, synthwave feathers — pecking peacefully through the meadow in memory of Joviex.',()=>{
  if(clock-last>4.87)last=clock
 })
}
export function meadowAnimals(){
 district(21758,()=>{
  flock.forEach((q,i)=>i===0?district(21759,()=>wolfSheep(...q)):sheep(...q,i))
  joviRooster(...stag)
 })
}
