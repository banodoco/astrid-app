import {T,G,world,rock,rod,grid,ball,rand,pick,cos,sin,district} from './kit.js'

// Low arched leaves, folded around the midrib and attached to the stem.
const dark=[0x435624,0x536325,0x64742b,0x526328],bright=[0x728a31,0x8d993a,0x9cae45,0x7d9135]
function leaf(p,x,y,z,j,size,sun){
 const blade=G(p,x,y,z,j*rand(.07,.71),size)
 blade.rotation.z=j*rand(.31,1.132)
 const tint=pick(sun?bright:dark)
 const shape=(u,v)=>{
  const a=Math.sin(v**.61*Math.PI)
  return [(u-.5)*1.061*a,-v,.334*v+.163*a-.13*Math.abs(u-.5),new T.Color(0xffffff).multiplyScalar(.84+.24*u)]
 }
 grid(blade,tint,2,4,shape)
 grid(blade,tint,2,4,shape,true)
}
export function hanging(p,x,y,z,yaw,width,depth,stems=7){
 const g=G(p,x,y,z,yaw)
 for(let i=0;i<stems;i++){
  const start=(i+.5)/stems-.5,a=start*width
  const len=rand(.341,1)*depth*(1-.46*Math.abs(start))
  const u=rand(-.044,.027)
  rock(g,pick(bright),a,-.017,u-.022,.111,.071,.097)
  const count=Math.ceil(len/.076)
  const at=t=>[a+.045*(sin(6*t+i*2)-sin(i*2)),-len*t,u+.054+.034*sin(Math.PI*t)]
  for(let j=0;j<count;j++){
   const q=at(j/count),r=at((j+1)/count)
   rod(g,0x566028,q,r,.009,.006,4)
   const s=rand(.105,.154)*(1-.41*j/count)
   leaf(g,...q,j%2===0?1:-1,s,j<2||i%4===0)
   if(j%2===0)leaf(g,...r,j%2===0?-1:1,s*.8,j<1)
   if(j===0&&i%3===1){
    for(let k=0;k<4;k++)ball(g,0xffdb7b,a+.023*cos(k*1.57),-.057+.024*sin(k*1.57),q[2]+.056,.019)
    ball(g,0xd57434,a,-.057,q[2]+.067,.014)
   }
  }
 }
}
export function ravines(){
 district(4459231,()=>{
  hanging(world,2.585,-.523,-5.541,Math.PI,.547,.635,6)
  hanging(world,1.581,-.508,-5.556,Math.PI,.436,.483,5)
  hanging(world,4.037,1.045,-3.828,Math.PI*.5,.269,.394,3)
  hanging(world,4.031,.918,-3.374,Math.PI*.5,.443,.688,4)
  hanging(world,1.616,1.021,-4.572,Math.PI,.476,.746,5)
  hanging(world,-1.395,2.422,1.724,.24,.381,.612,4)
  for(const [x,y,z] of [[2.629,-.737,-5.316],[2.278,-.946,-5.219],[2.576,-1.275,-5.127],[1.52,-.832,-5.294],[1.763,-1.137,-5.274]]){
   rock(world,pick([0x806e5b,0x846956,0x87715e]),x,y,z,.304,.281,.278)
  }
 })
}
