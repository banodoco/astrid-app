import * as T from 'three'
import { elevation } from './relief'
import { ball, clamp, fuse, group, shadow } from './kit'

type Point = readonly [number, number, number]
export interface Pose {
  lean?:number; look?:number; turn?:number; reach?:number; sit?:number
  eyesClosed?:boolean; step?:number; walk?:number; curl?:number; time?:number
  /** Optional point of contact in the unscaled animal's own frame. */
  paw?:Point; farPaw?:Point
}

const { sin, cos, PI } = Math
const mix = (a:number,b:number,q:number) => a+(b-a)*q
const cream=0xffe6b2, umber=0x5c2c1f, ink=0x291e1a
type Slice = [number,number,number,number,number?]

/** A single skin with a stepped bib cut into the same facets as the back.
 * Ring centers and radii are thousandths of the globe's radius. */
function skin(parent:T.Group, rings:number, sides:number, color:(i:number,j:number)=>number){
  const count=(rings-1)*sides*6
  const meshGeo=new T.BufferGeometry()
  const positions=new T.BufferAttribute(new Float32Array(count*3),3)
  const colors=new T.BufferAttribute(new Float32Array(count*3),3)
  const points=Array.from({length:rings*sides},()=>new T.Vector3())
  const map:number[]=[]
  const shade=new T.Color()
  for(let i=0;i<rings-1;i++)for(let j=0;j<sides;j++){
    const a=i*sides+j,b=i*sides+(j+1)%sides
    shade.setHex(color(i,Math.min(j,sides-j-1)))
    for(const k of [a,a+sides,b,b,a+sides,b+sides]){
      colors.setXYZ(map.length,shade.r,shade.g,shade.b)
      map.push(k)
    }
  }
  meshGeo.setAttribute('position',positions)
  meshGeo.setAttribute('color',colors)
  const mesh=new T.Mesh(meshGeo,new T.MeshLambertMaterial({vertexColors:true,flatShading:true}))
  meshGeo.boundingSphere=new T.Sphere(new T.Vector3(),.23)
  parent.add(mesh)
  const along=new T.Vector3(), belly=new T.Vector3(), cross=new T.Vector3()
  return (s:Slice[],axis:'profile'|'face'|'tail'='profile',support?:(points:T.Vector3[])=>void)=>{
    for(let i=0;i<rings;i++){
      const lo=s[Math.max(0,i-1)],hi=s[Math.min(rings-1,i+1)]
      const [x,y,z,depth,width=depth]=s[i]
      along.set(hi[0]-lo[0],hi[1]-lo[1],hi[2]-lo[2]).normalize()
      if(axis==='face')along.set(1,0,0)
      if(axis==='tail')belly.set(0,-1,0)
      else belly.set(along.y,-along.x,0)
      cross.crossVectors(belly,along).normalize()
      belly.crossVectors(along,cross).normalize()
      for(let j=0;j<sides;j++){
        const a=2*PI*j/sides
        points[i*sides+j].set(x,y,z).addScaledVector(belly,depth*cos(a))
          .addScaledVector(cross,width*sin(a)).multiplyScalar(.001)
      }
    }
    support?.(points)
    for(let k=0;k<count;k++){
      const p=points[map[k]]
      positions.setXYZ(k,p.x,p.y,p.z)
    }
    positions.needsUpdate=true
    meshGeo.computeVertexNormals()
  }
}

export function mink(parent:T.Object3D, fur=0xf17928, scale=1){
  const root=group(parent),head=group(root)
  root.scale.setScalar(scale)
  shadow(root,-.009,0,.068,.035,.002,.25)
  const dark=new T.Color(fur).multiplyScalar(.42).getHex()
  const chest=skin(root,8,12,(i,j)=>j<[0,1,2,2,3,3,3][i]?cream:fur)
  const shapeTail=skin(root,8,8,(i,j)=>i>=5 || i===4&&j===3 ? dark : fur)
  // The tail can span a whole bank. Sample under the rings in the planet's
  // own coordinates so spinning the globe never changes the contact point.
  const toLand=new T.Matrix4(), fromLand=new T.Matrix4(), sample=new T.Vector3()
  const lift=new T.Vector3()
  function supportTail(points:T.Vector3[]){
    toLand.identity()
    for(let node:T.Object3D=root;node.parent&&!(node.parent instanceof T.Scene);node=node.parent){
      if(node.matrixAutoUpdate)node.updateMatrix()
      toLand.premultiply(node.matrix)
    }
    const size=toLand.getMaxScaleOnAxis()
    let inverted=false
    // Each section is an octagon. Check its underside and both flanks,
    // then move the entire section together to keep the tail round.
    for(let start=8;start<points.length;start+=8){
      let rise=0
      for(let j=-2;j<=2;j++){
        sample.copy(points[start+((j+8)%8)]).applyMatrix4(toLand)
        const radius=sample.length()
        if(radius<.8||radius>1.21)continue
        const gap=1+elevation(sample.normalize())+.001*size-radius
        if(gap>rise){
          rise=gap
          lift.copy(sample)
        }
      }
      if(!rise)continue
      if(!inverted){fromLand.copy(toLand).invert();inverted=true}
      lift.transformDirection(fromLand).multiplyScalar(rise/size)
      for(let j=start;j<start+8;j++)points[j].add(lift)
    }
  }
  const face=skin(head,7,12,(i,j)=>j<[0,1,2,3,3,3][i]?cream:fur)
  face([[-19,0,0,0],[-13,0,0,15,16],[0,1,0,19,19],[13,0,0,17,17],
    [23,-3,0,11,12],[36,-4,0,7,7],[39,-4,0,0]],'face')
  ball(head,ink,.039,-.002,0,.012,.011,.014)
  const eyes=group(root)
  for(const z of [-1,1]){
    ball(head,fur,-.006,.015,z*.014,.015,.018,.012)
    ball(head,dark,-.002,.016,z*.016,.009,.011,.01)
    ball(eyes,ink,.019,0,z*.014,.011,.012,.009)
    ball(eyes,0xfff6d5,.021,.002,z*.017,.0035,.0035,.0035)
  }
  fuse(head)
  fuse(eyes)
  head.add(eyes)
  eyes.position.y=.006
  const limbs=[-1,1].map(side=>({
    side,
    arm:skin(root,6,8,(i)=>i>=3?dark:fur),
    thigh:ball(root,fur,0,0,0,.034,.045,.026),
    foot:ball(root,umber,0,0,0,.031,.013,.018)
  }))
  const phase=(fur%109)*.07+scale*11
  function pose({eyesClosed=false,lean=0,look=0,turn=0,reach=0,sit=0,step=0,walk=0,curl=0,time=0,paw,farPaw}:Pose={}){
    const c=clamp(curl),w=clamp(walk)*(1-c),s=clamp(sit)*(1-w),l=clamp(lean)
    const breath=sin(time*2.52+phase)*1.3, bob=-cos(2*step)*w*2
    const hipY=mix(28-6*s+9*w+bob,19,c)
    const shoulderX=mix(10+27*l-6*s,35,Math.max(w,c))
    const shoulderY=mix(mix(75-25*l-14*s+breath,38+bob,w),21+breath,c)
    const hx=mix(mix(34+19*l-9*s,54,w),29,c)
    const hy=mix(mix(111-20*l-20*s+breath,57+bob,w),20,c)
    const hz=36*c
    head.position.set(hx*.001,hy*.001,hz*.001)
    head.rotation.set(0,mix(turn,-2.61,c),mix(look-.12*l,-.14,c),'YXZ')
    const blink=(time+phase)%5.73
    eyes.scale.y=eyesClosed?.08:Math.max(.08,(1-c)*Math.min(1,Math.abs(blink-2.6)*14))
    chest([
      [-44,hipY-9,0,0],[-34,hipY-5,0,18,18],[-21,hipY,0,22,22],
      [mix(-21,shoulderX,.43)-6*(1-w)*(1-c),mix(hipY,shoulderY,.43),-4*c,18,17],
      [shoulderX,shoulderY,0,17,18],
      [mix(shoulderX,hx,.52),mix(shoulderY,hy,.52),hz*.3,14,14],
      [hx-4,hy-3,hz,14,15],[hx+5,hy+2,hz,0]
    ])
    // The hip leads the tail by about a quarter second at a walking pace.
    const sway=sin(time*1.68+phase)*4+sin(step-1.6)*w*10
    const tip=sin(time*1.21+phase)*3
    shapeTail([[-27,hipY,0,0],[-40,hipY-3,0,10],[-58,hipY-7,6*c,13],
      [-74+2*c,15+w*15,14*c+sway*.2,14],[-93+22*c,15+w*12,32*c+sway*.4,15],
      [-113+59*c,16+w*9,48*c+sway*.6,14],[-134+101*c,19+tip,54*c+sway,10],
      [-149+132*c,23+tip,52*c+sway,0]],'tail',supportTail)
    for(const {side,arm,thigh,foot} of limbs){
      // Alternating diagonal pairs. A planted foot recedes exactly half a stride.
      const stride=((step/(PI*2)+(side<0?.5:0))%1+1)%1
      const stance=(p:number)=>.5-Math.min(p,1-p)*2
      const lift=(p:number)=>p<.5?0:Math.pow(sin(p*PI*2),2)*13
      const fx=-13+s*10+w*42.5*stance(stride),fy=6+lift(stride)*w
      foot.position.set(.001*fx,.001*fy,.018*side)
      thigh.position.set((fx-24)*.0005,Math.max(.023,(hipY+fy+8)*.0005),.017*side)
      thigh.rotation.z=Math.atan2(fx+24,hipY-fy+6)
      const gait=(stride+.5)%1
      const tx=shoulderX,ty=shoulderY,tz=side*15
      const pin=side===1?paw:farPaw
      const px=pin?pin[0]*1000:mix(mix(tx+19+38*reach,40+42.5*stance(gait),w),17,c)
      const py=pin?pin[1]*1000:mix(mix(ty-30+30*reach,7+lift(gait),w),8,c)
      const pz=pin?pin[2]*1000:side*(19-2*reach)
      const bend=Math.max(0,1-Math.hypot(px-tx,py-ty)/57)*17
      const ex=(px+tx)/2-bend,ey=(py+ty)/2-bend
      arm([[tx-3,ty+3,tz,0],[tx,ty,tz,10],[ex,ey,side*20,8],
        [mix(ex,px,.73),mix(ey,py,.73),pz,6.6],[px,py,pz,7],[px+7,py,pz,0]])
    }
  }
  pose()
  return {root,head,pose}
}
