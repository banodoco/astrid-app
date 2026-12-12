import * as T from 'three'
import {anchor, ball, box, cyl, ease, fuse, group, hit, place, type Update} from './kit'
import {mink} from './rig'
import {elevation} from './relief'

const pi = Math.PI, rad = pi / 180
const iron = 0x44332a, oak = 0x9c552d, honey = 0xd3904e, endgrain = 0xffce81
const rock = [0x948476,0xb19d83,0xc0ad8e,0x92745f]
const pulse = (t:number,a:number,b:number,c:number,d:number)=>ease(t,a,b)-ease(t,c,d)
function disc(g:T.Group,color:number,x:number,y:number,z:number,r:number,w:number){
  const m=cyl(g,color,x,y,z,2*r,w,2*r)
  m.rotation.x=pi/2
  return m
}

function millwork(world:T.Group){
  const site=anchor(world,1.8,41.25,-7)
  site.name="Water mill"
  hit(site,'mill')
  const banks=group(site)
  // Narrow headrace, two dry stones for the workers, and a weathered timber bearing.
  ball(banks,0x39949b,0,-.013,.002,.187,.055,.274)
  for(const s of [-1,1]){
    const x=s>0?.161:-.18, z=s>0?.106:.012
    ball(banks,rock[1],x,-.011,z,.143,.048,.093).rotateY(s*.33)
    for(let i=0;i<5;i++){
      const dz=-.115+i*.055
      ball(banks,rock[(i+(s+1))%4],s*(.083+Math.sin(i)*.01),-.006,dz,.064,.046,.069).rotateY(i*.63)
    }
    for(let i=0;i<6;i++){
      const dx=x+s*.086*(.85+.15*Math.sin(i*1.25))
      const dz=s>0?-.086+.054*Math.cos(i*1.25):z+.104*Math.cos(i*1.25)
      ball(banks,i%2?0xa9b441:0x819442,dx,-.015,dz,.042,.034,.036)
      if(i%3===(s>0?1:0))ball(banks,0xffcb53,dx,.001,dz,.014,.016,.016)
    }
    box(banks,oak,s*.036,.035,-.086,.014,.083,.018).rotation.z=s*.48
    box(banks,rock[2],s*.06,.011,.078,.042,.034,.039)
    box(banks,oak,s*.06,.054,.078,.021,.081,.021)
    box(banks,iron,s*.06,.04,.078,.024,.008,.024)
  }
  for(let i=0;i<6;i++) box(banks,i%2?0x8bc2ae:0xc9d8bd,Math.sin(i*13)*.045,.014,-.14+i*.047,.006,.003,.026)
  // The cant exposes the spoke pattern from the public camera.
  const housing=group(site,0,.109,-.037)
  housing.rotation.x=-.59
  const wheel=group(housing)
  wheel.name="Mill wheel"
  disc(wheel,iron,0,0,0,.012,.132)
  disc(wheel,oak,0,0,0,.024,.078)
  for(let i=0;i<12;i++){
    const spoke=group(wheel)
    spoke.rotation.z=i*pi/6
    if(i%2===0) box(spoke,honey,0,.052,0,.013,.081,.028)
    box(spoke,i===0?0xffdda0:i%3===0?0xbc6c31:0xd08b4d,0,.098,0,.014,.026,.055).rotation.z=-.2
    for(const side of [-1,1]){
      box(spoke,side===1?0x904120:0x64351d,0,.087,side*.025,.048,.015,.008)
      if(side>0 && i%2===0) disc(spoke,endgrain,0,.087,.031,.004,.004)
    }
  }
  disc(wheel,honey,0,0,.056,.021,.028)
  disc(wheel,endgrain,0,0,.074,.014,.013)
  box(banks,0x734423,0,.085,.078,.147,.018,.021)
  box(banks,honey,.04,.116,.048,.017,.108,.019).rotateZ(.79).rotateX(-.52)
  const pin=group(site,.049,.071,.087)
  disc(pin,iron,0,0,0,.021,.022)
  disc(pin,endgrain,0,0,.014,.013,.01)
  box(pin,0xd97536,.011,.007,.021,.017,.041,.01)
  box(pin,0xffcb76,.011,.024,.021,.023,.009,.013)
  const gate=group(site,0,0,-.116)
  box(gate,oak,0,.014,0,.118,.043,.015)
  box(gate,endgrain,0,.035,0,.139,.009,.023)
  fuse(gate);fuse(pin);fuse(banks);fuse(wheel)
  return {site,wheel,pin,gate}
}

// A continuous grass bank. Its front courses trace the hollow under the sod,
// then rise over the room and fall away into the higher ground behind it.
function turfBank(wall:T.Group){
  const n=20,positions:number[]=[],colors:number[]=[],uv:number[]=[]
  const light=new T.Color()
  function quad(a:T.Vector3,b:T.Vector3,c:T.Vector3,d:T.Vector3,tone:number,gain:number){
    light.setHex(tone).multiplyScalar(gain)
    for(const v of [a,b,c,a,c,d]){
      positions.push(v.x,v.y,v.z)
      colors.push(light.r,light.g,light.b)
      uv.push(.51+v.x*1.52+1.24*v.y,.71+v.z*1.8-.71*v.y)
    }
  }
  const rings:T.Vector3[][]=[]
  const grass=[0x93a347,0x94a44a,0x9eae50,0x9aaa4b,0x96a64a]
  for(let j=0;j<=13;j++){
    const ring:T.Vector3[]=[]
    for(let i=0;i<=n;i++){
      const u=(i-10)/10,k=Math.abs(u),a=Math.max(-1,Math.min(1,u/.7))*pi/2
      const rootY=.077+Math.cos(a)*.093-.115*ease(k,.7,1)
      const rootX=.095*Math.sin(a)
      const frontX=.194*u-.024*k
      const frontY=.204-.011*u-.280*k**2.8+.003*Math.sin(7*i)
      const frontZ=.094+.011*k+.004*Math.cos(i*2)-.038*ease(k,.69,1)
      if(j<=3){
        const w=[0,.38,.82,1][j]
        ring.push(new T.Vector3(rootX+(frontX-rootX)*w,rootY+(frontY-rootY)*w,frontZ-.019*(1-w)))
      }else{
        const t=(j-3)/10
        const rise=.016*Math.sin(pi*t*1.41)-.31*ease(t,.61-.04*k,1)
        const shear=Math.sin(t*pi)*(.028*u-.012+.009*Math.sin(10*t+u))
        const rim=ease(t,0,.21)*(1-ease(t,.66,.94))
        // The root cellar broadens under the sod. Roll the shoulders down
        // close to the edge, with the longer bank running out behind it.
        const crown=.209-.012*u-.287*k**4.9
        const y=frontY+(crown-frontY)*rim+rise
          +(.012*Math.cos(t*7+i*.36)+.004*Math.sin(52*t+2*i))*Math.sin(t*pi)
        const z=frontZ-(.506+.014*Math.cos(i*.61))*t+.057*k*k*t
        ring.push(new T.Vector3(frontX+shear-.025*u*k**2*ease(t,.6,.87),y,z))
      }
    }
    rings.push(ring)
    if(!j)continue
    for(let i=0;i<n;i++){
      const old=rings[j-1]
      const tone=j<2?0x593721:j===2?0x93633b:j===3?0x7b8231:grass[(i+j*3)%grass.length]
      const falloff=1-.32*ease(Math.abs(i-9),4,10)
      quad(old[i],old[i+1],ring[i+1],ring[i],tone,falloff*(1.1+.08*Math.sin(i+j*3)))
    }
  }
  // Three uneven runners hang down over the retaining stones. The leaves
  // follow the actual outer facets of the roof as its shoulder turns.
  const ivy=[0x57722c,0x748b36,0x94a540,0x8a9b39,0x6a8034]
  for(const [row,length] of [[5,7],[6,4],[8,9],[9,5]]){
    const crown=rings[row][18],lip=rings[row][19],edge=rings[row][20]
    let prev=crown.clone()
    for(let i=0;i<length;i++){
      const p=i<4?crown.clone().lerp(lip,(i+1)/4):lip.clone().lerp(edge,(i-3)/7)
      p.x+=.002
      p.z+=.006*Math.sin(i+row)
      const mid=p.clone().lerp(prev,.5)
      const stem=cyl(wall,0x5b6222,mid.x,mid.y,mid.z,.004,p.distanceTo(prev),.004)
      stem.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),prev.sub(p).normalize())
      for(const s of [-1,1]){
        const leaf=ball(wall,ivy[(i*3+row+(s>0?1:0))%5],p.x+.002,p.y+.004*s,p.z+s*.008,.008,.023,.014)
        leaf.rotateX(s*-.67).rotateZ(.27*Math.cos(i))
      }
      prev=p
    }
  }
  const terrain=new T.BufferGeometry()
  terrain.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  terrain.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  terrain.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  terrain.computeVertexNormals()
  // Fine, stationary flecks and wind-scoured patches follow the slope.
  let seed=34873
  const rnd=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  const data=new Uint8Array(160*160*4)
  for(let i=0;i<160*160;i++){
    const x=i%160,y=Math.floor(i/160)
    const wear=Math.sin(x*.15+y*.04)*Math.sin(y*.19)+Math.sin(y*.086+x*.05)
    const fleck=209+72*(rnd()-.5)+14*wear
    data.set([Math.min(255,fleck+8*wear),Math.min(255,fleck),Math.min(255,fleck-16*wear),255],4*i)
  }
  const map=new T.DataTexture(data,160,160)
  map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter
  map.generateMipmaps=true;map.needsUpdate=true
  wall.add(new T.Mesh(terrain,new T.MeshLambertMaterial({map,vertexColors:true,flatShading:true})))
  // A drift of shale breaks through the bank. The bent blades lean away
  // from the stream and leave the lantern and both sightlines to the door clear.
  for(const [i,j] of [[15,8],[16,8],[16,9],[17,9],[4,7],[4,8],[5,7]]){
    const v=rings[j][i]
    const shale=ball(wall,rock[(i+j)%4],v.x,v.y-.006,v.z,.038+rnd()*.023,.025,.024+rnd()*.023)
    shale.rotateZ((i<10?1:-1)*.84).rotateY(-.46+rnd()*.4)
  }
  for(const [i,j] of [[2,6],[4,6],[6,9],[7,9],[12,7],[14,9],[15,7],[16,6],[17,7],[18,8],[9,4],[5,4]]){
    const base=rings[j][i]
    const tuft=group(wall,base.x,base.y-.009,base.z)
    tuft.rotation.z=(10-i)*.112
    for(let k=0;k<6;k++){
      const stem=group(tuft,(rnd()-.5)*.02,0,(rnd()-.5)*.023)
      stem.rotation.z=(rnd()-.28)*1.21
      stem.rotation.x=(rnd()-.5)*1.22
      const len=.02+rnd()*.017
      box(stem,k%2?0x788332:0x5c702b,0,len*.5,0,.005,len,.006)
      box(stem,k%2?0xb7bd54:0x94a741,-.003,len,0,.004,.014,.005).rotateZ(.49)
    }
  }
  // Tangled roots and small patches of chamomile follow the lip, clear of the arch.
  for(const [i,j] of [[5,5],[6,5],[6,6],[9,9],[13,4],[12,4],[13,5],[14,5],[17,6]]){
    const v=rings[j][i]
    const patch=group(wall,v.x,v.y-.002,v.z)
    for(let k=0;k<4;k++){
      box(patch,k%2?0xb9c759:0x78872e,(k-2)*.005,.006,k*.002,.004,.021,.004).rotateZ(.97-k*.42)
    }
    ball(patch,i%3?0xffefb6:0xffbc41,-.005,.015,.006,.011,.008,.01)
    ball(patch,0xffdb81,.007,.012,-.005,.007,.008,.008)
  }
}

function cottage(world:T.Group){
  const home=anchor(world,-40,31,-24)
  home.name="Makers’ cottage"
  hit(home,'mill')
  const wall=group(home)
  // Keep a narrow arched mouth and widen into a sleeping chamber behind it.
  box(wall,iron,0,.044,-.208,.271,.106,.012)
  box(wall,oak,0,-.007,-.054,.275,.024,.309)
  for(const s of [-1,1]){
    box(wall,0x704024,s*.144,.031,-.066,.012,.103,.265)
    ball(wall,0xa97b4d,s*.041,.003,-.03,.083,.01,.115)
    box(wall,0x8e5732,s*.091,.041,.092,.019,.099,.034)
    box(wall,iron,s*.091,.025,.092,.02,.008,.036)
  }
  for(let i=0;i<15;i++){
    const arch=group(wall,0,.079,0)
    arch.rotation.z=(i-7)*pi/14
    box(arch,0x613720,0,.09,.076,.022,.015,.046)
    box(arch,i%2?0x925228:0xa36236,0,.086,.093,.021,.014,.026)
    if(i%3===1) disc(arch,endgrain,0,.086,.108,.003,.003)
  }
  turfBank(wall)
  // Courses of old fieldstone hold the eastern lip. Let the sod and
  // a trailing vine bury the larger stones, leaving the low ones bare.
  const shale=[0x92846a,0xa39577,0x89765f,0x887963,0xb19c78]
  for(let row=0;row<4;row++){
    for(let i=0;i<6;i++){
      const z=-.182+.042*i+(row%2)*.018
      const x=.151+.006*Math.cos(3.2*i+row)-.002*row
      const y=-.017+.029*row+.003*Math.sin(5.1*i+row)
      const block=ball(wall,shale[(2*i+row)%5],x,y,z,.034,.039,.061)
      block.rotateX(.25*Math.sin(i+row)).rotateY(.18*Math.cos(4*i))
    }
  }
  // An old square post, crooked lantern arm and a worn tread on the uphill side.
  box(wall,0x734227,-.156,.069,.14,.012,.176,.015).rotateZ(.07)
  box(wall,honey,-.177,.142,.14,.07,.009,.012).rotateZ(.06)
  box(wall,0x734227,-.169,.126,.14,.009,.043,.009).rotateZ(.77)
  box(wall,iron,-.195,.132,.14,.004,.023,.004)
  for(let i=0;i<7;i++){
    const x=-.15+.043*Math.sin(4.21*i),z=.111-.023*i
    ball(wall,rock[i%4],x,.003,z,.036+.007*i,.03+.001*i,.049)
  }
  ball(wall,rock[2],0,-.011,.132,.19,.031,.072)
  box(wall,honey,.119,.106,.1,.016,.014,.04)
  const mitten=group(home,.119,.106,.12)
  ball(mitten,0xa34129,0,-.021,0,.024,.037,.015)
  ball(mitten,0xa34129,-.012,-.018,0,.014,.018,.014)
  box(mitten,endgrain,0,-.005,0,.025,.01,.018)
  const door=group(home,-.08,.08,.113)
  door.name='Mill door'
  disc(door,0x522f21,.08,0,0,.083,.012)
  for(let i=-4;i<=4;i++) box(door,i%2?0xb36a37:0xa45b2d,.08+i*.017,0,.009,.016,2*Math.sqrt(.078**2-(i*.017)**2),.009)
  for(const y of [-.04,.04]) box(door,iron,.052,y,.016,.067,.009,.008)
  ball(door,endgrain,.136,-.004,.023,.017,.017,.015)
  disc(door,iron,.08,.037,.014,.022,.005)
  const porthole=disc(door,0xffba57,.08,.037,.018,.017,.004)
  porthole.material.emissive.setHex(0xf5831b)
  box(door,oak,.08,.037,.021,.005,.039,.005)
  box(door,oak,.08,.037,.021,.039,.005,.005)
  door.remove(porthole)
  const glow=ball(home,0xffbb46,0,.118,-.193,.081,.06,.02)
  const lamp=box(home,0xffcf53,-.195,.103,.14,.028,.037,.026)
  for(const y of [.082,.123]) box(wall,iron,-.195,y,.14,.034,.006,.031)
  for(const side of [-1,1])box(wall,iron,-.195+side*.014,.103,.152,.003,.037,.003)
  box(wall,0x87512c,-.195,.128,.14,.022,.007,.025)
  fuse(wall);fuse(door);fuse(mitten)
  door.add(porthole)
  return {home,door,mitten,glow,lamp,porthole}
}

type Stop = [number, number, number, number] // elapsed, longitude, latitude, clearance
function local(g:T.Group,t:number,x:number,y:number,z:number,onTrail=false):Stop{
  const p=new T.Vector3(x,y,z).applyQuaternion(g.quaternion).add(g.position)
  // Keep the posed work and bed anchors in their exact planes. The approach
  // stones themselves follow the contour rather than the level of the door.
  const clearance=onTrail?.006:p.length()-1-elevation(p.clone().normalize())
  return [t,Math.atan2(p.x,p.z)/rad,Math.asin(p.y/p.length())/rad,clearance]
}
function buildJourney(site:T.Group,home:T.Group,cora:boolean){
  const stops:Stop[] = cora ? [
    local(site,1.05,-.18,.016,.012),local(site,1.54,-.163,.031,-.088),local(site,1.98,-.085,.031,-.133),
    local(site,2.50,-.008,.024,-.191),local(site,3.04,.16,.021,-.131),
    local(site,3.82,.171,.018,.062),local(site,4.15,.167,.019,.177)
  ]:[local(site,2.73,.161,.016,.106),local(site,3.14,.166,.019,.177)]
  const delay=cora?.94:0
  const side=cora?1:-1
  const path:Stop[]=[
    [3.47,7,32,.007],[4.31,3,25,.007],[5.64,-10,22,.007],
    [6.08,-13.6,17.4,.011],[6.26,-15.5,16.9,.012],
    [6.45,-17,18,.012],[7.73,-23,28,.014],[7.93,-27.1,27.15,.021],
    local(home,8.47,.212,-.016,.092,true),local(home,8.89,.161,-.026,.217,true),
    local(home,9.36,.032,-.026,.258,true),
    local(home,9.78,.001,.009,.161),local(home,10.29,0,.009,.062),
    local(home,11.1,side*.039,.011,-.05)
  ]
  for (const [t,x,y,z] of path) stops.push([t+delay,x,y,z])
  const distance=[0]
  for(let i=1;i<stops.length;i++){
    const [,x,y]=stops[i-1], [,X,Y]=stops[i]
    distance.push(distance[i-1]+Math.hypot((X-x)*rad*Math.cos(rad*(y+Y)/2),(Y-y)*rad))
  }
  const pos=(t:number)=>{
    let i=1
    while(i<stops.length-1 && t>stops[i][0])i++
    const [a,x,y,h]=stops[i-1], [b,X,Y,H]=stops[i]
    const v=Math.max(0,Math.min(1,(t-a)/(b-a)))
    const arc=x===-17?.043*Math.sin(pi*v):0
    return {lon:x+(X-x)*v,lat:y+(Y-y)*v,h:h+(H-h)*v+arc,s:distance[i-1]+(distance[i]-distance[i-1])*v}
  }
  const initial=cora?-7:173
  const stance=site.quaternion.clone()
  if(!cora) stance.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),pi))
  const angles=stops.slice(1).map(([,X,Y],i)=>{
    const [,x,y]=stops[i]
    return Math.atan2(Y-y,(X-x)*Math.cos(rad*(y+Y)/2))/rad
  })
  const turn=(from:number,to:number,w:number)=>from+(((to-from+900)%360)-180)*w
  const wheelTurn=turn(initial,angles[0],1)>initial?-180:180
  const probe=new T.Vector3()
  const support=(g:T.Group,x:number,z:number,y=0)=>{
    probe.set(x,y,z).applyQuaternion(g.quaternion).add(g.position)
    const r=probe.length()
    return 1+elevation(probe.normalize())-r
  }
  return (g:T.Group,t:number,returning:number)=>{
    const p=pos(t),a=pos(t-.165),b=pos(t+.165)
    const travel=ease(t,stops[0][0]-.59,stops[0][0])
    let face=angles[0]
    for(let i=1;i<angles.length;i++){
      const corner=stops[i][0]+(stops[i][0]===7.73+delay?.14*returning:0)
      if(t<corner-.21)break
      face=turn(face,angles[i],ease(t,corner-.21,corner+.21))
    }
    const heading=turn(initial,face,travel)
    const nest=ease(t,11.12+delay,12.41+delay)
    // At the doorway turn away from the hinge. Back at the wheel take
    // the shortest turn into the original work pose instead of spinning.
    const aboutFace=travel===1?180:wheelTurn
    const yaw=turn(heading,66,nest)+aboutFace*returning*travel*(1-nest)
    // Lift the rear paw over the lip before it takes the slope of the ramp.
    // Follow the planks into each bank. On the west side the last tread
    // rises into the ground, so the shoulders crest before the hind paws.
    const lip=.016*pulse(t-delay,6,6.24,6.47,6.74)+.018*pulse(t-delay,7.11,7.48,7.91,8.17)
    place(g,p.lon,p.lat,yaw,p.h+lip)
    if(travel<1) g.quaternion.slerp(stance,1-ease(travel,0,.52))
    const bridge=(t-delay-6.45)/1.28
    const slope=Math.atan(.67*Math.cos(bridge*pi))*pulse(bridge,-.09,.07,.52,.86)
    // Match the fall line of each bank with the hips, leaving the central
    // span in the exact frame of the cambered planks.
    const pathTime=t-delay
    const bankFit=ease(t,stops[0][0],stops[0][0]+.48)*(1-ease(pathTime,9.23,9.63))*
      (1-pulse(bridge,-.16,-.03,1.03,1.16))
    if(bankFit>0){
      const pitch=Math.atan2(support(g,.021,0)-support(g,-.021,0),.042)
      const roll=Math.atan2(support(g,0,-.018)-support(g,0,.018),.036)
      g.rotateZ(bankFit*pitch);g.rotateX(bankFit*roll)
    }
    g.rotateZ(slope*Math.cos(returning*pi))
    // Plant both rear paws at the midpoint of a turn. In the rig each paw
    // recedes 0.0425 globe radii per half-stride, with a sinusoidal lift on the return.
    const walk=ease(b.s-a.s,0,.042)*(1-Math.sin(returning*pi))
    const cycle=p.s/.085*(returning>.5?-1:1)
    if(travel===1&&pathTime<9.78){
      let lift=0
      for(const side of [-1,1]){
        const phase=((cycle+(side<0?.5:0))%1+1)%1
        const stance=.5-2*Math.min(phase,1-phase)
        const x=-.013+walk*.0425*stance
        const air=phase<.5?0:Math.sin(phase*2*pi)**2*.013*walk
        lift=Math.max(lift,support(g,x,.018*side,air-.0005)+.0015)
      }
      // Preserve the tread heights and transfer to the flat sill only once
      // the rear foot has crossed the last rise in the path.
      g.position.setLength(g.position.length()+Math.min(.024,lift)*(1-ease(pathTime,9.62,9.78)))
    }
    // On the return trip the tail is still above the high bank after the
    // paws have stepped down. Lift it from the hip rather than floating the feet.
    let tailLift=0
    if(travel===1&&pathTime<10.02){
      for(const z of [-.013,.013]){
        tailLift=Math.max(tailLift,(support(g,-.132,z)-.003)/.105,(support(g,-.096,z)-.006)/.069)
      }
      tailLift=Math.min(.45,tailLift)*ease(t,stops[0][0],stops[0][0]+.31)*(1-ease(pathTime,9.78,10.02))
    }
    // The front paw reaches well past the hips. At a bank or a change
    // of grade, land on the rising path instead of tracing the hip plane.
    const forepaw=(side:number):[number,number,number]|undefined=>{
      if(walk<.999||travel<1||pathTime>=9.78)return
      const phase=((cycle+(side>0?.5:0))%1+1)%1
      const x=.04+.0425*(.5-2*Math.min(phase,1-phase)),z=.019*side
      const air=phase<.5?0:Math.sin(phase*2*pi)**2*.013
      const lift=Math.max(0,support(g,x,z)+.007)*(1-ease(pathTime,9.55,9.78))
      return [x,.007+Math.max(air,lift),z]
    }
    return {step:2*pi*cycle,walk,travel,tailLift,near:forepaw(1),far:forepaw(-1)}
  }
}

// Fold the long tip up behind the hip on tight turns. Bend the skin around
// an arc, preserving the length and thickness of the tail beside the handrail.
function tuckTail(tail:T.Mesh,amount:number){
  if(amount<.001)return
  const p=tail.geometry.attributes.position
  const radius=.032/amount
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i)
    const s=-x-.027
    if(s<=0)continue
    const a=s/radius
    const across=(y-.025)*.96+z*.28
    const bend=(1-Math.cos(a))*(radius-across)
    p.setXYZ(i,-.027-Math.sin(a)*(radius-across),y+.96*bend,z+.28*bend)
  }
  p.needsUpdate=true
}

export function buildMakers(world:T.Group):Update{
  const {site,wheel,pin,gate}=millwork(world)
  const {home,door,mitten,glow,lamp,porthole}=cottage(world)
  const pair=[true,false].map(cora=>{
    const walker=group(world)
    walker.name=cora?'Cora':'Rowan'
    hit(walker,'mill')
    const character=mink(walker,cora?0xd37431:0xb55a24)
    // The fourth mink child is the separate tail skin. Its first ring
    // stays at the walking hip while the tip follows the bank.
    const tail=character.root.children[3] as T.Mesh
    tail.name=walker.name+'.tail'
    tail.pivot=new T.Vector3(-.027,.037,0)
    return {walker,cora,character,tail,journey:buildJourney(site,home,cora)}
  })
  let rotation=0,reverse=0
  return f=>{
    const t=f.mill,h=f.home,age=f.age('mill')
    // On a dial reversal the siblings turn on their feet while the dial settles.
    // Reset on a jump to either endpoint, where the path cannot affect their poses.
    if(h===0 || h===19) reverse=0
    else reverse=Math.min(1,Math.max(0,reverse+(f.away?-1:1)*f.dt/.35))
    const returning=ease(reverse)
    const tap=pulse(age,0,.23,.38,1.24)*(1-ease(h,0,.5))
    const fixed=ease(t,10,10.9)
    const running=ease(t,11.6,13.3)*(1-ease(h,0,2.9))
    // A jammed wheel strains against the peg. Once free it takes the
    // siblings' push and coasts, keeping the distance it has travelled.
    const push=pulse(age,.13,.35,.55,1.66)
    rotation+=f.dt*running*(.78+push*2.35)
    wheel.rotation.z=-pi*.5*ease(t,2,4.23)+.115*ease(t,4.23,4.74)-.048*ease(t,4.74,5.25)-rotation-.36*tap*(1-running)
    pin.rotation.z=-.66*(1-fixed)+.18*pulse(t,9.53,10.17,10.54,10.87)+.09*tap
    pin.position.z=.087-.009*fixed
    gate.position.y=.045-.068*ease(h,0,1.92)
    // The wedge of light narrows, stops for the trailing tail, then closes.
    const inbound=pulse(h,8.05,9.12,11.47,12.15)+.43*pulse(h,11.61,12.06,12.53,13.35)
    const doorOpen=inbound+(pulse(h,7.99,8.83,12.32,13.21)-inbound)*returning
    door.rotation.y=-2.03*doorOpen
    const rockAge=age<1.6?age:h-13.25
    mitten.rotation.z=h>0 && rockAge>=0 && rockAge<1.6?Math.sin(10*rockAge)*.48*Math.exp(-2*rockAge):0
    const warmth=1-ease(h,16.3,18.75)
    porthole.material.emissive.setHex(0xff9128).multiplyScalar(warmth)
    glow.scale.set(.081,.06,.02).multiplyScalar(warmth)
    ;(glow.material as T.MeshLambertMaterial).emissive.setHex(0xf09a2d)
    ;(lamp.material as T.MeshLambertMaterial).emissive.setHex(0xff9820).multiplyScalar(.08+.74*warmth)
    for(const {walker,cora,character,tail,journey} of pair){
      // Let Rowan lead by a full body and tail along the narrow bank.
      // Ease back into the original marks at the doorstep and the wheel.
      const lead=cora?-.54*pulse(h,3.23,5.17,9.79,11.97):0
      const {step,walk,travel,tailLift,near,far}=journey(walker,h+lead,returning)
      const work=1-travel,night=h-(cora?.94:0)
      const path=night+lead,turning=Math.sin(returning*pi)
      const interest=cora?pulse(t,5.4,6.45,7.16,7.98):pulse(t,6.75,7.12,7.83,8.52)
      const glance=cora?pulse(t,14.4,14.94,16.25,17.38):ease(t,15,15.65)
      const retry=cora?pulse(t,17.17,17.91,18.1,18.83):0
      const hold=cora?pulse(t,1.28,2.25,4.48,5.04)+pulse(t,7.74,8.52,12.52,13.71):1-ease(t,10.94,12.29)
      const reach=Math.max(tap,hold,retry)*work
      // Bring the hips forward before transferring weight. At full reach
      // Cora's near paw sits on the tilted oak rim, Rowan's on the bearing.
      const lean=(cora?.32:.22)*reach
      character.root.position.x=(cora?.019:.009)*reach
      const pawX=.021+((cora?.074:.0614)-.021)*reach
      const pawY=.044+((cora?.081:.072)-.044)*reach
      const settle=Math.max(ease(night,11.46,12.61),turning*pulse(path,9.3,9.83,11.37,12.39))
      const rest=ease(night,12.84,15.43)
      const sniff=pulse(night,11.54,12.15,12.47,13)*(1-returning)
      const stretch=pulse(night,11.36,11.92,12.23,13.1)*returning
      const scent=cora && !h ? .096*f.linger('mill')*(1-reach):0
      tail.rotation.z=-tailLift
      // At the narrow sill, sweep the leading tail away from the next nose.
      tail.rotation.y=-(cora?.42*returning:.24*(1-returning))*pulse(h,10.43,10.78,11.31,11.67)
      character.pose({
        time:f.t+(cora?.28:0),step,walk,lean:lean+.47*sniff+.68*stretch,
        look:work*(-.06+.35*interest+.24*retry+.1*glance+.03*hold)+scent-.35*sniff+.31*stretch+.94*turning*pulse(path,7.77,8.05,8.54,8.85),
        turn:work*((cora?-.65:.71)*glance+.19*interest+(cora?-.24:.43)*hold)+.56*pulse(night,9.05,9.47,9.7,10.05)+1.08*turning*pulse(path,7.83,8.05,8.47,8.7),
        sit:work*(cora?ease(t,22,23.44):ease(t,19.86,21.04))*(1-tap)*(1-ease(h,0,.69))+settle,
        reach:reach+.66*stretch,curl:rest,paw:near,farPaw:far,
        ...(reach>.001?{
          paw:[pawX,pawY,cora?.018-.029*reach:.012] as [number,number,number],
          farPaw:[pawX,pawY-.006,cora?-.024-.009*reach:-.008] as [number,number,number]
        }:{})
      })
      // Bend the tail close to the back around posts and doorways.
      // On the narrow span it goes upright to clear both guardrails.
      const onSpan=pulse(path,4.92,5.27,7.49,7.88)
      const tight=Math.max(
        ease(turning,0,.39)*pulse(h,cora?.6:2.33,cora?1:2.64,4.87,5.3),
        ease(turning,0,.39)*pulse(path,4.87,5.25,11.97,12.84),
        pulse(path,7.09,7.38,8.15,8.56),
        cora?returning*pulse(h,11.75,12.15,13.87,14.53):0,
        cora?pulse(h,1.05,1.32,2.77,3.08):0
      )
      tail.rotation.z-=.84*tight
      const high=onSpan*Math.max(ease(turning,0,.26),.65*pulse(path,5.18,5.46,6.31,6.69))
      tail.rotation.z+=(-1.58-tail.rotation.z)*high
      tuckTail(tail,tight*(1-high))
    }
  }
}
