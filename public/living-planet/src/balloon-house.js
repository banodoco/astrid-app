import {T,V,G,world,box,ball,rod,cone,ring,mesh,wood,grain,bark,brass,rand,TAU,sin,cos,mix,step,tick,glow,light,hot,moving,district} from './kit.js'
import {daylight} from './flow.js'

// Handcrafted studio-maquette floating balloon house.
// Pivoted at the brass rigging collar (local origin) so the buoyant silk
// balloon bouquet leans into passing thermals while the suspended clapboard
// cottage trails underneath with a gentle pendulum lag.

const WALL_CREAM=0xf3e5ce
const TRIM_SAGE=0x5c735a
const ROOF_CEDAR=0xb85a3a
const BRICK_WARM=0x9e4c36
const BRICK_CAP=0x823b2a
const HEMP=0x4b3b2c

// Elevated vintage-silk balloon palette (muted matte/satin tones harmonious
// with Astrid's terracotta, ochre, sage, cream, and twilight hues).
const SILK_PALETTE=[
 0xd6653d, // terracotta
 0xf26b21, // Astrid orange
 0xd4a962, // warm ochre
 0x6497a0, // dusty teal
 0x748b69, // muted sage
 0xefe0c6, // warm cream
 0xc97b74, // dusty rose
 0x8a5d73, // soft plum
]

// Build a sculpted teardrop/oval silk balloon with integrated cinched neck,
// tied knot, subtle vertical gore panels, and soft warm crown-to-neck shading.
// Because colors live in the geometry vertex attribute, `mesh(..., solid)`
// packs balloons cleanly into the world's SSAO, PCFSoft shadows, and local lights.
function silkBalloonGeometry(fullness=1,elongation=1,gores=10){
 const profile=[
  [0.000,-1.050],
  [0.165,-1.015],
  [0.190,-0.955],
  [0.092,-0.885],
  [0.265,-0.755],
  [0.535,-0.525],
  [0.805,-0.215],
  [0.965, 0.085],
  [1.000, 0.340],
  [0.910, 0.605],
  [0.695, 0.815],
  [0.370, 0.945],
  [0.000, 1.000],
 ].map(([r,y])=>new T.Vector2(r*fullness,y*elongation))

 const geo=new T.LatheGeometry(profile,16)
 const pos=geo.attributes.position
 const colors=new Float32Array(pos.count*3)

 for(let i=0;i<pos.count;i++){
  let x=pos.getX(i),y=pos.getY(i),z=pos.getZ(i)
  const r=Math.hypot(x,z)
  const theta=Math.atan2(x,z)
  const gore=Math.abs(sin(theta*gores*.5))
  const belly=step(.18*fullness,.88*fullness,r)
  const swell=1+.024*gore*belly
  x*=swell;z*=swell
  pos.setXYZ(i,x,y,z)

  // Soft vertical silk panel shading + sunlit warm crown lift + shaded knot.
  const u=step(-1.02*elongation,1.0*elongation,y)
  const panel=.955+.068*gore*belly
  const crown=mix(.84,1.06,step(.06,.92,u))
  const knotShade=mix(.80,1.0,step(-0.98*elongation,-0.68*elongation,y))
  const lum=panel*crown*knotShade
  // Gentle warm satin highlight toward the upper crown.
  const warm=.032*step(.45,1.0,u)
  colors[i*3+0]=Math.min(1.18,lum+warm*1.1)
  colors[i*3+1]=Math.min(1.18,lum+warm*.75)
  colors[i*3+2]=Math.min(1.18,lum-warm*.35)
 }

 geo.setAttribute('color',new T.Float32BufferAttribute(colors,3))
 geo.computeVertexNormals()
 return geo
}

// Helper to append a quad (a,b,c,d in CCW order) with per-face linear tint.
function pushQuad(pos,col,a,b,c,d,shade){
 const [r,g,bl]=shade
 for(const p of [a,b,c,a,c,d]){
  pos.push(p[0],p[1],p[2])
  col.push(r,g,bl)
 }
}
function pushTri(pos,col,a,b,c,shade){
 const [r,g,bl]=shade
 for(const p of [a,b,c]){
  pos.push(p[0],p[1],p[2])
  col.push(r,g,bl)
 }
}

// Sculpted horizontal clapboard cottage body + stepped front/back gable ends
// packed into one crisp non-indexed BufferGeometry (1 mesh total).
function clapboardBodyGeometry(){
 const pos=[],col=[]
 const hw=.27,z0=-.34,z1=.28,yBot=-.83,yEave=-.41,yPeak=-.10
 const courses=7,dy=(yEave-yBot)/courses,bevel=.0075

 // Main four walls in stepped overlapping clapboard courses.
 for(let i=0;i<courses;i++){
  const yb=yBot+i*dy,yt=yb+dy
  const s=.965+.055*((i%2)?.85:.25)+.02*(i/courses)
  const shade=[s*1.01,s,s*.98]
  const under=[s*.76,s*.74,s*.71]
  const wB=hw+bevel,wT=hw
  const z0B=z0-bevel,z1B=z1+bevel

  // +Z front course & underside drip lip
  pushQuad(pos,col,[-hw,yb,z1B],[hw,yb,z1B],[hw,yt,z1],[-hw,yt,z1],shade)
  pushQuad(pos,col,[-hw,yb,z1],[hw,yb,z1],[hw,yb,z1B],[-hw,yb,z1B],under)
  // -Z rear course & drip lip
  pushQuad(pos,col,[hw,yb,z0B],[-hw,yb,z0B],[-hw,yt,z0],[hw,yt,z0],shade)
  pushQuad(pos,col,[hw,yb,z0],[-hw,yb,z0],[-hw,yb,z0B],[hw,yb,z0B],under)
  // -X outward wall course & drip lip
  pushQuad(pos,col,[-wB,yb,z0],[-wB,yb,z1],[-wT,yt,z1],[-wT,yt,z0],shade)
  pushQuad(pos,col,[-wT,yb,z0],[-wT,yb,z1],[-wB,yb,z1],[-wB,yb,z0],under)
  // +X inward wall course & drip lip
  pushQuad(pos,col,[wB,yb,z1],[wB,yb,z0],[wT,yt,z0],[wT,yt,z1],shade)
  pushQuad(pos,col,[wT,yb,z1],[wT,yb,z0],[wB,yb,z0],[wB,yb,z1],under)
 }

 // Stepped clapboard gable triangles (+Z front & -Z back).
 const gCourses=4,gDy=(yPeak-yEave)/gCourses
 for(let i=0;i<gCourses;i++){
  const f0=i/gCourses,f1=(i+1)/gCourses
  const yb=yEave+i*gDy,yt=yb+gDy
  const x0=hw*(1-f0),x1=hw*(1-f1)
  const s=.97+.05*((i%2)?.7:.2)
  const shade=[s*1.01,s,s*.98]
  if(i===gCourses-1){
   pushTri(pos,col,[-x0,yb,z1+bevel*.7],[x0,yb,z1+bevel*.7],[0,yt,z1],shade)
   pushTri(pos,col,[x0,yb,z0-bevel*.7],[-x0,yb,z0-bevel*.7],[0,yt,z0],shade)
  }else{
   pushQuad(pos,col,[-x0,yb,z1+bevel*.7],[x0,yb,z1+bevel*.7],[x1,yt,z1],[-x1,yt,z1],shade)
   pushQuad(pos,col,[x0,yb,z0-bevel*.7],[-x0,yb,z0-bevel*.7],[-x1,yt,z0],[x1,yt,z0],shade)
  }
 }

 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
 geo.setAttribute('color',new T.Float32BufferAttribute(col,3))
 geo.computeVertexNormals()
 return geo
}

// Pitched terracotta/cedar shingle roof with stepped overlapping shingle rows,
// finished dark-timber underside eaves, and subtle tile variation (1 mesh total).
function shingleRoofGeometry(){
 const pos=[],col=[]
 const rx=.365,yPeak=-.075,yEave=-.435,z0=-.415,z1=.355,thick=.034
 const rows=6,cols=7
 const tones=[
  [1.04,.99,.95],
  [.94,.91,.89],
  [1.08,1.03,.97],
  [.88,.84,.82],
  [1.00,.96,.93],
 ]

 // Two sloped roofs: side = -1 (-X outward) and +1 (+X inward).
 for(const side of [-1,1]){
  const slopeLen=Math.hypot(rx,yPeak-yEave)
  const nx=(yPeak-yEave)/slopeLen*side
  const ny=rx/slopeLen

  for(let r=0;r<rows;r++){
   const u0=r/rows,u1=(r+1)/rows
   const xTop=side*rx*u0,yTop=mix(yPeak,yEave,u0)
   const xBot=side*rx*u1,yBot=mix(yPeak,yEave,u1)
   const lift=.0085 // shingle butt step thickness
   for(let c=0;c<cols;c++){
    const za=mix(z0,z1,c/cols),zb=mix(z0,z1,(c+1)/cols)
    const tone=tones[(r*3+c*2+(side>0?1:0))%tones.length]
    const topA=[xTop,yTop,za],topB=[xTop,yTop,zb]
    const botA=[xBot+nx*lift,yBot+ny*lift,za],botB=[xBot+nx*lift,yBot+ny*lift,zb]
    const lipA=[xBot,yBot,za],lipB=[xBot,yBot,zb]
    if(side<0){
     pushQuad(pos,col,botA,botB,topB,topA,tone)
     pushQuad(pos,col,lipA,lipB,botB,botA,[tone[0]*.72,tone[1]*.68,tone[2]*.65])
    }else{
     pushQuad(pos,col,topA,topB,botB,botA,tone)
     pushQuad(pos,col,botA,botB,lipB,lipA,[tone[0]*.72,tone[1]*.68,tone[2]*.65])
    }
   }
  }

  // Finished timber underside soffit & fascia edges so upward views are solid.
  const uPeak=[0,yPeak-thick,z0],uPeakF=[0,yPeak-thick,z1]
  const uEave=[side*rx,yEave-thick,z0],uEaveF=[side*rx,yEave-thick,z1]
  const tPeak=[0,yPeak,z0],tPeakF=[0,yPeak,z1]
  const tEave=[side*rx,yEave,z0],tEaveF=[side*rx,yEave,z1]
  const soffit=[.54,.44,.38],fascia=[.62,.52,.46]

  if(side<0){
   pushQuad(pos,col,uPeak,uPeakF,uEaveF,uEave,soffit)
   pushQuad(pos,col,uEave,uEaveF,tEaveF,tEave,fascia)
   pushQuad(pos,col,uEaveF,uPeakF,tPeakF,tEaveF,fascia)
   pushQuad(pos,col,tEave,tPeak,uPeak,uEave,fascia)
  }else{
   pushQuad(pos,col,uEave,uEaveF,uPeakF,uPeak,soffit)
   pushQuad(pos,col,tEave,tEaveF,uEaveF,uEave,fascia)
   pushQuad(pos,col,tEaveF,tPeakF,uPeakF,uEaveF,fascia)
   pushQuad(pos,col,uEave,uPeak,tPeak,tEave,fascia)
  }
 }

 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
 geo.setAttribute('color',new T.Float32BufferAttribute(col,3))
 geo.computeVertexNormals()
 return geo
}

// Cozy candlelit amber window pane shader with crisp 2x2 miniature muntins.
// Soft sunlit glass during the day; ramps smoothly into HDR honey-amber
// hearthlight at dusk & night so the windows bloom gently across the sky.
function windowMaterial(clock){
 return new T.ShaderMaterial({
  uniforms:{day:daylight,clock},
  vertexShader:`
   varying vec2 vUv;
   void main(){
    vUv=uv;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
   }`,
  fragmentShader:`
   varying vec2 vUv;
   uniform float day,clock;
   void main(){
    vec2 p=vUv-.5;
    float edge=max(abs(p.x),abs(p.y));
    // Crisp 2x2 sage-timber muntin crossbars and recessed frame shadow.
    float barX=1.-smoothstep(.042,.068,abs(p.x));
    float barY=1.-smoothstep(.042,.068,abs(p.y));
    float muntin=clamp(barX+barY+smoothstep(.42,.47,edge),0.,1.);

    float radial=1.-smoothstep(0.,.68,length(p*vec2(1.,1.12)));
    float breathe=.96+.04*sin(clock*2.35+vUv.x*3.1);

    // Daytime: muted warm cream-amber interior with soft sky sheen (no bloom).
    float glint=smoothstep(.16,.38,vUv.x-vUv.y*.72)*.18;
    vec3 dayGlass=mix(vec3(.34,.27,.20),vec3(.68,.54,.36),radial)+vec3(.24,.30,.34)*glint;

    // Dusk & night: warm HDR honey-amber hearthlight exceeding night bloom threshold.
    vec3 nightCore=vec3(2.25,1.18,.34);
    vec3 nightEdge=vec3(1.18,.48,.13);
    vec3 nightGlass=mix(nightEdge,nightCore,radial)*breathe;

    vec3 glassCol=mix(nightGlass,dayGlass,smoothstep(.12,.88,day));
    vec3 woodCol=mix(vec3(.13,.15,.11),vec3(.24,.30,.22),day);
    gl_FragColor=vec4(mix(glassCol,woodCol,muntin),1.);
   }`,
 })
}

// Assemble the miniature clapboard library cottage hanging below local origin.
function buildCottage(parent,clock){
 const cottage=G(parent)
 cottage.name='balloon-cottage'
 cottage.userData.live=true

 // Main sculpted clapboard body & terracotta cedar shingle roof (2 meshes).
 mesh(cottage,clapboardBodyGeometry(),WALL_CREAM)
 mesh(cottage,shingleRoofGeometry(),ROOF_CEDAR)
 // Sage ridge cap & timber foundation under-deck + sage base skirt (3 meshes).
 box(cottage,TRIM_SAGE,0,-.068,-.03,.046,.032,.78)
 box(cottage,TRIM_SAGE,0,-.868,-.03,.575,.076,.655)
 box(cottage,wood,0,-.912,-.03,.52,.024,.60)

 // Four sage-green corner trim boards (4 meshes).
 for(const sx of [-1,1])for(const sz of [-1,1]){
  box(cottage,TRIM_SAGE,sx*.274,-.62,sz<0?-.344:.284,.028,.43,.028)
 }

 // Front porch (+Z): timber deck, entry step, pitched cedar awning, 2 posts,
 // sage railings, and hanging porch lantern (10 meshes + 1 glow sprite).
 box(cottage,wood,0,-.848,.382,.56,.042,.215)
 box(cottage,grain,0,-.884,.505,.21,.032,.072)
 const awning=box(cottage,ROOF_CEDAR,0,-.485,.392,.595,.028,.245)
 awning.rotation.x=.22
 for(const sx of [-1,1]){
  rod(cottage,WALL_CREAM,[sx*.238,-.832,.462],[sx*.238,-.51,.462],.014,.013,6)
  rod(cottage,TRIM_SAGE,[sx*.238,-.715,.286],[sx*.238,-.715,.462],.010,.010,5)
 }
 rod(cottage,TRIM_SAGE,[-.238,-.715,.462],[-.085,-.715,.462],.010,.010,5)
 rod(cottage,TRIM_SAGE,[.085,-.715,.462],[.238,-.715,.462],.010,.010,5)

 // Hanging miniature porch lantern on the camera-facing front-left eave.
 rod(cottage,bark,[-.145,-.51,.445],[-.145,-.555,.445],.005,.005,5)
 cone(cottage,bark,-.145,-.558,.445,.008,.024,.018,6)
 glow(cottage,-.145,-.578,.445,.018,.38)

 // Miniature front door: sage frame, carved wood panel, brass knob (3 meshes).
 box(cottage,TRIM_SAGE,0,-.69,.288,.154,.265,.024)
 box(cottage,wood,0,-.696,.295,.118,.242,.024)
 ball(cottage,brass,.037,-.702,.313,.011)

 // Dormer window on the outward (-X) roof slope (5 meshes + 1 subtle halo).
 box(cottage,WALL_CREAM,-.215,-.265,.025,.19,.165,.195)
 for(const sz of [-1,1]){
  const leaf=box(cottage,ROOF_CEDAR,-.22,-.158,.025+sz*.064,.235,.022,.145)
  leaf.rotation.x=sz*.58
 }
 box(cottage,TRIM_SAGE,-.312,-.272,.025,.024,.132,.142)

 const winMat=windowMaterial(clock)
 const addPane=(x,y,z,w,h,ry)=>{
  const pane=new T.Mesh(new T.PlaneGeometry(w,h),winMat)
  pane.position.set(x,y,z)
  pane.rotation.y=ry
  cottage.add(pane)
  return pane
 }
 // Dormer glowing pane (-X) + subtle window halo.
 addPane(-.326,-.272,.025,.108,.102,-Math.PI/2)
 glow(cottage,-.345,-.272,.025,.010,.34)

 // Recessed side windows (-X outward & +X inward) + front attic gable window (6 meshes).
 box(cottage,TRIM_SAGE,-.280,-.618,-.045,.024,.168,.154)
 addPane(-.294,-.618,-.045,.118,.132,-Math.PI/2)
 box(cottage,TRIM_SAGE,.280,-.618,-.045,.024,.168,.154)
 addPane(.294,-.618,-.045,.118,.132,Math.PI/2)
 box(cottage,TRIM_SAGE,0,-.295,.286,.132,.138,.024)
 addPane(0,-.295,.300,.098,.104,0)

 // Brick chimney shaft + corbeled brick crown + brass rigging collar at (0,0,0) (4 meshes).
 box(cottage,BRICK_WARM,0,-.195,-.03,.116,.31,.116)
 box(cottage,BRICK_CAP,0,-.040,-.03,.146,.038,.146)
 cone(cottage,brass,0,.002,0,.038,.052,.052,10)
 ring(cottage,brass,0,.016,0,.048,.011).rotation.x=Math.PI/2

 // Warm hearth/window local point light that swells at dusk and night,
 // casting golden glow across the clapboards, roof eaves, and balloon undersides.
 const hearthLight=light(cottage,-.40,-.28,.16,.85,3.38)
 tick.push(()=>{
  hearthLight.powerFactor=mix(1.32,.36,daylight.value)
 })

 // Four soft drifting chimney smoke puffs rising gently into the trailing breeze.
 const smokeGeo=new T.IcosahedronGeometry(1,1)
 const puffs=[]
 for(let i=0;i<4;i++){
  const mat=new T.MeshLambertMaterial({color:0xf6eee0,transparent:true,opacity:.45,depthWrite:false})
  const m=new T.Mesh(smokeGeo,mat)
  m.userData.live=true
  m.scale.setScalar(.001)
  cottage.add(m)
  puffs.push({m,mat,offset:i*.25,wobble:rand(0,TAU)})
 }
 tick.push(t=>{
  for(const p of puffs){
   const f=(t*.27+p.offset)%1
   const x=-.02*f+.036*sin(t*1.35+p.wobble)*f
   const y=.045+.44*f
   const z=-.055-.54*f-.10*f*f
   const r=mix(.022,.074,Math.pow(f,.75))
   p.m.position.set(x,y,z)
   p.m.scale.set(r*1.08,r*.92,r*1.05)
   p.m.rotation.set(t*.4+p.wobble,t*.3,0)
   const fade=step(0,.16,f)*(1-step(.48,1,f))
   p.mat.opacity=fade*mix(.34,.50,daylight.value)
  }
 })

 return cottage
}

// Build the 17-balloon buoyant pear-shaped canopy + converging dark-hemp lines.
function buildCanopy(parent){
 const canopy=G(parent)
 canopy.name='balloon-canopy'
 canopy.userData.live=true

 // Three subtle teardrop variations shared across the 17 silk balloons.
 const geos=[
  silkBalloonGeometry(1.00,1.02,10),
  silkBalloonGeometry(0.95,1.08,8),
  silkBalloonGeometry(1.04,0.97,10),
 ]

 // Deterministic 4-tier buoyant pear-shaped cluster (17 balloons, balanced
 // 8-color silk palette, zero same-color neighbors, natural kissing clearance).
 const specs=[]
 // Tier 0: lower skirt (6 balloons)
 const t0Cols=[3,5,0,7,6,2]
 for(let i=0;i<6;i++){
  const a=i*TAU/6+.14
  const rad=.33+(i%2?.022:-.014)
  const y=.72+.032*sin(i*1.9)
  const rx=.155+(i%2?.012:0)
  specs.push({x:rad*sin(a),y,z:rad*cos(a),rx,ry:rx*1.18,col:SILK_PALETTE[t0Cols[i]],geo:i%3,jostle:i%2===0,phase:i*1.37})
 }
 // Tier 1: full buoyant belly (6 balloons, staggered 30 deg)
 const t1Cols=[1,4,2,3,5,7]
 for(let i=0;i<6;i++){
  const a=(i+.5)*TAU/6+.14
  const rad=.42+(i%2?.022:-.018)
  const y=1.06+.038*cos(i*2.1)
  const rx=.172+(i%3===0?.014:0)
  specs.push({x:rad*sin(a),y,z:rad*cos(a),rx,ry:rx*1.16,col:SILK_PALETTE[t1Cols[i]],geo:(i+1)%3,jostle:i%2===1,phase:i*1.71+.6})
 }
 // Tier 2: upper shoulder (4 balloons)
 const t2Cols=[0,6,5,4]
 for(let i=0;i<4;i++){
  const a=i*TAU/4+.42
  const rad=.275+(i%2?.015:-.012)
  const y=1.39+.028*sin(i*1.7)
  const rx=.168+(i%2?.010:0)
  specs.push({x:rad*sin(a),y,z:rad*cos(a),rx,ry:rx*1.15,col:SILK_PALETTE[t2Cols[i]],geo:i%3,jostle:false,phase:i*2.1})
 }
 // Tier 3: crowning hero balloon (1 balloon, Astrid orange)
 specs.push({x:.01,y:1.65,z:-.01,rx:.188,ry:.220,col:SILK_PALETTE[1],geo:0,jostle:false,phase:0})

 const up=V(0,1,0)
 const collarAnchor=V(),center=V(),axis=V(),knot=V()

 for(let idx=0;idx<specs.length;idx++){
  const s=specs[idx]
  // Outer jostling balloons sit in their own sub-group pivoted at the brass
  // collar (0,0,0), so their taut hemp rigging never detaches while swaying.
  const host=s.jostle?G(canopy):canopy
  if(s.jostle){
   const freqA=1.08+.13*(idx%5),freqB=.92+.11*(idx%4)
   const ph=s.phase
   moving(host,t=>{
    host.rotation.x=.024*sin(t*freqA+ph)
    host.rotation.z=.022*cos(t*freqB+ph*1.45)
   })
  }

  center.set(s.x,s.y,s.z)
  axis.copy(center).normalize()
  // Place balloon teardrop oriented along its tether line from the collar.
  const b=mesh(host,geos[s.geo],s.col,s.x,s.y,s.z,s.rx,s.ry,s.rx)
  b.quaternion.setFromUnitVectors(up,axis)

  // Exact lower knot tip meets the taut dark-hemp rigging line.
  knot.copy(center).addScaledVector(axis,-s.ry*1.01)
  const collarR=Math.min(.040,Math.hypot(s.x,s.z)*.095)
  const ang=Math.atan2(s.x,s.z)
  collarAnchor.set(collarR*sin(ang),.016,collarR*cos(ang))
  rod(host,HEMP,collarAnchor.toArray(),knot.toArray(),.0055,.0055,5)
 }

 return canopy
}

const HOUSE_SCALE=1.38

// Smooth orbital path around the Living Planet, clear of the summit derrick
// (r ≈ 1.51, y ≤ 5.0), the eagle envelope (r ≤ 6.103), and swallows (y ≤ 2.95).
// At 1.38x scale (canopy radius ≈ 0.87, cottage bottom ≈ y - 1.28), r ∈ [7.28, 7.82]
// and y ∈ [4.61, 5.29] keep comfortable clearance everywhere while placing the
// house cleanly in upper-right open sky (-6.15, 4.95, +4.47) on landing (angle = -122°, t = 0).
function orbitPoint(t,thermal,out){
 const a=-.94+(t+19)*.048
 const r=7.55+.22*sin(t*.071)+.05*cos(t*.163)
 const y=4.95+.24*sin(t*.19)+.10*sin(t*.37)+thermal
 return out.set(r*sin(a),y,r*cos(a))
}

export function balloonHouse(){
 return district(774129,()=>{
  const root=G(world)
  root.name='balloon-house'
  root.userData.noReceiveShadow=true
  root.scale.setScalar(HOUSE_SCALE)

  const clock={value:0}
  const cottage=buildCottage(root,clock)
  const canopy=buildCanopy(root)
  const ahead=V(),behind=V()
  let now=0,gustStart=-30
  const thermalLift=t=>.20*step(0,1.4,t-gustStart)*step(7.5,2.6,t-gustStart)
  const breezeX=s=>.048*sin(s*.53+.7)+.022*cos(s*.97)
  const breezeZ=s=>.062*cos(s*.41-.3)+.026*sin(s*.83)

  moving(root,t=>{
   now=clock.value=t
   const lift=thermalLift(t)
   orbitPoint(t,lift,root.position)
   orbitPoint(t+.25,lift,ahead)
   orbitPoint(t-.25,lift,behind)
   const vx=ahead.x-behind.x,vz=ahead.z-behind.z
   root.rotation.y=Math.atan2(vx,vz)

   // Buoyant canopy tilts into the soft wind; suspended cottage trails with
   // a natural pendulum phase lag underneath the brass collar.
   const bx=breezeX(t),bz=breezeZ(t)
   canopy.rotation.x=bx
   canopy.rotation.z=bz
   canopy.rotation.y=.035*sin(t*.29)

   const lag=t-.85
   cottage.rotation.x=breezeX(lag)*.78
   cottage.rotation.z=breezeZ(lag)*.78
   cottage.rotation.y=.022*sin(lag*.29)
  })

  // Optional gentle interactive thermal gust on tap (matching eagle's airborne hotspot).
  const spot=hot(root,0,.42,0,1.08,'Floating House',
   'A little clapboard library adrift under seventeen silk balloons. Tap to catch a gentle thermal.',
   ()=>{if(now-gustStart>6.8)gustStart=now})
  spot.airborne=true

  return root
 })
}
