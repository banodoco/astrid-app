import {T,G,V,ball,cone,rod,ring,brass,bark,moving,step,sin,cos} from './kit.js'
import {MINK_BONES as B} from './folk.js'

const enamel=0x32827e,trim=0x73bbac
function handle(p,color,from,to,count,r,curve){
 let a=curve(from)
 for(let i=1;i<=count;i++){
  const b=curve(from+(to-from)*i/count)
  rod(p,color,a,b,r)
  a=b
 }
}
function wateringCan(p){
 const can=G(p)
 can.name='watering-can'
 cone(can,enamel,0,-.157,0,.124,.136,.19,14)
 cone(can,0x24434a,0,-.061,0,.117,.117,.006,14)
 for(let y of [-.06,-.243])cone(can,trim,0,y,0,y<-.12?.14:.128,y<-.12?.14:.128,.018,14)
 handle(can,brass,0,Math.PI,12,.013,a=>[0,-.108+.123*sin(a),.121*cos(a)])
 rod(can,bark,[0,.011,-.048],[0,.011,.048],.023)
 handle(can,enamel,0,Math.PI,14,.017,a=>[.114+.095*sin(a),-.152+.088*cos(a),0])
 rod(can,enamel,[-.08,-.216,0],[-.19,-.166,0],.048,.026)
 rod(can,enamel,[-.19,-.166,0],[-.317,.031,0],.028,.021)
 rod(can,brass,[-.308,.023,0],[-.354,.047,0],.023,.056)
 rod(can,0xd59039,[-.354,.047,0],[-.358,.051,0],.056,.053)
 ball(can,brass,-.358,.051,0,.011).name='rose'
 return can
}
export function waterGarden(p,head,{coat:fur,paw}){
 const {shoulder,elbow,bodyYStand}=B
 const can=wateringCan(p)
 const lift=V(-.123,bodyYStand+B.hand.y+.053,B.chestZ+.146),hinge=V(.204,-.152,0)
 const right=V(elbow.x-.007,bodyYStand+elbow.y+.032,elbow.z+.049),d=V(),up=V(0,1,0)
 const left=V(-elbow.x-.006,bodyYStand+elbow.y+.057,elbow.z+.07)
 for(let [j,e] of [[1,right],[-1,left]]){
  rod(p,fur,[j*(shoulder.x-.001),bodyYStand+shoulder.y+.006,shoulder.z+.03],e.toArray(),.071,.063)
  ball(p,fur,...e.toArray(),.063)
 }
 rod(p,fur,left.toArray(),lift.toArray(),.065,.05)
 ball(p,paw,...lift.toArray(),.057)
 ball(can,paw,...hinge.toArray(),.056).name='watering-grip'
 const arm=G(p)
 arm.name='watering-arm';arm.userData.live=true
 rod(arm,fur,[0,0,0],[0,1,0],.063,.047)
 arm.position.copy(right)
 can.position.copy(lift)
 const drops=new T.InstancedMesh(new T.SphereGeometry(1,6,4),
  new T.MeshPhongMaterial({color:0x8cdedd,shininess:83,specular:0xffffff,transparent:true,opacity:.85,depthWrite:false}),36)
 const stream=G(p)
 stream.add(drops);stream.name='watering-drops';stream.userData.live=true
 drops.frustumCulled=false
 const bead=new T.Object3D(),rose=V(-.358,.051,0)
 let clock=0,last=-10
 const action=t=>step(0,.72,t)*step(3.03,2.28,t)
 const effort=t=>Math.max(action((t+3.71)%8.4),action(t-last))
 const tilt=t=>-.13+.046*sin(t*2.53)+.714*effort(t)
 const save=V()
 moving(can,t=>{
  clock=t
  can.rotation.z=tilt(t)
  d.copy(hinge).applyQuaternion(can.quaternion).add(lift).sub(right)
  arm.scale.y=d.length()
  arm.quaternion.setFromUnitVectors(up,d.normalize())
  head.rotation.y=-.254-.183*effort(t)+.126*sin(t*.876)
  head.rotation.x=.086+.134*effort(t)+.042*sin(t*1.791)
  stream.visible=effort(t)>.531||effort(t-.27)>.531
  if(!stream.visible)return
  for(let i=0;i<drops.count;i++){
   const age=(t+i*.0947)%.272,birth=t-age
   const angle=tilt(birth),theta=i*2.4
   // Evaluate the nozzle at each drop's birth, so existing drops
   // keep their original flight when the can changes inclination.
   save.copy(rose)
   save.y+=.037*cos(theta);save.z=.038*sin(theta)
   bead.position.set(save.x*cos(angle)-save.y*sin(angle),save.y*cos(angle)+save.x*sin(angle),save.z).add(lift)
   bead.position.x-=age*(.311+.089*cos(theta))
   bead.position.y-=age*(age*4.9+.168)
   bead.position.z+=age*.176*sin(theta)
   const size=.009*step(.306,.434,angle)*step(.121,.197,bead.position.y)
   bead.scale.set(size,size*(1.09+6.4*age),size)
   bead.rotation.z=-.57+age*1.77
   bead.updateMatrix();drops.setMatrixAt(i,bead.matrix)
  }
  drops.instanceMatrix.needsUpdate=true
 })
 p.userData.waterGarden=()=>{if(clock-last>3.14)last=clock}
}
