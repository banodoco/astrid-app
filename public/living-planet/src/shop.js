import {T,V,world,G,rod,box,beam,cone,ball,ring,rock,mesh,pick,rand,cos,sin,bark,wood,grain,ivory,brass,district} from './kit.js'
import {hanging} from './undergrowth.js'

const x0=-2.255,z0=4.696,yaw=.203
export function insideShop(x,z,margin=.07){
 const u=(x-x0)*cos(yaw)-(z-z0)*sin(yaw)
 const v=(x-x0)*sin(yaw)+(z-z0)*cos(yaw)
 if(Math.abs(u)>1.132+margin||v<-.705-margin)return false
 const front=u>.08-margin&&u<1.03+margin?.99:.705
 return v<front+margin
}

export function shopFrame(){
 const g=G(world,x0,-1.324,z0,yaw)
 g.name='market'
 district(41282,()=>{
  const base=G(g)
  base.name='market-foundation'
  box(base,0x71432a,-.425,-.086,.591,1.392,.092,.102)
  box(base,0xac6637,-.427,-.065,.646,1.402,.026,.016)
  for(const x of [-1.038,-.536,-.098]){
   const v=.601
   box(base,bark,x,-.097,-.018,.113,.102,1.283)
   const a=[x,-.107,v],b=[x+.126,-.741,v-.833]
   beam(base,wood,a,b,.102,.097).name='market-brace'
   beam(base,bark,[x,-.101,.154],b,.077,.076)
   ball(base,brass,x,-.096,.664,.019)
   rock(base,0x785442,...b,.247,.226,.259)
  }
  // The exposed end of the balcony is keyed into a crag at the bend.
  for(const [x,y,z,w,h,d] of [
   [-1.102,-.52,-.212,.318,.412,.244],[-.928,-.638,.017,.346,.318,.23],
   [-.708,-.375,.153,.334,.223,.301],[-.481,-.432,.243,.295,.316,.27],
   [-.241,-.311,.449,.351,.23,.245],[-.065,-.479,.38,.248,.303,.272],
   [-.526,-.772,-.022,.417,.426,.337],[-.394,-1.143,-.214,.34,.343,.291]
  ]){
   const r=rock(base,pick([0x7d6049,0x90705a,0x735844]),x,y,z,w,h,d)
   r.rotation.x=-.187
  }
  hanging(base,-1.111,-.228,-.032,-1.214,.463,.51,6)
  hanging(base,-.099,-.155,.628,.029,.345,.56,4)
 })
 return g
}

function pictogram(g,i,code){
 const ink=0xffedbf
 if(i===1){code(g,0,0,.009,.123,ink);return}
 if(i===0){
  for(const j of [-1,0,1]){
   const f=G(g,.113*j,j===0?.017:-.004,0,0,j===0?1:.84)
   ball(f,ink,0,.039,.01,.036,.035,.011)
   ball(f,ink,0,-.042,.009,.063,.033,.011)
   box(f,ink,0,-.059,.009,.126,.026,.021)
  }
  return
 }
 for(const j of [-1,1]){
  box(g,ink,0,j*.081,.01,.269,.016,.016)
  box(g,ink,j*.126,0,.01,.016,.156,.016)
 }
 ball(g,ink,.065,.033,.009,.022,.021,.012)
 for(const [x,rise,w] of [[-.047,.086,.14],[.042,.053,.112]]){
  const peak=G(g,x,-.055+rise*.5,.011)
  const m=cone(peak,ink,0,0,0,0,w/1.42,rise,4)
  m.scale.z=.102
  m.rotation.y=Math.PI/4
 }
}

export function wayfinder(code){
 const g=G(world,-.39,-1.057,5.303,.083)
 g.name='trail-sign'
 rod(g,bark,[0,-.755,-.085],[0,1.263,-.085],.058)
 cone(g,grain,0,1.265,-.085,.069,.071,.043,10)
 cone(g,0x754124,0,1.298,-.085,.016,.078,.04,10)
 for(let i=0;i<3;i++){
  const y=.473+i*.304,dir=i===1?1:-1
  const arrow=G(g,0,y,0)
  const f=new T.Shape()
  f.moveTo(-.363,-.122);f.lineTo(.282,-.122);f.lineTo(.416,0)
  f.lineTo(.282,.122);f.lineTo(-.363,.122);f.lineTo(-.363,-.122)
  const geometry=new T.ExtrudeGeometry(f,{depth:.071,bevelSize:.01,bevelThickness:.011,bevelSegments:2})
  const board=mesh(arrow,geometry,i===1?0x8c4b2c:0x955332)
  board.userData.board=i+3
  board.rotation.y=dir<0?Math.PI:0
  board.position.z=dir<0?.0355:-.0355
  for(let j of [-1,1]){
   ball(arrow,brass,.249*j,0,.045,.014,.014,.009)
   box(arrow,0xbf8051,-.031*dir,.106*j,.046,.631,.008,.004)
  }
  pictogram(G(arrow,0,0,.044),i,code)
 }
 district(17183,()=>{
  for(let j=0;j<8;j++){
   const a=j*2.4
   rock(g,pick([0x75802d,0x6b7c28,0x7b614e]),.151*cos(a),-.249+rand(-.024,.029),-.076+.102*sin(a),.094,.067,.093)
  }
 })
}