import {T,V,G,world,district,box,ball,cone,rod,beam,mesh,ring,grid,wood,bark,grain,ivory,ink,brass,TAU,sin,cos,clamp,mix,step,rand,moving,hot,glow,glows,lamp,light} from './kit.js'
import {MINK_BONES as B} from './folk.js'
import {awning,awningBack} from './awning.js'
import {shopFrame} from './shop.js'
import {daylight} from './flow.js'
const russet=0xa43b21,leather=0x733525,teal=0x235259
const bench={x:0,y:.384,z:.421,width:.821,depth:.53}
const top=bench.y+.04
let activated=-12,now=0
function pull(t){
 const a=t-activated
 return step(0,.24,a)*step(1.09,.63,a)
}

export function apron(body,right){
 const cloth=right?teal:russet
 ball(body,cloth,0,.134,B.chestZ-.103,.173,.182,.114)
 for(let j of [-1,1]){
  rod(body,leather,[.117*j,B.neck.y,B.chestZ-.101],[.1*j,.24,B.chestZ-.021],.018)
  ball(body,brass,.1*j,.238,B.chestZ-.016,.016)
 }
 box(body,cloth,0,.116,B.chestZ+.006,.197,.094,.032)
 box(body,right?0x456970:0xc46a38,0,.159,B.chestZ+.023,.202,.016,.01)
}
export function workArm(p,j,right,{coat,paw:glove}){
 const near=(right?1:-1)===j
 const side=right?1:-1
 const target=near?[side*.319,.523,.536]:[side*.35,top+.052,.299]
 const hand=p.worldToLocal(p.parent.localToWorld(V(...target)))
 const {shoulder,elbow:e}=B
 const elbow=[j*(e.x+.001),B.bodyYStand+e.y+(near?.009:.063),e.z+.033]
 rod(p,coat,[j*(shoulder.x-.003),B.bodyYStand+shoulder.y-.008,shoulder.z+.024],elbow,.08,.067)
 ball(p,coat,...elbow,.068)
 const arm=G(p,...elbow)
 hand.sub(V(...elbow))
 rod(arm,coat,[0,0,0],hand.toArray(),.066,.05)
 const wrist=hand.clone().multiplyScalar(.69)
 rod(arm,right?teal:leather,wrist.toArray(),hand.clone().multiplyScalar(.827).toArray(),.054)
 const paw=ball(arm,glove,...hand.toArray(),.054,.05,.054)
 paw.name='maker-hand'
 if(near){
  paw.name='maker-control'
  moving(arm,t=>arm.rotation.x=.115*pull(t))
 }
}
function shade(g){
 for(const j of [-1,1])for(const k of [-1,1]){
  let h=k<0?1.439:1.396
  const z=k<0?awningBack(j*1.038)+.056:.584
  // Short rear corbel clears the builder's tail where the cliff
  // projects into the stall. Transfer its load to the front upright.
  const corbel=j>0&&k<0
  if(corbel){
   beam(g,bark,[1.038,1.269,z],[1.038,.936,.584],.063,.063)
   beam(g,grain,[1.038,1.304,z],[1.038,1.304,.583],.081,.062)
   ball(g,brass,1.081,1.301,z+.042,.021)
  }
  rod(g,wood,[j*1.038,corbel?1.249:0,z],[j*1.038,h+.111,z],.052).name='awning-post'
  for(let l=0;l<3;l++)cone(g,0xd7ad6d,j*1.038,h+.023*l,z,.063,.063,.018)
  if(!corbel)cone(g,bark,j*1.038,.117,z,.061,.077,.152)
 }
 awning(g)
 rod(g,bark,[-1.038,1.297,.565],[-1.038,1.297,.788],.024)
 rod(g,brass,[-1.038,1.297,.775],[-1.038,1.164,.775],.012)
 lamp(g,-1.038,1.007,.775,.786)
 light(g,-.95,1.024,.823,.33,1.492)
}
function shelving(g){
 // A backboard against the cliff, with storage above the moving tails.
 for(let i=-6;i<=6;i++){
  const h=1.357-.151*cos(Math.PI*Math.max(0,Math.abs(i)*.16-.077)/2.271)
  box(g,i%2?0x72402a:0x643523,i*.16,h*.5,-.036,.157,h,.058)
 }
 for(let j of [-1,1]){
  beam(g,wood,[j*1.035,1.25,-.059],[j*1.035,1.296,awningBack(j*1.035)+.056],.085)
  box(g,grain,j*.656,.354,.026,.625,.053,.149)
  box(g,wood,j*.659,.528,.027,.605,.294,.111)
  for(let i of [-1,1]){
   box(g,0xaa642e,j*.65+i*.143,.53,.09,.26,.234,.028)
   ball(g,brass,j*.65+i*.143,.532,.124,.021)
  }
 }
 box(g,grain,0,.935,.044,.754,.037,.172)
 for(let i=-3;i<=3;i++){
  let h=.131+.061*cos(3*i+.41)
  box(g,[0xa64c2a,0x537274,0xcb8940,0x864022][(i+3)%4],i*.085,.954+h/2,.061,.076,h,.108)
  box(g,ivory,i*.085,.989,.116,.071,.009,.005)
 }
}
function makeHoloMat(hex,opacity=.52,scan=26.,rimPow=1.85,opts={}){
 const c=new T.Color(hex)
 const rimC=new T.Color(opts.rimCol??0xfffaf0)
 const rimMix=opts.rimMix??.38
 const shade=opts.shade??0.
 return new T.ShaderMaterial({
  transparent:true,
  depthWrite:Boolean(opts.depthWrite),
  side:opts.side??T.DoubleSide,
  uniforms:{
   uCol:{value:c},
   uRimCol:{value:rimC},
   uTime:{value:0},
   uAlpha:{value:opacity},
   uFlash:{value:0},
   uScanY:{value:-99},
   uScanBand:{value:0},
   uFade:{value:1.}
  },
  vertexShader:`
   varying vec3 vLocal,vView,vN,vWorldN;
   varying float vWorldY;
   void main(){
    vLocal=position;
    vec4 wp=modelMatrix*vec4(position,1.);
    vWorldY=wp.y;
    vec4 mv=viewMatrix*wp;
    vN=normalMatrix*normal;
    vWorldN=mat3(modelMatrix)*normal;
    vView=-mv.xyz;
    gl_Position=projectionMatrix*mv;
   }`,
  fragmentShader:`
   varying vec3 vLocal,vView,vN,vWorldN;
   varying float vWorldY;
   uniform vec3 uCol,uRimCol;
   uniform float uTime,uAlpha,uFlash,uScanY,uScanBand,uFade;
   void main(){
    vec3 nV=normalize(vView+vec3(0.,0.,1e-5));
    vec3 nN=normalize(vN+vec3(0.,1e-5,0.));
    float ndv=clamp(abs(dot(nV,nN)),0.,1.);
    float rim=pow(1.-ndv,${rimPow.toFixed(2)});
    vec3 wn=normalize(vWorldN+vec3(0.,1e-5,0.));
    float key=max(dot(wn,normalize(vec3(.45,.78,.42))),0.);
    float lightMul=mix(1.,.64+.48*key,${shade.toFixed(2)});
    float scan=.88+.12*sin(vWorldY*${(scan*2.2).toFixed(1)}-uTime*5.6);
    float band=uScanBand*exp(-pow((vWorldY-uScanY)/.026,2.));
    vec3 col=mix(uCol*lightMul,uRimCol,rim*${rimMix.toFixed(2)}+uFlash*.48)*scan;
    col=mix(col,vec3(.24,1.,.92),band*.92);
    float a=clamp((uAlpha*(.54+rim*.74)+uFlash*.22+band*.42)*uFade,0.,.97);
    gl_FragColor=vec4(col*(1.+uFlash*.55+band*.85),a);
   }`
 })
}
function holoMesh(p,geo,mat,x=0,y=0,z=0){
 const m=new T.Mesh(geo,mat)
 m.position.set(x,y,z)
 p.add(m)
 return m
}
function easeOutBack(x){
 const c1=1.70158,c3=c1+1
 return 1+c3*Math.pow(x-1,3)+c1*Math.pow(x-1,2)
}
function buildWatchtower(parent,mats){
 const root=G(parent,0,-.006,0);root.name='holo-watchtower';root.userData.live=true
 const dio=G(root,0,-.155,0);dio.name='watchtower-diorama';dio.userData.live=true

 // Crisp luminous hologram materials with subtle facet shading & cyan/warm edge rim
 const slateMat=makeHoloMat(0x3b4654,.90,34,1.9,{depthWrite:true,shade:.85,rimCol:0x66f5eb,rimMix:.28})
 const cliffMat=makeHoloMat(0x5d6864,.88,34,1.9,{depthWrite:true,shade:.82,rimCol:0x78f5e8,rimMix:.26})
 const mossMat=makeHoloMat(0x4b9952,.89,30,1.85,{depthWrite:true,shade:.80,rimCol:0xa8f7a0,rimMix:.26})
 const stoneMat=makeHoloMat(0xcfa67a,.91,32,1.85,{depthWrite:true,shade:.84,rimCol:0xffe9b5,rimMix:.24})
 const stoneDarkMat=makeHoloMat(0x9a7a58,.90,32,1.9,{depthWrite:true,shade:.84,rimCol:0xffdfa0,rimMix:.24})
 const roofMat=makeHoloMat(0xb84232,.92,30,1.8,{depthWrite:true,shade:.82,rimCol:0xffb080,rimMix:.26})
 const woodMat=makeHoloMat(0x885838,.90,34,1.9,{depthWrite:true,shade:.82,rimCol:0xffcfa0,rimMix:.22})
 const leafMat=makeHoloMat(0x3a8d46,.90,30,1.85,{depthWrite:true,shade:.80,rimCol:0x9ef5b4,rimMix:.26})
 const leafLiteMat=makeHoloMat(0x63b358,.89,30,1.8,{depthWrite:true,shade:.78,rimCol:0xbfffb8,rimMix:.26})
 const ironMat=makeHoloMat(0x28323e,.94,38,1.7,{depthWrite:true,shade:.80,rimCol:0x8cf5ff,rimMix:.32})
 const winMat=new T.MeshBasicMaterial({color:0xffe07d,transparent:true,opacity:.95})
 const bellMat=new T.MeshBasicMaterial({color:0xffca5a,transparent:true,opacity:.94})
 const waterMat=new T.MeshBasicMaterial({color:0x329fa8,transparent:true,opacity:.30,depthWrite:false,side:T.DoubleSide})
 const plinthRingMat=new T.MeshBasicMaterial({color:0x4ff5e6,transparent:true,opacity:.78})
 const orbitRingMat=new T.MeshBasicMaterial({color:0xffad5c,transparent:true,opacity:.52})
 const myMats=[slateMat,cliffMat,mossMat,stoneMat,stoneDarkMat,roofMat,woodMat,leafMat,leafLiteMat,ironMat]
 mats.push(...myMats)
 const basicMats=[
  {m:winMat,op:.95},{m:bellMat,op:.94},{m:waterMat,op:.30},
  {m:plinthRingMat,op:.78},{m:orbitRingMat,op:.52}
 ]

 // Hologram base plinth ring & faint slate-teal cove water disc
 const plinth=holoMesh(dio,new T.TorusGeometry(.162,.0042,6,36),plinthRingMat,0,.002,0)
 plinth.rotation.x=Math.PI/2
 const waterDisc=holoMesh(dio,new T.CircleGeometry(.158,32),waterMat,0,.001,0)
 waterDisc.rotation.x=-Math.PI/2
 const orbitRing=holoMesh(dio,new T.TorusGeometry(.174,.0026,6,42),orbitRingMat,0,.028,0)
 orbitRing.rotation.x=Math.PI/2+.10
 orbitRing.userData.live=true

 // Rocky dark-slate base boulders framing the mound (all inside r <= 0.162)
 const boulderGeo=new T.DodecahedronGeometry(1,0)
 const boulders=[
  [-.112,.022,.058,.044,.026,.038,.2],
  [-.118,.026,-.022,.040,.030,.044,.9],
  [-.076,.024,-.098,.052,.030,.042,1.6],
  [.002,.026,-.112,.054,.034,.044,.4],
  [.084,.026,-.088,.048,.032,.042,2.1],
  [.118,.024,-.014,.042,.028,.046,.7],
  [.108,.020,.066,.038,.024,.036,1.2],
  [-.048,.018,.112,.038,.022,.032,.5],
  [-.090,.016,.092,.028,.018,.026,2.4],
  [.086,.014,.106,.026,.016,.024,1.9]
 ]
 for(const [x,y,z,sx,sy,sz,ry] of boulders){
  const b=holoMesh(dio,boulderGeo,slateMat,x,y,z)
  b.scale.set(sx,sy,sz);b.rotation.set(.18*ry,ry,.12)
 }

 // Tiny wooden dock jutting out at the bottom front (+z)
 const dock=G(dio,.042,.015,.124);dock.rotation.y=-.08
 for(let i=0;i<5;i++){
  holoMesh(dock,new T.BoxGeometry(.052,.0045,.011),woodMat,0,.003,-.020+i*.0125)
 }
 for(const sx of [-.021,.021]){
  holoMesh(dock,new T.BoxGeometry(.007,.007,.064),woodMat,sx,-.002,.005)
  holoMesh(dock,new T.CylinderGeometry(.0042,.0048,.028,6),woodMat,sx,-.007,-.014)
  holoMesh(dock,new T.CylinderGeometry(.0042,.0048,.032,6),woodMat,sx,-.005,.030)
 }
 // Cute dock bollard + tiny warm glowing dock lantern post
 holoMesh(dock,new T.CylinderGeometry(.0035,.0042,.016,6),ironMat,-.021,.012,.030)
 holoMesh(dock,new T.CylinderGeometry(.0022,.0028,.030,6),woodMat,.021,.019,.030)
 holoMesh(dock,new T.SphereGeometry(.0065,8,6),winMat,.021,.036,.030)

 // Sculpted cliff core & mossy green cliff mound terraces
 const coreRock=holoMesh(dio,new T.CylinderGeometry(.092,.118,.082,9),cliffMat,-.006,.042,-.018)
 coreRock.rotation.y=.35
 const towerBaseRock=holoMesh(dio,new T.CylinderGeometry(.066,.082,.094,8),cliffMat,.028,.058,-.032)
 towerBaseRock.rotation.y=.22
 const moundLeft=holoMesh(dio,new T.SphereGeometry(.088,12,8),mossMat,-.054,.054,-.006)
 moundLeft.scale.set(1.06,.56,.96)
 const moundTop=holoMesh(dio,new T.SphereGeometry(.078,12,8),mossMat,.026,.076,-.030)
 moundTop.scale.set(1.06,.56,.96)
 const moundBack=holoMesh(dio,new T.SphereGeometry(.070,10,7),mossMat,-.028,.070,-.078)
 moundBack.scale.set(1.12,.52,.88)
 // Crisp grassy flat terrace shelves for cottage & watchtower base
 holoMesh(dio,new T.CylinderGeometry(.058,.064,.014,8),mossMat,-.056,.090,-.006)
 holoMesh(dio,new T.CylinderGeometry(.062,.068,.014,8),mossMat,.028,.110,-.030)

 // Steep curving zigzag stone staircase climbing up the front of the cliff mound
 const stairGrp=G(dio)
 const stepGeo=new T.BoxGeometry(.032,.0085,.017)
 const railPostGeo=new T.BoxGeometry(.006,.016,.006)
 // Lower flight: from dock landing (0.042, 0.020, 0.106) diagonally up-left to (-0.048, 0.060, 0.078)
 for(let i=0;i<6;i++){
  const f=i/5
  const sx=.040*(1-f)-.048*f
  const sy=.022+.038*f
  const sz=.104*(1-f)+.078*f+.012*sin(f*Math.PI)
  const st=holoMesh(stairGrp,stepGeo,i%2?stoneMat:stoneDarkMat,sx,sy,sz)
  st.rotation.y=.30
  // Solid masonry riser block underneath so steps anchor cleanly to the cliff
  holoMesh(stairGrp,new T.BoxGeometry(.030,sy,.016),cliffMat,sx,sy*.5,sz-.002).rotation.y=.30
  if(i===0||i===3){
   holoMesh(stairGrp,railPostGeo,stoneDarkMat,sx+.012,sy+.009,sz+.008)
  }
 }
 // Mid cliff landing pad + corner parapet post
 holoMesh(stairGrp,new T.BoxGeometry(.044,.010,.034),stoneDarkMat,-.056,.060,.072).rotation.y=.18
 holoMesh(stairGrp,new T.BoxGeometry(.038,.056,.028),cliffMat,-.056,.028,.070).rotation.y=.18
 holoMesh(stairGrp,new T.BoxGeometry(.009,.022,.009),stoneMat,-.074,.072,.082)
 // Upper flight: zigzags sharply back up-right to watchtower doorway (0.028, 0.114, 0.022)
 for(let i=0;i<6;i++){
  const f=i/5
  const sx=-.044*(1-f)+.028*f
  const sy=.066+.046*f
  const sz=.066*(1-f)+.022*f+.008*sin(f*Math.PI)
  const st=holoMesh(stairGrp,stepGeo,i%2?stoneDarkMat:stoneMat,sx,sy,sz)
  st.rotation.y=-.52
  holoMesh(stairGrp,new T.BoxGeometry(.028,sy*.6,.016),cliffMat,sx,sy*.48,sz-.004).rotation.y=-.52
  if(i===2||i===5){
   holoMesh(stairGrp,railPostGeo,stoneDarkMat,sx-.012,sy+.009,sz+.008)
  }
 }

 // 3 tiny leafy green trees perched on the grassy mound
 const trees=[
  [-.104,.078,-.028,1.02,leafMat,leafLiteMat],
  [-.044,.104,-.096,1.12,leafLiteMat,leafMat],
  [.102,.072,.016,.92,leafMat,leafLiteMat]
 ]
 for(const [tx,ty,tz,sc,m1,m2] of trees){
  const tr=G(dio,tx,ty,tz,0,sc)
  holoMesh(tr,new T.CylinderGeometry(.0055,.0085,.036,6),woodMat,0,.018,0)
  holoMesh(tr,new T.IcosahedronGeometry(.026,1),m1,0,.048,0).scale.set(1.05,1.12,.98)
  holoMesh(tr,new T.IcosahedronGeometry(.018,0),m2,.014,.040,.009)
  holoMesh(tr,new T.IcosahedronGeometry(.016,0),m2,-.012,.062,-.006)
 }

 // Cozy gabled stone cottage beside the watchtower base
 const cottage=G(dio,-.054,.095,-.008,.24)
 const cW=.068,cH=.050,cD=.054
 holoMesh(cottage,new T.BoxGeometry(cW+.006,.012,cD+.006),stoneDarkMat,0,.006,0)
 holoMesh(cottage,new T.BoxGeometry(cW,cH,cD),stoneMat,0,.012+cH*.5,0)
 // Crisp stone gable triangle infill so pitched roof seals cleanly
 const gableShape=new T.Shape()
 gableShape.moveTo(-cW*.5,0);gableShape.lineTo(cW*.5,0);gableShape.lineTo(0,.032);gableShape.closePath()
 const gableGeo=new T.ExtrudeGeometry(gableShape,{depth:cD,bevelEnabled:false})
 gableGeo.translate(0,0,-cD*.5)
 holoMesh(cottage,gableGeo,stoneMat,0,.012+cH,0)
 // Pitched crimson-terracotta roof slabs (0xb84232) + ridge cap + tiny chimney
 const slopeLen=Math.hypot(cW*.5+.009,.034)
 const slopeAng=Math.atan2(.034,cW*.5+.009)
 for(const s of [-1,1]){
  const rf=holoMesh(cottage,new T.BoxGeometry(slopeLen,.0075,cD+.016),roofMat,s*(cW*.25+.004),.012+cH+.0165,0)
  rf.rotation.z=-s*slopeAng
 }
 holoMesh(cottage,new T.BoxGeometry(.010,.007,cD+.018),stoneDarkMat,0,.012+cH+.033,0)
 holoMesh(cottage,new T.BoxGeometry(.012,.030,.012),stoneDarkMat,-.018,.012+cH+.030,-.012)
 holoMesh(cottage,new T.BoxGeometry(.016,.005,.016),slateMat,-.018,.012+cH+.046,-.012)
 // Arched dark-wood door & warm glowing amber cottage windows
 holoMesh(cottage,new T.BoxGeometry(.015,.024,.005),woodMat,.012,.024,cD*.5+.002)
 holoMesh(cottage,new T.BoxGeometry(.013,.013,.005),winMat,-.016,.038,cD*.5+.002)
 holoMesh(cottage,new T.BoxGeometry(.012,.012,.005),winMat,0,.012+cH+.011,cD*.5+.002)
 holoMesh(cottage,new T.BoxGeometry(.005,.012,.013),winMat,-cW*.5-.002,.038,.002)

 // Tall octagonal stone watchtower (0xcfa67a) anchored at cliff crown
 const tower=G(dio,.028,.112,-.030)
 // Battered stone plinth
 holoMesh(tower,new T.CylinderGeometry(.047,.055,.030,8),stoneDarkMat,0,.015,0)
 // Main tall octagonal stone shaft
 holoMesh(tower,new T.CylinderGeometry(.040,.046,.116,8),stoneMat,0,.086,0)
 // Base arched wood doorway facing the top of the stairs + glowing slit windows
 const door=holoMesh(tower,new T.BoxGeometry(.018,.028,.007),woodMat,0,.028,.044)
 door.rotation.y=-.08
 for(let i=0;i<3;i++){
  const a=i*(TAU/3)+.4
  const w=holoMesh(tower,new T.BoxGeometry(.0075,.020,.006),winMat,Math.sin(a)*.042,.082+i*.018,Math.cos(a)*.042)
  w.rotation.y=a
 }
 // Corbel ring & overhanging octagonal belfry gallery deck + low parapet rim
 holoMesh(tower,new T.CylinderGeometry(.049,.040,.012,8),stoneDarkMat,0,.146,0)
 holoMesh(tower,new T.CylinderGeometry(.054,.051,.010,8),stoneMat,0,.156,0)
 const parapet=holoMesh(tower,new T.TorusGeometry(.049,.0048,6,8),stoneDarkMat,0,.163,0)
 parapet.rotation.x=Math.PI/2;parapet.rotation.z=Math.PI/8
 // Open belfry gallery — 4 sturdy corner pillars leaving wide open light gaps!
 for(const px of [-1,1])for(const pz of [-1,1]){
  holoMesh(tower,new T.CylinderGeometry(.0055,.0065,.040,6),stoneMat,px*.029,.182,pz*.029)
 }
 // Tiny hanging brass bell/lantern inside the open belfry
 const bell=holoMesh(tower,new T.ConeGeometry(.011,.016,8),bellMat,0,.180,0)
 bell.userData.live=true
 // Pointed crimson-terracotta conical turret spire (0xb84232) + dark iron finial
 holoMesh(tower,new T.CylinderGeometry(.050,.061,.010,8),roofMat,0,.205,0)
 holoMesh(tower,new T.ConeGeometry(.051,.054,8),roofMat,0,.237,0)
 // Dark iron finial needle & bead crowning height ~0.382 above plinth!
 holoMesh(tower,new T.CylinderGeometry(.0020,.0034,.019,6),ironMat,0,.268,0)
 holoMesh(tower,new T.SphereGeometry(.0052,8,6),ironMat,0,.262,0)
 holoMesh(tower,new T.SphereGeometry(.0036,8,6),ironMat,0,.279,0)

 return {
  root,
  setFade(f){
   for(const b of basicMats)b.m.opacity=b.op*f
   for(const sm of myMats)sm.uniforms.uFade.value=f
  },
  update(t){
   orbitRing.rotation.z=t*.65
   orbitRing.position.y=.028+.005*sin(t*2.1)
   bell.rotation.z=.18*sin(t*2.8)
  }
 }
}
function buildJensen(parent,mats){
 const root=G(parent,0,-.008,0);root.name='holo-jensen';root.userData.live=true
 // Double glowing emerald-turquoise pedestal rings under Jensen's boots
 const baseRingMat=new T.MeshBasicMaterial({color:0x76b900,transparent:true,opacity:.86})
 const baseRing2Mat=new T.MeshBasicMaterial({color:0x3bf0da,transparent:true,opacity:.68})
 const plinth=holoMesh(root,new T.TorusGeometry(.092,.0042,6,32),baseRingMat,0,-.148,0)
 plinth.rotation.x=Math.PI/2
 const plinth2=holoMesh(root,new T.TorusGeometry(.116,.0026,6,36),baseRing2Mat,0,-.148,0)
 plinth2.rotation.x=Math.PI/2

 // Tiny figure of Jensen Huang (total height ~0.330 from y=0 boots to y=0.330 hair)
 const fig=G(root,0,-.148,0);fig.name='jensen-figure';fig.userData.live=true

 // Iconic glossy black leather jacket (real MeshPhongMaterial with crisp specular highlights!)
 const jacketMat=new T.MeshPhongMaterial({
  color:0x16181d,specular:0xcbd8e6,shininess:148,
  emissive:0x0b1c14,emissiveIntensity:.24,
  transparent:true,opacity:.96
 })
 const rimShellMat=makeHoloMat(0x45f298,.18,28,2.3,{side:T.BackSide,rimCol:0x76ff88,rimMix:.65})
 const teeMat=new T.MeshPhongMaterial({color:0x1f242c,specular:0x3b4552,shininess:18,transparent:true,opacity:.96})
 const jeansMat=new T.MeshPhongMaterial({color:0x262930,specular:0x4a5260,shininess:20,transparent:true,opacity:.96})
 const silverMat=new T.MeshPhongMaterial({color:0xb8c4d0,specular:0xffffff,shininess:140,emissive:0x26323e,emissiveIntensity:.22,transparent:true,opacity:.96})
 const skinMat=new T.MeshPhongMaterial({color:0xe5b896,specular:0xffdfbe,shininess:24,emissive:0x221006,emissiveIntensity:.10,transparent:true,opacity:.96})
 const smileMat=new T.MeshBasicMaterial({color:0x915b44,transparent:true,opacity:.92})
 const glassFrameMat=new T.MeshPhongMaterial({color:0x2b303a,specular:0x90a4b8,shininess:110,transparent:true,opacity:.96})
 const glassLensMat=new T.MeshBasicMaterial({color:0x9ff6ff,transparent:true,opacity:.36})
 const hairMat=new T.MeshPhongMaterial({color:0xd6dae0,specular:0xffffff,shininess:65,emissive:0x1c2228,emissiveIntensity:.18,transparent:true,opacity:.96})
 const hairDarkMat=new T.MeshPhongMaterial({color:0x9ba3b0,specular:0xe0e8f0,shininess:52,transparent:true,opacity:.95})
 const gpuPcbMat=new T.MeshPhongMaterial({color:0x76b900,emissive:0x58a800,emissiveIntensity:.95,specular:0xd9ff7a,shininess:110,transparent:true,opacity:.95})
 const gpuEdgeMat=new T.MeshBasicMaterial({color:0xa8ff44,transparent:true,opacity:.92})
 const gpuShroudMat=new T.MeshPhongMaterial({color:0x282f36,specular:0xb8c8d8,shininess:120,transparent:true,opacity:.96})
 const gpuGoldMat=new T.MeshPhongMaterial({color:0xf5c84c,emissive:0x5a4000,emissiveIntensity:.35,specular:0xfff0a0,shininess:120,transparent:true,opacity:.96})
 const gpuAuraMat=makeHoloMat(0x76ff2b,.22,20,1.6,{rimCol:0xbcff66,rimMix:.6})
 const myMats=[rimShellMat,gpuAuraMat]
 mats.push(...myMats)
 const fadeMats=[
  {m:baseRingMat,op:.86},{m:baseRing2Mat,op:.68},{m:jacketMat,op:.96},{m:teeMat,op:.96},
  {m:jeansMat,op:.96},{m:silverMat,op:.96},{m:skinMat,op:.96},{m:smileMat,op:.92},
  {m:glassFrameMat,op:.96},{m:glassLensMat,op:.36},{m:hairMat,op:.96},{m:hairDarkMat,op:.95},
  {m:gpuPcbMat,op:.95},{m:gpuEdgeMat,op:.92},{m:gpuShroudMat,op:.96},{m:gpuGoldMat,op:.96}
 ]

 // Dark jeans & boots (standing confident stance)
 for(const s of [-1,1]){
  // Boot sole & toe
  const boot=holoMesh(fig,new T.BoxGeometry(.032,.024,.052),jeansMat,s*.026,.012,.010)
  boot.rotation.y=s*.10
  holoMesh(fig,new T.CylinderGeometry(.016,.0145,.020,8),jacketMat,s*.026,.024,0)
  // Slim dark denim leg
  holoMesh(fig,new T.CylinderGeometry(.021,.0175,.110,10),jeansMat,s*.026,.082,0)
 }
 // Pelvis / hips + belt & subtle silver buckle
 holoMesh(fig,new T.BoxGeometry(.088,.028,.048),jeansMat,0,.134,0)
 holoMesh(fig,new T.BoxGeometry(.092,.010,.052),jacketMat,0,.145,0)
 holoMesh(fig,new T.BoxGeometry(.016,.011,.006),silverMat,0,.145,.027)

 // Inner dark crewneck tee chest panel
 holoMesh(fig,new T.BoxGeometry(.060,.096,.042),teeMat,0,.194,.003)
 // Iconic glossy black leather jacket panels (left & right + solid back + collar)
 const torso=G(fig)
 holoMesh(torso,new T.BoxGeometry(.096,.098,.042),jacketMat,0,.194,-.006)
 holoMesh(torso,new T.BoxGeometry(.034,.098,.024),jacketMat,-.032,.194,.016)
 holoMesh(torso,new T.BoxGeometry(.034,.098,.024),jacketMat,.032,.194,.016)
 // Subtle emerald hologram rim silhouette halo behind jacket
 holoMesh(torso,new T.BoxGeometry(.108,.108,.058),rimShellMat,0,.196,.001)
 // Rounded leather shoulder caps for crisp jacket silhouette
 for(const s of [-1,1]){
  holoMesh(torso,new T.SphereGeometry(.026,10,8),jacketMat,s*.052,.232,0).scale.set(1.0,.92,.96)
 }
 // Leather stand-collar band hugging neck
 const collar=holoMesh(torso,new T.CylinderGeometry(.030,.034,.020,12,1,true),jacketMat,0,.246,-.003)
 collar.rotation.y=Math.PI
 holoMesh(torso,new T.TorusGeometry(.030,.0055,6,14,Math.PI*1.45),jacketMat,0,.252,-.002).rotation.set(Math.PI/2,0,Math.PI*.77)

 // Crisp angled SILVER ZIPPER LINE & LAPELS (0xb8c4d0)!
 const zipLine=holoMesh(torso,new T.BoxGeometry(.0042,.088,.0045),silverMat,.017,.194,.029)
 zipLine.rotation.z=-.07
 // Silver zipper pull tab
 holoMesh(torso,new T.BoxGeometry(.006,.009,.006),silverMat,.018,.224,.031)
 // Left & right angled silver-trimmed jacket lapels framing the dark tee
 const lapelL=holoMesh(torso,new T.BoxGeometry(.012,.042,.005),silverMat,-.021,.222,.029)
 lapelL.rotation.set(0,-.14,.34)
 const lapelR=holoMesh(torso,new T.BoxGeometry(.012,.042,.005),silverMat,.021,.222,.029)
 lapelR.rotation.set(0,.14,-.34)
 // Diagonal chest pocket silver zipper line
 const pocketZip=holoMesh(torso,new T.BoxGeometry(.018,.0035,.004),silverMat,-.031,.204,.029)
 pocketZip.rotation.z=.22

 // Left arm — relaxed confident pose at his side
 const armL=G(fig,-.055,.230,0)
 holoMesh(armL,new T.CylinderGeometry(.017,.0145,.058,9),jacketMat,-.010,-.028,.004).rotation.z=-.18
 holoMesh(armL,new T.SphereGeometry(.015,8,6),jacketMat,-.016,-.055,.008)
 holoMesh(armL,new T.CylinderGeometry(.0145,.0125,.052,9),jacketMat,-.016,-.078,.020).rotation.x=-.42
 holoMesh(armL,new T.BoxGeometry(.0035,.012,.004),silverMat,-.027,-.091,.028).rotation.x=-.42
 holoMesh(armL,new T.SphereGeometry(.0135,8,6),skinMat,-.016,-.100,.034).scale.set(.95,1.0,1.15)

 // Right arm — RAISED PROUDLY presenting the glowing emerald-green GPU card!
 const gpuArm=G(fig,.055,.230,0);gpuArm.name='jensen-gpu-arm';gpuArm.userData.live=true
 const segCyl=(p,a,b,rTop,rBot,mat)=>{
  const va=V(...a),vb=V(...b),d=vb.clone().sub(va),len=d.length()
  const m=new T.Mesh(new T.CylinderGeometry(rTop,rBot,len,9),mat)
  m.position.copy(va).add(vb).multiplyScalar(.5)
  m.quaternion.setFromUnitVectors(V(0,1,0),d.normalize())
  p.add(m);return m
 }
 const shPt=[0,0,0],elPt=[.042,-.018,.026],hnPt=[.056,.034,.068]
 segCyl(gpuArm,elPt,shPt,.0175,.0145,jacketMat)
 holoMesh(gpuArm,new T.SphereGeometry(.0155,8,6),jacketMat,...elPt)
 segCyl(gpuArm,hnPt,elPt,.0125,.015,jacketMat)
 // Crisp silver cuff zipper near wrist
 const cuffZip=holoMesh(gpuArm,new T.BoxGeometry(.0035,.012,.004),silverMat,.064,.025,.060)
 cuffZip.quaternion.setFromUnitVectors(V(0,1,0),V(...hnPt).sub(V(...elPt)).normalize())
 // Hand gripping bottom corner of the GPU card
 holoMesh(gpuArm,new T.SphereGeometry(.0145,8,6),skinMat,...hnPt).scale.set(1.05,.9,1.12)

 // Glowing Emerald-Green GPU / Silicon Card (0x76b900) held proudly high!
 const gpu=G(gpuArm,.074,.064,.076);gpu.name='jensen-gpu';gpu.userData.live=true
 gpu.rotation.set(-.18,.28,.10)
 // Vibrant glowing emerald PCB body
 holoMesh(gpu,new T.BoxGeometry(.094,.046,.012),gpuPcbMat,0,0,0)
 // Glowing emerald edge frame strips
 for(const sy of [-1,1])holoMesh(gpu,new T.BoxGeometry(.097,.0042,.0145),gpuEdgeMat,0,sy*.023,0)
 for(const sx of [-1,1])holoMesh(gpu,new T.BoxGeometry(.0042,.049,.0145),gpuEdgeMat,sx*.047,0,0)
 // Faint glowing emerald hologram aura around the GPU
 holoMesh(gpu,new T.BoxGeometry(.104,.056,.022),gpuAuraMat,0,0,0)
 // Metallic dark-titanium heatsink shroud inset & cooling fin ribs on both sides
 for(const sz of [-1,1]){
  holoMesh(gpu,new T.BoxGeometry(.060,.032,.0032),gpuShroudMat,-.010,.001,sz*.0068)
  for(let i=-1;i<=1;i++){
   holoMesh(gpu,new T.BoxGeometry(.024,.003,.002),silverMat,-.025,i*.008,sz*.0086)
  }
 }
 // Tiny metallic circular heatsink fan with spinning rotor blades!
 const fanRing=holoMesh(gpu,new T.TorusGeometry(.0135,.0022,6,18),silverMat,.023,0,.0076)
 const fanHub=G(gpu,.023,0,.0084);fanHub.userData.live=true
 holoMesh(fanHub,new T.CylinderGeometry(.0042,.0042,.003,8),silverMat).rotation.x=Math.PI/2
 for(let i=0;i<5;i++){
  const a=i*TAU/5
  const blade=holoMesh(fanHub,new T.BoxGeometry(.010,.0028,.0018),gpuEdgeMat,Math.cos(a)*.007,Math.sin(a)*.007,0)
  blade.rotation.z=a+.35
 }
 // Silver PCIe I/O bracket & glowing gold PCIe contact fingers at bottom edge
 holoMesh(gpu,new T.BoxGeometry(.0055,.058,.015),silverMat,-.050,-.004,0)
 holoMesh(gpu,new T.BoxGeometry(.062,.007,.007),gpuGoldMat,.004,-.026,0)
 // Mirror fan hub glow ring on back side so GPU reads brightly across full 360 rotation
 const fanBack=holoMesh(gpu,new T.TorusGeometry(.0135,.0022,6,18),silverMat,.023,0,-.0076)
 fanBack.rotation.y=Math.PI

 // Head, warm skin face, sleek rectangular glasses, & swept-back silver hair
 const head=G(fig,0,.246,.002);head.name='jensen-head';head.userData.live=true
 // Warm neck
 holoMesh(head,new T.CylinderGeometry(.0165,.0185,.022,10),skinMat,0,.008,0)
 // Sculpted head oval
 holoMesh(head,new T.SphereGeometry(.038,14,12),skinMat,0,.042,.002).scale.set(.96,1.10,.98)
 // Ears
 for(const s of [-1,1]){
  holoMesh(head,new T.SphereGeometry(.0095,8,6),skinMat,s*.036,.042,-.002).scale.set(.52,.95,.72)
 }
 // Subtle nose ridge + tiny friendly confident smile
 holoMesh(head,new T.BoxGeometry(.0075,.013,.010),skinMat,0,.040,.037)
 const smile=holoMesh(head,new T.TorusGeometry(.0095,.0018,6,12,Math.PI),smileMat,0,.028,.033)
 smile.rotation.z=Math.PI

 // Sleek rectangular glasses (0x2b303a) with glossy cyan lens glints
 for(const s of [-1,1]){
  const gx=s*.0135,gy=.047,gz=.036
  // Frame perimeter bars
  holoMesh(head,new T.BoxGeometry(.020,.0028,.0032),glassFrameMat,gx,gy+.0052,gz)
  holoMesh(head,new T.BoxGeometry(.020,.0028,.0032),glassFrameMat,gx,gy-.0052,gz)
  holoMesh(head,new T.BoxGeometry(.0028,.0125,.0032),glassFrameMat,gx-.009,gy,gz)
  holoMesh(head,new T.BoxGeometry(.0028,.0125,.0032),glassFrameMat,gx+.009,gy,gz)
  // Subtle reflective lens
  holoMesh(head,new T.BoxGeometry(.0165,.0085,.0018),glassLensMat,gx,gy,gz-.0006)
  // Temple arm back to ear
  holoMesh(head,new T.BoxGeometry(.0024,.0026,.038),glassFrameMat,s*.030,gy,.016).rotation.y=-s*.18
 }
 // Glasses bridge bar
 holoMesh(head,new T.BoxGeometry(.008,.0026,.0032),glassFrameMat,0,.048,.037)

 // Swept-back silver / salt-and-pepper hair (0xd6dae0)!
 // Main full swept crown sitting nicely atop forehead & wrapping back
 const crown=holoMesh(head,new T.SphereGeometry(.0385,14,10),hairMat,0,.058,-.008)
 crown.scale.set(1.02,.76,1.08);crown.rotation.x=-.24
 // Slightly raised swept-back pompadour front volume
 const frontWave=holoMesh(head,new T.SphereGeometry(.026,12,8),hairMat,0,.074,.012)
 frontWave.scale.set(1.22,.56,.88);frontWave.rotation.x=-.38
 // Sculpted swept-back ridge crests along the crown for crisp iconic silhouette
 for(const rx of [-.014,0,.014]){
  const ridge=holoMesh(head,new T.BoxGeometry(.0095,.010,.050),hairMat,rx,.079,-.005)
  ridge.rotation.x=-.24
 }
 // Salt-and-pepper side sweeps & tapered nape wrapping cleanly behind ears
 for(const s of [-1,1]){
  const sideSweep=holoMesh(head,new T.SphereGeometry(.020,10,8),hairDarkMat,s*.029,.055,-.010)
  sideSweep.scale.set(.62,.92,1.25);sideSweep.rotation.x=-.20
 }
 holoMesh(head,new T.SphereGeometry(.028,10,8),hairDarkMat,0,.040,-.028).scale.set(1.12,.92,.78)

 return {
  root,
  setFade(f){
   for(const fm of fadeMats)fm.m.opacity=fm.op*f
   for(const sm of myMats)sm.uniforms.uFade.value=f
  },
  update(t){
   // Subtle proud presentation motion + spinning GPU cooling fan!
   fig.position.y=-.148+.009*sin(t*2.4)
   head.rotation.y=.12*sin(t*1.65)
   head.rotation.x=-.04+.035*sin(t*2.1)
   gpuArm.rotation.x=-.05+.07*sin(t*2.6)
   gpuArm.rotation.z=.03*sin(t*2.0)
   fanHub.rotation.z=t*9.5
   gpuPcbMat.emissiveIntensity=.82+.28*sin(t*4.6)
   plinth.scale.setScalar(1+.04*sin(t*2.8))
   plinth2.scale.setScalar(1-.03*sin(t*2.8))
  }
 }
}
function buildMiniMink(parent,mats){
 const root=G(parent,0,-.012,0);root.name='holo-mink';root.userData.live=true
 const orangeMat=makeHoloMat(0xff7f2a,.78,34,1.65)
 const creamMat=makeHoloMat(0xffe7c2,.68,34,1.5)
 const turqMat=makeHoloMat(0x38f2e4,.72,30,1.5)
 const eyeMat=new T.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:1})
 const baseRingMat=new T.MeshBasicMaterial({color:0x38f2e4,transparent:true,opacity:.72})
 const myMats=[orangeMat,creamMat,turqMat]
 mats.push(...myMats)
 const fig=G(root,0,-.112,0,0,.31);fig.userData.live=true
 // Glowing base disc ring beneath paws
 const plinth=holoMesh(root,new T.TorusGeometry(.088,.0045,6,28),baseRingMat,0,-.112,0)
 plinth.rotation.x=Math.PI/2
 // Sleek mustelid torso, neck, cream belly wrap
 holoMesh(fig,new T.SphereGeometry(.16,14,10),orangeMat,0,.25,-.02).scale.set(1.04,.94,1.02)
 holoMesh(fig,new T.CylinderGeometry(.125,.155,.26,14),orangeMat,0,.38,0)
 holoMesh(fig,new T.CylinderGeometry(.075,.092,.14,12),orangeMat,0,.54,.02)
 holoMesh(fig,new T.SphereGeometry(.11,12,8),creamMat,0,.36,.072).scale.set(.95,1.25,.72)
 // Legs & dark/turquoise paws
 for(const s of [-1,1]){
  holoMesh(fig,new T.CylinderGeometry(.055,.046,.21,10),orangeMat,s*.10,.11,0)
  holoMesh(fig,new T.SphereGeometry(.055,10,7),turqMat,s*.10,.025,.042).scale.set(1.,.72,1.45)
  // Raised welcoming paws
  const arm=holoMesh(fig,new T.CylinderGeometry(.044,.034,.22,8),orangeMat,s*.165,.38,.085)
  arm.rotation.set(-.58,0,-s*.46)
  holoMesh(fig,new T.SphereGeometry(.038,8,6),turqMat,s*.215,.45,.155)
 }
 // Sculpted head, muzzle, ears, bright eyes, turquoise nose/collar
 const head=G(fig,0,.69,.04)
 holoMesh(head,new T.SphereGeometry(.155,14,10),orangeMat,0,.02,0).scale.set(1.0,.92,1.12)
 const snout=holoMesh(head,new T.CylinderGeometry(.046,.092,.21,12),orangeMat,0,-.01,.16)
 snout.rotation.x=Math.PI/2
 holoMesh(head,new T.SphereGeometry(.065,10,7),creamMat,0,-.05,.15).scale.set(1.1,.72,1.25)
 holoMesh(head,new T.SphereGeometry(.034,8,6),turqMat,0,0,.26)
 for(const s of [-1,1]){
  holoMesh(head,new T.SphereGeometry(.052,8,6),orangeMat,s*.13,.12,-.03).scale.set(1.,.95,.62)
  holoMesh(head,new T.SphereGeometry(.030,8,6),turqMat,s*.13,.12,-.01).scale.set(1.,.9,.45)
  holoMesh(head,new T.SphereGeometry(.024,8,6),eyeMat,s*.085,.045,.142)
 }
 // Glowing scarf/collar ring
 const collar=holoMesh(fig,new T.TorusGeometry(.112,.018,6,18),turqMat,0,.52,.01)
 collar.rotation.x=Math.PI/2
 // Signature sweeping S-curved tail with turquoise tip
 const tailPts=[[0,.22,-.12],[.06,.16,-.26],[.16,.11,-.34],[.28,.14,-.30],[.34,.22,-.20]]
 const tailCurve=new T.CatmullRomCurve3(tailPts.map(p=>V(...p)))
 holoMesh(fig,new T.TubeGeometry(tailCurve,18,.048,8,false),orangeMat)
 holoMesh(fig,new T.SphereGeometry(.048,10,7),turqMat,.34,.22,-.20)
 return {
  root,
  setFade(f){
   eyeMat.opacity=f
   baseRingMat.opacity=.72*f
   for(const sm of myMats)sm.uniforms.uFade.value=f
  },
  update(t){
   fig.rotation.y=sin(t*.75)*.38
   fig.position.y=-.112+.014*sin(t*2.8)
   plinth.scale.setScalar(1+.05*sin(t*2.8))
  }
 }
}
const HOLO_CYCLE=4.5
const HOLO_COLORS=[0xf08c4a,0x3de878,0xff9d36]
function engine(g){
 const centerY=.755,pedestalZ=.416
 // Glowing brass emitter collar & liquid-software energy ring seated on the pedestal pad
 const emitter=G(g,0,.493,pedestalZ);emitter.userData.live=true
 holoMesh(emitter,new T.TorusGeometry(.134,.0085,8,32),new T.MeshPhongMaterial({color:brass,shininess:95,specular:0xffe8b0})).rotation.x=Math.PI/2
 const emitRingMat=new T.MeshBasicMaterial({color:HOLO_COLORS[0],transparent:true,opacity:.9})
 const emitRing=holoMesh(emitter,new T.TorusGeometry(.112,.007,6,32),emitRingMat,0,.008,0)
 emitRing.rotation.x=Math.PI/2
 // Soft rising holographic projection cone beam
 const beamMat=new T.ShaderMaterial({
  transparent:true,depthWrite:false,side:T.DoubleSide,blending:T.AdditiveBlending,
  uniforms:{uCol:{value:new T.Color(HOLO_COLORS[0])},uTime:{value:0},uBoost:{value:0}},
  vertexShader:`varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:`
   varying vec2 vUv;uniform vec3 uCol;uniform float uTime,uBoost;
   void main(){
    float fade=smoothstep(0.,.14,vUv.y)*(1.-smoothstep(.35,1.,vUv.y));
    float scan=.72+.28*sin(vUv.y*34.-uTime*5.2);
    float a=fade*scan*(.11+uBoost*.18);
    gl_FragColor=vec4(uCol,a);
   }`
 })
 const beamCone=holoMesh(g,new T.CylinderGeometry(.185,.108,.40,24,1,true),beamMat,0,.69,pedestalZ)
 beamCone.userData.live=true

 // Rising glowing turquoise horizontal hologram scan-ring sweeping bottom -> top on morph
 const scanRing=G(g,0,centerY-.16,pedestalZ);scanRing.name='holo-scan-ring';scanRing.userData.live=true
 const scanMainMat=new T.MeshBasicMaterial({color:0x38f8ec,transparent:true,opacity:0,blending:T.AdditiveBlending,depthWrite:false})
 const scanEchoMat=new T.MeshBasicMaterial({color:0x9afff6,transparent:true,opacity:0,blending:T.AdditiveBlending,depthWrite:false})
 const scanDiscMat=new T.MeshBasicMaterial({color:0x2cf2e6,transparent:true,opacity:0,blending:T.AdditiveBlending,depthWrite:false,side:T.DoubleSide})
 const scanTorus=holoMesh(scanRing,new T.TorusGeometry(.185,.0065,8,40),scanMainMat)
 scanTorus.rotation.x=Math.PI/2
 const scanEcho=holoMesh(scanRing,new T.TorusGeometry(.202,.0032,6,40),scanEchoMat,0,-.016,0)
 scanEcho.rotation.x=Math.PI/2
 const scanDisc=holoMesh(scanRing,new T.CircleGeometry(.182,36),scanDiscMat)
 scanDisc.rotation.x=-Math.PI/2
 scanRing.visible=false

 // Central stage holding the 3 morphing holographic creations
 const stage=G(g,0,centerY,pedestalZ)
 stage.name='makers-cube'
 stage.userData.live=true
 const holoMats=[]
 const creations=[
  buildWatchtower(stage,holoMats),
  buildJensen(stage,holoMats),
  buildMiniMink(stage,holoMats)
 ]
 creations.forEach((c,i)=>{c.root.visible=i===0})

 // Flash burst bulb & pedestal light shifting amber-terracotta -> emerald-turquoise -> Astrid orange-gold
 const core=glow(stage,0,0,0,.032,.76)
 const coreHalo=glows[glows.length-1]
 const power=light(g,0,.70,.42,.34,1.38)
 const colA=new T.Color(),colB=new T.Color(),sparkTint=new T.Color(0xfff4d0)
 const modeCols=HOLO_COLORS.map(h=>new T.Color(h))

 // Rising spark motes spiraling continuously above the brass emitter ring
 const sparkCount=16
 const sparkMat=new T.MeshBasicMaterial({color:0xffd87a,transparent:true,opacity:.88})
 const sparkGeo=new T.OctahedronGeometry(.0095,0)
 const sparksGrp=G(g,0,.498,pedestalZ);sparksGrp.userData.live=true
 const sparks=[]
 for(let i=0;i<sparkCount;i++){
  const m=holoMesh(sparksGrp,sparkGeo,sparkMat)
  m.userData.live=true
  sparks.push({m,offset:i/sparkCount,rad:.095+.085*((i*7)%11)/11,dir:i%2?1:-1})
 }

 let activeIdx=0,prevIdx=0,switchTime=-1.5
 function switchToNext(t){
  prevIdx=activeIdx
  activeIdx=(activeIdx+1)%creations.length
  switchTime=t
  activated=t
 }

 moving(stage,t=>{
  now=t
  if(t<switchTime)switchTime=t-1.5
  if(t-switchTime>=HOLO_CYCLE){
   prevIdx=activeIdx
   activeIdx=(activeIdx+1)%creations.length
   switchTime=t
  }
  const age=t-switchTime
  const switching=prevIdx!==activeIdx&&age<.68
  const flash=Math.exp(-Math.pow((age-.18)/.13,2))
  const colorT=Math.min(1,Math.max(0,age/.52))
  colA.copy(modeCols[prevIdx])
  colB.copy(modeCols[activeIdx])
  colA.lerp(colB,colorT)

  // Rising turquoise horizontal hologram scan-ring sweeping bottom -> top
  let scanWorldY=-99,scanBand=0
  if(switching&&age>=.02&&age<=.58){
   const sp=(age-.02)/.56
   const easeSp=sp<.5?2*sp*sp:1-Math.pow(-2*sp+2,2)/2
   const localScanY=-.170+.410*easeSp
   const env=Math.sin(sp*Math.PI)
   scanRing.visible=true
   scanRing.position.y=stage.position.y+localScanY
   scanRing.scale.setScalar(.86+.20*Math.sin(sp*Math.PI))
   scanMainMat.opacity=.92*env
   scanEchoMat.opacity=.62*env
   scanDiscMat.opacity=.22*env
   scanWorldY=scanRing.position.y
   scanBand=env
  }else{
   scanRing.visible=false
   scanMainMat.opacity=0
   scanEchoMat.opacity=0
   scanDiscMat.opacity=0
  }

  // Update shader uniforms for time, morph flash, & sweeping scanline band
  for(const m of holoMats){
   m.uniforms.uTime.value=t
   m.uniforms.uFlash.value=flash
   m.uniforms.uScanY.value=scanWorldY
   m.uniforms.uScanBand.value=scanBand
  }
  beamMat.uniforms.uTime.value=t
  beamMat.uniforms.uBoost.value=flash
  beamMat.uniforms.uCol.value.copy(colA)
  emitRingMat.color.copy(colA)
  emitRing.scale.setScalar(.97+.05*sin(t*4.1)+.14*flash)
  sparkMat.color.copy(colA).lerp(sparkTint,.35)

  // Animate rising spark motes (accelerate & burst outward during morph transition)
  for(let i=0;i<sparks.length;i++){
   const s=sparks[i]
   const u=(t*(.42+.45*flash)+s.offset)%1
   const ang=u*TAU*1.2*s.dir+i*1.9
   const rad=s.rad*(1+.48*flash)*(.78+.38*Math.sin(u*Math.PI))
   s.m.position.set(rad*cos(ang),u*.48,rad*sin(ang))
   const sc=(.55+1.15*Math.sin(u*Math.PI))*(1+.85*flash)
   s.m.scale.setScalar(sc)
   s.m.rotation.y=t*3+i
  }

  // Holographic morph transition: outgoing compresses vertically + spins,
  // incoming materializes out of the rising scanline with a crisp easeOutBack bounce!
  let spinBoost=0
  for(let i=0;i<creations.length;i++){
   const c=creations[i]
   let vis=false,sx=1,sy=1,lift=0,fade=1
   if(prevIdx!==activeIdx&&age<.28&&i===prevIdx){
    const p=Math.min(1,age/.28)
    const sq=Math.max(.001,1-p*p)
    sy=Math.max(.001,sq*(1-.35*p))
    sx=Math.max(.001,sq*(1+.22*sin(p*Math.PI)))
    lift=.032*p
    fade=Math.max(0,1-p*1.08)
    spinBoost+=p*2.4
    vis=true
   }else if(i===activeIdx){
    if(prevIdx===activeIdx||age>=.66){
     sx=1;sy=1;fade=1;vis=true
    }else if(age>=.14){
     const p=Math.min(1,(age-.14)/.52)
     const eb=Math.max(.001,easeOutBack(p))
     sy=eb
     sx=Math.max(.001,1+(.10*sin(p*Math.PI)-1)*(1-Math.min(1,p*1.4)))
     lift=(1-p)*-.030
     fade=Math.min(1,p*1.65)
     spinBoost+=(1-p)*2.6
     vis=true
    }
   }
   c.root.visible=vis
   if(vis){
    c.root.scale.set(sx,sy,sx)
    c.root.position.y=lift
    c.setFade(fade)
    c.update(t)
   }
  }

  // Floating turntable motion on the main stage
  stage.position.y=centerY+.022*sin(t*2.15)+.024*flash
  stage.rotation.y=.50*t+spinBoost
  stage.rotation.z=.040*sin(t*1.55)

  // Flash bulb, halo sprite, and pedestal light pulse
  core.scale.setScalar(.012+.008*sin(t*3.6)+.058*flash)
  if(coreHalo){
   coreHalo.material.color.copy(colA)
   coreHalo.scale.setScalar(.42+.10*sin(t*3.1)+.76*flash)
  }
  power.color.copy(colA)
  power.powerFactor=.95+.22*sin(t*2.8)+2.15*flash
 })
 return ()=>switchToNext(now)
}

export function market(mink,planks){
 const g=shopFrame()
 planks(g,0,0,0,2.264,1.411,11,false)
 shade(g);shelving(g)
 const table=G(g,0,0,0);table.name='makers-table'
 planks(table,0,bench.y,bench.z,bench.width,bench.depth,6)
 for(const j of [-1,1])for(const k of [-1,1]){
  box(table,wood,j*.327,.209,bench.z+k*.187,.067,.352,.077)
 }
 cone(table,0x432626,0,.446,.416,.186,.202,.041,14)
 cone(table,brass,0,.472,.416,.155,.173,.014,14)
 cone(table,teal,0,.481,.416,.117,.119,.009,16)
 for(const j of [-1,1]){
  cone(table,leather,j*.319,top+.014,.536,.042,.055,.031)
  const key=G(table,j*.319,.523,.536)
  rod(key,brass,[0,-.091,0],[0,0,0],.018)
  ball(key,bark,0,0,0,.035).name='maker-grip'
  moving(key,t=>key.position.y=.523-.031*pull(t))
 }
 sixFingerHand(table)
 const activate=engine(g)
 mink(g,-.683,.0335,.327,1.439,.934,'maker')
 mink(g,.683,.0335,.327,-1.439,.958,'builder')
 const stoop=G(g,.555,0,.823)
 for(let j of [-1,1]){
  box(stoop,wood,0,-.003,.082*j,.951,.081,.163)
  beam(stoop,bark,[j*.32,-.061,.109],[j*.32,-.324,-.213],.063)
 }
 mink(g,.571,.0385,.828,-1.451,.624,'pupil')
 // A narrow book chest fits between the builder's tail and the bluff.
 const chest=G(g,1.247,.041,.348)
 chest.name='book-chest'
 box(chest,bark,0,-.048,0,.234,.098,.374)
 box(chest,wood,0,.146,0,.234,.293,.346)
 for(const j of [-1,1]){
  box(chest,grain,0,.144,.166*j,.249,.302,.031)
  box(chest,bark,j*.107,.141,.184,.022,.296,.021)
  box(chest,brass,0,.077*j+.141,.198,.037,.041,.012)
 }
 box(chest,grain,0,.298,0,.251,.029,.37)
 for(let i=0;i<3;i++){
  const book=G(chest,0,.343+.061*i,.032,.141*i)
  box(book,[0x673621,0x496557,0x93462c][i],0,0,0,.203,.061,.241)
  box(book,ivory,.002,0,.121,.179,.032,.004)
 }
 buildJovimetrixStack(g)
 hot(g,0,.61,.32,.98,'Makers’ stall','Press both buttons to morph the hologram between a miniature watchtower diorama, tiny Jensen Huang with a glowing GPU, and mini Astrid mink.',activate)
}
function sixFingerHand(table){
 district(614203,()=>{
  // Compact carpenter's vise clamped cleanly across the front-left workbench edge.
  const vise=G(table,-.22,top-.004,.686,.14)
  vise.name='carpenters-vise'
  // Fixed rear jaw on the bench top & movable front jaw overhanging the rim.
  box(vise,0x5e3420,0,.028,-.036,.156,.064,.032)
  box(vise,0x6e4028,0,.024,.034,.156,.068,.030)
  // Steel/iron jaw face liners and bottom apron bracket hugging the bench front.
  box(vise,0x52575e,0,.028,-.018,.148,.052,.007)
  box(vise,0x52575e,0,.028,.017,.148,.052,.007)
  box(vise,0x4a2a19,0,-.026,.004,.138,.054,.068)
  // Twin guide rods & central brass lead screw with T-handle.
  for(const s of [-1,1]){
   rod(vise,0x737880,[s*.052,.018,-.056],[s*.052,.018,.060],.008)
   ball(vise,brass,s*.052,.018,.061,.011)
  }
  rod(vise,brass,[0,.012,-.058],[0,.012,.082],.010)
  ball(vise,brass,0,.012,.085,.014)
  rod(vise,wood,[-.054,.012,.082],[.054,.012,.082],.0065)
  for(const s of [-1,1])ball(vise,brass,s*.055,.012,.082,.009)

  // Charming carved warm-wood Six-Fingered Hand held firmly upright in the jaws.
  const hand=G(vise,0,.048,0)
  hand.name='six-fingered-hand'
  const wristCol=0xb8763e,palmCol=0xc98a52,seg1Col=0xd69b63,seg2Col=0xc07e46,pinCol=0x7d4928
  // Carved wrist block seated snugly between the vise jaws + sculpted palm.
  box(hand,wristCol,0,.012,0,.064,.034,.026)
  ball(hand,palmCol,0,.066,0,.056,.048,.019)
  box(hand,palmCol,0,.048,0,.084,.044,.024)
  // Six jointed fingers (1 angled thumb + 5 fanned fingers) flexing in a slow wave.
  const specs=[
   // [x, y, z, zTilt, len1, len2, rad, phase]
   [-.056,.048,.004, .78,.034,.028,.0115,0.0], // Thumb
   [-.038,.094,.002, .29,.042,.032,.0102,0.55],
   [-.020,.104,.001, .14,.048,.036,.0104,1.10],
   [ .000,.108,.000, .00,.052,.038,.0105,1.65], // Extra sixth finger!
   [ .020,.104,.001,-.14,.047,.035,.0102,2.20],
   [ .038,.094,.002,-.29,.039,.029,.0096,2.75]
  ]
  const joints=specs.map(([fx,fy,fz,tilt,l1,l2,r,ph])=>{
   const base=G(hand,fx,fy,fz)
   base.rotation.z=tilt
   ball(base,pinCol,0,0,0,r*1.12)
   const p1=G(base)
   p1.name='hand-finger-prox'
   p1.userData.live=true
   rod(p1,seg1Col,[0,0,0],[0,l1,0],r,r*.88,8)
   ball(p1,pinCol,0,l1,0,r*.95)
   const p2=G(p1,0,l1,0)
   p2.name='hand-finger-dist'
   p2.userData.live=true
   rod(p2,seg2Col,[0,0,0],[0,l2,0],r*.86,r*.66,8)
   ball(p2,seg1Col,0,l2,0,r*.70)
   return {p1,p2,ph}
  })
  moving(hand,t=>{
   hand.rotation.z=.04*sin(t*.9)
   for(let i=0;i<joints.length;i++){
    const {p1,p2,ph}=joints[i]
    const w=.5+.5*sin(t*2.15-ph)
    p1.rotation.x=.14+.52*w
    p2.rotation.x=.18+.64*w
   }
  })
 })
}
function buildJovimetrixStack(g){
 district(614709,()=>{
  const joviX=1.215,joviZ=.785,deckTop=.040
  const root=G(g,joviX,0,joviZ,-.22)
  root.name='jovimetrix-stack'

  // Timber display plinth matching the book-chest footing (grounded into flat -0.044 shelf, top flush at +0.040).
  const plinth=G(root)
  plinth.name='jovimetrix-plinth'
  box(plinth,bark,0,-.012,0,.244,.088,.160)
  box(plinth,grain,0,.036,0,.256,.008,.172)
  for(const sx of [-1,1])for(const sz of [-1,1]){
   ball(plinth,brass,sx*.114,.036,sz*.087,.0042)
  }

  // Exact DEFAULT_THEME jewel-tone rainbow palette from Amorano/Jovi_Colorizer/web/core_color.js (bottom -> top).
  const nodes=[
   {name:'CALC',      hex:0x993838,title:.052,pL:[0,1],    pR:[0,1]},
   {name:'ANIMATION', hex:0x777738,title:.086,pL:[1,2],    pR:[1,2,0]},
   {name:'CREATE',    hex:0x1b871b,title:.068,pL:[0,3],    pR:[0,2]},
   {name:'VARIABLE',  hex:0x167070,title:.082,pL:[2,0,1],  pR:[2,0]},
   {name:'ADJUST',    hex:0x2f4e7d,title:.066,pL:[0,3],    pR:[0,1]},
   {name:'COLOR',     hex:0x1b1b87,title:.060,pL:[0,1,3],  pR:[0,2]},
   {name:'COMPOSE',   hex:0x5c1f9a,title:.078,pL:[2,0],    pR:[2,1,3]},
   {name:'JOVIMETRIX',hex:0xa23da2,title:.098,pL:[0,2],    pR:[0,1,2]}
  ]
  const portCols=[0x4cc9f0,0xf4a261,0x9b5de5,0x52b788]
  const tileW=.214,tileD=.128,bodyH=.031,capH=.019,tileH=bodyH+capH
  const stack=G(root,0,deckTop,0)
  const headerMats=[]
  let topX=0,topZ=0,topYaw=0

  for(let i=0;i<nodes.length;i++){
   const n=nodes[i]
   const ox=rand(-.005,.005),oz=rand(-.004,.004)
   const yaw=(i%2?1:-1)*rand(.045,.102)
   if(i===nodes.length-1){topX=ox;topZ=oz;topYaw=yaw}
   const tile=G(stack,ox,i*tileH,oz,yaw)
   tile.name='jovi-node-'+n.name.toLowerCase()

   // ComfyUI dark charcoal slate body (#353535).
   box(tile,0x353535,0,bodyH*.5,0,tileW,bodyH,tileD)

   // Colored Jovimetrix category title-bar cap (subtle overhanging ledge for crisp seam).
   const capMat=new T.MeshLambertMaterial({color:n.hex,emissive:n.hex,emissiveIntensity:.06})
   const cap=new T.Mesh(new T.BoxGeometry(tileW+.004,capH,tileD+.004),capMat)
   cap.position.set(0,bodyH+capH*.5,0)
   cap.castShadow=cap.receiveShadow=true
   tile.add(cap)
   headerMats.push(capMat)

   // Subtle #cccccc title stripe + tiny collapse chevron dot on front and back header faces.
   const capMidY=bodyH+capH*.5
   for(const s of [-1,1]){
    const fz=s*(tileD*.5+.0032)
    box(tile,0xcccccc,-s*(tileW*.42),capMidY,fz,.006,.005,.0025)
    box(tile,0xcccccc,-s*(tileW*.38-n.title*.5),capMidY,fz,n.title,.0052,.0025)
    // Subtle widget slot bars on dark slate body.
    box(tile,0x4c4c4c,0,.020,s*(tileD*.5+.0012),tileW*.52,.0034,.0018)
    box(tile,0x454545,0,.0095,s*(tileD*.5+.0012),tileW*.40,.003,.0018)
   }

   // Tiny crisp ComfyUI colored port-socket beads along left & right edges (near front corners for 3/4 + front readability).
   for(const [sx,list] of [[-1,n.pL],[1,n.pR]]){
    const count=list.length
    for(let k=0;k<count;k++){
     const py=count===2?(.010+.011*k):(.0075+.0082*k)
     const dot=ball(tile,portCols[list[k]],sx*(tileW*.5+.0028),py,.042,.0052)
     dot.name='jovi-port'
    }
   }
  }

  // Iconic JOVIMETRIX RGB Triad Crown perched flush on tile #8 (y = 0.400).
  const topY=nodes.length*tileH
  const crown=G(stack,topX,topY,topZ,topYaw)
  crown.name='jovimetrix-crown'
  const stripH=.012
  const brassMat=new T.MeshPhongMaterial({color:brass,shininess:110,specular:0xfff0c0})
  const strip=new T.Mesh(new T.BoxGeometry(.168,stripH,.058),brassMat)
  strip.position.set(0,stripH*.5,0)
  strip.castShadow=strip.receiveShadow=true
  crown.add(strip)
  for(const sx of [-1,1])for(const sz of [-1,1]){
   const pin=new T.Mesh(new T.SphereGeometry(.0038,8,6),brassMat)
   pin.position.set(sx*.076,stripH,sz*.022)
   crown.add(pin)
  }

  // Delicate cradle collar for the blue sphere so it sits securely on the brass strip.
  const collar=new T.Mesh(new T.CylinderGeometry(.016,.019,.004,14),brassMat)
  collar.position.set(.052,stripH+.002,0)
  collar.castShadow=collar.receiveShadow=true
  crown.add(collar)

  // 3D RGB Primary Emblem: Red Pyramid (triangle), Green Cube (square), Blue Sphere (circle).
  const triadDefs=[
   {name:'jovi-tri',hex:0xd93636,geo:new T.ConeGeometry(.028,.048,4),x:-.052,y:stripH+.024,ry:Math.PI/4},
   {name:'jovi-sq', hex:0x2ea83a,geo:new T.BoxGeometry(.038,.038,.038),x:0,y:stripH+.019,ry:0},
   {name:'jovi-orb',hex:0x3574e2,geo:new T.SphereGeometry(.021,16,12),x:.052,y:stripH+.021,ry:0}
  ]
  const triadMats=triadDefs.map(d=>{
   const mat=new T.MeshPhongMaterial({
    color:d.hex,emissive:d.hex,emissiveIntensity:.12,
    shininess:92,specular:0xfff6e8
   })
   const m=new T.Mesh(d.geo,mat)
   m.name=d.name
   m.position.set(d.x,d.y,0)
   m.rotation.y=d.ry
   m.castShadow=m.receiveShadow=true
   crown.add(m)
   return mat
  })

  // Gentle night-responsive emissive lift & subtle prismatic shimmer (capped well below bloom blowout).
  let joviNow=0,pulseAt=-10
  moving(crown,t=>{
   joviNow=t
   const night=Math.pow(clamp(1-daylight.value),1.2)
   const age=t-pulseAt
   const rippleOn=age>=0&&age<1.4
   for(let i=0;i<headerMats.length;i++){
    const wave=rippleOn?Math.exp(-Math.pow((age-i*.10)/.16,2)):0
    headerMats[i].emissiveIntensity=mix(.06,.28,night)+.22*wave
   }
   for(let i=0;i<triadMats.length;i++){
    const shimmer=.90+.10*sin(t*2.1+i*2.094)
    const wave=rippleOn?Math.exp(-Math.pow((age-.82-i*.08)/.18,2)):0
    triadMats[i].emissiveIntensity=mix(.12,.42,night)*shimmer+.20*wave
   }
  })

  hot(g,joviX,deckTop+.24,joviZ,.30,'Jovimetrix Nodes','Color-coded with care — a tribute to Joviex and the rainbow nodes that held the workflows together.',()=>{pulseAt=joviNow})
 })
}
