import * as T from 'three'
import {shinePool} from './current'
import {anchor, ball, box, cyl, ease, fuse, group, hit, place, shadow, type Frame, type Update} from './kit'
import {mink} from './rig'
import {windsweptTree} from './terrain'
import {elevation, heightAt} from './relief'

const pi = Math.PI
const tau = 2*pi
// A reversal changes the destination first. Feet and hips have to turn to
// face it, even when the time control jumps straight across the threshold.
function heading(){
  let angle:number|undefined
  return (degrees:number,dt:number)=>{
    if(angle===undefined)angle=degrees
    const delta=degrees-angle
    const shortest=delta-360*Math.round(delta/360)
    angle+=Math.max(-395*dt,Math.min(395*dt,shortest))
    return angle
  }
}
const pulse = (t:number,a:number,b:number,c:number,d:number) => ease(t,a,b)-ease(t,c,d)
const wave = (t:number,repeat:number)=>Math.sin(t*tau/repeat)
const sand = 0xe7bd87, glaze = 0x327487, china = 0xfff1cc
const stem = 0x7d8b3c, bark = 0x75442d, honey = 0xe5a34b

function hoop(parent:T.Group,r:number,tube:number,color:number) {
  const mesh = new T.Mesh(new T.TorusGeometry(r,tube,5,20),new T.MeshLambertMaterial({color}))
  parent.add(mesh)
  return mesh
}
function daisies(parent:T.Group,x:number,z:number,y=0) {
  for(let i=0;i<5;i++){
    const s = .012+i*.004, a = i*2.39
    const flower = group(parent,x+Math.cos(a)*s*1.35,y,z+Math.sin(a)*s)
    flower.rotation.z = .4*Math.cos(a)
    cyl(flower,stem,0,s*.45,0,.003,1.1*s,.003)
    ball(flower,china,0,s,0,.019,.009,.019)
    ball(flower,honey,0,s+.004,0,.009,.006,.009)
  }
}
function cup(parent:T.Group, filled:boolean) {
  const g = group(parent)
  cyl(g,glaze,0,.007,0,.032,.014,.032)
  cyl(g,china,0,.017,0,.037,.009,.037)
  cyl(g,filled?0x8c4a21:0xe6c79a,0,.0218,0,.027,.001,.027)
  hoop(g,.008,.0028,glaze).position.set(filled?-.016:.016,.012,0)
  fuse(g)
  return g
}

// A real passage under the turf. The dark timber lining and rear wall sit
// behind the mouth so a crossing animal can enter the earth under the roof.
function tunnel(root:T.Group, meadow=false){
  const green=meadow?0x7d913f:0x748239
  for(const sign of [-1,1]){
    const post=group(root,sign*.08,.032,-.05)
    box(post,0x52341e,0,0,0,.022,.142,.222)
    ball(post,green,sign*.037,-.036,-.007,.102,.227,.256)
    ball(post,bark,0,.008,.113,.029,.149,.042).rotation.z=sign*.15
    ball(post,0x91a345,sign*.009,.069,.077,.103,.057,.105)
    ball(post,green,sign*.035,.03,-.084,.095,.154,.126)
  }
  box(root,0x44291d,0,.111,-.048,.147,.017,.23)
  box(root,0x39271e,0,.026,-.168,.148,.156,.014)
  ball(root,green,0,.014,-.195,.235,.227,.077)
  ball(root,meadow?0x849742:0x82923e,0,.126,-.074,.301,.046,.314)
  ball(root,green,0,.104,-.158,.229,.067,.135)
  daisies(root,.036,-.11,.141)
}

// Lock the animal to the entrance axis while any part of its silhouette is
// under the roof. If the sky changes here it backs up before turning around.
function passage(den:T.Group, maple=false){
  const target=new T.Vector3(), facing=new T.Quaternion(),up=new T.Vector3(0,1,0)
  const pitch=new T.Quaternion(),side=new T.Vector3(1,0,0)
  let outward=true
  return (root:T.Group,q:number)=>{
    if(q>=1){outward=false;return 0}
    if(q<=0)outward=true
    const z=-.046+.348*Math.max(0,q)
    const free=ease(q,.76,1)
    const curl=1-ease(z,-.044,.056)
    const tilt=(maple?.46:.43)*ease(z,.072,.135)
    target.set((outward?1:-1)*.01*curl,0,z).applyQuaternion(den.quaternion).add(den.position)
    facing.setFromAxisAngle(up,outward?-pi/2:pi/2).premultiply(pitch.setFromAxisAngle(side,tilt)).premultiply(den.quaternion)
    root.quaternion.slerp(facing,1-free)
    // Project the curved transition back to the turf, including the lateral
    // turns. A chord between two positions passes below the surface.
    root.position.lerp(target,1-free).normalize()
    root.position.multiplyScalar(1+elevation(root.position)+(1-free)*(.002-.005*pulse(z,.09,.13,.16,.21)+(maple?.012:0)*curl))
    return curl
  }
}

// Let both paws follow the slope of the trail, including a cross-slope.
const along=new T.Vector3(),across=new T.Vector3()
function groundFeet(root:T.Group,p=.5){
  const weight=pulse(p,0,.13,.86,.96)
  if(!weight)return
  function grade(x:number,z:number){
    along.set(x,0,z).applyQuaternion(root.quaternion)
    const high=elevation(across.copy(root.position).add(along).normalize())
    const low=elevation(across.copy(root.position).sub(along).normalize())
    return Math.atan2(high-low,.06)*weight
  }
  const slope=grade(.03,0),bank=grade(0,.03)
  root.rotateZ(slope);root.rotateX(-bank)
}

// At 14:30 the camera is north of the table. The negative Z edge is nearest the visitor.
function tea(world:T.Group):Update {
  const longitude=-47.2
  const table = anchor(world,longitude,-16)
  hit(table,'tea')
  table.name='Tea table'
  const still = group(table)
  // The short ends of a woven travelling rug follow the roll of the bank.
  const rug = group(still,0,.004,.008)
  rug.rotation.y=-.088
  for(let col=-5;col<=5;col++){
    const x=col*.03
    const stripe=group(rug,x,-.49*x*x,0)
    stripe.rotation.z=-x
    for(let row=-3;row<=3;row++){
      const z=row*.03
      const shade=[0xf1dfae,0xd78c66,0xa8402b][Math.abs(col%2)+Math.abs(row%2)]
      box(stripe,shade,0,-.44*z*z,z,.0302,.005,.0303).rotation.x=z
    }
    for(const sign of [-1,1]){
      box(stripe,0xb14b37,0,-.0003,.095*sign,.03,.002,.006)
      box(stripe,0xf2cf93,0,-.006,.108*sign,.009,.003,.018)
    }
  }
  box(still,0x7d482e,0,.012,-.006,.136,.022,.104)
  for(const [i,tone] of [0xe3ad68,0xf0c080,0xe6b877,0xd7a064].entries()){
    box(still,tone,0,.027,i*.032-.054,.158+.006*Math.cos(i*2),.012,.0313)
  }
  const plate=group(still,0,.033,.031)
  cyl(plate,glaze,0,.002,0,.053,.004,.037)
  cyl(plate,china,0,.004,0,.047,.004,.032)
  for(let i=0;i<2;i++) ball(plate,0xc17b35,(i-.5)*.021,.009,0,.016+i*.007,.01,.021)
  daisies(still,-.149,-.13,-.018)
  daisies(still,.165,.097,-.017)
  fuse(still)
  shadow(table,0,0,.093,.069)
  const service = group(table)
  const steam=[0,1,2].map(()=>ball(service,0xffefd7,0,0,0,.005,.009,.005))
  const pot = group(service)
  ball(pot,glaze,0,0,0,.064,.053,.055)
  cyl(pot,china,0,.023,0,.036,.006,.036)
  ball(pot,honey,0,.031,0,.013,.012,.013)
  cyl(pot,glaze,.034,.008,0,.014,.038,.014).rotation.z = -.93
  hoop(pot,.015,.004,glaze).position.x=-.031
  fuse(pot)
  const trickle=cyl(service,0xf6c776,0,0,0,.004,1,.004)
  const empty=cup(service,false), full=cup(service,true)
  full.name='Tea cup';empty.name='Dry cup';pot.name='Teapot';trickle.name='Pour'
  const pip = mink(world,0xec7120,1.08), milo = mink(world,0xf49735,1.05)
  pip.root.name='Pip';milo.root.name='Milo'
  hit(pip.root,'tea'); hit(milo.root,'tea')
  const reed = anchor(world,-26,-10)
  const stalk=group(reed)
  for(let i=0;i<4;i++){
    const blade = group(stalk,(i-1)*.014,.002,i%2*.011)
    blade.rotation.z=(2-i)*.21
    cyl(blade,stem,0,.041,0,.005,.085,.005)
    ball(blade,0x7a4222,0,.082,0,.015,.036,.015)
    ball(blade,0x8c9734,-.01,.028,0,.011,.078,.01).rotation.z=.34
  }
  fuse(stalk)
  const hollow=anchor(world,-74,-7,53)
  hollow.name='Tea burrow'
  hit(hollow,'tea')
  const roots=group(hollow)
  tunnel(roots)
  const pipEntry=passage(hollow),miloEntry=passage(hollow)
  daisies(roots,-.104,.064,-.007)
  fuse(roots)
  const cloth=group(hollow,.067,.067,.092)
  box(cloth,0xe9bc89,0,0,0,.044,.052,.006)
  box(cloth,0xa7452a,0,-.016,.004,.044,.007,.003)
  cloth.rotation.z=.31
  fuse(cloth)
  const basket=group(pip.root,.048,.062,-.017)
  basket.name='Tea basket'
  cyl(basket,0xc08344,0,0,0,.066,.044,.066)
  hoop(basket,.028,.004,bark).position.y=.016
  ball(basket,0xf3c894,0,.012,0,.068,.018,.065)
  box(basket,0xae5232,0,.021,0,.008,.003,.054)
  fuse(basket)
  // Follow the basket in the table's frame, not the current camera frame.
  const stowPoint=new T.Vector3(),pourTop=new T.Vector3(),pourEnd=new T.Vector3()
  const up=new T.Vector3(0,1,0)
  // Home progress is independent of the chosen sky hour. Crossing the dial cannot rewind a gait.
  const point=new T.Vector3()
  function hand(animal:T.Group,prop:T.Group,x:number,y:number,z:number):[number,number,number]{
    point.set(x,y,z)
    animal.worldToLocal(prop.localToWorld(point))
    return [point.x,point.y,point.z]
  }
  const hostYaw=heading(),guestYaw=heading()
  let route = -1, direction=1
  let laid = false
  let sipClock=0,last=0,stepsP=0,stepsM=0
  let previousP=0,previousM=0
  return (f:Frame)=>{
    const atHome = f.routine(1.72)>=f.dusk+.5 || f.routine(1.72)<f.dawn+65/60
    const awake = f.elapsed('tea')
    const tap = f.age('tea')
    if(route<0) route=atHome?10:0
    if(f.focus!=='turn'){
      direction=atHome?1:-1
      route=Math.max(0,Math.min(10,route+direction*f.dt))
    }
    cloth.visible=route>7.5
    cloth.rotation.z=.31+.23*pulse(tap,0,.28,.3,1)
    service.visible=route<1.57
    basket.visible=route>.05
    basket.scale.setScalar(ease(route,.05,.43))
    const carry=ease(route,1.58,2.1)
    basket.position.set(.048-.066*carry,.062-.022*carry,-.017-.044*Math.sin(carry*pi))
    const bend = pulse(f.crest,1.33,1.58,1.7,2.2)
    stalk.rotation.z=.049*wave(f.t,4.7)+.5*bend
    pip.root.visible=route<8.4
    milo.root.visible=route<9.85
    if(route>=10) { last=awake;return }
    // A competing cue can postpone a fresh pour. Finish an existing reach
    // and let the visible pair answer the reed even during the mill repair.
    const active = route===0&&f.focus!=='turn'&&(
      f.near(14.5,1.95)||f.focus==='tea'||sipClock%38>0&&sipClock%38<16.3)
    const delta=Math.min(f.dt,Math.max(0,awake-last))
    last=awake
    if(active&&!(tap<3.05&&sipClock%38<.44)) sipClock+=delta
    const t = sipClock%38
    const mistake = Math.floor(sipClock/38)%4===0
    const busy=1-ease(route,0,.4)
    const tilt=pulse(t,.44,1.52,2.65,3.55)*busy
    const lift=pulse(t,0,.45,3.5,4.65)*busy
    const sample=mistake?pulse(t,3.8,4.64,5.1,6.1):0
    const pass=pulse(t,6.15,7.88,33,36)
    const distance = Math.sin(pass*pi)*busy
    const drink=pulse(t,8.35,9.78,11.43,12.58)*busy
    const glance = pulse(f.crest,1.46,2.18,2.83,3.72)*(1-drink)
    const surprise = pulse(t,4.62,5.02,5.48,6.12)
    const answer = pulse(t,5.27,5.66,6.03,6.6)
    const share = pulse(t,13.2,13.96,15.4,16.3)
    const thanks = pulse(t,14.01,14.37,14.6,15.2)
    // Only the guest notices. The host never tips a full pot toward a visitor.
    const hostBusy = lift || route || glance || sample || drink || tap<3
    const notice=hostBusy?0:f.linger('tea')*(1-pulse(t,.05,.6,15.44,16.3))
    if(tap<3 && (t<.44||t>3.7) && t<31) laid=true
    if(t>31) laid=false
    const offer=laid ? pulse(tap,.2,.9,1.2,1.58) : 0
    const swap=laid ? ease(tap,1.7,2.96)*(1-ease(t,28,31)):0
    const pack=ease(route,.4,1.6)

    pot.position.set(-.057+.008*lift,.059+.029*lift,-.034)
    pot.rotation.z=-.916*tilt
    pot.rotation.y=.35*pulse(tap,0,.34,1,1.67)*(1-lift)
    for(const [k,puff] of steam.entries()){
      const q = ((f.t+k*.56)%1.68)/1.68
      puff.visible=!lift&&t<24&&route===0
      puff.position.set(-.056+.014*Math.sin(q*5),.09+.046*q,-.034)
      puff.scale.set(.008,.015,.008).multiplyScalar(Math.sin(q*pi))
    }
    full.position.set(-.006+.049*pass,.033+.025*drink,-.034+.009*pass-.012*swap*pass+.013*distance)
    full.rotation.z=-.4*drink
    empty.position.set(.052,.033+.027*Math.max(sample,offer)*busy,.022-.004*offer)
    // Land the last thread of tea in the cup as the spout tips back.
    trickle.visible=t>.94&&t<3.09&&busy>.8
    if(trickle.visible){
      pourTop.set(.049,.0194,0).applyQuaternion(pot.quaternion).add(pot.position)
      pourEnd.copy(full.position);pourEnd.y+=.0218
      trickle.position.lerpVectors(pourEnd,pourTop,.5)
      pourTop.sub(pourEnd)
      trickle.scale.y=pourTop.length()
      trickle.quaternion.setFromUnitVectors(up,pourTop.normalize())
    }
    const walkP=ease(route,1.7,8.4), walkM=ease(route,3.1,9.85)
    const pull=ease(route,1.3,1.9)
    const slide = pulse(pass,0,.36,.71,1)
    const pLon=longitude-6.64+1.23*distance
    // Take the worn trail. Milo skirts the slab on the river side, a pace behind Pip.
    const path=(p:number)=>-17+9*p-4.1*Math.sin(p*pi)
    const facing=(p:number)=>180+Math.atan2(4.1*pi*Math.cos(p*pi)-9,28)*180/pi
    const around=pulse(route,2.03,3.42,5.93,7.44)
    const strideDt=f.focus==='turn'?0:f.dt
    stepsP+=Math.abs(previousP-walkP)*4.1
    stepsM+=Math.abs(previousM-walkM)*6.7
    previousP=walkP;previousM=walkM
    place(pip.root,pLon+(-72-pLon)*walkP,path(walkP)-.73*lift+.54*distance,
      hostYaw((22+7*distance-6*lift)*(1-pull)+(facing(walkP)-(direction<0?180:0))*pull,strideDt),
      .007*(1-pull))
    place(milo.root,longitude+6.6+(-72-longitude-6.6)*walkM-1.11*distance,path(walkM)+8.38*around,
      guestYaw((158-83*glance)*(1-pull)+(facing(walkM)-(direction<0?180:0))*pull-89*pulse(route,1.9,2.31,3.12,3.85)+37*pulse(route,5.86,6.29,6.91,7.53),strideDt),
      .007*(1-pull))
    groundFeet(pip.root,walkP)
    groundFeet(milo.root,walkM)
    const pipCurl=pipEntry(pip.root,(8.4-route)/3.35)
    const miloCurl=miloEntry(milo.root,(9.85-route)/3.35)
    // Lift one piece at a time just over the straw rim, then lower it out
    // of view. Reverse the same path when the table is laid in the morning.
    const mug=ease(route,.24,.71),saucer=ease(route,.72,1.15),kettle=ease(route,1.13,1.57)
    function putAway(prop:T.Group,amount:number){
      prop.visible=amount<1
      if(!amount||!prop.visible)return
      prop.position.lerp(stowPoint,amount)
      prop.position.y+=.053*Math.sin(amount*pi)
    }
    if(service.visible){
      table.worldToLocal(basket.getWorldPosition(stowPoint))
      putAway(full,mug)
      putAway(empty,saucer)
      putAway(pot,kettle)
    }
    // Grip the handle in its rotating frame, then hand the cup across the table.
    const passPaw=hand(pip.root,full,-.019,.011,0)
    const handle=hand(pip.root,pot,-.039,.002,0)
    const pipMix=ease(pass,.03,.35)*(1-ease(pass,.43,.67))*(1-mug)
    const grip:[number,number,number]=[0,0,0]
    for(let i=0;i<3;i++) grip[i]=handle[i]+(passPaw[i]-handle[i])*pipMix
    const take=hand(milo.root,full,.017,.011,0)
    const reach=ease(pass,.34,.65)*(1-ease(mug,.01,.15))
    const accept:[number,number,number]=[.044,.043,.017]
    for(let i=0;i<3;i++) accept[i]+=(take[i]-accept[i])*reach
    const dry=hand(milo.root,empty,.018,.012,0)
    const release=ease(saucer,.02,.22)
    dry[0]+=(.044-dry[0])*release
    dry[1]+=(.045-dry[1])*release
    dry[2]+=(-.017-dry[2])*release
    pip.pose({time:f.t,curl:pipCurl,eyesClosed:pipCurl>.92,lean:.19+.1*lift+.55*slide+.27*pack-.19*answer,
      look:-.26*lift-.31*distance+.19*answer+.08*share,
      turn:-.34*lift-.63*answer-.49*share-.46*slide,sit:(1-pull)*(1-.9*lift),walk:pulse(route,1.6,2,8.2,8.45),
      step:stepsP*tau,reach:pull,
      paw:pull?undefined:[.039,.047,.013],farPaw:pull?undefined:grip})
    milo.pose({time:f.t+.62,curl:miloCurl,eyesClosed:miloCurl>.92,lean:.26+.19*sample+.33*drink-.27*surprise-.26*glance,
      look:-.14-.21*sample+.12*drink+.27*surprise+.38*glance-.28*thanks+.22*notice,
      turn:.37*sample-.26*drink+.43*surprise-.36*offer-.62*glance+.46*share-.46*notice,
      sit:1-pull,walk:pulse(route,2.6,3,9.62,9.91),step:stepsM*tau,
      paw:pull||glance>.05?undefined:accept,
      farPaw:pull||glance>.05?undefined:dry})
  }
}

function meadow(world:T.Group):Update {
  const hollow=anchor(world,37.5,-12)
  hollow.name='Meadow pond'
  hit(hollow,'meadow')
  const still=group(hollow)
  ball(still,0x89995b,0,-.009,0,.329,.024,.219)
  const water=group(hollow)
  ball(water,0x5ca199,0,-.005,0,.284,.022,.175)
  ball(water,0x6db8b5,-.02,-.003,.009,.202,.019,.13)
  fuse(water)
  shinePool(world,water,'pond')
  for(let i=0;i<8;i++){
    const a=1+i*.36
    ball(still,i%2?0x95836b:0xc2aa89,.132*Math.cos(a),.002,.087*Math.sin(a),.024+.013*i%0.021,.028,.028)
  }
  daisies(still,-.128,-.066,-.009)
  daisies(still,.116,.087,-.008)
  fuse(still)
  const ring=hoop(hollow,.063,.003,0xe3f6e8)
  ring.name='Pond ripple'
  ring.rotation.x=pi/2
  ring.position.y=.008
  const tracks=[0,1].map(i=>ball(hollow,0x766140,.12+i*.031,-.009,-.029-i*.021,.017,.007,.012))
  const bank=anchor(world,59,3.8,-67)
  bank.name='Meadow burrow'
  hit(bank,'meadow')
  const mound=group(bank)
  tunnel(mound,true)
  daisies(mound,.029,.041,.138)
  daisies(mound,-.059,.024,.132)
  fuse(mound)
  // Speeds are in ground units per second. Bramble cuts in, while Juniper takes the passing lane.
  const runners=[0xf48326,0xcd5423,0xe39336].map((fur,i)=>{
    const m=mink(world,fur,.82)
    hit(m.root,'meadow')
    m.root.name=['bramble','clover','juniper'][i]
    return {m,entry:passage(bank),angle:.63-i*2.35,step:i,lon:0,lat:0,yaw:heading()}
  })
  // Once, after the first reflection breaks, a cabbage white tries the tip of
  // Clover's nose. Hide it in the oxeye daisies rather than re-running the trick.
  const white=group(hollow)
  const wings=[-1,1].map(side=>{
    const wing=group(white)
    ball(wing,0xffef99,.003,0,.013*side,.028,.007,.029)
    ball(wing,0xfffbdb,-.012,0,.009*side,.014,.006,.02)
    ball(wing,0x522727,.009,.003,.021*side,.006,.003,.007)
    return fuse(wing)
  })
  const nose=new T.Vector3()
  let last=0, center=0, ripple=Infinity, pressing=false, play=0
  const target=new T.Vector3()
  let dawnWalk:number|undefined

  return f=>{
    const time=f.elapsed('meadow')
    const tap=f.age('meadow')
    const invite=f.near(9.5,.76)||tap<3||(play%39>3&&play%39<13)
    const dt=Math.min(f.dt,Math.max(0,time-last))
    last=time
    const resting=f.routine(1.28)>=f.dusk-1/3 || f.routine(1.28)<f.dawn+35/60
    // The den is visible at dawn. Stagger the three exits and finish each lap
    // around the rim instead of drawing a straight chord across the water.
    if(dawnWalk===undefined)dawnWalk=resting?0:8
    if(f.focus!=='turn')dawnWalk=Math.max(0,Math.min(8,dawnWalk+(resting?-1:1)*f.dt))
    if(dawnWalk===8&&invite)play+=dt
    mound.rotation.z=.02*pulse(tap,.1,.48,.6,1)
    const t=play%39
    const surprise=pulse(play,9.21,9.78,10.36,10.98)
    const flutter=pulse(play,10.19,10.33,10.37,10.62)
    const notice=tap<2.1?0:f.linger('meadow')*(1-pulse(t,2.1,3,13,13.7))
    if(f.focus!=='turn')ripple+=f.dt
    for(const [i,mark] of tracks.entries()){
      mark.visible=!resting&&tap>1.3+i*.3&&tap<7
      const a = center+.18*i
      const x=.173*Math.cos(a),z=.113*Math.sin(a)
      mark.position.set(x,-.5*(x*x+z*z),z)
      mark.scale.y=.012*(1-ease(tap,3,7))
    }
    const pace = invite?.103-.046*pulse(t,13,16,30,38):.038
    const stop=Math.max(pulse(t,3.01,4.78,10.95,11.55),pulse(tap,.04,.32,1.35,2.1))
    const contact=Math.max(pulse(t,6.35,8.24,9.3,10.9),pulse(tap,.05,.53,.74,1.32))
    for(const [i,r] of runners.entries()){
      const clover=i===1
      const wait=clover?stop:i===0?pulse(t,8,9.2,10.2,11.45):pulse(t,11,11.22,11.82,12.1)
      // A runner slows down when the preceding tail is directly in its lane.
      const ahead=Math.min(...runners.filter(other=>other!==r).map(other=>((other.angle-r.angle)%tau+tau)%tau))
      const clear=(i===2 && stop>.1)?1:ease(ahead,.72,1.08)
      const speed=(pace+(.006*i)+.053*pulse(t,10.9+i*.6,12.38,14,15))*(1-wait)*clear
      const wide=i===2?Math.max(pulse(t,4.1,6.7,10,12),pulse(tap,0,.62,1.22,2.6)):0
      const cut=clover?.059*stop:i===0?.025*pulse(t,0,1.23,1.5,2.9):0
      const rx=.249+.075*wide-cut+i*.008, rz=.175+.061*wide-cut+i*.008
      const atDoor=i*1.24
      const departure=ease(dawnWalk,atDoor,atDoor+1.42)
      // Bramble takes the southern bend first, leaving the den’s north
      // approach open while Clover crosses from the inner lane.
      const route=ease(dawnWalk,atDoor+(i===0?2.45:1.16),atDoor+5.52)
      r.m.root.visible=departure>0
      if(!r.m.root.visible){r.entry(r.m.root,0);continue}
      const a=r.angle
      if(route<1){
        // The middle runner cuts inside. The last takes the outer shoulder,
        // keeping three distinct lanes all the way to the mouth of the den.
        const lane=[.22,-1.55,-.88][i]
        const arc=Math.atan2(Math.sin(a-lane),Math.cos(a-lane))
        const b=lane+arc*route
        // Restore Clover’s rim radius before taking the inside track. A paw
        // dipped at sunset must not send the return route through the water.
        const offset=[.005,cut-.067,.092][i]*(1-ease(route,.76,1))
        const lon=59+(37.5+(rx+offset)*Math.cos(b)*59-59)*departure
        // Clover uses the north side of the mound while Bramble is crossing
        // the worn patch below. Both meet the same den once the lane is free.
        const lat=1+(-13-(rz+offset)*Math.sin(b)*57.296)*departure
          +(clover?2.3*Math.sin(pi*departure):0)
        const yaw=Math.atan2(-rz*Math.cos(b),-rx*Math.sin(b))*180/pi
        const turn=arc<0?180:0
        const forward=yaw+turn*(1-ease(route,.81,1))
        const lead=forward-360*Math.round((forward-204)/360)
        const steering=204+(lead-204)*ease(departure,.68,1)
        place(r.m.root,lon,lat,r.yaw(steering+(resting?180:0),f.focus==='turn'?0:f.dt))
        groundFeet(r.m.root)
        const curl=r.entry(r.m.root,(dawnWalk-atDoor)/2.75)
        if(r.lon && f.dt>0)r.step+=tau*Math.hypot((lon-r.lon)*.017,(lat-r.lat)*.01745)/(.085*.82)
        r.lon=lon;r.lat=lat
        r.m.pose({time:f.t+i,curl,eyesClosed:curl>.92,walk:1,step:r.step,lean:.45*(1-departure)})
        continue
      }
      r.entry(r.m.root,1)
      r.angle+=dt*speed/Math.hypot(rx*Math.sin(a),rz*Math.cos(a))
      const x=rx*Math.cos(r.angle),z=rz*Math.sin(r.angle)
      const lon=37.5+x*59,lat=-12-z*57.296
      if(r.lon && dt>0) r.step+=tau*Math.hypot((lon-r.lon)*.017,(lat-r.lat)*.01745)/(.085*.82)
      r.lon=lon; r.lat=lat
      const dir = Math.atan2(-rz*Math.cos(a),-rx*Math.sin(a))
      const yaw = dir + wait*(clover? -pi/2 : -.72)
      place(r.m.root,lon,lat,r.yaw(yaw*180/pi,f.focus==='turn'?0:f.dt))
      groundFeet(r.m.root)
      const lean=clover?Math.max(stop*.5,contact)-.35*surprise:0
      // Pin the pad to the actual edge of the puddle. The ring starts at
      // this same spot only after contact, including on an interrupted lap.
      let touch:[number,number,number]|undefined
      if(clover){
        if(contact>.32){
          const x=.127*Math.cos(r.angle),z=.075*Math.sin(r.angle)
          hollow.localToWorld(target.set(x,.011,z))
          r.m.root.worldToLocal(target)
          const blend=ease(contact,.32,.94)
          touch=[.057+(target.x-.057)*blend,.022+(target.y-.022)*blend,.014+(target.z-.014)*blend]
          if(contact>.99&&!pressing){
            ring.position.set(x,.008,z)
            ripple=0
            center=r.angle
          }
        }
        pressing=contact>.99
      }
      r.m.pose({time:f.t+i,walk:(clover?1-stop*.64:1-wait)*clear,step:r.step,lean,look:-.22*wait-.88*lean+(clover?.83*surprise-.58*flutter:0),
        turn:i===2?-.67*pulse(t,7.5,8,8.2,9):-.34*wait+(i===0?-.38*notice:0),reach:clover?contact:0,
        paw:touch})
    }
    ring.visible=ripple<1.53
    ring.scale.setScalar(.04+ease(ripple,0,1.53))
    ring.scale.y*=.63
    white.visible=dawnWalk===8&&play>=8.33&&play<12.82
    if(white.visible){
      // Stay attached to the animated snout for the beat before the sneeze.
      const arriving=ease(play,8.33,9.18)
      const escaping=ease(play,10.29,12.82)
      const settled=arriving-escaping
      const beat=wave(play,settled===1?.41:.175)
      const x=.116-.241*escaping
      const z=.087-.15*escaping
      runners[1].m.head.localToWorld(nose.set(.037,.013,0))
      hollow.worldToLocal(nose)
      white.position.set(x,.023+.094*Math.sin(settled*pi),z).lerp(nose,settled)
      white.position.y+=.022*Math.sin(escaping*tau)
      white.scale.setScalar(pulse(play,8.33,8.65,12.32,12.82))
      white.rotation.y=1.42+.5*Math.sin(escaping*tau)
      wings[0].rotation.x=.74+.57*beat
      wings[1].rotation.x=-wings[0].rotation.x
    }
  }
}

/** The grassy lip is continuous with the slope. A vertical last course
 * leaves a recess for the planks and lets the stone jambs cast a shadow. */
function rootBank(bank:T.Group){
  const turf=new T.BufferGeometry()
  const positions:number[]=[], colors:number[]=[]
  const courses=[
    [-.29,-.084],[-.236,-.014],[-.176,.068],[-.107,.11],[-.047,.139],
    [.018,.149],[.061,.144],[.086,.132],[.092,.124],[.073,.108],[.071,-.034]
  ]
  // Sample the same relief as the public globe at the edge of each course.
  // Sink the outer row into that surface, including the downhill shoulder.
  bank.updateWorldMatrix(true,false)
  const center=new T.Vector3().setFromMatrixPosition(bank.matrixWorld).length()
  const at=new T.Vector3()
  const v=(i:number,j:number)=>{
    const [z,y]=courses[j]
    const shoulder=i<0?.035:.032
    const x=i*shoulder
    const side=ease(Math.abs(i),1,7)
    const wobble=Math.sin(4.1*i+3.3*j)
    const zz=z+.045*side*Math.cos(i*.5)+.004*wobble
    const crest=y+.005*wobble+.006*Math.sin(i+j*.4)
    at.set(x,0,zz).applyMatrix4(bank.matrixWorld).normalize()
    const base=1+elevation(at)
    const skirt=Math.sqrt(base*base-x*x-zz*zz)-center-.016
    const weight=Math.max(side,j===0||j===courses.length-1?1:0)
    return [x,crest*(1-weight)+skirt*weight,zz]
  }
  const grid=courses.map((_,j)=>Array.from({length:15},(_,i)=>v(i-7,j)))
  for(let j=0;j<courses.length-1;j++){
    for(let i=-7;i<7;i++){
      if(j===courses.length-2&&i>=-2&&i<2)continue
      const a=grid[j][i+7],b=grid[j][i+8],c=grid[j+1][i+7],d=grid[j+1][i+8]
      const tone=j<2?0x758844:j<6?0xa4ad52:j<8?0x809143:j===8?0x624b2a:0x493622
      const color=new T.Color(tone).multiplyScalar(.94+.09*Math.sin(i*1.7-j*4.8))
      positions.push(...a,...c,...b,...c,...d,...b)
      for(let k=0;k<6;k++)colors.push(color.r,color.g,color.b)
    }
  }
  turf.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  turf.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  turf.computeVertexNormals()
  bank.add(new T.Mesh(turf,new T.MeshLambertMaterial({vertexColors:true,flatShading:true})))
  // A low line of cut stone, a dark rebate, then moss creeping over the sill.
  for(const side of [-1,1])box(bank,0x493622,.071*side,.041,-.05,.014,.131,.246)
  for(let i=-2;i<=14;i++){
    const a=pi*i/12
    const r=.076+.002*Math.sin(13*i)
    const stone=box(bank,[0xaa8459,0xc0a276,0x94714f,0x987959][(i+4)%4],
      r*Math.cos(a),.056+r*Math.sin(a),.085+.005*Math.cos(i),.023,.019,.045)
    stone.rotation.z=a
  }
  const sill=group(bank,0,-.048,.136)
  for(const sign of [-1,1])box(sill,0x967454,.076*sign,-.013,0,.041,.029,.064)
  box(sill,0xae895c,.072,-.007,.014,.078,.017,.056).rotation.y=-.12
  ball(sill,0x66462c,.075,.001,.012,.062,.007,.038)
  for(const sign of [-1,1]){
    for(let j=0;j<4;j++){
      const x=sign*(.09+.023*j)
      ball(bank,[0x617734,0x788438,0x91a143,0x838f39][j],x,.032-j*.012,.065,.067,.067-j*.008,.068)
    }
    for(let j=0;j<7;j++){
      const a=.27+.14*j
      ball(bank,j%2?0x627633:0x92a448,sign*(.096-.035*j/6),.053+.091*Math.sin(a),.078,
        .032,.032,.042)
    }
  }
  for(const [i,j] of [[-3,4],[-1,3],[2,5],[2,6],[1,6],[-4,6],[-5,4]]){
    const [x,y,z]=v(i,j)
    for(let k=-1;k<=1;k++){
      const blade=box(bank,k===0?0xc0ba51:0x80852d,x+k*.01,y+.007,z,.006,.028,.004)
      blade.rotation.z=-.42*k-.22
    }
  }
  daisies(bank,-.09,.076,.064)
  daisies(bank,.103,.071,.053)
  daisies(bank,-.045,.032,.14)
  // Two worn boards and a lower rung. The rear feet disappear into the grass.
  const seat=group(bank,-.127,.017,.11)
  seat.rotation.y=-.18
  for(const dz of [-.01,.01])box(seat,dz<0?bark:0x965736,0,.007,dz,.085,.011,.018)
  for(const x of [-.029,.029]) box(seat,bark,x,-.016,0,.012,.039,.034)
  box(seat,0x603825,0,-.01,0,.06,.008,.01)
  fuse(bank)
}

/**
 * A short run of grass below the meadow. Use radial elevation for collision,
 * accumulated ground distance for rotation and a fixed step for consistent
 * impacts on a phone. A stopped ball has no animation clock or return target.
 */
export function stitchedBall(){
  const radius=.044, lat=-32, rad=pi/180, dt=1/120
  let lon=40, floor=heightAt(lon,lat), elevation=floor
  let travel=0, speed=0, vertical=0, airborne=false, remainder=0
  let turns=0
  function moving(){return speed!==0||airborne}
  function kick(){
    if(moving())return false
    const direction=lon>34?-1:1
    speed=direction*(.175+.009*Math.sin(turns*1.78))
    vertical=.365+.035*Math.cos(turns*2.39)
    airborne=true
    turns++
    return true
  }
  function advance(seconds:number){
    if(!moving())return
    remainder+=seconds
    while(remainder+1e-10>=dt&&moving()){
      remainder-=dt
      const arc=(1+floor)*Math.cos(lat*rad)*rad
      const dx=speed*dt
      const next=lon+dx/arc
      const ground=heightAt(next,lat)
      const grade=dx===0?0:(ground-floor)/dx
      if(airborne){
        vertical-=1.52*dt
        elevation+=vertical*dt
        if(elevation<=ground) {
          const closing=vertical-speed*grade
          elevation=ground
          speed*=.88
          airborne=closing<-.068
          vertical=airborne?-.43*closing+speed*grade:0
        }
      } else {
        elevation=ground
        // Long grass at the ends arrests the roll. A little retained spin
        // on impact carries the ball across the short turf in between.
        const roughness=ease(next,38,42)+ease(-next,-32,-28)
        const drag=.128+.63*roughness+.74*Math.sign(speed)*grade
        speed=Math.sign(speed)*Math.max(0,Math.abs(speed)-Math.max(.073,drag)*dt)
      }
      travel+=dx
      floor=ground
      lon=next
    }
    if(!moving())remainder=0
  }
  return {kick,advance,moving,get lon(){return lon},lat,radius,
    get rise(){return Math.max(0,elevation-floor)},get spin(){return -travel/radius}}
}

function maple(world:T.Group):Update {
  const hill=anchor(world,68.8,-34,-106)
  hill.name='Maple bank'
  hit(hill,'door')
  rootBank(group(hill))
  shadow(hill,-.121,.109,.052,.025,-.008,.42)
  const door=group(hill,-.061,.056,.097)
  door.name='Maple door'
  const wood=group(door,.061)
  hoop(wood,.062,.006,0x613418)
  for(let i=-3;i<=3;i++) {
    const x=i*.017
    box(wood,i%2?0xa05d2e:0x8c4a24,x,0,0,.016,2*Math.sqrt(.064**2-x*x),.013)
    if(i!==2)box(wood,0x68351b,x-.003,.016*Math.cos(i),.0068,.002,.048,.001)
  }
  for(const y of [-.027,.023]){
    box(wood,0x482d21,-.03,y,.009,.047,.009,.005)
    for(const x of [-.045,-.019])ball(wood,0xd2974d,x,y,.012,.004,.004,.003)
  }
  ball(wood,0xffbb55,.031,.011,.012,.017,.016,.015)
  fuse(wood)
  const knocker=group(door,.092,.008,.016)
  hoop(knocker,.012,.003,honey).position.y=-.011
  const football=group(world)
  hit(football,'ball')
  const roll=stitchedBall()
  football.name='stitched-ball'
  const axle=group(football,0,roll.radius)
  const body=group(axle)
  body.scale.setScalar(1.05)
  body.rotation.x=.44
  ball(body,0xf6d8a7,0,0,0,.084,.084,.084)
  for(const tilt of [-.69,.67])hoop(body,.041,.0015,0xa88053).rotation.y=tilt
  ball(body,0xb74328,0,0,-.039,.044,.036,.009)
  for(let i=-2;i<=2;i++)ball(body,0xb74328,i*.009,.019,-.031,.006,.026,.008).rotation.z=i*.18
  for(let i of [-1,1])ball(body,0x3f2617,i*.008,.005,-.044,.006,.006,.005)
  fuse(body)
  const tuft=group(body,0,.034)
  for(let i=-2;i<=2;i++)ball(tuft,0xbd8634,.004*i,.013,0,.004,.029,.005).rotation.z=i*-.39
  fuse(tuft)
  const contact=shadow(football,0,0,.041,.029)
  contact.name='Ball contact'
  const m=mink(world,0xea7430,1.01)
  hit(m.root,'maple')
  const mapleYaw=heading(),entry=passage(hill,true)
  m.root.name='maple'
  let threshold:number|undefined
  let watch=0, last=0, lastTap=-Infinity, sincePush=Infinity, nudged=false
  let chase=0, walking=0, stepDistance=0
  let lastCall=-Infinity, request=false, visitorKick=false
  let comingBack=false,hasReturned=false
  return f=>{
    const yawDt=f.focus==='turn'?0:f.dt
    const asleep=f.routine(1.15)>=f.dusk+.25||f.routine(1.15)<f.dawn+.75
    if(threshold===undefined)threshold=asleep?0:7
    if(f.focus!=='turn')threshold=Math.max(0,Math.min(7,threshold+(asleep?-1:1)*f.dt))
    const time=f.elapsed('maple')
    const tap=f.age('maple'), knock=f.age('door')
    if(threshold===7&&f.near(8.25,1.22)&&(!f.focus||f.focus==='maple')){
      watch+=Math.min(f.dt,Math.max(0,time-last))
    }
    last=time
    const touchTime=f.t-f.age('ball')
    const tapped=touchTime>lastTap+1e-5
    const canReach=threshold===7&&!roll.moving()&&walking<.15&&47.4-65*chase-roll.lon<=7.65
    if(f.t-tap>lastCall+1e-5){
      lastCall=f.t-tap
      request=canReach
      nudged=true
    }
    if(tapped){
      lastTap=touchTime
      request=false
    }
    if(!canReach||tap>1)request=false
    sincePush+=f.dt
    if(tapped||(request&&tap>=.66)||(!nudged&&watch>=3.28&&canReach)){
      nudged=true
      request=false
      if(roll.kick()){sincePush=0;visitorKick=tapped;comingBack=roll.lon<=34;hasReturned||=comingBack}
    }
    roll.advance(f.dt)
    // The ball stays on its own patch, including when Maple goes through the
    // door. Turning the world never rewinds the kick or teleports the prop.
    place(football,roll.lon,roll.lat)
    axle.position.y=roll.radius+roll.rise
    axle.rotation.z=roll.spin
    contact.material.opacity=.29-.17*ease(roll.rise,0,.051)
    contact.scale.set(.041+.16*roll.rise,.029+.13*roll.rise,1)
    const inspecting=nudged?0:pulse(watch,.2,.85,2.1,2.72)
    const nudge=request?ease(tap,.31,.66):!nudged?ease(watch,2.83,3.28):visitorKick?0:1-ease(sincePush,0,.36)
    const waiting=threshold===7&&!roll.moving()&&tap>2.42&&knock>1.8
    const quiet=waiting?1-inspecting:0
    const answer=request?pulse(tap,0,.13,.21,.34):pulse(tap,.02,.28,.96,1.52)*ease(sincePush,0,.39)
    const notice=Math.max(quiet*f.linger('maple'),answer)
    const listen=quiet*f.linger('door')
    tuft.rotation.z=.36*pulse(sincePush,0,.08,.23,.47)+.19*quiet*f.linger('ball')
    knocker.rotation.x=-.24*listen-1.24*pulse(knock,0,.4,.48,.65)-.26*pulse(knock,.65,.76,.76,.91)
    door.rotation.y=-1.89*pulse(threshold,0,.26,5.51,6.43)
    m.root.visible=threshold>.2
    if(!m.root.visible){entry(m.root,0);return}
    // Give Maple a beat to notice the kick. Two short steps follow with a
    // separate speed limit, so her paws never tow the ball or ride its bounce.
    const distance=ease(40-roll.lon,1.5,9.5)
    if(threshold===7&&sincePush>(comingBack?.11:.32)&&f.focus!=='turn'){
      const change=(comingBack?-.024:.052*distance)-chase
      const stride=Math.sign(change)*Math.min(Math.abs(change),f.dt*(comingBack?.143:.058))
      chase+=stride
      stepDistance+=Math.abs(stride)
      const gait=ease(Math.abs(change),0,.014)
      walking+=(gait-walking)*(1-Math.exp(-11*f.dt))
    }
    // A kick can finish while the dial is held. Leave a full muzzle's
    // clearance for a returning ball, even if Maple missed the start.
    const station=Math.max(47.4-65*chase,roll.lon+(hasReturned?9.8:7.4))
    if(threshold<7){
      const emerge=ease(threshold,.65,2.11)
      const traveling=ease(threshold,1.97,6.72)
      place(m.root,68.8-8.91*emerge+(station-59.89)*traveling,-34+2.36*emerge-.36*traveling,
        mapleYaw(164+16*emerge-180*(asleep?1-ease(traveling,.35,.64):0),yawDt))
      const curl=entry(m.root,(threshold-.2)/5.25)
      m.pose({time:f.t,curl,eyesClosed:curl>.92,walk:pulse(threshold,.21,.55,6.35,6.91),lean:pulse(threshold,1.47,1.84,2,2.4),
        reach:.3,step:(asleep?-1:1)*tau*(1.12*emerge+1.79*traveling)})
      return
    }
    entry(m.root,1)
    // The lean already meets the leather. Keep the seated hips planted.
    place(m.root,station,-32,mapleYaw(180+12*(1-walking),yawDt))
    const extraRise=heightAt(station+8,-31)-heightAt(station,-32)-.012
    m.root.rotateZ(-.22*ease(extraRise,0,.038))
    const inspect=Math.max(inspecting,nudge)
    m.pose({time:f.t,walk:walking,step:stepDistance*tau/(.085*1.01),sit:1-walking,
      look:-.24-.48*inspect+.27*notice+.14*listen+.31*distance+roll.rise*3,
      lean:.25+.75*inspect,turn:.31*pulse(knock,.15,.46,.78,1.48)-.32*notice-.14*listen-.2*(1-walking),reach:.5+.45*inspect})
  }
}

function elder(world:T.Group):Update {
  const ledge=anchor(world,82.5,38)
  hit(ledge,'elder')
  const still=group(ledge)
  ball(still,0xc3a17e,-.005,-.033,0,.395,.108,.248)
  ball(still,0x92836d,-.115,-.032,-.064,.231,.127,.225)
  ball(still,0xd7b67a,.044,.019,.017,.155,.014,.088)
  // Low asymmetrical fork keeps a pocket of sky above the seated profile.
  const tree=group(still,-.137,0,-.055)
  const crown=windsweptTree(tree,0,1)
  crown.rotation.y=pi+.29
  crown.scale.setScalar(1.18)
  ball(tree,0x452a17,0,.034,.021,.062,.063,.029)
  for(let i=0;i<5;i++){
    const angle=i*2.39
    ball(tree,0x7c913f,.037*Math.cos(angle),.019,.042*Math.sin(angle),.066,.022,.045)
  }
  fuse(still)
  const ash=mink(ledge,0xe38940)
  ash.root.name='ash'
  const ashYaw=heading()
  let arrival:number|undefined
  const leaf=group(ledge)
  leaf.name='ash-leaf'
  const rootThreshold=new T.Vector3(-.128,.041,.025)
  const hand=new T.Vector3(),home=new T.Vector3(.056,.026,.015)
  const seated=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),-22*pi/180)
  let lastCall=-Infinity,tossedAt=-Infinity,queued=false,catches=0
  ball(leaf,0xffbb27,0,0,0,.051,.011,.029)
  box(leaf,0x9c4617,.014,.006,0,.047,.003,.003)
  fuse(leaf)
  return f=>{
    const yawDt=f.focus==='turn'?0:f.dt
    const asleep=f.routine(1.58)>=f.dusk-.75||f.routine(1.58)<5
    if(arrival===undefined)arrival=asleep?0:4
    if(f.focus!=='turn')arrival=Math.max(0,Math.min(4,arrival+(asleep?-1:1)*f.dt))
    const t=f.elapsed('elder')
    const tap=f.age('elder')
    const fall=ease(t,5.14,8.41)
    // A second touch can request another throw without cutting short a
    // catch already in progress. Never launch from an empty seat at night.
    const stamp=f.t-tap
    if(stamp>lastCall+1e-5){
      lastCall=stamp
      queued=arrival===4
    }
    if(arrival<4)queued=false
    if(queued&&f.t-tossedAt>=1.95){
      tossedAt=f.t
      catches++
      queued=false
    }
    const age=f.t-tossedAt,again=catches>1
    const windup=again?pulse(age,0,.14,.15,.3):0
    const flick=again?pulse(age,.14,.32,.35,.72):0
    const follow=pulse(age,.04,.48,.78,1.34)
    const catchIt=pulse(age,.88,1.23,1.31,1.72)
    const think=pulse(age,1.23,1.51,1.62,1.94)
    const paw:[number,number,number]=[
      .041+.013*flick+.019*catchIt-.006*windup,
      .041+.033*flick+.015*catchIt-.008*windup,
      .034+.007*catchIt,
    ]
    hand.set(paw[0]+.003,paw[1]+.011,paw[2]).applyQuaternion(seated).add(home)
    const flight=Number.isFinite(age)?Math.max(0,Math.min(1,(age-(again?.3:.06))/(again?1.01:1.25))):0
    const arc=4*flight*(1-flight)
    const held=again?1:ease(flight)
    const drop=Math.max(fall,held)
    // The first gust lifts the leaf from its current branch or tail.
    // Later throws start and finish in the paw. A twist shows the underside.
    leaf.position.set(-.013-.029*fall+Math.sin(fall*tau)*.046,.207-.151*fall,-.047+.023*fall)
    leaf.position.lerp(hand,held)
    leaf.position.x+=arc*((again?.072:.022)+.026*Math.sin(tau*flight))
    leaf.position.y+=arc*(again?.147:.118)
    leaf.position.z+=arc*(catches%2?.074:.039)
    const tilt=.5+tau*fall+.58*wave(fall,1.2)
    leaf.rotation.set(-.32+.81*arc,.3+pi*drop,
      tilt+(.08-tilt)*held+tau*ease(flight)+arc*.48+.26*flick-.23*think)
    // A fallen leaf follows Ash to the roots from its actual position, whether
    // caught by a paw or balanced on the tail when the dial crossed dawn.
    const tuck=(1-ease(arrival,0,3.85))*drop
    leaf.position.lerp(rootThreshold,tuck)
    leaf.rotation.z+=tuck*pulse(tap,.08,.56,.64,1.38)*1.6
    if(arrival<4){
      const step=ease(arrival,.7,3.54)
      const curl=1-ease(arrival,.05,.97)
      const stretch=pulse(arrival,.32,.94,2.77,3.85)
      ash.root.position.set(-.102+.158*step,.026,.015+.02*Math.sin(pi*step))
      ash.root.rotation.y=ashYaw(asleep?158-180*curl:-22,yawDt)*pi/180
      ash.pose({time:f.t,curl,eyesClosed:curl>.88,walk:stretch,step:step*tau*1.94*(asleep?-1:1),sit:1-stretch,lean:.17,look:-.09})
      return
    }
    ash.root.position.copy(home)
    ash.root.rotation.y=ashYaw(-22,yawDt)*pi/180
    const listen=pulse(t,8.63,9.1,9.54,10.43)
    const breathe=wave(f.t,6.4)
    const attention=(1-pulse(t,4.7,5.1,10.5,11.1))*f.linger('elder')*(1-think)
    ash.pose({eyesClosed:age>2.25,sit:1,lean:.17+.26*think+.046*breathe+.16*windup,
      reach:.24,look:-.09-.32*think+.038*breathe+.092*attention+.96*follow-.23*windup,
      turn:-.17*listen-.18*attention-.32*follow,time:f.t*.47,paw,farPaw:[.033,.041+.011*flick,-.006]})
  }
}

export function buildDay(world:T.Group):Update {
  const scenes=[tea(world),meadow(world),maple(world),elder(world)]
  return frame=>{for(const update of scenes) update(frame)}
}
