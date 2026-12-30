import {T,world,G,rod,ball,box,cone,rock,mesh,light,hot,district,V,TAU,rand,pick,sin,cos} from './kit.js'
import {H} from './terrain.js'
const glades=[]
const monolithSilverGlow=new T.Color(0xcde2f8)
let monolithAura=null,monolithLight=null,monolithSilver=null,monolithObsidian=null,monolithPulse=0,monolithClock=0
export function duskOnRidge(day,t){
 monolithClock=t
 for(let {m,l,x} of glades){
  const warmth=(1-day)*(.91+.09*sin(t*1.7+x))
  m.emissiveIntensity=.043+.89*warmth
  l.powerFactor=.018+warmth
 }
 if(monolithAura||monolithLight){
  const night=Math.pow(1-day,1.35)
  const pulse=Math.max(0,1-(t-monolithPulse)/3.2)
  const ring=pulse*Math.sin(pulse*Math.PI)
  const breathe=.9+.1*sin(t*1.35)
  const auraAmt=night*breathe+ring*.85
  if(monolithAura){
   const opacity=Math.min(.14,auraAmt*.14)
   monolithAura.material.opacity=opacity
   monolithAura.visible=opacity>.001
   monolithAura.scale.setScalar(monolithAura.visible?Math.min(.40,.24+.14*auraAmt):.001)
  }
  if(monolithLight)monolithLight.powerFactor=.01+.95*night*breathe+ring*1.35
  if(monolithSilver)monolithSilver.color.setHex(0x7d92a8).lerp(monolithSilverGlow,Math.min(1,night*.45+ring*.75))
  if(monolithObsidian)monolithObsidian.emissiveIntensity=.28+.24*night+ring*.55
 }
}

// Sample the vertical outline looking out from the plateau. Embed each ledge
// into that contour so the path at the foot of the crag stays clear.
function face(a,height){
 let lo=.15,hi=1.57
 for(let j=0;j<12;j++){
  let r=(hi+lo)*.5
  if(H(-3.6-r*cos(a),1.22+r*sin(a))>height)lo=r
  else hi=r
 }
 const r=lo-.055
 return G(world,-3.6-r*cos(a),height,1.22+r*sin(a),a-Math.PI/2)
}

const moss=[0x637531,0x6d832b,0x829132,0x98a83b]
function fern(p,x,y,z,s){
 let f=G(p,x,y,z,0,s)
 for(let i=0;i<6;i++){
  let leaf=G(f,0,0,0,i*2.4)
  let len=rand(.168,.274),rise=rand(.128,.297)
  let point=t=>V(0,rise*t*(1.85-1.12*t),len*t)
  for(let k=0;k<5;k++){
   let t=(k+.2)/5,b=point(t)
   rod(leaf,0x739332,point(k/5).toArray(),point((k+1)/5).toArray(),.007,.004,4)
   let w=.019+.049*sin(Math.PI*t)
   if(!k)continue
   for(let side of [-1,1]){
    const tip=b.clone().add(V(w*side,.019,.044))
    rod(leaf,pick(moss),b.toArray(),tip.toArray(),.023,.002,4)
   }
  }
 }
}
function hanging(p,x,y,z,len){
 for(let i=0;i<3;i++){
  let b=V(x+.083*i,y,z)
  const n=Math.ceil(len/.082)-i*2
  for(let j=1;j<=n;j++){
   let a=b
   b=V(x+.083*i+.037*sin(j*.99+i),y-j*.082,z+.044*sin(j*.67)+j*.007)
   rod(p,0x48562b,a.toArray(),b.toArray(),.009,.007,5)
   let side=(j%2)*2-1
   let size=.106-.043*j/n
   const l=rock(p,pick(moss),b.x+.036*side,b.y,b.z+.019,size*.66,size,.031)
   l.rotation.z=side*.52
  }
 }
}

// The caps keep their warm daylight colour and pick up a dim amber glow after dusk.
function fungi(p,x,y,z){
 const nest=G(p,x,y,z)
 const m=new T.MeshLambertMaterial({color:0xed8226,emissive:0xff8028})
 for(let [u,v,s] of [[-.079,.005,.67],[.025,.028,1],[.113,-.019,.5]]){
  const mushroom=G(nest,u,0,v,0,s)
  mushroom.rotation.z=-u*1.71
  cone(mushroom,0xffdd99,0,.076,0,.022,.031,.172,7)
  ball(mushroom,0xffdfad,0,.143,0,.083,.019,.085)
  const cap=mesh(mushroom,new T.SphereGeometry(.091,10,5,0,Math.PI*2,0,1.56),0xffffff,0,.148,0,1,.817,1)
  cap.material=m
  for(let j=0;j<4;j++)ball(mushroom,0xffedbf,.063*cos(j*1.57),.201,.062*sin(j*1.57),.012)
 }
 const l=light(nest,0,.18,.133,.126,.745)
 glades.push({m,l,x})
}

export function ridge(){
 const umber=[0x806353,0x907362,0x74594b,0x856e61,0xa48467]
 // azimuth, centre height, lateral radius, height radius, depth, plant
 const slabs=[
  [.17,1.52,.346,.656,.256,0],[.31,.767,.283,.377,.238,1],
  [.437,1.655,.239,.471,.285,0],[.567,1.158,.327,.569,.319,2],
  [.645,.381,.336,.352,.232,0],[.897,.312,.261,.53,.256,1],
  [.826,1.426,.291,.644,.288,0],[.951,1.879,.307,.426,.245,0],
  [1.093,1.29,.375,.364,.376,3],[1.13,.77,.312,.337,.289,0],
  [1.19,.306,.223,.382,.252,1],[.412,2.171,.284,.318,.226,0],
  [-.596,1.786,.265,.417,.256,0],[-.373,1.302,.282,.386,.249,0],
  [-.183,1.724,.224,.378,.264,3],[-.121,.576,.231,.321,.199,0],
  [-.043,1.003,.172,.333,.215,0]
 ]
 for(let [a,y,w,h,d,plant] of slabs){
  let p=face(a,y)
  const slab=rock(p,pick(umber),0,0,0,w,h,d)
  slab.rotation.set(-.12,rand(-.26,.26),rand(-.22,.22))
  if(!plant)continue
  let ledge=h*.674
  rock(p,0xa58263,0,ledge-.055,.105,w*1.07,.126,d)
  rock(p,0x728034,0,ledge+.01,.123,w*1.04,.091,d*.937)
  for(let k=0;k<7;k++){
   const t=k*.449
   rock(p,pick(moss),.86*w*cos(t),ledge+.029,.108+d*.8*sin(t),rand(.068,.105),.068,.091)
  }
  if(plant===1)fern(p,0,ledge+.054,.194,.84)
  if(plant===2)fungi(p,.006,ledge+.078,.284)
  if(plant===3){
   fern(p,.122,ledge+.068,.199,a<0?.68:1.076)
   hanging(p,a<0?-.109:-.231,ledge+.05,d+.063,a<0?.405:.583)
  }
 }
 district(2001010409,monolith)
}

// Dramatic grounded rocky cliff promontory on the upper rear-west ridge (-0.88, -1.95),
// clear of all paths, pools and trees, overlooking the crystal waterfall headwaters,
// Treehouse loft and Hobbit Hole.
function coolAuraTexture(){
 const cn=document.createElement('canvas');cn.width=cn.height=128
 const ctx=cn.getContext('2d'),g=ctx.createRadialGradient(64,64,0,64,64,64)
 for(const [a,b] of [[0,.36],[.2,.20],[.46,.07],[.76,.016],[1,0]]){
  g.addColorStop(a,'rgba(148,186,232,'+b+')')
 }
 ctx.fillStyle=g;ctx.fillRect(0,0,128,128)
 const tex=new T.CanvasTexture(cn);tex.colorSpace=T.SRGBColorSpace
 return tex
}

function monolith(){
 const px=-.88,pz=-1.95,plinthY=3.04,baseY=1.12
 const site=G(world,px,0,pz,-.38)
 site.name='monolith-promontory'
 const slate=[0x34383f,0x2d3138,0x3c4149,0x292d33]
 const crag=[0x504d4e,0x5e5854,0x454346,0x665e58,0x4b4a4e]

 // Deep craggy basalt bastion plunging straight down to y=1.12 so every edge is buried in rock.
 const hSpan=plinthY-baseY
 cone(site,0x48464a,0,baseY+hSpan*.5,0,.64,.92,hSpan,10)
 for(let i=0;i<11;i++){
  const a=i*TAU/11+rand(-.14,.14)
  const r=rand(.46,.62)
  const h=rand(1.15,1.88)
  const topY=plinthY-rand(.06,.22)
  const w=rand(.24,.36),d=rand(.22,.34)
  const b=rock(site,pick(crag),r*sin(a),topY-h*.5,r*cos(a),w,h*.55,d)
  b.rotation.set(rand(-.08,.08),a,rand(-.08,.08))
 }
 // Uphill shoulder rocks knitting the shelf seamlessly into the upper ridge slope.
 for(const [ox,oy,oz,w,ht,d] of [
  [.44,plinthY-.16,.38,.36,.26,.34],
  [-.38,plinthY-.14,.44,.34,.24,.32],
  [.12,plinthY-.12,.52,.42,.24,.32]
 ])rock(site,pick(crag),ox,oy,oz,w,ht,d,true)

 // Flat dark-slate clearing slab with stepped stone rim and subtle mossy joints.
 cone(site,0x3c4048,0,plinthY-.07,0,.66,.72,.14,14)
 cone(site,0x2e3239,0,plinthY-.012,0,.59,.61,.028,16)
 // Irregular flat dark-slate flagstones inset across the clearing surface.
 for(let i=0;i<7;i++){
  const a=i*TAU/7+.22,r=rand(.22,.43)
  const flag=box(site,pick(slate),r*sin(a),plinthY+.001,r*cos(a),rand(.18,.26),.016,rand(.15,.22))
  flag.rotation.y=a+rand(-.35,.35)
 }
 // Delicate mossy edge tufts around the rim of the slate shelf.
 for(let i=0;i<9;i++){
  const a=i*TAU/9+rand(-.18,.18),r=rand(.51,.60)
  rock(site,pick(moss),r*sin(a),plinthY+.014,r*cos(a),rand(.075,.115),.032,rand(.068,.105))
 }

 // Low carved dark-slate plinth collar clasping the base of the obsidian slab.
 box(site,0x25282e,0,plinthY+.028,0,.68,.056,.275)
 box(site,0x363b42,0,plinthY+.012,0,.74,.024,.335)

 // Five small mossy standing stones ringing the clearing (open sightline facing outward).
 const ringAngles=[.62,1.62,2.55,3.72,4.85]
 for(const [i,a] of ringAngles.entries()){
  const r=rand(.45,.52)
  const stH=rand(.22,.35)
  const st=G(site,r*sin(a),plinthY-.01,r*cos(a),a+rand(-.3,.3))
  st.rotation.z=rand(-.08,.08);st.rotation.x=rand(-.06,.06)
  rock(st,pick(slate),0,stH*.45,0,rand(.072,.098),stH*.56,rand(.055,.076),true)
  // Moss cushion draped over each standing stone crown.
  rock(st,pick(moss),rand(-.01,.01),stH*.92,rand(-.01,.01),rand(.055,.078),.026,rand(.048,.066))
  if(i%2===0)ball(st,0xc4c8a6,rand(-.022,.022),stH*.52,.054,.012,.010,.008)
 }

 // Exact 1:4:9 pure-black Obsidian Monolith (u = 0.135 -> 0.135 x 0.54 x 1.215),
 // anchored 0.10 units down into the dark-slate plinth collar.
 const t=.135,w=t*4,h=t*9,yCenter=h*.5-.10
 const m=G(site,0,plinthY,0)
 m.name='monolith'
 m.userData.live=true
 monolithObsidian=new T.MeshPhongMaterial({
  color:0x14171c,emissive:0x05080d,emissiveIntensity:.32,
  specular:0x708aa6,shininess:165
 })
 const body=new T.Mesh(new T.BoxGeometry(w,h,t),monolithObsidian)
 body.position.y=yCenter
 body.castShadow=body.receiveShadow=true
 body.name='monolith-body'
 m.add(body)

 // Delicate silver moonlit top-rim strip (0x7d92a8), flush at top with zero z-fighting.
 monolithSilver=new T.MeshBasicMaterial({color:0x7d92a8})
 const topY=yCenter+h*.5+.002
 for(const s of [-1,1]){
  const edgeX=new T.Mesh(new T.BoxGeometry(w+.004,.004,.008),monolithSilver)
  edgeX.position.set(0,topY,s*(t*.5-.002))
  m.add(edgeX)
  const edgeZ=new T.Mesh(new T.BoxGeometry(.008,.004,t-.012),monolithSilver)
  edgeZ.position.set(s*(w*.5-.002),topY,0)
  m.add(edgeZ)
 }

 // Faint cool twilight halo strictly above the top edge (own SpriteMaterial, NOT in glows[],
 // max scale 0.40 so half-height 0.20 < 0.216 clearance — never intersects the slab from any angle).
 monolithAura=new T.Sprite(new T.SpriteMaterial({
  map:coolAuraTexture(),blending:T.AdditiveBlending,depthWrite:false,transparent:true,opacity:0
 }))
 monolithAura.position.set(0,yCenter+h*.5+.22,0)
 monolithAura.scale.setScalar(.001)
 monolithAura.visible=false
 m.add(monolithAura)

 // Gentle cool twilight PointLight illuminating the basalt plinth and surrounding standing stones.
 monolithLight=light(m,0,yCenter+h*.22,.14,.62,2.15)
 monolithLight.color.setHex(0x8ab0e0)
 monolithLight.powerFactor=.01

 const s=hot(site,0,plinthY+yCenter+.04,0,.85,'The Monolith',
  'A silent 1:4:9 obsidian slab rooted on a dark-slate ridge overlooking the valley. Tap to awaken its twilight hum.',
  ()=>{monolithPulse=monolithClock})
 s.zoom=2.15
}


