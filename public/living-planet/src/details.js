import {T,world,G,box,ball,rock,rod,beam,cone,ring,mesh,grid,wood,grain,bark,ivory,ink,brass,stone,leaves,rand,pick,V,TAU,sin,cos,clamp,mix,step,tick,lamp,glow,light,hot,moving,glass} from './kit.js'
import {inGrotto} from './grotto.js'
import {ravines} from './undergrowth.js'
import {illumination} from './meteor.js'
import {ridge} from './ridge.js'
import {H,longStairTread} from './terrain.js'
const stairTreads3_20=Array.from({length:18},(_,k)=>longStairTread(k+3))
function distToLongStair(x,z){
 let best=Infinity
 for(let i=0;i<stairTreads3_20.length;i++){
  const d=Math.hypot(x-stairTreads3_20[i].x,z-stairTreads3_20[i].z)
  if(d<best)best=d
 }
 return best
}
export function finish(){
 ravines()
 const green=[0x7b9529,0x769233,0x9aad36,0xb8c444,0x697f25,0x547126]
 // Overhanging ivy, individual shoots anchored to the rock face.
 function ivy(x,y,z,r,width,length,count){
  let p=G(world,x,y,z,r)
  for(let k=0;k<count;k++){
   let a=rand(-width,width),h=rand(.17,length),b=rand(-.05,.088)
   rock(p,pick(green),a,0,b,.161,.119,.165)
   for(let j=0;j<h;j+=.077){
    let c=a+.066*sin(12*j+k),d=b+.087
    rock(p,pick(green),c,-j,d,.082,.117,.049).rotation.z=rand(-.712,.712)
   }
  }
 }
 ivy(4.807,2.058,-.395,1.57,.381,.957,11)
 ivy(4.727,2.058,-1.064,1.57,.335,1.329,10)
 ivy(4.337,1.48,1.586,1.48,.401,.889,8)
 ivy(-.813,1.861,-3.581,3.131,.321,.747,10)
 ivy(-2.677,-.032,-4.982,3.33,.482,.553,10)
 ivy(-3.282,-.114,-4.597,3.84,.391,.921,13)
 ivy(-1.817,2.186,-3.483,3.34,.226,.506,6)
 ivy(-4.636,2.746,1.37,-1.147,.364,.822,12)
 ivy(1.845,-.543,-5.236,2.88,.417,.553,7)
 ivy(-.592,.358,4.457,0,.311,.451,12)
 ivy(3.194,.515,4.209,.168,.295,.248,6)
 ivy(-2.96,-1.603,5.087,-.094,.238,.391,11)
 function bank(x,y,z,r,w,h){
  let p=G(world,x,y,z,r)
  for(let i=0;i<10;i++){
   let a=rand(-w,w),b=rand(-h,-.237)
   const face=rock(p,pick(stone.slice(0,4)),a,b,rand(-.31,-.091),rand(.254,.521),rand(.354,.692),.348)
   if(inGrotto(face.getWorldPosition(V())))p.remove(face)
  }
 }
 bank(4.843,1.596,-.504,1.64,.484,2.921)
 bank(4.939,1.511,1.622,1.452,.339,2.762)
 bank(-.671,1.528,-3.821,3.151,.212,2.953)
 bank(1.017,1.526,-3.821,3.109,.272,2.553)
 bank(-2.561,-.44,-4.849,3.16,.969,1.009)
 bank(-2.923,-1.791,4.924,-.432,.592,.566)
 for(let i=0;i<55;i++){
  let a=rand(0,TAU),x=5.697*sin(a),z=5.697*cos(a),y=H(x,z)
  if(y<-1.781||z>4.904||z<-4.6||x>4.19)continue
 // Keep outer-rim ivy draped over the cliff edge rather than encroaching onto treads 3..20.
 const dStair=distToLongStair(x,z)
 if(dStair<.88){
  const push=.26
  x+=push*sin(a);z+=push*cos(a)
 }
 ivy(x,y-.154,z,a,rand(.166,.39),rand(.223,.744),6)
 }
 // Details on the workbench, meadow and ponds.
 for(let [x,y,z] of [[-.682,.335,4.354],[.594,.314,4.036],[-1.829,.307,3.878],[-1.468,1.313,2.052],[5.079,-2.128,1.516],[1.045,-2.16,-4.817],[4.695,.874,.078]]){
  for(let i=0;i<6;i++)rock(world,pick(stone),x+rand(-.198,.168),y-.031,z+rand(-.112,.161),rand(.082,.192),rand(.078,.187),.146)
  for(let i=0;i<9;i++)rod(world,pick(green),[x,y,z],[x+rand(-.196,.198),y+rand(.15,.362),z+rand(-.161,.167)],.026,.005,5)
 }
 let c=G(world,-4.181,2.822,1.421)
 for(let i=0;i<4;i++)rock(c,pick(stone),.039*sin(i),i*.112,0,.21-.032*i,.106,.162-.021*i)
 // Rock foundation following the sphere below the cave.
 for(let i=0;i<29;i++){
  let y=rand(-4.316,-2.904),a=rand(3.189,3.799),r=5.957*Math.sqrt(1-((y+.32)/5.24)**2)
  rock(world,0x855e41,r*sin(a),y,r*cos(a),.414,.388,.391)
 }
}
export function lanterns(){
 const beforeRidge=world.children.length
 ridge()
 // Seat cliff ledges overhanging treads 3..20 slightly deeper into the crag face
 // so Comfy Girl's tall fennec ears have generous right-side clearance.
 for(let i=beforeRidge;i<world.children.length;i++){
  const ledge=world.children[i]
  if(ledge.position.y<1.7&&distToLongStair(ledge.position.x,ledge.position.z)<.78){
   const dx=-3.6-ledge.position.x,dz=1.22-ledge.position.z
   const len=Math.hypot(dx,dz)||1
   ledge.position.x+=(dx/len)*.28
   ledge.position.z+=(dz/len)*.28
  }
 }
 for(let [x,y,z] of [[-2.683,1.007,3.33],[1.259,-.488,4.775],[-4.447,1.635,-1.876]]){
  let ground=H(x,z)
  rod(world,bark,[x,ground-.132,z],[x,ground+.39,z],.039)
  lamp(world,x,ground+.481,z,.679);light(world,x,ground+.52,z,.544,1.543)
 }

 light(world,-3.283,3.469,2.123,.381,1.68)
 const observatoryLight=light(world,-1.857,4.659,.716,.574,1.84)
 tick.push(t=>{
  const meteor=illumination(t)
  observatoryLight.powerFactor=1+meteor*1.7
  observatoryLight.color.setHex(0xffb655).lerp(new T.Color(0xffedc9),meteor)
 })
 light(world,-.827,.771,3.777,.372,2.197)
}