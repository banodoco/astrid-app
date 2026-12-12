import * as T from 'three'
import {anchor,ball,box,cyl,ease,fuse,group,hit,type Update} from './kit'
import {direction,heightAt} from './relief'

const pi=Math.PI,sin=Math.sin
export function buildPlane(world:T.Group):Update {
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
  plane.userData.airborne=true
  const prop=box(plane,0x684128,.078,0,0,.007,.084,.013)
  // Both routes have a common straight section at the rails. Interpolate
  // unit vectors, keeping the course continuous across the date line.
  function course(points:number[][]){
    const path=new T.CatmullRomCurve3(points.map(([lon,lat])=>direction(lon,lat)),true)
    path.arcLengthDivisions=1024
    path.updateArcLengths()
    return path
  }
  const local=course([
    [58,27],[58,31],[56,35],[48,37],[30,36],[14,33],[7,26],[10,19],
    [23,15],[41,14],[52,15],[57,18],[58,22]
  ])
  // South of the balloon moorings and mail route. The long crossing
  // swings back north over the moon pool before rounding the rose.
  const orbit=course([
    [58,27],[58,31],[56,35],[48,37],[30,35],[9,27],[-14,13],
    [-40,4],[-67,-14],[-90,-21],[-111,-20],[-137,-7],[-161,9],
    [-179,11],[163,0],[149,-16],[134,-28],[116,-26],[92,-11],
    [74,-1],[61,7],[57.5,15],[58,22]
  ])
  const dock=direction(58,27),rail=1+heightAt(58,27)+.1125
  const up=new T.Vector3(),forward=new T.Vector3(),wing=new T.Vector3()
  const lead=new T.Vector3(),trail=new T.Vector3(),axes=new T.Matrix4()
  const spool=anchor(world,51,23)
  hit(spool,'plane')
  for(const y of [.005,.04])cyl(spool,0x935135,0,y,0,.058,.007,.058)
  cyl(spool,0xc42e29,0,.022,0,.042,.034,.042)
  box(spool,0xc52c24,.065,.006,0,.109,.003,.003)
  fuse(spool)
  let age=0,idle=0,visited=false,dayFlight=false
  let lastTap=-Infinity,saluteAt=-Infinity,propAngle=0,wind=0
  let flight:'parked'|'local'|'orbit'='parked'
  return f=>{
    const stamp=f.t-f.age('plane')
    const tapped=stamp>lastTap+.0001
    if(tapped)lastTap=stamp
    const hour=f.routine(1.3)
    const daylight=hour>=f.dawn&&hour<f.dusk
    if(flight==='parked'){
      idle=f.focus==='turn'?0:idle+f.dt
      const delay=daylight?(dayFlight?7:3):(visited?34:22)
      if(tapped||idle>=delay){
        flight=tapped?'local':'orbit'
        age=idle=0
        visited=true
        dayFlight=daylight
      }
    }
    const flying=flight!=='parked'
    const path=flight==='orbit'?orbit:local
    const duration=flight==='orbit'?32:12
    if(flying)age=Math.min(age+f.dt,duration)
    // Build revs before moving. Integrate the speed ramps so the skids
    // accelerate along the wood, and run out the last inches after contact.
    const taxi=flying?Math.max(0,age-.26):0
    const flightTime=duration-.26,accel=1.38,braking=1.82
    const length=path.getLength()
    const speed=length/(flightTime-(accel+braking)/2)
    const remaining=Math.max(0,flightTime-taxi)
    const travelled=taxi<accel?speed*taxi*taxi/(2*accel):
      remaining<braking?length-speed*remaining*remaining/(2*braking):speed*(taxi-accel/2)
    const progressAir=travelled/length
    path.getPointAt(progressAir,up).normalize()
    path.getTangentAt(progressAir,forward).projectOnPlane(up).normalize()
    // Look ahead through the turns. The signed change of course rolls the
    // wings into the bend. Sample equal distances on either circuit.
    const ahead=.068/length
    path.getTangentAt(Math.min(1,progressAir+ahead),lead)
    path.getTangentAt(Math.max(0,progressAir-ahead),trail)
    wing.crossVectors(forward,up).normalize()
    const bank=Math.atan(wing.dot(lead.sub(trail))*.74)
    const departure=ease(travelled,.055,.325),approach=ease(length-travelled,.06,.37)
    const climb=departure*approach
    const runway=rail/Math.max(.94,dock.dot(up))
    const cruise=flight==='orbit'?1.376:1.337
    const height=runway+(cruise-runway)*climb
    plane.position.copy(up).multiplyScalar(height)
    plane.quaternion.setFromRotationMatrix(axes.makeBasis(forward,up,wing))
    const pitch=.33*sin(pi*departure)-.23*sin(pi*approach)
    plane.rotateZ(pitch+(1-climb)*Math.asin(forward.dot(dock)))
    // A passing tap earns a short tip of the wings without dropping
    // altitude or queuing another departure.
    const sinceTap=f.age('plane')
    wind+=(sin(pi*ease(sinceTap,0,2.4))-wind)*(1-Math.exp(-11*f.dt))
    if(tapped&&age>1.6&&f.t-saluteAt>=1.6)saluteAt=f.t
    const salute=.31*sin(2*pi*ease(f.t-saluteAt,0,1.6))
    plane.rotateX((bank+salute)*climb)
    const motor=flying?ease(age,0,.55)*(1-ease(age,duration-1.4,duration)):0
    propAngle+=f.dt*(19*motor+4*wind)
    prop.rotation.x=propAngle
    if(age>=duration)flight='parked'
  }
}
