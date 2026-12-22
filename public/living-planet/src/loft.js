import {T,V,G,world,box,cone,ring,ball,rock,rod,beam,wood,bark,grain,ivory,ink,brass,leaves,rand,pick,sin,cos,TAU,light,lamp,glow,moving,hot,tick,step,district} from './kit.js'
import {canopy} from './canopy.js'
import {hanging} from './undergrowth.js'

const cedar=0x703b24,shadow=0x52291d
function branch(p,points){
 for(let i=1;i<points.length;i++){
  const [x,y,z,r]=points[i-1],[u,v,w,s]=points[i]
  rod(p,cedar,[x,y,z],[u,v,w],r,s,10)
  if(i>1)ball(p,cedar,x,y,z,r)
  for(let k=0;k<4;k++){
   const a=k*1.61+i*.144
   rod(p,k%2?0x62331b:0x8c4c26,[x+sin(a)*r*.92,y,z+cos(a)*r*.92],
     [u+sin(a+.18)*s*.895,v,w+cos(a+.18)*s*.895],r*.091,s*.077,5)
  }
 }
}
function oak(p){
 const trunk=G(p)
 trunk.name='loft-oak'
 branch(trunk,[[.041,-1.921,-.146,.336],[.123,-1.112,-.172,.277],[.121,-.014,-.277,.247],[.135,.774,-.34,.211],[-.046,1.481,-.391,.139],[.216,2.076,-.288,.057]])
 for(const j of [-1,1]){
  branch(trunk,[[.12,-1.102,-.181,.175],[j*.387,-.587,-.02,.141],[j*.842,-.063,.331,.079]])
  branch(trunk,[[.096,.421,-.344,.144],[j*.484,.942,-.278,.114],[j*.873,1.282,-.082,.09],[j*1.227,1.52,-.073,.042]])
  branch(trunk,[[j*.715,1.144,-.172,.078],[j*.797,1.344,.194,.052],[j*.659,1.527,.466,.029]])
  branch(trunk,[[.132,.24,-.34,.114],[.394*j,.717,-.63,.091],[j*.764,1.34,-.803,.053]])
  branch(trunk,[[.064,-.351,-.196,.192],[j*.252,-.591,-.271,.139],[.537*j,-.779,-.353,.091]])
 }
 canopy(trunk,[
  [-.45,1.768,-.819,.642,.478,.616,.55],[.531,1.766,-.737,.67,.409,.539,.451],
  [-1.083,1.451,-.286,.471,.328,.402,.32],[1.133,1.461,-.124,.451,.334,.459,.45],
  [-.88,1.647,-.063,.604,.434,.514,.458],[.933,1.686,.012,.537,.402,.511,.54],
  [-.061,1.74,-.317,.831,.53,.642,.58],[.049,2.074,-.481,.623,.501,.523,.7],
  [-.637,1.883,.225,.53,.395,.473,.53],[.539,1.929,.181,.513,.425,.467,.62],
  [.103,1.732,.464,.522,.327,.395,.44],[-.762,1.493,.307,.364,.29,.39,.406],
  [.922,1.526,.416,.351,.234,.313,.37],[-.238,2.111,-.034,.479,.313,.418,.739]
 ],[0x38491e,0x617428,0x9ba932])
}

function platform(g){
 const b=G(g)
 b.name='tree-deck'
 for(let i=0;i<15;i++){
  const x=(i-7)*.137
  const edge=.687-.129*step(.731,1.011,Math.abs(x))
  box(b,pick([wood,grain,0xb56e3e,0xa56232]),x,-.016,0,.133,.083,edge*2)
  for(let j of [-1,1])cone(b,bark,x,.026,edge*j*.911,.012,.012,.004)
 }
 for(let z of [-.486,.437])box(b,bark,0,-.102,z,2.021,.097,.086)
 for(let i of [-1,1])beam(b,wood,[.142,-.937,-.108],[i*.886,-.119,.439],.091)
 const fence=[[-.506,-.53],[-.957,-.495],[-.967,.032],[-.943,.543],[-.549,.607],[-.185,.621],[.227,.618]]
 const side=[[.886,.581],[.961,.202],[.957,-.238],[.948,-.493],[.574,-.548]]
 for(const pts of [fence,side]){
  for(const [i,[x,z]] of pts.entries()){
   rod(b,wood,[x,-.108,z],[x,.438,z],.048,.041,9)
   cone(b,grain,x,.451,z,.061,.059,.037)
   if(!i)continue
   const [u,v]=pts[i-1]
   for(let y of [.174,.369])beam(b,y>.2?grain:wood,[x,y,z],[u,y,v],.05,.053)
  }
 }
 const ladderTopX=.58,ladderTopY=.025,ladderTopZ=.701
 const ladderBotY=-2.346,ladderOutZ=.48
 const ladderDrop=ladderTopY-ladderBotY
 const ladderSlope=ladderOutZ/ladderDrop
 const ladder=G(g,ladderTopX,ladderTopY,ladderTopZ)
 ladder.name='tree-ladder'
 for(let j of [-1,1]){
  const x=j*.209
  rod(ladder,bark,[x,.01,0],[x,-ladderDrop,ladderOutZ],.031,.031,9)
  // Flat timber foot shoe resting flush on the campsite deck planks.
  box(ladder,bark,x,-ladderDrop+.012,ladderOutZ,.076,.024,.092)
  for(let dy of [.18,ladderDrop-.14])for(let k=0;k<3;k++){
   const py=-dy-.017*k
   cone(ladder,0xd5a354,x,py,-ladderSlope*py,.041,.041,.015)
  }
 }
 for(let i=0;i<11;i++){
  const dy=.11+i*(ladderDrop-.23)/10,y=-dy,z=ladderSlope*dy
  rod(ladder,grain,[-.248,y,z],[.248,y,z],.032,.032,9).name='rung'
  for(let j of [-1,1])ball(ladder,bark,j*.209,y,z+.03,.012)
 }
 hanging(b,-.533,-.091,.633,0,.523,.367,5)
}

function cabin(p){
 const house=G(p,-.135,.026,.173)
 house.name='tree-cabin'
 for(let j=-3;j<=3;j++){
  const h=.944-.089*Math.abs(j)
  box(house,j%2?0xa96131:0x864020,j*.12,h/2,.146,.117,h,.077)
 }
 for(const j of [-1,1]){
  for(let k=0;k<6;k++)box(house,k%2?wood:0x904522,j*.394,.061+k*.108,-.074,.079,.104,.456)
  beam(house,bark,[j*.378,.007,.193],[j*.378,.743,.193],.051)
  const shingle=[0x8e4426,0xa95125,0x8c4529,0xa86331,0x743521]
  for(let i=0;i<4;i++)for(let k=0;k<5;k++){
   const x=j*(.079+i*.134)
   box(house,pick(shingle),x,1.071-.766*Math.abs(x)-.012*i,-.047+.153*(k-2),.213,.063,.148).rotation.z=-j*.698
  }
  beam(house,grain,[0,1.064,.348],[j*.57,.588,.348],.07)
  for(let k=0;k<4;k++)box(house,k%2?wood:grain,-.294+k*.195,.113,.212,.181,.185,.058)
 }
 rod(house,bark,[0,1.058,-.466],[0,1.058,.388],.044)
 const win=G(house,0,.448,.198)
 ring(win,0x502a19,0,0,0,.209,.046)
 ring(win,grain,0,0,.039,.191,.013)
 const pane=ball(win,ivory,0,0,.008,.205,.205,.031)
 pane.material=new T.MeshBasicMaterial({color:0xffbf53})
 box(win,wood,0,0,.044,.417,.036,.031)
 box(win,wood,0,0,.044,.036,.413,.031)
 box(win,grain,0,-.239,.026,.551,.046,.146)
 glow(win,0,0,.022,.023,.809)
 for(let j of [-1,1]){
  const x=j*.416
  cone(house,0xb04e26,x,.075,.284,.087,.063,.146)
  cone(house,0xda7235,x,.14,.284,.097,.095,.03)
  for(let k=0;k<8;k++)rock(house,pick(leaves),x+rand(-.05,.05),rand(.171,.236),.286+rand(-.047,.047),.044,.081,.044)
  for(let k=0;k<3;k++)ball(house,0xffb627,x+.044*sin(k*2.1),.31+.024*cos(k*2.1),.288+.039*cos(k*2.1),.028)
 }
 // Cozy plank wooden cabin door facing the open deck beside the ladder landing.
 const door=G(house,.434,0,-.055)
 door.name='cabin-door'
 // Timber doorstep sill resting flush on the tree-deck planks.
 box(door,0x5b331d,.045,.018,0,.11,.036,.41)
 // Sturdy door jambs & lintel header framing the recessed plank door.
 for(const s of [-1,1])box(door,0x5b331d,.024,.315,s*.168,.064,.59,.042)
 box(door,grain,.032,.608,0,.080,.048,.41)
 // Backing panel + 5 vertical cedar/oak planks with crisp dark seams.
 box(door,0x3d2213,.010,.312,0,.032,.556,.30)
 for(let k=0;k<5;k++){
  const pz=-.120+k*.060
  box(door,k%2?0x8c4a24:0xa86032,.028,.312,pz,.024,.548,.054)
  if(k<4)box(door,0x3a2012,.039,.312,pz+.030,.008,.548,.007)
 }
 // Rustic horizontal ledgers & diagonal Z-brace for unmistakable door readability.
 for(const hy of [.145,.475])box(door,0x6a381f,.043,hy,0,.018,.044,.284)
 beam(door,0x6a381f,[.043,.165,-.120],[.043,.455,.120],.016,.032)
 // Forged dark-iron strap hinges with brass nailhead rivets on the rear edge.
 for(const hy of [.145,.475]){
  box(door,0x2f2826,.053,hy,-.082,.010,.024,.128)
  for(const rz of [-.128,-.082,-.036])ball(door,brass,.059,hy,rz,.0075)
 }
 // Brass escutcheon plate, keyhole dot & turned doorknob on the deck-front edge.
 const dKnobMat=new T.MeshPhongMaterial({color:0xe8a846,emissive:0x3d2607,emissiveIntensity:.24,shininess:125,specular:0xfff1c4})
 const dPlate=new T.Mesh(new T.CylinderGeometry(.021,.024,.010,14),dKnobMat)
 dPlate.rotation.z=Math.PI*.5;dPlate.position.set(.043,.298,.104);door.add(dPlate)
 const dKnob=new T.Mesh(new T.SphereGeometry(.024,14,12),dKnobMat)
 dKnob.name='cabin-doorknob';dKnob.position.set(.062,.302,.104);door.add(dKnob)
 box(door,0x1d1613,.049,.284,.104,.005,.011,.006)
}

function owl(g,lightSource){
 const bird=G(g,.888,.474,.578,-.412)
 bird.name='tree-owl'
 let now=0,start=-30
 const wake=t=>step(.0,.238,t-start)*step(4.16,2.3,t-start)
 for(const j of [-1,1])for(let k of [-1,1])ball(bird,brass,.035*j+k*.009,.003,.016,.014,.015,.032)
 const chest=G(bird,0,.058,0)
 ball(chest,0x875337,0,.077,0,.118,.14,.098)
 ball(chest,0xf4d99d,0,.066,.053,.091,.107,.065)
 for(let j of [-1,1]){
  for(let k=0;k<2;k++)ball(chest,0xab7139,j*.031,.06+k*.042,.112,.01,.015,.008)
  const wing=G(chest,j*.084,.157,.029)
  ball(wing,0x603d2e,j*.014,-.074,-.041,.047,.125,.064)
  moving(wing,t=>wing.rotation.z=j*(.058+.034*sin(3*t)+wake(t)*(.42+.242*sin(9*t))))
 }
 const head=G(chest,0,.193,.013)
 head.name='owl-head'
 ball(head,0x925f3e,0,.012,0,.144,.123,.116)
 cone(head,0xec9d2a,0,-.024,.129,.025,.002,.05,6)
 const eyes=G(head,0,.02,0)
 for(let j of [-1,1]){
  cone(head,0x724b35,j*.103,.112,-.006,.005,.045,.086).rotation.z=-j*.369
  ball(head,0xffe8b2,j*.062,.019,.066,.076,.081,.055)
  ball(eyes,0xf5a63b,j*.059,0,.109,.053,.055,.026)
  ball(eyes,ink,j*.059,0,.124,.04,.042,.023)
  ball(eyes,0xffffde,j*.056,.017,.144,.011)
 }
 moving(eyes,t=>{
  const cycle=t%4.3,k=wake(t)
  eyes.scale.y=1-.943*step(.023,.123,cycle)*step(.414,.156,cycle)*(1-k)
 })
 moving(head,t=>{
  now=t
  const k=wake(t)
  const glance=.494*sin(.856*t)+.201*sin(1.46*t)
  head.rotation.y=(1-k)*glance+k*.612*sin(3.52*(t-start))
  head.rotation.z=.081*sin(1.224*t)+k*.324*sin(2.34*(t-start))
  lightSource.powerFactor=1+.626*k
 })
 moving(chest,t=>chest.position.y=.058+.006*cos(t*2.747)+wake(t)*.015)
 return ()=>{start=now}
}
export function loft(){
 const p=G(world,-2.488,2.319,-2.936,3.58)
 p.name='loft'
 district(2172278393,()=>oak(p))
 district(8557889,()=>cabin(p))
 platform(p)
 for(const [x,y,z] of [[-.85,.873,.354],[.649,.963,.186]]){
  lamp(p,x,y,z,.887)
  rod(p,bark,[x,y+.153,z],[x,1.583,z-.012],.009)
 }
 const source=light(p,.087,.781,.593,1.389,2.017)
 hot(p,0,.619,.431,.893,'Treehouse','A rustle by the window makes the little owl spread its wings.',owl(p,source))
}
