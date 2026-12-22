import {T,G,V,ball,cone,rod,ring,bark,ivory,brass,moving,step,sin,cos,TAU} from './kit.js'
import {MINK_BONES as B} from './folk.js'
import {kindle} from './hearth.js'

export const camperPalette=()=>'orange'
const up=V(0,1,0)
function sleeve(p,prop,j,grip,{coat,paw:glove}){
 const {shoulder,elbow}=B
 const end=V(j*(elbow.x+.002),B.bodyYSit+elbow.y+.006,elbow.z+.021)
 rod(p,coat,[j*(shoulder.x-.014),B.bodyYSit+shoulder.y-.009,shoulder.z+.012],end.toArray(),.075,.062)
 ball(p,coat,...end.toArray(),.061)
 const arm=G(p)
 arm.name='camper-arm';arm.userData.live=true
 rod(arm,coat,[0,0,0],[0,1,0],.061,.048)
 arm.position.copy(end)
 const paw=ball(prop,glove,...grip.toArray(),.053,.056,.064)
 paw.name='camper-paw'
 const delta=V()
 return ()=>{
  delta.copy(grip).applyQuaternion(prop.quaternion).add(prop.position).sub(end)
  arm.scale.y=delta.length()
  arm.quaternion.setFromUnitVectors(up,delta.normalize())
 }
}
function mug(p,head,colors){
 const cup=G(p,0,B.bodyYSit+.185,B.chestZ+.128)
 cup.name='tea'
 cone(cup,0x28787c,0,0,0,.089,.08,.156,18)
 cone(cup,ivory,0,.068,0,.094,.094,.024,18)
 cone(cup,0x592922,0,.081,0,.08,.08,.006,18)
 cone(cup,brass,0,-.073,0,.082,.084,.018,18)
 ring(cup,0x35767a,.09,-.008,0,.052,.013)
 for(let i=0;i<8;i++){
  const a=i*TAU/8
  ball(cup,0xffdc86,.084*sin(a),0,.084*cos(a),.012)
 }
 const joints=[sleeve(p,cup,-1,V(-.096,0,0),colors),sleeve(p,cup,1,V(.114,.009,0),colors)]
 const time={value:0}
 // Low opacity wisps of steam on the far side of the cup.
 const steam=new T.Mesh(new T.PlaneGeometry(.127,.255),new T.ShaderMaterial({
  uniforms:{time},side:T.DoubleSide,transparent:true,depthWrite:false,
  vertexShader:`
   varying vec2 local;
   void main(){
    local=uv;
    vec4 eye=modelViewMatrix*vec4(0.,0.,0.,1.);
    eye.xy+=position.xy;
    gl_Position=projectionMatrix*eye;
   }`,
  fragmentShader:`
   uniform float time;
   varying vec2 local;
   void main(){
    float h=local.y;
    float p=sin(5.9*h-3.44*time);
    float x=local.x-.5-.127*p-.087*sin(h*9.4-time*2.1);
    float puff=.59+.41*cos(11.*h-time*4.);
    float alpha=exp(-x*x*51.)*smoothstep(.0,.086,h)*(1.-smoothstep(.14,1.,h))*puff;
    gl_FragColor=vec4(.94,.827,.644,.39*alpha);
   }`
 }))
 steam.position.set(.017,.203,.047);cup.add(steam)
 moving(cup,t=>{
  const warming=step(-.08,.972,cos(.824*t))
  time.value=t
  cup.position.set(.012*sin(1.36*t),B.bodyYSit+.162+.055*warming,B.chestZ+.134+.037*warming)
  cup.rotation.z=.034*cos(1.41*t)
  head.rotation.y=-.107+.095*sin(t*.994)+.137*kindle(t)
  head.rotation.x=.045+.113*warming-.258*kindle(t)
  for(const f of joints)f()
 })
}
function toasting(p,head,colors){
 const stick=G(p)
 stick.name='toasting-stick'
 rod(stick,bark,[.113,.023,-.14],[-.109,0,.063],.02,.016)
 rod(stick,0x9c6737,[-.109,0,.063],[-.016,.112,.536],.015,.008)
 for(const k of [0,1]){
  const m=G(stick,-.043+.016*k,.079+.018*k,.401+.083*k)
  m.rotation.order='YXZ';m.rotation.y=.194;m.rotation.x=1.34
  cone(m,k?0xe5a358:0xfedc97,0,0,0,.048,.047,.078,14)
  cone(m,k?0xb56331:0xe4a667,0,.026,0,.049,.05,.023,14)
  cone(m,ivory,0,.042,0,.041,.046,.009,14)
 }
 const joints=[sleeve(p,stick,-1,V(-.107,.001,.066),colors),sleeve(p,stick,1,V(.071,.019,-.105),colors)]
 moving(stick,t=>{
  const f=kindle(t),turn=.51*sin(2.379*t)
  stick.position.set(.008,B.bodyYSit+.216+.018*cos(1.71*t)+f*.061,B.chestZ+.128)
  stick.rotation.order='YXZ'
  stick.rotation.y=.084+.069*cos(t*1.251)
  stick.rotation.x=-.148-.063*sin(t*1.57)-.426*f
  stick.rotation.z=turn*.31
  head.rotation.y=.12+.14*cos(t*.99)-.104*f
  head.rotation.x=.154+.083*sin(t*1.442)-.283*f
  for(const fn of joints)fn()
 })
}
function knitBeanie(head){
 const wool=0x8e3b3f,cuff=0x702a2e,pom=0xf3e4ca
 const hat=G(head,0,.118,-.036)
 hat.name='camper-beanie'
 hat.rotation.x=-.24
 // Folded ribbed cuff resting neatly behind the brows while keeping both orange ears clear.
 cone(hat,cuff,0,-.016,0,.134,.144,.046,16)
 const rim=ring(hat,cuff,0,-.032,0,.138,.018)
 rim.rotation.x=Math.PI/2
 // Soft knit dome tapering gently toward the crown pom-pom.
 ball(hat,wool,0,.042,-.014,.132,.092,.138)
 cone(hat,wool,0,.086,-.036,.044,.112,.095,14).rotation.x=-.28
 // Subtle knit rib lines along the dome.
 for(let i=0;i<6;i++){
  const a=i*TAU/6
  rod(hat,cuff,[.124*sin(a),-.018,.124*cos(a)],[.032*sin(a),.115,-.048+.032*cos(a)],.008,.006,6)
 }
 // Cozy oatmeal knit pom-pom on the crown.
 ball(hat,pom,0,.148,-.072,.044)
 for(let i=0;i<5;i++){
  const a=i*TAU/5
  ball(hat,ivory,.022*sin(a),.148+.018*cos(a),-.072+.022*cos(a),.02)
 }
}
export function camper(p,body,head,colors){
 // Camper 1 (x < 0, holding tea mug): dusty-teal knit scarf.
 // Camper 2 (x > 0, toasting marshmallows): warm burgundy knit beanie + ochre scarf.
 const tea=p.position.x<0
 const main=tea?0x4d8c91:0xd99d3b
 const stripe=tea?0x77b3b7:0xb87723
 const fringe=0xefe0c6
 cone(body,main,0,B.neck.y-.016,.002,.194,.212,.094,16)
 cone(body,stripe,0,B.neck.y-.043,.002,.209,.214,.024,16)
 const wrap=ring(body,main,0,B.neck.y+.012,.004,.166,.034)
 wrap.rotation.x=Math.PI/2
 const side=tea?1:-1
 ball(body,main,side*.183,B.neck.y-.015,-.071,.061)
 for(let j of [-1,1]){
  const a=[side*.187,B.neck.y-.029,-.096],b=[side*(.193+.053*j),.143+j*.031,-.171]
  rod(body,main,a,b,.041,.029)
  rod(body,stripe,
   [a[0]+(b[0]-a[0])*.72,a[1]+(b[1]-a[1])*.72,a[2]+(b[2]-a[2])*.72],
   [a[0]+(b[0]-a[0])*.86,a[1]+(b[1]-a[1])*.86,a[2]+(b[2]-a[2])*.86],.033,.031)
  ball(body,fringe,...b,.024)
 }
 if(!tea)knitBeanie(head)
 if(tea)mug(p,head,colors)
 else toasting(p,head,colors)
}
