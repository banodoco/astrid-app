import {T,V,G,box,ball,rod,cone,ring,mesh,bark,brass,TAU,sin,cos,tick} from './kit.js'
import {MINK_BONES as B} from './folk.js'

import {illumination} from './meteor.js'

// Local +z points toward the objective. All three contact points are
// computed from the same eye, pitch and tube length in the scout frame.
export const pitch=.476
const scale=.93,offset=V(.046,-.007*scale,-.371)
let contacts
function scopeContacts(){
 if(contacts)return contacts
 const axis=V(1,0,0),forward=V(0,0,1).applyAxisAngle(axis,-pitch)
 const eye=V(-B.eye.x,B.eye.y,B.eye.z).applyAxisAngle(axis,-pitch).add(V(0,B.bodyYStand+B.headY,B.headZ))
 const rim=eye.addScaledVector(forward,.043)
 const along=(x,y,z)=>V(x,y,z).applyAxisAngle(axis,-pitch).add(rim)
 contacts={rim,along,dial:along(-.093,-.045,.168),handle:along(.245,-.213,.226)}
 return contacts
}
const copper=0xbb6a2c,night=0x344668,indigoDeep=0x253350,indigoTrim=0x566f99,leather=0x6b3b24,black=0x362033

export function guideArm(p,j,{coat,paw}){
 const {dial,handle}=scopeContacts(),{shoulder}=B
 const hand=j<0?dial:handle
 const elbow=j<0?[-.304,.708,.209]:[.262,.501,.238]
 rod(p,coat,[j*(shoulder.x-.003),B.bodyYStand+shoulder.y-.021,shoulder.z+.021],elbow,.081,.071)
 ball(p,coat,...elbow,.071)
 rod(p,coat,elbow,hand.toArray(),.07,.05)
 ball(p,paw,...hand.toArray(),.057,.062,.064).name='scout-hand'
}

export function neckerchief(body){
 // Deep-indigo stargazer cloak & scarf draping cleanly over the shoulders above the tail.
 cone(body,night,0,B.neck.y-.045,-.018,B.torsoRadius+.008,B.torsoRadius+.066,.138,18)
 cone(body,indigoTrim,0,B.neck.y-.108,-.018,B.torsoRadius+.062,B.torsoRadius+.071,.022,18)
 // Draped back stargazer capelet clearing the tail root cleanly.
 const cape=G(body,0,B.shoulder.y-.02,-B.torsoRadius+.015)
 cape.name='stargazer-cloak'
 cape.rotation.x=.22
 box(cape,night,0,-.095,-.024,.285,.215,.038)
 box(cape,indigoDeep,0,-.102,-.008,.255,.195,.024)
 box(cape,brass,0,-.192,-.028,.288,.016,.042)
 // Wrapped stargazer scarf collar + gleaming brass star clasp + trailing scarf fold.
 cone(body,night,0,B.neck.y+.004,0,B.torsoRadius-.008,B.torsoRadius+.012,.082,18)
 cone(body,indigoTrim,0,B.neck.y-.022,0,B.torsoRadius+.014,B.torsoRadius+.008,.022,18)
 const clasp=G(body,.142,B.neck.y-.016,B.chestZ-.036)
 ball(clasp,brass,0,0,0,.034)
 for(let k=0;k<4;k++){
  const a=k*Math.PI/4
  rod(clasp,0xf5cf74,[.038*cos(a),.038*sin(a),.016],[-.038*cos(a),-.038*sin(a),.016],.006,.006,6)
 }
 const fold=G(body,.163,B.neck.y-.029,B.chestZ-.056,.639)
 fold.rotation.z=.38
 box(fold,night,.014,-.075,.009,.086,.177,.043)
 box(fold,brass,.014,-.133,.009,.09,.018,.045)
 // Leather waist belt + brass pocket compass & spyglass pouch on the right hip.
 cone(body,leather,0,.076,-.012,.174,.178,.038,16)
 box(body,brass,0,.076,.162,.052,.044,.016)
 const pouch=G(body,.178,.048,.015,.18)
 pouch.name='scout-compass-pouch'
 box(pouch,leather,0,0,0,.056,.106,.098)
 box(pouch,0x532b19,.008,.034,0,.062,.038,.102)
 ball(pouch,brass,.038,.022,0,.012)
 // Gleaming brass pocket compass clipped to the pouch front.
 const compass=G(pouch,.036,-.012,.018)
 compass.rotation.z=Math.PI/2
 cone(compass,brass,0,0,0,.038,.038,.016,14)
 cone(compass,0xf7ebd2,0,.009,0,.029,.029,.004,14)
 rod(compass,0xb83624,[0,.013,-.02],[0,.013,.02],.0045,.0025,6)
 ring(compass,brass,0,0,.042,.012,.004)
 // Miniature brass & copper spyglass tucked neatly beside the pouch.
 rod(pouch,brass,[-.004,.025,-.038],[.018,.125,-.052],.019,.016,10)
 rod(pouch,copper,[.004,.055,-.043],[.014,.102,-.049],.021,.019,10)
}

function platform(l){
 const main=G(l,0,0,.02)
 for(let [y,t,b,h,c] of [[-.41,.635,.532,.408,0x7c6556],[-.226,.697,.627,.177,0x967969],
   [-.118,.719,.682,.078,0x795847],[-.059,.717,.725,.058,0xd0a374],[-.025,.722,.718,.05,0x9d7657]]){
  const disk=cone(main,c,0,y,0,t,b,h,12)
  disk.scale.x=.836
 }
 for(let i=0;i<12;i++){
  const a=TAU*i/12,x=sin(a)*.59,z=cos(a)*.706
  rod(main,0x6d4932,[x,-.084,z],[x,-.026,z],.012)
 }
 // Etched brass compass with alternating long and short marks.
 const rose=G(main,0,.001,.09)
 for(let r of [.362,.415])ring(rose,brass,0,0,0,r,.006).rotation.x=Math.PI/2
 for(let j=0;j<24;j++){
  let ray=G(rose,0,0,0,j*TAU/24)
  if(j%3===0){
   let span=j%6===0?.278:.209
   rod(ray,j%6===0?0xe7b853:0x63452d,[0,0,.042],[0,0,span],.019,.002,5)
  }
  box(ray,brass,0,.001,.389,.009,.004,j%3?.023:.047)
 }
}
export function observatory(l,mink){
 const {rim,along,handle}=scopeContacts()
 platform(l)
 mink(l,...offset.toArray(),0,scale,'scout')
 const g=G(l,...offset.toArray(),0,scale)
 g.name='scope-frame'
 const tube=G(g,...rim.toArray())
 tube.rotation.x=-pitch
 const segment=(c,start,end,r,tip=r)=>rod(tube,c,[0,0,start],[0,0,end],r,tip,18)
 segment(black,0,.055,.046,.037).name='eyecup'
 segment(brass,.047,.164,.032)
 segment(night,.106,.226,.054)
 segment(copper,.19,.697,.071,.096)
 segment(night,.465,.865,.103,.115)
 segment(0xc57a36,.78,.96,.115,.135)
 segment(0xf5ba50,.93,.989,.136)
 for(let [t,r] of [[.125,.053],[.208,.073],[.392,.087],[.463,.104],[.707,.115],[.79,.119],[.838,.125]]){
  ring(tube,brass,0,0,t,r,.011)
 }
 segment(black,.99,1,.117)
 const glass=segment(0x306379,1,1.005,.097)
 glass.material=new T.MeshPhongMaterial({color:0x174451,specular:0xb1e8ff,shininess:42,emissive:0x042532})
 tick.push(t=>{
  const flash=illumination(t)
  glass.material.emissive.setRGB(.003+.27*flash,.033+.65*flash,.052+.82*flash)
 })
 ball(tube,0xa8edf0,.029,.038,1.006,.026,.015,.005)
 ball(tube,0xffeed4,.058,.004,1.006,.008,.008,.004)
 // Actual contact on two different controls leaves the muzzle unobstructed.
 rod(tube,brass,[0,-.016,.168],[-.098,-.045,.168],.021)
 rod(tube,night,[-.063,-.045,.168],[-.102,-.045,.168],.041)
 const saddle=along(0,-.111,.41)
 const pivot=V(saddle.x,saddle.y-.105,saddle.z)
 const footY=-offset.y/scale
 for(const [x,z] of [[-.373,.296],[.189,.317],[-.103,.921]]){
  const foot=V(x,footY,z)
  rod(g,bark,foot.toArray(),pivot.toArray(),.031,.044)
  cone(g,brass,x,footY+.026,z,.041,.048,.052)
  const shoulder=foot.clone().lerp(pivot,.803)
  rod(g,brass,shoulder.toArray(),pivot.toArray(),.044,.047)
 }
 rod(g,black,pivot.toArray(),saddle.toArray(),.059)
 rod(g,brass,saddle.toArray(),along(0,-.066,.41).toArray(),.075)
 rod(g,night,[pivot.x-.108,pivot.y,pivot.z],[pivot.x+.103,pivot.y,pivot.z],.083)
 rod(g,brass,[pivot.x+.09,pivot.y,pivot.z],[pivot.x+.119,pivot.y,pivot.z],.055)
 rod(g,brass,[pivot.x+.083,pivot.y,pivot.z],handle.toArray(),.019)
 ball(g,black,...handle.toArray(),.036)
}
