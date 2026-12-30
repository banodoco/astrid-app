import {T,V,G,world,box,rod,cone,rock,ball,beam,grid,ring,bark,wood,grain,ivory,brass,leaves,hot,lamp,light,glow,glows,moving,mix,rand,pick,TAU,sin,cos,district} from './kit.js'
import {floor} from './terrace.js'
import {daylight} from './flow.js'

const earth=0x492b20,frames=0x604027
function deck(p,w,d,n){
 for(let i=0;i<n;i++){
  const x=((i+.5)/n-.5)*w
  box(p,pick([wood,grain,0xa56232,0xbe7743]),x,-.041,0,w/n-.005,.082,d)
  for(let k of [-1,1])cone(p,bark,x,.001,d*.46*k,.009,.01,.004,6)
 }
 for(let j of [-1,1])box(p,bark,0,-.127,d*.372*j,w,.098,.084)
}

function sprig(p,x,y,z,r,a,c){
 const m=G(p,x,y,z,a,r)
 const leaf=rock(m,c,0,.047,.049,.058,.032,.097)
 leaf.rotation.set(-.74,0,.15*sin(a))
 rod(m,0x829136,[0,.024,.016],[.007,.085,.089],.006,.003,4)
}
function squash(p,x,z,row){
 const a=rand(0,TAU),r=rand(.78,1.041),base=G(p,x,.191,z,a,r)
 const c=pick(row===1?[0xe37516,0xf29010,0xffb020]:[0xe45910,0xe8750d,0xff9618,0xe9a322])
 for(let i=0;i<6;i++){
  const u=i*TAU/6
  const lobe=rock(base,c,.042*sin(u),0,.042*cos(u),.067,.079,.064)
  lobe.rotation.set(0,u,0)
 }
 rod(base,0x496124,[0,.04,0],[.017,.117,.013],.018,.011,6)
 for(let i=0;i<3;i++)sprig(base,.021,.07,.005,.713,i*TAU/3,pick(leaves))
}
function beds(mink){
 const g=G(world,3.343,floor,-3.587,Math.PI)
 g.name='squash-garden'
 deck(g,1.419,1.137,10)
 for(const z of [-.405,.411]){
  beam(g,bark,[-.595,-.097,z],[-.595,-.374,z],.101)
  beam(g,wood,[-.615,-.139,z],[-.196,-.763,z*.833],.087)
 }
 district(5834,()=>{
  rock(g,0x8d755c,-.563,-.643,.313,.196,.405,.185)
  rock(g,0x877262,-.424,-.537,-.36,.286,.383,.224)
  rock(g,0x667631,-.455,-.263,-.392,.206,.092,.165)
 })
 for(let j of [-1,1]){
  const plot=G(g,j*.478,0,0)
  box(plot,earth,0,.052,0,.416,.104,1.053)
  for(let side of [-1,1]){
   box(plot,0xa35d34,.214*side,.058,0,.027,.116,1.091)
   box(plot,wood,0,.058,.531*side,.414,.116,.027)
  }
  for(let row=0;row<3;row++){
   const z=(row-1)*.346
   for(let k of [-1,1])squash(plot,.094*k,z+j*k*.037,row)
   for(let i=0;i<5;i++)sprig(plot,rand(-.18,.18),.101,z+rand(-.117,.117),rand(.64,1.01),rand(0,TAU),pick(leaves))
  }
 }
 const grower=mink(g,0,-.006,-.105,-.298,1.035,'farmer')
 hot(g,0,.544,0,.756,'Gardener','One last row of squash to water before sunset.',grower.userData.waterGarden)
 // Tie a little red kerchief to the back of the hat.
 const hat=grower.getObjectByName('farmer-nose').parent
 for(let side of [-1,1]){
  ball(hat,0xbe3821,side*.053,.239,-.237,.058,.025,.037).rotation.z=side*.356
  beam(hat,0xba3521,[0,.23,-.213],[side*.069,.161,-.367],.043,.019)
 }
 ball(hat,0xffbd38,0,.235,-.245,.026)
}

// Thin panes, not solid cubes. Combine all greenhouse glazing into one
// shell, with one-sided highlights and a band of moisture near the soil.
function glazing(p,profile,len){
 const vertices=[],indices=[]
 function pane(a,b,c,d){
  const i=vertices.length/3
  vertices.push(...a,...b,...c)
  indices.push(i,i+1,i+2)
  if(d){vertices.push(...d);indices.push(i+2,i+3,i)}
 }
 for(let i=1;i<profile.length;i++){
  let a=profile[i-1],b=profile[i]
  pane([...a,-len],[...a,len],[...b,len],[...b,-len])
 }
 for(let z of [-len,len]){
  for(let i=1;i<profile.length-1;i++)pane([...profile[0],z],[...profile[i],z],[...profile[i+1],z])
 }
 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3));geo.setIndex(indices)
 geo.computeVertexNormals()
 const mat=new T.ShaderMaterial({
  side:T.DoubleSide,transparent:true,depthWrite:false,
  uniforms:{daylight},
  vertexShader:`
   varying vec3 view,n,local;
   void main(){
    local=position;
    n=normalMatrix*normal;
    vec4 eye=modelViewMatrix*vec4(position,1.);
    view=-eye.xyz;
    gl_Position=projectionMatrix*eye;
   }`,
  fragmentShader:`
   varying vec3 view,n,local;
   uniform float daylight;
   void main(){
    vec3 dir=normalize(view);
    float edge=pow(1.-abs(dot(dir,normalize(n))),3.);
    float fog=1.-smoothstep(.09,.45,local.y);
    float s=dot(local,vec3(.94,.54,.79))+dir.x*.18;
    float stripe=1.-smoothstep(.03,.12,abs(fract(s*1.74)-.61));
    float reflection=.152+.373*edge+.105*stripe+.108*fog;
    vec3 sky=mix(vec3(.061,.166,.328),vec3(.34,.63,.61),daylight);
    gl_FragColor=vec4(sky*(.89+stripe*.31+edge*.26),reflection);
   }`
 })
 mat.forceSinglePass=true
 const m=new T.Mesh(geo,mat);m.name='greenhouse-glass';p.add(m)
}
function tomato(p,x,z){
 const m=G(p,x,.151,z)
 cone(m,0xc56539,0,.082,0,.119,.083,.153,10)
 cone(m,0xe0894a,0,.155,0,.13,.13,.035,10)
 cone(m,earth,0,.175,0,.115,.115,.006,10)
 const h=rand(.489,.713)
 rod(m,0x6b7525,[0,.174,0],[.018,h,0],.014,.007)
 for(let i=0;i<6;i++){
  const a=i*2.4+z,h0=.21+(h-.21)*(i/6)
  sprig(m,.02,h0,0,rand(.814,1.199),a,pick(leaves))
  if(i%2){
   rod(m,0x496120,[.02,h0,0],[.078*sin(a),h0+.015,.077*cos(a)],.009,.003)
   ball(m,pick([0xc13313,0xeba921,0xef5a16]),.078*sin(a),h0-.026,.077*cos(a),.049)
  }
 }
}
function greenhouse(){
 const g=G(world,2.085,floor,-3.584,Math.PI)
 g.name='greenhouse'
 deck(g,1.109,.963,9)
 box(g,wood,0,-.04,.525,1.109,.08,.084)
 const profile=[[-.502,.028],[-.502,.742],[-.374,.956],[0,1.197],[.374,.956],[.502,.742],[.502,.028]]
 for(let i=0;i<=4;i++){
  const z=(i-2)*.225
  profile.forEach(([x,y],j)=>{
   if(j)rod(g,frames,[...profile[j-1],z],[x,y,z],.024)
   if(!i)rod(g,frames,[x,y,z],[x,y,-z],.023)
  })
 }
 glazing(g,profile,.45)
 for(let z of [-.452,.452]){
  for(let j of [-1,1])rod(g,bark,[j*.191,0,z],[j*.191,1.065,z],.021)
  rod(g,frames,[-.485,.796,z],[.484,.796,z],.019)
  for(const j of [-1,1])box(g,wood,j*.347,.094,z,.274,.158,.032)
 }
 for(const j of [-1,1]){
  box(g,bark,j*.346,.098,0,.244,.112,.849)
  for(let i=-1;i<=1;i++)tomato(g,.349*j,.267*i)
 }
 for(let y of [.021,.199,.746])box(g,wood,0,y,.467,.367,.034,.033)
 for(let j of [-1,1])box(g,wood,j*.168,.384,.467,.025,.74,.033)
 box(g,grain,0,.105,.467,.312,.154,.017)
 ball(g,brass,.12,.431,.497,.028)
 beam(g,bark,[0,1.193,.067],[0,.938,.067],.02)
 lamp(g,0,.87,.067,.629)
 light(g,0,.743,0,.742,1.883)
 for(let x of [-.466,.456]){
  beam(g,wood,[x,-.097,.382],[x,-.641,.17],.091)
 }
}
function rosePetalGeo(w=.088,h=.115,curl=.036,cup=.028){
 const nu=7,nv=8,pos=[],col=[],idx=[]
 const cBase=new T.Color(0x9f1022),cMid=new T.Color(0xe63540),cRim=new T.Color(0xff5e62),tmp=new T.Color()
 for(let j=0;j<=nv;j++){
  const v=j/nv
  const widthEnv=Math.sin(Math.pow(v,.62)*Math.PI*.96)
  const halfW=w*.5*(.22+.78*widthEnv)
  const y=v*h
  const flare=.012*v+curl*Math.pow(Math.max(0,v-.35)/.65,2.2)
  for(let i=0;i<=nu;i++){
   const u=i/nu*2-1
   const x=u*halfW
   const bowl=(1-u*u)*cup*Math.sin(v*Math.PI)
   const edgeCurl=Math.pow(Math.abs(u),2.4)*.008*v
   const z=flare-bowl+edgeCurl
   pos.push(x,y,z)
   if(v<.45)tmp.copy(cBase).lerp(cMid,v/.45)
   else tmp.copy(cMid).lerp(cRim,(v-.45)/.55)
   col.push(tmp.r,tmp.g,tmp.b)
   if(i<nu&&j<nv){
    const a=j*(nu+1)+i,b=a+nu+1
    idx.push(a,a+1,b+1,a,b+1,b)
   }
  }
 }
 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
 geo.setAttribute('color',new T.Float32BufferAttribute(col,3))
 geo.setIndex(idx)
 geo.computeVertexNormals()
 return geo
}
function roseLeafGeo(len=.105,w=.048){
 const nu=5,nv=6,pos=[],col=[],idx=[]
 const cBase=new T.Color(0x1f6e34),cTip=new T.Color(0x4cb85b),tmp=new T.Color()
 for(let j=0;j<=nv;j++){
  const v=j/nv
  const halfW=w*.5*Math.sin(Math.pow(v,.72)*Math.PI)
  const y=-.018*v*v+.022*v
  const z=v*len
  for(let i=0;i<=nu;i++){
   const u=i/nu*2-1
   const x=u*halfW
   const crease=Math.abs(u)*.010*Math.sin(v*Math.PI)
   pos.push(x,y+crease,z)
   tmp.copy(cBase).lerp(cTip,v)
   col.push(tmp.r,tmp.g,tmp.b)
   if(i<nu&&j<nv){
    const a=j*(nu+1)+i,b=a+nu+1
    idx.push(a,a+1,b+1,a,b+1,b)
   }
  }
 }
 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
 geo.setAttribute('color',new T.Float32BufferAttribute(col,3))
 geo.setIndex(idx)
 geo.computeVertexNormals()
 return geo
}
function blueWateringCan(p,x,y,z,yaw){
 const can=G(p,x,y,z,yaw,.78)
 can.name='rose-watering-can'
 const enamel=0x2e6ea6,trim=0x6bb0e8,darkIn=0x1b3a5c
 cone(can,enamel,0,.095,0,.098,.112,.17,14)
 cone(can,darkIn,0,.181,0,.092,.092,.006,14)
 for(const [ry,rr] of [[.176,.106],[.015,.118]])cone(can,trim,0,ry,0,rr,rr,.015,14)
 // Arched brass carrying handle & rear blue enamel grip loop
 let prev=[0,.14,-.098]
 for(let i=1;i<=10;i++){
  const a=Math.PI*i/10,cur=[0,.14+.105*sin(a),-.098*cos(a)]
  rod(can,brass,prev,cur,.010);prev=cur
 }
 rod(can,bark,[0,.246,-.038],[0,.246,.038],.017)
 prev=[-.088,.155,0]
 for(let i=1;i<=12;i++){
  const a=Math.PI*i/12,cur=[-.096-.076*sin(a),.092+.064*cos(a),0]
  rod(can,enamel,prev,cur,.013);prev=cur
 }
 // Long tapered spout reaching toward the rose plinth
 rod(can,enamel,[.072,.042,0],[.17,.082,0],.038,.022,10)
 rod(can,enamel,[.17,.082,0],[.272,.242,0],.022,.015,10)
 rod(can,brass,[.266,.234,0],[.304,.258,0],.016,.042,12)
 cone(can,0xdba043,.306,.260,0,.042,.040,.008,12).rotation.z=-.95
}
function desertRose(){
 // Prime sunlit spot on the front/outer edge of the garden terrace boardwalk,
 // completely unobstructed from Rear-Right, Right, Rear, and Rear-Left views.
 const g=G(world,2.90,floor,-4.368)
 g.name='desert-rose'

 // Warm circular carved stone plinth with gleaming golden rim band (0xd9a84e).
 cone(g,0xb89c7b,0,.022,0,.205,.218,.044,24)
 cone(g,0xceb594,0,.102,0,.192,.198,.120,24)
 cone(g,0xdec8aa,0,.178,0,.244,.224,.034,24)
 ring(g,0xd9a84e,0,.196,0,.235,.0105).rotation.x=Math.PI/2
 ring(g,0xc49540,0,.162,0,.196,.0055).rotation.x=Math.PI/2
 // Rich dark soil bed inside the golden rim + tiny accent pebbles.
 cone(g,0x452a1e,0,.199,0,.186,.196,.018,20)
 for(let i=0;i<5;i++){
  const a=i*TAU/5+.4
  rock(g,0x9e8872,.11*cos(a),.208,.11*sin(a),.020,.011,.018)
 }

 // Sculpted luminous crimson-red Little Prince Desert Rose (~0.42 tall inside cloche).
 const rose=G(g,0,.208,0)
 rose.name='little-prince-rose'
 rose.userData.live=true
 const stemCurve=new T.CatmullRomCurve3([V(0,-.008,0),V(-.014,.095,.006),V(.012,.215,-.006),V(.006,.315,.004)])
 const stemMat=new T.MeshPhongMaterial({color:0x2d8d44,shininess:22})
 const stemMesh=new T.Mesh(new T.TubeGeometry(stemCurve,16,.011,8,false),stemMat)
 rose.add(stemMesh)
 // Small crimson-brown thorns along the stem.
 for(const [ty,dir] of [[.085,1],[.155,-1],[.245,1]]){
  const th=cone(rose,0x6e2a28,dir*.012,ty,0,.001,.007,.020,6)
  th.rotation.z=-dir*1.15
 }
 // Two crisp emerald sculpted leaves flanking the stem.
 const leafGeo=roseLeafGeo(.112,.052)
 const leafMat=new T.MeshPhongMaterial({vertexColors:true,shininess:35,side:T.DoubleSide})
 const l1=new T.Mesh(leafGeo,leafMat)
 l1.position.set(-.008,.118,.004);l1.rotation.set(-.32,-1.18,.22);rose.add(l1)
 const l2=new T.Mesh(leafGeo,leafMat)
 l2.position.set(.008,.182,-.004);l2.rotation.set(-.26,1.34,-.20);rose.add(l2)

 // Bloom head mounted on top of the curved stem with 4 sepals + 7 layered petals.
 const bloom=G(rose,.006,.318,.004)
 bloom.name='rose-bloom'
 bloom.userData.live=true
 for(let i=0;i<4;i++){
  const a=i*TAU/4+.35
  const sep=cone(bloom,0x2f8e42,.024*cos(a),-.012,.024*sin(a),.003,.013,.046,6)
  sep.rotation.set(sin(a)*1.18,0,-cos(a)*1.18)
 }
 const petalMat=new T.MeshPhongMaterial({
  vertexColors:true,shininess:52,specular:0xffd2d2,
  emissive:0x82101d,emissiveIntensity:.28,side:T.DoubleSide
 })
 const heartMat=new T.MeshBasicMaterial({color:0xff9a62})
 const heart=new T.Mesh(new T.SphereGeometry(.024,12,8),heartMat)
 heart.position.set(0,.034,0)
 bloom.add(heart)

 const innerGeo=rosePetalGeo(.082,.108,.028,.030)
 const outerGeo=rosePetalGeo(.112,.126,.048,.034)
 // 3 inner upright cupped petals spiraling tightly around the glowing heart.
 for(let i=0;i<3;i++){
  const pivot=G(bloom,0,-.006,0,i*TAU/3+.2)
  const pm=new T.Mesh(innerGeo,petalMat)
  pm.position.set(0,0,.020)
  pm.rotation.x=.32
  pivot.add(pm)
 }
 // 4 outer lush flared crimson petals creating the unmistakable rose silhouette.
 for(let i=0;i<4;i++){
  const pivot=G(bloom,0,-.012,0,i*TAU/4+.65)
  const pm=new T.Mesh(outerGeo,petalMat)
  pm.position.set(0,0,.034)
  pm.rotation.x=.68
  pivot.add(pm)
 }

 // Gleaming LatheGeometry crystal glass bell cloche with brass finial knob.
 const cloche=G(g,0,.202,0)
 cloche.name='rose-cloche'
 cloche.userData.live=true
 const profile=[]
 profile.push(new T.Vector2(.214,0))
 profile.push(new T.Vector2(.214,.275))
 for(let i=1;i<=12;i++){
  const a=(i/12)*(Math.PI*.5)
  profile.push(new T.Vector2(.214*cos(a),.275+.225*sin(a)))
 }
 const clocheGeo=new T.LatheGeometry(profile,32)
 const clocheMat=new T.MeshPhongMaterial({
  color:0xe2faf7,transparent:true,opacity:.26,
  shininess:145,specular:0xffffff,
  emissive:0x1b4d52,emissiveIntensity:.12,
  depthWrite:false,side:T.DoubleSide
 })
 const dome=new T.Mesh(clocheGeo,clocheMat)
 dome.name='rose-glass-dome'
 cloche.add(dome)
 // Crisp glass bottom lip ring & tiny brass top finial knob.
 const lip=new T.Mesh(new T.TorusGeometry(.213,.0055,6,32),new T.MeshPhongMaterial({color:0xd8f5f0,transparent:true,opacity:.48,shininess:120,specular:0xffffff}))
 lip.rotation.x=Math.PI/2;lip.position.y=.003;cloche.add(lip)
 const finialMat=new T.MeshPhongMaterial({color:brass,shininess:100,specular:0xffe8b0})
 const collar=new T.Mesh(new T.CylinderGeometry(.016,.024,.014,12),finialMat)
 collar.position.y=.503;cloche.add(collar)
 const knob=new T.Mesh(new T.SphereGeometry(.021,12,9),finialMat)
 knob.position.y=.524;cloche.add(knob)

 // Warm jewel night glow & soft local light inside the bell cloche.
 const roseBulb=glow(g,0,.555,0,.020,.64)
 const roseHalo=glows[glows.length-1]
 if(roseHalo)roseHalo.material.color.setHex(0xff8c72)
 const roseLight=light(g,0,.58,0,.56,1.95)
 roseLight.color.setHex(0xff7f52)

 // Blue enamel watering can right beside the plinth on the sunlit boardwalk.
 blueWateringCan(g,.34,0,-.03,2.95)

 let now=0,pulseTime=-10
 moving(rose,t=>{
  now=t
  const night=1-daylight.value
  const pulse=Math.exp(-Math.pow((t-pulseTime-.2)/.42,2))
  const breath=.5+.5*sin(t*1.4)
  rose.rotation.z=.026*sin(t*1.12)
  rose.rotation.x=.016*cos(t*.86)
  cloche.rotation.z=.010*sin(t*.78)+.018*pulse*sin(t*6.5)
  petalMat.emissiveIntensity=mix(.24,.64,night)+.38*pulse
  roseBulb.scale.setScalar(.014+.005*breath+.016*pulse)
  if(roseHalo)roseHalo.scale.setScalar(.46+.12*breath+.34*night+.42*pulse)
  roseLight.powerFactor=mix(.36,1.42,night)+.14*breath+.85*pulse
 })
 hot(g,0,.44,0,.58,'Desert Rose','Proud, fragile, and one of a kind. Keep her under glass before the night wind rises.',()=>{pulseTime=now})
}
export function orchard(mink){
 district(2946032658,()=>beds(mink))
 district(1101902915,greenhouse)
 district(731904215,desertRose)
}
