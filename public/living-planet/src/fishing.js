import {T,V,G,world,box,ball,cone,rod,beam,ring,mesh,district,wood,bark,grain,brass,ivory,ink,TAU,sin,cos,pick,clamp,mix,step,moving,tick,hot,lamp,light} from './kit.js'
import {MINK_BONES as B,human} from './folk.js'
import {ripple} from './flow.js'
export const pond={x:5.219,z:-.18,y:-2.21,width:.904,depth:2.407}
export function lakeRadius(x,z){return Math.hypot((x-pond.x)/pond.width,(z-pond.z)/pond.depth)}
const ruby=0xd24223,pewter=0x557479
let cast=-40,now=0
const tug=t=>step(.12,.43,t-cast)*step(1.82,.84,t-cast)
const up=V(0,1,0)

// The unit segment is the child of an animated group. Its local origin is
// one endpoint, so rotations don't pull the other end out of the paw.
function segment(p,c,r,r2=r,name=""){

 const g=G(p),delta=V()
 g.name=name
 rod(g,c,[0,0,0],[0,1,0],r,r2)
 g.userData.live=true
 return (a,b)=>{
  delta.subVectors(b,a)
  g.position.copy(a)
  g.scale.y=delta.length()
  g.quaternion.setFromUnitVectors(up,delta.normalize())
 }
}
export function anglerRig(p,head,{coat,paw}){
 const {shoulder,bodyYSit}=B
 const pivot=V(.043,bodyYSit+B.hand.y-.014,B.chestZ+.099)
 const pole=G(p,...pivot.toArray())
 pole.name='fishing-pole'
 const endpoint=V(-1.197,.548,-.073)
 rod(pole,0xb06937,[.131,-.06,.008],endpoint.toArray(),.025,.009,10)
 rod(pole,bark,[.131,-.06,.008],endpoint.clone().multiplyScalar(.224).toArray(),.034,.027)
 for(let f of [.09,.244,.516,.776,.967]){
  const r=.028-.016*f
  rod(pole,brass,endpoint.clone().multiplyScalar(f).toArray(),endpoint.clone().multiplyScalar(f+.021).toArray(),r)
 }
 ball(pole,ink,...endpoint.toArray(),.016).name='line-eye'
 ring(pole,brass,-.096,-.014,.021,.041,.01)
 rod(pole,pewter,[-.096,-.014,-.014],[-.096,-.014,.028],.032)
 const right=V(0,0,0),left=endpoint.clone().multiplyScalar(.206)
 for(const grip of [left,right])ball(pole,paw,...grip.toArray(),.059,.055,.064)
 const elbow=V(-B.elbow.x-.008,bodyYSit+B.elbow.y+.033,B.elbow.z+.007)
 for(const j of [-1,1]){
  const e=j<0?elbow:V(B.elbow.x-.016,bodyYSit+B.elbow.y+.005,B.elbow.z+.007)
  rod(p,coat,[j*(shoulder.x+.002),bodyYSit+shoulder.y-.007,shoulder.z+.024],e.toArray(),.076,.065)
  ball(p,coat,...e.toArray(),.065)
  if(j===1)rod(p,coat,e.toArray(),pivot.toArray(),.066,.049)
 }
 const reach=segment(p,coat,.066,.049)
 const float=G(p)
 float.name='bobber'
 ball(float,ruby,0,.006,0,.044,.061,.044)
 cone(float,ivory,0,.019,0,.039,.045,.021,14)
 cone(float,ink,0,.074,0,.01,.011,.051)
 ball(float,0xf7c33e,0,.106,0,.018)
 const floatBase=p.worldToLocal(V(5.896,pond.y,-.043))
 const upper=segment(p,0x524037,.005,.005,"leader"),lower=segment(p,0x524037,.005,.005,"tippet")
 const tip=V(),bend=V(),tie=V(),wrist=V()
 let last=-1
 moving(pole,t=>{
  now=t
  const jerk=tug(t),elapsed=t-cast
  pole.rotation.z=.015*sin(2.32*t)-jerk*.183
  wrist.copy(left).applyQuaternion(pole.quaternion).add(pivot)
  reach(elbow,wrist)
  head.rotation.y=-.46-.16*sin(.88*t)-jerk*.31
  head.rotation.x=.159+.038*sin(t*2.87)-jerk*.155
  const dip=step(.014,.157,elapsed)*step(.323,.158,elapsed)
  float.position.copy(floatBase)
  float.position.x+=.024*cos(t*1.6)+jerk*.049
  float.position.y+=.011*sin(t*3.1)-dip*.051+jerk*.006
  float.position.z+=.017*sin(t*1.21)-.028*jerk
  float.rotation.z=.097*sin(2.5*t)+jerk*.186
  tie.set(0,.104,0).applyQuaternion(float.quaternion).add(float.position)
  tip.copy(endpoint).applyQuaternion(pole.quaternion).add(pivot)
  bend.lerpVectors(tip,tie,.57);bend.x+=.027*(1-jerk)+.011*sin(1.78*t)
  upper(tip,bend);lower(bend,tie)
  if(Math.floor(t/3.39)!==last){
   last=Math.floor(t/3.39)
   if(elapsed>2.58&&t>1)ripple(5.896,pond.y,-.043,t,.178)
  }
 })
 float.userData.live=true
}

function oldmanAnglerRig(p){
 const {body,head,cap}=p.userData
 p.updateWorldMatrix(true,false)
 const fromWorld=p.matrixWorld.clone().invert()
 const coat=0x303338,cuff=0x272a2f,skin=0xe2b898
 const pivot=V(.055,.365,.285)
 const pole=G(p,...pivot.toArray())
 pole.name='fishing-pole'
 const endpoint=V(-1.197,.548,-.073)
 rod(pole,0xb06937,[.131,-.06,.008],endpoint.toArray(),.025,.009,10)
 rod(pole,bark,[.131,-.06,.008],endpoint.clone().multiplyScalar(.224).toArray(),.034,.027)
 for(let f of [.09,.244,.516,.776,.967]){
  const r=.028-.016*f
  rod(pole,brass,endpoint.clone().multiplyScalar(f).toArray(),endpoint.clone().multiplyScalar(f+.021).toArray(),r)
 }
 ball(pole,ink,...endpoint.toArray(),.016).name='line-eye'
 ring(pole,brass,-.096,-.014,.021,.041,.01)
 rod(pole,pewter,[-.096,-.014,-.014],[-.096,-.014,.028],.032)
 const right=V(0,0,0),left=endpoint.clone().multiplyScalar(.208)
 for(const grip of [left,right])ball(pole,skin,...grip.toArray(),.046,.042,.05).name='oldman-hand'
 const lElbow=V(-.235,.355,.148),rElbow=V(.215,.335,.145)
 for(const [j,e] of [[-1,lElbow],[1,rElbow]]){
  rod(p,coat,[j*.142,.487,.043],e.toArray(),.066,.056)
  ball(p,coat,...e.toArray(),.056)
 }
 rod(p,coat,rElbow.toArray(),pivot.toArray(),.054,.042)
 rod(p,cuff,rElbow.clone().lerp(pivot,.76).toArray(),pivot.toArray(),.046,.043)
 const reach=segment(p,coat,.054,.042)
 const float=G(p)
 float.name='bobber'
 ball(float,ruby,0,.006,0,.044,.061,.044)
 cone(float,ivory,0,.019,0,.039,.045,.021,14)
 cone(float,ink,0,.074,0,.01,.011,.051)
 ball(float,0xf7c33e,0,.106,0,.018)
 const floatBase=p.worldToLocal(V(5.896,pond.y,-.043))
 const upper=segment(p,0x524037,.005,.005,"leader"),lower=segment(p,0x524037,.005,.005,"tippet")
 const tip=V(),bend=V(),tie=V(),wrist=V(),fishAt=V(),eyePos=V(0,.67,.14)
 let last=-1
 moving(pole,t=>{
  now=t
  const jerk=tug(t),elapsed=t-cast
  pole.rotation.z=.015*sin(2.32*t)-jerk*.183
  wrist.copy(left).applyQuaternion(pole.quaternion).add(pivot)
  reach(lElbow,wrist)
  // Stooped gaze tracks the leaping silver fish and dips the tweed cap in acknowledgement.
  const jumpPhase=(t-cast-delay)/duration
  const f=clamp(jumpPhase)
  const watch=step(0,.14,f)*step(1,.84,f)
  const ack=step(.22,.52,jumpPhase)*step(1.42,.88,jumpPhase)
  const idleNod=step(.78,.99,sin(.42*t))
  const idleY=-.44-.13*sin(.78*t)-jerk*.22
  const idleX=.1+.032*sin(t*2.15)+.06*idleNod-jerk*.12
  let fishY=idleY,fishX=idleX
  if(watch>1e-4){
   fishPosition(f,fishAt).applyMatrix4(fromWorld).sub(eyePos)
   fishY=-.68+.34*Math.tanh(Math.atan2(fishAt.x,fishAt.z)+1.55)-.22*f
   fishX=Math.max(-.24,Math.min(.36,(-Math.atan2(fishAt.y,Math.hypot(fishAt.x,fishAt.z))-.76)*.95))
  }
  head.rotation.order='YXZ'
  head.rotation.y=mix(idleY,fishY,watch)
  head.rotation.x=mix(idleX,fishX,watch)+.13*ack
  cap.rotation.x=.05*idleNod+.19*ack
  const dip=step(.014,.157,elapsed)*step(.323,.158,elapsed)
  float.position.copy(floatBase)
  float.position.x+=.024*cos(t*1.6)+jerk*.049
  float.position.y+=.011*sin(t*3.1)-dip*.051+jerk*.006
  float.position.z+=.017*sin(t*1.21)-.028*jerk
  float.rotation.z=.097*sin(2.5*t)+jerk*.186
  tie.set(0,.104,0).applyQuaternion(float.quaternion).add(float.position)
  tip.copy(endpoint).applyQuaternion(pole.quaternion).add(pivot)
  bend.lerpVectors(tip,tie,.57);bend.x+=.027*(1-jerk)+.011*sin(1.78*t)
  upper(tip,bend);lower(bend,tie)
  if(Math.floor(t/3.39)!==last){
   last=Math.floor(t/3.39)
   if(elapsed>2.58&&t>1)ripple(5.896,pond.y,-.043,t,.178)
  }
 })
 float.userData.live=true
}

// A short ballistic arc. Time the two rings to the trajectory's roots
// instead of generating a splash at an arbitrary animation frame.
const launch=V(5.785,pond.y,-.495),travel=V(-.203,0,.785)
const fall=3.873,depth=.345,duration=.985,delay=.237
const first=(1-Math.sqrt(1-4*depth/fall))*.5
function fishPosition(f,out){
 out.copy(launch).addScaledVector(travel,f)
 out.y+=fall*f*(1-f)-depth
 return out
}
function jumper(){
 const fish=G(world);fish.name='silver-fish'
 const fin=G(fish)
 ball(fish,0x2b8a9d,0,0,0,.073,.089,.189)
 ball(fish,0xe6efcf,0,-.039,.016,.07,.058,.164)
 for(const j of [-1,1]){
  ball(fish,ink,j*.057,.024,.091,.017)
  ball(fish,ivory,j*.069,.032,.096,.005)
  ball(fish,0xffa538,j*.073,-.01,-.019,.022,.033,.064).rotation.y=-.38*j
  ball(fin,0xffa739,0,.046*j,-.198,.024,.046,.081).rotation.x=.68*j
  for(let i=0;i<4;i++)ball(fish,0xb9efda,j*.071,.024,-.079+.036*i,.008)
 }
 ball(fish,0x329fa1,0,.084,-.057,.023,.038,.065)
 fish.rotation.order='YXZ'
 fish.rotation.y=Math.atan2(travel.x,travel.z)
 moving(fish,t=>{
  const f=clamp((t-cast-delay)/duration)
  fish.visible=f>0&&f<1
  fishPosition(f,fish.position)
  fish.rotation.x=-Math.atan2(fall*(1-2*f),travel.length())
  fish.rotation.z=.216*sin(f*TAU)
 })
 moving(fin,t=>fin.rotation.y=.388*sin(t*26))
 const spray=G(world);spray.name='fish-drops'
 const drops=new T.InstancedMesh(new T.SphereGeometry(1,6,4),new T.MeshPhongMaterial({
  color:0xb0f4ff,specular:0xffffff,shininess:96,transparent:true,opacity:.81,depthWrite:false
 }),26)
 drops.frustumCulled=false;spray.add(drops)
 const at=V(),droplet=new T.Object3D()
 moving(spray,t=>{
  const end=t-cast-delay>duration*.68
  const f=end?1-first:first,age=t-cast-delay-duration*f
  spray.visible=age>0&&age<.553
  if(!spray.visible)return
  fishPosition(f,at)
  spray.position.copy(at)
  for(let i=0;i<drops.count;i++){
   const a=2.4*i,life=.205+.319*(.5+.5*sin(12.16*i)),u=clamp(age/life)
   const v=(end?.53:.395)*(.6+.4*sin(i*2.24)),r=(end?.019:.016)*(.83+.28*sin(i*7.1))
   droplet.position.set(cos(a)*v*age,3.97*age*(life-age),sin(a)*v*age)
   droplet.scale.setScalar(u<1?r*(1-u**4):0);droplet.scale.y*=1.43
   droplet.updateMatrix();drops.setMatrixAt(i,droplet.matrix)
  }
  drops.instanceMatrix.needsUpdate=true
 })
 return ()=>{
  if(now-cast<delay+duration)return
  cast=now
  for(const f of [first,1-first]){
   fishPosition(f,at)
   ripple(at.x,pond.y,at.z,now+delay+duration*f)
  }
 }
}

export function pier(mink){
 const dock=G(world,5.095,-1.279,-1.326,1.97)
 dock.name='east-pier';dock.userData.live=true
 const pitch=1.921/11
 for(let i=0;i<11;i++){
  const x=(i-5)*pitch,back=[-.35,-.35,-.325,-.291,-.266,-.247,-.243,-.202,-.182,-.107,-.067][i]
  const edge=.624+.006*sin(i*2.62)
  box(dock,pick([wood,grain,0xa35f38,0xb4743c]),x,0,(edge+back)/2,pitch-.006,.08,edge-back)
  for(let z of [.551,back+.077])cone(dock,0x5a3424,x,.042,z,.011,.011,.006,7)
 }
 for(const z of [-.011,.505]){
  beam(dock,bark,[-.928,-.096,z],[.928,-.096,z],.12,.101)
  for(const j of [-1,1]){
   const x=j*.733
   rod(dock,wood,[x,-1.18,z],[x,-.038,z],.081,.072,10).name='pier-post'
   for(const y of [-.685,-.66,-.635,-.23,-.205])cone(dock,y<-.3?0x875531:0xd4a358,x,y,z,.084,.084,.023,12)
   beam(dock,bark,[x,-.578,z],[j*.284,-.096,z],.085,.08)
  }
 }
 for(let x of [-.733,.733])beam(dock,bark,[x,-.141,-.093],[x,-.141,.602],.092,.082)
 const angler=human(dock,-.112,.024,.531,-.382,1.157,'oldman',{pier:true})
 oldmanAnglerRig(angler)
 hot(dock,-.112,.479,.531,.645,'Angler','The float just dipped. That silver fish is back!',jumper())
 const x=-.81,z=-.134
 cone(dock,wood,x,.173,z,.089,.099,.266)
 cone(dock,bark,x,.3,z,.12,.119,.035)
 lamp(dock,x,.433,z,.804);light(dock,x,.495,z,.83,1.89)
 const tub=G(dock,.552,.04,.412,.212)
 cone(tub,grain,0,.132,0,.135,.113,.26,13)
 cone(tub,0x482b25,0,.263,0,.121,.121,.006,13)
 for(const y of [.046,.226])cone(tub,pewter,0,y,0,.122+y*.083,.122+y*.083,.026,13)
 for(let i=0;i<12;i++){
  const pt=a=>[.14*cos(a),.202+.164*sin(a),-.034*sin(a)]
  rod(tub,pewter,pt(i*Math.PI/12),pt((i+1)*Math.PI/12),.009)
 }
 for(let k=0;k<4;k++)ring(dock,0xdaa864,-.734,.055+k*.029,.336,.137-.006*k,.017).rotation.x=Math.PI/2
 clownshark()
}

// Sculpted swept-back dorsal shark fin (closed hydrofoil profile with concave trailing edge).
function sharkFinGeometry(){
 const segU=14,segV=12
 const pos=[],cols=[],idx=[]
 const bodyCol=new T.Color(0x5c758a)
 const leadCol=new T.Color(0x4b6377)
 const trailCol=new T.Color(0x839db2)
 const tipCol=new T.Color(0x6e889d)
 const tmp=new T.Color()
 for(let iv=0;iv<=segV;iv++){
  const v=iv/segV
  const y=mix(-.042,.166,v)
  // Graceful swept-back shark leading edge & concave crescent trailing edge.
  const zLead=.054-.048*v-.122*v*v
  const zTrail=-.062+.024*sin(v*Math.PI)-.062*v*v
  const chord=Math.max(.004,zLead-zTrail)
  const halfT=mix(.018,.0038,Math.pow(v,.78))*(iv===segV?.35:1)
  for(let iu=0;iu<=segU;iu++){
   const a=(iu/segU)*TAU
   // Parameterize foil cross-section: s=0 at leading edge, s=1 at trailing edge.
   const s=.5*(1-cos(a))
   const z=mix(zLead,zTrail,s)
   // Hydrofoil thickness peaks near 30% chord from leading edge and tapers cleanly aft.
   const foil=sin(a)*(1-.36*s)*Math.sqrt(Math.max(.02,1-.78*s*s))
   const x=halfT*foil
   pos.push(x,y,z)
   tmp.copy(bodyCol)
   if(s<.28)tmp.lerp(leadCol,(1-s/.28)*.65)
   else if(s>.68)tmp.lerp(trailCol,((s-.68)/.32)*.88)
   tmp.lerp(tipCol,step(.62,1,v)*.32)
   cols.push(tmp.r,tmp.g,tmp.b)
  }
 }
 const stride=segU+1
 for(let iv=0;iv<segV;iv++){
  for(let iu=0;iu<segU;iu++){
   const a=iv*stride+iu,b=a+1,c=a+stride,d=c+1
   idx.push(a,b,d,a,d,c)
  }
 }
 // Close apex cap cleanly.
 const tipIdx=pos.length/3
 pos.push(0,.168,-.118)
 cols.push(tipCol.r,tipCol.g,tipCol.b)
 const topRow=segV*stride
 for(let iu=0;iu<segU;iu++)idx.push(topRow+iu,topRow+iu+1,tipIdx)
 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
 geo.setAttribute('color',new T.Float32BufferAttribute(cols,3))
 geo.setIndex(idx)
 geo.computeVertexNormals()
 return geo
}

// Flat tapered water-wake V-streak ribbon hugging the pond surface.
function wakeStreakGeometry(zStart,zEnd,xStart,xEnd,wStart,wEnd){
 const seg=10,pos=[],idx=[]
 for(let i=0;i<=seg;i++){
  const u=i/seg
  const z=mix(zStart,zEnd,u)
  const curve=u*u*.016
  const x=mix(xStart,xEnd,Math.pow(u,.82))+Math.sign(xEnd)*curve
  const hw=mix(wStart,wEnd,u)*sin(Math.pow(u,.65)*Math.PI*.92+.18)
  pos.push(x-hw,0,z,x+hw,0,z)
  if(i<seg){const k=i*2;idx.push(k,k+2,k+3,k,k+3,k+1)}
 }
 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
 geo.setIndex(idx)
 geo.computeVertexNormals()
 return geo
}

export function clownshark(){
 return district(3141592,()=>{
  const SHARK=0x637d92,SHARK_DEEP=0x50687d,SHARK_BACK=0x5c758a,BELLY=0xd6e4ea
  const WIG_RED=0xd9302a,WIG_YELLOW=0xf2c230,WIG_BLUE=0x2b76d4,WIG_GREEN=0x36a85c
  const NOSE_RED=0xe62028,NOSE_BASE=0x9c161c

 const SCALE=1.65
 const shark=G(world,5.705,pond.y,.745)
 shark.name='clownshark'
 shark.userData.live=true

 // Animated upper head, snout, red clown nose, eyes, and fluffy multi-color clown wig.
 const body=G(shark,0,.012,0,0,SCALE)
 body.name='clownshark-body'
 body.userData.live=true
  // Rounded slate-blue upper shark head & tapered snout breaking the waterline cleanly.
  ball(body,SHARK,0,.022,.038,.069,.068,.088)
  ball(body,SHARK,0,.023,.094,.055,.052,.072)
  ball(body,SHARK,0,.034,.134,.033,.029,.036)
  // Subtle sleek back ridge kissing the water between the head and dorsal fin.
  ball(body,SHARK_BACK,0,.008,-.028,.050,.036,.064)
  // Pale belly-edge waterline rim just kissing the turquoise surface.
  ball(body,BELLY,0,.005,.100,.053,.023,.064)
  for(const j of [-1,1]){
   ball(body,BELLY,j*.044,.003,.046,.027,.019,.060)
   // Friendly upturned cheek/mouth crease just above the pale waterline rim.
   rod(body,0x374c5c,[j*.044,.020,.118],[j*.053,.025,.078],.0046,.0038,6)
   // Subtle brow hood over each eye.
   const brow=ball(body,SHARK_DEEP,j*.044,.071,.095,.017,.009,.021)
   brow.rotation.set(.12,j*.34,-j*.14)
  }

  // Cheerful glossy dark eyes with bright catchlights peeking above the waterline.
  const eyeMat=new T.MeshPhongMaterial({color:0x151b22,specular:0xd8f0ff,shininess:115})
  const eyeGeo=new T.SphereGeometry(.0155,12,10)
  for(const j of [-1,1]){
   const eye=new T.Mesh(eyeGeo,eyeMat)
   eye.position.set(j*.047,.056,.098)
   eye.scale.set(.86,1,1.06)
   eye.castShadow=false
   body.add(eye)
   // Crisp bright primary & tiny secondary catchlights.
   ball(body,0xffffff,j*.055,.062,.106,.0052)
   ball(body,0xeaf7ff,j*.054,.051,.102,.0026)
  }

  // Gleaming shiny round bright-red clown nose perched proudly on the snout tip!
  ball(body,NOSE_BASE,0,.044,.146,.022,.020,.016)
  const noseMat=new T.MeshPhongMaterial({
   color:NOSE_RED,specular:0xffffff,shininess:155,emissive:0x260305
  })
  const nose=new T.Mesh(new T.SphereGeometry(.035,16,12),noseMat)
  nose.name='clownshark-nose'
  nose.position.set(0,.048,.162)
  nose.castShadow=true
  nose.receiveShadow=true
  body.add(nose)

  // Fluffy multi-color curly clown wig crowning the upper head behind the eyes
  // (built strictly with kit ball() tufts so it inherits SSAO & warm maquette lighting!).
  const curls=[
   // Classic billowing side ear-poofs (left & right).
   [-.076,.106,.052,.028,WIG_RED],[-.086,.122,.028,.027,WIG_YELLOW],
   [-.074,.095,.022,.025,WIG_BLUE],[-.078,.134,.056,.025,WIG_GREEN],
   [-.062,.118,.070,.024,WIG_YELLOW],[-.068,.102,-.002,.024,WIG_RED],
   [.076,.106,.052,.028,WIG_BLUE],[.086,.122,.028,.027,WIG_GREEN],
   [.074,.095,.022,.025,WIG_RED],[.078,.134,.056,.025,WIG_YELLOW],
   [.062,.118,.070,.024,WIG_RED],[.068,.102,-.002,.024,WIG_BLUE],
   // Plump arched curly crown behind the brow.
   [-.044,.144,.064,.027,WIG_BLUE],[.044,.144,.064,.027,WIG_GREEN],
   [0,.154,.068,.029,WIG_RED],[-.026,.158,.042,.028,WIG_YELLOW],
   [.026,.158,.042,.028,WIG_BLUE],[0,.164,.026,.027,WIG_GREEN],
   [-.052,.146,.030,.026,WIG_RED],[.052,.146,.030,.026,WIG_YELLOW],
   [-.036,.138,.080,.022,WIG_GREEN],[.036,.138,.080,.022,WIG_RED],
   // Back curly fringe framing the nape cleanly before the dorsal fin.
   [-.040,.132,.002,.025,WIG_GREEN],[.040,.132,.002,.025,WIG_RED],
   [0,.142,-.006,.027,WIG_YELLOW],[-.024,.114,-.014,.024,WIG_BLUE],
   [.024,.114,-.014,.024,WIG_GREEN],[0,.104,-.020,.022,WIG_RED]
  ]
  for(const [cx,cy,cz,r,col] of curls){
   ball(body,col,cx,cy,cz,r,r*.94,r*1.04)
  }

  // Swept-back dorsal shark fin slicing cleanly through the waterline behind the head.
 const finGroup=G(shark,0,.006,-.068*SCALE,0,SCALE)
 finGroup.name='clownshark-fin'
 finGroup.userData.live=true
 mesh(finGroup,sharkFinGeometry(),0xffffff)

 // Subtle trailing water wake hugging the pond surface (transparent, depthWrite: false, no shadow).
 const wake=G(shark,0,.009,0)
 wake.scale.set(SCALE,1,SCALE)
 wake.name='clownshark-wake'
 wake.userData.live=true
  const wakeMat=new T.MeshBasicMaterial({
   color:0xe8fcff,transparent:true,opacity:.46,depthWrite:false,side:T.DoubleSide
  })
  const finWakeMat=new T.MeshBasicMaterial({
   color:0xdcf8ff,transparent:true,opacity:.36,depthWrite:false,side:T.DoubleSide
  })
  for(const j of [-1,1]){
   const s1=new T.Mesh(wakeStreakGeometry(.11,-.22,j*.042,j*.142,.009,.021),wakeMat)
   s1.castShadow=false;s1.receiveShadow=false;s1.raycast=()=>{}
   wake.add(s1)
   const s2=new T.Mesh(wakeStreakGeometry(-.05,-.24,j*.018,j*.088,.006,.014),finWakeMat)
   s2.castShadow=false;s2.receiveShadow=false;s2.raycast=()=>{}
   wake.add(s2)
  }
  const ringGeo=new T.RingGeometry(.052,.068,24)
  ringGeo.rotateX(-Math.PI/2)
  const headRingMat=new T.MeshBasicMaterial({
   color:0xeefeff,transparent:true,opacity:.38,depthWrite:false,side:T.DoubleSide
  })
  const headRing=new T.Mesh(ringGeo,headRingMat)
  headRing.position.set(0,.001,.062)
  headRing.castShadow=false;headRing.receiveShadow=false;headRing.raycast=()=>{}
  wake.add(headRing)
  const finRingMat=new T.MeshBasicMaterial({
   color:0xe6fbff,transparent:true,opacity:.32,depthWrite:false,side:T.DoubleSide
  })
  const finRing=new T.Mesh(ringGeo,finRingMat)
  finRing.position.set(0,.001,-.095)
  finRing.castShadow=false;finRing.receiveShadow=false;finRing.raycast=()=>{}
  wake.add(finRing)

 // Smooth oval swimming orbit strictly inside the open water of the East Pier pond,
 // well clear of the dock overhang, pier pilings, cliff wall, waterfall sheet, east bank rocks, and leaping silver fish.
 const cx=5.705,cz=.745,rx=.042,rz=.115,tilt=-.02
 const ct=cos(tilt),st=sin(tilt)
 let cheer=-20
 hot(shark,0,.18,.03,.45,'Clownshark','Fin up, red nose gleaming — cruising round and round the pond beside the Old Man.',()=>{
  cheer=now
  ripple(shark.position.x,pond.y,shark.position.z,now,.56)
 })

 moving(shark,t=>{
  const a=t*.56+.55
  const ca=cos(a),sa=sin(a)
  const lx=rx*ca,lz=rz*sa
  shark.position.set(cx+lx*ct-lz*st,pond.y,cz+lx*st+lz*ct)
  const dlx=-rx*sa,dlz=rz*ca
  const vx=dlx*ct-dlz*st,vz=dlx*st+dlz*ct
  shark.rotation.y=Math.atan2(vx,vz)
  const excited=step(0,.16,t-cheer)*step(1.35,.45,t-cheer)
  const bob=.022*sin(t*2.35)+.016*excited*sin((t-cheer)*16)
  body.position.y=.012+bob
  body.rotation.y=.065*sin(t*3.1)+.12*excited*sin((t-cheer)*18)
  body.rotation.x=-.030*cos(t*2.35)-.08*excited
  body.rotation.z=-.055+.030*sin(t*2.8)
  finGroup.position.y=.006+.020*sin(t*2.35-.45)+.010*excited*sin((t-cheer)*16-.4)
  finGroup.rotation.y=-.085*sin(t*3.1-.55)-.10*excited*sin((t-cheer)*18-.4)
  finGroup.rotation.z=-.065+.050*sin(t*3.1-.35)
   const p1=(t*.85)%1,p2=(t*.85+.5)%1
   headRing.scale.set(.92+.58*p1,1,1.15+.65*p1)
   headRingMat.opacity=.42*(1-p1)*step(0,.14,p1)
   finRing.scale.set(.78+.56*p2,1,1.02+.62*p2)
   finRingMat.opacity=.36*(1-p2)*step(0,.14,p2)
   wakeMat.opacity=.38+.12*sin(t*3.4)
   finWakeMat.opacity=.28+.10*sin(t*3.4-1.1)
  })
  return shark
 })
}
