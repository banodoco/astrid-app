import {G,box,ball,rod,cone,ring,bark,ivory,ink,brass,rand,TAU,sin,cos,step,moving} from './kit.js'

import {stillness} from './quiet.js'
import {greeting} from './wayside.js'
import {camper,camperPalette} from './campers.js'
import {waterGarden} from './watering.js'
import {anglerRig} from './fishing.js'
import {apron,workArm} from './market.js'
import {guideArm,neckerchief,pitch} from './observatory.js'
import {studio} from './listening.js'
import {artistLook} from './starwork.js'
import {artistTail,artistLimb,headphones} from './studio.js'
import {walkRoad,travelPack,trailMap} from './hike.js'
// Wave 2 rig contract: unscaled local units, +z forward. Mirror positive x
// with the limb side (-1 or 1). Read these bindings inside builders only:
// folk imports its attachment modules, which also import these anchors.
export const MINK_BONES={
 // Body-local joints. Add bodyYStand/bodyYSit for root-mounted props.
 shoulder:{x:.132,y:.305,z:.008},elbow:{x:.198,y:.158,z:.102},hand:{x:.118,y:.215,z:.245},
 neck:{x:0,y:.372,z:.012},headY:.548,headZ:.048,tailRoot:{x:0,y:-.006,z:-.112},
 chestZ:.172,torsoRadius:.168,bodyYStand:.245,bodyYSit:.15,
 // Head-local; snoutTip is the nose center (keep nose directly under head).
 ear:{x:.136,y:.116,z:-.036},eye:{x:.096,y:.046,z:.142},snoutTip:{x:0,y:-.004,z:.318},
 // Root-local standing legs. Studio seat height is in room coordinates.
 hip:{x:.104,y:.265,z:-.006},knee:{x:.112,y:.162,z:.048},foot:{x:.114,y:.058,z:.006},seatY:.345
}
// Every mink uses Astrid's signature warm orange fur (#F26B21 + cream belly + dark coffee tail tip).
// Legacy palette keys ('cream', 'elder', 'artist') map cleanly to warm orange fur with distinct outfits.
export const MINK_PALETTES={
 orange:{coat:0xf26b21,belly:0xffedca,paw:0x412422,tailTip:0x412422},
 cream:{coat:0xeb6820,belly:0xffedca,paw:0x412422,tailTip:0x412422},
 elder:{coat:0xe8651f,belly:0xffedca,paw:0x412422,tailTip:0x412422},
 artist:{coat:0xf26b21,belly:0xffedca,paw:0x412422,tailTip:0x412422}
}
function builderOutfit(body,head){
 const slate=0x3e526b,trim=0x566f8e,leather=0x6f3825,B=MINK_BONES
 // Tailored slate-indigo work vest & front apron with pocket and brass rivets.
 rod(body,slate,[0,.052,-.014],[0,.296,.008],.176,.148,16)
 cone(body,trim,0,.048,-.014,.178,.182,.024,16)
 ball(body,slate,0,.134,B.chestZ-.096,.178,.186,.124)
 for(const j of [-1,1]){
  rod(body,leather,[.117*j,B.neck.y,B.chestZ-.101],[.1*j,.24,B.chestZ-.016],.018)
  ball(body,brass,.1*j,.238,B.chestZ-.008,.017)
 }
 box(body,slate,0,.116,B.chestZ+.018,.198,.096,.034)
 box(body,trim,0,.16,B.chestZ+.035,.204,.016,.012)
 // Tiny brass caliper tucked neatly in the builder's apron pocket.
 rod(body,brass,[.052,.132,B.chestZ+.028],[.068,.208,B.chestZ+.032],.008,.006,6)
 const {eye}=B,specs=G(head)
 specs.name='builder-spectacles'
 for(const j of [-1,1]){
  const lens=ring(specs,brass,j*(eye.x+.008),eye.y,eye.z+.018,.037,.0055)
  lens.rotation.y=j*.38
  rod(specs,brass,[j*(eye.x+.04),eye.y+.003,eye.z+.002],[j*.144,eye.y+.024,-.014],.0045,.0045,6)
 }
 rod(specs,brass,[-.068,eye.y+.007,eye.z+.03],[0,eye.y+.014,eye.z+.038],.0045,.0045,6)
 rod(specs,brass,[0,eye.y+.014,eye.z+.038],[.068,eye.y+.007,eye.z+.03],.0045,.0045,6)
}
function pupilNeckerchief(body){
 const ochre=0xd99d3b,rib=0xb87e24,B=MINK_BONES
 cone(body,ochre,0,B.neck.y-.008,0,.144,.178,.066,16)
 cone(body,rib,0,B.neck.y-.034,0,.174,.182,.018,16)
 const roll=ring(body,ochre,0,B.neck.y+.014,.004,.138,.024)
 roll.rotation.x=Math.PI/2
 ball(body,ochre,0,B.neck.y-.028,.148,.038,.032,.03)
 for(const j of [-1,1]){
  rod(body,ochre,[j*.014,B.neck.y-.036,.152],[j*.058,B.neck.y-.112,.166],.024,.014,8)
 }
}
function artistCardigan(body){
 const oatmeal=0xebe0cb,rib=0xd9cbb3,button=0x6f3e26,B=MINK_BONES
 // Cozy oatmeal knit cardigan wrapping the torso cleanly while showing orange neck & cream throat.
 rod(body,oatmeal,[0,.048,-.010],[0,.308,.012],.180,.152,16)
 ball(body,oatmeal,0,.145,.068,.132,.158,.102)
 ball(body,oatmeal,0,.282,.006,.156,.098,.142)
 cone(body,rib,0,.042,-.010,.181,.187,.034,16)
 // Soft rolled shawl collar framing the cream throat.
 cone(body,rib,0,B.neck.y-.012,-.012,.130,.168,.082,16)
 const collar=ring(body,oatmeal,0,B.neck.y+.016,-.008,.134,.028)
 collar.rotation.x=Math.PI/2
 // Front cardigan placket & tiny walnut buttons.
 box(body,rib,0,.185,.152,.044,.225,.038)
 for(let k=0;k<3;k++)ball(body,button,0,.255-k*.062,.174,.012)
}
function walkerVest(body){
 const sage=0x5b7656,trim=0x465d43,ochre=0xd49638,B=MINK_BONES
 // Sage explorer tunic/vest tailored cleanly beneath the leather satchel straps.
 rod(body,sage,[0,.052,-.014],[0,.302,.008],.174,.145,16)
 ball(body,sage,0,.140,.068,.128,.146,.098)
 cone(body,trim,0,.046,-.014,.175,.179,.024,16)
 for(const j of [-1,1]){
  rod(body,trim,[j*.058,.318,.108],[j*.032,.145,.162],.018,.014,8)
 }
 for(let k=0;k<2;k++)ball(body,brass,0,.165-k*.055,.169,.011)
 box(body,trim,-.072,.215,.134,.054,.056,.024)
 // Warm explorer neckerchief tucked at the collar.
 cone(body,ochre,0,B.neck.y-.006,.004,.138,.168,.056,16)
}
function spectatorOutfit(body,head,style){
 const B=MINK_BONES
 if(style==='milo'){
  // Milo: cozy sage knit vest + woven straw sunhat (keeping orange head & ears adorable).
  const sage=0x637d5e,rib=0x4a6146,straw=0xe6be68,ribbon=0x5b7556
  rod(body,sage,[0,.048,-.012],[0,.305,.010],.178,.150,16)
  ball(body,sage,0,.142,.068,.130,.150,.100)
  cone(body,rib,0,.044,-.012,.180,.186,.028,16)
  // Sage ribbed collar neatly overlapping wayside's collar band.
  cone(body,sage,0,B.neck.y-.012,0,.194,.212,.068,16)
  cone(body,rib,0,B.neck.y-.038,0,.212,.218,.028,16)
  for(let k=0;k<2;k++)ball(body,0x825132,0,.205-k*.062,.170,.012)
  // Jaunty woven straw sunhat perched on the crown.
  const hat=G(head,0,.156,-.026)
  hat.name='milo-sunhat'
  hat.rotation.x=-.18
  cone(hat,straw,0,0,0,.195,.325,.038,18)
  cone(hat,straw,0,.068,0,.118,.182,.118,16)
  cone(hat,ribbon,0,.028,0,.182,.188,.032,16)
  ball(hat,0xd46238,.165,.028,.072,.022)
 }else{
  // Pip: crisp folded teal bandana bib & rear knot accenting wayside's teal collar.
  const teal=0x2f8580,stitch=0xefe0c6
  const bib=G(body,0,B.neck.y-.068,.158)
  bib.rotation.x=.14
  bib.scale.z=.38
  cone(bib,teal,0,0,0,.098,.012,.112,4)
  ball(body,stitch,0,B.neck.y-.038,.166,.016)
  ball(body,teal,0,B.neck.y-.016,-.148,.038)
  for(const j of [-1,1])rod(body,0x4aab93,[0,B.neck.y-.02,-.154],[j*.058,B.neck.y-.105,-.192],.02,.012,6)
 }
}
// Pass a palette key after traveler (null for jobs other than spectator); optional outfit overrides spectator/job trim.
export function mink(parent,x,y,z,r=0,s=1,job='maker',traveler=null,palette,outfit){
 const watcher=job==='spectator',camp=job==='camp',builder=job==='builder',maker=job==='maker'||builder,pupil=job==='pupil'
 const p=G(parent,x,y,z,r,s),old=job==='elder',fish=job==='angler',farm=job==='farmer',art=job==='artist',walk=job==='walker',look=job==='scout',sit=fish||art||old||pupil||camp||watcher
 p.name='mink-'+job
 const B=MINK_BONES,paletteKey=palette??(camp?camperPalette(x):old?'elder':art?'artist':'orange')
 const colors=MINK_PALETTES[paletteKey]??MINK_PALETTES.orange
 const {coat,belly,paw,tailTip}=colors,{shoulder,ear,eye,snoutTip,tailRoot}=B
 const specStyle=watcher?(outfit??(palette==='cream'||palette==='sunhat'||palette==='vest'?'milo':(palette==='bandana'?'pip':(x>0?'milo':'pip')))):null
 const coveredChest=farm||art||walk||builder||specStyle==='milo'
 const body=G(p,0,sit?B.bodyYSit:B.bodyYStand,0)
 const phase=rand(0,6.28),legs=[]
 if(!look)moving(body,t=>{body.rotation.x=.029*sin(t*2.1+phase);body.scale.y=1+.018*cos(phase+2.1*t)})
 // Sleek, supple elongated mustelid trunk with natural shoulder slope and slender neck.
 ball(body,coat,0,.038,-.032,.172,.152,.166)
 rod(body,coat,[0,.055,-.02],[0,.292,.008],.164,.134,14)
 ball(body,coat,0,.272,.004,.146,.094,.132)
 rod(body,coat,[0,.325,.006],[0,B.headY-.038,B.headZ-.014],.09,.074,12)
 // Continuous cream throat-to-belly wrap (covered lower torso when wearing overalls, cardigan, or vest).
 if(farm)ball(body,0x3e5273,0,.145,.064,.126,.15,.098)
 else if(!coveredChest)ball(body,belly,0,.145,.064,.114,.162,.088)
 if(!coveredChest)rod(body,belly,[0,.175,.058],[0,.368,.044],.096,.069,12)
 else rod(body,belly,[0,.255,.052],[0,.368,.044],.082,.069,12)
 rod(body,belly,[0,.355,.034],[0,B.headY-.054,B.headZ+.014],.071,.056,12)
 if(art)artistTail(p,colors)
 else{
  const tail=G(sit?p:body,tailRoot.x+(walk?.018:0),tailRoot.y+(sit?B.bodyYSit+.001:walk?-.028:0),tailRoot.z)
  tail.name=job+'-tail'
  const side=camp?(x<0?-1:1):builder?-1:1
  const q=maker?[[0,0,0],[0,-.045,-.12],[.032*side,-.105,-.225],[.095*side,-.135,-.285],[.175*side,-.132,-.265],[.248*side,-.105,-.205]]
             :farm?[[0,0,0],[-.036,-.075,-.095],[-.082,-.135,-.195],[-.135,-.155,-.275],[-.205,-.148,-.285],[-.272,-.122,-.235]]
             :walk?[[0,0,0],[.028,.025,-.115],[.052,.115,-.235],[.058,.205,-.345],[.042,.265,-.445],[.012,.295,-.525]]
             :watcher?[[0,0,0],[.042,-.025,-.135],[.098,-.055,-.235],[.185,-.072,-.345],[.285,-.155,-.415],[.375,-.255,-.435]]
             :camp?[[0,0,0],[side*.048,-.032,-.112],[side*.132,-.064,-.212],[side*.245,-.098,-.248],[side*.365,-.102,-.195],[side*.445,-.082,-.105]]
             :sit?[[0,0,0],[.065,-.038,-.135],[.158,-.072,-.245],[.275,-.078,-.325],[.402,-.064,-.315],[.498,-.036,-.245]]
             :[[0,0,0],[.065,-.068,-.185],[.155,-.118,-.365],[.275,-.105,-.515],[.365,-.048,-.605],[.425,.018,-.655]]
  for(let i=0;i<5;i++){
   const r0=.066-i*.009,r1=.057-i*.009,segCol=i>=3?tailTip:coat
   rod(tail,segCol,q[i],q[i+1],r0,r1,10)
   ball(tail,i>=4?tailTip:coat,...q[i],r0)
  }
  ball(tail,tailTip,...q[5],.021)
  moving(tail,t=>tail.rotation.y=(maker?.079:farm?.066:sit?.075:walk?.138:.23)*sin(t*2.5+phase))
 }
for(let j of [-1,1]){
 if(art){artistLimb(p,j,{coat:0xebe0cb,paw:coat});continue}
 const knee=[j*(old?.205:B.knee.x),sit?B.bodyYSit-.02:B.knee.y,sit?.185:B.knee.z]
 const foot=[j*(old?.078:B.foot.x),fish?-.14:B.foot.y,sit?.232:B.foot.z]
 const trousers=farm?0x364763:fish?0x434257:old?0x583224:coat
 if(walk){
   const thigh=G(p),kneeCap=G(p),shin=G(p),boot=G(p)
   rod(thigh,trousers,[0,0,0],[0,1,0],.078,.062)
   ball(kneeCap,trousers,0,0,0,.061)
   rod(shin,trousers,[0,0,0],[0,1,0],.060,.045)
   boot.name='walker-boot'
   rod(boot,paw,[0,.034,.002],[0,0,.004],.047,.044)
   ball(boot,paw,0,0,.026,.058,.048,.096).name='walker-sole'
   for(let piece of [thigh,kneeCap,shin,boot])piece.userData.live=true
   legs.push({side:j,thigh,knee:kneeCap,shin,boot})
  }else{
   rod(p,trousers,[j*B.hip.x,sit?B.bodyYSit:B.hip.y,B.hip.z],knee,.088,.068)
   ball(p,trousers,...knee,.069)
   rod(p,trousers,knee,foot,.065,.046)
   if(trousers===coat)rod(p,paw,[foot[0],foot[1]+.042,foot[2]+.004],[foot[0],foot[1],foot[2]+.006],.049,.045)
   ball(p,paw,foot[0],foot[1],foot[2]+.032,.062,.048,.102)
  }
  if(look){guideArm(p,j,colors);continue}
  if(maker){workArm(p,j,builder,colors);continue}
 if(farm){
  rod(body,0x4c6387,[j*.068,.2,B.chestZ-.036],[j*(shoulder.x-.026),B.neck.y-.022,B.chestZ-.138],.025)
  ball(body,brass,j*.068,.224,B.chestZ-.028,.015)
 }
  if(walk||fish||farm||camp||watcher)continue
  let hand=[j*B.hand.x,old?.075:B.hand.y,old?.222:B.hand.z]
  if(pupil)hand=[j*.092,.181,.246]
  const elbow=[j*B.elbow.x,B.elbow.y,B.elbow.z]
  rod(body,coat,[j*shoulder.x,shoulder.y,shoulder.z],elbow,.064,.053)
  ball(body,coat,...elbow,.054)
  rod(body,coat,elbow,hand,.052,.038)
  ball(body,paw,...hand,.044)
 }
 const head=G(body,0,B.headY,B.headZ+(art?.032:0))
 if(look){head.rotation.x=-pitch;neckerchief(body)}
 else if(fish||farm||camp||watcher)head.userData.live=true
 else if(pupil)moving(head,t=>{head.rotation.y=-.38+.081*cos(t*1.477);head.rotation.x=-.341+.068*sin(2.03*t)})
 else if(maker)moving(head,t=>{head.rotation.y=.07*cos(t*1.28+phase);head.rotation.x=.106+.087*sin(t*1.64+phase)})
 else if(old)moving(head,t=>{
  const breath=stillness(t)
  head.rotation.y=.126*sin(t*.806+phase)*(1-.87*breath)
  head.rotation.x=.106+.043*sin(t*1.5+phase)+.149*breath
 })
 else if(art)moving(head,t=>artistLook(head,t,phase))
 // Narrow, sleek mustelid skull and gently tapered slender muzzle.
 ball(head,coat,0,.025,-.018,.156,.146,.178)
 ball(head,coat,0,.042,.082,.112,.092,.105)
 rod(head,coat,[0,.016,.062],[0,-.004,snoutTip.z-.01],.094,.044,14)
 ball(head,coat,0,.002,.218,.068,.052,.088)
 // Clean cream lower muzzle, chin, and jaw meeting the throat wrap.
 ball(head,belly,0,-.048,.102,.108,.066,.122)
 ball(head,belly,0,-.036,.226,.056,.038,.082)
 ball(head,belly,0,-.072,.042,.086,.054,.086)
 ball(head,ink,snoutTip.x,snoutTip.y,snoutTip.z,.037,.027,.029).name=job+"-nose"
 const eyes=G(head,0,eye.y,eye.z)
 moving(eyes,t=>{
  const period=4.32+.78*cos(phase)
  const cycle=(t+phase*.721)%period
  const shut=step(0,.058,cycle)*step(.164,.087,cycle)
  const blink=Math.max(shut,old?stillness(t):0,art?step(-.19,-.45,studio.pulse):0)
  eyes.scale.y=1-.928*blink
  eyes.position.z=eye.z-.004*blink
 })
 for(let j of [-1,1]){
  // Small, low rounded mustelid ears tucked neatly on the sides of the crown.
  const outerEar=ball(head,coat,j*ear.x,ear.y,ear.z,.052,.05,.034)
  outerEar.rotation.z=-j*.38;outerEar.rotation.y=j*.22
  const innerEar=ball(head,paw,j*(ear.x+.004),ear.y-.002,ear.z+.019,.037,.034,.018)
  innerEar.rotation.z=-j*.38;innerEar.rotation.y=j*.22
  const pupilMesh=ball(eyes,ink,j*eye.x,0,0,.027,.032,.025)
  if(look&&j===-1)pupilMesh.name='scout-eye'
  const highlight=ball(eyes,0xffffff,j*(eye.x-.004),.011,.019,.009)
  if(old)moving(highlight,t=>highlight.visible=stillness(t)<.32)
  if(old){
   ball(head,0xfff7de,j*.098,.092,.138,.058,.02,.03).rotation.z=-.246*j
   ball(head,belly,j*.112,-.088,.118,.066,.082,.072)
   ball(head,0xffecd3,j*.078,-.1,.184,.064,.054,.056).rotation.z=j*.42
  }
 }
if(watcher){
 greeting(p,body,head,traveler,colors)
 spectatorOutfit(body,head,specStyle)
}
if(camp)camper(p,body,head,colors)
if(builder)builderOutfit(body,head)
else if(maker){
 apron(body,false)
 rod(body,0xe6b647,[-.056,.132,B.chestZ+.018],[-.072,.206,B.chestZ+.022],.008,.006,6)
}
if(pupil){
 pupilNeckerchief(body)
 ring(body,brass,0,.185,.245,.098,.016)
 for(let k=0;k<6;k++){
  let a=k*TAU/6
  rod(body,brass,[0,.185,.245],[.092*cos(a),.185+.092*sin(a),.245],.009)
 }
}
if(old){
 // Wise silver-cream topknot & gentle beard tufts on Astrid the Wise (orange mink).
 ball(head,0xfff5e6,0,.122,-.036,.178,.112,.182)
 ball(head,0xfff5e6,0,.248,-.048,.084)
 cone(head,0xa44b1c,0,.212,-.048,.08,.086,.026,16)
 for(let i=0;i<7;i++){
  const a=i*TAU/7
  ball(head,0xfff1db,.036*sin(a),.268,-.048+.036*cos(a),.05,.062,.052)
 }
 ball(head,belly,0,-.132,.148,.104,.098,.094)
 // Warm terracotta-brown meditation shawl draped around the shoulders & chest.
 const shawl=0x8e4229,shawlTrim=0xb55a34
 cone(body,shawl,0,B.neck.y-.045,-.012,.152,.222,.148,18)
 cone(body,shawlTrim,0,B.neck.y-.114,-.012,.218,.226,.024,18)
 for(let j of [-1,1]){
  rod(body,shawl,[j*.154,.338,.012],[j*.134,.188,.124],.044,.036)
  rod(body,shawl,[j*.134,.188,.124],[0,.082,.166],.036,.028)
  rod(body,shawlTrim,[j*.144,.255,.094],[j*.042,.118,.168],.014,.012)
  ball(body,0xb57b35,j*.096,.082,.168,.017)
 }
 // Gleaming brass & amber meditation bead necklace resting over the shawl.
 for(let j=0;j<13;j++){
  const a=(j-6)*.24
  ball(body,j%3===1?brass:0xc28334,.144*sin(a),.292-.116*cos(a),.082+.098*cos(a),.021)
 }
 ball(body,0xffb94d,0,.132,.188,.028)
}else if(walk){
 walkerVest(body)
 travelPack(body)
 trailMap(body,colors)
}else if(fish||farm){
 let c=fish?0xbf8346:0xecc057
 cone(head,c,0,.185,-.016,farm?.19:.28,farm?.36:.32,.052,18)
 cone(head,c,0,.262,-.016,.125,.195,.165,14)
 cone(head,fish?bark:0xb83024,0,.222,-.016,.195,.202,.044,16)
 cone(body,fish?0xed5620:0xc93b21,0,B.neck.y-.006,0,.142,.176,.064)
 if(farm)box(body,0x344663,0,.145,B.chestZ-.012,.118,.076,.026)
 if(fish)anglerRig(p,head,colors)
 if(farm)waterGarden(p,head,colors)
}else if(art){
 artistCardigan(body)
 headphones(head)
}
if(walk)walkRoad(p,body,legs,head)
 return p
}

// Same ground origin, facing and scale as mink.
// role='oldman': stooped elder in charcoal wool coat, knitted scarf, forked silver beard, tweed flat cap.
// role='oilman': tall lean Daniel Plainview silhouette in work coat, waistcoat, cream collar, mustache & tilted fedora.
export function human(parent,x,y,z,r=0,s=1,role='oldman',opts=null){
 const elder=role==='oldman',pier=Boolean(opts&&opts.pier),p=G(parent,x,y,z,r,s)
 const phase=rand(0,6.28)
 p.name='human-'+role
if(elder){
 const coat=0x303338,coatShade=0x26292e,lapel=0x383c42,scarf=0x252a32,scarfBand=0x495360,pants=0x282b30,boot=0x3d281e,sole=0x261a14
 const skin=0xe2b898,silver=0xf2ede4,silverShade=0xd8d2c6,capCol=0x3b4048,capBrim=0x2d3138,horn=0x917854
 const body=G(p,0,.145,0)
 body.name='oldman-body'
 body.rotation.x=.14
 moving(body,t=>{
  body.rotation.x=.14+.022*sin(t*1.85+phase)
  body.rotation.z=.008*sin(t*.92+phase)
  body.scale.y=1+.014*cos(t*1.85+phase)
 })
 // Tailored dark charcoal wool overcoat with seated hip drape, upturned collar & stitched lapels.
 cone(body,coat,0,.048,-.014,.168,.224,.185,16)
 for(const j of [-1,1]){
  const tail=box(body,coatShade,j*.145,-.018,.038,.092,.135,.155)
  tail.rotation.z=-j*.14;tail.rotation.x=.12
 }
 cone(body,coat,0,.245,0,.148,.178,.29,14)
 ball(body,coat,0,.355,-.012,.164,.088,.138)
 cone(body,lapel,0,.388,-.024,.138,.154,.072,14)
 for(const j of [-1,1])rod(body,lapel,[j*.068,.358,.114],[j*.028,.215,.156],.025,.019)
 for(let k=0;k<3;k++)ball(body,horn,0,.21-k*.062,.164+k*.008,.0135)
 // Knitted heather-charcoal scarf with slate weave band & fringed end tucked into the coat.
 cone(body,scarf,0,.396,.018,.118,.138,.076,14)
 const wrap=ring(body,scarf,0,.406,.022,.108,.034)
 wrap.rotation.x=Math.PI/2
 cone(body,scarfBand,0,.382,.02,.132,.138,.018,14)
 const tailScarf=G(body,.052,.3,.146)
 tailScarf.rotation.z=-.12;tailScarf.rotation.x=-.08
 box(tailScarf,scarf,0,0,0,.066,.134,.028)
 box(tailScarf,scarfBand,0,-.042,.003,.068,.018,.03)
 for(let k=-1;k<=1;k++)rod(tailScarf,scarfBand,[k*.02,-.068,0],[k*.022,-.088,.004],.006,.004,5)
 cone(body,skin,0,.44,.038,.064,.072,.078,10)
 // Seated legs & weathered leather boots (dangling over the pier when pier=true).
 for(const j of [-1,1]){
  const knee=[j*.098,.132,.205]
  const ankle=[j*.094,pier?-.135:.052,pier?.248:.235]
  rod(p,pants,[j*.086,.155,.01],knee,.084,.07)
  ball(p,pants,...knee,.07)
  rod(p,pants,knee,ankle,.068,.052)
  ball(p,boot,ankle[0],ankle[1]-(pier?.01:.004),ankle[2]+.034,.058,.048,.096).name='oldman-boot'
  box(p,sole,ankle[0],ankle[1]-(pier?.052:.044),ankle[2]+.036,.098,.018,.172)
  if(!pier){
   const elbow=[j*.198,.182,.072],hand=[j*.108,.088,.216]
   rod(body,coat,[j*.142,.345,-.005],elbow,.066,.056)
   ball(body,coat,...elbow,.056)
   rod(body,coat,elbow,hand,.055,.042)
   rod(body,lapel,[elbow[0]+(hand[0]-elbow[0])*.78,elbow[1]+(hand[1]-elbow[1])*.78,elbow[2]+(hand[2]-elbow[2])*.78],hand,.046,.044)
   ball(body,skin,...hand,.044,.042,.048).name='oldman-hand'
  }
 }
 // Gentle stooped elder head with chin tucked toward coat, silver brows & crisp forked beard.
 const head=G(body,0,.528,.068)
 head.name='oldman-head'
 head.userData.live=true
 ball(head,skin,0,.015,0,.136,.158,.138)
 ball(head,skin,0,.022,.062,.118,.085,.088)
 rod(head,skin,[0,.016,.126],[0,-.016,.144],.016,.022,8)
 ball(head,skin,0,-.016,.146,.026,.031,.032).name='oldman-nose'
 // Silver hair & soft sideburns peeking beneath the flat cap.
 ball(head,silver,0,.028,-.068,.136,.115,.102)
 for(const j of [-1,1]){
  ball(head,skin,j*.132,-.006,-.008,.024,.042,.026)
  ball(head,silver,j*.126,.036,-.024,.034,.054,.058)
  rod(head,silver,[j*.116,.012,.018],[j*.078,-.068,.082],.028,.034,8)
  ball(head,ink,j*.052,.018,.122,.013,.016,.012).name='oldman-eye'
  ball(head,0xffffff,j*.05,.023,.132,.0045)
  const brow=ball(head,silver,j*.054,.048,.125,.044,.016,.019)
  brow.rotation.z=-j*.14
  const stache=ball(head,silver,j*.038,-.048,.128,.046,.021,.027)
  stache.rotation.z=-j*.26
 }
 // Iconic uneven forked silver-white beard catching the light with clear cleft separation.
 ball(head,silver,0,-.082,.094,.108,.066,.078)
 rod(head,silver,[-.04,-.086,.104],[-.056,-.226,.116],.052,.016,10)
 ball(head,silver,-.056,-.229,.116,.018)
 rod(head,silver,[.042,-.086,.10],[.05,-.19,.108],.048,.015,10)
 ball(head,silver,.05,-.193,.108,.017)
 rod(head,silverShade,[0,-.092,.072],[-.006,-.152,.08],.046,.02,8)
 // Charcoal tweed flat cap with neat brim in its own animated group for cap-dips.
 const cap=G(head,0,.118,.008)
 cap.name='oldman-cap'
 cap.userData.live=true
 const crown=ball(cap,capCol,0,.022,-.008,.158,.062,.178)
 crown.rotation.x=.16
 ball(cap,0x333840,0,.068,-.018,.134,.025,.15).rotation.x=.14
 ball(cap,0x4c535e,0,.085,-.022,.015,.009,.015)
 cone(cap,0x2b2f36,0,-.006,-.008,.142,.144,.024,16)
 const brim=ball(cap,capBrim,0,-.008,.134,.13,.017,.09)
 brim.rotation.x=.24
 if(!pier){
  moving(head,t=>{
   const nod=step(.72,.98,sin(.52*t+phase))
   head.rotation.y=.09*sin(.74*t+phase)
   head.rotation.x=.14+.035*cos(1.42*t+phase)+.11*nod
   cap.rotation.x=.12*nod
  })
 }
 p.userData={body,head,cap}
 return p
}
// role === 'oilman': tall, lean upright Daniel Plainview silhouette.
const coat=0x2c2b2e,coatDark=0x232225,vest=0x201f22,lapel=0x3a373b,shirt=0xe8dfd0,tie=0x221c1a
const pants=0x262528,boot=0x382820,skin=0xdba988,hair=0x241812,fedora=0x3e2d22,band=0x241913,fob=0xb89252
// Grounded tall lean stance (y=0 rests flush on deck).
for(const j of [-1,1]){
 const zOff=j<0?.035:-.025
 const hip=[j*.078,.455,zOff*.25],knee=[j*.082,.255,zOff*.85+.018],ankle=[j*.084,.052,zOff]
 rod(p,pants,hip,knee,.072,.058)
 ball(p,pants,...knee,.058)
 rod(p,pants,knee,ankle,.056,.044)
 ball(p,boot,ankle[0],.044,ankle[2]+.036,.05,.044,.092).name='oilman-boot'
}
const body=G(p,0,.44,0)
body.name='oilman-body'
moving(body,t=>{
 body.rotation.x=.014*sin(t*1.55+phase)
 body.rotation.z=.008*cos(t*.82+phase)
 body.scale.y=1+.01*cos(t*1.55+phase)
})
// Tailored long dusty charcoal work coat with parted coat tails, waistcoat, pocket-watch chain & cream collar.
cone(body,coat,0,-.055,-.016,.138,.168,.24,14)
for(const j of [-1,1]){
 const flap=box(body,coat,j*.098,-.138,.012,.108,.22,.165)
 flap.rotation.z=-j*.08;flap.rotation.y=j*.14
}
box(body,coatDark,0,-.155,-.088,.215,.22,.056)
cone(body,coat,0,.175,0,.148,.128,.33,14)
ball(body,coat,0,.32,0,.168,.062,.105)
cone(body,lapel,0,.345,-.018,.116,.132,.058,14)
box(body,vest,0,.165,.092,.118,.255,.068)
for(let k=0;k<3;k++)ball(body,fob,0,.195-k*.052,.13,.0105)
rod(body,fob,[0,.142,.13],[-.032,.118,.132],.005,.005,6)
rod(body,fob,[-.032,.118,.132],[-.062,.122,.126],.005,.005,6)
for(const j of [-1,1])rod(body,lapel,[j*.08,.328,.096],[j*.054,.112,.129],.025,.02)
cone(body,shirt,0,.352,.018,.078,.094,.068,12)
ball(body,shirt,0,.312,.108,.052,.048,.026)
rod(body,tie,[0,.335,.122],[0,.255,.128],.014,.018,6)
cone(body,skin,0,.4,.008,.056,.062,.085,10)
// Attentive asymmetric arms: left hand near coat pocket, right hand hooked at waistcoat.
const lElbow=[-.218,.148,-.018],lHand=[-.148,.025,.062]
rod(body,coat,[-.154,.305,.005],lElbow,.056,.048)
ball(body,coat,...lElbow,.048)
rod(body,coat,lElbow,lHand,.047,.036)
rod(body,coatDark,[-.162,.05,.046],lHand,.04,.039)
ball(body,skin,...lHand,.038,.038,.042).name='oilman-hand'
const rElbow=[.208,.152,.048],rHand=[.106,.142,.146]
rod(body,coat,[.154,.305,.005],rElbow,.056,.048)
ball(body,coat,...rElbow,.048)
rod(body,coat,rElbow,rHand,.047,.036)
rod(body,coatDark,[.128,.144,.124],rHand,.04,.039)
ball(body,skin,...rHand,.038,.038,.042).name='oilman-hand'
// Lean weathered face, crisp dark handlebar mustache, and tilted weathered dark-brown fedora.
const head=G(body,0,.498,.014)
head.name='oilman-head'
head.userData.live=true
ball(head,skin,0,.008,0,.116,.148,.124)
ball(head,skin,0,-.076,.024,.084,.058,.092)
rod(head,skin,[0,.022,.114],[0,-.016,.144],.014,.019,8)
ball(head,skin,0,-.018,.144,.02,.022,.024).name='oilman-nose'
ball(head,hair,0,.034,-.058,.116,.096,.092)
ball(head,hair,0,-.042,.126,.04,.019,.025)
for(const j of [-1,1]){
 ball(head,skin,j*.114,-.004,-.006,.02,.038,.022)
 ball(head,hair,j*.106,.026,-.014,.022,.046,.044)
 ball(head,ink,j*.044,.02,.112,.012,.014,.011).name='oilman-eye'
 ball(head,0xffffff,j*.043,.024,.121,.004)
 const brow=ball(head,hair,j*.046,.046,.116,.038,.012,.015)
 brow.rotation.z=j*.11
 rod(head,hair,[0,-.04,.126],[j*.058,-.052,.112],.022,.015,8)
 rod(head,hair,[j*.058,-.052,.112],[j*.076,-.066,.098],.014,.008,8)
 ball(head,hair,j*.076,-.067,.098,.009)
}
const hat=G(head,0,.102,-.002)
hat.name='oilman-hat'
hat.rotation.z=-.095;hat.rotation.x=-.06
cone(hat,fedora,0,.004,0,.212,.222,.018,20)
const brimWave=ball(hat,fedora,0,-.004,.048,.208,.015,.198)
brimWave.rotation.x=.1
cone(hat,band,0,.026,0,.123,.127,.034,16)
box(hat,band,-.124,.026,.012,.016,.03,.038)
cone(hat,fedora,0,.078,0,.102,.124,.104,16)
for(const j of [-1,1])ball(hat,fedora,j*.044,.126,-.004,.058,.023,.098)
box(hat,0x2e2118,0,.13,-.004,.028,.016,.162)
// Attentive "listening" posture: slight tilt toward derrick with slow rhythmic glances up at beam & flare.
moving(head,t=>{
 const glance=step(.32,.9,sin(.62*t+phase))
 head.rotation.order='YXZ'
 head.rotation.z=-.065+.035*sin(.55*t+phase)
 head.rotation.y=.12+.16*sin(.48*t+phase)-.08*glance
 head.rotation.x=-.035-.24*glance-.025*sin(1.1*t+phase)
})
p.userData={body,head,hat}
return p
}
