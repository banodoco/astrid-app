import * as T from 'three'
import {ball,box,ease,fuse,group,hit,type Update} from './kit'

const {sin,cos,PI}=Math
const rad=PI/180
// A southern crossing carries the flock above the mail
// route. On the other side the birds rise on the air above the cliffs.
function track(t:number,out:T.Vector3){
  const lon=(t*12-126)*rad
  const lat=rad*(15*cos(lon*2)-4*sin(lon*3))
  const radius=1.53+.012*sin(lon*4+.7)
  return out.setFromSphericalCoords(radius,PI/2-lat,lon)
}

function swift(world:T.Group,index:number){
  const root=group(world)
  root.name=['Swift leader','Swift left','Swift right'][index]
  root.userData.airborne=true
  hit(root,'swifts')
  const indigo=0x29354a
  ball(root,indigo,0,0,0,.068,.024,.025)
  ball(root,0xffe6bd,.006,-.006,0,.049,.016,.023)
  ball(root,0xb95b32,.025,-.002,0,.017,.017,.021)
  ball(root,0xd49946,.035,0,0,.014,.006,.009)
  for(const sign of [-1,1]){
    box(root,indigo,-.035,.001,.009*sign,.034,.004,.008).rotateY(.33*sign)
    ball(root,0x151e2f,.025,.003,.01*sign,.005,.005,.004)
  }
  fuse(root)
  const wings=[-1,1].map(side=>{
    const shoulder=group(root,.005,.005,side*.008)
    const points=[-.018,0,0, .016,0,0, .013,.003,.03*side, -.009,0,.033*side, -.033,-.006,.072*side]
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute(points,3))
    geo.setIndex([0,1,2,0,2,3,3,2,4])
    geo.computeVertexNormals()
    const wing=new T.Mesh(geo,new T.MeshLambertMaterial({color:0x394862,side:T.DoubleSide,flatShading:true}))
    shoulder.add(wing)
    return {shoulder,side}
  })
  return {root,wings}
}

export function buildSwifts(world:T.Group):Update {
  const birds=[0,1,2].map(i=>swift(world,i))
  const ahead=new T.Vector3(),up=new T.Vector3(),side=new T.Vector3(),axes=new T.Matrix4()
  let last=-Infinity
  return f=>{
    const stamp=f.t-f.age('swifts')
    if(stamp>last+2.35)last=stamp
    birds.forEach(({root,wings},i)=>{
      const offset=[0,-1,1][i]
      const t=f.t-[0,.46,.88][i]
      const startled=sin(PI*ease(f.t-last-.12*i,0,2.1))
      track(t,root.position)
      up.copy(root.position).normalize()
      track(t+.035,ahead).sub(root.position).projectOnPlane(up).normalize()
      side.crossVectors(ahead,up).normalize()
      root.position.addScaledVector(side,offset*(.123+.019*sin(t*1.6)+.083*startled))
      root.position.addScaledVector(up,.01*sin(t*3+i)+startled*(i?.022:.084))
      root.quaternion.setFromRotationMatrix(axes.makeBasis(ahead,up,side))
      root.rotateX(.31*sin(t*.84)+offset*.68*startled)
      // A few strokes, a glide, then the bird behind catches up.
      const beat=ease(sin(t*2.17+i*.33),-.55,.66)
      const lift=.12+(.83*sin(t*12.7+i)*beat)+.14*startled
      for(const {shoulder,side} of wings)shoulder.rotation.x=-side*lift
    })
  }
}
