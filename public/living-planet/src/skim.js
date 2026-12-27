import {G,T,V,step,sin,cos,mix,moving,hot} from './kit.js'
import {ripple} from './flow.js'

// Timed cubic Hermite spans in bridge coordinates. Each knot carries
// velocity as well as position, including a level tangent at the pond.
const knots=[
 [0,1.125,.562,.32,0,0,0],
 [.43,.724,1.023,.834,-1.191,.547,1.398],
 [.981,.419,.837,1.538,.63,-.84,.744],
 [1.503,.818,.284,1.243,.643,-1.15,-1.065],
 [1.897,1.074,-.151,.808,1.122,-.817,-.747],
 [2.211,1.428,-.313,.683,1.132,0,-.115],
 [2.589,1.865,-.086,.651,1.097,1.092,-.392],
 [3.199,2.186,.694,.103,-.512,1.123,-.893],
 [3.681,1.731,.952,-.061,-1.371,-.299,.348],
 [4.393,1.125,.562,.32,0,0,0]
]
const end=knots.at(-1)[0],impact=knots[5][0]
function hermite(table,t,p){
 const last=table.at(-1)
 if(t<=table[0][0])return p.set(table[0][1],table[0][2],table[0][3])
 if(t>=last[0])return p.set(last[1],last[2],last[3])
 let k=0
 while(table[k+1][0]<t)k++
 const a=table[k],b=table[k+1],dt=b[0]-a[0],u=(t-a[0])/dt,v=1-u
 for(let i=1;i<=3;i++){
  p.setComponent(i-1,(1+2*u)*v*v*a[i]+(1+2*v)*u*u*b[i]+dt*u*v*(v*a[i+3]-u*b[i+3]))
 }
 return p
}
export function skim(t,p){
 if(t<=0||t>=end)return p.set(1.125,.562,.32)
 return hermite(knots,t,p)
}

// Periodic ~18s ice-cream raid: bridge perch -> Red Panda's mossy crag -> batted back to perch.
const RAID_PERIOD=18
const RAID_SWOOP=12,RAID_HOVER=14,RAID_RECOIL=15.2,RAID_RETREAT=15.7
// Bridge-local cubic Hermite spans clearing the bridge lamps, cherry & kodama canopies, and crag.
const raidUpKnots=[
 [0,1.125,.562,.32,0,0,0],
 [.45,.743,1.41,.821,-1.52,1.88,.781],
 [1.05,-.621,2.61,.735,-2.386,1.45,-.855],
 [1.58,-1.921,2.99,-.233,-1.631,-.22,-1.986],
 [2,-2.44,2.68,-1.203,0,0,0]
]
const raidRecoilKnots=[
 [0,-2.44,2.68,-1.203,.85,1.05,.95],
 [.5,-1.978,2.93,-.671,.991,.38,1.011]
]
const raidDownKnots=[
 [0,-1.978,2.93,-.671,.991,.38,1.011],
 [.55,-1.143,3.05,.186,2.002,-.35,1.271],
 [1.2,.315,2.27,.858,2.158,-1.5,.164],
 [1.78,1.533,1.15,.549,-.743,-1.45,-.551],
 [2.3,1.125,.562,.32,0,0,0]
]
const HOVER_X=-2.44,HOVER_Y=2.68,HOVER_Z=-1.203
const HOVER_DX=-.475,HOVER_DZ=-.88,HOVER_YAW=Math.atan2(HOVER_DX,HOVER_DZ)
let skipRaidCycle=-1

export function birdRaidState(t){
 const cycle=Math.floor(t/RAID_PERIOD)
 const phase=((t%RAID_PERIOD)+RAID_PERIOD)%RAID_PERIOD
 if(cycle===skipRaidCycle||phase<RAID_SWOOP){
  return {active:false,phase,stage:'idle',swoop:0,hover:0,peck:0,recoil:0,retreat:0,alert:0,protect:0,swat:0,swatWave:0}
 }
 const swoop=phase<RAID_HOVER?(phase-RAID_SWOOP)/(RAID_HOVER-RAID_SWOOP):1
 const hover=phase>=RAID_HOVER&&phase<RAID_RECOIL?(phase-RAID_HOVER)/(RAID_RECOIL-RAID_HOVER):0
 const recoil=phase>=RAID_RECOIL&&phase<RAID_RETREAT?(phase-RAID_RECOIL)/(RAID_RETREAT-RAID_RECOIL):0
 const retreat=phase>=RAID_RETREAT?(phase-RAID_RETREAT)/(RAID_PERIOD-RAID_RETREAT):0
 const stage=phase<RAID_HOVER?'swoop':phase<RAID_RECOIL?'hover':phase<RAID_RETREAT?'recoil':'retreat'
 const dart1=step(14.08,14.30,phase)*step(14.54,14.34,phase)
 const dart2=step(14.66,14.92,phase)*step(15.20,14.96,phase)
 const peck=Math.max(dart1,dart2)
 const alert=step(12.40,13.45,phase)*step(17.35,16.25,phase)
 const protect=step(13.85,14.38,phase)*step(16.65,15.95,phase)
 const swat=step(15.08,15.18,phase)*step(15.70,15.58,phase)
 const swatWave=Math.sin((phase-15.1525)*2*Math.PI/.27)
 return {active:true,phase,stage,swoop,hover,peck,recoil,retreat,alert,protect,swat,swatWave}
}

const angDiff=(a,b)=>Math.atan2(sin(a-b),cos(a-b))
const lerpAng=(a,b,k)=>a+angDiff(b,a)*k
const smoothRamp=(x,a,b)=>{
 const s=Math.min(1,Math.max(0,(x-a)/(b-a)))
 return (b-a)*s*s*(3-2*s)
}
export let birdAge=-8
export function skimFlight(anchor,parent,feet,arms){
 let now=0,start=4.2,hit=false
 anchor.rotation.order='YXZ'
 const from=V(),to=V(),forward=V(),tip=V(),yaw=anchor.rotation.y
 const heading=t=>{
  skim(t-.133,from);skim(t+.159,to)
  forward.subVectors(to,from)
  const a=Math.atan2(forward.x,forward.z)
  return Math.atan2(sin(a-yaw),cos(a-yaw))
 }
 const spanYaw=(table,u,dur)=>{
  hermite(table,Math.max(0,u-.12),from);hermite(table,Math.min(dur,u+.14),to)
  forward.subVectors(to,from)
  return Math.atan2(forward.x,forward.z)
 }
 const retreatStartYaw=(()=>{
  const m=spanYaw(raidDownKnots,0,2.3),a=spanYaw(raidDownKnots,.16,2.3)
  return m+.30*angDiff(a,m)
 })()
 const splash=drops(parent)
 const focus=parent.localToWorld(V(1.21,.291,.672))
 const s=hot(anchor,0,.112,.028,.265,'Bridge bird','The blue bird skims the pond, raids the Red Panda’s ice cream, and lands back on the same post.',()=>{
  const r=birdRaidState(now)
  if(r.active)return
  if(now<start-.3||now-start>end+.361){
   start=now+.272;hit=false
   if(r.phase>7.2)skipRaidCycle=Math.floor(now/RAID_PERIOD)
  }
 })
 s.focus=focus
 const motion={flight:0,crouch:0,flap:0}
 moving(anchor,t=>{
  now=t
  const raid=birdRaidState(t)
  if(t-start>26.7&&!raid.active&&raid.phase>=.5&&raid.phase<=7){start=t;hit=false}
  const age=birdAge=t-start
  if(raid.active){
   const p=raid.phase,u=p-RAID_SWOOP,dur=RAID_PERIOD-RAID_SWOOP
   const f=motion.flight=step(0,.26,u)*step(dur,dur-.24,u)
   motion.crouch=step(dur-.04,dur+.04,u)*step(dur+.18,dur+.04,u)
   const launch=step(0,.10,u)*step(.48,.26,u)
   const effort=step(0,.24,u)*step(dur,dur-.18,u)*(1-.45*launch)
   const hoverMask=step(13.85,14.12,p)*step(15.32,15.12,p)
   const recoilArch=step(15.20,15.33,p)*step(15.70,15.52,p)
   const beat=u*32.4+7.5*smoothRamp(u,1.85,3.25)+11*smoothRamp(u,3.15,3.80)+sin(4.78*u)*.45
   const amp=1+.18*hoverMask+.32*recoilArch
   motion.flap=effort*amp*sin(beat)
   // Position along swoop -> hover/peck -> recoil -> retreat.
   if(p<RAID_HOVER){
    hermite(raidUpKnots,p-RAID_SWOOP,anchor.position)
   }else if(p<RAID_RECOIL){
    const ht=p-RAID_HOVER
    const bob=.020*sin(ht*14.5)*step(0,.14,ht)*step(1.2,1.06,ht)
    const dart=.108*raid.peck
    anchor.position.set(HOVER_X+HOVER_DX*dart,HOVER_Y+bob-.012*raid.peck,HOVER_Z+HOVER_DZ*dart)
   }else if(p<RAID_RETREAT){
    const rt=p-RAID_RECOIL
    hermite(raidRecoilKnots,rt,anchor.position)
    // Subtle playful pop on the Red Panda's second shoo swipe!
    const pop=step(.24,.31,rt)*step(.46,.34,rt)
    anchor.position.y+=.038*pop
   }else{
    hermite(raidDownKnots,p-RAID_RETREAT,anchor.position)
   }
   const spread=step(0,.22,u)*step(dur,dur-.24,u)
   for(const {j,root,tip} of arms){
    root.rotation.order='ZYX'
    root.rotation.y=j*(1-spread)*1.31
    root.rotation.z=j*(.94*motion.flap+.24*spread+.26*hoverMask+.34*recoilArch+.68*launch)
    tip.rotation.z=-j*(.198+.24*effort*amp*cos(beat))
    tip.rotation.y=j*(.289+.26*cos(beat)*effort*amp)
    root.scale.setScalar(.15+.85*spread)
    root.visible=spread>.051
   }
   // Smooth C1 heading, pitch & bank across all four stages.
   let targetYaw=yaw,pitch=0,bank=0
   if(p<RAID_HOVER){
    const su=p-RAID_SWOOP
    const hBefore=spanYaw(raidUpKnots,Math.max(0,su-.16),2)
    const hMid=spanYaw(raidUpKnots,su,2)
    const hAfter=spanYaw(raidUpKnots,Math.min(2,su+.16),2)
    const hSmooth=hMid+.30*(angDiff(hBefore,hMid)+angDiff(hAfter,hMid))
    const turn=angDiff(hAfter,hBefore)
    targetYaw=lerpAng(yaw,hSmooth,step(0,.28,su))
    targetYaw=lerpAng(targetYaw,HOVER_YAW,step(1.55,1.98,su))
    pitch=-.32*step(.10,.45,su)*step(1.80,1.35,su)-.14*step(1.55,2.0,su)
    bank=-.50*Math.tanh(.75*turn)*step(.08,.35,su)*step(1.90,1.55,su)
   }else if(p<RAID_RECOIL){
    const ht=p-RAID_HOVER
    const env=step(0,.15,ht)*step(1.2,1.05,ht)
    targetYaw=HOVER_YAW+.055*sin(ht*5.2)*env
    pitch=-.14+.30*raid.peck
    bank=.065*sin(ht*6.5)*env
   }else if(p<RAID_RETREAT){
    const rt=p-RAID_RECOIL
    targetYaw=lerpAng(HOVER_YAW,retreatStartYaw,step(.22,.50,rt))
    pitch=mix(-.14,0,step(.30,.50,rt))-.58*recoilArch
    bank=.30*sin(rt*28)*recoilArch
   }else{
    const du=p-RAID_RETREAT
    const hBefore=spanYaw(raidDownKnots,Math.max(0,du-.16),2.3)
    const hMid=spanYaw(raidDownKnots,du,2.3)
    const hAfter=spanYaw(raidDownKnots,Math.min(2.3,du+.16),2.3)
    const hSmooth=hMid+.30*(angDiff(hBefore,hMid)+angDiff(hAfter,hMid))
    const turn=angDiff(hAfter,hBefore)
    targetYaw=lerpAng(hSmooth,yaw,step(1.88,2.28,du))
    pitch=.22*step(0,.42,du)*step(2.05,1.62,du)-.16*step(1.68,2.02,du)*step(2.30,2.10,du)
    bank=-.52*Math.tanh(.75*turn)*step(.05,.32,du)*step(2.22,1.88,du)
   }
   anchor.rotation.y=targetYaw
   anchor.rotation.x=pitch
   anchor.rotation.z=bank
   feet.rotation.x=1.132*f*(1-.45*hoverMask-.55*recoilArch)
   splash(age-impact)
   return
  }
  const f=motion.flight=step(0,.297,age)*step(end,end-.267,age)
  const preRaidCrouch=Math.floor(t/RAID_PERIOD)!==skipRaidCycle?step(11.80,11.96,raid.phase):0
  motion.crouch=step(-.264,-.028,age)*step(.109,0,age)+step(end-.034,end+.05,age)*step(end+.256,end+.056,age)+preRaidCrouch*(1-f)
  const skimWater=step(impact-.401,impact-.128,age)*step(impact+.464,impact+.082,age)
  // Cup the primaries above the head along the narrow inlet. Keep the
  // leading wing clear of the post until the feet have left the cap.
  const cup=step(1.319,1.792,age)*step(3.023,2.698,age)
  const launch=step(-.126,.085,age)*step(.563,.336,age)
  const effort=(1-cup)*step(-.104,.319,age)*step(end+.083,end-.19,age)*(1-.65*launch)
  const beat=age*32.4+sin(4.78*age)*.613
  motion.flap=effort*sin(beat)
  skim(age,anchor.position)
  const spread=step(-.118,.238,age)*step(end+.146,end-.269,age)
  for(const {j,root,tip} of arms){
   root.rotation.order='ZYX'
   root.rotation.y=j*(1-spread)*1.31
   root.rotation.z=j*(.91*motion.flap+.227*spread+(.841+.067*cos(age*8.83))*cup+.734*launch)
   tip.rotation.z=-j*(.198+.228*effort*cos(beat)+(.169-.081*sin(7.87*age))*cup)
   tip.rotation.y=j*(.289+.256*cos(beat)*effort+.31*cup)
   root.scale.setScalar(.15+.85*spread)
   root.visible=spread>.051
  }
  // Average headings on the unit circle. The turn is anticipated
  // with the head, while the wing drops towards the inside of the bend.
  const before=heading(Math.max(0,age-.173))
  const mid=heading(age),after=heading(Math.min(end,age+.192))
  const align=step(-.079,.176,age)*step(end+.039,end-.171,age)
  const diff=a=>Math.atan2(sin(a-mid),cos(a-mid))
  const turn=diff(after)-diff(before)
  anchor.rotation.y=yaw+(mid+.327*(diff(before)+diff(after)))*align
  anchor.rotation.x=0
  anchor.rotation.z=-.619*Math.tanh(.718*turn)*f*(1-skimWater)
  feet.rotation.x=1.132*f*(1-skimWater)
  splash(age-impact)
  if(!hit&&age>=impact){
   hit=true
   // Keep the splash anchored even when the bridge is batched.
   parent.localToWorld(skim(impact,tip))
   ripple(tip.x,.32,tip.z,start+impact,.96)
  }
 })
 return motion
}

function drops(p){
 const center=skim(impact,V())
 center.y=-.31
 const g=G(p,...center.toArray())
 g.name='bridge-drops';g.userData.live=true
 const count=12
 const spray=new T.InstancedMesh(new T.IcosahedronGeometry(1),new T.MeshPhongMaterial({
  color:0xc7f4f5,shininess:92,specular:0xffffff,transparent:true,opacity:.83,depthWrite:false
 }),count)
 spray.frustumCulled=false;g.add(spray)
 const particle=new T.Object3D()
 return dt=>{
  g.visible=dt>=0&&dt<.647
  if(!g.visible)return
  for(let i=0;i<count;i++){
   const angle=2.4*i,age=dt-(i%4)*.034
   const duration=.324+.156*sin(i*1.387)
   const size=step(0,.037,age)*step(duration,duration*.526,age)*(.011+.004*cos(9.36*i))
   const speed=.336+.26*sin(i*4.16)
   particle.position.set(.037*(i%4-1.5)+age*(cos(angle)*speed+.191),age*4.9*(duration-age),sin(angle)*age*.766)
   particle.scale.set(size,size*1.35,size)
   particle.rotation.z=-.293*cos(angle)
   particle.updateMatrix()
   spray.setMatrixAt(i,particle.matrix)
  }
  spray.instanceMatrix.needsUpdate=true
 }
}
