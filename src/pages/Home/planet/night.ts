import * as T from 'three'
import {anchor, ball, box, cyl, ease, fuse, group, hit, shadow, type Frame, type Update} from './kit'
import {mink} from './rig'
import {windsweptTree} from './terrain'
import {shinePool} from './current'

const pi = Math.PI
const gold = 0xe7a857, brass = 0xa96838, oak = 0x784132, ink = 0x39283b, cream = 0xffe6af
const wave = (t:number,a:number,b:number,c:number,d:number) => ease(t,a,b)-ease(t,c,d)
function beam(p:T.Object3D,c:number,x:number,y:number,z:number,X:number,Y:number,Z:number,w:number){
  const v = new T.Vector3(X-x,Y-y,Z-z)
  const bar = cyl(p,c,(x+X)/2,(y+Y)/2,(z+Z)/2,w,v.length(),w)
  bar.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),v.normalize())
  return bar
}
function band(p:T.Object3D,c:number,x:number,y:number,z:number,r:number,w:number){
  const ring = new T.Mesh(new T.TorusGeometry(r,w,5,20),new T.MeshLambertMaterial({color:c,flatShading:true}))
  ring.position.set(x,y,z); ring.rotation.x = pi/2; p.add(ring)
  return ring
}
function luminous(m:T.Mesh, color:number){
  const mat = new T.MeshBasicMaterial({color})
  m.material=mat
  return mat
}
// Diffuse lamplight, intentionally small enough to stay on the porch.
function halo(p:T.Object3D,x:number,y:number,z:number,width:number, color:number){
  const pixels=new Uint8Array(32*32*4)
  for(let i=0;i<1024;i++){
    const d=Math.hypot((i%32)-15.5,(i>>5)-15.5)/16
    pixels.set([255,255,255,Math.round(255*Math.pow(Math.max(0,1-d),2))],4*i)
  }
  const map=new T.DataTexture(pixels,32,32)
  map.magFilter=T.LinearFilter; map.needsUpdate=true
  const glow=new T.Sprite(new T.SpriteMaterial({map,color,transparent:true,blending:T.AdditiveBlending,depthWrite:false}))
  // A soft glow is not a solid target in front of a neighbouring actor.
  glow.raycast=()=>{}
  glow.position.set(x,y,z);glow.scale.setScalar(width);p.add(glow)
  return glow
}
function lantern(parent:T.Group,x:number,y:number,z:number){
  const frame=group(parent,x,y,z)
  frame.scale.setScalar(.78)
  cyl(frame,brass,0,.005,0,.038,.01,.038)
  cyl(frame,brass,0,.055,0,.043,.01,.043)
  cyl(frame,oak,0,.062,0,.026,.008,.026)
  for(const s of [-1,1]) box(frame,brass,s*.016,.03,0,.004,.046,.006)
  fuse(frame)
  const wick=luminous(cyl(frame,cream,0,.029,0,.026,.04,.026),0xffd68c)
  const light=halo(frame,0,.03,.013,.237,0xff9637)
  frame.name='Watch lamp'
  return (amount:number)=>{
    wick.color.setHex(0xffd68c).multiplyScalar(.22+.78*amount)
    light.material.opacity=.8*amount
  }
}
// A lamp adds a warm bounce to the fur, even on a moonless night.
function lamplight(parent:T.Group){
  const materials=new Set<T.MeshLambertMaterial>()
  parent.traverse(node=>{
    if(node instanceof T.Mesh && node.material instanceof T.MeshLambertMaterial) {
      node.material.emissive.setHex(0xff7c29)
      materials.add(node.material)
    }
  })
  return (level:number)=>{for(const m of materials)m.emissiveIntensity=level}
}

type Waypoint=[number,number,number]
// Walk the same trail in either direction. A change of hour never changes
// the resident's position directly, even when the shelter is on the skyline.
function commute(m:ReturnType<typeof mink>,name:string,trail:(x:number,z:number)=>Waypoint[],rest:'burrow'|'bed'|'studio'='burrow'){
  m.root.name=name
  const openBed=rest==='bed'
  let q:number|undefined,route:T.CatmullRomCurve3|undefined
  let heading=0,stride=0,leavingShelter=false
  const p=new T.Vector3(),v=new T.Vector3()
  return (f:Frame,awake:boolean,x:number,z:number,yaw:number,y=0)=>{
    const target=awake?0:1,dt=f.focus==='turn'?0:f.dt
    const initial=q===undefined
    if(q===undefined){q=target;heading=yaw}
    if(q===1&&target===1&&!initial){
      if(openBed)m.pose({time:f.t,curl:1,eyesClosed:true})
      return 1
    }
    if(!q&&(!target||!dt)){
      m.root.visible=true
      m.root.position.set(x,y,z)
      m.root.rotation.y=heading=yaw
      leavingShelter=false
      route=undefined
      return 0
    }
    // Inside the closed studio the sleeping animal has room to turn in
    // its own time. Start the outbound walk already facing the opening,
    // a tail's length from the rear wall.
    const emerging=!openBed&&q===1&&awake&&dt>0
    if(emerging){
      leavingShelter=true
      if(rest==='studio')route=undefined
    }
    if(!route){
      const points:Waypoint[]=[[x,y,z],...trail(x,z)]
      if(rest==='studio'&&leavingShelter)points[points.length-1][2]=.326
      route=new T.CatmullRomCurve3(points.map(([X,Y,Z])=>new T.Vector3(X,Y,Z)))
    }
    const arrival=openBed?.81:.94
    const distance=ease(q,.16,arrival)
    if(openBed){
      // The hips follow the steps but the shoulders should lead around the
      // landing. Span roughly one body length instead of pivoting in place.
      const direction=awake?-1:1
      const span=1-ease(distance,.7,1)
      const shoulder=T.MathUtils.clamp(distance+direction*(.02+.18*span),0,1)
      const hip=T.MathUtils.clamp(distance-direction*(.02+.045*span),0,1)
      route.getPointAt(shoulder,v).sub(route.getPointAt(hip,p)).multiplyScalar(direction)
    }else{
      // On the way out let the tail clear the sides before turning.
      const trail=rest==='burrow'&&leavingShelter?.14:0
      route.getTangentAt(Math.min(1,distance+trail),v)
    }
    // At an open bed, turn round on the mat before tucking in. Even a cold
    // start must face the way out, so the sleeper doesn't spin on waking.
    // If the dial reverses in a doorway, back through the narrow passage.
    const returning=openBed?awake:leavingShelter
    const travel=Math.atan2(-v.z,v.x)+(returning?pi:openBed?pi*ease(q,.81,.97):0)
    // Back clear of the brass legs before the long tail swings around.
    const turn=openBed&&!awake?ease(q,.3,.44):ease(q,0,.15)
    const aim=yaw+turn*Math.atan2(Math.sin(travel-yaw),Math.cos(travel-yaw))
    const delta=Math.atan2(Math.sin(aim-heading),Math.cos(aim-heading))
    heading=initial||emerging?aim:heading+T.MathUtils.clamp(delta,-dt*8,dt*8)
    // Settle before retracing steps; the gait follows distance, never a reversed clock.
    if(Math.abs(delta)<.65||q<=.16||q>=.94)q+=Math.sign(target-q)*Math.min(dt/4.5,Math.abs(target-q))
    const along=ease(q,.16,arrival)
    route.getPointAt(along,p)
    stride+=Math.abs(along-distance)*route.getLength()*2*pi/(.085*m.root.scale.x)
    m.root.position.copy(p)
    m.root.rotation.y=heading
    m.root.visible=openBed||q<1
    if(q>0)m.pose({time:f.t,walk:openBed?ease(q,.12,.22):rest==='studio'?ease(q,.18,.39):ease(q,.04,.16),
      step:stride,curl:leavingShelter&&rest==='studio'?0:ease(q,.82,.99),eyesClosed:!leavingShelter&&q>.965})
    return q
  }
}

function outcrop(rock:T.Group) {
  // Form a ragged, wind-skinned bluff. Cracks between the strata follow the ledge.
  const ground=[[-.28,-.026],[-.206,-.083],[-.124,-.109],[-.045,-.086],[.045,-.147],
    [.164,-.108],[.207,-.046],[.197,.018],[.215,.066],[.136,.122],[.062,.109],
    [-.029,.138],[-.138,.108],[-.173,.081],[-.26,.084]]
  const pos:number[]=[], colors:number[]=[]
  const fill=(a:T.Vector3,b:T.Vector3,c:T.Vector3,color:number,gain:number)=>{
    const tint=new T.Color(color).multiplyScalar(gain)
    for (const p of [a,b,c]) {
      pos.push(p.x,p.y,p.z)
      colors.push(tint.r,tint.g,tint.b)
    }
  }
  let prev=ground.map(([x,z])=>new T.Vector3(x,.045,z))
  const center=new T.Vector3(0,.045,0)
  for(let i=0;i<ground.length;i++)
    fill(center,prev[(i+1)%prev.length],prev[i],0x928181,1+.046*Math.sin(1.7*i))
  for(const [w,h,c] of [[1.04,.023,0x806970],[1.06,.007,0x625567],[1.04,-.003,0x524253],
    [1.18,-.045,0x736570],[1.39,-.138,0x6a6774]]){
    const row=ground.map(([x,z],i)=>new T.Vector3(w*x,h+.006*Math.sin(i*2.7),w*z))
    for(let i=0;i<row.length;i++){
      const j=(i+1)%row.length
      fill(prev[i],prev[j],row[i],c,1+.16*Math.cos(i+h*370))
      fill(row[i],prev[j],row[j],c,1+.12*Math.sin(i+h*180))
    }
    prev=row
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  geo.computeVertexNormals()
  rock.add(new T.Mesh(geo,new T.MeshLambertMaterial({vertexColors:true})))
  for(const [x,z,r] of [[-.24,.11,.086],[-.287,.08,.063],[-.106,.151,.078],[-.046,.151,.035],[.157,.112,.102],[.194,.127,.072],[.243,.114,.046]]){
    ball(rock,0x76706a,x,-.022,z,r,r*.79,r*.89)
    for(const i of [-1,0,1]) box(rock,i===0?0xc0ad68:0x9b934e,x+i*.012,.013,z,.008,.057-.009*i,.011).rotation.z=i*.48+.26
  }
}

// A three-sided view from the watch shelter. The canopy is supported at
// the back, leaving both the sunrise and sunset sightlines clear.
function watchShelter(ledge:T.Group){
  const shelter=group(ledge,-.327,0,0)
  shelter.name='Watch shelter'
  const floor=group(shelter)
  floor.name='Watch steps'
  box(floor,0x645969,0,-.074,-.105,.161,.11,.343)
  box(floor,0x857076,0,-.036,-.119,.174,.034,.32)
  for(let i=0;i<3;i++){
    box(floor,[0xaf8a75,0x9d7970,0x88666b][i],.075-.035*i,-.023-.006*i,.029,.069,.056,.103)
  }
  // A roll of wool, its pillow and a pair of woven stripes at the foot.
  box(floor,0x64465c,0,-.015,-.127,.116,.01,.256)
  for(const z of [-.038,-.027])box(floor,0xe29d6a,0,-.01,z,.115,.002,.006)
  ball(floor,0xa45b45,.031,-.007,-.093,.049,.016,.063)
  fuse(floor)
  const roof=group(shelter)
  roof.name='Watch canopy'
  box(roof,0x4c3235,0,.026,-.267,.154,.102,.016)
  for(const side of [-1,1]){
    const x=side*.073
    box(roof,oak,x,.036,-.239,.017,.106,.017)
    beam(roof,brass,x,.003,-.233,x,.09,-.153,.014)
  }
  for(let i=0;i<3;i++)
    box(roof,[0x485266,0x465269,0x384759][i],0,.079+i*.012,-.25+i*.072,.19,.015,.086).rotation.x=-.14
  box(roof,0xb47648,0,.101,-.064,.19,.014,.012)
  fuse(roof)
  return lantern(ledge,-.236,.023,-.247)
}

function observatory(world:T.Group):Update {
  const stage=anchor(world,-180,61,13,.018)
  hit(stage,'stars')
  const rock=group(stage)
  outcrop(rock)
  const ledge=group(stage,0,.046,0)
  const lamp=watchShelter(ledge)
  // A folded wool pad with a row of short tassels. Keep the warm face isolated.
  const blanket=group(rock,-.135,.049,0)
  blanket.rotation.y=.17
  box(blanket,0x334159,0,0,0,.157,.008,.106)
  for(const x of [-.066,-.055,.052,.063]) box(blanket,0x9b9ba0,x,.004,0,.004,.002,.106)
  for(let i=0;i<6;i++) box(blanket,0xbb9266,-.086,-.002,.015*i-.038,.02,.004,.005).rotation.z=.22
  // A field glass on a short tripod. The offset puts the eyecup against the
  // near eye, clear of the muzzle. Both parts hinge around the same pin.
  const scale=.63, standHeight=.114
  const legs=group(ledge,.006,0,.018)
  legs.name='Tripod'
  for(let i=0;i<3;i++) {
    const a=2*pi*i/3+1.15
    beam(legs,0x662e26,0,.134,0,.086*Math.cos(a),0,.078*Math.sin(a),.017)
    beam(legs,gold,.016*Math.cos(a),.111,.014*Math.sin(a),.023*Math.cos(a),.099,.02*Math.sin(a),.02)
  }
  cyl(legs,brass,0,.126,0,.064,.016,.064)
  cyl(legs,gold,0,.143,0,.017,.025,.017)
  fuse(legs)
  const tube=group(ledge,legs.position.x,standHeight,legs.position.z)
  tube.name='Telescope'
  tube.scale.setScalar(scale)
  const body=group(tube)
  for(const [x,length,width,color] of [[-.084,.063,.021,ink],[-.103,.012,.029,gold],[-.053,.052,.036,brass],[.024,.131,.051,0x342638],[.017,.09,.052,0x493543],[-.035,.019,.057,gold],[.039,.01,.057,brass],[.093,.043,.063,gold],[.109,.013,.072,brass],[.117,.005,.066,0x274159]]){
    cyl(body,color,x,0,0,width,length,width).rotation.z=pi/2
  }
  box(body,0xffedb6,.029,.024,.011,.095,.003,.006)
  const lip=band(body,0xffd480,.117,0,0,.035,.005)
  lip.rotation.set(.07,pi/2,-.048)
  cyl(body,gold,0,-.004,.028,.023,.013,.023).rotation.x=pi/2
  const thread=beam(body,cream,.075,.029,.016,.115,.033,.019,.004)
  luminous(thread,0xffdf8f)
  fuse(body)
  const focus=group(tube,-.07,0,0)
  focus.name='Focus lever'
  cyl(focus,brass,0,0,0,.034,.016,.034).rotation.z=pi/2
  box(focus,cream,0,.02,0,.008,.014,.008)
  const knob=new T.Vector3(-.052,-.049,.03),grasp=new T.Vector3()
  beam(focus,brass,0,-.01,.01,knob.x,knob.y,knob.z,.008)
  ball(focus,gold,knob.x,knob.y,knob.z,.019,.019,.019)
  fuse(focus)
  const cap=cyl(tube,ink,.123,0,0,.078,.011,.078);cap.rotation.z=pi/2
  const book=group(ledge,-.056,.03,.082)
  box(rock,0x6d5f64,-.055,.055,.082,.105,.032,.078)
  box(book,oak,0,0,0,.109,.008,.073)
  for(const side of [-1,1]) box(book,cream,side*.026,.006,0,.049,.005,.066).rotation.z=side*.09
  for(const [x,z] of [[-.043,-.021],[-.028,-.008],[-.022,.009],[-.012,.012],[-.039,.021]])
    ball(book,ink,x,.011,z,.006,.003,.005)
  box(book,0x9c3d42,.001,.012,.028,.005,.003,.036)
  fuse(book)
  const pages=lamplight(book)
  const nib=group(ledge)
  nib.name='Watch quill'
  const grip=new T.Vector3()
  beam(nib,ink,0,0,0,-.018,.052,-.007,.006)
  beam(nib,gold,0,0,0,-.004,.012,-.002,.007)
  ball(nib,0xc0e0ec,-.023,.064,-.008,.012,.042,.006).rotation.z=.34
  fuse(nib)
  const marks=Array.from({length:6},(_,i)=>
    box(book,ink,.022,.011,.019-i*.008,.019+.006*(i%2),.002,.003))
  const page=group(book,0,.009,0)
  box(page,cream,.022,0,0,.043,.002,.056)
  // Each page gets six entries. The fixed cadence keeps past marks on remount.
  const due=[85,188,259,366,460,540]
  const feather=ball(book,0x8db3ba,-.03,.012,.026,.014,.004,.057)
  feather.rotation.y=-.31
  fuse(rock)
  shadow(ledge,-.11,0,.076,.035)
  shadow(ledge,legs.position.x,legs.position.z,.06,.044)
  const o=mink(ledge,0xff9949,1.08)
  const ambient=lamplight(o.root)
  const glint=lamplight(body)
  const rim=lamplight(rock)
  const path=commute(o,'Oriel',()=>[
    [-.213,.005,.012],[-.262,.005,.021],[-.305,-.002,.007],
    [-.327,-.008,-.034],[-.327,-.009,-.088],
  ],'bed')
  return f=>{
    const sleeping=f.routine(1.42)>=4.25&&f.routine(1.42)<13.25
    const away=path(f,!sleeping,-.134,0,0,.007)
    lamp((1-f.day)*(1-.62*ease(away,.74,1)))
    ambient((1-f.day)*.086)
    glint((1-f.day)*.04)
    pages((1-f.day)*.09)
    rim((1-f.day)*.016)
    const t=f.elapsed('stars'), age=f.age('stars')
    const since=t%540
    const next=due.findIndex(mark=>since<mark-5)
    const entered=next===-1?6:next
    const phase=entered?since-due[entered-1]+5:since+5
    const early=t<80
    const writing=early?0:wave(phase,4,5,6.6,7.23)
    const check=wave(phase,7.8,8.5,9.5,10.3)+wave(phase,41,42.4,43.7,45.8)
    const compare=Math.max(.31*f.linger('stars'),wave(age,.35,1.3,1.7,2.4))*(1-writing)
    const reading=Math.max(writing,check,compare)
    const angle=ease(t,.9,2.45)-.32*ease(t,2.45,3.8)
    // The tripod folds low after the morning watch, clear of the opposite skyline.
    const fold=ease(away,.19,.91)
    tube.position.y=standHeight*(1-.69*fold)
    legs.scale.set(scale*(1+.21*fold),tube.position.y/.155,scale*(1+.21*fold))
    tube.rotation.z=.247+angle*.091+.06*wave(phase,9.8,10.6,12.1,13.2)-fold*.34
    focus.rotation.x=.64*wave(age,0,.36,.41,.76)
    cap.scale.y=.011*ease(away,.1,.23)
    cap.visible=cap.scale.y>0
    book.rotation.x=.12
    for(let i=0;i<marks.length;i++){
      const progress=i===0?1:ease(since,due[i-1]-.12,due[i-1]+1.12)
      marks[i].visible=progress>0
      marks[i].scale.x=(.019+.006*(i%2))*progress
    }
    page.visible=entered===6&&phase<5
    page.rotation.z=pi*ease(phase,2.6,4.43)
    feather.visible=Number.isFinite(f.age('seed'))&&t>4
    // A glance at the previous observation shouldn't lift the pen. Only
    // the writing beat takes it off the page and into the near paw.
    const noting=writing*(1-ease(away,0,.12))
    const line=marks[Math.max(0,entered-1)]
    nib.position.copy(line.position)
    nib.position.x+=.009*Math.sin(phase*19)
    nib.position.applyQuaternion(book.quaternion).add(book.position)
    nib.position.x=T.MathUtils.lerp(-.085,nib.position.x,noting)
    nib.position.y=T.MathUtils.lerp(.046,nib.position.y,noting)
    nib.position.z=T.MathUtils.lerp(.065,nib.position.z,noting)
    nib.rotation.set(-.86*noting,0,-1.23+1.85*noting)
    if(away<.12){
      const seated=1-ease(away,0,.12)
      const scribble=writing*Math.sin(phase*19)
      // Follow the lever through focusing, then release it to consult the log.
      grasp.copy(knob).applyQuaternion(focus.quaternion).add(focus.position)
        .multiplyScalar(scale).applyQuaternion(tube.quaternion).add(tube.position)
        .sub(o.root.position).divideScalar(o.root.scale.x)
      const mix=T.MathUtils.lerp,handle=1-reading
      grip.set(-.012,.035,-.005).applyQuaternion(nib.quaternion).add(nib.position)
        .sub(o.root.position).divideScalar(o.root.scale.x)
      o.pose({time:f.t,sit:.85*seated,lean:seated*(.82+.1*reading+.04*scribble-.37*Math.sin(pi*reading)),
        turn:-1.07*reading*seated,
        look:seated*(.14-.63*reading-.19*wave(phase,13,13.35,13.6,14.4)-angle*.1),
        reach:.55*seated,paw:[mix(.029,mix(mix(.06,grip.x,writing),grasp.x,handle),seated),
          mix(.045,mix(mix(.043,grip.y,writing),grasp.y,handle),seated),
          mix(.019,mix(mix(.043,grip.z,writing),grasp.z,handle),seated)]})
    }
  }
}

// Either target can start this one shared encounter. A visitor holding a
// pointer still, turning the globe or revisiting the garden never starts it.
function curiousSheep(stage:T.Group,dome:T.Mesh){
  // Keep the resting fleeces clear of the brass rim at the eastern edge
  // of the garden. Nose takes the longer diagonal to the same glass pane.
  const flock=group(stage,-.25,-.013,.17)
  hit(flock,'sheep')
  ball(flock,0xb68b59,0,-.055,.012,.254,.111,.21)
  // Keep the padded target on the patch between the two animals. Invisible
  // geometry participates in raycasting only and casts no shadow.
  const patch=new T.Mesh(new T.SphereGeometry(1,10,6),
    new T.MeshBasicMaterial({transparent:true,opacity:0,depthWrite:false,colorWrite:false}))
  patch.scale.set(.108,.065,.074)
  patch.position.set(0,.026,.008)
  flock.add(patch)
  const sheep=[-1,1].map(s=>{
    const root=group(flock)
    root.name=s===1?'Nose':'Grazer'
    const fleece=group(root)
    ball(fleece,0xffefcf,0,.036,0,.083,.061,.064)
    for (const dir of [-1,1]){
      ball(fleece,0xfff5df,.003,.052,dir*.014,.049,.036,.038)
      box(fleece,ink,.018*dir,.017,0,.012,.033,.031)
    }
    fuse(fleece)
    const head=group(root,.026,.046,-.007)
    ball(head,0x513f42,.006,0,0,.037,.04,.038)
    ball(head,0x302937,.022,-.004,0,.017,.018,.021)
    fuse(head)
    const ears=[-1,1].map(dir=>{
      const ear=ball(head,ink,0,.013,.018*dir,.013,.032,.011)
      ear.rotation.x=dir*1.14
      return ear
    })
    return {root,head,ears}
  })
  // The pane remains tappable except where wool is visible through it.
  // Opaque foreground and the brass rim keep the engine's normal depth order.
  const touch=[patch,...sheep.map(item=>item.root)]
  dome.raycast=(ray,hits)=>{
    if(!ray.intersectObjects(touch,true).length)T.Mesh.prototype.raycast.call(dome,ray,hits)
  }
  let elapsed=Infinity,lastTap=-Infinity
  return (f:Frame,open:number)=>{
    const sinceTap=Math.min(f.age('sheep'),f.age('rose'))
    const tap=f.t-sinceTap
    if(tap>lastTap+1e-6){
      lastTap=tap
      if(elapsed>=3.4)elapsed=0
    }
    if(f.focus!=='turn'&&f.near(4.5,5.25))elapsed+=f.dt
    const age=elapsed
    const raised=wave(age,0,.19,1.96,2.38)
    const approach=wave(age,.35,1.23,1.58,2.69)
    const graze=wave(age,1.57,1.91,2.82,3.32)
    sheep.forEach(({root,head,ears},i)=>{
      const dir=i?1:-1
      const move=i?approach:0
      const step=Math.abs(Math.sin(move*pi*2))
      root.position.set(dir*.048+move*(.051-.019*open),
        -.006+.007*step+.005*raised,.012-move*.113)
      root.rotation.y=(i?.76:.33)+move*.35-(i?0:graze*.57)
      head.rotation.z=.38*raised-(i?0:1.04*graze)
      head.position.y=.044+.008*raised-(i?.008*move*open:.022*graze)
      for(let j=0;j<2;j++)ears[j].rotation.x=(j?1:-1)*(1.14-.85*raised)
    })
    return age
  }
}

// A cut through the bank, open at the walking end. The crown and both
// flanks are separate pieces so the dark opening has real depth.
function burrow(stage:T.Group,wood:boolean){
  const den=group(stage,wood?.154:.259,wood?.041:.028,wood?-.19:.19)
  den.name=wood?'Hollow log':'Sandstone den'
  if(!wood)ball(stage,0xb88959,.26,-.063,.132,.276,.082,.343)
  // The bank rises behind the opening. A mound of packed bedding brings
  // the curled head and chest up onto that shelf instead of through it.
  ball(stage,wood?0x756044:0xb47749,den.position.x,wood?-.021:-.038,wood?-.156:.153,.19,.09,.207)
  if(wood)den.rotation.y=pi
  for(const s of [-1,1]){
    box(den,wood?0x70442c:0xba8455,s*.087,-.018,0,.026,.13,.195)
    box(den,wood?0x875434:0xd69b65,s*.07,.059,0,.062,.025,.201).rotation.z=-s*.69
    if(wood){
      for(const x of [.027,.068,.096])
        box(den,oak,s*x,.092-x*x*5,.007,.012,.014,.194)
    }else{
      ball(den,0xb17a52,s*.115,-.011,.005,.081,.129,.19)
      ball(den,0xe6ac61,s*.098,.047,-.021,.067,.056,.145)
    }
  }
  box(den,wood?0x98603f:0xd19968,0,.085,0,.104,.024,.204)
  box(den,wood?0x462e25:0x593842,0,-.015,.104,.165,.172,.013)
  fuse(den)
}

function roseGarden(world:T.Group):Update {
  const stage=anchor(world,127.5,-15,-6)
  stage.scale.setScalar(1.11)
  const sand=group(stage)
  ball(sand,0xc79969,0,-.034,.006,.56,.091,.368)
  ball(sand,0xffd294,-.032,-.023,-.01,.473,.082,.296)
  const plant=group(stage,-.057,.018,0)
  hit(plant,'rose')
  band(sand,brass,-.057,.021,0,.072,.005)
  const stem=group(plant)
  beam(stem,0x486736,0,0,0,-.003,.094,.018,.009)
  for(const sign of [-1,1]) ball(stem,0x95ab4c,sign*.021,.047+sign*.01,.006,.064,.014,.025).rotation.z=.62*sign
  const bloom=group(plant,-.003,.096,.018)
  for(let i=0;i<7;i++) {
    const a=i*2*pi/7
    const petal=ball(bloom,i%2?0xff4541:0x9d1833,.025*Math.cos(a),-.004,.025*Math.sin(a),.044,.045,.036)
    petal.rotation.z=-Math.cos(a)*.37
  }
  for(let i=0;i<4;i++) {
    const a=i*pi/2+.5
    ball(bloom,i%2?0xff5754:0xd52838,.01*Math.cos(a),.016,.01*Math.sin(a),.029,.041,.028)
  }
  ball(bloom,0x84132b,0,.03,0,.014,.017,.014)
  fuse(bloom)
  fuse(stem)
  bloom.traverse(m=>{
    if(m instanceof T.Mesh){
      m.material.emissive.setHex(0xae0413)
      m.material.emissiveIntensity=.28
    }
  })
  const glass=group(plant,-.072,.002,0)
  glass.name='Bell'
  const dome=new T.Mesh(new T.LatheGeometry([
    new T.Vector2(.068,0),new T.Vector2(.068,.089),new T.Vector2(.061,.111),
    new T.Vector2(.045,.127),new T.Vector2(.025,.137),new T.Vector2(0,.141)
  ],24),new T.MeshBasicMaterial({transparent:true,opacity:.085,color:0xbbe8f9,side:T.DoubleSide,depthWrite:false}))
  dome.position.x=.072; glass.add(dome)
  band(glass,gold,.072,.003,0,.069,.004)
  ball(glass,gold,.072,.146,0,.019,.016,.019)
  const sheen=beam(glass,cream,.113,.063,-.054,.107,.111,-.051,.004)
  luminous(sheen,0xfff1de)
  const print=ball(glass,cream,.006,.029,.019,.004,.012,.014)
  print.rotation.y=.28
  print.name='Nose print'
  const wet=ball(plant,0x925935,0,.001,0,.104,.003,.094)
  const jug=group(stage,.045,.04,-.048)
  ball(jug,0x337bac,0,0,0,.046,.048,.045)
  cyl(jug,0x579abc,0,.022,0,.032,.015,.032)
  beam(jug,0x4788ad,0,-.006,0,-.042,.022,0,.016)
  band(jug,0x4788ad,.022,.007,0,.014,.005).rotation.x=0
  fuse(jug)
  const drop=ball(stage,0x79c6d0,0,0,0,.009,.019,.01)
  const cactus=group(sand,-.157,-.04,.216)
  cyl(cactus,0x607a4d,0,.06,0,.042,.127,.042)
  for(const side of [-1,1]){
    beam(cactus,0x739256,0,.043,0,.038*side,.06,0,.023)
    cyl(cactus,0x739256,.038*side,.072+side*.009,0,.024,.05,.024)
  }
  burrow(stage,false)
  fuse(sand)
  const glow=halo(plant,.081,.064,.024,.352,0xf4974b)
  const lanternFoot=group(stage,.005,.018,.065)
  cyl(lanternFoot,brass,0,.004,0,.039,.009,.039)
  luminous(cyl(lanternFoot,cream,0,.018,0,.025,.02,.025),0xffcf72)
  cyl(lanternFoot,brass,0,.032,0,.034,.006,.034)
  fuse(lanternFoot)
  const sheep=curiousSheep(stage,dome)
  const keeper=mink(stage,0xdf7e40)
  hit(keeper.root,'rose')
  const bounce=lamplight(keeper.root)
  const path=commute(keeper,'Sable',()=>[
    [.174,.004,.008],[.244,-.012,.03],[.259,-.005,.077],[.259,.01,.127],
  ])
  shadow(stage,.114,0,.075,.038,.018)
  let t=0,last=0,enRoute=false
  return f=>{
    const elapsed=f.elapsed('rose')
    if(!enRoute)t+=elapsed-last
    last=elapsed
    const q=path(f,f.routine(1.1)<8.5||f.routine(1.1)>=16.5,.124-.024*ease(t,7.6,9.33),0,pi,.014)
    enRoute=q>0
    glow.material.opacity=(1-f.day)*.56
    bounce(.11*(1-f.day))
    const pour=wave(t,4.4,6.1,6.7,7.6)*(1-ease(q,0,.13))
    const open=1-ease(q,0,.22)
    const age=sheep(f,open)
    const tilt=wave(age,0,.35,1.54,2.31)
    const save=wave(age,1.05,1.44,2.11,2.77)*open
    glass.rotation.z=open*(1.42-.45*tilt-1.42*wave(age,1.56,2.14,2.92,3.39))
    glass.rotation.z=Math.max(0,glass.rotation.z)
    stem.rotation.z=-open*(.22+.16*wave(t,1.8,3.1,10,12.9)-.08*f.linger('rose'))
    bloom.position.set(-.003,.096,.018).applyQuaternion(stem.quaternion)
    bloom.rotation.z=stem.rotation.z+.11
    bloom.rotation.x=.48
    jug.position.set(.045-.04*pour,.04+.037*pour,-.048+.025*pour)
    jug.rotation.z=1.28*pour
    wet.scale.set(.104,.003,.094).multiplyScalar(Math.max(.001,wave(t,6.36,7.42,75,97)))
    drop.visible=!q&&t>=6&&t<6.45
    drop.position.set(-.03,.048-.029*ease(t,6,6.45),-.022)
    print.visible=Number.isFinite(age)&&age>1.3
    keeper.root.position.x-=.027*save
    if(!q){
      keeper.pose({time:f.t,sit:.85-.68*Math.max(save,pour),lean:.11+.73*Math.max(pour,save)+.17*tilt,reach:Math.max(pour,save),
        turn:.54*pour-.25+.22*ease(t,1.78,2.52),look:-.46*pour+.23*ease(t,10,13)-.16*ease(t,14,16)})
    }
  }
}
function grove(world:T.Group):Update {
  const stage=anchor(world,-90,40,8)
  hit(stage,'seed')
  const grove=group(stage)
  ball(grove,0x92815d,0,-.026,0,.465,.067,.264)
  // Two trunks frame the slit. No other vertical immediately behind the shell.
  for(const s of [-1,1]){
    const x=s*.261
    const canopy=windsweptTree(grove,1,7+s)
    canopy.position.set(x,-.023,-.111)
    canopy.scale.setScalar(1+s*.093)
    canopy.rotation.y=s>.5?.54:-.12
    for(let i=0;i<6;i++){
      const a=i*-1.7
      ball(grove,i%2?0x617333:0x85953d,x+.042*Math.cos(a),.012,.003+.028*Math.sin(a),.035,.083,.035).rotation.z=Math.sin(a)
      ball(grove,cream,x*.76+.02*Math.cos(a),.019,.063+.029*Math.sin(a),.013,.018,.013)
    }
  }
  burrow(stage,true)
  fuse(grove)
  const core=ball(stage,cream,0,.056,0,.087,.11,.08)
  const scales=[-1,1].map(s=>{
    const g=group(stage,s*.022,.022,0)
    ball(g,0x51405e,s*.018,.047,0,.069,.118,.123).rotation.z=s*.2
    ball(g,0x836582,s*.013,.087,0,.059,.047,.097).rotation.z=s*.46
    ball(g,0xac8389,s*.047,.048,.016,.014,.078,.018).rotation.z=s*.16
    fuse(g)
    return g
  })
  const feather=group(stage)
  ball(feather,0xe6ddb6,0,0,0,.016,.081,.013).rotation.z=.22
  beam(feather,brass,.012,-.052,0,-.002,.016,0,.004)
  fuse(feather)
  const glint=halo(stage,0,.097,.043,.179,0xffac54)
  luminous(core,0xffc767)
  shadow(stage,0,0,.085,.075,.009)
  const fern=mink(stage,0xd9753d,.95)
  const bounce=lamplight(fern.root)
  const path=commute(fern,'Fern',(x,z)=>{
    // If bedtime catches Fern on the far side, go around the split seed
    // before slipping into the hollow log on its eastern edge.
    const steps:Waypoint[]=[]
    for(let a=Math.atan2(z,x)-.41;a>.08;a-=.41)
      steps.push([.15*Math.cos(a),-.004,.15*Math.sin(a)])
    if(z>.03||x<0)steps.push([.152,0,0])
    steps.push([.154,-.003,-.05],[.154,.012,-.081],[.154,.027,-.126])
    return steps
  })
  let last=0,t=0,enRoute=false
  return f=>{
    const elapsed=f.elapsed('seed'),age=f.age('seed')
    if(!enRoute)t+=elapsed-last
    last=elapsed
    const approach=ease(t,0,2.1), u=ease(t,5.48,8.6)
    const listen=wave(t,2.2,3.8,5.1,5.8)
    const a=pi*(1-u)
    const x=(.171-.033*approach+.024*wave(t,5,5.7,7.88,8.6))*Math.cos(a)
    const z=.132*Math.sin(a)
    const q=path(f,f.routine(1.64)<f.dusk+2.25&&f.routine(1.64)>=f.dawn+1.5,x,z,-pi*u)
    enRoute=q>0
    bounce((1-f.day)*.079)
    const left=.57*wave(t,8.2,8.86,9.3,10.22)+.38*wave(age,0,.12,.43,.65)+.09*f.linger('seed')
    const right=.43*wave(t,4.43,5.2,7.66,8.14)+.49*wave(age,.5,.92,1.31,1.74)
    scales[0].rotation.z=left
    scales[1].rotation.z=-right
    core.scale.y=.11+.012*(left+right)
    glint.material.opacity=.64+.38*(left+right)
    feather.visible=age>.55&&age<3.25
    if(feather.visible){
      const v=ease(age,.55,3.25)
      feather.position.set(-.244*v,.111+.125*Math.sin(v*pi),-.053*v)
      feather.rotation.z=-.42+v*5.7
      feather.scale.setScalar(1-ease(v,.88,1))
    }
    if(!q){
      const walking=wave(t,0,.24,1.8,2.24)+wave(t,5.45,5.98,8.1,8.6)
      const tilt=wave(age,.39,.69,1.4,2.11)
      fern.pose({time:f.t,lean:.53+.4*listen,walk:walking,step:(.068*approach+.436*u)*2*pi/.085,
        sit:ease(t,10.03,11.31),reach:wave(t,1.66,2.16,2.65,3.3),turn:.66*listen-.69*tilt,
        look:-.32*listen+.28*wave(t,5.02,5.29,5.6,6.12)+.4*tilt})
    }
  }
}

// A small irregular slab, chipped on the exposed corners and split along the grain.
// The same cut is used for the studio's masonry and outcrops at the water's edge.
function slab(parent:T.Group,x:number,y:number,z:number,w:number,h:number,depth:number,angle:number,tone:number,seed:number){
  const rock=group(parent,x,y,z)
  rock.rotation.y=angle
  const section=[
    [-.42,-.49],[.23,-.52],[.51,-.29],[.48,.29],[.29,.49],[-.31,.53],[-.52,.23],[-.51,-.28]
  ]
  const pts:number[]=[],colors:number[]=[]
  const color=new T.Color(tone)
  const face=(a:T.Vector3,b:T.Vector3,c:T.Vector3,light:number)=>{
    for (const v of [a,b,c]) {
      pts.push(v.x,v.y,v.z)
      colors.push(color.r*light,color.g*light,color.b*light)
    }
  }
  let prev:T.Vector3[]=[]
  for(const [rise,scale,gain] of [[-.5,.94,.52],[.24,1,.78],[.51,.85,1.04]]){
    const row=section.map(([u,v],i)=>new T.Vector3(w*(u*scale+.042*Math.sin(i+seed)),
      h*(rise+.08*Math.cos(seed+4*i)),depth*(v*scale+.051*Math.sin(i*4.3+seed))))
    if(prev.length)for(let i=0;i<row.length;i++){
      const j=(i+1)%row.length
      face(prev[i],row[i],row[j],gain)
      face(prev[i],row[j],prev[j],gain*.95)
    }
    prev=row
  }
  const center=new T.Vector3(0,h*.53,0)
  for(let i=0;i<prev.length;i++)face(center,prev[(i+1)%prev.length],prev[i],1.14)
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(pts,3))
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  geo.computeVertexNormals()
  rock.add(new T.Mesh(geo,new T.MeshLambertMaterial({vertexColors:true})))
  return rock
}

function terrace(workshop:T.Group) {
  // The desk sits in a small sunken yard. The retaining courses wrap the two
  // sides, opening toward the footpath at the threshold.
  const base=group(workshop)
  slab(base,0,-.086,.1,.572,.129,.529,.01,0x885940,1)
  slab(base,0,-.016,.094,.59,.02,.537,-.025,0xbc8659,2)
  const palette=[0x9a705b,0xc09772,0x674945,0xac8873,0x89654f]
  let seed=5
  for(const side of [-1,1]){
    for(let k=0;k<4;k++){
      const start=-.1+.024*(k%2)
      for(let j=0;j<5;j++){
        if(j<k-1 || (j===0 && k>1) || (j<3&&side===1&&k===3))continue
        const z=start+j*.081
        const x=side*(.285+.012*k-.034*(j===4?1:0))
        slab(base,x,-.083+k*.043,z,.083,.045,.089,(j===4?.68:.12)*side,palette[seed%5],seed++)
      }
    }
    for(let i=0;i<2;i++){
      const x=side*(.119+i*.068)
      slab(base,x,-.037,-.137,.085,.081,.064,(.14+i*.39)*side,0xab8063,seed++)
    }
    slab(base,side*.301,-.042,.19,.099,.151,.182,-side*.27,0x695a4c,seed++)
    slab(base,side*.31,.028,.193,.096,.051,.157,-side*.27,0x81783c,seed++)
    for(let j=0;j<3;j++)
      slab(base,side*(.209+j*.018),-.073+j*.016,-.082+j*.035,.085,.083,.05,side*.27,0x826656,seed++)
  }
  // Worn stone steps disappear below the grass. Dark reveals under the noses
  // keep the rise readable at the apparent scale of a finger.
  for(let i=0;i<3;i++){
    const y=-.016-i*.025
    slab(base,-.028*i,y,-.132-i*.037,.151+.005*i,.032,.055,-.17*i,i%2?0xa5805c:0xc39773,seed++)
  }
}

function studio(world:T.Group):Update {
  const stage=group(anchor(world,-135,-16,12,.044),0,0,-.052)
  hit(stage,'studio')
  const set=group(stage)
  set.name='Studio'
  const workshop=group(set)
  const yard=group(set)
  workshop.name='Studio walls and workbench'
  yard.name='Studio terrace'
  terrace(yard)
  fuse(yard)
  const reflected=lamplight(yard)
  const wall=group(workshop,0,0,.307)
  // Recess both doorways into the façade. The last tail clears the sill
  // before the glazed panels slide back over it.
  box(wall,0x95513c,0,.053,.175,.358,.209,.014)
  box(wall,0x95513c,0,.144,.036,.358,.028,.227)
  box(wall,0x95513c,0,.052,.035,.026,.164,.224)
  box(wall,0x613c38,0,-.08,.049,.358,.16,.252)
  for(const side of [-1,1])box(wall,0x95513c,side*.172,.053,.049,.014,.169,.252)
  for(const x of [-.14,-.046,.045,.14]) box(wall,oak,x,.064,-.081,.018,.193,.018)
  for(const s of [-1,1]){
    const roof=group(wall,s*.082,.182,.042)
    roof.rotation.z=-s*.474
    box(roof,0x345260,0,0,0,.203,.029,.307)
    for(let i=0;i<8;i++) box(roof,0x4c7270,0,.014,i*.041-.145,.203,.008,.008)
    box(roof,0xbe7c48,0,0,-.15,.203,.032,.011)
  }
  box(wall,oak,0,.155,.042,.145,.069,.229).rotation.z=.29
  box(wall,0x7d4638,-.091,.191,.057,.044,.115,.043)
  box(wall,0xba7451,-.091,.243,.057,.054,.021,.054)
  const doors=[-1,1].map(side=>{
    const x=side*.09
    const panel=group(set,x,0,.224)
    panel.name=side===1?'Loft door':'Study door'
    box(panel,ink,0,.055,0,.076,.133,.008)
    box(panel,brass,0,.096,-.014,.007,.052,.006)
    box(panel,brass,0,.096,-.014,.067,.007,.006)
    box(wall,oak,x,.127,-.09,.091,.012,.014)
    box(wall,oak,x,-.01,-.131,.084,.013,.105).rotation.x=.06
    fuse(panel)
    const pane=box(panel,cream,0,.093,-.008,.061,.043,.005)
    luminous(pane,side===1?0xffd075:0xffae51)
    return {panel,pane}
  })
  const lower=doors[0].pane,upper=doors[1].pane
  const desk=group(workshop,0,0,-.058)
  for(const x of [-.023,.023]){
    box(desk,oak,x,.014,0,.021,.081,.099)
    box(desk,ink,x,.052,0,.044,.008,.123)
  }
  for(const z of [-1,0,1]) box(desk,z?0xb97043:0xd1925d,0,.057,z*.041,.326,.012,.04)
  box(desk,oak,.152,.107,.01,.013,.125,.013)
  box(desk,oak,.135,.166,.01,.049,.008,.013)
  cyl(desk,0x43736d,.122,.149,.01,.065,.028,.065)
  cyl(desk,gold,.122,.134,.01,.071,.007,.071)
  const bulb=ball(set,cream,.122,.126,-.048,.041,.028,.041)
  luminous(bulb,0xffed95)
  const light=halo(stage,.122,.111,-.048,.379,0xff8631)
  const leftGlow=halo(stage,-.09,.104,.204,.25,0xff9f40)
  const rightGlow=halo(stage,.09,.104,.204,.25,0xff9f40)
  // Ink diagram of the cuff pinned to the corner of the table.
  const sheet=group(desk,.11,.066,-.017)
  sheet.rotation.y=.17
  box(sheet,cream,0,0,0,.062,.002,.068)
  box(sheet,oak,0,.002,0,.027,.001,.02)
  for(let i=-2;i<=2;i++) box(sheet,oak,.006*i,.002,-.016,.004,.001,.019-.001*i*i).rotation.y=-.14*i
  box(sheet,oak,-.016,.002,0,.004,.001,.02).rotation.y=.8
  fuse(workshop)
  const board=group(set,-.061,.079,-.063)
  board.name='Drawing board'
  board.rotation.x=-.24
  box(board,0x263244,0,0,0,.114,.008,.079)
  for(const s of [-1,1]) box(board,gold,0,.003,.038*s,.114,.005,.004)
  fuse(board)
  const tiles=[-1,0,1].map(i=>box(board,i===0?0xe7774d:0xf9cd7b,.036*i,.007,i?.011:-.012,.017,.007,.017))
  const lines=[-1,1].map(s=>{
    const line=group(board,0,.006,-.012)
    line.rotation.y=s>0?-.568:pi+.568
    box(line,cream,.021,0,0,.042,.003,.003)
    return line
  })
  const flask=group(set,.034,.064,-.034)
  flask.name='Studio flask'
  cyl(flask,brass,0,.004,0,.058,.008,.058)
  ball(flask,0x8257b9,0,.032,0,.067,.061,.067)
  cyl(flask,0x9d87c3,0,.063,0,.022,.021,.022)
  fuse(flask)
  const stopper=cyl(flask,gold,0,.074,0,.028,.013,.028)
  const gleam=halo(flask,0,.033,-.023,.121,0xd7b5ff)
  const embers=[-1,0,1].map(i=>{
    const g=group(flask)
    luminous(box(g,cream,0,0,0,.012,.012,.012),i===0?0xff9f77:0xffe6ad)
    return g
  })
  const artist=mink(stage,0xd97937,.96)
  const fox=mink(stage,0xfff0d7,.92)
  const bounce=lamplight(artist.root)
  const wood=lamplight(workshop)
  const ears=[-1,1].map(s=>{
    const g=group(fox.head,-.006,.013,.015*s)
    const ear=new T.Mesh(new T.ConeGeometry(.017,.059,5),new T.MeshLambertMaterial({color:0xfff3da,flatShading:true}))
    g.add(ear);ear.position.y=.024
    ball(g,0xe7a693,.007,.021,0,.011,.036,.017)
    g.rotation.x=.46*s;fuse(g)
    return g
  })
  // Two straight aisles. With the supports under the centre of the desk,
  // the full length of either tail fits beneath the table when turning.
  const porch=(side:number):Waypoint[]=>[
    [side*.09,.003,.132],[side*.09,.003,.2],[side*.09,.004,.256],[side*.09,.004,.377],
  ]
  const leaveLeft=commute(artist,'Sienna',()=>porch(-1),'studio')
  const leaveRight=commute(fox,'Fennec',()=>porch(1),'studio')
  return f=>{
    const t=f.elapsed('studio'), age=f.age('studio')
    const q=leaveLeft(f,f.routine(1.24)>=7.75&&f.routine(1.24)<22,-.09,.073,1.05)
    const r=leaveRight(f,f.routine(1.82)>=8.5&&f.routine(1.82)<23+2/3,.09,.073,pi-1.05)
    const left=wave(q,.035,.23,.935,.999),right=wave(r,.035,.23,.935,.999)
    doors[0].panel.position.x=-.09+.083*left
    doors[1].panel.position.x=.09-.083*right
    doors[1].panel.position.z=.224-.023*right
    const flame=1-ease(r,.7,1)
    lower.visible=q<.72
    upper.visible=bulb.visible=flame>0
    bounce((1-f.day)*flame*.119)
    wood((1-f.day)*flame*.042)
    reflected((1-f.day)*flame*.011)
    leftGlow.visible=lower.visible&&left<.12
    rightGlow.visible=upper.visible&&right<.12
    light.material.opacity=.83*flame
    const lift=wave(age,.37,1.16,3.44,4.77)*flame
    gleam.material.opacity=.31+.44*lift
    stopper.position.y=.074+.03*lift
    stopper.position.x=.03*lift
    ears[1].rotation.x=.46-.48*wave(age,0,.14,.56,1.03)-.23*f.linger('studio')
    for(const ear of ears)ear.rotation.z=.95*ease(r,.18,.36)
    embers.forEach((g,i)=>{
      const s=i-1
      g.position.set(s*(.012+.031*lift),.033+(.111+.03*Math.abs(s))*lift,-.032)
      g.rotation.z=.7*s+3.1*lift
      g.scale.setScalar(.28+.74*lift)
    })
    lines[0].scale.x=Math.max(.001,ease(t,.44,2.8))
    lines[1].scale.x=Math.max(.001,ease(t,6.0,8.25))
    tiles[2].rotation.y=pi/2*ease(t,4.66,5.66)
    tiles[2].position.x=.046-.01*ease(t,5.55,7.3)
    board.rotation.y=-.38*ease(t,12.33,14.4)
    if(!q){
      const paint=wave(t,0,.55,2.77,3.66)+wave(t,5.8,6.6,8.3,9)
      artist.pose({time:f.t,lean:.2+.54*paint+.48*wave(t,9.1,9.66,10.62,11.5),
        look:-.25+.31*lift+.2*wave(t,3.1,3.54,4.39,5),reach:.65*paint,sit:.5*ease(t,14,16),
        farPaw:[.047+.03*paint,.059+.017*paint,-.016]})
    }
    if(!r){
      const step=wave(age,3.3,3.6,4.6,5.19)
      fox.pose({time:f.t,lean:.54-.35*lift,turn:-.32*wave(t,3,4,6,7),look:-.23+.6*lift,
        reach:.7,walk:.15*step,step:4*pi*ease(age,3.25,4.95)})
    }
  }
}

// The lake sits under two opposing shelves. On the north side a shoulder of
// slate rises from the water. Across from it the shelf has eroded into gravel.
function shores(world:T.Group,curve:T.CatmullRomCurve3){
  const d=pi/180
  const pts:number[]=[],colors:number[]=[]
  const face=(a:T.Vector3,b:T.Vector3,c:T.Vector3,shade:T.Color)=>{
    for (const v of [a,b,c]) {
      pts.push(v.x,v.y,v.z)
      colors.push(shade.r,shade.g,shade.b)
    }
  }
  const tone=new T.Color()
  for(const side of [-1,1]){
    const north=side===1
    let prev:T.Vector3[]=[]
    for(let i=0;i<=52;i++){
      const t=i/52,p=curve.getPoint(t),tangent=curve.getTangent(t)
      const right=new T.Vector2(-tangent.y,tangent.x*Math.cos(p.y*d)).normalize()
      const ripple=1+.075*Math.sin(i*.76+side*4)+.028*Math.sin(i*2.7+.35*(north?10:1))
      const edge=p.z*ripple
      const soften=ease(p.z,.08,3.8)
      const cliffs=north ?
        .18+.94*wave(t,.017,.145,.268,.354)+.57*wave(t,.35,.45,.51,.575)+.81*wave(t,.56,.63,.694,.782) :
        .08+.62*wave(t,.07,.17,.22,.35)+.30*wave(t,.39,.45,.54,.67)+.24*wave(t,.76,.82,.86,.92)
      // Discontinuities interrupt the seam where a sliver of rock broke away.
      const shear=1+.12*Math.sin(i*.76+side)+.10*Math.sin(i*1.41)+.078*Math.sin(i*2.7)
      const rise=soften*cliffs*shear
      const width=(.29+Math.min(.83,cliffs))*(.91+.14*Math.sin(i*.96))*soften
      const bands=[
        // Offset in degrees, radial lift, colour of the following strip
        [-.94,-.004,0x334557],
        [-.71,.0036,0x374649],
        [-.44,.006+.013*rise,0x4d5659],
        [.18,.009+.019*rise,0x786f65],
        [.41,.008+.028*rise,0x5d5851],
        [.67,.009+.035*rise,0x454451],
        [1.13,.011+.063*rise,0x92867e],
        [1.80,.011+.069*rise,0x51525f],
        [2.02,.008+.086*rise,0x8c8679],
        [2.55,.008+.097*rise,0xa9a087],
        [3.63,.008+.096*rise,0x838860],
        [5.36,.006+.073*rise,0x6a764b],
        [7.6,-.026,0x697549],
      ]
      const row=bands.map(([offset,height],j)=>{
        const x=side*(edge+width*(offset+.18*Math.sin(i*1.8+j*.56)))
        const lon=d*(p.x+x*right.x/Math.cos(p.y*d)), lat=d*(p.y+x*right.y)
        const variation=.0037*rise*Math.sin(i*.78+j*1.14)
        const r=1+height+variation-.016*(1-soften)
        return new T.Vector3(r*Math.cos(lat)*Math.sin(lon),r*Math.sin(lat),r*Math.cos(lat)*Math.cos(lon))
      })
      if(i)for(let k=0;k<row.length-1;k++){
        const gain=1+.16*Math.cos(.98*i+.27*k)+.1*Math.sin(i*.28+side)
        tone.setHex(bands[k][2]).multiplyScalar(gain)
        const a=prev[k],b=row[k],c=row[k+1],e=prev[k+1]
        if(north){
          face(a,b,c,tone)
          face(a,c,e,tone.multiplyScalar(.94))
        }else{
          face(a,c,b,tone)
          face(a,e,c,tone.multiplyScalar(.95))
        }
      }
      prev=row
    }
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(pts,3))
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  geo.computeVertexNormals()
  const shelf=group(world)
  shelf.add(new T.Mesh(geo,new T.MeshLambertMaterial({vertexColors:true})))
  // Detached plates at the foot of the cliff are aligned with their source.
  for(const [lon,lat,yaw,w,h,depth,tone] of [
    [153,21.1,-32,.073,.043,.061,0x747678],
    [151,21.6,-25,.041,.028,.043,0x857867],
    [160.7,25.9,-24,.102,.069,.061,0x898680],
    [166.2,21.55,-25,.069,.044,.053,0x847968],
    [168.1,20.45,-28,.037,.03,.046,0x928979],
    [169.4,20.4,-12,.027,.02,.031,0x978e84],
    [180.8,19.05,-28,.051,.065,.046,0x847567],
    [182.5,18.1,-16,.103,.071,.068,0x7f7f70],
    [184.9,17.2,-6,.05,.024,.038,0x7d7871],
    [167.9,8.48,-18,.063,.029,.045,0x8d8376],
    [168.8,7.06,-14,.039,.018,.036,0x777a72],
    [193.3,7.53,34,.053,.031,.044,0x988875],
  ]){
    const a=anchor(shelf,lon,lat,yaw)
    slab(a,0,.002,0,w,h,depth,0,tone,lon).rotation.x=.12
  }
  fuse(shelf)
}

function crescent(world:T.Group) {
  // Longitude, latitude, half-width. Keep longitude continuous over the date line.
  const c=new T.CatmullRomCurve3([
    [146,28,0],[150,25.6,3.7],[157,22,5.1],[167,15.4,6.1],
    [177,10.5,9.5],[187,9.3,6.9],[194,11.4,4.2],[198,14.2,0]
  ].map(([x,y,w])=>new T.Vector3(x,y,w)))
  shores(world,c)
  const d=pi/180
  const bands=[-1.11,-1,-.925,-.81,-.65,-.31,.18,.54,.77,.89,1,1.1]
  const tints=[0x868071,0x457785,0x87bbb5,0x4ea2af,0x317a99,0x266489,0x205477,0x194869,0x183950,0x132937,0x5a655f]
  const pts:number[]=[],colors:number[]=[]
  const color=new T.Color()
  function tri(a:T.Vector3,b:T.Vector3,c:T.Vector3){
    for (const v of [a,b,c]) {
      pts.push(v.x,v.y,v.z)
      colors.push(color.r,color.g,color.b)
    }
  }
  let prev:T.Vector3[]=[]
  for(let i=0;i<=52;i++){
    const t=i/52,p=c.getPoint(t),tangent=c.getTangent(t)
    const right=new T.Vector2(-tangent.y,tangent.x*Math.cos(p.y*d)).normalize()
    const row=bands.map((b,j)=>{
      const offset=b*p.z*(1+.075*Math.sin(i*.76+b*4)+.028*Math.sin(i*2.7+j*.35))
      const x=d*(p.x+offset*right.x/Math.cos(p.y*d)), y=d*(p.y+offset*right.y)
      return new T.Vector3(Math.cos(y)*Math.sin(x),Math.sin(y),Math.cos(y)*Math.cos(x)).multiplyScalar(Math.abs(b)>1?.999:1.003)
    })
    if(i>0)for(let k=0;k<tints.length;k++){
      color.setHex(tints[k]).multiplyScalar(1+.055*Math.sin(i*1.72+k*2.46))
      tri(prev[k],row[k],row[k+1]);tri(prev[k],row[k+1],prev[k+1])
    }
    prev=row
  }
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(pts,3))
  geo.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  geo.computeVertexNormals()
  const water=new T.Mesh(geo,new T.MeshLambertMaterial({vertexColors:true,emissive:0x06121c}))
  water.name='Moon pool surface'
  world.add(water)
  shinePool(world,water,'moon')
  const silver=group(world)
  for(const [x,y,w] of [[152,25,.017],[165,17,.025],[168,18,.018],[174,6,.037],[177,5,.021],[182,9,.044],[192,13,.019],[189,14,.029]]){
    const a=anchor(silver,x,y,0,.005)
    box(a,0x96d5df,0,0,0,w,.002,.003)
    box(a,0x6ab4cb,.013,0,.012,w*.56,.002,.004)
  }
  // Narrow, offset strips follow the curve of the water with gaps between the crests.
  const ripple=group(world)
  for(const [x,y,w] of [[178,16.9,.021],[176.7,16,.049],[177.3,15.2,.027],[176.7,14,.073],
    [177.9,13.23,.036],[175.4,11.87,.054],[178.7,11.4,.046],[176.8,9.86,.112],[176.2,9.2,.056],
    [175.1,8.52,.083],[179.8,8.22,.044],[177.1,7.55,.058],[175,6.53,.042],[175.7,4.68,.026]]){
    const a=anchor(ripple,x,y,0,.005)
    ball(a,0x8ac4e5,0,0,0,w,.002,.005)
  }
  fuse(ripple)
  ripple.traverse(m=>{
    if(m instanceof T.Mesh){
      m.material.emissive.setHex(0x537fa0)
      m.material.emissiveIntensity=.32
    }
  })
  for(const [x,y,s] of [[170,14,1],[176,8,.67],[184,12,.87],[187,9,.5],[190,10,.64]]){
    const a=anchor(silver,x,y,0,.005)
    const star=ball(a,cream,0,0,0,.011*s,.002,.008*s)
    luminous(star,0xffddb4)
  }
  const bank=anchor(silver,-174,2.8)
  for(let i=0;i<8;i++){
    const x=i*.016-.062,z=.019*Math.sin(i*2.06)
    const h=.048+.027*Math.sin(i*3.82)
    beam(bank,0x8e984a,x,-.003,z,x+.018,h,z,.008)
    ball(bank,0xb9854e,x+.018,h,z,.011,.029,.011).rotation.z=-.31
  }
  fuse(silver)
}

function pool(world:T.Group):Update {
  crescent(world)
  const stage=anchor(world,157.5,22,-18,.004)
  hit(stage,'monolith')
  const rocks=group(stage)
  rocks.name='Monolith'
  // Keep the 1:4:9 silhouette. A single moonlit edge separates the slab
  // from its reflection when viewed from almost directly above.
  box(rocks,0x101220,.026,.153,-.018,.136,.306,.034)
  box(rocks,0x6e8295,.026,.307,-.018,.136,.003,.034)
  box(rocks,0x586f87,.093,.153,-.018,.004,.306,.035)
  box(rocks,0x162f3b,.026,.001,.03,.12,.003,.076).rotation.x=.032
  fuse(rocks)
  const reed=group(stage,-.081,.003,-.049)
  for(let i=-1;i<2;i++) beam(reed,0x8e984a,0,0,0,.026*i,.083-.022*Math.abs(i),0,.007)
  fuse(reed)
  const ring=band(stage,0x9fc3cb,0,.001,0,.071,.002)
  const stars=group(stage)
  for(const s of [-1,1]) luminous(ball(stars,cream,-.052+.014*s,.002,.016*s,.011,.006,.011),0xcde6ef)
  return f=>{
    const age=f.age('monolith')
    reed.rotation.z=.65*wave(age,0,.21,.27,1.33)+.22*f.linger('monolith')
    ring.visible=age<2.1
    ring.scale.setScalar(.1+1.21*ease(age,0,2.1))
    stars.scale.setScalar(1-wave(age,0,.27,2.15,3.69))
  }
}

export function buildNight(world:T.Group):Update{
  const scenes=[observatory(world),roseGarden(world),grove(world),studio(world),pool(world)]
  return frame=>{for(const update of scenes) update(frame)}
}
