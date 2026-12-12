import * as T from 'three'
import { place, type Update } from './kit'
import { elevation } from './relief'

type Plant = 'reed' | 'fern' | 'heather' | 'grass'
type Bed = [lon: number, lat: number, size: number, groups: number]

// Leave each of the footpaths, the meadow circuit and the lee of the rose open.
// Tufts extend east from each mark. The longer blades curl back into the wind.
const beds: Record<Plant, Bed[]> = {
  reed: [
    [-9,33,1,1], [-29,16,.91,2], [-23,11,.7,1], [2,8,.92,1],
    [-2,-3,.88,2], [-11,-11,.67,2], [-36,-26,.86,1], [-2,-30,.85,2],
  ],
  fern: [
    [-32,17,.8,1], [-15,5,.77,1], [-34,10,.81,2], [8,0,.9,1],
    [-12,-17,.8,1], [-35,-40,.98,1], [-72,45,.8,1], [-109,33,.78,1],
    [76,18,.92,2], [144,16,.82,1], [-166,25,.75,1], [147,7,.8,2], [-136,-28,.96,2],
  ],
  heather: [
    [-50,38,1.03,2], [24,57,.9,1], [37,35,.92,1], [45,16,.8,2],
    [-42,-35,.92,1], [14,-39,1.06,2], [70,-25,.77,1], [99,8,.85,2],
    [118,48,1.05,2], [161,-5,.75,1], [-178,-16,.9,2], [177,32,.84,1], [-138,36,1.05,1],
    [-133,20,.95,2], [-149,-36,.86,2], [-111,-25,.8,1], [-83,-24,1,1], [-79,15,.75,1],
  ],
  grass: [
    // The ridgeline is visible in profile above the wheel.
    [-69,58,.92,2], [-57,53,.79,2], [-41,63,.83,2], [-18,72,.72,3],
    [4,61,.96,2], [31,65,.82,2], [53,55,.81,1], [19,44,.68,2],
    [-38,39,.63,1], [-35,16,.7,1], [-20,7,.8,1], [-11,7,.76,1],
    [-40,-2,.71,2], [10,10,.79,1], [25,1,.92,2], [24,-23,.73,1],
    [10,-23,.65,2], [0,-43,.75,2], [3,-50,.87,3], [-38,-30,.68,2],
    [-64,-28,.73,2], [-58,5,.84,2], [-76,11,.82,1], [-83,23,.8,2],
    [-107,14,.91,2], [-126,13,.83,1], [-143,22,.95,2], [156,34,.74,2], [-138,48,.85,2],
    [-166,40,.81,2], [-176,30,.97,2], [-154,-13,.8,1], [-165,-24,.72,3],
    [-119,-37,.71,2], [-92,-34,.82,2], [161,40,.82,2], [141,33,.73,2],
    [110,19,.98,2], [97,51,.88,2], [117,37,.9,2], [85,8,.93,2], [64,12,.76,1], [55,-18,.77,1],
    [91,-21,.79,2], [81,-45,.85,2], [50,-45,.85,2], [42,31,.81,2],
  ],
}

export function buildThicket(world: T.Group): Update {
  const pos: number[] = [], rgb: number[] = [], idx: number[] = []
  const root = new T.Object3D()
  const t = new T.Vector3(), color = new T.Color()
  let seed = 0
  const rand = () => (seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 4294967296
  function vertex(x: number,y: number,z: number,tone: number,gain=1) {
    t.set(x,y,z).applyMatrix4(root.matrix)
    color.setHex(tone).multiplyScalar(gain)
    pos.push(t.x,t.y,t.z)
    rgb.push(color.r,color.g,color.b)
    return pos.length / 3 - 1
  }

  // A folded blade has a dark foot, a midrib catching the sun, and a single fine tip.
  function blade(x:number,y:number,z:number,dx:number,dy:number,dz:number,width:number,
                 lift:number,base:number,tip:number,gain:number) {
    const k = width / Math.max(.001,Math.hypot(dx,dz))
    const u = -dz*k, v = dx*k
    const a=vertex(x-u*.33,y,z-v*.33,base,gain)
    const b=vertex(x+u*.33,y,z+v*.33,base,gain)
    const mx=x+dx*.38, my=y+dy*.56+lift, mz=z+dz*.38
    const l=vertex(mx-u,my,mz-v,tip,gain*.58)
    const m=vertex(mx,my+width*.43,mz,tip,gain*.94)
    const r=vertex(mx+u,my,mz+v,tip,gain*.7)
    const end=vertex(x+dx,y+dy,z+dz,tip,gain*1.14)
    idx.push(a,b,m, a,m,l, b,r,m, l,m,end, m,r,end)
  }

  function tuft(kind:Plant) {
    const broad = kind==='fern' || kind==='heather'
    const reed = kind==='reed'
    const base = broad?0x364929:reed?0x4c6031:0x60652e
    const palette = broad?[0x75923e,0x679047,0x99a84a]:reed?
      [0xabb349,0x9ca145,0x748f48]:[0xb4be50,0x9ba842,0xd1bb59]
    const count = (broad?13:7) + Math.floor(4*rand())
    for(let i=0;i<count;i++){
      const a=i*2.39996+rand()*.45
      const x=Math.cos(a), z=Math.sin(a)
      const spread = (.4+rand()*.6)*(broad ? .068 : .039)
      const r=(.18+rand()*.81)*(broad ? .025 : .014)
      const h=(broad ? .053 : reed ? .078 : .062)*(.5+rand()*.48)
      const width=(broad ? .016 : .0081)*(.7+.5*rand())
      const tip=palette[Math.floor(rand()*palette.length)]
      const gain=.84+.26*rand()
      const dx=x*spread-.024, dz=z*spread
      // Sample each root independently so blades stay planted on steep banks.
      t.set(x*r,0,z*r).applyMatrix4(root.matrix)
      const radius=t.length()
      const y=(1+elevation(t.normalize())-radius)/root.scale.y-.008
      blade(x*r,y,z*r,dx,h,dz,width,broad ? .013 : .006,base,tip,gain)
      if(kind==='fern' && i%4===0){
        // Three pairs of folded leaflets along each of the taller fronds.
        for(let j=0;j<3;j++){
          const q=.25+.18*j
          const rib=q<.38 ? q/.38 : (1-q)/.62
          for(const s of [-1,1]){
            blade(x*r+dx*q,y+h*q+rib*(.013+.18*h+.43*width),z*r+dz*q,
              dx*.27-s*z*.023,.011,dz*.27+s*x*.023,.006,.003,base,tip,gain)
          }
        }
      }
      if(kind==='heather' && i%4===1) {
        // Soft, dusty pink buds nestled in the leaf tips.
        const bx=x*r+dx, by=y+h-.004, bz=z*r+dz
        const hue=rand()<.52?0xda9b89:0xe6b68f
        for(let j=0;j<3;j++){
          const ang=j*Math.PI*2/3
          blade(bx,by,bz,.012*Math.cos(ang),.013,.012*Math.sin(ang),
            .005,.002,0xb17961,hue,.95)
        }
      }
    }
  }

  for(const kind of Object.keys(beds) as Plant[]) {
    for(const [lon,lat,size,groups] of beds[kind]){
      seed = Math.imul(lon+181,333967) + (lat+91)*659
      const wind=26*Math.sin(lon*.06+lat*.11)
      for(let i=0;i<groups;i++){
        const d=(kind==='heather' || kind==='fern')?4.7:3.1
        const x=lon+i*d/Math.cos(lat*Math.PI/180)
        const y=lat+(i?(rand()-.5)*3:0)
        place(root,x,y,wind+(rand()-.5)*26)
        root.scale.setScalar(size*(i ? .46+.31*rand() : 1))
        root.updateMatrix()
        tuft(kind)
      }
    }
  }

  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  geo.setAttribute('color',new T.Float32BufferAttribute(rgb,3))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  const patch=new T.Mesh(geo,new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}))
  patch.name='Sheltered banks and windswept slopes'
  // The plants never own an interaction.
  patch.raycast=()=>{}
  world.add(patch)
  return ()=>{}
}
