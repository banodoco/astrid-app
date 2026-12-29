import {T,G,V,grid,world,rod,rock,leaves,district,pick,rand,sin,cos,TAU} from './kit.js'
import {hanging} from './undergrowth.js'

// Irregular drooping skirts. Each layer has ten drooping whorls whose
// points are staggered so the lower limbs still see the sun.
export function fir(p){
 for(let i=0;i<5;i++){
  const base=.359+.298*i,r=.697-.099*i,turn=.77*i
  const deep=new T.Color([0x304720,0x35512b,0x456034,0x4c6633,0x658039][i])
  const light=new T.Color([0x51692e,0x537030,0x63843b,0x759146,0x91a44c][i])
  const size=Array.from({length:10},()=>rand(.814,1.147))
  grid(p,0xffffff,40,5,(u,v,j,k)=>{
   const a=u*TAU+turn+.23*v
   const q=j%4
   const depth=size[Math.floor((j%40)/4)]
   const reach=[.79,.937,1,.904][q]*depth
   const hang=[.057,.011,-.121,-.018][q]
   const f=[0,.97,1,.638,.305,.017][k]
   const t=[.146,.072,.136,.416,.662,i===4?1.075:.901][k]
   const offset=.071*sin(i*.83+v*.46)
   const x=offset+r*f*sin(a)*(reach+(1-reach)*v*v)
   const z=r*f*cos(a)*(reach+(1-reach)*v*v)
   const h=t+hang*(1-v)*1.4+.061*sin(u*TAU*3+i)*(1-v)
   const tint=deep.clone().lerp(light,.15+v*.76+.08*cos(a*11.))
   if(k===0)tint.multiplyScalar(.483)
   return [x,base+h,z,tint]
  },true,true)
  for(let k=0;k<10;k++){
   const a=(k+.5)*TAU/10+turn+.069,d=r*size[k]
   const tip=V(.071*sin(i*.83)+sin(a)*d,base+.025,cos(a)*d)
   const side=V(cos(a),0,-sin(a)).multiplyScalar(.148*d)
   const root=V(tip.x*.694,base+.353,tip.z*.694)
   const edge=tip.clone().multiplyScalar(.879);edge.y=base+.135
   grid(p,0xffffff,2,2,(u,v)=>{
    const q=root.clone().lerp(tip,v).addScaledVector(side,(u*2-1)*sin(v*Math.PI))
    if(v===.5){
     q.x=edge.x+side.x*(u*2-1);q.z=edge.z+side.z*(u*2-1)
     if(u===.5)q.y+=.076
    }
    return [...q.toArray(),light.clone().multiplyScalar(.72+.38*u)]
   },false,true)
  }
 }
}

// Root the shelves on vertices of the actual curved shell, including
// the underside where the height field alone cannot locate an anchor.
export function outcrops(){
 const shell=world.children[0].geometry.attributes.position
 const places=[
  [-.94,.849,.262,.256],[-1.529,1.081,.396,.362],[-1.222,1.526,.272,.209],
  [-1.699,2.269,.341,.396],[-1.07,2.049,.254,.234],[-1.886,2.663,.233,.251],
  [-2.24,3.184,.286,.39],[-1.242,-.169,.227,.261],[-1.491,-2.083,.392,.374],
  [-1.868,-2.416,.271,.344],[-2.113,-1.836,.231,.324]
 ]
 district(305916,()=>{
  for(const [i,[y,z,r,h]] of places.entries()){
   let cost=1e6,id=0
   for(let k=0;k<shell.count;k++){
    const x=shell.getX(k)
    if(x>-4.289)continue
    const score=(shell.getY(k)-y)**2+(shell.getZ(k)-z)**2+x*.046
    if(score<cost){id=k;cost=score}
   }
   const at=V().fromBufferAttribute(shell,id)
   const g=G(world,at.x+.027,at.y,at.z,Math.atan2(at.x,at.z))
   rock(g,pick([0x8d6d51,0x987759,0x715748,0x855e45]),0,0,0,r,h,r*.766)
   if(i%3===1){
    rock(g,0x695344,-r*.298,-h*.711,.033,r*.678,h*.544,r*.709)
    hanging(g,0,h*.76,r*.623,0,r*1.357,.73,5)
   }
   rock(g,pick(leaves),0,.782*h,.023,r*1.035,h*.312,r*.824)
   for(let j=0;j<6;j++){
    let u=rand(-r*.67,r*.67)
    rock(g,pick(leaves),u,h*.862,rand(.049,.13),.081,.081,.077)
   }
  }
 })
}
