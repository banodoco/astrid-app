import {T,world,G,box,ball,rock,rod,beam,cone,ring,mesh,grid,wood,grain,bark,ivory,ink,brass,stone,leaves,rand,pick,V,TAU,sin,cos,clamp,mix,step,tick,lamp,glow,light,hot,moving,glass} from './kit.js'
import {roof} from './sod.js'
import {teacup} from './tea.js'
import {eastWindow} from './studio-glass.js'
import {studioSite,studioFootings} from './approach.js'
import {wayfinder} from './shop.js'
import {market} from './market.js'
import {hush} from './quiet.js'
import {observatory} from './observatory.js'
import {writingDesk,starScreen} from './starwork.js'
import {studioFrame,chair,keyboard} from './studio.js'
import {mink} from './folk.js'
import {H} from './terrain.js'
import {skyEvents} from './life.js'
import {birdRaidState} from './skim.js'
export function fence(p,pts,h=.4){
 pts.forEach(([x,y,z],i)=>{
  rod(p,wood,[x,y-.141,z],[x,y+h,z],.055,.048)
  cone(p,grain,x,y+h,z,.047,.055,.047)
  if(i)for(let f of [.25,.81]){
   let [a,b,c]=pts[i-1]
   rod(p,f>.5?grain:wood,[a,b+f*h,c],[x,y+f*h,z],.029)
  }
 })
}
function planks(g,x,y,z,w,d,n,post=false){
 for(let i=0;i<n;i++){
  let a=x+w*((i+.5)/n-.5)
  box(g,pick([wood,0xbe7743,grain,0xa56232]),a,y,z,w/n-.009,.08,d)
  for(let j of [-1,1])ball(g,bark,a,y+.039,z+j*(d/2-.068),.014)
 }
 if(post)for(let i of [-1,1])for(let j of [-1,1])
  rod(g,bark,[x+i*(w/2-.103),y-1.22,z+j*(d/2-.097)],[x+i*(w/2-.103),y,z+j*(d/2-.097)],.083)
}
export {planks}
function rune(g,x,y,z,r){
 for(let j=0;j<8;j++){
  let a=j*TAU/8
  rod(g,ivory,[x+.16*r*sin(a),y+.16*r*cos(a),z],[x+.71*r*sin(a),y+.71*r*cos(a),z],r*.064)
  ball(g,ivory,x+r*.93*sin(a),y+r*.93*cos(a),z,r*.082)
 }
}
function code(g,x,y,z,r,c){
 let p=G(g,x,y,z,0,r)
 for(let j of [-1,1])for(let k of [-1,1])beam(p,c,[j*.98,0,0],[j*.52,k*.39,0],.119,.087)
 beam(p,c,[-.16,-.53,0],[.16,.53,0],.104,.083)
}
export function cottage(){
 const p=studioSite()
 studioFootings(p)
 // Tie the projecting edge to the slope without overhanging the path.
 box(p,bark,-.594,-.08,.723,1.316,.125,.166)
 for(let x of [-.732,-.309]){
  beam(p,wood,[x,-.09,.71],[x,-.89,.338],.113)
  ball(p,brass,x,-.082,.808,.026)
 }
 planks(p,0,0,0,2.58,1.64,14,false)
 for(let j of [-1,1]){
  beam(p,bark,[j*1.17,-.012,.701],[j*.876,-.448,.326],.126)
  beam(p,wood,[j*1.17,-.012,.701],[j*1.17,-.502,.701],.124)
 }
 for(let i=-6;i<=6;i++){
  let h=2.18-.126*Math.abs(i)
  box(p,pick([0x774128,0x67371d,0x834726]),i*.188,h/2,-.69,.184,h,.086)
 }
 for(let j of [-1,1]){
  for(let i=0;i<10;i++){
   const y=.109+.136*i,c=i%2?wood:0x824827
   if(j===1&&i>=3&&i<7){
    for(const [a,b] of [[-.715,-.204],[.354,.531]])box(p,c,j*1.156,y,(a+b)*.5,.079,.13,b-a)
   }else box(p,c,j*1.156,y,-.092,.079,.13,1.246)
  }
  for(let z of [-.724,.695])rod(p,bark,[j*1.19,0,z],[j*1.19,1.49,z],.092)
 }
 roof(p)
 district(110200675,()=>furnish(p))
}
function furnish(p){
 box(p,wood,0,1.649,.592,1.925,.077,.103)
 rod(p,bark,[-1.019,1.514,.803],[-1.019,1.199,.803],.013);lamp(p,-1.019,1.061,.803)
 lamp(p,.407,1.828,.733,.8);light(p,-.72,1.06,.83,.75,1.9)
 for(let k=0;k<2;k++){
  box(p,grain,.765,.695+.42*k,-.52,.683,.056,.29)
  for(let i=0;i<5;i++){
   let h=rand(.16,.34)
   box(p,pick([wood,ivory,0xb74c27,0x62733b]),.52+i*.117,.73+.42*k+h/2,-.519,.092,h,.19)
  }
 }
 writingDesk(p)
 const draw=starScreen(p)
 rune(p,-.489,1.829,.763,.118)
 teacup(p)
 eastWindow(p)
 const frame=studioFrame(p)
 chair(frame);keyboard(frame)
 mink(frame,0,0,0,0,1,'artist')
 const s=hot(p,0,.91,.43,1.12,'Artist’s studio','Between ComfyUI runs, Astrid catches Melih’s latest video in banodoco.',draw)
 s.zoom=2.079
}
import {windmill} from './windmill.js'
import {district} from './kit.js'
export function front(){
 district(1850040866,()=>windmill(fence))
 district(4149252876,cottage)
 district(4080763871,villagers)
}
function villagers(){
 market(mink,planks)
 wayfinder(code)
 const traveler=mink(world,0,0,0,0,1.052,'walker')
 hot(traveler,0,.519,0,.49,'Traveler','Astrid has walked this stretch twice. One trail is still missing from the map.')
 teaPicnic(traveler)
 let crag=G(world,-3.692,2.859,1.606,-.55)
 cone(crag,0x81705e,0,-.648,0,.45,.525,1.247,9)
 for(let i=0;i<9;i++){
  let a=TAU*i/9,x=sin(a)*.415,z=cos(a)*.409,h=rand(.417,.619)
  rock(crag,pick(stone),x,-h-.067,z,rand(.22,.31),h,rand(.234,.36))
  rock(crag,pick(leaves),1.29*x,-.074,1.29*z,.15,.062,.113)
 }
 cone(crag,0x9f8869,0,-.063,0,.582,.543,.154,9)
 cone(crag,0x99a135,0,.014,0,.549,.582,.045,9)
 redPanda(crag,0,.0365,-.032,0,1.22)
 hot(world,-3.692,3.385,1.606,.602,'Red Panda','Sitting cross-legged on the mossy crag, savouring every lick of a double-scoop cone.',hush(crag))
 let l=G(world,-1.358,3.406,-.018,-1.104)
 observatory(l,mink)
 hot(l,0,.748,.144,.653,'Stargazer','The stargazer just made a wish. Did you see the shooting star?',()=>skyEvents.shoot=true)
}
function teaPicnic(traveler){
 // Pip & Milo's Tea Picnic on an extended grassy overlook terrace clear of villageRoad.
 const ledge=G(world,1.812,-1.063,5.657)
 ledge.name='tea-picnic'
 district(221904,()=>{
  // Original verge apron bridging smoothly from trails.js's stone shelf onto the extended terrace.
  const apron=rock(ledge,0x88684a,0,-.26,-.04,.64,.18,.44)
  apron.rotation.x=0;apron.rotation.z=0

  // Terrace frame shifted outward (+X/+Z away from villageRoad) and aligned parallel to the road tangent.
  const terrace=G(ledge,.18,0,.46,.34)
  terrace.name='picnic-terrace'

  // Elliptical grassy overlook cap (flat top at y=0) + rich earth lip tucked into the cliff rim behind.
  const earthLip=cone(terrace,0x8f7256,.02,-.095,-.06,.89,.82,.11,18)
  earthLip.scale.z=.69
  const turf=cone(terrace,0x768538,.02,-.022,-.05,.86,.90,.044,18)
  turf.scale.z=.68

  // Flat-crowned bedrock belly sealing the full terrace underside cleanly with zero poke-through.
  const belly=rock(terrace,0x88684a,.02,-.28,-.10,.84,.18,.52)
  belly.rotation.x=0;belly.rotation.z=0

  // Sculpted battered mossy stone retaining crag & diagonal cliff ribs anchoring solidly into the island wall.
  const stoneCols=[0x7d6b5b,0x897165,0x75655e,0x8f7864,0x6e5f55]
  rod(terrace,stoneCols[0],[.02,-.48,-.06],[.02,-1.68,-1.18],.52,.36,10)
  rod(terrace,stoneCols[2],[-.44,-.40,-.10],[-.32,-1.48,-1.10],.30,.22,8)
  rod(terrace,stoneCols[3],[.46,-.40,-.10],[.34,-1.50,-1.10],.30,.22,8)
  // Interlocking weathered retaining stones curving around the outer overlook lip and tapering downward.
  for(let i=0;i<7;i++){
   const a=-1.28+2.56*i/6
   const rx=.02+.70*sin(a),rz=-.04+.46*cos(a)
   const h=rand(.20,.26)
   rock(terrace,pick(stoneCols),rx,-.32-h*.35,rz,rand(.20,.27),h,rand(.18,.25))
   if(i%2===0){
    rock(terrace,pick(stoneCols),rx*.72,-.62,rz*.58-.28,rand(.22,.28),rand(.26,.34),rand(.22,.28))
    rock(terrace,pick(leaves),rx*.96,-.165,rz*.96,.13,.042,.10)
   }
  }
  // Lower stone footing boulders wedging the tapered crag deep into the inward-curving cliff wall.
  for(const [fx,fy,fz,fw,fh,fd] of [
   [0,-.92,-.76,.46,.32,.40],
   [-.36,-.84,-.74,.28,.28,.32],
   [.38,-.86,-.74,.28,.28,.32],
   [0,-1.36,-1.02,.42,.30,.38],
  ]){
   rock(terrace,pick(stoneCols),fx,fy,fz,fw,fh,fd)
  }

  // Lush grass cushions framing the outer terrace edge (well clear of the blanket and tails).
  for(const [ox,oz,r] of [
   [-.78,.12,.12],[-.66,.38,.12],[-.28,.48,.11],[.18,.50,.12],
   [.58,.40,.11],[.80,.20,.12],[.82,-.14,.11],[-.76,-.24,.10],
  ]){
   rock(terrace,pick([0x7c8c3d,0x6a7830,0x889644]),ox,-.016,oz,r,.040,r*.9)
  }

  // Crisp red-and-cream checkered picnic blanket (8x6 tiled boxes).
  const blanket=G(terrace,0,.008,0)
  blanket.name='picnic-blanket'
  const cols=8,rows=6,bw=.96,bd=.70,cw=bw/cols,cd=bd/rows
  for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
   const red=(r+c)%2===0
   const x=(c-(cols-1)*.5)*cw,z=(r-(rows-1)*.5)*cd
   box(blanket,red?0xb93c2e:0xf6ead2,x,.007,z,cw-.002,.014,cd-.002)
  }
  // Thin crimson woven border fringe along both short sides.
  for(const s of [-1,1])for(let r=0;r<rows;r++){
   const z=(r-(rows-1)*.5)*cd
   rod(blanket,0xa83226,[s*(bw*.5),0.008,z],[s*(bw*.5+.038),-0.008,z],.007,.005,6)
  }

  // Turquoise teapot (0x4e8f97) that gently tips on a slow pouring cycle with 3 steam puffs.
  const tray=G(blanket,0,.018,.10)
  cone(tray,0xf6ead2,0,.006,0,.115,.102,.012,16)
  const pot=G(tray,0,.014,0)
  pot.name='picnic-teapot'
  cone(pot,0x3c767d,0,.010,0,.048,.040,.020,16)
  ball(pot,0x4e8f97,0,.056,0,.066,.052,.066)
  cone(pot,0x4e8f97,0,.095,0,.038,.046,.018,16)
  ball(pot,0x5ba3ab,0,.108,0,.034,.016,.034)
  ball(pot,brass,0,.126,0,.012,.012,.012)
  // Curved side handle & pouring spout facing Pip's left teacup.
  const handle=ring(pot,0x4e8f97,.074,.058,0,.034,.0085)
  handle.rotation.z=.22
  rod(pot,0x4e8f97,[-.052,.054,0],[-.106,.094,0],.016,.009,10)
  ball(pot,0xf6ead2,-.107,.095,0,.010,.008,.010)
  // 3 soft rising steam puffs above the spout.
  const puffGeo=new T.SphereGeometry(.016,10,8)
  const puffs=[0,1,2].map(i=>{
   const mat=new T.MeshBasicMaterial({color:0xfff6e8,transparent:true,opacity:0,depthWrite:false})
   const s=new T.Mesh(puffGeo,mat)
   s.name='teapot-steam-'+i
   s.userData.live=true
   tray.add(s)
   return {s,mat}
  })
  moving(pot,t=>{
   const cy=(t*.19)%1
   const pour=Math.pow(Math.max(0,sin(cy*TAU)),2)*Math.max(0,Math.sign(sin(cy*TAU)))
   pot.position.y=.014+.042*pour
   pot.rotation.z=.46*pour
   for(let i=0;i<puffs.length;i++){
    const p=(t*.42+i/3)%1
    const {s,mat}=puffs[i]
    s.position.set(-.108-.028*p+.012*sin(t*2.4+i*2.1),.11+.042*pour+.14*p,.014*cos(t*1.9+i*1.7))
    const sc=.55+p*1.15
    s.scale.setScalar(sc)
    mat.opacity=.46*sin(p*Math.PI)
   }
  })

  // Two tiny ceramic teacups flanking the teapot.
  for(const [cx,cz,col] of [[-.155,.135,0xdc6d48],[.155,.125,0x6ca29d]]){
   const cup=G(blanket,cx,.018,cz)
   cup.name='picnic-teacup'
   cone(cup,0xf6ead2,0,.005,0,.040,.032,.010,14)
   cone(cup,col,0,.028,0,.028,.022,.038,14)
   cone(cup,0x4e2618,0,.047,0,.024,.024,.004,14)
   ring(cup,0xf6ead2,cx<0?-.031:.031,.028,0,.014,.004)
  }

 // Shortbread biscuit plate resting between the two teacups.
 const plate=G(blanket,0,.018,.275)
 cone(plate,0xf6ead2,0,.005,0,.048,.038,.010,14)
 for(const [bx,bz,br] of [[-.016,.004,.2],[.018,-.008,-.35]]){
  const bisc=box(plate,0xdfae62,bx,.015,bz,.028,.010,.022)
  bisc.rotation.y=br
 }

 // Two seated orange Astrid minks: folk.js auto-styles Pip (teal bandana/scarf) and Milo (straw sunhat & sage vest).
 mink(blanket,-.30,.016,-.02,1.48,.66,'spectator',traveler,'orange')
 mink(blanket,.30,.016,-.04,-1.28,.66,'spectator',traveler,'orange')
 hot(terrace,0,.32,0,.68,'Pip & Milo’s Tea Picnic','Pip and Milo share a pot of warm turquoise tea and butter biscuits by the water’s edge.')
})
}
function redPanda(parent,x,y,z,yaw=0,scale=1){
 return district(408076999,()=>{
  const p=G(parent,x,y,z,yaw,scale)
  p.name='red-panda'
  const russet=0xb84624,tear=0x8c3018,ochre=0xe3b888,dark=0x261d1a,cream=0xfaf6ee,eyeCol=0x16100e
  const waffle=0xd8a15d,waffleRim=0xc28640,vanilla=0xfff5e0,strawberry=0xf5a6bd,drizzle=0x4a2618,cherry=0xd92b3a,tongueCol=0xe87a8c
  const phase=rand(0,TAU)

  // Grounded seated pelvis & cozy haunches nestled cleanly on y=0 mossy stone top.
  ball(p,dark,0,.104,-.024,.174,.104,.160)
  ball(p,russet,0,.140,-.056,.188,.136,.164)
  for(const j of [-1,1])ball(p,russet,j*.136,.134,-.028,.096,.092,.102)

  // Authentic dark brownish-black crossed legs (tailor-style: right tucked inner, left crossed in front).
  const rHip=[-.122,.104,.014],rKnee=[-.216,.060,.116],rAnk=[.038,.044,.198]
  rod(p,dark,rHip,rKnee,.072,.058,12)
  ball(p,dark,...rKnee,.058)
  rod(p,dark,rKnee,rAnk,.056,.044,12)
  const rPaw=ball(p,dark,.080,.038,.208,.048,.037,.058)
  rPaw.rotation.y=.52
  for(let k=-1;k<=1;k++)ball(p,dark,.116+.011*k,.030,.226-.013*k,.016,.014,.017)

  const lHip=[.122,.104,.014],lKnee=[.218,.062,.138],lAnk=[-.046,.048,.260]
  rod(p,dark,lHip,lKnee,.072,.058,12)
  ball(p,dark,...lKnee,.058)
  rod(p,dark,lKnee,lAnk,.056,.044,12)
  const lPaw=ball(p,dark,-.090,.039,.266,.048,.037,.058)
  lPaw.rotation.y=-.58
  for(let k=-1;k<=1;k++)ball(p,dark,-.124+.011*k,.031,.282+.013*k,.016,.014,.017)

  // Lush plush ringed tail curving gracefully around his left (+x) side cleanly onto the mossy crag.
  const tail=G(p,0,.086,-.115)
  tail.name='red-panda-tail'
  tail.userData.live=true
  const tPts=[
   [0,0,0],[.095,-.002,-.090],[.205,-.004,-.105],[.296,-.006,-.048],
   [.342,-.008,.050],[.348,-.008,.156],[.330,-.008,.256],[.282,-.006,.334],[.212,-.003,.384]
  ]
  const tRad=[.068,.076,.080,.080,.078,.074,.068,.060,.052]
  for(let i=0;i<8;i++){
   const col=i%2===0?russet:ochre
   rod(tail,col,tPts[i],tPts[i+1],tRad[i],tRad[i+1],12)
   ball(tail,col,...tPts[i],tRad[i]*1.02)
  }
  // Dark espresso rounded tail tip finishing the 8 alternating rust & creamy-ochre rings.
  const tTip=[.158,.002,.404]
  rod(tail,dark,tPts[8],tTip,.052,.032,12)
  ball(tail,dark,...tPts[8],.053)
  ball(tail,dark,...tTip,.038)

  // Plump seated torso: rich chestnut-red back & shoulders over dark brownish-black chest & belly.
  const body=G(p,0,.145,-.018)
  body.name='red-panda-body'
  body.userData.live=true
  ball(body,russet,0,.105,-.034,.194,.182,.174)
  rod(body,russet,[0,.085,-.030],[0,.288,-.010],.182,.146,16)
  ball(body,russet,0,.276,-.014,.166,.108,.148)
  rod(body,russet,[0,.318,-.005],[0,.398,.016],.112,.094,14)
  // Authentic dark brownish-black chest, belly & throat.
  ball(body,dark,0,.096,.070,.146,.152,.110)
  rod(body,dark,[0,.126,.060],[0,.322,.050],.132,.096,14)
  ball(body,dark,0,.334,.056,.086,.062,.068)

 // Left dark arm resting cozily on his crossed left knee (live for playful shoo/bat swipes!).
 const leftArm=G(body,.152,.262,.012)
 leftArm.name='red-panda-left-arm'
 leftArm.userData.live=true
 leftArm.rotation.order='YXZ'
 const lEl=[.070,-.128,.072],lHd=[.038,-.278,.142]
 rod(leftArm,dark,[0,0,0],lEl,.062,.052,12)
 ball(leftArm,dark,...lEl,.053)
 rod(leftArm,dark,lEl,lHd,.051,.040,12)
 ball(leftArm,dark,.034,-.282,.152,.046,.035,.052)
 for(let k=-1;k<=1;k++)ball(leftArm,dark,.034+.017*k,-.290,.192,.014,.012,.015)
  // Right dark arm holding a crisp golden waffle cone with a generous double scoop of ice cream.
  const rightArm=G(body,-.152,.262,.016)
  rightArm.name='red-panda-right-arm'
  rightArm.userData.live=true
  const rEl=[-.054,-.114,.084],rHd=[.014,-.066,.250]
  rod(rightArm,dark,[0,0,0],rEl,.062,.052,12)
  ball(rightArm,dark,...rEl,.053)
  rod(rightArm,dark,rEl,rHd,.051,.040,12)
  ball(rightArm,dark,.018,-.062,.258,.046,.040,.046)
  // Curled dark fingers hugging the waffle cone securely.
  for(let k=0;k<3;k++)ball(rightArm,dark,.044,-.044-.018*k,.280,.014,.013,.017)

  const coneGrp=G(rightArm,.022,-.064,.264)
  coneGrp.name='red-panda-ice-cream'
  coneGrp.rotation.set(.06,0,-.10)
  // Crisp golden waffle cone with toasted rim & subtle waffle band ribs.
  cone(coneGrp,waffle,0,.032,0,.054,.009,.156,14)
  const cRim=ring(coneGrp,waffleRim,0,.106,0,.053,.008)
  cRim.rotation.x=Math.PI/2
  for(const [ry,rr] of [[.080,.045],[.054,.037],[.028,.029]]){
   const band=ring(coneGrp,waffleRim,0,ry,0,rr,.004)
   band.rotation.x=Math.PI/2
  }
  // Generous bottom scoop: creamy vanilla with scalloped ice-cream rim puffs.
  ball(coneGrp,vanilla,0,.138,0,.062,.056,.062)
  for(let i=0;i<8;i++){
   const a=i*TAU/8
   ball(coneGrp,vanilla,.050*cos(a),.110,.050*sin(a),.019,.015,.019)
  }
  // Generous top scoop: pastel strawberry-pink with scalloped rim, chocolate drizzle & cherry dot.
  ball(coneGrp,strawberry,.005,.202,-.003,.054,.050,.054)
  for(let i=0;i<7;i++){
   const a=i*TAU/7+.22
   ball(coneGrp,strawberry,.005+.042*cos(a),.176,-.003+.042*sin(a),.016,.013,.016)
  }
  for(let i=0;i<3;i++){
   const a=i*TAU/3+.45
   rod(coneGrp,drizzle,[.005+.014*cos(a),.244,-.003+.014*sin(a)],[.005+.046*cos(a+.24),.206,-.003+.046*sin(a+.24)],.0065,.005,6)
   ball(coneGrp,drizzle,.005+.048*cos(a+.26),.199,-.003+.048*sin(a+.26),.0075)
  }
  ball(coneGrp,cherry,.005,.254,-.003,.017,.015,.017)
  rod(coneGrp,drizzle,[.005,.266,-.003],[.015,.282,-.007],.003,.002,5)

  // Broad, soft rounded chestnut-red head with authentic red panda markings.
  const head=G(body,0,.432,.026)
  head.name='red-panda-head'
  head.userData.live=true
  ball(head,russet,0,.045,-.018,.186,.162,.164)
  ball(head,russet,0,.078,.036,.148,.122,.124)
  ball(head,russet,0,.022,.112,.086,.068,.092)
  for(const j of [-1,1])ball(head,russet,j*.138,.016,.018,.096,.092,.094)

  // Crisp white cheek ruffs flaring gently at the sides of the lower face.
  for(const j of [-1,1]){
   const ck=ball(head,cream,j*.132,-.026,.078,.096,.072,.082)
   ck.rotation.set(0,j*.34,j*.22)
   const ck2=ball(head,cream,j*.172,-.036,.038,.068,.054,.066)
   ck2.rotation.z=j*.28
  }

  // Short cute tapered white muzzle, puffy whisker pads, white chin & neat black button nose.
  ball(head,cream,0,-.018,.146,.086,.062,.084)
  for(const j of [-1,1])ball(head,cream,j*.036,-.026,.186,.044,.036,.044)
  ball(head,cream,0,-.062,.124,.074,.046,.078)
  ball(head,eyeCol,0,-.004,.220,.037,.026,.027).name='red-panda-nose'
  // Subtle warm dark mouth line beneath the whisker pads.
  for(const j of [-1,1])rod(head,dark,[0,-.038,.208],[j*.034,-.044,.198],.006,.005,6)

  // Cute little pink tongue peeking gently during each ice-cream lick.
  const tongue=G(head,0,-.046,.196)
  tongue.name='red-panda-tongue'
  tongue.userData.live=true
  const tMesh=ball(tongue,tongueCol,0,-.004,.024,.018,.011,.028)
  tMesh.rotation.x=.32
  tongue.scale.setScalar(.001)

  // Bright white brow spots & unmistakable vertical reddish-brown tear stripes curving toward the mouth.
  for(const j of [-1,1]){
   const brow=ball(head,cream,j*.072,.098,.128,.038,.024,.024)
   brow.rotation.set(0,j*.32,-j*.26)
   ball(head,tear,j*.092,-.006,.154,.022,.024,.018)
   rod(head,tear,[j*.086,.018,.148],[j*.098,-.032,.156],.022,.024,10)
   rod(head,tear,[j*.098,-.032,.156],[j*.078,-.076,.138],.023,.017,10)
  }

  // Warm dark glossy round eyes with crisp white catchlights & cozy blink.
  const eyes=G(head,0,.044,.142)
  eyes.name='red-panda-eyes'
  eyes.userData.live=true
  for(const j of [-1,1]){
   ball(eyes,eyeCol,j*.088,0,0,.030,.033,.026)
   ball(eyes,0xffffff,j*.080,.011,.021,.010)
   ball(eyes,0xffffff,j*.096,-.008,.019,.0055)
  }

  // White rounded upright ears with russet backs & fluffy white inner tufts (wiggling happily on licks!).
  const ears=[]
  for(const j of [-1,1]){
   const ear=G(head,j*.124,.142,-.014)
   ear.name=j<0?'red-panda-ear-right':'red-panda-ear-left'
   ear.userData.live=true
   ear.rotation.set(.06,j*.24,-j*.38)
   ball(ear,cream,0,.048,0,.068,.076,.038)
   ball(ear,cream,0,.094,0,.044,.040,.028)
   ball(ear,russet,0,.046,-.016,.056,.064,.030)
   ball(ear,russet,0,.084,-.014,.038,.034,.022)
   ball(ear,dark,0,.046,.021,.040,.046,.016)
   ball(ear,cream,-j*.010,.026,.028,.038,.026,.018)
   ears.push({ear,j})
  }

  // Organic ~7.5s ice-cream eating loop: admire view -> lift cone -> 3 gentle licks -> lower happily.
 moving(body,t=>{
  const raid=birdRaidState(t)
  const alert=raid.alert,protect=raid.protect,swat=raid.swat,swatWave=raid.swatWave
  const cy=((t+phase)%.75e1)/7.5
  const lift=step(.34,.47,cy)*step(.86,.73,cy)
  const uLick=clamp((cy-.48)/.25)
  const lickGate=step(.47,.50,cy)*step(.75,.71,cy)
  const lick=Math.pow(.5-.5*cos(uLick*3*TAU),1.35)*lickGate*(1-alert)

  // Gentle contented breathing, cozy lean-in on licks, and defensive lean/twist during bird raids.
  body.rotation.x=.024*sin(t*2.05+phase)+.038*lift*(1-protect)-.072*protect
  body.rotation.y=-.11*protect+.085*swat*swatWave
  body.scale.y=1+.016*cos(t*2.05+phase)

  // Right arm holds cone, lifts for licks, or pulls protectively back toward his right chest when raided.
  const idleSway=.022*sin(t*1.65+phase)
  const rRx=mix(.48,.20,lift)+.028*lick+idleSway
  const rRy=mix(-.22,.24,lift)+.02*sin(t*1.2+phase)*(1-lift)
  const rRz=mix(-.06,.04,lift)
  rightArm.rotation.x=mix(rRx,.18,protect)
  rightArm.rotation.y=mix(rRy,-.58,protect)
  rightArm.rotation.z=mix(rRz,.14,protect)

  // Left dark paw lifts into guard and executes two crisp playful shoo/bat swipes at t=15.2..15.6s!
  const raise=raid.active?step(14.10,14.68,raid.phase)*step(16.35,15.72,raid.phase):0
  leftArm.rotation.x=-.92*raise-.24*swat*(.5+.5*swatWave)
  leftArm.rotation.y=-.16*raise+.44*swat*swatWave
  leftArm.rotation.z=.12*raise+.22*swat*swatWave

  // Head admires view, scoops on licks, or tracks the cheeky blue bird smoothly across its raid.
  const gaze=.16*sin(t*.72+phase)
  const trackYaw=raid.active?mix(.48,.07,step(12.6,13.95,raid.phase)*step(16.5,15.35,raid.phase))-.06*raid.peck:0
  const trackPitch=raid.active?mix(-.14,.06,step(13.2,14.1,raid.phase)*step(16.1,15.25,raid.phase))+.04*swat:0
  head.rotation.y=mix(mix(gaze,-.14,lift),trackYaw,alert)
  head.rotation.x=mix(mix(.03+.03*sin(t*1.4+phase),.16,lift)+.048*lick,trackPitch,alert)
  head.rotation.z=(.042*sin(uLick*3*TAU)*lickGate+.02*cos(t*.9+phase)*(1-lift))*(1-alert)-.09*protect+.06*swat*swatWave
  // Cute tongue peeks out smoothly on each lick and tucks cleanly away at rest or during raid.
  tongue.scale.setScalar(.001+.999*lick)
  tongue.rotation.x=-.26*lick

  // Periodic natural blink, blissful eyes on licks, and widened surprised eyes when the bird hovers in!
  const bPer=4.18,bCy=(t+phase*.63)%bPer
  const natBlink=step(0,.055,bCy)*step(.165,.085,bCy)
  const bliss=step(.50,.57,cy)*step(.73,.66,cy)*.86*(1-alert)
  const wide=raid.active?step(13.5,14.05,raid.phase)*step(16.15,15.65,raid.phase):0
  const blink=Math.max(natBlink,bliss)
  eyes.scale.y=(1-.92*blink)*(1+.14*wide*(1-blink))
  eyes.scale.x=1+.08*wide
  eyes.position.z=.142-.004*blink

  // Joyful ear wiggle on licks, flattening indignantly back/outward when defending his ice cream!
  for(const {ear,j} of ears){
   ear.rotation.z=-j*(.38-.10*lick-.02*sin(t*1.8+phase)+.26*protect+.08*swat)
   ear.rotation.x=.06+.05*lick-.24*protect
  }

  // Lush ringed tail gently sways with extra happy wag while eating and brisk indignant flick during raid.
  tail.rotation.y=(.042+.028*lift)*sin(t*2.2+phase)+.055*alert*sin(t*7.2+phase)
  tail.rotation.z=.010*sin(t*1.1+phase)
 })
  return p
 })
}