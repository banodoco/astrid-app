import * as T from 'three'
import {type Update} from './kit'

// Every stretch of water shares the visit's simulation clock. The light is
// painted directly into the Lambert surface, so it follows the actual facets,
// receives shadows and never floats above a bend, bank or passing animal.
const clocks=new WeakMap<T.Group,T.Vector2>()
function clock(world:T.Group){
  let value=clocks.get(world)
  if(!value){value=new T.Vector2(0,1);clocks.set(world,value)}
  return value
}

// xy = across/downstream distances, z = current (zero for still water,
// one for a river, two across the falls), w = shoreline fade.
const fragment=`
  if (vWater.w > .001) {
    vec2 p = vWater.xy;
    float rapid = max(vWater.z - 1., 0.);
    float sun = waterClock.y;
    float t = waterClock.x;
    float drift = t*(.78 + 1.94*vWater.z);
    // Two crossing ripples. Their crests briefly join into a broken line
    // of reflected light, rather than flashing the whole surface together.
    float fold = sin(p.x*39. + p.y*31. - t*.91);
    float river = min(1.,vWater.z);
    float eddy = sin(p.y*66. + p.x*18. - t*1.71);
    float phase = p.y*173. + fold*.83 + .44*sin(p.x*77.-t*.71) + eddy*.73 - drift;
    float secondary = p.y*286. - p.x*22. - 1.12*fold - drift*1.41;
    float chop = sin(phase);
    float crossWave = sin(secondary);
    float envelope = .53 + .29*sin(p.x*72.+p.y*41.+t*1.25) + .24*sin(p.x*116.-fold-t*.73);
    // Fade details smaller than a pixel at the limb of the globe.
    float px = fwidth(phase);
    float aa = min(.2,px*.13);
    float visible = 1.-smoothstep(1.7,3.8,px);
    float edge = smoothstep(.91-.10*sun-aa,1.+aa,chop);
    float crest = edge*smoothstep(.37,.88,envelope);
    float pin = smoothstep(.89-aa,1.+aa,crossWave)*smoothstep(.68,.95,envelope)*.58;
    float gleam = visible*(crest+pin)*(1.-.4*river)*(1.-.91*rapid);
    // Longer, brighter combs spill down the two steeper sills.
    if (rapid>.001) {
      float stream = p.y*62.-t*4.7;
      float ribs = p.x*359. + .85*sin(p.x*102.+.5*fold);
      float teeth = sin(ribs + .76*sin(stream+p.x*79.) + .42*eddy);
      float spill = sin(stream*1.44+fold+sin(ribs*.24)*3.1);
      float streak = smoothstep(-.24,.98,teeth)*(.07+.93*smoothstep(-.85,.78,spill));
      gleam += rapid*streak*.82;
    }
    vec3 pearl = mix(vec3(.37,.7,.98),vec3(.97,1.,.79),sun);
    float light = .6+.4*smoothstep(.02,.30,outgoingLight.g);
    float wash = (chop*.13+crossWave*.06+fold*.08)*visible;
    outgoingLight *= 1.+vWater.w*wash;
    outgoingLight += pearl*(vWater.w*min(1.,gleam)*light*mix(.47,.67,sun));
  }
`
function paint(world:T.Group,mesh:T.Mesh){
  const waterClock=clock(world)
  const material=mesh.material as T.MeshLambertMaterial
  material.onBeforeCompile=shader=>{
    shader.uniforms.waterClock={value:waterClock}
    shader.vertexShader='attribute vec4 waterFlow; varying vec4 vWater;\n'+shader.vertexShader
      .replace('#include <begin_vertex>','#include <begin_vertex>\n vWater=waterFlow;')
    shader.fragmentShader='uniform vec2 waterClock; varying vec4 vWater;\n'+shader.fragmentShader
      .replace('#include <opaque_fragment>',fragment+'\n#include <opaque_fragment>')
  }
}

export function shinePool(world:T.Group,surface:T.Object3D,type:'pond'|'moon'){
  surface.traverse(mesh=>{
    if(!(mesh instanceof T.Mesh))return
    const a=mesh.geometry.attributes.position
    const flow=new T.BufferAttribute(new Float32Array(a.count*4),4)
    for(let i=0;i<a.count;i++){
      const x=a.getX(i),y=a.getY(i),z=a.getZ(i)
      if(type==='pond'){
        // Keep the undersides of the two lily-coloured facets unlit.
        flow.setXYZW(i,x,z,0,.92*T.MathUtils.smoothstep(y,.0005,.005))
      }else{
        // The moon pool crosses the date line. Project east continuously
        // and mask the stone margin where the surface folds down to land.
        const j=i-i%3
        let wet=1
        for(let k=j;k<j+3;k++)if(Math.hypot(a.getX(k),a.getY(k),a.getZ(k))<1)wet=0
        flow.setXYZW(i,-x,-y,0,.84*wet)
      }
    }
    mesh.geometry.setAttribute('waterFlow',flow)
    paint(world,mesh)
  })
}

export function buildCurrent(world:T.Group,ribbons:T.Mesh):Update {
  paint(world,ribbons)
  const value=clock(world)
  return f=>{value.set(f.t,f.day)}
}
