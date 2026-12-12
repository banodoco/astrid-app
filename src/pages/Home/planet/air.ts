import * as T from 'three'
import {anchor,ball,box,cyl,ease,fuse,group,hit,place,shadow,type Update} from './kit'
import {mink} from './rig'
import {direction,heightAt} from './relief'

const pi=Math.PI,sin=Math.sin
function library(world:T.Group){
  const home=group(world)
  hit(home,'library')
  const cabin=group(home)
  hit(cabin,'library')
  const oak=0x613629,copper=0xc55f30,ivory=0xffd49a
  cabin.name='Library cabin'
  // Hollow walls and a clear, level threshold. The porch is deep enough
  // to turn from the lectern without sweeping the tail through the eaves.
  box(cabin,oak,-.029,.0085,.039,.246,.019,.234)
  box(cabin,0x32706a,0,.056,-.073,.117,.081,.008)
  box(cabin,0x32706a,0,.092,.04,.117,.01,.008)
  for(const x of [-1,1]){
    box(cabin,0x32706a,.055*x,.056,-.016,.008,.081,.112)
    box(cabin,0x32706a,.047*x,.056,.04,.024,.081,.008)
    box(cabin,copper,x*.048,.1,-.013,.088,.012,.143).rotateZ(-x*.52)
    for(let i=0;i<5;i++)box(cabin,0xb0492d,x*.048,.105,i*.028-.07,.084,.005,.006).rotateZ(-x*.52)
    for(const z of [-.074,.042])box(cabin,ivory,x*.055,.054,z,.008,.077,.007)
    box(cabin,oak,x*.036,.052,.044,.005,.07,.009)
  }
  box(cabin,ivory,0,.086,.045,.077,.005,.009)
  box(cabin,ivory,.062,.047,.15,.043,.005,.006)
  for(const x of [.045,.081])box(cabin,oak,x,.032,.15,.004,.03,.004)
  box(cabin,0x905439,0,.113,-.013,.067,.05,.13).rotateZ(pi/4)
  box(cabin,oak,-.04,.126,.019,.02,.065,.022)
  fuse(cabin)
  const shutter=group(cabin,0,.084,.043)
  box(shutter,0x9a4933,0,-.033,0,.066,.066,.004)
  for(let i=1;i<=5;i++)box(shutter,oak,0,-.011*i,.002,.064,.002,.002)
  fuse(shutter)
  const windows=group(cabin)
  for(const z of [-.078,.047])for(const x of [-.045,.045]){
    const pane=box(windows,0xffd082,x,.06,z,.012,.032,.005)
    pane.material.emissive.set(0xff9a26)
  }
  const balloons=group(home)
  hit(balloons,'balloons')
  const colors=[0xdb4147,0xf29835,0x3c939b,0xecc156,0xd46667,0x5d84ab,0xeb9967]
  const bunch=Array.from({length:14},(_,i)=>{
    const a=2.4*i,r=Math.sqrt(i/14)*.098,x=r*Math.cos(a),z=r*sin(a)
    const y=.38-.085*i/14
    const stem=group(balloons,x*.25,.072,z*.25)
    const l=new T.Vector3(x*.75,y-.072,z*.75)
    const cord=cyl(stem,0xd8b988,l.x/2,l.y/2,l.z/2,.0027,l.length(),.0027)
    cord.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),l.normalize())
    ball(stem,colors[i%7],x*.75,y-.072,z*.75,.069,.086,.069)
    fuse(stem)
    return stem
  })
  const pad=anchor(world,-90,2)
  const base=anchor(world,-113,1)
  for(const p of [pad,base]){
    // Weathered boards grow shorter toward the mooring post. Let the
    // grassy bank show through at the corners when the house is away.
    for(let i=-4;i<=4;i++){
      const cut=Math.max(0,Math.abs(i)-2)
      const length=.245-.014*cut*cut+.007*Math.sin(i*3.4)
      box(p,i%2?0x876344:0x997853,i*.032-.02,.003,.022+.005*Math.cos(i*2),.03,.009,length)
    }
    cyl(p,oak,.121,.045,-.07,.006,.09,.006)
    fuse(p)
    hit(p,'library')
  }
  const flag=box(pad,0xd6411e,.137,.078,-.07,.033,.021,.006)
  // Only one book and one envelope. They travel on the same porch.
  const lectern=group(home,-.114,.018,-.012)
  hit(lectern,'library')
  box(lectern,oak,0,-.008,0,.078,.018,.116)
  box(lectern,0x346052,0,.029,-.007,.068,.015,.05)
  for(const sign of [-1,1]){
    box(lectern,ivory,.015*sign,.039,-.007,.031,.004,.046).rotateZ(.17*sign)
    for(let i=0;i<3;i++)box(lectern,0x947055,.017*sign,.041,-.02+i*.01,.019,.002,.003)
  }
  fuse(lectern)
  const leaf=box(lectern,0xe8c98d,.015,.043,-.007,.031,.002,.044)
  const librarian=mink(home,0xb56939,.51)
  librarian.root.position.set(-.098,.023,.064)
  librarian.root.rotation.y=1.63
  hit(librarian.root,'library')
  const mail=box(home,0xffedc4,-.124,.077,-.015,.043,.005,.034)
  const tray=group(base,-.171,.022,.005)
  for(let i=0;i<3;i++)box(tray,oak,-.022*i,.006*i,0,.025,.02,.065)
  box(tray,0xc68a44,-.027,.023,0,.065,.01,.054)
  fuse(tray)
  hit(tray,'library')
  const lantern=ball(base,0xffeb9f,.121,.082,-.07,.024,.027,.024)
  const shade=group(world)
  const umbra=shadow(shade,0,0,.09,.062,.007)
  home.scale.setScalar(1)
  return {home,shutter,bunch,shade,umbra,flag,balloons,windows,mail,leaf,librarian,lantern,base}
}
export function buildAir(world:T.Group):Update {
  const {home,shutter,bunch,shade,umbra,flag,balloons,windows,mail,leaf,librarian,lantern,base}=library(world)
  const plane=group(world)
  hit(plane,'plane')
  ball(plane,0xc8482e,0,0,0,.159,.044,.047)
  for(const y of [.035,-.021]){
    box(plane,0xe7be79,.006,y,0,.055,.009,.205)
    for(const side of [-1,1]){
      box(plane,0xc8482e,.006,y,side*.084,.056,.01,.009)
      ball(plane,0xe7be79,.006,y,side*.1,.055,.009,.023)
    }
  }
  for(const z of [-.072,.072]){
    for(const sign of [-1,1])cyl(plane,0x704131,.004+sign*.012,.006,z,.004,.057,.004).rotateZ(-sign*.23)
  }
  cyl(plane,0x66392b,.067,0,0,.033,.014,.033).rotateZ(pi/2)
  ball(plane,0xefaf44,.084,0,0,.02,.018,.018)
  box(plane,0xc24828,-.066,.018,0,.035,.038,.007).rotateZ(.33)
  box(plane,0xf1d095,-.065,.01,0,.038,.006,.075)
  // A pair of skids meets the same two runners at both ends of a circuit.
  const rack=anchor(world,58,27,90,.047)
  for(const z of [-.028,.028]){
    box(plane,0x56352a,0,-.045,z,.104,.007,.008)
    for(const x of [-.027,.027])box(plane,0xb06e38,x,-.035,z,.006,.02,.006)
    box(rack,0x945f39,0,.005,z,.242,.024,.016)
    for(const x of [-.105,0,.105])box(rack,0x724830,x,-.038,z,.012,.092,.016)
  }
  for(const x of [-.104,-.052,0,.052,.104])box(rack,0x71442b,x,-.003,0,.013,.01,.102)
  fuse(rack)
  hit(rack,'plane')
  fuse(plane)
  plane.name='fabric flyer'
  const prop=box(plane,0x684128,.078,0,0,.007,.084,.013)
  // One continuous circuit, parameterized by distance. The first and last
  // points lie on the same meridian for a straight run along the rails.
  const path=new T.CatmullRomCurve3([
    [58,27],[58,31],[56,35],[48,37],[30,36],[14,33],[7,26],[10,19],
    [23,15],[41,14],[52,15],[57,18],[58,22]
  ].map(([lon,lat])=>direction(lon,lat)),true)
  path.arcLengthDivisions=512
  const length=path.getLength(),dock=direction(58,27),rail=1+heightAt(58,27)+.1125
  const up=new T.Vector3(),forward=new T.Vector3(),wing=new T.Vector3()
  const lead=new T.Vector3(),trail=new T.Vector3(),axes=new T.Matrix4()
  const spool=anchor(world,51,23)
  hit(spool,'plane')
  for(const y of [.005,.04])cyl(spool,0x935135,0,y,0,.058,.007,.058)
  cyl(spool,0xc42e29,0,.022,0,.042,.034,.042)
  box(spool,0xc52c24,.065,.006,0,.109,.003,.003)
  fuse(spool)
  const flock=group(world);hit(flock,'courier')
  const courier=mink(flock,0xb85d24,.58)
  const birds=Array.from({length:7},(_,i)=>{
    const g=group(flock,.12-.033*i,.096-.015*(i%2),(i%2?1:-1)*.03*i)
    ball(g,0xfbead0,0,0,0,.052,.022,.018)
    ball(g,0x453731,.022,.005,0,.021,.017,.016)
    return [-1,1].map(s=>ball(g,0xfdf1d9,0,0,.024*s,.022,.009,.059))
  })
  const cords=[-1,1].map(x=>cyl(flock,0xb08259,x*.039,.048,0,.003,.106,.003).rotateZ(-x*.5))
  // One sling with seven birds. The feet rest on the rail, behind the
  // sling, whenever the birds have folded their wings.
  for(const [lon,lat] of [[94,31],[128,-4]]){
    const perch=anchor(world,lon,lat)
    for(const x of [-.082,.082])cyl(perch,0x8c572e,x,.023,-.053,.009,.094,.009)
    box(perch,0xaa733e,0,.068,-.053,.208,.009,.01)
    box(perch,0xb1885a,0,.002,0,.103,.015,.069)
    fuse(perch)
    hit(perch,'courier')
  }
  box(flock,0x47787c,0,-.006,0,.083,.012,.042)
  flock.name='mail sling'
  courier.root.name='Reed'
  const moth=group(world);hit(moth,'moth')
  const wings=[-1,1].map(s=>{
    const a=group(moth)
    ball(a,0xc8f3c1,.029*s,0,0,.068,.011,.047)
    ball(a,0xfcf1b1,.024*s,.006,.006,.014,.006,.016)
    box(a,0xa7dda9,.022*s,0,.041,.009,.008,.066).rotateY(-s*.23)
    fuse(a);return a
  })
  const note=group(world)
  box(note,0xffeaaa,0,0,0,.046,.006,.035)
  ball(note,0x9b3632,0,.005,0,.01,.008,.01)
  fuse(note)
  note.name='folded letter'
  let posted=false,folded=false,seedDown=false,atRose=false,propAngle=0
  const delivery=anchor(world,130,-17,-18,.025)
  const carried=new T.Vector3(),released=new T.Vector3()
  const slingAngle=new T.Quaternion(),releaseAngle=new T.Quaternion()
  let falling=false,wind=0,tug=0,twitch=0
  const seed=group(world);hit(seed,'samara')
  ball(seed,0xd4824e,0,0,0,.036,.036,.036)
  for(const s of [-1,1])ball(seed,0xe6b850,.026*s,.019,0,.073,.017,.028).rotateZ(.49*s)
  fuse(seed)
  seed.name='winged seed'
  const moss=anchor(world,-96,22)
  ball(moss,0x77873d,0,0,0,.121,.023,.079)
  for(let i=0;i<5;i++)box(moss,0x9fab4c,.04-.02*i,.009,-.022,.008,.035,.004).rotateZ(.37+i*.08)
  fuse(moss)
  // A high flyer can still silhouette against the sky well behind the
  // horizon. Let the depth buffer, not its ground anchor, occlude it.
  for(const node of [home,plane,flock,moth,note,seed])node.userData.airborne=true
  let flight='',age=0,last=-Infinity,loss=0,landed=false
  const queue=new Set<string>()
  const tapTimes=new Map<string,number>()
  const lastPass=new Map<string,number>()
  let lastHour=-1,rest=0,libraryTime=0,mooredAt=-1,delivered=false,firstDrop=-1,secondDrop=-1
  let bedtime=-1,foldTime=0,gait=0,walked=0
  librarian.root.name='Lark'
  const target=new T.Vector3()
  return f=>{
    const h=f.hour
    if(lastHour===-1){
      landed=h>=22.5||h<7.5
      delivered=landed
    }
    const turn=Math.abs(lastHour-h)
    if(lastHour>=0&&Math.min(turn,24-turn)>.004)rest=0
    rest+=f.dt
    lastHour=h
    // A tap on any part of a craft or either dock reserves the next
    // departure. Repeated taps during its flight belong to that performance.
    const tapped=(id:string)=>{
      const stamp=f.t-f.age(id)
      if(stamp<=(tapTimes.get(id)??-Infinity)+.0001)return false
      tapTimes.set(id,stamp)
      return true
    }
    const balloonTap=tapped('balloons')
    const houseTap=tapped('library')||balloonTap
    const inTransit=flight==='balloons'||flight==='return'
    if(houseTap&&!inTransit)queue.add('balloons')
    for(const id of ['plane','courier','samara']){
      if(tapped(id)&&flight!==id&&!(id==='samara'&&seedDown))queue.add(id)
    }
    // Only spontaneous departures wait for the viewer to settle. The
    // plane's ridge is in view even as the mill is doing its morning work.
    const byLibrary=h>=17&&h<22.5
    if(byLibrary&&rest>.4&&!landed)libraryTime+=f.dt
    const morningReturn=landed&&h>=7.5&&h<8.5
    const next=morningReturn||(byLibrary&&!landed)?'balloons':
      h>=8.5&&h<13?'plane':h>=5&&h<8.5?'courier':
      h>=2&&h<5&&!folded?'moth':h>=16&&h<17&&!seedDown?'samara':''
    const request=queue.values().next().value
    const delay=next==='balloons'?4.1:next==='plane'?2.8:3.4
    // One scheduled demonstration per visit. Once parked the spool and rack
    // remain available for an explicit encore.
    const pause=next==='courier'?65:49
    const auto=next&&!(next==='plane'&&lastPass.has(next))&&rest>=delay&&(!f.focus||f.focus==='mill'||f.focus==='home')&&
      f.t-last>=9&&f.t-(lastPass.get(next)??-Infinity)>pause
    const route=request||(auto?next:'')
    const unloading=landed&&!delivered&&f.t-mooredAt<2.55
    if(!flight&&route&&f.t-last>=.4&&!(route==='balloons'&&unloading)){
      queue.delete(route)
      flight=route==='balloons'&&landed?'return':route
      age=0
      lastPass.set(route,f.t)
      if(flight==='return'){landed=false;delivered=true;firstDrop=secondDrop=-1}
      if(flight==='balloons')libraryTime=Math.max(libraryTime,4)
    }
    const packed=libraryTime>=4
    const awake=h>=7.5&&h<22.5
    const knock=Math.min(f.age('library'),f.age('balloons'))
    const attention=sin(pi*ease(knock,0,1.9))
    const pageTurn=sin(pi*ease(libraryTime,2.1,3.1))+.68*attention
    leaf.rotation.z=pageTurn*1.6
    leaf.position.y=.043+.014*pageTurn
    // Stay on the porch until the house docks. Walk inside along the boards.
    const working=awake||flight==='balloons'||flight==='return'
    // Finish a committed crossing before turning around. The narrow
    // doorway is never used as a turning circle when the dial reverses.
    const porchTime=3.35
    if(bedtime<0)bedtime=working?0:porchTime
    else if(rest>.4){
      if(bedtime<porchTime&&(bedtime>0||!working))bedtime=Math.min(porchTime,bedtime+f.dt)
      else if(bedtime>=porchTime&&(bedtime>porchTime||working)){
        bedtime+=f.dt
        if(bedtime>=2*porchTime)bedtime=0
      }
    }
    const leaving=bedtime>porchTime
    const routeTime=leaving?2*porchTime-bedtime:bedtime
    const rise=ease(routeTime,.05,.48),cross=ease(routeTime,.43,1.58)
    const enter=ease(routeTime,1.72,2.88),corner=ease(routeTime,1.41,1.86)
    const nest=ease(routeTime,2.53,3.04)
    shutter.scale.y=1-.999*ease(routeTime,1.04,1.55)*(1-ease(routeTime,3.04,3.32))
    librarian.root.visible=routeTime<3.33
    librarian.root.position.set(-.113*(1-cross),.019+.004*nest,.067+.054*ease(cross,0,.72)-.133*enter)
    const facing=leaving?pi+.5*pi*corner:.5*pi*corner
    librarian.root.rotation.y=1.63*(1-rise)+facing*rise
    const distance=cross*.125+enter*.133
    gait+=Math.abs(distance-walked)*2*pi/(.51*.085)
    walked=distance
    librarian.pose({time:f.t,sit:1-rise,lean:(.29+.6*pageTurn)*(1-rise),
      turn:attention*.74*(1-rise),reach:(.42+.53*pageTurn)*(1-rise),look:-.3+.5*attention,
      walk:ease(routeTime,.25,.6)*(1-nest),step:gait,curl:nest})
    // A turn changes the viewpoint. A launched flyer still finishes its route.
    const returningHome=flight==='return'
    const duration=flight==='balloons'||returningHome?14:flight==='moth'?7:flight==='plane'?12:9
    if(flight)age+=f.dt
    const soar=flight==='balloons'||returningHome
    const eased=ease(age,0,duration)
    // Taper the last length of cable and the final glide to zero speed.
    // The two craft keep their quick response at takeoff.
    const phase=Math.min(1,age/duration)
    const brake=ease(phase,.78,1)
    const glide=phase+(1-phase)*brake
    const u=(soar||flight==='plane')?.65*eased+.35*glide:eased
    if(balloonTap&&inTransit&&loss<2&&age<duration){
      loss++
      if(loss===1)firstDrop=age
      else secondDrop=age
    }
    // The lines pull taut first. The load follows, catches a long thermal,
    // then sinks onto the boards with no further swing of the floor.
    const passage=soar?phase:0
    const taut=ease(passage,0,.105)*(1-ease(passage,.92,1))
    const loft=ease(passage,.015,.27)*(1-ease(passage,.73,1))
    const crossing=ease(passage,.01,1)
    const progress=landed?1:returningHome?1-crossing:crossing
    const thermal=sin(pi*crossing)**2
    const dip=(loss>=1?.032*ease(age-firstDrop,0,.8):0)+(loss>=2?.028*ease(age-secondDrop,0,.8):0)
    const lift=(.425+.062*thermal-dip)*loft
    // Keep moving toward the far mooring as the radius grows. A constant
    // angular speed would carry the cabin beyond its berth in projection.
    const lon=-90-23*progress/(1+lift)
    const lat=2-progress+18.55*loft+4*thermal
    const pull=(returningHome?-1:1)*(1-2*crossing)
    place(home,lon,lat,9-14*thermal,.008+lift-heightAt(lon,lat))
    home.rotateX(-.32*loft)
    home.rotateZ(.09*loft*pull)
    place(shade,lon,lat)
    shade.scale.setScalar(1+.55*loft)
    umbra.material.opacity=.26-.18*loft
    const waiting=landed?f.t-mooredAt:0
    const handoff=landed?ease(waiting,.6,2.45):0
    if(landed&&waiting>3.1)delivered=true
    flag.position.y=.033+.048*(delivered?0:ease(libraryTime,2,4))
    flag.rotation.z=.1*sin(f.t*2.7)+.42*attention
    lantern.material.emissive.setHex(0xff9d37).multiplyScalar(landed?1.2:.17)
    mail.position.set(-.124,.077+.033*attention,-.015)
    if(landed){
      target.set(-.196,.048,.005)
      base.localToWorld(target);home.worldToLocal(target)
      mail.position.lerp(target,handoff)
      mail.position.y+=.043*sin(pi*handoff)
    }
    mail.visible=(packed||landed)&&!delivered
    mail.rotation.y=.19*attention
    windows.children.forEach(o=>{if(o instanceof T.Mesh)o.material.emissiveIntensity=(awake?.7:.06)+.32*attention+.7*sin(pi*handoff)})
    // Pivot at the knot, so the load can hang behind the lifting cluster.
    // Once moored only the individual strings stir in the breeze.
    balloons.rotation.x=-.58*taut
    balloons.rotation.z=-.66+taut*(.54+.15*pull)+.065*attention
    balloons.position.set(0,-.072,0).applyQuaternion(balloons.quaternion)
    balloons.position.y+=.072
    bunch.forEach((g,i)=>{
      g.visible=i>=loss
      g.rotation.x=.034*sin(f.t*.83+i*1.61)
      g.rotation.z=.027*sin(f.t*1.04+i*2.39)
    })
    windows.scale.x=1-.46*attention
    if(folded) {
      // Hold on the rose through a turn, then slip beneath the petals.
      if(rest>.4)foldTime=Math.min(1.34,foldTime+f.dt*Number(h<2||h>=5||!!flight))
      if(foldTime>=1.34){folded=false;foldTime=0}
    }
    // Build revs before moving. Integrate the speed ramps so the skids
    // accelerate along the wood, and run out the last inches after contact.
    const flying=flight==='plane'
    const taxi=flying?Math.max(0,age-.26):0
    const flightTime=11.74,accel=1.38,braking=1.82
    const speed=length/(flightTime-(accel+braking)/2)
    const remaining=Math.max(0,flightTime-taxi)
    const travelled=taxi<accel?speed*taxi*taxi/(2*accel):
      remaining<braking?length-speed*remaining*remaining/(2*braking):speed*(taxi-accel/2)
    const progressAir=travelled/length
    path.getPointAt(progressAir,up).normalize()
    path.getTangentAt(progressAir,forward).projectOnPlane(up).normalize()
    // Look ahead through the turns. The signed change of course rolls the
    // wings into the bend; taps only give the propeller a burst of speed.
    path.getTangentAt(Math.min(1,progressAir+.032),lead)
    path.getTangentAt(Math.max(0,progressAir-.032),trail)
    wing.crossVectors(forward,up).normalize()
    const bank=Math.atan(wing.dot(lead.sub(trail))*.74)
    const departure=ease(travelled,.055,.325),approach=ease(length-travelled,.06,.37)
    const climb=departure*approach
    const runway=rail/Math.max(.94,dock.dot(up))
    const height=runway+(1.337-runway)*climb
    plane.position.copy(up).multiplyScalar(height)
    plane.quaternion.setFromRotationMatrix(axes.makeBasis(forward,up,wing))
    const pitch=.33*sin(pi*departure)-.23*sin(pi*approach)
    plane.rotateZ(pitch+(1-climb)*Math.asin(forward.dot(dock)))
    plane.rotateX(bank*climb)
    const motor=flying?ease(age,0,.55)*(1-ease(age,10.6,12)):0
    wind+=(sin(pi*ease(f.age('plane'),0,2.4))-wind)*(1-Math.exp(-11*f.dt))
    propAngle+=f.dt*(19*motor+4*wind)
    prop.rotation.x=propAngle

    // Travel alternates between real perches. Leave the letter by the rose
    // and let the next flight carry the empty sling home.
    const mailFlight=flight==='courier',leg=mailFlight?(atRose?1-u:u):Number(atRose)
    const span=sin(pi*leg),spread=ease(span,0,.30)
    const postalLon=94+34*leg,postalLat=31+17*span-35*leg
    const ground=heightAt(94,31)*(1-leg)+heightAt(128,-4)*leg
    place(flock,postalLon,postalLat,0,.021+ground-heightAt(postalLon,postalLat)+.25*span+.094*spread)
    tug+=(sin(pi*ease(f.age('courier'),0,2.1))-tug)*(1-Math.exp(-11*f.dt))
    flock.rotateZ(tug*.25*spread)
    flock.rotateY(-.29*tug*spread)
    courier.pose({time:f.t,sit:1,look:.02+.25*spread+.28*tug,reach:.23+.77*spread,
      turn:-.24*tug,eyesClosed:!mailFlight&&(h>=23||h<4.75)})
    birds.forEach(([l,r],i)=>{
      const flightWing=sin(f.t*8-i*.66)
      const g=l.parent!
      const approach=.82+.18*spread
      g.position.set((.081-.027*i)*(1-spread)+(.12-.033*i)*spread,
        .063+(.033-.015*(i%2))*spread+.008*tug*(1-spread),
        -.053*(1-spread)+(i%2?1:-1)*.03*i*spread)
      const pitch=Math.atan2(17*pi*Math.cos(pi*leg)-35,34*Math.cos(postalLat*pi/180))
      g.rotation.y=-pi/2+(pitch+pi/2-(atRose?pi:0))*spread
      l.rotation.x=-1.24*(1-spread)+flightWing*spread
      r.rotation.x=-l.rotation.x
      l.position.z=-.01-.014*spread;r.position.z=-l.position.z
      l.scale.z=r.scale.z=.034*approach+.025*spread
    })
    for(const cord of cords){
      cord.position.y=.028+.02*spread
      cord.scale.y=.063+.043*spread
    }
    if(!posted){
      carried.set(0,.021,.022).applyQuaternion(flock.quaternion).add(flock.position)
      slingAngle.copy(flock.quaternion)
      if(!falling&&leg>.84){
        released.copy(carried);releaseAngle.copy(slingAngle);falling=true
      }
      const drop=ease(leg,.84,.997)
      note.position.copy(falling?released:carried).lerp(delivery.position,drop)
      note.position.y+=.028*sin(drop*pi)
      note.quaternion.copy(falling?releaseAngle:slingAngle).slerp(delivery.quaternion,drop)
      if(drop===1)posted=true
    }
    moth.visible=flight==='moth'||folded
    if(moth.visible){
      const at=flight==='moth'?u:1
      const tuck=ease(foldTime,0,1.34)
      place(moth,139-15*at+2*tuck,-11-4*at,-30,.04+.13*at+.116*sin(pi*at)-.125*tuck)
      moth.scale.setScalar(Math.max(.01,folded?1-tuck:ease(age,0,.61)))
      wings.forEach((a,i)=>a.rotation.z=(i?1:-1)*(.68+.57*sin(f.t*11)*(1-ease(at,.75,1))+.49*ease(at,.75,1)-.72*sin(pi*ease(f.age('moth'),0,2))))
    }
    // The wing starts in Fern's split shell. The same seed stays caught
    // in the moss after a single gust, with its weight on the kernel.
    const drift=flight==='samara'?u:Number(seedDown)
    const eddy=sin(pi*drift)
    twitch+=(sin(pi*ease(f.age('samara'),0,1.8))-twitch)*(1-Math.exp(-11*f.dt))
    place(seed,-90-6*drift+7*eddy,40-18*drift,720*drift+42*twitch,
      .149-.123*drift+.194*eddy+.036*twitch)
    seed.rotateZ(eddy*(.45+.53*sin(6*pi*drift))+.29*twitch)
    seed.rotateX(.29*eddy+.73*ease(drift,.84,1))
    if(flight&&age>=duration){
      if(returningHome){
        loss=0;libraryTime=0;delivered=false;mooredAt=-1
        firstDrop=secondDrop=-1
      }else if(soar){landed=true;mooredAt=f.t}
      if(flight==='moth')folded=true
      if(flight==='courier')atRose=!atRose
      if(flight==='samara')seedDown=true
      flight='';last=f.t
    }
  }
}
