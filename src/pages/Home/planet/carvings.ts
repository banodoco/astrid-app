import {dist as hoursApart} from './score'
import * as T from 'three'
import {anchor, ball, box, cyl, ease, fuse, group, hit, shadow, type Update} from './kit'
import {mink} from './rig'
import {elevation} from './relief'

const {sin,PI}=Math
const pulse=(t:number,a:number,b:number,c:number,d:number)=>ease(t,a,b)-ease(t,c,d)
const wood=0x875536, oak=0xb87840, brass=0xe7a94a, iron=0x443438, chalk=0xffedcc
type V=[number,number,number]
function timber(g:T.Group,color:number,a:V,b:V,w:number){
  const u=new T.Vector3(...a),v=new T.Vector3(...b),mid=u.clone().lerp(v,.5)
  const m=box(g,color,mid.x,mid.y,mid.z,w,u.distanceTo(v)+.002,w)
  m.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),v.sub(u).normalize())
  return m
}

function quarry(world:T.Group):Update{
  const court=anchor(world,18.75,22,-12)
  hit(court,'quarry')
  const plinth=group(court)
  shadow(court,.019,0,.139,.083,.002)
  box(plinth,0xb49b77,.014,.006,0,.183,.035,.114)
  box(plinth,0xe2cdaa,.014,.029,0,.167,.017,.106)
  plinth.name='Quarry plinth'
  fuse(plinth)
  const point=new T.Vector3(),level=court.position.length()
  // A tangent-plane offset also changes the radial direction on this hill.
  // Reproject at the new height to sample the ground under the actual paw.
  function ground(x:number,z:number){
    let y=0
    for(let i=0;i<3;i++){
      point.set(x,y,z).applyQuaternion(court.quaternion).add(court.position)
      const radius=1+elevation(point.normalize())
      y=Math.sqrt(radius*radius-x*x-z*z)-level
    }
    return y
  }
  // Leave a full turning circle behind the stone, even for the longer tail.
  // Set the floor from the high side of the entrance, clear of the ridge.
  const beds=-.372,bedY=ground(-.08,beds+.074)+.002
  const support=new T.Vector3()
  function track(root:T.Group,inside:number,walk:number){
    const terrain=1-ease(inside,0,.26)
    if(!terrain)return
    const {x,y,z}=root.position
    function grade(dx:number,dz:number){
      support.set(dx,0,dz).applyQuaternion(root.quaternion)
      return Math.atan2(ground(x+support.x,z+support.z)-ground(x-support.x,z-support.z),.06)*terrain
    }
    // At the plinth Fig braces upright to keep the mallet in the chisel plane.
    const brace=root===fig.root?(1-ease(x,.155,.20))*ease(z,-.04,.018):0
    root.rotateZ(grade(.03,0)*(1-brace)+.09*brace)
    root.rotateX(-grade(0,.03)*(1-brace))
    // Keep both rows of paws on top of the curved trail. Their reach
    // lengthens as the upright stance gives way to a four-footed walk.
    let up=0
    for(const a of [-.03-.014*walk,-.011,.008,.008+.035*walk,.008+.059*walk])for(const side of [-.023,.023]){
      support.set(a,0,side).multiplyScalar(root.scale.x).applyQuaternion(root.quaternion)
      up=Math.max(up,ground(x+support.x,z+support.z)-support.y-y)
    }
    root.position.y+=up+.0016*terrain
  }
  const bunk=group(court,0,bedY,beds)
  const walls=group(bunk)
  walls.name='Quarry shelter'
  box(walls,0x806149,0,.029,-.081,.226,.12,.018)
  box(walls,0x906543,0,-.061,-.007,.226,.135,.147)
  // Leave dark seams between the worn boards and recess the supporting sill.
  box(walls,0x684d38,0,-.016,.098,.161,.028,.061)
  for(const [i,tone] of [0xa9815b,0xb08b63,0xa07e58].entries()){
    box(walls,tone,i===1?.002:-.002,.0035,.076+.026*i,.18-.004*i,.011,.022)
      .rotateX(.048)
  }
  for(const sign of [-1,1]){
    box(walls,0xb08d64,.104*sign,.032,-.007,.018,.104,.143)
    ball(walls,0x956946,.048*sign,.007,.007,.084,.009,.094)
  }
  // Stagger the joints of the split shakes. The deck under the seams leaves
  // the same headroom at the shutter, even under the low edge of the roof.
  box(walls,0x68543d,0,.0855,-.009,.225,.008,.15)
  const shakes=[0x99805e,0x877557,0xa18a68,0x917d5b,0x8c795e]
  for(let row=0;row<5;row++){
    const offset=row%2?.026:0
    for(let i=0;i<5;i++){
      const left=Math.max(-.118,-.118+.059*i-offset)
      const right=Math.min(.118,-.118+.059*(i+1)-offset)
      if(right<=left)continue
      const wear=sin(17*row+5*i)
      box(walls,shakes[(i+2*row)%5],(left+right)/2,.097-.001*row,
        -.072+.0325*row+.0015*wear,right-left-.0018,.008,.035)
        .rotateX(.14+.024*wear)
    }
  }
  // Moss runs round the damp uphill corner and thins along the eaves.
  for(let i=0;i<9;i++){
    const x=i<5?-.099+.024*i:-.094+.006*sin(i*3)
    const z=i<5?-.069+.007*sin(2*i):-.055+.022*(i-5)
    ball(walls,i%3===0?0x758045:0x858849,x,.098-.001*(i%3),z,
      .031+.009*sin(i),.012,.03+.007*sin(i*5))
  }
  fuse(walls)
  const shutter=box(bunk,0x755137,0,.05,.069,.19,.063,.008)
  const lamp=ball(bunk,0xf2bc62,.102,.043,.073,.018,.024,.016)
  // The uncut corner still carries the weight of the tail. Three tooth marks
  // lead down from the smaller finished curl into the rough limestone.
  const sculpture=group(court)
  sculpture.name='Quarry statue'
  box(sculpture,0xd4bea0,.052,.054,.006,.064,.043,.073)
  for(let i=0;i<3;i++)box(sculpture,0xb69a7a,.073-.009*i,.066,.0426,.002,.013,.001).rotateZ(-.28)
  const stone=mink(sculpture,chalk,1.08)
  stone.root.position.set(.007,.038,0)
  stone.root.rotation.y=PI+.33
  stone.pose({look:.53,turn:.24,paw:[.006,.051,.021],farPaw:[.027,.058,-.017]})
  stone.root.traverse(m=>{
    if(!(m instanceof T.Mesh)||!m.material.isMeshLambertMaterial)return
    // Bend the cast tail around its haunch, preserving its tapered facets.
    const pos=m.geometry.attributes.position
    if(m.parent===stone.root&&new T.Box3().setFromBufferAttribute(pos).min.x<-.12){
      for(let i=0;i<pos.count;i++){
        const angle=Math.max(0,(-pos.getX(i)-.035)*30)
        const radius=.027+pos.getY(i)-.018
        pos.setXYZ(i,-.035-radius*Math.sin(angle),.051-radius*Math.cos(angle),pos.getZ(i))
      }
      m.geometry.computeVertexNormals()
    }
    m.material.vertexColors=false
    m.material.color.setHex(chalk)
    if(m.geometry.hasAttribute('color'))m.geometry.deleteAttribute('color')
  })
  fuse(sculpture)
  const fig=mink(court,0xd46528,.76),pippin=mink(court,0xe88a35,.69)
  fig.root.name='Fig'
  pippin.root.name='Pippin'
  fig.root.rotation.y=PI
  fig.head.name='Fig head';pippin.head.name='Pippin head'
  const apron=group(fig.root)
  ball(apron,0x346281,.017,.05,0,.028,.058,.044)
  box(apron,0x233d52,.029,.047,0,.006,.019,.027)
  fuse(apron)
  const mallet=group(fig.root)
  cyl(mallet,wood,0,.011,0,.007,.048,.007)
  box(mallet,0x974428,0,.036,0,.039,.023,.022)
  box(mallet,brass,0,.036,0,.009,.024,.023)
  fuse(mallet)
  mallet.name='Quarry mallet'
  const chisel=box(fig.root,iron,.067,.07,-.018,.056,.008,.008)
  chisel.name='Quarry chisel'; shutter.name='Quarry shutter'
  // The polishing cloth is folded over the lip; nobody lifts it from afar.
  const cloth=group(court,-.026,.0375,.053)
  box(cloth,0x5782ac,0,.0015,-.009,.033,.003,.019)
  box(cloth,0x44698a,0,-.006,.002,.033,.016,.004)
  box(cloth,0xd3c2a0,0,-.01,.004,.033,.002,.001)
  fuse(cloth)
  const chip=box(court,chalk,.088,.054,.019,.014,.006,.007)
  chip.name='Quarry flake'
  let rest=-1,previousHour=-1,outbound=0
  const gait=[0,0],walked=[0,0]
  let t=0,lastElapsed=0,response=Infinity,flakeAge=Infinity,cut=false
  return f=>{
    const age=f.age('quarry')
    const awake=f.routine(1.47)>=f.dawn+1.25&&f.routine(1.47)<f.dusk-.25
    const turning=previousHour>=0&&hoursApart(f.hour,previousHour)>.003
    previousHour=f.hour
    if(rest<0){rest=awake?0:8;outbound=awake?1:0}
    else if(!turning&&f.focus!=='turn')rest=Math.max(0,Math.min(8,rest+(awake?-f.dt:f.dt)))
    // Turn toward the return route only after the pointer has settled.
    if(!turning&&f.focus!=='turn')outbound=Math.max(0,Math.min(1,outbound+(awake?1:-1)*f.dt/.51))
    const closed=ease(rest,6.52,7.46)
    shutter.scale.y=.063*(.12+.88*closed)
    shutter.position.y=.081-.044*closed
    lamp.material.emissive.setHex(0xf99239).multiplyScalar(.68*closed+1.6*pulse(age,0,.21,1.3,2.4))
    // Let Fig finish a pair of cuts if tapped twice. A fresh request brings
    // the tools back to the same working position, even late in a visit.
    if(age<=f.dt+.00001&&response>=4.7&&rest===0&&awake)response=0
    const previous=response
    response+=f.dt
    const working=pulse(response,0,.58,3.92,4.7)
    fig.root.visible=pippin.root.visible=rest<7.5
    // Resolve the sheltered positions even on a night entry. A dawn reveal
    // starts from the same two mats, never the positions at the plinth.
    const stow=ease(rest,.56,1.08)
    mallet.scale.setScalar(1-stow)
    chisel.scale.set(.056,.008,.008).multiplyScalar(1-stow)
    apron.scale.setScalar(1-ease(rest,1.18,1.74))
    const elapsed=f.elapsed('quarry')
    const before=t
    if(rest===0&&!working)t+=elapsed-lastElapsed
    lastElapsed=elapsed
    const late=t>22
    const tap1=pulse(t,4.24,4.58,4.59,4.84)
    const tap2=pulse(t,6.6,6.95,6.97,7.23)
    const look=pulse(response,1.75,2.52,3.21,4.03)
    const inspect=pulse((t+13)%47,2,3,7,9)*Number(late)
    const back=Math.max(ease(t,10,13)*(1-inspect)*(1-working),look,ease(rest,.5,1.43))
    const lowering=Math.max(ease(t,8,9.3)*(1-working),look,ease(rest,.1,.76))
    const workX=.155+.075*back
    fig.root.position.set(workX,ground(workX,.018),.018)
    fig.root.rotation.set(0,PI,0)
    const lean=.12*(1-back)
    const raise=pulse(response,.06,.47,.54,.79)+pulse(response,.93,1.22,1.31,1.52)
    const knock=pulse(response,.57,.79,.87,1.05)+pulse(response,1.34,1.52,1.63,1.86)
    const strike=((tap1+tap2)*(1-working)+knock)*(1-lowering)
    const ax=.025-.006*lowering,ay=.046-.008*lowering+.005*strike-.015*sin(strike*PI)
    const chiselY=.078-.008*lowering
    if(rest<=1.23)track(fig.root,0,.45*sin(back*PI))
    fig.pose({time:f.t,lean,step:-back*8,walk:.45*sin(back*PI),look:.35*back-.1*(1-back)-.12*strike,
      turn:-.47*pulse(t,15,16,19,21)*(1-working)+.42*look,paw:[ax,ay,.039],farPaw:[.061-.016*lowering,chiselY,-.006]})
    mallet.position.set(ax,ay,.039)
    mallet.rotation.set(.95*raise-1.19*strike,.05,(.58-.31*ease(t,.6,3))*(1-strike)+.47*lowering)
    chisel.position.set(.072-.027*lowering,chiselY,-.002)
    // Pippin braces for the cuts, then tries the carved mink's proud pose.
    const hold=pulse(t,13,14,17,18)*(1-working)
    const crouch=pulse(response,.12,.55,1.52,1.84)*(1-ease(rest,0,.1))
    const proud=pulse(response,1.64,2.06,2.87,3.71)*(1-ease(rest,0,.1))
    pippin.root.position.set(-.144,ground(-.144,.018),.018)
    const pipLook=.49-.73*hold+.26*proud-.65*crouch
    pippin.root.rotation.set(0,-.19+.45*hold+.37*crouch+.58*proud,0)
    if(rest<=.1)track(pippin.root,0,0)
    pippin.pose({time:f.t+1.5,look:pipLook,turn:-.47*hold-.32*proud,
      lean:.34*hold+.36*crouch,sit:hold*.34+.65*crouch,reach:.64*proud})
    // Back away before turning. Cross behind the plinth, then back onto
    // separate mats. Reversals use the same path and wind up facing out.
    for(const [actor,side,delay] of [[fig,1,1.23],[pippin,-1,.1]] as const){
      const r=rest-delay,k=side>0?0:1
      if(r<=0){walked[k]=0;continue}
      const start=ease(r,0,.68),step=ease(r,.58,2.13),cross=ease(r,2.1,3.54),inside=ease(r,3.54,5.04)
      const curl=ease(r,4.24,5.02)
      const lane=side>0?.23:.157-.035*ease(step,.48,1)
      const x=side*(lane-(lane-.048)*cross)-(side*lane-actor.root.position.x)*(1-start)
      const z=.018-.199*step+(beds+.181)*inside
      const floor=ground(x,z)
      actor.root.position.set(x,floor+(bedY+.013+.003*curl-floor)*ease(inside,0,.26),z)
      const heading=PI/2+side*PI*(.5*ease(r,1.8,2.5)+.5*ease(r,3.17,3.88)+ease(outbound)*(1-ease(r,3.17,3.88)))
      actor.root.rotation.y+=(heading-actor.root.rotation.y)*ease(r,.29,.88)
      const walk=pulse(r,0,.56,4.53,4.97)
      track(actor.root,inside,walk)
      const distance=(side<0?.013*start:0)+.199*step+(lane-.048)*cross+(-beds-.181)*inside
      gait[k]+=Math.abs(distance-walked[k])*2*PI/(.085*actor.root.scale.x)
      walked[k]=distance
      const leaving=1-ease(r,0,.43)
      actor.pose({time:f.t+(side<0?1.5:0),walk,step:gait[k],
        look:(side<0?pipLook:.35)*leaving-.32*inside,turn:side<0?-.47*hold*leaving:0,
        lean:(side<0?.34*hold:0)*leaving+.41*inside,sit:side<0?.34*hold*leaving:0,
        curl,eyesClosed:curl>.8})
    }
    // One chip from the second impact, then a short bounce on the ledge.
    // The fall uses real elapsed time so a change of focus can't suspend it.
    flakeAge+=f.dt
    if(!cut&&rest===0&&((before<6.95&&t>=6.95)||(previous<1.52&&response>=1.52))){
      flakeAge=0;cut=true
    }
    chip.visible=cut
    const fall=Math.min(1,flakeAge/.44),bounce=sin(PI*ease(flakeAge,.44,.61))
    chip.position.set(.092-.032*ease(fall,.61,1),.054-.0134*fall+.027*4*fall*(1-fall)+.004*bounce,
      .02+.029*ease(fall,0,.68))
    chip.rotation.z=PI*(fall-1)
  }
}

function derrick(world:T.Group):Update {
  const site=anchor(world,-63.75,24,27)
  hit(site,'derrick')
  const tower=group(site)
  tower.name='Derrick tower'
  shadow(site,0,0,.116,.077)
  box(tower,wood,0,.009,0,.138,.025,.113)
  for(const i of [-1,1])for(const j of [-1,1]){
    timber(tower,wood,[i*.059,.015,j*.05],[i*.017,.227,j*.017],.012)
    for(let n=0;n<3;n++){
      const lo=.059-.014*n,hi=lo-.014,y=.015+.07*n
      const z=.05-.011*n
      timber(tower,oak,[lo*i,y,j*z],[-hi*i,y+.07,j*(z-.011)],.006)
      if(i===1)box(tower,wood,0,y+.07,j*(z-.011),hi*2+.02,.011,.013)
    }
  }
  box(tower,iron,0,.23,0,.071,.016,.067)
  cyl(tower,iron,-.098,.041,-.028,.051,.083,.051)
  for(const y of [.015,.071])cyl(tower,wood,-.098,y,-.028,.055,.009,.055)
  cyl(tower,iron,-.09,.098,.035,.016,.202,.016)
  fuse(tower)
  const beam=group(site,0,.244,0)
  box(beam,0xb4562d,0,0,0,.195,.02,.025)
  box(beam,iron,.093,-.012,0,.021,.058,.034)
  cyl(beam,brass,0,0,0,.023,.042,.023).rotateX(PI/2)
  fuse(beam)
  const vane=group(site,-.09,.211,.035)
  box(vane,brass,-.004,0,0,.049,.008,.005)
  box(vane,0xba4621,.018,0,0,.016,.02,.006)
  fuse(vane)
  const rod=cyl(site,iron,.092,.112,0,.006,.207,.006)
  const flame=ball(site,0xffa435,-.09,.201,.035,.031,.067,.029)
  flame.material.emissive.setHex(0xfc580a)
  // A low canvas bunk on skids. Its doorway faces Daniel's lunch tin.
  const bunk=group(site,.078,-.033,.245)
  bunk.rotation.set(.244,0,-.078)
  const fabric=group(bunk)
  bunk.name='Daniel tent'; fabric.name='Daniel canvas'
  // The short knee walls leave room for the shoulders and head below the
  // sloping canvas. The peak and both jambs stop clear of the doorway.
  box(fabric,wood,0,-.008,.006,.173,.018,.17)
  box(fabric,0x697868,0,-.003,0,.146,.012,.155)
  for(const sign of [-1,1]){
    const linen=sign<0?0xb3905d:0xc9ae78
    box(fabric,linen,sign*.08,.017,.006,.012,.05,.17)
    box(fabric,linen,sign*.041,.091,.006,.013,.142,.17).rotateZ(.644*sign)
    for(const z of [-.079,.089])timber(fabric,wood,[0,.149,z],[.079*sign,.043,z],.007)
  }
  box(fabric,oak,0,.151,.006,.014,.013,.197)
  box(fabric,0x86734e,0,.069,.086,.128,.116,.007)
  shadow(bunk,0,0,.113,.11,.001)
  fuse(fabric)
  const flap=group(bunk,0,.136,-.085)
  flap.name='Daniel flap'
  const cut=new T.Shape()
  cut.moveTo(0,.012)
  cut.lineTo(.081,-.093)
  cut.lineTo(.081,-.133)
  cut.lineTo(-.081,-.133)
  cut.lineTo(-.081,-.093)
  cut.closePath()
  flap.add(new T.Mesh(new T.ExtrudeGeometry(cut,{depth:.004,bevelEnabled:false}),
    new T.MeshLambertMaterial({color:0xb1945e,flatShading:true})))
  box(flap,0x947348,0,-.129,0,.165,.009,.008)
  box(flap,0x947348,0,-.074,-.001,.004,.119,.003)
  fuse(flap)
  const worker=mink(site,0xc37236,.75)
  worker.root.name='Daniel'
  worker.root.position.set(.155,-.008,.05)
  worker.root.rotation.y=PI
  const lid=group(site,.101,.012,-.01)
  lid.name='Daniel lid'
  box(site,0x58777a,.101,.002,.007,.043,.023,.033).name='Daniel tin'
  box(lid,0x86afa0,0,.003,.017,.043,.008,.033)
  const ash=ball(lid,0x281f1b,0,.008,.016,.009,.009,.009)
  const localStart=new T.Vector3(.155,-.013,.05).sub(bunk.position).applyQuaternion(bunk.quaternion.clone().invert())
  let returning=false,lastTravel=0,gait=0
  let retirement:number|undefined
  return f=>{
    const live=f.routine(1.62)>=f.dawn+5/6&&f.routine(1.62)<f.dusk+1
    if(retirement===undefined)retirement=live?0:5.8
    else if(f.focus!=='turn')retirement=Math.max(0,Math.min(5.8,retirement+(live?-f.dt:f.dt)))
    const r=retirement
    // Finish turning in the open or behind the closed flap. If interrupted
    // in the doorway, back out along the same line instead of swinging a
    // full-length tail through the side canvas.
    if(r>=5.48)returning=true
    if(r<=.52)returning=false
    const travel=ease(r,1.4,4.36),settle=ease(r,3.54,4.68)
    const lane=1-ease(travel,0,.67),align=ease(r,.6,1.45)
    const x=localStart.x*lane+(returning?-.016:.016)*settle
    const y=localStart.y+(.005-localStart.y)*ease(travel,0,.42)+.002*settle
    const z=localStart.z+(-.002-localStart.z)*travel
    worker.root.position.set(x,y,z).applyQuaternion(bunk.quaternion).add(bunk.position)
    worker.root.quaternion.copy(bunk.quaternion)
    worker.root.rotateY(PI-.51*(1-ease(r,.15,.68))+align*((returning?-.5:.5)*PI-.58*(1-ease(travel,.26,.66))))
    if(returning)worker.root.rotateZ(-.22*ease(r,.52,.9)*(1-ease(travel,.2,.6)))
    flap.scale.y=1-.94*pulse(r,.25,1.26,4.69,5.42)
    worker.root.visible=r<5.45
    const a=f.age('derrick')
    const flare=(live?1:.6)*pulse(a,.09,.58,1.5,3)
    beam.rotation.z=.19*sin(f.t*1.04)*(1-pulse(a,0,.21,1.42,2.7))*(1-ease(r,0,1.1))
    rod.position.y=.114+sin(beam.rotation.z)*.092
    vane.rotation.y=.27*sin(f.t*.72)+ease(a,0,3)*PI*4
    flame.visible=flare>0
    flame.scale.y=.055*flare*(1+.11*sin(f.t*21))
    flame.position.y=.2+flame.scale.y*.38
    lid.rotation.x=-1.27*(1-ease(a===Infinity?0:a,.5,1.38))*(1-ease(r,0,.5))
    ash.visible=r<.5&&isFinite(a)&&a>1.45
    if(ash.visible)ash.position.y=.008+.135*(1-ease(a,1.45,2))
    gait+=Math.abs(travel-lastTravel)*.217/(.75*.085)*PI*2
    lastTravel=travel
    worker.pose({
      time:f.t,sit:1-ease(r,.3,.87),lean:(.49+.4*flare)*(1-ease(r,.46,1.1)),
      look:(-.48+.92*flare)*(1-ease(r,.31,.89)),reach:.23*(1-ease(r,.4,.89)),
      step:gait,walk:pulse(r,1.09,1.45,4.04,4.54),curl:settle,eyesClosed:settle>.87
    })
  }
}

function cave(world:T.Group):Update {
  const nook=anchor(world,63.75,-6,9)
  hit(nook,'cave')
  const rock=group(nook)
  shadow(nook,.007,0,.137,.063)
  ball(rock,0xa65736,.004,.015,-.02,.246,.151,.117)
  ball(rock,0xb56640,.079,.022,.026,.097,.098,.109)
  const slab=group(rock,0,.053,.019)
  slab.rotation.x=-1.05
  box(slab,0xd18854,0,0,0,.173,.089,.036)
  const mark=(g:T.Group,x:number,y:number)=>{
    ball(g,0x9f3c21,x,y,.019,.015,.013,.003)
    for(const i of [-1,0,1])ball(g,0x9f3c21,x+i*.006,y+.009-i*i*.002,.019,.005,.006,.004)
  }
  mark(slab,-.061,-.016)
  const fresh=group(slab)
  mark(fresh,-.038,-.012)
  fresh.removeFromParent()
  const runes=[0,1,2].map(n=>{
    const g=group(slab,-.05+n*.044,.014-.013*n,.021)
    const ochre=0x622b21
    box(g,ochre,0,0,0,.031,.006,.003).rotateZ(.14)
    timber(g,ochre,[.012,.003,0],[.018,.016,0],.004)
    for(const i of [-1,1])timber(g,ochre,[.009*i,0,0],[i*(.021-.006*n),-.012,0],.0035)
    fuse(g)
    g.removeFromParent()
    return g
  })
  fuse(rock)
  slab.add(fresh,...runes)
  const coal=ball(nook,0xe55429,-.046,.009,.081,.021,.017,.024)
  return f=>{
    const a=f.age('cave')
    coal.material.emissive.setHex(0xef510d)
    coal.material.emissiveIntensity=.08+1.9*pulse(a,0,.32,1.8,3.2)
    fresh.visible=a>2.31&&isFinite(a)
    for(const [i,g] of runes.entries()){
      const stride=pulse(a,.2+i*.57,.58+i*.57,.84+i*.57,1.34+i*.57)
      g.scale.setScalar(1+stride*.28)
      g.position.y=.014-.013*i+.011*stride
      g.rotation.z=stride*.2
    }
  }
}

function hand(world:T.Group):Update {
  const bench=anchor(world,-4.8,17,-24)
  hit(bench,'hand')
  bench.scale.setScalar(.85)
  const base=group(bench)
  shadow(bench,0,0,.097,.057)
  for(const x of [-.057,.057])box(base,wood,x,.015,0,.023,.041,.092)
  for(const z of [-.044,0,.044])box(base,0x915834,0,.043,z,.172,.013,.042)
  // The wrist rotates on its axle, keeping the heel attached to the vise.
  const hinge=group(bench,-.055,.065,0)
  hinge.name='Hand hinge'
  const palm=group(hinge,.03,0,0)
  box(palm,0xdba255,0,0,0,.054,.023,.066)
  cyl(base,0x582e20,-.055,.065,0,.023,.084,.023).rotateX(PI/2)
  for(const z of [-.04,.04]){
    box(base,wood,-.055,.058,z,.025,.028,.009)
    cyl(base,brass,-.055,.065,z,.017,.013,.017).rotateX(PI/2)
  }
  fuse(base)
  const joints=[-2,-1,0,1,2,3].map(i=>{
    const thumb=i===3
    const len=thumb?.024:.035-i*i*.003
    const knuckle=group(palm,thumb?-.002:.028,0,thumb?.033:i*.014)
    knuckle.rotation.y=thumb?-.92:-i*.055
    const bone=group(knuckle)
    const end=group(bone,len)
    const middle=group(bone)
    box(middle,0xe6b46d,len*.5,0,0,len,.012,.011)
    cyl(middle,brass,len,0,0,.013,.012,.013).rotateX(PI/2)
    fuse(middle)
    box(end,0xffcc81,.009,0,0,.02,.011,.01)
    return {bone,end}
  })
  let a=Infinity
  return f=>{
    if(f.age('hand')<=f.dt+.00001&&a>=2.17)a=0
    a+=f.dt
    hinge.rotation.z=.2+.87*pulse(a,0,.37,1.48,2.17)
    for(const [i,{bone,end}] of joints.entries()){
      const t=a-(i===0?.37:i*.03)
      const flex=pulse(t,.11,.52,1.19,1.66)
      bone.rotation.z=.13+flex*1.48
      end.rotation.z=.1+flex*1.12
    }
  }
}

export function buildCarvings(world:T.Group):Update{
  const parts=[quarry(world),derrick(world),cave(world),hand(world)]
  return frame=>{for(const update of parts)update(frame)}
}
