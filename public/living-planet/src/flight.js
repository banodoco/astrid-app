import {wellVisit} from './spring.js'
import {skimFlight} from './skim.js'
import {T,V,G,grid,box,rod,ball,cone,ring,world,hot,moving,district,brass,cos,sin,TAU,mix,step,ink,ivory} from './kit.js'

// A tapered, curved feather has two surfaces and a raised central shaft.
// Its long axis can point anywhere on the local wing plane.
function plume(p,tint,a,b,width,camber=.009,bend=0){
 const start=V(...a),end=V(...b),span=end.clone().sub(start)
 const side=V(span.z,0,-span.x).normalize()
 for(let face of [1,-1]){
  grid(p,tint,2,6,(u,t)=>{
   const h=sin(Math.PI*t),profile=(.39+.74*h)*(1-.931*t**7)
   const pt=start.clone().addScaledVector(span,t).addScaledVector(side,(u-.5)*width*profile)
   pt.y+=bend*h+camber*profile*(u===.5?face:-.21)
   const v=(face===1?1:.889)*(u===.5?1.09:.86)
   return [...pt.toArray(),new T.Color(v,v,v)]
  },face<0).userData.plume=true
 }
}
// Cambered, rib-stitched doped-linen airfoil panel spanning u in [u0, u1].
// Top (flip=false) and underside (flip=true) meet cleanly at leading/trailing edges.
function canvasPanel(p,tint,span,chord,yBase,zCenter,camber,thick,ribs,u0,u1,nU,tipRound=true){
 for(const face of [1,-1]){
  grid(p,tint,nU,6,(tu,v)=>{
   const u=mix(u0,u1,tu)
   const edge=Math.max(0,(Math.abs(u-.5)-.41)/.09)
   const taper=tipRound?1-.16*edge*edge:1
   const tipEdge=Math.max(0,(Math.abs(u-.5)-.465)/.035)
   const tipClose=tipRound?Math.sqrt(Math.max(0,1-tipEdge*tipEdge)):1
   const x=(u-.5)*span
   const z=zCenter+(v-.5)*chord*taper
   const arch=camber*sin(Math.PI*Math.pow(v,.86))*taper
   const halfT=.5*thick*sin(Math.PI*Math.pow(v,.72))*taper*tipClose
   const rib=Math.abs(sin(u*Math.PI*ribs))
   const scallop=(-.0022*rib)*sin(Math.PI*v)*taper
   const y=yBase+arch+face*halfT+scallop
   const shade=(face===1?1.02:.86)*(1.035-.065*rib)*(face===1?.95+.08*sin(Math.PI*v):.94+.05*v)
   return [x,y,z,new T.Color(shade,shade,shade)]
  },face<0)
 }
}

// Full biplane wing with warm-cream doped linen center and terracotta/crimson wingtips.
function canvasWing(p,cream,accent,span,chord,yBase,zCenter,camber,thick,ribs){
 const tip=.105
 canvasPanel(p,accent,span,chord,yBase,zCenter,camber,thick,ribs,0,tip,3,true)
 canvasPanel(p,cream,span,chord,yBase,zCenter,camber,thick,ribs,tip,1-tip,16,false)
 canvasPanel(p,accent,span,chord,yBase,zCenter,camber,thick,ribs,1-tip,1,3,true)
}

const ahead=V(),behind=V(),velocity=V(),accel=V(),right=V()
// Derive pitch and bank from the flight path. The local +Z axis points
// along the tangent, and the inside wing lowers during a coordinated turn.
function orient(g,path,t,bankLimit){
 const h=.119
 path(t,g.position);path(t+h,ahead);path(t-h,behind)
 velocity.subVectors(ahead,behind).multiplyScalar(.5/h)
 accel.addVectors(ahead,behind).addScaledVector(g.position,-2).multiplyScalar(1/(h*h))
 right.set(velocity.z,0,-velocity.x).normalize()
 const yaw=Math.atan2(velocity.x,velocity.z)
 const pitch=-Math.atan2(velocity.y,Math.hypot(velocity.x,velocity.z))
 const bank=-bankLimit*Math.tanh(accel.dot(right)*.83)
 g.rotation.set(pitch,yaw,bank,'YXZ')
 return bank
}

import {eagleRoute} from './airways.js'
export {eagleRoute}
function eagle(){
 return district(19031217,()=>{
  const CANVAS=0xf2e6cf
  const ACCENT=0xc8482e
  const SPRUCE=0x8a5e3b
  const SPRUCE_DARK=0x6f482b
  const WIRE=0x3e352d
  const PROP_WOOD=0x6b4428
  const IRON=0x3e4046
  const IRON_DARK=0x2a2c31
  const COPPER=0xc46b3b
  const GOGGLE_BRASS=0xd9a84e
  const MINK_ORANGE=0xf26b21
  const MINK_CREAM=0xffedca
  const MINK_PAW=0x412422
  const STRAP=0x4b2f21
  const SCARF_RED=0xc8372d
  const SCARF_TRIM=0xa32922
  const EXHAUST_CREAM=0xf7efe0

  // Whole-airframe enlargement so the biplane reads clearly against the hero
  // sky. Scaling the root keeps every sub-part, motion and hotspot proportional.
  const FLYER_SCALE=1.45

  const g=G(world)
  g.name='wright-flyer'
  g.userData.live=true
  g.userData.noReceiveShadow=true
  g.scale.setScalar(FLYER_SCALE)

  // Animated airframe root inside g for gentle thermal heave & wing-warping trim.
  const airframe=G(g)
  airframe.name='wright-airframe'
  airframe.userData.live=true

  // 1. Cambered upper & lower doped-linen wings (~1.24 world-unit span).
  const wingSpan=1.24,wingChord=.236,yLo=0,yHi=.196,zHi=.010
  canvasWing(airframe,CANVAS,ACCENT,wingSpan,wingChord,yLo,0,.024,.014,14)
  canvasWing(airframe,CANVAS,ACCENT,wingSpan,wingChord,yHi,zHi,.024,.014,14)

  // Spruce leading-edge spars & subtle underside rib battens for crisp ground-up silhouette.
  for(const [yb,zc] of [[yLo,0],[yHi,zHi]]){
   rod(airframe,SPRUCE,[-wingSpan*.485,yb+.003,zc+wingChord*.495],[wingSpan*.485,yb+.003,zc+wingChord*.495],.0052,.0052,6)
   rod(airframe,SPRUCE_DARK,[-wingSpan*.475,yb+.002,zc-wingChord*.490],[wingSpan*.475,yb+.002,zc-wingChord*.490],.0036,.0036,5)
  }

  // 2. Vertical warm-spruce interplane struts (6 pairs = 5 bays) + brass ferrules + diagonal bracing wires.
  const strutX=[-.555,-.345,-.115,.115,.345,.555]
  const zFront=.080,zRear=-.076
  for(const x of strutX){
   for(const [zf,y0,y1] of [[zFront,yLo+.012,yHi+.012],[zRear,yLo+.010,yHi+.010]]){
    const a=[x,y0,zf],b=[x,y1,zf+zHi]
    rod(airframe,SPRUCE,a,b,.0062,.0062,6)
    cone(airframe,GOGGLE_BRASS,x,y0+.007,zf,.0085,.0092,.014,6)
    cone(airframe,GOGGLE_BRASS,x,y1-.007,zf+zHi,.0092,.0085,.014,6)
   }
   // Underside spruce rib battens along each strut station.
   rod(airframe,SPRUCE_DARK,[x,yLo+.005,zRear-.030],[x,yLo+.007,zFront+.032],.0035,.0035,5)
   rod(airframe,SPRUCE_DARK,[x,yHi+.005,zRear+zHi-.030],[x,yHi+.007,zFront+zHi+.032],.0035,.0035,5)
  }
  // Front bay diagonal bracing wires across all 5 bays, rear wires on outer 4 bays, plus chordwise X-wires.
  for(let i=0;i<strutX.length-1;i++){
   const x0=strutX[i],x1=strutX[i+1]
   rod(airframe,WIRE,[x0,yLo+.016,zFront],[x1,yHi+.008,zFront+zHi],.0023,.0023,4)
   rod(airframe,WIRE,[x1,yLo+.016,zFront],[x0,yHi+.008,zFront+zHi],.0023,.0023,4)
   if(i!==2){
    rod(airframe,WIRE,[x0,yLo+.014,zRear],[x1,yHi+.006,zRear+zHi],.0022,.0022,4)
    rod(airframe,WIRE,[x1,yLo+.014,zRear],[x0,yHi+.006,zRear+zHi],.0022,.0022,4)
   }
  }
  for(const x of [-.555,-.345,.345,.555]){
   rod(airframe,WIRE,[x,yLo+.014,zFront],[x,yHi+.008,zRear+zHi],.0021,.0021,4)
   rod(airframe,WIRE,[x,yLo+.014,zRear],[x,yHi+.008,zFront+zHi],.0021,.0021,4)
  }

  // 3. Twin curved wooden landing skids sweeping forward to the double-plane canard elevator.
  const skidCurve=[[-.135,-.072],[-.020,-.076],[.110,-.074],[.220,-.058],[.315,-.028],[.385,.010],[.428,.044]]
  for(const sx of [-.115,.115]){
   for(let i=0;i<skidCurve.length-1;i++){
    const [z0,y0]=skidCurve[i],[z1,y1]=skidCurve[i+1]
    rod(airframe,i>=4?SPRUCE_DARK:SPRUCE,[sx,y0,z0],[sx,y1,z1],.0072,.0068,6)
   }
   // Undercarriage struts tying skids cleanly to lower & upper wing center frames.
   rod(airframe,SPRUCE,[sx,-.074,zRear],[sx,yLo+.010,zRear],.0056,.0056,6)
   rod(airframe,SPRUCE,[sx,-.074,zFront],[sx,yLo+.012,zFront],.0056,.0056,6)
   rod(airframe,SPRUCE,[sx,.008,.382],[sx,yHi+.010,zFront+zHi],.0052,.0050,6)
   rod(airframe,WIRE,[sx,-.072,zRear],[sx,yLo+.010,zFront],.0020,.0020,4)
   rod(airframe,WIRE,[sx,-.072,zFront],[sx,yLo+.010,zRear],.0020,.0020,4)
  }
  rod(airframe,SPRUCE_DARK,[-.115,-.074,zRear],[.115,-.074,zRear],.0058,.0058,6)
  rod(airframe,SPRUCE_DARK,[-.115,-.074,zFront],[.115,-.074,zFront],.0058,.0058,6)
  rod(airframe,SPRUCE,[-.115,-.018,.335],[.115,-.018,.335],.0046,.0046,6)
  rod(airframe,WIRE,[-.115,.008,.382],[.115,yHi+.010,zFront+zHi],.0020,.0020,4)
  rod(airframe,WIRE,[.115,.008,.382],[-.115,yHi+.010,zFront+zHi],.0020,.0020,4)

  // Articulated double-plane forward elevator canard.
  const canard=G(airframe,0,.026,.396)
  canard.name='wright-canard'
  canard.userData.live=true
  for(const cy of [-.030,.032]){
   canvasPanel(canard,CANVAS,.34,.072,cy,0,.009,.007,6,0,1,8,true)
   rod(canard,SPRUCE,[-.162,cy+.001,.035],[.162,cy+.001,.035],.0034,.0034,5)
  }
  for(const cx of [-.130,-.055,.055,.130]){
   rod(canard,SPRUCE,[cx,-.028,.012],[cx,.034,.012],.0036,.0036,5)
   rod(canard,SPRUCE,[cx,-.028,-.018],[cx,.034,-.018],.0032,.0032,5)
  }
  rod(canard,WIRE,[-.130,-.028,.012],[.130,.034,.012],.0018,.0018,4)
  rod(canard,WIRE,[.130,-.028,.012],[-.130,.034,.012],.0018,.0018,4)

  // 4. Twin aft outrigger booms & articulated twin vertical rudders.
  const tailZ=-.462,tailX=.058
  for(const j of [-1,1]){
   const x0=j*.115,x1=j*tailX
   rod(airframe,SPRUCE,[x0,yLo+.010,zRear],[x1,-.008,tailZ],.0048,.0042,6)
   rod(airframe,SPRUCE,[x0,yHi+.010,zRear+zHi],[x1,.200,tailZ],.0048,.0042,6)
   // Mid-boom vertical brace & diagonal wire.
   const xm=mix(x0,x1,.54),zm=mix(zRear,tailZ,.54)
   rod(airframe,SPRUCE,[xm,.001,zm],[xm,.204,zm],.0038,.0038,5)
   rod(airframe,WIRE,[x0,yLo+.010,zRear],[xm,.204,zm],.0019,.0019,4)
   rod(airframe,WIRE,[xm,.001,zm],[x1,.200,tailZ],.0019,.0019,4)
  }
  rod(airframe,SPRUCE,[-.084,.001,-.284],[.084,.001,-.284],.0036,.0036,5)
  rod(airframe,SPRUCE,[-.084,.204,-.284],[.084,.204,-.284],.0036,.0036,5)

  const rudder=G(airframe,0,.096,tailZ)
  rudder.name='wright-rudder'
  rudder.userData.live=true
  for(const rx of [-tailX,tailX]){
   rod(rudder,SPRUCE,[rx,-.112,0],[rx,.112,0],.0044,.0044,6)
   box(rudder,CANVAS,rx,.070,-.038,.0075,.070,.086)
   box(rudder,ACCENT,rx,0,-.038,.0082,.070,.086)
   box(rudder,CANVAS,rx,-.070,-.038,.0075,.070,.086)
   rod(rudder,SPRUCE_DARK,[rx,-.106,-.081],[rx,.106,-.081],.0032,.0032,5)
  }
  rod(rudder,SPRUCE,[-tailX,.106,-.002],[tailX,.106,-.002],.0038,.0038,5)
  rod(rudder,SPRUCE,[-tailX,-.106,-.002],[tailX,-.106,-.002],.0038,.0038,5)
  rod(rudder,SPRUCE,[-tailX,.106,-.078],[tailX,.106,-.078],.0030,.0030,5)
  rod(rudder,SPRUCE,[-tailX,-.106,-.078],[tailX,-.106,-.078],.0030,.0030,5)

  // 5. Compact cast-iron/brass side engine, copper fuel tank & twin counter-rotating pusher propellers.
  const engX=-.156
  for(const ex of [engX-.026,engX+.026]){
   rod(airframe,SPRUCE_DARK,[ex,.018,-.068],[ex,.018,.072],.0052,.0052,5)
  }
  box(airframe,IRON,engX,.040,.004,.052,.038,.116)
  for(let k=0;k<4;k++){
   const cz=-.036+k*.025
   cone(airframe,IRON_DARK,engX-.014,.065,cz,.010,.011,.028,8)
   ball(airframe,GOGGLE_BRASS,engX-.014,.080,cz,.0075,.005,.0075)
  }
  // Brass flywheel & exhaust stub pointing aft.
  const flywheel=cone(airframe,GOGGLE_BRASS,engX,.042,-.060,.028,.028,.010,12)
  flywheel.rotation.x=Math.PI*.5
  rod(airframe,IRON_DARK,[engX-.024,.054,-.010],[engX-.028,.048,-.072],.0065,.0055,6)
  // Vertical copper fuel tank strapped to starboard inner-front strut + copper fuel line.
  cone(airframe,COPPER,-.118,.118,.062,.018,.018,.078,12)
  cone(airframe,GOGGLE_BRASS,-.118,.159,.062,.019,.019,.008,12)
  cone(airframe,GOGGLE_BRASS,-.118,.077,.062,.019,.019,.008,12)
  rod(airframe,COPPER,[-.118,.076,.062],[engX+.010,.052,.032],.0032,.0032,5)

  // Twin counter-rotating pusher propellers behind the trailing edge + drive-chain tubes.
  const props=[]
  for(const j of [-1,1]){
   const px=j*.228,py=.104,pz=-.146
   // V-shaped mounting brackets & chain-drive tubes from engine sprocket.
   rod(airframe,SPRUCE,[j*.115,yLo+.014,zRear],[px,py,pz+.016],.0044,.0038,5)
   rod(airframe,SPRUCE,[j*.115,yHi+.008,zRear+zHi],[px,py,pz+.016],.0044,.0038,5)
   rod(airframe,SPRUCE,[j*.345,yLo+.014,zRear],[px,py,pz+.016],.0040,.0036,5)
   rod(airframe,SPRUCE,[j*.345,yHi+.008,zRear+zHi],[px,py,pz+.016],.0040,.0036,5)
   rod(airframe,WIRE,[engX,.042,-.054],[px,py+.008,pz+.018],.0028,.0028,4)
   rod(airframe,WIRE,[engX,.034,-.054],[px,py-.008,pz+.018],.0028,.0028,4)
   const bearing=cone(airframe,IRON,px,py,pz+.014,.011,.011,.022,8)
   bearing.rotation.x=Math.PI*.5

   const prop=G(airframe,px,py,pz)
   prop.name=j<0?'wright-prop-right':'wright-prop-left'
   prop.userData.live=true
   const hub=cone(prop,GOGGLE_BRASS,0,0,-.004,.011,.014,.022,10)
   hub.rotation.x=Math.PI*.5
   ball(prop,GOGGLE_BRASS,0,0,-.015,.011)
   for(const dir of [-1,1]){
    const blade=G(prop,0,0,0)
    blade.rotation.z=dir<0?Math.PI:0
    // Tapered laminated mahogany paddle blade with subtle pitch twist & warm tip inlay.
    const root=box(blade,PROP_WOOD,0,.028,0,.015,.040,.0065)
    root.rotation.y=j*.28
    const mid=box(blade,PROP_WOOD,0,.064,0,.024,.046,.0050)
    mid.rotation.y=j*.22
    const tip=ball(blade,GOGGLE_BRASS,0,.091,0,.011,.012,.0032)
    tip.rotation.y=j*.18
   }
   props.push({prop,dir:j})
  }

  // 6. Four soft translucent pale-cream exhaust puffs trailing gently behind the engine.
  const puffGeo=new T.IcosahedronGeometry(1,1)
  const puffs=[]
  for(let i=0;i<4;i++){
   const mat=new T.MeshLambertMaterial({
    color:EXHAUST_CREAM,transparent:true,opacity:0,depthWrite:false
   })
   const m=new T.Mesh(puffGeo,mat)
   m.name='wright-exhaust-'+i
   m.userData.live=true
   m.castShadow=false
   m.receiveShadow=false
   airframe.add(m)
   puffs.push({m,mat,offset:i/4})
  }

  // 7. Heroic orange Astrid mink aviator lying prone/crouched on the lower wing.
  const mx=.036
  // Wooden hip cradle & vertical elevator control stick.
  box(airframe,SPRUCE_DARK,mx,.018,-.018,.088,.010,.118)
  rod(airframe,SPRUCE_DARK,[mx+.066,.016,.088],[mx+.066,.082,.094],.0046,.0042,6)
  ball(airframe,GOGGLE_BRASS,mx+.066,.086,.095,.0075)

  // Sleek orange mustelid torso, cream belly & throat (both colors get finishes.js nap!).
  ball(airframe,MINK_ORANGE,mx,.044,-.054,.043,.035,.050)
  rod(airframe,MINK_ORANGE,[mx,.046,-.048],[mx,.066,.042],.042,.037,12)
  ball(airframe,MINK_ORANGE,mx,.066,.044,.040,.034,.036)
  rod(airframe,MINK_ORANGE,[mx,.072,.054],[mx,.100,.080],.026,.021,10)
  ball(airframe,MINK_CREAM,mx,.035,-.006,.032,.021,.054)
  rod(airframe,MINK_CREAM,[mx,.050,.046],[mx,.090,.082],.026,.018,10)

  // Tucked rear haunches, dark coffee hind paws & front arms gripping the controls.
  for(const j of [-1,1]){
   rod(airframe,MINK_ORANGE,[mx+j*.030,.042,-.064],[mx+j*.034,.032,-.102],.019,.013,8)
   ball(airframe,MINK_PAW,mx+j*.034,.030,-.110,.014,.011,.020)
  }
  // Left arm gripping the spruce pitch-control lever; right arm bracing the leading edge.
  rod(airframe,MINK_ORANGE,[mx+.034,.064,.044],[mx+.060,.060,.076],.016,.013,8)
  rod(airframe,MINK_ORANGE,[mx+.060,.060,.076],[mx+.066,.066,.094],.013,.011,8)
  ball(airframe,MINK_PAW,mx+.066,.066,.096,.013,.011,.013)
  rod(airframe,MINK_ORANGE,[mx-.034,.064,.044],[mx-.038,.050,.082],.016,.013,8)
  rod(airframe,MINK_ORANGE,[mx-.038,.050,.082],[mx-.028,.044,.104],.013,.011,8)
  ball(airframe,MINK_PAW,mx-.028,.043,.106,.013,.011,.014)

  // Plush animated mink tail streaming behind the lower wing trailing edge.
  const pilotTail=G(airframe,mx,.042,-.098)
  pilotTail.name='wright-mink-tail'
  pilotTail.userData.live=true
  const tPts=[[0,0,0],[.004,-.002,-.038],[.006,.004,-.078],[.004,.010,-.116],[0,.014,-.148]]
  for(let i=0;i<4;i++){
   const col=i>=2?MINK_PAW:MINK_ORANGE
   rod(pilotTail,col,tPts[i],tPts[i+1],.018-i*.0028,.015-i*.0026,8)
   ball(pilotTail,col,...tPts[i],.017-i*.0028)
  }
  ball(pilotTail,MINK_PAW,...tPts[4],.0085)

  // Sculpted aviator mink head with gleaming brass goggles & small rounded ears.
  const pilotHead=G(airframe,mx,.104,.082)
  pilotHead.name='wright-mink-head'
  pilotHead.userData.live=true
  ball(pilotHead,MINK_ORANGE,0,.016,.005,.042,.038,.048)
  rod(pilotHead,MINK_ORANGE,[0,.012,.020],[0,.004,.072],.027,.013,12)
  ball(pilotHead,MINK_ORANGE,0,.005,.065,.018,.014,.021)
  ball(pilotHead,MINK_CREAM,0,-.007,.036,.026,.016,.032)
  ball(pilotHead,MINK_CREAM,0,-.005,.063,.014,.010,.018)
  ball(pilotHead,ink,0,.009,.084,.010,.008,.0085)
  // Leather goggle strap hugging the crown cleanly outside the skull.
  const strap=ring(pilotHead,STRAP,0,.022,.005,.041,.0052)
  strap.rotation.x=Math.PI*.5+.08
  strap.scale.set(1.06,1.18,1)
  for(const j of [-1,1]){
   // Small rounded Astrid mink ears tucked neatly beside the goggle strap.
   const earO=ball(pilotHead,MINK_ORANGE,j*.036,.038,-.008,.015,.014,.010)
   earO.rotation.set(-.18,j*.25,-j*.38)
   const earI=ball(pilotHead,MINK_PAW,j*.037,.037,-.002,.010,.009,.0055)
   earI.rotation.set(-.18,j*.25,-j*.38)
   // Gleaming brass aviator goggle rims + dark-smoke lenses + crisp specular highlight.
   const rim=ring(pilotHead,GOGGLE_BRASS,j*.020,.022,.053,.0145,.0042)
   rim.rotation.y=j*.26
   const lens=ball(pilotHead,IRON_DARK,j*.020,.022,.051,.0132,.0132,.0060)
   lens.rotation.y=j*.26
   ball(pilotHead,0xffffff,j*.022,.027,.058,.0036)
  }
  rod(pilotHead,GOGGLE_BRASS,[-.007,.024,.056],[.007,.024,.056],.0032,.0032,6)
  // 8. Long trailing crimson scarf (4 articulated segments fluttering in the slipstream).
  const collar=ring(airframe,SCARF_RED,mx,.090,.066,.027,.0105)
  collar.rotation.x=Math.PI*.5-.42
  ball(airframe,SCARF_RED,mx+.015,.094,.052,.014,.012,.014)
  const scarfSegs=[],segLen=.112
  let scarfParent=airframe
  for(let k=0;k<4;k++){
   const seg=G(scarfParent,k===0?mx+.012:0,k===0?.102:0,k===0?.046:-segLen)
   seg.name='wright-scarf-'+k
   seg.userData.live=true
   const w=.034+k*.0048
   box(seg,SCARF_RED,0,0,-segLen*.5,w,.0085,segLen*1.06)
   if(k===3){
    box(seg,SCARF_TRIM,0,0,-segLen*.84,w*1.02,.0095,.018)
    for(const fx of [-.016,0,.016]){
     rod(seg,SCARF_TRIM,[fx,0,-segLen],[fx*1.12,-.003,-segLen-.034],.0038,.0022,5)
    }
   }
   scarfSegs.push(seg)
   scarfParent=seg
  }

  // 9. Graceful diagonal biplane orbit along eagleRoute with natural banking & gentle thermal tap.
  let now=0,start=-20
  const thermal=t=>step(0,.55,t-start)*step(5.4,2.1,t-start)
  // Airborne-separation guard. The floating house rides a slow orbit through the
  // same radius band as our inclined one, its suspended cottage bottoming out near
  // y ≈ 3.34. Mirror its deterministic path here and, whenever our orbit crests
  // beneath it, ease down on a smooth bump so the two bodies can never occupy the
  // same air (proven >= 0.8u surface clearance over t = 0..300s).
  const housePos=V(),EVADE_DIP=3.0
  const houseRoute=t=>{
   const a=-.028+t*.048
   const r=7.55+.22*sin(t*.071)+.05*cos(t*.163)
   return housePos.set(r*sin(a),4.95+.24*sin(t*.19)+.10*sin(t*.37),r*cos(a))
  }
  const path=(t,out)=>{
   eagleRoute(t,out)
   const u=t-start
   out.y+=.24*step(3.9,2.8,out.y)*step(0,1.25,u)*step(5.8,2.0,u)
   houseRoute(t)
   let dA=Math.atan2(out.x,out.z)-Math.atan2(housePos.x,housePos.z)
   dA=Math.atan2(sin(dA),cos(dA))
   const near=Math.max(0,cos(dA))
   if(near>0)out.y-=EVADE_DIP*near*near
   return out
  }
  moving(g,t=>{
   now=t
   const bank=orient(g,path,t,.62)
   const boost=thermal(t)

   // Subtle aerodynamic wing-warping wobble, thermal buoyancy & pitch trim.
   airframe.position.y=.018*sin(t*1.65)+.008*cos(t*2.8)
   airframe.rotation.z=.032*sin(t*1.95)+.016*cos(t*3.15)
   airframe.rotation.x=.020*sin(t*1.35+.7)

   // Forward canard pitches gently with climb/dive; twin rudders deflect into turns.
   canard.rotation.x=-.28*g.rotation.x+.05*sin(t*2.1)+.06*boost
   rudder.rotation.y=-.42*bank+.045*sin(t*1.8)

   // Brisk counter-rotating twin wooden propellers.
   const spin=t*27.5+boost*1.8
   for(const {prop,dir} of props){
    prop.rotation.z=dir*spin
   }
   pilotHead.rotation.y=-.34*bank+.13*sin(t*1.12)
   pilotHead.rotation.z=-.20*bank
   pilotHead.rotation.x=-.08-.18*g.rotation.x+.04*sin(t*1.75)
   pilotTail.rotation.y=.15*sin(t*3.3)-.18*bank
   pilotTail.rotation.x=.07*sin(t*2.6)

   // Traveling slipstream wave along all 4 crimson scarf segments.
   for(let k=0;k<scarfSegs.length;k++){
    const amp=.11+k*.058+.07*boost
    const ph=t*(7.4+boost*2.4)-k*1.14
    scarfSegs[k].rotation.x=(k===0?.09:0)+amp*sin(ph)
    scarfSegs[k].rotation.y=(amp*.92)*cos(ph*.84+.4)-bank*(k===0?.18:.06)
   }

   // Soft translucent pale-cream exhaust wisps drifting aft behind the engine.
   for(const {m,mat,offset} of puffs){
    const u=(t*1.85+offset)%1
    const s=.014+.030*Math.pow(u,.78)
    m.position.set(
     engX-.028-.018*sin(u*5.2+offset*TAU),
     .048+.036*u+.008*cos(u*6.0+offset*TAU),
     -.076-.37*u
    )
    m.scale.set(s*1.08,s*.92,s*1.15)
    mat.opacity=.40*sin(Math.PI*u)*(1-.42*u)
   }
  })

  const s=hot(g,0,.08,.04,.64*FLYER_SCALE,'Wright Flyer',
   'An orange mink in brass goggles banks the canvas biplane across the upper thermals.',
   ()=>{if(now-start>5.9)start=now})
  s.airborne=true
 })
}

// Iconic 7-bird Saint-Exupéry arched V-flock: 1 apex leader + 3 inward & 3 outward
// flanking birds staggered organically in arc, radius, altitude, scale, and wingbeat.
// [forwardArcU, dr, dy, scale, wingPhase]
const FLOCK=[
 [ 1.38,  .04,  .19, .96, 0.00], // 0: Lead apex bird (front center, arch crown)
 [  .66, -.28,  .12, .89, 1.73], // 1: Left-1 (inward front flank)
 [ -.10, -.35, -.01, .93, 3.41], // 2: Left-2 (inward mid flank)
 [ -.88, -.37, -.13, .86, 5.12], // 3: Left-3 (inward trailing tip)
 [  .46,  .38,  .14, .92, 2.58], // 4: Right-1 (outward front flank)
 [ -.30,  .50,  .03, .88, 4.29], // 5: Right-2 (outward mid flank)
 [-1.06,  .58, -.11, .91, 5.97], // 6: Right-3 (outward trailing tip)
]
const FLOCK_R=8.08

export function swallowRoute(t,index,out){
 const i=((index%FLOCK.length)+FLOCK.length)%FLOCK.length
 const [fwd,dr,dy]=FLOCK[i]
 const phase=i*1.43
 const da=-fwd/FLOCK_R
 const a=1.169-t*.275+da+.006*sin(t*1.04+phase)
 const r=FLOCK_R+dr+.075*cos(t*.79+.4)+.018*cos(t*1.30+phase)
 const altitude=2.24+.39*sin(t*.465+.66)+.045*sin(1.47*t-phase)+dy
 return out.set(r*sin(a),altitude,r*cos(a))
}
function swallow(index){
 const i=((index%FLOCK.length)+FLOCK.length)%FLOCK.length
 const [,,,scale,wingPhase]=FLOCK[i]
 const g=G(world,0,0,0,0,scale)
 g.name='swallow'
 g.userData.noReceiveShadow=true
 g.userData.noCastShadow=true
 const blue=0x1e2a46
 ball(g,blue,0,0,0,.044,.046,.124)
 ball(g,0xffebc4,0,-.016,.008,.038,.038,.096)
 ball(g,blue,0,.019,.1,.041,.041,.053)
 ball(g,0xd95e28,0,-.004,.121,.035,.024,.029)
 rod(g,ink,[0,.019,.134],[0,.013,.181],.023,.002,5)
 const arms=[]
 for(let j of [-1,1]){
  plume(g,blue,[0,0,-.041],[.069*j,-.007,-.242],.044,.007)
  const arm=G(g,.023*j,.013,.031)
  arm.userData.live=true
  const tip=G(arm,.133*j,0,.031)
  tip.userData.live=true
  plume(arm,blue,[0,0,-.029],[.167*j,0,-.016],.137,.012,.019)
  plume(arm,0x344762,[.019*j,-.003,-.043],[.137*j,-.007,-.069],.083,.009,.012)
  plume(tip,blue,[-.057*j,.006,-.038],[.174*j,.025,-.121],.094,.011,.011)
  plume(tip,0x325581,[-.04*j,0,-.057],[.099*j,.005,-.131],.066,.008)
  arms.push({j,arm,tip})
 }
 const path=(t,out)=>swallowRoute(t,i,out)
 const wingFreq=18.6+(i%4)*.58+(i>=4?.29:0)
 moving(g,t=>{
  orient(g,path,t,.779)
  const beat=t*wingFreq+wingPhase
  const flap=step(-.452,.72,sin(t*2.85-i*.89))
  for(const {j,arm,tip} of arms){
   arm.rotation.z=j*(.167+flap*.863*sin(beat))
   tip.rotation.z=j*(-.193+flap*.38*sin(beat-1.19))
   tip.rotation.y=j*flap*(.322+.23*cos(beat))
  }
 })
 return g
}

// Miniature museum-maquette Little Prince flying suspended from a flock of 7
// migrating birds by 7 dynamic taut linen flight lines, with tousled golden curls
// and a long articulated golden scarf fluttering in the slipstream.
function littlePrince(swallows){
 return district(814217,()=>{
  const HAIR_GOLD=0xf2c94c
  const HAIR_SHADE=0xdfb135
  const SKIN=0xf7d8be
  const BLUSH=0xf0b29b
  const EYE_DARK=0x241a1d
  const TUNIC=0x4b7d57
  const TROUSER=0x3f6b4a
  const BELT_DARK=0x3f2d22
  const BOOT=0x3b2820
  const SCARF_GOLD=0xf4ba36
  const SCARF_TIP=0xe39e24
  const CORD=0xeae2d2

  // Root sits at the gathered harness knot clutched overhead between his raised hands.
  const prince=G(world)
  prince.name='little-prince'
  prince.userData.live=true
  prince.userData.noReceiveShadow=true

 // Hanging body group pivoted at the clutched hands (0,0,0) so he trails
 // gently back in the breeze while his hands stay locked to all 7 flight cords.
  const body=G(prince)
  body.name='little-prince-body'
  body.userData.live=true

  // Gathered linen knot & both warm fair hands clutching overhead.
  ball(body,CORD,0,0,0,.022,.017,.022)
  ring(body,CORD,0,-.004,0,.016,.0055).rotation.x=Math.PI/2
  for(const j of [-1,1]){
   const shoulder=[j*.078,-.238,.002]
   const elbow=[j*.108,-.114,.016]
   const wrist=[j*.030,-.026,.010]
   const hand=[j*.023,-.013,.009]
   rod(body,TUNIC,shoulder,elbow,.026,.022,9)
   ball(body,TUNIC,...elbow,.023)
   rod(body,TUNIC,elbow,wrist,.022,.018,9)
   ball(body,brass,wrist[0],wrist[1],wrist[2],.020,.012,.020)
   rod(body,SKIN,wrist,hand,.014,.015,8)
   ball(body,SKIN,...hand,.023,.021,.022)
  }

  // Sculpted head with bright tousled golden hair & 5 lively windswept curls.
  const head=G(body,0,-.205,.010)
  head.name='little-prince-head'
  head.userData.live=true
  cone(head,SKIN,0,.010,0,.025,.029,.038,10)
  ball(head,SKIN,0,.072,.006,.074,.072,.070)
  ball(head,0xf2c9ab,0,.064,.073,.009,.008,.009)
  for(const j of [-1,1]){
   ball(head,EYE_DARK,j*.026,.075,.064,.0115,.0135,.009)
   ball(head,0xffffff,j*.023,.080,.072,.0042)
   ball(head,BLUSH,j*.043,.057,.053,.014,.009,.008)
  }
  // Golden hair crown, nape volume, soft brow puffs, and 5 windswept curls.
  ball(head,HAIR_GOLD,0,.092,-.016,.080,.068,.074)
  ball(head,HAIR_SHADE,0,.060,-.046,.068,.052,.048)
  ball(head,HAIR_GOLD,-.036,.126,.048,.036,.024,.030)
  ball(head,HAIR_GOLD,.032,.128,.050,.038,.024,.030)
  rod(head,HAIR_GOLD,[-.012,.138,.048],[.032,.178,.006],.025,.007,8)
  rod(head,HAIR_GOLD,[.032,.178,.006],[.058,.170,-.042],.011,.003,7)
  rod(head,HAIR_GOLD,[-.020,.142,.012],[-.048,.190,-.044],.024,.005,8)
  rod(head,HAIR_GOLD,[.056,.106,.028],[.092,.124,-.040],.022,.005,8)
  rod(head,HAIR_GOLD,[-.056,.108,.026],[-.090,.128,-.044],.022,.005,8)
  rod(head,HAIR_SHADE,[.014,.096,-.056],[.034,.126,-.124],.023,.005,8)
  rod(head,HAIR_GOLD,[-.022,.086,-.058],[-.050,.106,-.122],.020,.004,8)

  // Classic sage/emerald prince's tunic, brass epaulettes, buttons, and dark leather belt.
  cone(body,TUNIC,0,-.218,.005,.044,.054,.032,12)
  cone(body,TUNIC,0,-.286,.002,.074,.060,.124,12)
  cone(body,TUNIC,0,-.398,-.002,.062,.094,.114,12)
  for(const j of [-1,1]){
   ball(body,TUNIC,j*.078,-.238,.002,.031,.028,.030)
   box(body,brass,j*.080,-.212,.002,.038,.012,.028)
  }
  for(const by of [-.256,-.294,-.330])ball(body,brass,0,by,.066,.0095)
  ring(body,BELT_DARK,0,-.348,.002,.063,.0115).rotation.x=Math.PI/2
  box(body,brass,0,-.348,.067,.030,.022,.014)

  // Articulated emerald trousers & little dark boots trailing cheerfully in the air.
  const legs=[]
  for(const j of [-1,1]){
   const leg=G(body,j*.038,-.438,0)
   leg.name=j<0?'little-prince-leg-right':'little-prince-leg-left'
   leg.userData.live=true
   rod(leg,TROUSER,[0,0,0],[j*.008,-.102,.022],.028,.024,9)
   ball(leg,TROUSER,j*.008,-.102,.022,.024)
   rod(leg,TROUSER,[j*.008,-.102,.022],[j*.010,-.190,-.024],.024,.020,9)
   cone(leg,BOOT,j*.010,-.194,-.022,.023,.021,.048,8)
   ball(leg,BOOT,j*.010,-.220,-.002,.023,.019,.042)
   legs.push({leg,j})
  }

  // Iconic warm-gold scarf wrapped snugly around his collar + 5 articulated trailing segments.
  ring(body,SCARF_GOLD,0,-.216,.005,.056,.021).rotation.x=Math.PI/2
  ball(body,SCARF_GOLD,.032,-.228,.046,.024,.020,.022)
  const chestTail=box(body,SCARF_GOLD,.038,-.272,.058,.034,.078,.014)
  chestTail.rotation.set(-.16,0,.12)

  const scarfSegs=[],segLen=.135
  let scarfParent=body
  for(let k=0;k<5;k++){
   const seg=G(scarfParent,k===0?.026:0,k===0?-.218:0,k===0?-.042:-segLen)
   seg.name='little-prince-scarf-'+k
   seg.userData.live=true
   const w=.064+k*.0055
   box(seg,SCARF_GOLD,0,0,-segLen*.5,w,.013,segLen*1.06)
   if(k===4){
    box(seg,SCARF_TIP,0,0,-segLen*.84,w*1.02,.015,.024)
    for(const fx of [-.028,0,.028]){
     rod(seg,SCARF_TIP,[fx,0,-segLen],[fx*1.15,-.004,-segLen-.048],.006,.0035,5)
    }
   }
   scarfSegs.push(seg)
   scarfParent=seg
  }

 // Seven delicate taut linen flight lines (unit-Y live groups packed with solid
 // material by batch(world)) stretching every frame from his hands to each bird.
 const birdCount=swallows.length
 const cords=[]
 for(let i=0;i<birdCount;i++){
  const cord=G(world)
  cord.name='little-prince-cord-'+i
  cord.userData.live=true
  cord.userData.noReceiveShadow=true;cord.userData.noCastShadow=true
  cone(cord,CORD,0,.5,0,.0058,.0058,1,6)
  cords.push(cord)
 }

 const UP=V(0,1,0)
 const tmp=V(),cLag=V(),cAhead=V(),cBehind=V(),cVel=V(),cAcc=V(),cRight=V()
 const footPos=V(),cordDiff=V()
 const flockCentroid=(s,out)=>{
  out.set(0,0,0)
  for(let i=0;i<birdCount;i++){
   swallowRoute(s,i,tmp)
   out.add(tmp)
  }
  return out.multiplyScalar(1/birdCount)
 }

  let now=0,gustStart=-20
  moving(prince,t=>{
   now=t
   const joy=step(0,.45,t-gustStart)*step(3.8,1.3,t-gustStart)
  const lagT=t-.16
  const h=.14
  flockCentroid(lagT,cLag)
  flockCentroid(lagT+h,cAhead)
  flockCentroid(lagT-h,cBehind)

  // Position clutched hands slightly trailing & cleanly below the 7-bird centroid.
  const drop=.76-.03*sin(t*1.45)-.04*joy*sin(t*5.2)
  prince.position.set(cLag.x,cLag.y-drop,cLag.z)

   // Match flock heading and graceful coordinated banking with natural pendulum lag.
   cVel.subVectors(cAhead,cBehind).multiplyScalar(.5/h)
   cAcc.addVectors(cAhead,cBehind).addScaledVector(cLag,-2).multiplyScalar(1/(h*h))
   const vHoriz=Math.hypot(cVel.x,cVel.z)
   if(vHoriz>1e-5){
    cRight.set(cVel.z/vHoriz,0,-cVel.x/vHoriz)
    const yaw=Math.atan2(cVel.x,cVel.z)
    const bank=-.52*Math.tanh(cAcc.dot(cRight)*1.45)
    prince.rotation.set(0,yaw,bank*.65+.065*sin(t*1.32),'YXZ')
    head.rotation.y=.12*sin(t*.80)-bank*.35
    head.rotation.z=-bank*.22
   }

   // Gentle slipstream trail & cheerful leg kick below the clutched hands.
   body.rotation.x=.22+.05*sin(t*1.60)+.11*joy*sin(t*5.6)
   body.rotation.z=.04*sin(t*1.18+.5)
   head.rotation.x=-.12+.045*sin(t*1.25)
   for(const {leg,j} of legs){
    leg.rotation.x=.15+(j*.11+.08*joy)*sin(t*(2.2+joy*2.6)+j*.8)
    leg.rotation.z=j*(.06+.03*cos(t*1.55))
   }

   // Traveling wind wave across all 5 articulated golden scarf segments.
   for(let k=0;k<scarfSegs.length;k++){
    const amp=.12+k*.065+.08*joy
    const ph=t*(5.8+joy*2.8)-k*1.08
    scarfSegs[k].rotation.x=(k===0?.18:0)+amp*sin(ph)
    scarfSegs[k].rotation.y=(amp*.95)*cos(ph*.86+.5)
   }

  // Connect all 7 taut flight lines dynamically from his clutched hands to each bird's lower breast/feet.
  for(let i=0;i<birdCount;i++){
   const sw=swallows[i]
    footPos.set(0,-.042,-.025).multiplyScalar(sw.scale.x).applyQuaternion(sw.quaternion).add(sw.position)
    cordDiff.subVectors(footPos,prince.position)
    const len=cordDiff.length()
    const cord=cords[i]
    if(len>1e-5){
     cord.position.copy(prince.position)
     cord.scale.set(1,len,1)
     cordDiff.multiplyScalar(1/len)
     if(cordDiff.y<-.999)cord.quaternion.set(1,0,0,0)
     else cord.quaternion.setFromUnitVectors(UP,cordDiff)
    }
   }
  })

 const spot=hot(prince,0,-.34,0,.52,'The Little Prince',
  'Holding fast to a flock of seven migrating birds, his golden scarf trailing on the breeze above the planet.',
  ()=>{if(now-gustStart>4.2)gustStart=now})
  spot.airborne=true
  return prince
 })
}

// The two small birds share a folded wing rig and use different flight paths.
export function robin(parent,x,y,z,yaw,scale=1,phase=0){
 const anchor=G(parent,x,y,z,yaw,scale),blue=phase>1,coat=blue?0x385575:0x76503e
 anchor.name='songbird'
 const feet=G(anchor,0,.063,0)
 feet.userData.live=true
 feet.name='perch-feet'
 for(const j of [-1,1]){
  rod(feet,0x513121,[j*.021,-.057,.019],[j*.026,.008,0],.008)
  rod(feet,0x513121,[j*.021,-.057,-.009],[j*.019,-.059,.042],.007,.002)
  ball(feet,0x503128,j*.021,-.058,.002,.009).name='claw'
 }
 const bird=G(anchor,0,.056,0),head=G(bird,0,.119,.048)
 ball(bird,coat,0,.056,0,.089,.089,.114)
 ball(bird,blue?0xffe496:0xe96c25,0,.04,.046,.073,.078,.087)
 ball(bird,ivory,0,.016,.024,.064,.049,.074)
 ball(head,coat,0,.017,.018,.079,.078,.081)
 for(let j of [-1,1]){
  ball(head,0xffefc3,j*.041,.007,.062,.028,.031,.021)
  ball(head,ink,j*.049,.014,.078,.014)
  ball(head,0xffffff,j*.053,.018,.09,.004)
  ball(bird,blue?0x50779a:0x5a3c2d,j*.074,.063,-.024,.034,.06,.098).rotation.x=-.251
  plume(bird,coat,[j*.027,.053,-.067],[j*.041,.113,-.213],.048,.007,.012)
 }
 const arms=[]
 for(let j of [-1,1]){
  const root=G(bird,j*.067,.087,.023),tip=G(root,j*.126,.006,-.006)
  root.userData.live=tip.userData.live=true
  ball(root,blue?0x476c90:0x885233,j*.067,0,-.02,.099,.022,.068)
  for(let i=0;i<4;i++){
   plume(root,blue?0x344f76:0x613828,[.036*j,0,.024],[(.054+i*.037)*j,0,-.129],.052)
   plume(tip,blue?(i%2?0x354e72:0x263658):(i%2?0x643c31:0x402422),[0,0,.015],[j*(.175-.019*i),.001,-.042-i*.043],.066)
   plume(tip,blue?0x6993a7:0xcb8650,[-.012*j,.011,.024],[j*(.132-.018*i),.009,-.012-i*.029],.042)
  }
  arms.push({j,root,tip})
 }
 const pose=blue?skimFlight(anchor,parent,feet,arms):wellVisit(anchor,parent,feet,arms)
 const beak=G(head,0,-.002,.086)
 rod(head,0xeeb145,[0,.004,.087],[0,.006,.137],.022,.002,6).name='bill'
 rod(beak,0xdb7622,[0,-.005,-.004],[0,.008,.048],.017,.001,6)
 beak.userData.live=true
 head.userData.live=true
 moving(bird,t=>{
  const q=t+phase*3.01
  const sip=pose.sip||0,rest=pose.rest||0
  const peck=step(.65,1,cos(q*1.417))*(1-rest)
  const call=step(.49,.965,sin(2.415*q))*(1-rest)
  const f=pose.flight
  bird.rotation.x=mix(peck*.788+.07*sin(q*4.12),.297-.041*pose.flap,f)
  bird.position.y=.056-.014*peck*(1-f)-.02*pose.crouch+.012*f
  head.rotation.x=mix(.631*peck-.312*call,-.19,f)
  head.rotation.y=.79*Math.tanh(2.87*sin(1.771*q))*(1-.86*peck)*(1-f)
  head.rotation.z=.136*sin(t*2.6+phase)
  beak.rotation.x=.489*call*(.5+.5*cos(23.61*t))
  if(rest){
   bird.rotation.x=mix(bird.rotation.x,.021+.759*sip,rest)
   bird.position.y=mix(bird.position.y,.069,rest)
   head.rotation.x=mix(head.rotation.x,-.29+1.116*sip,rest)
   head.rotation.y*=1-rest
   head.rotation.z*=1-rest
  }
 })
}
export function flight(){
 eagle()
 const swallows=FLOCK.map((_,i)=>swallow(i))
 littlePrince(swallows)
}
