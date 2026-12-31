import {T,world,G,box,ball,rock,rod,beam,cone,ring,mesh,grid,wood,grain,bark,ivory,ink,brass,stone,leaves,rand,pick,V,TAU,sin,cos,clamp,mix,step,tick,lamp,glow,light,hot,moving,glass} from './kit.js'
import {district} from './kit.js'
import {onTerrace} from './terrace.js'
import {orchard} from './orchard.js'
import {underPorch} from './approach.js'
import {H,nearPath,longStairTread} from './terrain.js'
import {meadowAnimals,grazed} from './meadow.js'
import {mink} from './folk.js'
import {fence,planks} from './village.js'
import {fir,outcrops} from './conifers.js'
import {hillTree} from './quiet.js'
function tree(x,z,s,type='oak',base=H(x,z)){
 const p=G(world,x,base,z,0,s), pine=type==='pine'
 const colors=type==='apple'?[0x52732d,0x648429,0x779033]:leaves
 let trunk=.153
 rod(p,bark,[0,-.96,0],[-.074,.78,.078],trunk*1.33,trunk)
 rod(p,wood,[-.074,.731,.078],[.083,1.52,0],trunk,.081)
 for(let i=0;i<7;i++){
  let a=TAU*i/7
  // Draw downhill roots back to the edge instead of bridging a vertical drop.
  let length=.429,offset=0
  for(let trial=0;trial<4;trial++){
   offset=(H(x+length*s*sin(a),z+length*s*cos(a))-base)/s
   if(offset>-.198)break
   length*=.68
  }
  const toe=[length*sin(a),Math.min(.146,offset-.046),length*cos(a)]
  rod(p,i%2?wood:bark,[0,.338,0],toe,trunk*.71,.021)
 }
 if(pine){fir(p);return p}
 for(let i=0;i<8;i++){
  let a=TAU*i/8,u=rand(.396,.736),x=u*sin(a),z=u*cos(a),y=rand(1.23,1.543)
  let elbow=[x*.694,y-.28,z*.694]
  rod(p,i%2?bark:wood,[-.05,.68,.034],elbow,.096,.072)
  rod(p,wood,elbow,[x,y,z],.074,.037)
  for(let j=0;j<6;j++){
   let r=rand(.22,.394)
   rock(p,pick(colors),x+rand(-.24,.24),y+rand(-.084,.23),z+rand(-.19,.19),r,r*.74,r, j===0)
  }
  if(type==='apple')for(let j=0;j<3;j++)ball(p,0xe74b17,x*1.27,y+rand(-.21,.24),z*1.27,.077)
 }
 for(let j=0;j<13;j++)rock(p,pick(colors),rand(-.49,.49),rand(1.545,1.838),rand(-.369,.369),.427,.349,.401)
 return p
}
import {pier} from './fishing.js'
import {hammock} from './crossing.js'
import {grotto} from './grotto.js'
import {loft} from './loft.js'
import {camp} from './camp.js'
function meadow(){
 meadowAnimals()
 const rail=[[3.671,-1.85],[4.061,-1.5],[4.342,-1.09],[4.429,-.633],[4.305,-.286],[3.895,.038],[3.636,.366],[3.632,.811],[3.598,1.152],[3.31,1.412]]
 fence(world,rail.map(([x,z])=>[x,H(x,z),z]),.312)
 district(2864991638,()=>pier(mink))
 orchard(mink)
}
export function forest(){
 district(2201389431,meadow)
 district(1025831614,()=>camp(mink))
 district(2762587666,grotto)
 district(2172278393,loft)
 district(1768264680,()=>hammock(tree))
 district(4238031009,hillTree)
 district(1308067721,grove)
 district(1712061477,groundCover)
 outcrops()
}
const longStairCorridor=Array.from({length:18},(_,k)=>{
 const tr=longStairTread(k+3)
 return {x:tr.x,z:tr.z,nx:cos(tr.yawUp),nz:-sin(tr.yawUp),tx:sin(tr.yawUp),tz:cos(tr.yawUp)}
})
function nearLongStair(x,z,outerClear,innerClear){
 for(let i=0;i<longStairCorridor.length;i++){
  const tr=longStairCorridor[i],dx=x-tr.x,dz=z-tr.z
  const along=dx*tr.tx+dz*tr.tz
  if(Math.abs(along)>.32)continue
  const lat=dx*tr.nx+dz*tr.nz
  if(lat>-innerClear&&lat<outerClear)return true
 }
 return false
}
function grove(){
 // Keep the two front-left hillside oaks clear of the treads 3..20 stair corridor
 // so their canopies frame the hillside instead of encroaching over Comfy Girl's path.
 for(let a of [[-4.368,-.241,.731,'pine'],[-4.014,-2.662,.795],[-2.38,2.58,.562],[4.392,1.631,.689],[2.156,-1.942,.651,'apple'],[3.832,-2.873,.295,'apple'],[4.173,-3.237,.391,'pine'],[-4.404,-3.31,.837,'pine'],[5.313,1.902,.77,'pine',-2.263],[4.517,-2.689,.477,'pine'],[-2.051,-1.481,.682,'pine'],[-4.15,.78,.506],[4.834,2.834,.41],[-.254,-1.153,.246]])tree(...a)
}
function groundCover(){
 for(let i=0;i<819;i++){
  let x=rand(-5.92,5.92),z=rand(-5.92,5.92),r=Math.hypot(x,z)
  if(r>5.836||r<1.53)continue
  let y=H(x,z)
  if(y< -1.84||Math.abs(y-H(x+.09,z))>.56)continue
  // Leave the cabin and stall floors clear, including the overhanging porch.
  if((x>1.55&&x<4.64&&z>2.17&&z<4.521)||
     (x<-.977&&x> -3.632&&z>3.705&&z<5.626)||
     (x< -1.27&&x> -4.07&&z< -3.48))continue
  let shrub=rand()<.223
  if(shrub&&((z>2.2&&x>-3.2&&x<3.91)||z<-3.1||(x>2.4&&z<1.16)))continue
  if(z>1.06&&z<4.552&&x>-2.1&&x<.482&&y<.454)continue
  if(shrub){
   for(let j=0;j<8;j++){
    const bush=rock(world,pick(leaves),x+rand(-.161,.161),y+rand(-.054,.168),z+rand(-.16,.16),rand(.069,.18),.122,.131)
    if(underPorch(bush.position.x,bush.position.z,.11)||nearPath(bush.position.x,bush.position.z,.375)||nearLongStair(bush.position.x,bush.position.z,.68,.90))world.remove(bush)
   }
  }else{
   let c=pick([0xffd031,0xffa122,0xfff2cd,0xff914f,0xfdf7d6])
   for(let j=0;j<5;j++){
    let a=x+rand(-.127,.127),b=z+rand(-.119,.119),h=rand(.096,.211)
    if(a>1.173&&a<3.056&&b<-4.608&&b> -5.594)continue
    if(grazed(a,b)||onTerrace(a,b,.122)||underPorch(a,b,.048)||nearPath(a,b,.294)||nearLongStair(a,b,.44,.52))continue
    const ground=H(a,b)
    if(Math.abs(ground-y)>.14||Math.abs(H(a,b+.054)-H(a,b-.054))>.143)continue
    rod(world,0x74822b,[a,ground-.044,b],[a+.017,ground+h,b],.009,.005,4)
    if(i%3)ball(world,c,a+.014,ground+h,b,.036,.027,.037)
   }
  }
 }
}