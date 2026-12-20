import {T,G,mesh,cone,rod,ball,ring,ivory,brass,bark,moving,light,tick,TAU,cos,sin} from './kit.js'
import {daylight} from './flow.js'

// Low contrast curls suspended above the tea. Only a mug-sized area of
// the screen is shaded. The base of both curls stays at the liquid surface.
const time={value:0}
tick.push(t=>time.value=t)
export function teacup(room){
 const g=G(room,-.34,.609,.04,-.35)
 g.name='studio-tea'
 const dye=0x488685
 cone(g,dye,0,.019,0,.064,.053,.038,18)
 cone(g,ivory,0,.092,0,.076,.064,.122,18)
 cone(g,dye,0,.137,0,.075,.074,.015,18)
 cone(g,0x492419,0,.154,0,.071,.071,.004,20)
 ring(g,ivory,0,.157,0,.073,.007).rotation.x=Math.PI/2
 ring(g,ivory,-.078,.08,0,.043,.011)
 const star=G(g,0,.081,.072)
 for(let j=0;j<6;j++){
  const a=j*TAU/6
  rod(star,0xa44725,[0,0,0],[.027*sin(a),.025*cos(a),0],.004,.002,5)
 }
 ball(g,brass,.021,.157,.045,.019,.001,.005)
 const vapour=new T.ShaderMaterial({
  uniforms:{time,daylight},transparent:true,depthWrite:false,side:T.FrontSide,
  vertexShader:`
   varying vec2 st;
   void main(){
    st=uv;
    vec4 eye=modelViewMatrix*vec4(0.,.159,0.,1.);
    eye.xy+=vec2((uv.x-.5)*.254,uv.y*.272);
    gl_Position=projectionMatrix*eye;
   }`,
  fragmentShader:`
   varying vec2 st;
   uniform float time,daylight;
   void main(){
    float u=st.y;
    float s=0.;
    for(int i=0;i<2;i++){
     float k=float(i),t=time*(1.977+.121*k);
     float wind=sin(8.51*u-t+2.93*k);
     float d=st.x-.5-(k-.5)*.087-wind*(.024+.133*u)-.138*u*u;
     float w=.037+.071*u;
     float pulse=.68+.32*cos(11.58*u-2.267*t+2.956*k);
     s+=exp(-d*d/(w*w))*pulse;
    }
    float gate=smoothstep(.0,.147,u)*(1.-smoothstep(.249,.998,u));
    gl_FragColor=vec4(1.,.894,.762,s*gate*(.217+.063*daylight));
   }`
 })
 const steam=new T.Mesh(new T.PlaneGeometry(1,1),vapour)
 steam.name='tea-steam'
 g.add(steam)
 emptyMug(room,'studio-empty-mug-1',-.63,.609,-.10,-.35,0x6b9080,0xf2e6cf,0x49665a,.062,.118,.4)
 emptyMug(room,'studio-empty-mug-2',-.84,.609,.04,.75,0xc87d4b,0xf3e8d2,0x7a4a31,.058,.132,1.9,true)
 spaghettiBowl(room)
 latentFlask(room)
}
// Thick-walled hollow ceramic mug with dried espresso dregs and no steam.
function emptyMug(room,name,x,y,z,rot,glaze,innerCol,footCol,outerR,h,dregsAngle,tipped=false){
 const root=G(room,x,y,z,rot)
 root.name=name
 const g=tipped?G(root,0,outerR*.97,-h*.46):root
 if(tipped){
  g.rotation.x=Math.PI/2-.05
  g.rotation.z=-.35
  const spillMat=new T.MeshPhongMaterial({color:0x3a1c10,shininess:42,specular:0x7d523a})
  const spill=new T.Mesh(new T.CylinderGeometry(.044,.048,.0018,18),spillMat)
  spill.scale.set(1.22,1,.82)
  spill.position.set(.01,.001,h*.62)
  root.add(spill)
 }
 const baseR=outerR*.84,wall=.0085,floorY=.018,innerR=outerR-wall
 // Footed base disk (flush at y=0) + hollow ceramic lathe body
 cone(g,footCol,0,.009,0,baseR*.99,baseR*.93,.018,22)
 const outerPts=[
  new T.Vector2(baseR,.016),
  new T.Vector2(outerR*.97,.032),
  new T.Vector2(outerR*.99,h*.62),
  new T.Vector2(outerR,h-.009),
  new T.Vector2(outerR-.001,h-.003),
  new T.Vector2(outerR-wall*.35,h),
  new T.Vector2(innerR+.001,h-.002),
  new T.Vector2(innerR,h-.008),
  new T.Vector2(innerR*.96,floorY+.006),
 new T.Vector2(innerR*.88,floorY+.001)
]
const mGeo=new T.LatheGeometry(outerPts,22);mGeo.computeVertexNormals()
const body=mesh(g,mGeo,glaze)
 body.name=name+'-body'
 // Contrasting glazed ceramic inner floor & lip accent
 const innerFloor=cone(g,innerCol,0,floorY+.0005,0,innerR*.89,innerR*.89,.002,20)
 innerFloor.name=name+'-inner-floor'
 const rimRing=ring(g,innerCol,0,h-.001,0,(outerR+innerR)*.5,wall*.48)
 rimRing.rotation.x=Math.PI/2
 // Smooth curved C-handle anchored into the outer ceramic wall
 const hCurve=new T.CatmullRomCurve3([
  new T.Vector3(-(outerR-.006),h*.76,0),
  new T.Vector3(-(outerR+.032),h*.71,0),
  new T.Vector3(-(outerR+.036),h*.47,0),
  new T.Vector3(-(outerR+.026),h*.28,0),
  new T.Vector3(-(outerR-.008),h*.24,0)
 ])
 const handle=mesh(g,new T.TubeGeometry(hCurve,12,.0085,7,false),glaze)
 handle.name=name+'-handle'
 // Dried dark coffee-ring dregs & shallow espresso residue crescent at bottom inside
 const dregsMat=new T.MeshPhongMaterial({
  color:0x32170d,shininess:28,specular:0x6e4730
 })
 const stainMat=new T.MeshPhongMaterial({
  color:0x633720,shininess:16,specular:0x8a5b3e
 })
 const ringGeo=new T.TorusGeometry(innerR*.66,.0042,6,20)
 const dregsRing=new T.Mesh(ringGeo,dregsMat)
 dregsRing.name=name+'-dregs-ring'
 dregsRing.rotation.x=Math.PI/2
 dregsRing.position.set(cos(dregsAngle)*.004,floorY+.0022,sin(dregsAngle)*.004)
 g.add(dregsRing)
 // Pooled dark espresso crescent at bottom
 const pool=new T.Mesh(new T.CylinderGeometry(innerR*.52,innerR*.54,.0018,16),dregsMat)
 pool.name=name+'-dregs-pool'
 pool.position.set(cos(dregsAngle)*.007,floorY+.0018,sin(dregsAngle)*.007)
 g.add(pool)
 // Subtle dried coffee tide ring climbing the inner ceramic wall
 const tide=new T.Mesh(new T.CylinderGeometry(innerR*.955,innerR*.945,.006,20,1,true),stainMat)
 tide.name=name+'-tide-ring'
 tide.position.y=floorY+.019
 tide.material.side=T.DoubleSide
 g.add(tide)
}
// White ceramic bowl of half-eaten spaghetti with crimson marinara, basil, smear, and leaning silver fork.
function spaghettiBowl(room){
 const g=G(room,-.60,.609,.16,-.15)
 g.name='spaghetti-bowl'
 const ceramic=0xf6efe2,stripe=0x488685,noodleA=0xe8c058,noodleB=0xddb046,noodleC=0xf0cc6a
 const footR=.054,rimR=.106,h=.070,wall=.0085,innerFloorY=.016
 // Turned ceramic bowl profile (outer + rolled rim + deep hollow concave interior)
 const bowlPts=[
  new T.Vector2(.003,0),
  new T.Vector2(footR,0),
  new T.Vector2(footR+.003,.009),
  new T.Vector2(footR+.016,.016),
  new T.Vector2(.084,.029),
  new T.Vector2(.099,.049),
  new T.Vector2(rimR,.066),
  new T.Vector2(rimR-.002,h),
  new T.Vector2(rimR-wall*.5,h+.0015),
  new T.Vector2(rimR-wall,h-.001),
  new T.Vector2(rimR-wall-.004,.052),
  new T.Vector2(.074,.031),
  new T.Vector2(.048,.019),
  new T.Vector2(.003,innerFloorY)
 ]
 const bGeo=new T.LatheGeometry(bowlPts,26);bGeo.computeVertexNormals()
 const bowl=mesh(g,bGeo,ceramic)
 bowl.name='spaghetti-bowl-ceramic'
 // Painted studio-matching teal rim stripe around upper outer lip
 const band=ring(g,stripe,0,.063,0,rimR-.001,.0032)
 band.rotation.x=Math.PI/2
 // --- Left half (local x <= 0.008): remaining mound of golden spaghetti ---
 const bed=ball(g,noodleB,-.032,.034,0,.052,.019,.064)
 bed.name='spaghetti-bed'
 // Organic tangled golden pasta coils on the uneaten side
 const strands=[
  [[-.074,.041,-.028],[-.052,.056,-.042],[-.020,.058,-.024],[.004,.044,-.034],[-.014,.050,-.002]],
  [[-.078,.043,.010],[-.054,.059,.030],[-.024,.062,.018],[.004,.049,.028],[-.008,.046,.048]],
  [[-.068,.048,-.008],[-.048,.066,.004],[-.024,.064,-.018],[-.006,.054,.004]],
  [[-.056,.052,.042],[-.036,.063,.024],[-.022,.069,.002],[-.040,.064,-.028],[-.060,.050,-.038]],
  [[-.072,.042,.032],[-.046,.054,.052],[-.018,.048,.046],[.002,.038,.034]],
  [[-.062,.046,-.048],[-.034,.055,-.052],[-.010,.048,-.040],[.008,.034,-.028]],
  [[-.044,.062,-.024],[-.024,.072,-.008],[-.012,.065,.018],[-.030,.058,.036]],
  [[-.066,.054,.016],[-.042,.069,.022],[-.020,.066,.008],[.000,.053,-.006]],
  [[-.052,.058,-.010],[-.032,.070,-.026],[-.010,.058,-.020],[.006,.040,-.006]],
  [[-.030,.056,.038],[-.006,.046,.030],[.008,.030,.016]],
  [[-.062,.056,-.022],[-.042,.067,-.004],[-.058,.059,.018],[-.036,.056,.030]],
  [[-.048,.056,.000],[-.030,.068,.010],[-.018,.063,.026],[.002,.044,.022]],
  // Two loose strands slightly trailing across the eaten border for realism
  [[-.012,.040,.012],[.008,.027,.018],[.026,.021,.010],[.036,.022,-.006]],
  // One lonely curled noodle stuck on the eaten white ceramic wall
  [[.042,.024,.032],[.056,.027,.020],[.050,.028,.006]]
 ]
 const cols=[noodleA,noodleB,noodleC]
 for(let i=0;i<strands.length;i++){
  const curve=new T.CatmullRomCurve3(strands[i].map(p=>new T.Vector3(...p)))
  const r=i<12?.0048:.0039
  const m=mesh(g,new T.TubeGeometry(curve,14,r,6,false),cols[i%cols.length])
  m.name='spaghetti-strand-'+i
 }
 // Glossy crimson marinara sauce dollops, pool & smeared eaten side
 const sauceMat=new T.MeshPhongMaterial({
  color:0xb8291e,shininess:95,specular:0xffcfbd
 })
 const sauceDarkMat=new T.MeshPhongMaterial({
  color:0x8c1d15,shininess:82,specular:0xffb8a4
 })
 const smearMat=new T.MeshPhongMaterial({
  color:0xc94d32,shininess:46,specular:0xffccb4
 })
 const dollops=[
  [-.034,.065,-.006,.028,.011,.026,sauceMat],
  [-.046,.061,.020,.022,.009,.020,sauceMat],
  [-.022,.060,-.024,.019,.008,.021,sauceDarkMat],
  [-.014,.054,.012,.018,.008,.017,sauceMat],
  [-.056,.056,-.020,.017,.007,.016,sauceDarkMat],
  [-.004,.036,.004,.015,.005,.020,sauceMat],
  // Eaten-side sauce smear clinging gently to the bare white ceramic interior
  [.022,.020,.018,.022,.0022,.018,smearMat],
  [.034,.021,-.016,.024,.0020,.014,smearMat],
  [.048,.024,.004,.015,.0018,.022,smearMat],
  [.018,.020,-.034,.016,.0020,.014,sauceDarkMat]
 ]
 dollops.forEach(([dx,dy,dz,sx,sy,sz,mat],i)=>{
  const m=new T.Mesh(new T.SphereGeometry(1,10,8),mat)
  m.name='marinara-'+i;m.position.set(dx,dy,dz);m.scale.set(sx,sy,sz)
  g.add(m)
 })
 // Two tiny browned meatballs nestled in the marinara crest
 for(const [mx,my,mz,mr] of [[-.040,.066,.008,.0125],[-.020,.063,-.018,.0115]]){
  const mb=ball(g,0x6b3520,mx,my,mz,mr,mr*.90,mr)
  mb.name='meatball'
 }
 // Tiny fresh green basil flecks perched atop the sauce
 for(const [bx,by,bz,ry] of [
  [-.030,.076,-.004,.4],[-.046,.070,.016,1.3],[-.019,.069,.011,2.2],[-.026,.071,-.026,.9]
 ]){
  const leaf=ball(g,0x4b7d2c,bx,by,bz,.0068,.0018,.0038)
  leaf.rotation.set(.18,ry,-.12)
  leaf.name='basil-fleck'
 }
 // Tiny gleaming silver fork leaning diagonally from the spaghetti mound over the front-right rim
 const forkMat=new T.MeshPhongMaterial({
  color:0xd8dee6,shininess:145,specular:0xffffff
 })
 const fork=G(g)
 fork.name='spaghetti-fork'
 // Orient local +x from tine tips (deep in pasta mound) up over the front-right rim lip, kept flat (no roll twist)
 const pIn=new T.Vector3(-.022,.054,-.008)
 const pRim=new T.Vector3(.082,.0729,.058)
 const fX=pRim.clone().sub(pIn).normalize()
 const fZ=new T.Vector3().crossVectors(fX,new T.Vector3(0,1,0)).normalize()
 const fY=new T.Vector3().crossVectors(fZ,fX).normalize()
 fork.position.copy(pIn)
 fork.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(fX,fY,fZ))
 const fPart=(geo,x,y,z,sx=1,sy=1,sz=1)=>{
  const m=new T.Mesh(geo,forkMat);m.position.set(x,y,z);m.scale.set(sx,sy,sz);fork.add(m);return m
 }
 // Fork handle extending cleanly over the rim (~0.057 past the rim)
 const handleLen=.152
 fPart(new T.BoxGeometry(handleLen,.0028,.0075),.030+handleLen*.5,0,0)
 // Flat rounded tail tip & slight spoon-like shoulder flare
 fPart(new T.CylinderGeometry(.0052,.0052,.0028,10),.030+handleLen,0,0)
 fPart(new T.BoxGeometry(.016,.0028,.017),.024,0,0)
 // Four crisp silver tines poking straight into the spaghetti mound
 for(let ti=0;ti<4;ti++){
  const tz=(ti-1.5)*.0048
  fPart(new T.BoxGeometry(.026,.0018,.0018),.005,0,tz)
 }
}
// Bubbling purple latent/galaxy glass flask tucked neatly on the opposite
// back-right corner of the writing desk, clear of the monitor, keyboard, and mug.
export function latentFlask(room){
 const g=G(room,.25,.609,-.28,.28)
 g.name='latent-flask'
 // Opaque turned walnut coaster & brass cradle ring (packed by batch() for SSAO/shadow)
 cone(g,bark,0,.012,0,.052,.058,.024,18)
 ring(g,brass,0,.026,0,.048,.006).rotation.x=Math.PI/2
 ring(g,brass,0,.156,0,.026,.0045).rotation.x=Math.PI/2
 // Deep violet #6e44b8 translucent latent liquid filling lower 62% of the bulb
 const bulbY=.090
 const liquidMat=new T.MeshPhongMaterial({
  color:0x6e44b8,emissive:0x5b30a8,emissiveIntensity:.72,
  shininess:95,specular:0xcba8ff,transparent:true,opacity:.72,depthWrite:false,side:T.DoubleSide
 })
 const liquid=new T.Mesh(new T.SphereGeometry(.058,18,12,0,TAU,Math.PI*.36,Math.PI*.64),liquidMat)
 liquid.name='flask-liquid';liquid.position.y=bulbY;liquid.renderOrder=2
 g.add(liquid)
 // Luminous lilac meniscus surface capping the liquid inside the bulb
 const meniscusMat=new T.MeshPhongMaterial({
  color:0xa87df4,emissive:0x8654e8,emissiveIntensity:.65,
  shininess:110,specular:0xffe4b8,transparent:true,opacity:.80,depthWrite:false,side:T.DoubleSide
 })
 const meniscusY=bulbY+.058*Math.cos(Math.PI*.36)
 const meniscusR=.058*Math.sin(Math.PI*.36)
 const meniscus=new T.Mesh(new T.CircleGeometry(meniscusR,20),meniscusMat)
 meniscus.name='flask-meniscus';meniscus.rotation.x=-Math.PI/2;meniscus.position.y=meniscusY;meniscus.renderOrder=3
 g.add(meniscus)
 // Soft inner galaxy core glow sphere suspended inside the violet liquid
 const coreMat=new T.MeshBasicMaterial({color:0x9b66f2,transparent:true,opacity:.34,depthWrite:false})
 const core=new T.Mesh(new T.SphereGeometry(.032,12,10),coreMat)
 core.name='flask-core';core.position.y=bulbY-.008;core.renderOrder=1
 g.add(core)
 // 3 tiny floating warm amber/gold star motes drifting gently inside the flask
 const moteGeo=new T.OctahedronGeometry(.009,0)
 const moteColors=[0xffcf6a,0xffe8a8,0xffa64d]
 const motes=moteColors.map((col,i)=>{
  const m=new T.Mesh(moteGeo,new T.MeshBasicMaterial({color:col}))
  m.name='flask-mote-'+i;m.renderOrder=0
  g.add(m)
  return m
 })
 // 2 tiny rising translucent lavender bubbles emerging from meniscus up the neck
 const bubbleGeo=new T.SphereGeometry(1,10,8)
 const bubbleMat=new T.MeshBasicMaterial({color:0xe4ccff,transparent:true,opacity:.68,depthWrite:false})
 const bubbles=[0,1].map(i=>{
  const b=new T.Mesh(bubbleGeo,bubbleMat)
  b.name='flask-bubble-'+i;b.renderOrder=3
  g.add(b)
  return b
 })
 // Warm translucent round-bottom glass vial (bulb, neck, flared lip)
 const vialMat=new T.MeshPhongMaterial({
  color:0xe6d8ff,emissive:0x2b1754,emissiveIntensity:.16,
  transparent:true,opacity:.28,shininess:165,specular:0xfff0d4,
  depthWrite:false,side:T.DoubleSide
 })
 const bulb=new T.Mesh(new T.SphereGeometry(.068,20,14),vialMat)
 bulb.name='flask-glass-bulb';bulb.position.y=bulbY;bulb.renderOrder=4
 g.add(bulb)
 const neck=new T.Mesh(new T.CylinderGeometry(.022,.028,.068,16,1,true),vialMat)
 neck.name='flask-glass-neck';neck.position.y=.180;neck.renderOrder=4
 g.add(neck)
 const lip=new T.Mesh(new T.TorusGeometry(.023,.0045,8,18),vialMat)
 lip.name='flask-glass-lip';lip.rotation.x=Math.PI/2;lip.position.y=.214;lip.renderOrder=4
 g.add(lip)
 // Delicate violet bounce light kissing the oak desk and right monitor bevel
 const tint=light(g,0,.11,.02,.24,.75)
 tint.color.setHex(0x9a6cff)
 moving(g,t=>{
  const night=1-daylight.value
  const pulse=.90+.10*sin(t*2.1)
  liquidMat.emissiveIntensity=(.55+.40*night)*pulse
  meniscusMat.emissiveIntensity=(.50+.35*night)*pulse
  core.scale.setScalar(.92+.14*sin(t*2.6+1.1))
  tint.powerFactor=(.72+.34*night)*pulse
  for(let i=0;i<motes.length;i++){
   const ph=t*(.85+.18*i)+i*2.094
   const rad=.017+.011*(i%2)
   motes[i].position.set(cos(ph)*rad,bulbY-.012+.022*sin(ph*1.25+i),sin(ph)*rad)
   motes[i].rotation.set(t*.9+i,t*1.3+i,0)
   motes[i].scale.setScalar(.82+.28*sin(t*3.1+i*1.7))
  }
  for(let i=0;i<bubbles.length;i++){
   const cy=(t*(.42+.11*i)+i*.5)%1
   const y=meniscusY-.006+.125*cy
   const spread=(1-cy)*.012
   bubbles[i].position.set(cos(t*2.4+i*3.1)*spread,y,sin(t*2.1+i*2.3)*spread)
   const s=(.0055+.0045*(1-i*.25))*Math.sin(cy*Math.PI)
   bubbles[i].scale.setScalar(Math.max(.0005,s))
  }
 })
}