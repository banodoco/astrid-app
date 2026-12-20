import {T,G,V,world,rock,rod,grid,district,rand,pick,sin,cos,step} from './kit.js'
import {pond} from './fishing.js'

function reeds(p,x,y,z){
 for(let i=0;i<9;i++){
  const a=i*2.4,dx=sin(a),dz=cos(a),reach=rand(.064,.182),h=rand(.09,.27)
  const tip=[x+dx*reach,y+h,z+dz*reach]
  rod(p,pick([0x879531,0x5f792e,0xb8ac3e]),[x+dx*.047,y-.046,z+dz*.047],tip,.021,.003,5)
  if(i===1||i===3){
   const base=[x+dx*.074,y+h+.041,z+dz*.074]
   rod(p,0x989a3c,[x,y-.05,z],base,.009)
   rod(p,0x884324,base,[base[0]+dx*.017,base[1]+.078,base[2]+dz*.017],.021,.014)
  }
 }
}
// Cross-sections progress from just under the water, over the rim,
// then back into the base. Shape the back rim around the spillway.
function bank(back){
 const lake=back?{x:.18,z:-4.714,width:1.098,depth:1.34,y:-2.22}:pond
 const p=G(world,lake.x,lake.y,lake.z)
 const start=back?-1.61:-1.75,end=back?1.612:1.69
 const lip=a=>back?step(.36,.585,Math.abs(sin(a))):1
 function point(a,r,h){
  const x=back?sin(a):cos(a),z=back?-cos(a):sin(a)
  return V((lake.width+r)*x,h,(lake.depth+r)*z)
 }
 const section=[[-.121,-.149],[-.041,.007],[.088,.014],[.167,-.127],[.074,-.414],[-.162,-.621],[-.458,-.807],[-.85,-1.117],[-1,-1.344],[-1,-1.554]]
 const tint=[0x336862,0x687159,0x9c8663,0x7a6654,0x695443,0x806044,0x946139,0x845128,0x865230,0x824827]
 const segments=back?36:54
 const shelf=grid(p,0xffffff,segments+4,section.length-1,(u,v,i,j)=>{
  const side=Math.max(0,2-i,i-segments-2)
  const a=start+(i-2)*(end-start)/segments,[r,h]=section[j]
  const q=lip(a),s=sin(8*a+1)*.043+.047*sin(a*19)+.019*cos(37*a)
  const offset=r+.03*cos(i*2.4+j)+s*.61-(1-q)*.61
  const y=h+(j<4?.8:.64)*s+rand(-.018,.018)-(1-q)*.285
  const pos=point(a,offset,y)
  if(j>=5){
   // Close the shelf against the actual planet, not the pond ellipse.
   // Otherwise vertices beneath the narrow side overshoot the ground.
   const edge=point(a,.074,0)
   const x=edge.x+lake.x,z=edge.z+lake.z
   const r=Math.hypot(x,z)
   const terrace=[.676,.411,.175,.066,0][j-5]
   const base=[5.728,5.507,4.963,4.59,4.065][j-5]
   const radius=base+.62*(r-base)*terrace+.082*sin(i*1.413+j*.521)*terrace
   const k=(radius-.704*(1-q))/r
   pos.x=x*k-lake.x
   pos.z=z*k-lake.z
  }
  // The final two strips turn inward at both ends of each shore.
  // Their upper edge stays submerged. Their feet land inside the shell.
  if(side>0){
   const k=side*(.037+.054*step(2,5,j))
   pos.x-=(pos.x+lake.x)*k
   pos.z-=(pos.z+lake.z)*k
   pos.y-=.066*side
  }
  const stone=new T.Color(tint[j])
  return [...pos.toArray(),stone.multiplyScalar(rand(.894,1.079))]
 },true,true)
 shelf.name=back?'rear-bank':'pier-bank'
 const colors=[0x7b695a,0x786251,0x846e5e,0xa1886d,0x90795c,0x6c5d50,0x604f43]
 let idx=0
 for(let a=start;a<end;){
  const size=rand(.151,.294),s=back?sin(a):cos(a),c=back?cos(a):-sin(a)
  const length=Math.hypot(lake.width*c,lake.depth*s)
  const at=a
  a+=size*rand(1.37,1.68)/length
  if(lip(at)<.78)continue
  const corner=step(.62,1.264,Math.abs(at)),tall=rand(.128,.224)+corner*.086
  const high=.018+.052*sin(at*6.8)+corner*.084
  const center=point(at,rand(.034,.102),high-tall*.79)
  let yaw=Math.atan2(lake.width*c,lake.depth*s)
  if(back)yaw+=Math.PI
  const b=rock(p,pick(colors),...center.toArray(),rand(.13,.196),tall,size*1.175)
  b.rotation.y=yaw+rand(-.21,.21)
  if(idx%3!==1){
   const root=point(at,rand(-.019,.044),-.424+rand(-.096,.084))
   rock(p,pick(colors),...root.toArray(),.157+size*.354,rand(.143,.321),size*1.33).rotation.y=yaw
  }
  if(idx%4===0||corner>.52&&idx%2){
   const crest=point(at,.055,center.y+tall*.782)
   rock(p,pick([0x64742c,0x849635,0x758532]),...crest.toArray(),.131,.066,size*.73).rotation.y=yaw
   if(corner>.3)reeds(p,...crest.toArray())
  }
  idx++
 }
}
export function banks(){
 district(783201,()=>bank(false))
 district(783202,()=>bank(true))
}

export function headwaters(){
 // Match the channel widths at the two falls. Keep a clear gap down the
 // middle and set both supporting shoulders behind the falling sheets.
 const stone=[0x796658,0x8c745f,0x786865,0x826d5c,0x716054]
 function pier(x,z,top,base,r,front,moss){
  const h=top-base
  rock(world,pick(stone),x,(top+base)*.5-.052,z,r,h*.608,front)
  rock(world,pick(stone),x+.013,base+.113,z+.015,r*1.201,.223,front*1.14)
  rock(world,pick(stone),x-.012,top-.073,z,r*1.073,.145,front*1.037)
  if(!moss)return
  rock(world,pick([0x748333,0x68772a,0x8e9634]),x,top+.039,z,r*.914,.058,front*.943)
  for(let i=0;i<6;i++){
   const u=x+rand(-.092,.083),v=z+rand(-.094,.094)
   rod(world,pick([0x9da13b,0x7b942f,0xb0ae48]),[u,top+.061,v],[u+rand(-.052,.083),top+rand(.116,.236),v+rand(-.076,.056)],.015,.003,5)
  }
 }
 district(34822,()=>{
  pier(-.119,1.427,2.48,1.363,.253,.28,true)
  pier(-.064,1.693,2.255,1.266,.21,.169,false)
  pier(-1.508,1.593,2.426,1.329,.191,.212,true)
  pier(-1.462,1.886,2.03,1.304,.186,.224,false)
  pier(.136,2.104,1.419,.352,.217,.235,true)
  pier(.053,2.346,1.114,.294,.148,.194,false)
  pier(-1.313,2.307,1.366,.271,.185,.201,true)
  pier(-1.229,2.464,.879,.282,.138,.181,false)
  for(let i=0;i<9;i++){
   let x=-1.813+i*.148,r=rand(.133,.198),z=3.921+.55*Math.sqrt(Math.max(0,1-((x+.62)/1.376)**2))
   rock(world,pick(stone),x,.191+rand(-.035,.024),z,r,.174,.178)
   if(i%3!==0)rock(world,pick([0x77842d,0x9ba449]),x,.303,z+.036,r*.78,.069,.141)
  }
 })
}
