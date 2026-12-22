import {T,G,cone,mesh,box,rod,rock,wood,bark,brass,grain,world,lamp,light,mix,step,cos,sin,district,pick,rand} from './kit.js'

// Frame used by the joinery, side window, terrain cut, and vegetation mask.
const x0=3.185,z0=3.049,turn=.093
export function studioSite(){
 const site=G(world,x0,.54,z0,turn)
 site.name='studio-house'
 return site
}
export function underPorch(x,z,margin=0){
 const u=(x-x0)*cos(turn)-(z-z0)*sin(turn)
 const v=(x-x0)*sin(turn)+(z-z0)*cos(turn)
 return Math.abs(u)<1.29+margin&&Math.abs(v)<.82+margin
}

// Each tread has two independent shoulders. The inner edge follows the
// tight radius while the outer corners spread around the switchback.
const shoulders=[
 [2.750,4.933,2.444,4.497], [2.920,4.767,2.494,4.486],
 [2.996,4.562,2.525,4.466], [2.957,4.349,2.526,4.433],
 [2.804,4.181,2.492,4.397], [2.618,4.066,2.419,4.381],
 [2.422,4.016,2.273,4.378], [2.214,4.006,2.095,4.374],
 [2.006,3.938,1.874,4.326], [1.806,3.739,1.656,4.256]
]
const levels=[-.391,-.296,-.194,-.094,.013,.125,.239,.353,.46]
const treads=levels.map((y,i)=>{
 const [a,b,c,d]=shoulders[i], [e,f,g,h]=shoulders[i+1]
 return {y,ring:[[a,b],[e,f],[g,h],[c,d]]}
})
export function studioGrade(x,z,y){
 const u=(x-x0)*cos(turn)-(z-z0)*sin(turn)
 const v=(x-x0)*sin(turn)+(z-z0)*cos(turn)
 const bench=step(1.43,1.227,Math.abs(u))*step(1.063,.756,Math.abs(v))
 y=mix(y,.49,bench)
 if(z<3.66||z>4.99||x<1.55||x>3.06)return y
 for(const {y:height,ring} of treads){
  let side=Infinity
  for(let i=0;i<4;i++){
   const [a,b]=ring[i],[c,d]=ring[(i+1)%4]
   side=Math.min(side,((x-a)*(d-b)-(z-b)*(c-a))/Math.hypot(c-a,d-b))
  }
  if(side>-.074)y=Math.min(y,mix(y,height-.079,step(-.074,.003,side)))
 }
 return y
}

export function studioSteps(){
 const g=G(world)
 g.name='studio-steps'
 const palette=[0xcd9463,0xdbac72,0xe2b17a,0xca9664]
 treads.forEach(({ring,y},i)=>{
  const p=G(g,0,y,0)
  function contour(up,taper){
   return ring.map(([x,z],k)=>{
    const [b,c]=ring[(k+2)%4]
    return [mix(x,b,taper),up,mix(z,c,taper)]
   })
  }
  stoneBlock(p,palette[i%4],contour(-.274,.002),contour(-.017,.002),contour(0,.036))
 })
}

// Shared bevel for both the long stair and the studio steps. Winding
// follows the perimeter with the top facing +y.
export function stoneBlock(parent,tint,low,lip,top){
 const xyz=[],colors=[]
 function tri(a,b,c,value){
  xyz.push(...a,...b,...c)
  for(let n=0;n<3;n++)colors.push(value,value,value)
 }
 for(let j=0;j<4;j++){
  const k=(j+1)%4
  tri(low[j],low[k],lip[k],.86);tri(low[j],lip[k],lip[j],.86)
  tri(lip[j],lip[k],top[k],1.12);tri(lip[j],top[k],top[j],1.12)
 }
 tri(top[0],top[1],top[2],1);tri(top[0],top[2],top[3],1)
 tri(low[2],low[1],low[0],.75);tri(low[3],low[2],low[0],.75)
 const geo=new T.BufferGeometry()
 geo.setAttribute('position',new T.Float32BufferAttribute(xyz,3))
 geo.setAttribute('color',new T.Float32BufferAttribute(colors,3))
 geo.computeVertexNormals()
 return mesh(parent,geo,tint)
}

// Timber walkway across the small gully at the end of the front road.
// Each joint is shared by two planks. Outer posts carry a slack hemp rail.
export function rimWalk(){
 const path=G(world)
 path.name='market-walk'
 const curve=new T.CatmullRomCurve3([
  new T.Vector3(-.949,-1.287,5.249),new T.Vector3(-.881,-1.293,5.527),
  new T.Vector3(-.681,-1.311,5.765),new T.Vector3(-.303,-1.408,5.857),
  new T.Vector3(.019,-1.477,5.721),new T.Vector3(.284,-1.524,5.595)
 ])
 const cuts=[]
 for(let i=0;i<=10;i++){
  const q=curve.getPointAt(i/10),f=curve.getTangentAt(i/10)
  const side=new T.Vector3(f.z,0,-f.x).normalize()
  cuts.push([q.clone().addScaledVector(side,.218),q.clone().addScaledVector(side,-.218)])
 }
 for(let i=0;i<10;i++){
  const a=cuts[i],b=cuts[i+1],polygon=[a[1],b[1],b[0],a[0]]
  function rim(dy,amount){
   return polygon.map((v,k)=>{
    const inset=v.clone().lerp(polygon[(k+2)%4],amount)
    inset.y+=dy
    return inset.toArray()
   })
  }
  stoneBlock(path,[0xbc723a,0xa75d31,0xc07e4b,0xb06a3d][i%4],rim(-.081,.018),rim(-.014,.018),rim(0,.054))
  for(const n of [0,1]){
   const from=a[n].clone().lerp(a[1-n],.129)
   const to=b[n].clone().lerp(b[1-n],.129)
   const stud=from.clone().lerp(to,.5)
   cone(path,0x673b2b,stud.x,stud.y,stud.z,.013,.013,.007,6)
   from.y-=.112;to.y-=.112
   rod(path,bark,from.toArray(),to.toArray(),.062)
  }
 }
 let last
 for(const i of [2,5,8]){
  const p=cuts[i][1].clone().lerp(cuts[i][0],.089)
  const q=p.clone();q.y+=.293
  const anchor=p.clone();anchor.z-=.417;anchor.y-=.892
  const bottom=p.clone();bottom.y-=.162
  rod(path,bark,bottom.toArray(),q.toArray(),.036,.031)
  rod(path,wood,bottom.toArray(),anchor.toArray(),.049,.067)
  cone(path,brass,q.x,q.y,q.z,.032,.04,.028)
  q.y-=.052
  if(last){
   let prev=last
   for(let n=1;n<=7;n++){
    let next=last.clone().lerp(q,n/7)
    next.y-=.055*sin(Math.PI*n/7)
    rod(path,0xd3a563,prev.toArray(),next.toArray(),.014)
    prev=next
   }
  }
  last=q
 }
}

// Curved stone-and-timber connecting walkway linking the bottom of the long
// curving stone staircase cleanly around the front-left bluff & Makers' stall
// directly into market-walk (and onward to the front road & bridge).
export function stairWalk(){
 district(718249,()=>{
  const path=G(world)
  path.name='stair-market-walk'
  const curve=new T.CatmullRomCurve3([
   new T.Vector3(-3.486,-1.344,4.071),
   new T.Vector3(-3.735,-1.354,4.551),
   new T.Vector3(-3.623,-1.364,5.141),
   new T.Vector3(-3.434,-1.364,5.715),
   new T.Vector3(-2.936,-1.364,5.949),
   new T.Vector3(-2.262,-1.349,5.902),
   new T.Vector3(-1.596,-1.329,5.816),
   new T.Vector3(-1.077,-1.304,5.658),
   new T.Vector3(-0.921,-1.292,5.422)
  ])
  const count=14,half=.162
  const stoneCount=4 // first 4 bevelled sandstone stepping slabs along the grassy bluff
  const cuts=[]
  for(let i=0;i<=count;i++){
   const q=curve.getPointAt(i/count),f=curve.getTangentAt(i/count)
   const side=new T.Vector3(f.z,0,-f.x).normalize()
   cuts.push([q.clone().addScaledVector(side,half),q.clone().addScaledVector(side,-half)])
  }
  const stonePalette=[0xdcb27e,0xd1a375,0xc89764,0xe7c08a]
  const plankPalette=[0xbc723a,0xa75d31,0xc07e4b,0xb06a3d]
  for(let i=0;i<count;i++){
   const a=cuts[i],b=cuts[i+1],polygon=[a[1],b[1],b[0],a[0]]
   function rim(dy,amount){
    return polygon.map((v,k)=>{
     const inset=v.clone().lerp(polygon[(k+2)%4],amount)
     inset.y+=dy
     return inset.toArray()
    })
   }
   if(i<stoneCount){
    // Deeply grounded sandstone stepping slabs transitioning smoothly off the long stone stairs.
    stoneBlock(path,stonePalette[i%4],rim(-.22,.008),rim(-.016,.008),rim(0,.048))
    if(rand()<.75){
     const edge=a[1].clone().lerp(b[1],rand(.25,.75))
     rock(path,0xad825b,edge.x,edge.y-.012,edge.z,.058,.026,.054)
    }
   }else{
    // Rustic timber boardwalk planks matching market-walk's joinery and palette.
    stoneBlock(path,plankPalette[(i-stoneCount)%4],rim(-.078,.016),rim(-.013,.016),rim(0,.046))
    for(const n of [0,1]){
     const from=a[n].clone().lerp(a[1-n],.14)
     const to=b[n].clone().lerp(b[1-n],.14)
     const stud=from.clone().lerp(to,.5)
     cone(path,0x673b2b,stud.x,stud.y,stud.z,.011,.011,.006,6)
     from.y-=.104;to.y-=.104
     rod(path,bark,from.toArray(),to.toArray(),.052)
    }
   }
  }
  // Four outer cliffside handrail posts with brass finials, diagonal cliff struts, and slack hemp rope.
  let last
  const ropeSpan=(from,to)=>{
   let prev=from
   for(let n=1;n<=7;n++){
    const next=from.clone().lerp(to,n/7)
    next.y-=.052*sin(Math.PI*n/7)
    rod(path,0xd3a563,prev.toArray(),next.toArray(),.013)
    prev=next
   }
  }
  for(const i of [3,6,9,12]){
   const p=cuts[i][1].clone().lerp(cuts[i][0],.085)
   const q=p.clone();q.y+=.268
   const bottom=p.clone();bottom.y-=.155
   const radialIn=new T.Vector3(-p.x,0,-p.z).normalize()
   const anchor=p.clone().addScaledVector(radialIn,.95)
   anchor.y-=.82
   rod(path,bark,bottom.toArray(),q.toArray(),.034,.029)
   rod(path,wood,bottom.toArray(),anchor.toArray(),.046,.062)
   cone(path,brass,q.x,q.y,q.z,.029,.036,.026)
   q.y-=.048
   if(last)ropeSpan(last,q)
   last=q
  }
  // Continue the hemp rope seamlessly into market-walk's first outer post.
  if(last)ropeSpan(last,new T.Vector3(-1.014,-1.053,5.657))
 })
}

// The last stretch of road crosses a shallow inlet. Leave two culverts
// underneath the slabs. The coping stones follow the grade of the road.
function dressed(p,c,x,z,w,d,bottom,top,bevel=.014){
 const loop=(y,b)=>[[-1,-1],[-1,1],[1,1],[1,-1]].map(([i,k])=>
  [x+i*(w*.5-b),y,z+k*(d*.5-b)])
 return stoneBlock(p,c,loop(bottom,0),loop(top-bevel,0),loop(top,bevel))
}
export function causeway(tile,i,width,tint){
 const span=width*.44+.29
 const base=i<30?-.146:-.071
 dressed(tile,tint,0,0,span,.211,base,.027,.011)
 if(i<29)return
 // A pair of string courses bridges the short gaps between stone piers.
 for(const side of [-1,1]){
  box(tile,0x92614a,side*.181,-.087,0,.084,.063,.216)
 }
 if(i===30||i===32||i===33)return
 const w=i===35?.583:.469
 const depth=i===29?.263:i===35?.207:.177
 const g=G(tile)
 g.name='inlet-pier'
 g.rotation.x=-tile.rotation.x
 dressed(g,0x706154,0,0,w+.046,depth+.032,-.515,-.209)
 dressed(g,0x997561,0,0,w-.026,depth,-.218,-.127)
 dressed(g,0xb98860,0,0,w+.012,depth+.054,-.139,-.051)
}
export function studioFootings(p){
 for(const x of [-1.17,1.17]){
  const pier=G(p,x,0,.702)
  pier.name='porch-footing'
  dressed(pier,0x79604f,0,0,.235,.213,-.562,-.152)
  dressed(pier,0xad7853,0,0,.216,.197,-.163,-.07)
  box(p,bark,x,-.063,0,.168,.078,1.604)
 }
}
