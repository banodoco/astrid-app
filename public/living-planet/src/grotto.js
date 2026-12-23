import {T,V,G,world,district,box,ball,cone,grid,rock,beam,rod,ring,ink,brass,wood,grain,bark,rand,pick,sin,cos,mix,step,lamp,glow,light,moving,hot} from './kit.js'
import {daylight} from './flow.js'
import {recess} from './recess.js'
import {vein} from './geode.js'
import {hanging} from './undergrowth.js'

const x0=-1.817,y0=-2.504,z0=-5.012,angle=3.439,cs=cos(angle),sn=sin(angle)
export function inGrotto({x,y,z}){
 const u=(x-x0)*cs-(z-z0)*sn,v=(x-x0)*sn+(z-z0)*cs,b=y-y0
 return Math.abs(u)<.971&&b>-.411&&b<1.396&&v> -1.661&&v<.917
}
export function grottoCut(x,y,z){
 const u=(x-x0)*cs-(z-z0)*sn,v=(x-x0)*sn+(z-z0)*cs,b=y-y0
 if(Math.abs(u)>1.115||b<-.192||b>1.41||v< -1.77)return [x,z]
 const arch=step(1.14,.774,Math.hypot(u,Math.max(0,b-.367)))*step(-.192,.016,b)
 const d=Math.min(0,-1.615-v)*arch
 return [x+sn*d,z+cs*d]
}

const basalt=[0x66514b,0x584540,0x654c3e,0x735f52,0x786154],russet=[0x90694e,0x855937,0x84614d,0x764d38,0x735447]
function tunnel(p){
 // Taper successive rings towards the back. Vary both depth and radius
 // independently so the far wall catches several pools of lantern light.
 for(let i=0;i<5;i++){
  const z=.427-i*.421,w=1.013-i*.103
  const count=i===0?12:10
  for(let j=0;j<=count;j++){
   const a=(j/count-.5)*Math.PI,r=w*rand(.951,1.031)
   const x=r*sin(a),y=.237+cos(a)*r*1.129
   const c=pick(i===0?russet:basalt)
   const m=rock(p,c,x,y,z+rand(-.091,.062),.295,.294,.359)
   m.rotation.z=-a
   if(i===0&&(j===0||j===count))rock(p,c,x,.012,z,.35,.23,.373)
  }
 }
 rock(p,0x382623,0,.276,-1.388,.817,1.132,.296)
 for(let i=0;i<8;i++){
  rock(p,0x635044,rand(-.621,.502),rand(.027,.976),-1.207,.191,.247,.18)
 }
 for(const j of [-1,1]){
  const z=j===1?.484:.433
  const dark=j<0?0x633720:0x704224
  beam(p,dark,[j*.722,-.079,z],[j*.639,.997,z],.124,.131)
  beam(p,wood,[j*.665,.689,z],[j*.42,1.074,z],.062,.092)
  for(const v of [.128,.747])box(p,0x513b33,j*(.725-.081*v),v,z,.136,.038,.142)
  box(p,dark,j*.48,.42,-.647,.074,.962,.074)
 }
 box(p,0x76401e,0,1.032,.461,1.623,.137,.161).rotation.y=-.029
 box(p,bark,0,.917,-.647,1.093,.079,.096)
 for(let j of [-1,1])for(let y of [.99,1.062])ball(p,0x452e29,j*.641,y,.545+j*.019,.014)
 const lantern=G(p,-.551,.708,.668)
 lamp(lantern,0,0,0,.911)
 rod(lantern,bark,[0,.339,-.181],[0,.339,.018],.029)
 rod(lantern,bark,[0,.341,0],[0,.169,0],.009)
 light(lantern,.058,0,.072,.848,1.77)
 lamp(p,.382,.571,-.424,.613)
 rod(p,bark,[.382,.945,-.424],[.382,.655,-.424],.008)
 // The shelf above the timber frame carries the upper seam.
 rock(p,0x7c5948,-.075,1.187,.673,.386,.172,.302)
 hanging(p,.728,1.31,.532,.26,.428,.476,5)
 hanging(p,-.76,1.224,.581,-.279,.333,.358,4)
}
function floor(p){
 box(p,0x564438,0,-.117,-.282,1.608,.217,1.826)
 for(let i=0;i<6;i++)for(let j=0;j<4;j++){
  const x=(j-1.5)*.315,z=.479-i*.305
  box(p,pick([0x8c7052,0xa88a69,0x785944,0x846344,0x896249]),x,-.011,z,.306,.077,.291)
 }
 recess(p)
}
function boxes(p){
 const crate=G(p,-.442,.026,.134,-.098)
 box(crate,wood,0,.11,0,.269,.231,.259)
 for(const s of [-1,1]){
  box(crate,grain,s*.13,.11,.142,.029,.251,.022)
  box(crate,grain,0,.109+s*.101,.146,.288,.031,.021)
  box(crate,bark,s*.067,.229,0,.019,.019,.231)
 }
 beam(crate,grain,[-.11,.028,.144],[.11,.202,.144],.021)
 cone(p,bark,.438,.112,-.181,.112,.114,.223)
 for(let y of [.046,.188])cone(p,0x474044,.438,y,-.181,.12,.12,.031)
}
export function grotto(){
 const p=G(world,x0,y0,z0,angle)
 p.name='grotto'
 tunnel(p)
 floor(p)
 boxes(p)
 galaxyBottle(p)
 giantToblerone(p)
 cavePaintings(p)
 hot(p,0,.457,.546,.736,'Crystal cave','Follow the amber glow through the crystals and into the cave.',vein(p))
}
function makeLascauxTexture(){
 const cn=document.createElement('canvas')
 cn.width=512;cn.height=384
 const ctx=cn.getContext('2d')
 // Warm sandstone rock base with gentle mineral variation.
 const grad=ctx.createLinearGradient(0,0,512,384)
 grad.addColorStop(0,'#cf9f6e')
 grad.addColorStop(.5,'#c28e5d')
 grad.addColorStop(1,'#a87448')
 ctx.fillStyle=grad
 ctx.fillRect(0,0,512,384)
 // Subtle mineral mottling & rock fissures.
 for(let i=0;i<140;i++){
  const rx=(i*97)%512,ry=(i*131)%384,rr=8+((i*23)%26)
  ctx.fillStyle=i%2?'rgba(95,60,34,0.10)':'rgba(232,196,152,0.11)'
  ctx.beginPath();ctx.arc(rx,ry,rr,0,Math.PI*2);ctx.fill()
 }
 // Two authentic ochre stenciled handprints (0xa84323).
 function handprint(cx,cy,scale,tilt){
  ctx.save();ctx.translate(cx,cy);ctx.rotate(tilt);ctx.scale(scale,scale)
  // Dusty pigment spray halo.
  const halo=ctx.createRadialGradient(0,-10,12,0,-10,78)
  halo.addColorStop(0,'rgba(168,67,35,0.45)')
  halo.addColorStop(.6,'rgba(168,67,35,0.18)')
  halo.addColorStop(1,'rgba(168,67,35,0)')
  ctx.fillStyle=halo
  ctx.beginPath();ctx.arc(0,-10,78,0,Math.PI*2);ctx.fill()
  // Palm & 5 splayed ochre fingers.
  ctx.fillStyle='#a84323'
  ctx.beginPath()
  ctx.ellipse(0,12,26,28,0,0,Math.PI*2)
  ctx.fill()
  const fingers=[[-34,4,-.75,9,24],[-20,-24,-.28,8,30],[-2,-32,-.02,8.5,35],[16,-27,.22,8,31],[30,-12,.52,7.5,24]]
  for(const [fx,fy,fa,fw,fl] of fingers){
   ctx.save();ctx.translate(fx,fy);ctx.rotate(fa)
   ctx.beginPath();ctx.roundRect(-fw*.5,-fl,fw,fl+12,fw*.5);ctx.fill()
   ctx.restore()
  }
  ctx.restore()
 }
 handprint(116,214,1.08,-.20)
 handprint(398,136,.88,.24)
 // Expressive charcoal cave-art strokes (0x3a261e): bounding ibex/stag silhouette.
 ctx.strokeStyle='#3a261e'
 ctx.lineCap='round'
 ctx.lineJoin='round'
 // Sweeping spine & neck.
 ctx.lineWidth=11
 ctx.beginPath()
 ctx.moveTo(186,204)
 ctx.bezierCurveTo(222,162,282,158,316,188)
 ctx.stroke()
 // Belly & flanks.
 ctx.lineWidth=8
 ctx.beginPath()
 ctx.moveTo(192,216)
 ctx.bezierCurveTo(224,236,278,236,308,210)
 ctx.stroke()
 // Ochre body wash inside the charcoal outline.
 ctx.fillStyle='rgba(168,67,35,0.42)'
 ctx.beginPath()
 ctx.moveTo(186,208)
 ctx.bezierCurveTo(222,164,282,160,314,192)
 ctx.bezierCurveTo(286,232,226,234,192,216)
 ctx.closePath();ctx.fill()
 // Head, legs, and arched horns.
 ctx.lineWidth=7
 ctx.beginPath()
 ctx.moveTo(312,188);ctx.lineTo(340,174);ctx.lineTo(352,184)
 ctx.moveTo(334,174);ctx.quadraticCurveTo(322,126,282,124)
 ctx.moveTo(326,174);ctx.quadraticCurveTo(318,138,292,136)
 ctx.moveTo(206,222);ctx.lineTo(188,266)
 ctx.moveTo(220,226);ctx.lineTo(212,268)
 ctx.moveTo(288,224);ctx.lineTo(298,268)
 ctx.moveTo(302,214);ctx.lineTo(322,258)
 ctx.stroke()
 // Cave-art dot series & wavy charcoal ground stroke.
 ctx.fillStyle='#3a261e'
 for(let i=0;i<7;i++){
  ctx.beginPath();ctx.arc(166+i*30,308+Math.sin(i*1.1)*6,6,0,Math.PI*2);ctx.fill()
 }
 ctx.strokeStyle='#a84323'
 ctx.lineWidth=6
 ctx.beginPath()
 ctx.moveTo(120,334)
 ctx.bezierCurveTo(200,316,296,352,394,328)
 ctx.stroke()
 const tex=new T.CanvasTexture(cn)
 tex.colorSpace=T.SRGBColorSpace
 return tex
}
function cavePaintings(p){
 district(40119,()=>{
  // Slanted sandstone panel perched above and left of the amber crystal vein.
  const slab=G(p,-.22,.62,-.82,.26)
  slab.name='lascaux-panel'
  slab.rotation.x=-.20
  box(slab,0x7d6149,0,0,-.024,.50,.39,.042)
  for(const [ox,oy,w,h] of [[-.23,.16,.09,.08],[.22,.15,.08,.09],[-.24,-.15,.08,.08],[.23,-.15,.09,.07]]){
   rock(slab,0x85664c,ox,oy,-.014,w,h,.036)
  }
  const artMat=new T.MeshLambertMaterial({map:makeLascauxTexture()})
  const face=new T.Mesh(new T.PlaneGeometry(.45,.34),artMat)
  face.position.z=.002
  face.name='lascaux-art'
  slab.add(face)

  // Pulsing carved stone ember bowl on the floor illuminating the ochre wall art.
  const bowl=G(p,-.22,.027,-.44)
  bowl.name='grotto-ember-bowl'
  cone(bowl,0x4b3f3c,0,.048,0,.132,.094,.096,12)
  cone(bowl,0x3a261e,0,.082,0,.104,.098,.032,12)
  for(let i=0;i<6;i++){
   const a=i*Math.PI/3
   const r=i===0?0:.052
   rock(bowl,i%2?0xd9481a:0x3a261e,r*sin(a),.102,r*cos(a),.032,.024,.030)
  }
  const emberGlow=glow(bowl,0,.122,0,.028,.72)
  const emberLight=light(bowl,0,.165,0,.62,1.45)
  emberLight.color.setHex(0xff7426)
  moving(bowl,t=>{
   const flick=.82+.18*sin(t*3.9)+.07*cos(t*7.3)
   emberGlow.scale.setScalar(.022+.008*flick)
   emberLight.powerFactor=flick
  })
 })
}

function makeGalaxySwirlTexture(){
 const cn=document.createElement('canvas')
 cn.width=256;cn.height=256
 const ctx=cn.getContext('2d')
 ctx.clearRect(0,0,256,256)
 const cx=128,cy=128
 // Deep cosmic purple-indigo core glow capped cleanly below night bloom blowout.
 const core=ctx.createRadialGradient(cx,cy,2,cx,cy,112)
 core.addColorStop(0,'rgba(148,74,196,0.72)')
 core.addColorStop(.18,'rgba(116,46,168,0.56)')
 core.addColorStop(.42,'rgba(74,28,132,0.34)')
 core.addColorStop(.72,'rgba(38,18,88,0.14)')
 core.addColorStop(1,'rgba(20,10,56,0)')
 ctx.fillStyle=core
 ctx.fillRect(0,0,256,256)
 // Three sweeping logarithmic spiral nebula arms in violet, cosmic teal & indigo.
 const arms=[
  {offset:0,col:'rgba(132,50,186,0.46)',w:22},
  {offset:Math.PI*.66,col:'rgba(42,126,168,0.42)',w:18},
  {offset:Math.PI*1.33,col:'rgba(86,34,158,0.44)',w:20},
 ]
 for(const arm of arms){
  for(let s=0;s<46;s++){
   const f=s/45
   const ang=arm.offset+f*Math.PI*2.35
   const rad=10+f*96
   const px=cx+Math.cos(ang)*rad
   const py=cy+Math.sin(ang)*rad
   const pr=arm.w*(1-f*.55)+4*Math.sin(s*1.7)
   const g=ctx.createRadialGradient(px,py,0,px,py,pr)
   g.addColorStop(0,arm.col)
   g.addColorStop(1,'rgba(56,24,116,0)')
   ctx.fillStyle=g
   ctx.beginPath();ctx.arc(px,py,pr,0,Math.PI*2);ctx.fill()
  }
 }
 // Delicate pinpoint stardust speckles along the spiral arms.
 for(let i=0;i<54;i++){
  const f=((i*37)%100)/100
  const ang=i*2.399+f*3.1
  const rad=14+f*92
  const px=cx+Math.cos(ang)*rad,py=cy+Math.sin(ang)*rad
  ctx.fillStyle=i%3===0?'rgba(222,196,124,0.82)':'rgba(184,212,232,0.72)'
  ctx.beginPath();ctx.arc(px,py,i%5===0?1.5:.95,0,Math.PI*2);ctx.fill()
 }
 const tex=new T.CanvasTexture(cn)
 tex.colorSpace=T.SRGBColorSpace
 return tex
}
function makeTagTexture(){
 const cn=document.createElement('canvas')
 cn.width=128;cn.height=160
 const ctx=cn.getContext('2d')
 ctx.fillStyle='#eedcb8'
 ctx.fillRect(0,0,128,160)
 ctx.strokeStyle='#b39162'
 ctx.lineWidth=7
 ctx.strokeRect(8,8,112,144)
 // Tiny painted 4-point star emblem in deep violet ink.
 ctx.fillStyle='#6c36b8'
 ctx.beginPath()
 ctx.moveTo(64,46);ctx.quadraticCurveTo(68,78,94,84)
 ctx.quadraticCurveTo(68,90,64,122);ctx.quadraticCurveTo(60,90,34,84)
 ctx.quadraticCurveTo(60,78,64,46);ctx.closePath();ctx.fill()
 ctx.fillStyle='#e8a842'
 ctx.beginPath();ctx.arc(64,84,6,0,Math.PI*2);ctx.fill()
 ctx.fillStyle='#b39162'
 ctx.beginPath();ctx.arc(64,26,7,0,Math.PI*2);ctx.fill()
 const tex=new T.CanvasTexture(cn)
 tex.colorSpace=T.SRGBColorSpace
 return tex
}
// Iconic Magical ComfyUI Galaxy Glass Bottle resting on a flat mossy stone
// right at the visible mouth of the crystal cave facing out near Sméagol.
function galaxyBottle(p){
 district(619422,()=>{
  const floorY=.0275,padTop=.030
  const bottle=G(p,-.06,floorY,.42,-.22)
  bottle.name='comfy-galaxy-bottle'
  bottle.userData.live=true

  // Grounded flat mossy cave-floor stone perch (embedded slightly below floorY).
  const stoneSlab=cone(bottle,0x6a5f56,0,.011,0,.138,.154,.038,10)
  stoneSlab.name='bottle-stone-pad'
  for(let i=0;i<3;i++){
   const a=i*2.1+.45
   rock(bottle,pick([0x5a5049,0x70635a,0x62574f]),cos(a)*.142,.009,sin(a)*.142,.034,.020,.028)
  }
  for(let i=0;i<6;i++){
   const a=i*1.05+.22,r=.118+rand(-.008,.012)
   ball(bottle,pick([0x55712e,0x6d8b38,0x496126]),cos(a)*r,padTop-.002,sin(a)*r,.026,.012,.022)
  }

  const by=padTop
  const bellyY=by+.116

  // 1) Deep midnight-indigo inner cosmos backdrop (BackSide so stars stay vivid day & night).
  const cosmosMat=new T.MeshBasicMaterial({
   color:0x0c0624,transparent:true,opacity:.92,depthWrite:false,side:T.BackSide
  })
  const cosmosGeo=new T.SphereGeometry(.100,20,16)
  const cosmos=new T.Mesh(cosmosGeo,cosmosMat)
  cosmos.name='bottle-cosmos-core'
  cosmos.position.y=bellyY
  cosmos.scale.set(1,.88,1)
  cosmos.renderOrder=1
  bottle.add(cosmos)

  // 2) Tilted swirling milky-way galaxy disc inside the belly.
  const swirlTex=makeGalaxySwirlTexture()
  const discGroup=G(bottle,0,bellyY,0,.4)
  discGroup.name='bottle-galaxy-disc-group'
  discGroup.userData.live=true
  discGroup.rotation.set(.48,0,-.34)
  const discMat=new T.MeshBasicMaterial({
   map:swirlTex,transparent:true,opacity:.60,blending:T.AdditiveBlending,depthWrite:false,side:T.DoubleSide
  })
  const disc=new T.Mesh(new T.CircleGeometry(.092,28),discMat)
  disc.name='bottle-galaxy-disc'
  disc.rotation.x=-Math.PI/2
  disc.renderOrder=2
  discGroup.add(disc)
  const discCross=new T.Mesh(new T.CircleGeometry(.078,24),new T.MeshBasicMaterial({
   map:swirlTex,transparent:true,opacity:.30,blending:T.AdditiveBlending,depthWrite:false,side:T.DoubleSide
  }))
  discCross.name='bottle-galaxy-cross'
  discCross.rotation.set(.95,.6,0)
  discCross.renderOrder=2
  discGroup.add(discCross)

  // 3) Animated GLSL swirling violet/magenta/electric-cyan cosmic nebula shell.
  const uTime={value:0}
  const nebulaMat=new T.ShaderMaterial({
   uniforms:{uTime,uDay:daylight},
   transparent:true,depthWrite:false,blending:T.AdditiveBlending,side:T.FrontSide,
   vertexShader:`
    varying vec3 vLocal,vNorm,vEye;
    void main(){
     vLocal=position;
     vNorm=normalize(normalMatrix*normal);
     vec4 mv=modelViewMatrix*vec4(position,1.);
     vEye=-mv.xyz;
     gl_Position=projectionMatrix*mv;
    }`,
   fragmentShader:`
    uniform float uTime,uDay;
    varying vec3 vLocal,vNorm,vEye;
    void main(){
     vec3 n=normalize(vNorm);
     vec3 v=normalize(vEye);
     float rim=pow(1.-clamp(dot(n,v),0.,1.),2.2);
     float a=atan(vLocal.z,vLocal.x);
     float y=vLocal.y*10.2;
     float swirl1=sin(a*2.0+y*1.9-uTime*1.35+sin(y*1.4+uTime*.7)*1.2);
     float swirl2=cos(a*3.0-y*2.4+uTime*1.05+cos(a*1.5-uTime*.55));
     float band=.5+.5*swirl1*.65+.35*swirl2;
     float wisps=smoothstep(.16,.92,band);
    vec3 deepIndigo=vec3(.07,.035,.20);
    vec3 violet=vec3(.22,.06,.32);
    vec3 teal=vec3(.05,.20,.26);
    vec3 col=mix(deepIndigo,violet,smoothstep(.22,.78,band));
    col=mix(col,teal,smoothstep(.62,.96,swirl2*.5+.5)*.62);
    float nightBoost=mix(1.0,.86,uDay);
    float alpha=clamp((.16+.46*wisps+.32*rim)*(1.-smoothstep(.085,.125,abs(vLocal.y))),0.,1.);
    gl_FragColor=vec4(col*(.48+.62*wisps+.55*rim)*nightBoost,alpha*.54);
   }`
  })
  const nebula=new T.Mesh(new T.SphereGeometry(.097,24,18),nebulaMat)
  nebula.name='bottle-nebula-shell'
  nebula.position.y=bellyY
  nebula.scale.set(1,.89,1)
  nebula.renderOrder=3
  bottle.add(nebula)

  // Inner pulsing deep-violet/magenta nebula core cloud.
  const innerCloudMat=new T.MeshBasicMaterial({
   color:0x5d2496,transparent:true,opacity:.22,blending:T.AdditiveBlending,depthWrite:false
  })
  const innerCloud=new T.Mesh(new T.SphereGeometry(.044,14,12),innerCloudMat)
  innerCloud.name='bottle-nebula-heart'
  innerCloud.position.y=bellyY
  innerCloud.renderOrder=2
  bottle.add(innerCloud)

  // 4) 8 tiny twinkling golden/white stars orbiting lazily inside the glass belly.
  const starGroup=G(bottle,0,bellyY,0)
  starGroup.name='bottle-stars'
  starGroup.userData.live=true
  const starGeo=new T.OctahedronGeometry(.0062,0)
  const starCols=[0xdec47c,0xd6d9e0,0xdec47c,0xb8d4e8,0xdec47c,0xd6d9e0,0xdcb86a,0xd6d9e0]
  const stars=starCols.map((col,i)=>{
   const mat=new T.MeshBasicMaterial({color:col,transparent:true,opacity:.98,depthWrite:false})
   const m=new T.Mesh(starGeo,mat)
   m.name='bottle-star-'+i
   m.renderOrder=4
   starGroup.add(m)
   return {
    m,
    mat,
    r:.032+rand(0,.048),
    yAmp:.016+rand(0,.028),
    speed:.38+rand(0,.42)*(i%2?1:-1),
    twinkle:2.4+rand(0,2.8),
    phase:i*.785+rand(-.2,.2),
   }
  })
  // 2 faint drifting cyan-lilac stardust motes floating up the neck beneath the cork.
  const moteGeo=new T.OctahedronGeometry(.0048,0)
  const neckMotes=[0x55a8cc,0xb88cd4].map((col,i)=>{
   const mat=new T.MeshBasicMaterial({color:col,transparent:true,opacity:.88,depthWrite:false})
   const m=new T.Mesh(moteGeo,mat)
   m.name='bottle-neck-mote-'+i
   m.renderOrder=4
   bottle.add(m)
   return {m,mat,phase:i*.5}
  })

  // 5) Clear gleaming round-bellied LatheGeometry apothecary glass bottle.
  const profile=[
   new T.Vector2(.003,.000),
   new T.Vector2(.062,.004),
   new T.Vector2(.096,.024),
   new T.Vector2(.114,.062),
   new T.Vector2(.118,.112),
   new T.Vector2(.110,.162),
   new T.Vector2(.088,.200),
   new T.Vector2(.055,.232),
   new T.Vector2(.041,.254),
   new T.Vector2(.039,.304),
   new T.Vector2(.054,.315),
   new T.Vector2(.053,.325),
   new T.Vector2(.040,.327),
  ]
  const glassGeo=new T.LatheGeometry(profile,32)
  const glassMat=new T.MeshPhongMaterial({
   color:0xdce8f8,emissive:0x281652,emissiveIntensity:.10,
   specular:0xdcecff,shininess:220,transparent:true,opacity:.34,
   depthWrite:false,side:T.FrontSide
  })
  const glassBottle=new T.Mesh(glassGeo,glassMat)
  glassBottle.name='bottle-glass'
  glassBottle.position.y=by
  glassBottle.renderOrder=5
  bottle.add(glassBottle)
  // Crisp cool Fresnel glass silhouette rim so the belly, shoulders & flared neck read sharply at night.
  const glassRimMat=new T.ShaderMaterial({
   uniforms:{uDay:daylight},
   transparent:true,depthWrite:false,side:T.FrontSide,
   vertexShader:`
    varying vec3 vNorm,vEye;
    void main(){
     vNorm=normalize(normalMatrix*normal);
     vec4 mv=modelViewMatrix*vec4(position,1.);
     vEye=-mv.xyz;
     gl_Position=projectionMatrix*mv;
    }`,
   fragmentShader:`
    uniform float uDay;
    varying vec3 vNorm,vEye;
    void main(){
     float ndv=abs(dot(normalize(vNorm),normalize(vEye)));
     float edge=pow(1.-clamp(ndv,0.,1.),2.6);
     vec3 tint=mix(vec3(.26,.32,.46),vec3(.34,.40,.52),uDay);
     gl_FragColor=vec4(tint,edge*mix(.52,.42,uDay));
    }`
  })
  const glassRim=new T.Mesh(glassGeo,glassRimMat)
  glassRim.name='bottle-glass-rim'
  glassRim.position.y=by
  glassRim.renderOrder=6
  bottle.add(glassRim)
  // Subtle thick-glass lip ring & caustic base ring catching cool/purple rim light.
  const rimMat=new T.MeshPhongMaterial({
   color:0xdce8f8,emissive:0x2e1e58,emissiveIntensity:.14,
   specular:0xeaf4ff,shininess:220,transparent:true,opacity:.58,depthWrite:false
  })
  const lipRing=new T.Mesh(new T.TorusGeometry(.047,.0065,10,24),rimMat)
  lipRing.name='bottle-glass-lip'
  lipRing.rotation.x=Math.PI/2
  lipRing.position.y=by+.320
  lipRing.renderOrder=6
  bottle.add(lipRing)
  const baseRing=new T.Mesh(new T.TorusGeometry(.082,.0065,8,24),new T.MeshBasicMaterial({
   color:0x7038a8,transparent:true,opacity:.20,blending:T.AdditiveBlending,depthWrite:false
  }))
  baseRing.name='bottle-caustic-ring'
  baseRing.rotation.x=Math.PI/2
  baseRing.position.y=by+.010
  baseRing.renderOrder=5
  bottle.add(baseRing)

  // 6) Warm wooden cork stopper tucked snugly into the flared neck.
  const cork=cone(bottle,0xc49260,0,by+.328,0,.045,.035,.088,16)
  cork.name='bottle-cork'
  const corkRim=cone(bottle,0x85562f,0,by+.318,0,.039,.037,.020,16)
  corkRim.name='bottle-cork-band'
  const corkCap=ball(bottle,0xd2a170,0,by+.369,0,.043,.012,.043)
  corkCap.name='bottle-cork-cap'

  // Twisted hemp cord wrapped cleanly around the neck + knotted drape + parchment tag.
  const cord1=ring(bottle,0xc29b6c,0,by+.268,0,.043,.0055)
  cord1.rotation.set(Math.PI/2+.06,0,.05)
  cord1.name='bottle-cord-1'
  const cord2=ring(bottle,0x8f6b42,0,by+.281,0,.043,.0052)
  cord2.rotation.set(Math.PI/2-.05,0,-.06)
  cord2.name='bottle-cord-2'
  // Tiny front knot & twine leading right onto the miniature parchment tag.
  ball(bottle,0xcba678,.024,by+.272,.040,.0085,.0085,.0085).name='bottle-cord-knot'
  rod(bottle,0xbc9668,[.024,by+.270,.040],[.068,by+.230,.067],.0038,.0034,6).name='bottle-tag-string'
  const tag=G(bottle,.068,by+.210,.076,.42)
  tag.name='bottle-parchment-tag'
  tag.rotation.set(-.44,.42,-.18)
  box(tag,0xeedab2,0,0,-.002,.042,.054,.005)
  const tagFace=new T.Mesh(new T.PlaneGeometry(.040,.052),new T.MeshLambertMaterial({map:makeTagTexture()}))
  tagFace.position.z=.0015
  tagFace.name='bottle-tag-art'
  tag.add(tagFace)

  // 7) Subtle inner cosmic core orb (intentionally NOT added to glows[] so renderer.js never blows it out at night)
  //    plus a gentle soft purple point light illuminating the bottle, tag, cork, and cave stone perch.
  const coreBulb=new T.Mesh(
   new T.SphereGeometry(.016,12,10),
   new T.MeshBasicMaterial({color:0x7c40b2,transparent:true,opacity:.60,depthWrite:false})
  )
  coreBulb.name='bottle-cosmos-heart'
  coreBulb.position.set(0,bellyY,0)
  coreBulb.renderOrder=3
  bottle.add(coreBulb)
  const bottleLight=light(bottle,0,by+.18,.09,.40,1.65)
  bottleLight.color.setHex(0x8c44d8)

  const colViolet=new T.Color(0x8c44d8),colMagenta=new T.Color(0xa446c8)
  moving(bottle,t=>{
   const night=1-daylight.value
   uTime.value=t
   const pulse=.88+.12*sin(t*2.2)
   // Gently rotate galaxy planes and inner nebula cloud.
   discGroup.rotation.y=t*.28
   discGroup.rotation.z=-.34+.08*sin(t*.7)
   nebula.rotation.y=-t*.16
   innerCloud.scale.setScalar(.88+.18*sin(t*2.6+1.1))
   innerCloudMat.opacity=(.18+.08*night)*pulse
   glassMat.emissiveIntensity=.08+.12*night
   coreBulb.scale.setScalar(.84+.22*sin(t*2.8+.6))
   // Gently breathe soft violet-orchid bounce light without washing out the bottle or cave floor.
   bottleLight.color.copy(colViolet).lerp(colMagenta,.5+.5*sin(t*1.15))
   bottleLight.powerFactor=(.42+.18*night)*pulse
   // Orbit & twinkle all 8 golden/white stars lazily inside the belly.
   for(let i=0;i<stars.length;i++){
    const s=stars[i]
    const ph=t*s.speed+s.phase
    s.m.position.set(cos(ph)*s.r,sin(ph*1.3+i)*s.yAmp,sin(ph)*s.r)
    s.m.rotation.set(t*.9+i,t*1.4+i,ph*.5)
    const tw=.52+.48*sin(t*s.twinkle+s.phase*2.1)
    s.m.scale.set(.68+.50*tw,.92+.64*tw,.68+.50*tw)
    s.mat.opacity=.58+.42*tw
   }
   // Float 2 tiny stardust motes up the neck beneath the cork.
   for(let i=0;i<neckMotes.length;i++){
    const nm=neckMotes[i]
    const cy=(t*.34+nm.phase)%1
    nm.m.position.set(cos(t*2.3+i*3.1)*.016,by+.205+.092*cy,sin(t*2.0+i*2.4)*.016)
    nm.m.scale.setScalar(Math.max(.05,Math.sin(cy*Math.PI)))
    nm.mat.opacity=.85*Math.sin(cy*Math.PI)
   }
  })
 })
}

function makeTobleroneFaceTexture(showFrontDetails=true){
 const cn=document.createElement('canvas')
 cn.width=384;cn.height=1024
 const ctx=cn.getContext('2d')
 // Warm honey-gold cardstock base with subtle vertical lighting gradient.
 const bg=ctx.createLinearGradient(0,0,384,0)
 bg.addColorStop(0,'#d3a228')
 bg.addColorStop(.12,'#ecc044')
 bg.addColorStop(.52,'#f2ca54')
 bg.addColorStop(.88,'#e5b638')
 bg.addColorStop(1,'#c79522')
 ctx.fillStyle=bg
 ctx.fillRect(0,0,384,1024)
 // Subtle cardstock fiber grain for tactile miniature print feel.
 for(let i=0;i<180;i++){
  const gx=(i*53)%384,gy=(i*97)%1024,gl=22+((i*19)%48)
  ctx.fillStyle=i%2?'rgba(255,246,204,0.055)':'rgba(128,86,16,0.055)'
  ctx.fillRect(gx,gy,2,gl)
 }
 // Subtle darker fold edge trims so all three triangular ridges catch light crisply.
 ctx.fillStyle='rgba(116,74,10,0.22)'
 ctx.fillRect(0,0,12,1024)
 ctx.fillRect(372,0,12,1024)
 ctx.fillStyle='rgba(255,244,196,0.28)'
 ctx.fillRect(12,0,5,1024)
 ctx.fillRect(367,0,5,1024)
 // Bottom gold end-flap fold shadow.
 const botShade=ctx.createLinearGradient(0,956,0,1024)
 botShade.addColorStop(0,'rgba(124,78,14,0)')
 botShade.addColorStop(1,'rgba(98,58,8,0.28)')
 ctx.fillStyle=botShade
 ctx.fillRect(0,956,384,68)
 // Subtle top torn/open shadow just beneath the peeled foil collar.
 const topShade=ctx.createLinearGradient(0,0,0,56)
 topShade.addColorStop(0,'rgba(82,48,8,0.34)')
 topShade.addColorStop(1,'rgba(82,48,8,0)')
 ctx.fillStyle=topShade
 ctx.fillRect(0,0,384,56)

 if(showFrontDetails){
  // Iconic crimson-red vertical ribbon stripe framing the bold TOBLERONE lettering.
  ctx.fillStyle='#8c1818'
  ctx.fillRect(112,86,160,642)
  ctx.fillStyle='#c42828'
  ctx.fillRect(120,94,144,626)
  ctx.strokeStyle='#f3cf68'
  ctx.lineWidth=3
  ctx.strokeRect(128,102,128,610)
  // Horizontal crimson cap pinlines echoing classic Swiss packaging.
  ctx.fillStyle='#c42828'
  ctx.fillRect(34,76,316,10)
  ctx.fillRect(34,728,316,10)

  // Crisp bold vertical TOBLERONE typography running upward along the prism.
  ctx.save()
  ctx.translate(196,406)
  ctx.rotate(-Math.PI/2)
  ctx.font='900 72px Georgia, "Times New Roman", serif'
  ctx.textAlign='center'
  ctx.textBaseline='middle'
  ctx.fillStyle='rgba(70,10,10,0.45)'
  ctx.fillText('TOBLERONE',2,4)
  ctx.fillStyle='#f8e3a0'
  ctx.fillText('TOBLERONE',0,0)
  ctx.restore()

  // Alpine Matterhorn peak emblem in warm dark-chocolate brown & crisp snow white.
  ctx.save()
  ctx.translate(192,852)
  // Soft golden emblem medallion halo.
  ctx.fillStyle='rgba(255,239,182,0.42)'
  ctx.beginPath();ctx.moveTo(0,-92);ctx.lineTo(106,62);ctx.lineTo(-106,62);ctx.closePath();ctx.fill()
  // Main dark-brown mountain peak silhouette.
  ctx.fillStyle='#4e2d1b'
  ctx.beginPath()
  ctx.moveTo(-4,-82)
  ctx.lineTo(24,-40)
  ctx.lineTo(48,-6)
  ctx.lineTo(94,54)
  ctx.lineTo(-94,54)
  ctx.lineTo(-56,8)
  ctx.lineTo(-32,-26)
  ctx.closePath();ctx.fill()
  // Crisp snow-white sunlit left facet & secondary ridge.
  ctx.fillStyle='#f6f1e4'
  ctx.beginPath()
  ctx.moveTo(-4,-82)
  ctx.lineTo(-2,-24)
  ctx.lineTo(-22,2)
  ctx.lineTo(-10,48)
  ctx.lineTo(-36,48)
  ctx.lineTo(-28,12)
  ctx.lineTo(-56,8)
  ctx.lineTo(-32,-26)
  ctx.closePath();ctx.fill()
  // Tiny sunlit crest highlight on right flank.
  ctx.fillStyle='#e8dfc8'
  ctx.beginPath()
  ctx.moveTo(4,-66)
  ctx.lineTo(24,-40)
  ctx.lineTo(16,-14)
  ctx.lineTo(36,24)
  ctx.lineTo(18,18)
  ctx.lineTo(6,-18)
  ctx.closePath();ctx.fill()
  // Classic subtle upright silhouette accent nestled along the dark face.
  ctx.fillStyle='#e8bc42'
  ctx.beginPath()
  ctx.ellipse(22,12,7,14,-.25,0,Math.PI*2)
  ctx.fill()
  ctx.beginPath()
  ctx.arc(17,-4,4.5,0,Math.PI*2)
  ctx.fill()
  ctx.restore()

  // Tiny crisp 4.5 kg badge near the base edge.
  ctx.fillStyle='#c42828'
  ctx.beginPath()
  ctx.roundRect(122,934,140,46,10)
  ctx.fill()
  ctx.strokeStyle='#f3cf68'
  ctx.lineWidth=3
  ctx.stroke()
  ctx.font='700 28px Georgia, "Times New Roman", serif'
  ctx.fillStyle='#fff2c4'
  ctx.textAlign='center'
  ctx.textBaseline='middle'
  ctx.fillText('4.5 kg',192,958)
 }
 const tex=new T.CanvasTexture(cn)
 tex.colorSpace=T.SRGBColorSpace
 tex.anisotropy=4
 return tex
}
function makeTobleroneEndTexture(){
 const cn=document.createElement('canvas')
 cn.width=256;cn.height=256
 const ctx=cn.getContext('2d')
 ctx.fillStyle='#dfb234'
 ctx.fillRect(0,0,256,256)
 ctx.strokeStyle='rgba(112,70,12,0.38)'
 ctx.lineWidth=6
 ctx.beginPath();ctx.moveTo(20,20);ctx.lineTo(236,128);ctx.lineTo(20,236);ctx.closePath();ctx.stroke()
 ctx.strokeStyle='#c42828'
 ctx.lineWidth=5
 ctx.beginPath();ctx.moveTo(128,60);ctx.lineTo(128,196);ctx.stroke()
 const tex=new T.CanvasTexture(cn)
 tex.colorSpace=T.SRGBColorSpace
 return tex
}
// Sculpted Toblerone triangular-ridge chocolate peak matching the bar's
// equilateral prism cross-section (flat back spine along x=xBack, peak ridge toward +X).
function makeChocPeakGeo(width,height,depth,xBack=0){
 const hw=width*.5,hh=height*.5
 const rTop=hh*.28 // flat chamfered tooth crest so lantern light glints warmly
 const rRidge=hw*.16 // subtle flat ridge strip on the front apex
 // Base cross-section (flat back at x=xBack, tapering up to front tooth crest).
 const x0=xBack,x1=xBack+depth*.18,xPeak=xBack+depth
 const verts=[
  // Back spine rectangle (2 tris)
  V(x0,-hh,-hw), V(x0, hh,-hw), V(x0, hh, hw), V(x0,-hh, hw),
  // Narrow neck shoulder just forward of spine (4 tris)
  V(x1,-hh,-hw), V(x1, hh,-hw), V(x1, hh, hw), V(x1,-hh, hw),
  // Tapered front peak ridge (2 tris top-to-bottom along crest)
  V(xPeak,-rTop,-rRidge), V(xPeak, rTop,-rRidge), V(xPeak, rTop, rRidge), V(xPeak,-rTop, rRidge),
 ]
 const idx=[]
 const tri=(a,b,c)=>idx.push(a,c,b)
 // Back face (-X normal)
 tri(0,1,2); tri(0,2,3)
 // Side ring 0 -> 1 (spine walls)
 for(let i=0;i<4;i++){
  const j=(i+1)%4
  tri(i,4+i,4+j); tri(i,4+j,j)
 }
 // Tapered flanks 1 -> 2 (sculpted Toblerone pyramid walls)
 for(let i=0;i<4;i++){
  const j=(i+1)%4
  tri(4+i,8+i,8+j); tri(4+i,8+j,4+j)
 }
 // Front ridge crest cap (+X normal)
 tri(8,10,9); tri(8,11,10)
 const pos=[]
 for(const k of idx){
  const q=verts[k]
  pos.push(q.x,q.y,q.z)
 }
 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
 geo.computeVertexNormals()
 return geo
}
// Build a crinkled metallic foil flap spanning from inner mouth rim edge a->b,
// flaring slightly outward and curling back organically over the cardboard edge.
function makeFoilFlapGeo(a,b,outDir,upH,flare,seedOff){
 const cols=4,rows=3,pos=[],idx=[]
 const side=b.clone().sub(a),mid=a.clone().add(b).multiplyScalar(.5)
 for(let r=0;r<=rows;r++){
  const v=r/rows
  for(let c=0;c<=cols;c++){
   const u=c/cols
   const p=a.clone().lerp(b,u)
   // Taper flap slightly narrower near its torn curled tip.
   const taper=1-.16*v*v
   p.sub(mid).multiplyScalar(taper).add(mid)
   // Flare progressively outward over the wrapper lip + gentle jagged tear edge.
   const tear=v>.92?(.008*sin(u*11.3+seedOff)+.004*cos(u*21.7+seedOff)):0
   const crinkle=(.0055*sin(u*9.5+v*6.2+seedOff)+.0035*cos(u*15.1-v*8.4+seedOff*1.7))*v
   const droop=v*v*flare
   p.addScaledVector(outDir,droop+crinkle)
   p.y+=(upH*v*(1-.38*v*v)+tear+.004*cos(u*12.4+seedOff)*v)
   pos.push(p.x,p.y,p.z)
  }
 }
 for(let r=0;r<rows;r++){
  for(let c=0;c<cols;c++){
   const i0=r*(cols+1)+c,i1=i0+1,i2=i0+cols+1,i3=i2+1
   idx.push(i0,i2,i1,i1,i2,i3)
  }
 }
 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
 geo.setIndex(idx)
 const ni=geo.toNonIndexed()
 ni.computeVertexNormals()
 return ni
}
// Giant 4.5 kg Golden Toblerone Trophy leaning organically against the left cave wall post
// right beside the ComfyUI galaxy bottle, with opened silver-foil top, 3 dark-milk-chocolate
// peaks, and 1 loose snapped-off triangular chunk resting on torn foil at its foot.
function giantToblerone(p){
 district(619423,()=>{
  const floorY=.0275
  const S=.145, H=S*Math.sqrt(3)*.5
  const tilt=21*Math.PI/180
 // Back edge B1-B2 sits flush on tile_0_0 at y=floorY; highest chocolate peak back corner
 // (x_local=0.010, y_local=0.514) rests flush against the sloped inner face of post_-1 (z=0.433).
 const yTopContact=floorY+.010*sin(tilt)+.514*cos(tilt)
 const postFaceX=-.6187-(yTopContact-.4542)*(-.0769/.9970)
 const barX=postFaceX-.010*cos(tilt)+.514*sin(tilt)
  const barZ=.433

  const trophy=G(p,barX,floorY,barZ)
  trophy.name='giant-toblerone'
  trophy.rotation.z=tilt

  // Equilateral triangular cross-section in local XZ:
  // Flat back B1-B2 at x=0 (leaning against left wall post), sharp ridge F at x=+H.
  const B1=V(0,0,-S*.5), B2=V(0,0,S*.5), F=V(H,0,0)
  // Cleanly opened top rim slanted lower on the front ridge so all 3 chocolate peaks show boldly!
  const hB1=.445, hB2=.438, hF=.358

  const faceTexFront=makeTobleroneFaceTexture(true)
  const faceTexSide=makeTobleroneFaceTexture(true)
  const endTex=makeTobleroneEndTexture()
  const wrapMatFront=new T.MeshPhongMaterial({
   map:faceTexFront,specular:0x7c5f24,shininess:24,emissive:0x2b1b04,emissiveIntensity:.08
  })
  const wrapMatSide=new T.MeshPhongMaterial({
   map:faceTexSide,specular:0x6b5120,shininess:20,emissive:0x221504,emissiveIntensity:.06
  })
  const endMat=new T.MeshPhongMaterial({
   map:endTex,specular:0x6b5120,shininess:18,emissive:0x1e1304,emissiveIntensity:.06
  })

  // Helper to create one clean UV-mapped trapezoidal cardstock face (CCW outward winding).
  function makeFacePanel(p0,p1,h0,h1,mat,name){
   const pos=new Float32Array([
    p0.x,0,p0.z,  p1.x,0,p1.z,  p1.x,h1,p1.z,
    p0.x,0,p0.z,  p1.x,h1,p1.z, p0.x,h0,p0.z,
   ])
   const uv=new Float32Array([
    0,0, 1,0, 1,h1/.445,
    0,0, 1,h1/.445, 0,h0/.445,
   ])
   const geo=new T.BufferGeometry()
   geo.setAttribute('position',new T.BufferAttribute(pos,3))
   geo.setAttribute('uv',new T.BufferAttribute(uv,2))
   geo.computeVertexNormals()
   const m=new T.Mesh(geo,mat)
   m.name=name
   m.castShadow=true;m.receiveShadow=true
   trophy.add(m)
   return m
  }
  // Winding verified outward: B2->F faces (+0.5, 0, +0.866) toward cave mouth!
  makeFacePanel(B2,F,hB2,hF,wrapMatFront,'toblerone-face-front')
  makeFacePanel(F,B1,hF,hB1,wrapMatSide,'toblerone-face-inner')
  makeFacePanel(B1,B2,hB1,hB2,wrapMatSide,'toblerone-face-back')

  // Bottom triangular end flap (normal -Y) resting firmly on floor.
  const capGeo=new T.BufferGeometry()
  capGeo.setAttribute('position',new T.Float32BufferAttribute([
  B1.x,0,B1.z, F.x,0,F.z, B2.x,0,B2.z
  ],3))
  capGeo.setAttribute('uv',new T.Float32BufferAttribute([.08,.08,.08,.92,.92,.50],2))
  capGeo.computeVertexNormals()
  const cap=new T.Mesh(capGeo,endMat)
  cap.name='toblerone-bottom-cap'
  cap.castShadow=true;cap.receiveShadow=true
  trophy.add(cap)

  // Crisp cardboard wall-thickness rim lip around the open triangular mouth.
  const center=V(H/3,0,0)
  const insetPt=(pt,h,f)=>pt.clone().lerp(center,f).add(V(0,h,0))
  const rimGeo=new T.BufferGeometry()
  const rPos=[]
  const oB1=V(B1.x,hB1,B1.z),oB2=V(B2.x,hB2,B2.z),oF=V(F.x,hF,F.z)
  const iB1=insetPt(B1,hB1,.09),iB2=insetPt(B2,hB2,.09),iF=insetPt(F,hF,.09)
  for(const [a,b,c,d] of [[oB2,oF,iF,iB2],[oF,oB1,iB1,iF],[oB1,oB2,iB2,iB1]]){
   for(const q of [a,b,c,a,c,d]) rPos.push(q.x,q.y,q.z)
  }
  rimGeo.setAttribute('position',new T.Float32BufferAttribute(rPos,3))
  rimGeo.computeVertexNormals()
  const rim=new T.Mesh(rimGeo,new T.MeshPhongMaterial({
   color:0xedd074,specular:0x8a6d2a,shininess:18,side:T.DoubleSide
  }))
  rim.name='toblerone-rim-lip'
  rim.castShadow=true;rim.receiveShadow=true
  trophy.add(rim)

  // Crumpled silver-foil liner & peeled-back collar flaps (Phong metallic gleam, no envMap needed).
  const foilMat=new T.MeshPhongMaterial({
   color:0xd6dce2,specular:0xf8fcff,shininess:140,
   emissive:0x1b2028,emissiveIntensity:.14,flatShading:true,side:T.DoubleSide
  })
  // Inner foil sleeve descending inside the open mouth so zero hollow voids ever show.
  const sGeo=new T.BufferGeometry()
  const sPos=[]
  const dB1=insetPt(B1,.29,.095),dB2=insetPt(B2,.29,.095),dF=insetPt(F,.29,.095)
  for(const [a,b,c,d] of [[iB2,iF,dF,dB2],[iF,iB1,dB1,dF],[iB1,iB2,dB2,dB1]]){
   for(const q of [a,b,c,a,c,d]) sPos.push(q.x,q.y,q.z)
  }
  sGeo.setAttribute('position',new T.Float32BufferAttribute(sPos,3))
  sGeo.computeVertexNormals()
  const liner=new T.Mesh(sGeo,foilMat)
  liner.name='toblerone-foil-liner'
  liner.receiveShadow=true
  trophy.add(liner)

  // 3 crinkled silver-foil collar flaps curling back outward from the three top rim edges.
  const nFront=V(.5,0,.866).normalize()
  const nInner=V(.5,0,-.866).normalize()
  const nBack=V(-1,0,0)
  const flaps=[
   ['toblerone-foil-flap-front',iB2,iF,nFront,.038,.034,1.1],
   ['toblerone-foil-flap-inner',iF,iB1,nInner,.040,.030,2.7],
  ['toblerone-foil-flap-back',iB1,iB2,nBack,.028,.004,4.3],
  ]
  for(const [name,a,b,out,upH,flare,seedOff] of flaps){
   const fm=new T.Mesh(makeFoilFlapGeo(a,b,out,upH,flare,seedOff),foilMat)
   fm.name=name
   fm.castShadow=true;fm.receiveShadow=true
   trophy.add(fm)
  }

  // 3 crisp dark-milk-chocolate triangular peaks peeking out the opened foil top.
  const chocMat=new T.MeshPhongMaterial({
   color:0x4e2d1b,specular:0x9c6d48,shininess:52,
   emissive:0x160a04,emissiveIntensity:.12,flatShading:true
  })
  // Continuous dark-chocolate base spine slab tucked cleanly inside the wrapper (x>=0.010).
  const spine=new T.Mesh(new T.BoxGeometry(.024,.185,.106),chocMat)
  spine.name='toblerone-choc-spine'
  spine.position.set(.022,.398,0)
  spine.castShadow=true;spine.receiveShadow=true
  trophy.add(spine)

  const peakGeo=makeChocPeakGeo(.108,.062,.094,.010)
  const peakHeights=[.355,.419,.483]
  peakHeights.forEach((py,i)=>{
   const pk=new T.Mesh(peakGeo,chocMat)
   pk.name='toblerone-choc-peak-'+i
   pk.position.set(0,py,0)
   pk.castShadow=true;pk.receiveShadow=true
   trophy.add(pk)
  })

  // Loose snapped-off triangular chocolate pyramid chunk resting on a torn silver-foil scrap
  // right at the Toblerone's front-right foot on the stone floor (y=floorY).
 const scrapX=-.312,scrapZ=.550
 const scrap=G(p,scrapX,floorY,scrapZ,.52)
 scrap.name='toblerone-floor-scrap'

 // Crinkled irregular metallic foil scrap sitting just above floorY (zero z-fighting, zero float).
 const fRows=5,fCols=6,fPos=[],fIdx=[]
 for(let r=0;r<=fRows;r++){
  for(let c=0;c<=fCols;c++){
   const u=c/fCols-.5,v=r/fRows-.5
   const rad=Math.hypot(u,v)
   const jitter=.86+.18*sin(u*14+v*11+1.2)+.10*cos(v*17-u*9)
   const px=u*.104*jitter
   const pz=v*.086*jitter
    const edgeCurl=Math.max(0,rad-.24)*.052
    const crinkle=.0035*sin(u*18+v*13)+.0025*cos(u*23-v*17)
    const py=Math.max(.0016,.0022+edgeCurl+crinkle)
    fPos.push(px,py,pz)
   }
  }
  for(let r=0;r<fRows;r++){
   for(let c=0;c<fCols;c++){
    const i0=r*(fCols+1)+c,i1=i0+1,i2=i0+fCols+1,i3=i2+1
    fIdx.push(i0,i2,i1,i1,i2,i3)
   }
  }
  const foilScrapGeo=new T.BufferGeometry()
  foilScrapGeo.setAttribute('position',new T.Float32BufferAttribute(fPos,3))
  foilScrapGeo.setIndex(fIdx)
  const foilScrap=new T.Mesh(foilScrapGeo.toNonIndexed(),foilMat)
  foilScrap.geometry.computeVertexNormals()
  foilScrap.name='toblerone-foil-scrap'
  foilScrap.castShadow=true;foilScrap.receiveShadow=true
  scrap.add(foilScrap)

  // Snapped triangular chocolate pyramid chunk seated flush on the silver foil scrap.
  const chunkGeo=makeChocPeakGeo(.082,.048,.062,0)
  const chunk=new T.Mesh(chunkGeo,chocMat)
  chunk.name='toblerone-snapped-chunk'
  // Rotate +90° around Z so its flat back/fracture face sits flat on the foil scrap & triangular ridge points UP!
  chunk.rotation.set(0,-.26,Math.PI*.5)
  chunk.position.set(-.004,.0034,.002)
  chunk.castShadow=true;chunk.receiveShadow=true
  scrap.add(chunk)
  // Subtle lighter matte cocoa fracture wafer peeking slightly under the snapped base edge.
  const snapFace=new T.Mesh(
   new T.BoxGeometry(.044,.004,.078),
   new T.MeshLambertMaterial({color:0x6d4229})
  )
  snapFace.name='toblerone-chunk-fracture'
  snapFace.rotation.y=-.26
  snapFace.position.set(-.004,.0046,.002)
  scrap.add(snapFace)
  // Two tiny loose dark chocolate crumbs resting right on the foil scrap.
  const crumbMat=new T.MeshLambertMaterial({color:0x4a2917})
  for(const [cx,cz,cs] of [[.034,.022,.0075],[.024,-.028,.0060]]){
   const cm=new T.Mesh(new T.DodecahedronGeometry(cs,0),crumbMat)
   cm.position.set(cx,.0024+cs*.65,cz)
   cm.scale.set(1.2,.75,.95)
   cm.rotation.set(.4,cx*40,.2)
   cm.castShadow=true;cm.receiveShadow=true
   scrap.add(cm)
  }
 })
}
