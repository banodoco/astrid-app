import {dist as hoursApart} from './score'
import * as T from 'three'
import {elevation,heightAt,waterLevel,riverCourse,course} from './relief'
import {anchor,ball,box,cyl,ease,fuse,group,hit,place,shadow,type Update} from './kit'

const coat=0x323234, wool=0x24272b, velvet=0x11161b, skin=0xc99067, silver=0xffeed2
const pulse=(t:number,a:number,b:number,c:number,d:number)=>ease(t,a,b)-ease(t,c,d)
const {PI,sin,cos}=Math

function boatman(parent:T.Group) {
  const man=group(parent)
  const boots=[-1,1].map(side=>{
    const foot=group(man,.007*side,0,.019*side)
    ball(foot,velvet,.006,.008,0,.047,.018,.026)
    ball(foot,0x483a30,.01,.014,0,.036,.014,.025)
    cyl(foot,0x28272a,0,.046,0,.026,.067,.028)
    ball(foot,0x393435,0,.027,0,.032,.018,.032)
    box(foot,0x1e1d1b,.009,.004,0,.036,.007,.023)
    fuse(foot);return foot
  })
  const trousers=boots.map(()=>cyl(man,0x28272a,0,.068,0,.028,.05,.028))
  shadow(man,0,0,.054,.038)
  const body=group(man,0,.071)
  ball(body,velvet,0,.036,0,.057,.085,.067)
  ball(body,skin,.013,.081,0,.034,.048,.036)
  // Dropped left shoulder, lifting collar and a loose patch at the near elbow.
  for(const s of [-1,1]){
    const flap=group(body,-.004,.037-.003*s,.021*s)
    flap.rotation.x=-.096*s
    box(flap,wool,-.004,0,0,.055,.092,.03).rotateZ(.06)
    ball(flap,coat,-.005,.033,0,.065,.037,.048)
    box(flap,0x4c4946,.026,.02,-s*.01,.011,.05,.016).rotateX(-s*.34)
    box(flap,0x3c3935,.025,.038,.001,.02,.031,.019).rotateZ(.27)
    ball(flap,coat,-.014,.011,.024*s,.033,.062,.032).rotateZ(-.32)
    ball(flap,0x4c433b,-.027,-.004,.033*s,.016,.027,.014)
    ball(flap,coat,-.004,-.013,.028*s,.053,.025,.027).rotateZ(-.43)
    ball(flap,skin,.013,-.023,.024*s,.017,.018,.016)
    box(flap,wool,.017,-.032,.02*s,.034,.022,.018).rotateZ(.15)
    box(flap,0x151619,.017,-.022,.021*s,.034,.006,.019).rotateZ(.15)
    for(let i=0;i<5;i++){
      box(flap,wool,i*.011-.026,-.046,0,.01,.004+.006*(i%3),.03)
    }
  }
  for(const y of [.023,.041,.059])ball(body,0x786550,.028,y,.007,.007,.007,.007)
  fuse(body)
  const neck=group(body,.019,.082,0)
  const face=group(neck)
  ball(face,skin,.004,.019,0,.054,.061,.053)
  ball(face,0x827c72,-.013,.018,0,.031,.05,.056)
  ball(face,skin,.033,.019,0,.03,.018,.018).rotateZ(-.3)
  for(const s of [-1,1]){
    for(let i=0;i<3;i++)ball(face,0xb7af97,-.018+i*.009,.019+i*.004,s*.023,.017,.032,.013).rotateZ(-.42)
    ball(face,0x251e19,.027,.026,s*.014,.008,.007,.008)
    ball(face,silver,.025,.031,s*.016,.013,.006,.014)
    ball(face,skin,-.003,.018,s*.027,.012,.017,.009)
    ball(face,0xb5b09c,.016,.001,.02*s,.037,.055,.018).rotateZ(.4)
    ball(face,0xf5ebd6,.033,.009,s*.01,.023,.012,.024).rotateZ(-.25)
  }
  // An uneven fork catches the light even as his chin sinks into his coat.
  for(const i of [-2,-1,0,1,2]){
    ball(face,i%2?silver:0xe8e4d7,.03-.002*Math.abs(i),-.01,.008*i,.025,.053-i*.004,.015).rotateZ(.27)
  }
  ball(face,velvet,-.004,.047,0,.078,.028,.068).rotateZ(-.03)
  ball(face,0x292c2c,-.004,.052,0,.066,.021,.063).rotateZ(-.13)
  ball(face,0x10161b,.027,.042,0,.048,.007,.057).rotateZ(-.02)
  ball(face,0x474846,-.006,.062,0,.009,.004,.009)
  fuse(face)
  return {man,body,neck,face,boots,trousers}
}

const porchDrop=.0065
// Stop just beyond the sill, leaving room for the brim to turn inside.
const porchDepth=.278
function boathouse(world:T.Group){
  const shed=anchor(world,-21,57,0)
  shed.scale.set(1.55,2.19,.91)
  const walls=group(shed)
  // The door opens onto a walkable recess. The far wall and rafters hide
  // his cap and shoulders before switching to the indoor pose.
  shadow(shed,0,-.015,.135,.145,.002,.29)
  box(walls,0x281e18,0,.046,-.186,.196,.152,.012)
  for(const side of [-1,1]){
    box(walls,0x715036,side*.094,.045,-.065,.014,.15,.235)
    for(let i=0;i<8;i++){
      box(walls,i%2?0xa17c58:0x98724e,side*.078,.01+.014*i,.048,.036,.016,.01).rotateX(-.15)
    }
    box(walls,0x694329,side*.091,.054,.091,.012,.115,.014)
  }
  box(walls,0x442f23,0,.132,-.04,.208,.012,.327).rotateX(.10)
  // Lapped slate with staggered seams. Moss collects on the shady end.
  const slate=[0x495651,0x5b6256,0x515e55,0x49574f,0x606858]
  for(let j=0;j<7;j++){
    const n=j%2?5:4
    for(let i=0;i<n;i++){
      const tilt=Math.sin(j*39+i*5)
      const y=.157-j*.005+.0009*tilt
      box(walls,slate[(i*3+j*2)%5],-.106+.212*(i+.5)/n,y,-.186+.048*j+.002*tilt,
        .212/n-.0014,.014,.052).rotateX(.13+tilt*.018)
    }
  }
  for(let i=0;i<14;i++){
    const j=i%5
    ball(walls,i%2?0x687332:0x858436,-.102+.009*(i%4)+.007*Math.sin(i*1.6),
      .164-j*.005,-.186+j*.048+.017*Math.sin(i*6.92),.033,.008,.036)
  }
  for(const side of [-1,1])for(let i=0;i<11;i++){
    box(walls,i%3===0?0x62402d:0x76513a,side*.1,-.017+i*.0134,-.067,.006,.012,.232)
  }
  for(let i=0;i<9;i++)box(walls,i%2?0x62442e:0x674832,0,.001+i*.014,-.194,.197,.013,.007)
  // From the night side the rear gable is a skyline landmark. A little
  // louvred vent and moss along the eaves break up the unlit timber.
  box(walls,0x402c22,-.019,.077,-.199,.068,.04,.004)
  for(let i=0;i<4;i++){
    box(walls,i%2?0xa38559:0x886847,-.019,.062+i*.01,-.202,.059,.006,.008).rotateX(-.34)
  }
  for(const sign of [-1,1])box(walls,0x946d48,-.019+.034*sign,.077,-.203,.006,.047,.01)
  box(walls,0xb58a5d,-.019,.102,-.204,.083,.005,.014)
  for(let i=0;i<11;i++){
    const x=.096-.008*i
    ball(walls,i%2?0x6f7836:0x858646,x,.139+.006*sin(i*1.6),-.201,.024,.016,.028)
    if(i<5)ball(walls,0x656e32,x,.125-.005*i,-.199,.015,.017,.012)
  }
  box(walls,0x865f3a,0,.118,.111,.219,.009,.017)
  box(walls,0x685748,0,-.038,-.029,.194,.072,.301)
  box(walls,0x825231,0,.003,-.029,.202,.022,.31)
  box(walls,0xad8a60,0,.002,.14,.123,.012,.032)
  for(let i=0;i<3;i++){
    box(walls,i%2?0x998365:0xa89272,0,-.013-i*porchDrop,.177+i*.038,.122-i*.006,.035,.038).rotateY(.04*i-.04)
  }
  box(walls,0x654927,-.081,.084,.063,.034,.008,.027)
  box(walls,0x5a422e,.079,.073,.055,.033,.04,.01)
  fuse(walls)
  const pane=box(shed,0x976f48,.079,.073,.061,.023,.031,.006)
  const door=group(shed,.063,.064,.059)
  door.scale.x=-1
  box(door,0x58372a,.063,0,0,.125,.099,.009)
  box(door,0x74503a,.063,0,.006,.011,.133,.005).rotateZ(-.87)
  ball(door,0xf0cd88,.112,-.003,.009,.008,.008,.008)
  fuse(door)
  const hung=group(shed,-.081,.085,.073)
  box(hung,coat,0,-.026,0,.033,.052,.016)
  for(const s of [-1,1])ball(hung,wool,.018*s,-.022,0,.013,.047,.015).rotateZ(s*.17)
  ball(hung,velvet,0,.003,0,.044,.016,.036)
  fuse(hung)
  return {hung,pane,door,shed}
}

export function buildRiver(world:T.Group):Update {
  const bank=anchor(world,-17.5,33,-41)
  const {man,face,body,neck,boots,trousers}=boatman(bank)
  hit(man,'fish')
  man.name='boatman'
  face.name='boatman.cap'
  const {hung,pane,door,shed}=boathouse(world)
  hung.name='boathouse.coat'
  door.name='boathouse.door'
  // Keep the river tappable while he is indoors and the fish is underwater.
  const pool=anchor(world,-12,26,0,.011-heightAt(-12,26))
  const waterTarget=new T.Mesh(new T.CircleGeometry(.066,12),
    new T.MeshBasicMaterial({colorWrite:false,depthWrite:false,side:T.DoubleSide}))
  waterTarget.rotation.x=-PI/2
  waterTarget.name='river.pool'
  pool.add(waterTarget)
  hit(pool,'fish')
  const fish=group(pool)
  fish.name='river.fish'
  ball(fish,0xcde6cb,0,0,0,.062,.025,.018)
  ball(fish,0x4e8b89,-.031,0,0,.023,.027,.01)
  ball(fish,0x2d4845,.02,.005,.008,.006,.006,.006);fuse(fish)
  const ring=new T.Mesh(new T.RingGeometry(.91,1,24),new T.MeshBasicMaterial({color:0xfdf7ce,transparent:true,side:T.DoubleSide,depthWrite:false}))
  ring.name='river.ripple'
  ring.rotation.x=Math.PI/2;pool.add(ring)
  const crest=group(world)
  for(let i=-1;i<=1;i++)ball(crest,0xfffcd8,i*.019,0,i*i*.01,.026,.006,.01)
  fuse(crest)
  const river=course(riverCourse)
  const porch=new T.Vector3(),facing=new T.Quaternion(),up=new T.Vector3(0,1,0)
  const sample=new T.Vector3(),intoShed=shed.quaternion.clone().invert()
  // The heel can reach the next tread while the ankle is still on the
  // riverbank. Sample the whole boot in the scaled porch's own frame.
  function plankAt(x:number,z:number){
    sample.set(x,0,z).applyQuaternion(bank.quaternion).add(bank.position)
      .sub(shed.position).applyQuaternion(intoShed).divide(shed.scale)
    const d=sample.z
    if(d>.284)return groundAt(x,z)+.001
    const top=.014-.006*ease(d,.126,.143)-.0035*ease(d,.156,.17)-porchDrop*(ease(d,.196,.21)+ease(d,.234,.25))
    const plank=(top-sample.y)*shed.scale.y+.0007
    return d<=.274?plank:plank+(groundAt(x,z)+.001-plank)*ease(d,.274,.284)
  }
  function groundAt(x:number,z:number){
    sample.set(x,0,z).applyQuaternion(bank.quaternion).add(bank.position)
    const r=sample.length()
    return 1+elevation(sample.normalize())-r
  }
  let walk=-1,heading=-34,previousHour=NaN,held=0,stride=0
  let lastTap=-Infinity,lastCrest=-Infinity,splash=-Infinity,jump=false
  return f=>{
    const gone=f.hour>=f.dusk-.5||f.hour<f.dawn+2
    // Only the first frame resolves the schedule outright. Even beyond the
    // river's horizon, his cap and porch can still clear the crest of the hill.
    if(walk<0) {
      walk=gone?8:0
      heading=gone?90:-34
    }
    if(hoursApart(f.hour,previousHour)>.003)held=.4
    previousHour=f.hour
    held=Math.max(0,held-f.dt)
    const dt=held>0||f.focus==='turn'?0:f.dt
    const direction=gone?1:-1
    const previous=walk
    const aim=gone?98:-82
    const target=-34+(aim+34)*ease(walk,0,.72)-8*ease(walk,4,4.6)
    // Set both boots down and turn on the spot if the light changes mid-walk.
    const delta=((target-heading+540)%360+360)%360-180
    heading+=Math.max(-255*dt,Math.min(255*dt,delta))
    if(Math.abs(delta)<28||walk<=.72||!man.visible){
      walk=Math.max(0,Math.min(8,walk+dt*direction))
    }
    const arrival=ease(walk,.69,4.63),inside=ease(walk,5.79,7.34)
    const turn=ease(walk,0,.85)
    place(bank,-17.5-3.5*arrival,33+12.3*arrival,heading)
    const threshold=ease(walk,3.98,4.63)
    if(threshold>0){
      const z=.231-porchDepth*inside
      const floor=-.001+.029*(1-ease(z,.1,.208))
      porch.set(0,floor,z).applyQuaternion(shed.quaternion).add(shed.position)
      bank.position.lerp(porch,threshold)
      facing.setFromAxisAngle(up,heading*PI/180).premultiply(shed.quaternion)
      bank.quaternion.slerp(facing,threshold)
    }
    // Both the outward and inward trips cross the porch on foot. Only the
    // closed door hides the swap between the walker and the coat on its hook.
    man.visible=walk<7.72
    door.rotation.y=1.65*pulse(walk,5.10,5.78,7.18,7.68)
    hung.visible=walk>=7.76
    pane.material.emissive.setHex(0xf6a039).multiplyScalar(ease(walk,7.23,7.86))
    const active=pulse(walk,.57,1.14,4.02,4.61)+pulse(walk,5.77,6.2,6.97,7.36)
    const moved=Math.abs(arrival-ease(previous,.69,4.63))*.284+Math.abs(inside-ease(previous,5.79,7.34))*porchDepth
    stride+=moved/.098
    boots.forEach((b,i)=>{
      const phase=(stride+i*.5)%1
      const wipe=pulse(walk-i*.52,4.6,4.78,4.88,5.08)
      b.position.y=Math.max(0,-sin(phase*2*PI))*.013*active*(1-.82*pulse(walk,2.52,3.16,5.75,6.03))+.006*wipe
      b.position.x=.007*(i?1:-1)+(.5-2*Math.min(phase,1-phase))*.049*active+.018*wipe
      // Boots contact different heights on the riverbank. Sample both ends
      // of each sole, then hand the contact back to the porch planks.
      const trail=threshold<1
      const x=b.position.x,z=b.position.z
      let heel=trail?groundAt(x-.008,z)+.001:-Infinity
      let toe=trail?groundAt(x+.023,z)+.001:-Infinity
      if(walk>3){
        heel=Math.max(heel,plankAt(x-.008,z))
        toe=Math.max(toe,plankAt(x+.023,z))
      }
      b.rotation.z=Math.atan2(toe-heel,.031)
      // Pitch shortens the footprint on the small outer risers.
      if(walk>3){
        const span=cos(b.rotation.z)
        heel=Math.max(heel,plankAt(x-.008*span,z))
        toe=Math.max(toe,plankAt(x+.023*span,z))
      }
      const slope=sin(b.rotation.z)
      b.position.y+=Math.max(heel+.008*slope,toe-.023*slope)
      // A sloping sole may clear both ends and still cut through an
      // intermediate plank. Support both edges across the angled treads.
      if(walk>3&&walk<6.85){
        const span=cos(b.rotation.z)
        let lift=0
        for(let k=0;k<=8;k++){
          const u=-.013+.005*k
          const along=x+u*span
          const tread=Math.max(plankAt(along,z-.012),plankAt(along,z+.012))
          lift=Math.max(lift,tread-u*slope+.001-b.position.y)
        }
        b.position.y+=lift
      }else if(!trail){
        // The rounded boot extends below the flat sole on the indoor floor.
        b.position.y+=.001
      }
      const leg=trousers[i]
      leg.position.set(b.position.x*.5,.071+b.position.y*.5,b.position.z)
      leg.rotation.z=Math.atan2(b.position.x,.042-b.position.y)
      leg.scale.y=Math.hypot(b.position.x,.042-b.position.y)+.015
    })
    // Latch the event once. A crest can pause when the mill leaves view,
    // but the fish still finishes its one turn and settles under the rock.
    const age=f.age('fish'),tap=f.t-age
    const hitWater=f.crest>=.4&&lastCrest<.4&&f.crest<1.4
    if((hitWater||tap>lastTap+1e-5&&age<1.6)&&f.t-splash>1.7){
      splash=f.t
      jump=walk<.69
    }
    lastCrest=f.crest
    lastTap=tap
    const t=f.t-splash
    // His eyes follow the arc, then a short dip of the cap in reply.
    const alert=pulse(t,.05,.26,.56,.82)*(1-turn)
    const nod=pulse(t,.75,1.02,1.17,1.71)*(1-turn)
    const settle=pulse(f.t%16.7,10.4,11.9,13.4,14.7)*(1-turn)
    // Keep his knees bent under the lintel even if he turns sideways.
    // Draw the brim back during a reversal so it misses the door jamb.
    const crouch=pulse(walk,5.79,6.27,6.86,7.2)
    const stoop=crouch*sin(heading*PI/180)**4
    body.position.y=.071-.018*crouch
    // The leap starts on the +Z side of his stance and crosses
    // toward his nose. Follow it from the shoulders before dipping the cap.
    const follow=pulse(t,.025,.23,.81,1.52)*(1-turn)
    const crossing=ease(t,.21,.87)
    const leanBack=pulse(walk,5.08,5.29,5.62,5.8)
    body.rotation.z=-.143-.064*nod-.21*follow+.011*sin(f.t*1.65)-.20*stoop+.16*leanBack
    body.rotation.x=-.12+.11*settle+.052*active*sin(18*arrival)
    neck.rotation.z=-.66*follow
    face.rotation.z=.365+.13*alert-.39*nod+.06*settle-.35*turn
    face.rotation.y=.079-(.84-.44*crossing)*follow-.11*nod-.17*settle
    // Keep a steady horizontal speed and pitch the fish along its arc.
    // The first wake fades while airborne. The second starts at re-entry.
    const leap=Math.min(1,t/.84)
    fish.visible=t<.84&&jump
    fish.position.set(-.04+leap*.08,.20*leap*(1-leap)-.011,0)
    fish.rotation.z=Math.atan2(.20*(1-2*leap),.08)
    const landing=jump&&t>=.78
    const ageOfWake=landing?t-.78:t
    const life=jump?(landing?.82:.74):1.6
    ring.visible=ageOfWake<life
    ring.position.x=jump?(landing?.035:-.035):0
    ring.scale.setScalar(.009+(jump&&!landing?.034:.046)*ease(ageOfWake,0,life))
    ring.material.opacity=(jump&&!landing?.7:1)*(1-ease(ageOfWake,life*.28,life))
    crest.visible=f.crest>=0&&f.crest<1.4
    if(crest.visible){
      const p=river.getPoint(f.crest/1.4)
      place(crest,p.x,p.y,0,.013+waterLevel(f.crest/1.4)-heightAt(p.x,p.y))
    }
  }
}
