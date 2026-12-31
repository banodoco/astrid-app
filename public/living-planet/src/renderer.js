import {T,world,V,sin,cos,lights,glows,solid,batch} from './kit.js'
import {lightScatter,atmosphereGLSL} from './air.js'
import {ageOfStar,meteorShader} from './meteor.js'
import {reflectWater} from './reflections.js'
import {moonlight} from './finishes.js'
import {daylight} from './flow.js'
import {prepareMaterials,prepareLights,updateLights} from './local-light.js'
const embed=new URLSearchParams(location.search).has('embed')
const taps=12,shadowSize=1536
const canvas=document.querySelector('#world')
// The host holds the first draw under its preview. WebKit can otherwise
// clear the canvas between that frame and the next expensive world draw.
export const renderer=new T.WebGLRenderer({canvas,antialias:false,alpha:true,powerPreference:'high-performance',
 preserveDrawingBuffer:embed&&parent!==window})
renderer.shadowMap.enabled=true
renderer.shadowMap.type=T.PCFSoftShadowMap
renderer.shadowMap.autoUpdate=false
renderer.info.autoReset=false
const scene=new T.Scene(), sky=new T.HemisphereLight(),sun=new T.DirectionalLight(),rim=new T.DirectionalLight()
scene.add(world,sky,sun,rim)
sun.castShadow=true
Object.assign(sun.shadow.camera,{left:-9,right:9,top:9,bottom:-9,near:1,far:39})
sun.shadow.mapSize.set(shadowSize,shadowSize);sun.shadow.normalBias=.022;sun.shadow.bias=-.00025
export const camera=new T.PerspectiveCamera(35,1,10,40)
// Opt-in audit handle (`?debug`): exposes the live scene graph so tooling can
// assert shadow flags and frustum bounds without shipping a global by default.
if(new URLSearchParams(location.search).has('debug'))window.__planet={renderer,scene,camera,world}
const target=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,samples:2})
target.depthTexture=new T.DepthTexture(1,1)
const ao=new T.WebGLRenderTarget(1,1,{format:T.RGFormat,type:T.HalfFloatType,depthBuffer:false,
 minFilter:T.NearestFilter,magFilter:T.NearestFilter})
const pass=new T.Scene(),flat=new T.OrthographicCamera(-1,1,1,-1,0,1)
const halo=lightScatter()
// Only a hosted embed has a poster to hand off (standalone bakes stay sharp).
const uDenoise={value:embed&&parent!==window&&!matchMedia('(prefers-reduced-motion: reduce)').matches?1:0}
const columns=[104,130,165,215,285,380,520,720,0]
const gridCols={value:columns[0]},uDenoiseStep={value:30}
let denoiseFrame=null,denoiseElapsed=0
export function finishDenoise(){
 if(!uDenoise.value||denoiseFrame!==null)return
 denoiseFrame=performance.now()
}
const depth={zbuf:{value:target.depthTexture},res:{value:new T.Vector2()},focal:{value:1}}
const vertexShader='void main(){gl_Position=vec4(position.xy,0.,1.);}'
const depthGLSL=`
 uniform sampler2D zbuf;
 uniform vec2 res;
 uniform float focal;
 float viewDepth(vec2 uv){return 400./(40.-textureLod(zbuf,uv,0.).x*30.);}
 float rnd(vec2 v){return fract(52.982*.999*fract(dot(v,vec2(.06711056,.00583715))));}`
const occlusion=new T.ShaderMaterial({
 uniforms:depth,depthTest:false,depthWrite:false,vertexShader,
 fragmentShader:`
 ${depthGLSL}
 vec3 pos(vec2 uv){
  float z=viewDepth(uv);
  return vec3((uv-.5)*res*z/focal,-z);
 }
 void main(){
  // Anchor each sample on a native pixel, including the last odd row/column.
  vec2 uv=(2.*gl_FragCoord.xy-.5)/res;
  vec3 p=pos(uv);
  if(p.z<=-40.){gl_FragColor=vec4(0.,40.,0.,1.);return;}
  vec2 e=1./res;
  vec3 a=pos(uv+vec2(e.x,0.))-p,b=p-pos(uv-vec2(e.x,0.));
  vec3 c=pos(uv+vec2(0.,e.y))-p,d=p-pos(uv-vec2(0.,e.y));
  vec3 n=normalize(cross(abs(a.z)<abs(b.z)?a:b,abs(c.z)<abs(d.z)?c:d));
  // Interleaved rotation keeps the golden spiral stable between frames.
  float angle=rnd(gl_FragCoord.xy)*6.2831853;
  vec2 dir=vec2(cos(angle),sin(angle));
  float occ=0.;
  float radius=.937*focal/(-p.z);
  const float taps=${taps}.0;
  for(int i=0;i<${taps};i++){
   float k=(float(i)+.5)/taps;
   vec3 v=pos(uv+dir*e*(1.6+radius*k*k))-p;
   float r2=dot(v,v);
   occ+=max(0.,dot(n,v)*inversesqrt(max(r2,1e-8))-.053)/(1.+r2*4.672);
   dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
  }
  gl_FragColor=vec4(occ/taps,-p.z,0.,1.);
 }`
})
const post=new T.ShaderMaterial({
 uniforms:{...depth,aoMap:{value:ao.texture},uDenoise,uDenoiseStep,gridCols,twilight:{value:new T.Vector2()},bloomNear:halo.near,bloomWide:halo.wide,clock:{value:0},azimuth:{value:0},meteorTime:{value:-100},img:{value:target.texture},day:{value:1},zoomF:{value:1}},
 vertexShader,
 fragmentShader:`
 ${depthGLSL}
 uniform sampler2D img,aoMap;
 uniform float day,uDenoise,gridCols;
 uniform int uDenoiseStep;
 ${meteorShader}
 ${atmosphereGLSL}
 float bilateralAO(vec2 uv,float z){
  vec2 xy=(uv*res-.5)*.5,f=fract(xy);
  vec2 origin=floor(xy)+.5,pixel=1./vec2(textureSize(aoMap,0));
  vec2 a=texture2D(aoMap,origin*pixel).rg;
  vec2 b=texture2D(aoMap,(origin+vec2(1.,0.))*pixel).rg;
  vec2 c=texture2D(aoMap,(origin+vec2(0.,1.))*pixel).rg;
  vec2 d=texture2D(aoMap,(origin+1.)*pixel).rg;
  vec4 delta=(vec4(a.y,b.y,c.y,d.y)-z)*25.;
  vec4 weights=vec4(1.-f.x,f.x,1.-f.x,f.x)*vec4(1.-f.y,1.-f.y,f.y,f.y)*exp2(-delta*delta);
  return dot(weights,vec4(a.x,b.x,c.x,d.x))/max(dot(weights,vec4(1.)),.0001);
 }
 uniform float zoomF;
 float edgeFade(vec2 uv){
  ${embed?'return 1.;':''}
  float k=7.47/(min(1.,res.x/res.y)*24.);
  float frac=.25/atan(k/zoomF);
  float w=clamp((frac-.97)*.5,.015,.32);
  return smoothstep(0.,w,uv.x)*smoothstep(1.,1.-w,uv.x)*smoothstep(0.,w,uv.y)*smoothstep(1.,1.-w,uv.y);
 }
 // Same unsigned cell hash, channel order and top-left origin as gradePoster.
 vec3 blockNoise(uvec2 cell){
  uint h=cell.x+1024u*cell.y+1048576u*uint(uDenoiseStep);
  h=(h^(h>>16u))*0x7feb352du;
  h=(h^(h>>15u))*0x846ca68bu;
  h^=h>>16u;
  return vec3(uvec3(h,h>>8u,h>>16u)&255u)/255.-.5;
 }
 void main(){
  vec2 uv=gl_FragCoord.xy/res;
  vec2 cell=vec2(0.);
  if(uDenoise>.001){
   // Canvas backing dimensions are integral; match the 9:8 stage, not DPR.
   vec2 grid=vec2(gridCols,round(gridCols*8./9.));
   cell=floor(vec2(uv.x,1.-uv.y)*grid);
   uv=(cell+.5)/grid;
   uv.y=1.-uv.y;
  }
  vec4 col=texture2D(img,uv);
  vec3 bloom=radiance(uv);
  if(col.a<.01){
   vec4 streak=shootingStar(uv);
   gl_FragColor=vec4(streak.rgb+bloom*(.64-.29*day),streak.a)*edgeFade(uv);
   return;
  }
  float z=viewDepth(uv);
  vec3 rgb=col.rgb/col.a;
  // Preserve the original integrated warm extinction, independent of tap count.
  rgb*=max(vec3(.28,.195,.18),exp(-bilateralAO(uv,z)*vec3(4.816,5.628,6.328)));
  rgb+=vec3(.047,.028,.031)*day*smoothstep(22.5,33.,z);
  rgb+=bloom;
  rgb+=vec3(.083,.055,.114)*smoothstep(22.5,33.,z)*(twilight.x+twilight.y);
  rgb*=mix(vec3(.994,1.027,1.053),vec3(1.023,1.016,.998),day);
  rgb=rgb*(1.188+rgb*.111)/(1.+.467*rgb);
  rgb+=vec3(.014,.009,.016)*day+vec3(.005,.006,.022)*(1.-day);
  rgb=mix(vec3(dot(rgb,vec3(.279,.623,.098))),rgb,mix(1.082,1.046,day));
  gl_FragColor=vec4(max(rgb,vec3(0.)),col.a);
  #include <colorspace_fragment>
  if(uDenoise>.001){
   if(col.a>.04){
    vec3 n=blockNoise(uvec2(cell))*(.48*uDenoise);
    gl_FragColor.rgb+=(vec3(n.y*22.,0.,n.z*26.)+n.x*42.)/255.;
    gl_FragColor.a+=n.x*min(col.a,1.-col.a)*.7;
   }
  }else gl_FragColor.rgb+=(rnd(gl_FragCoord.yx)-.5)*.018;
  gl_FragColor.rgb*=gl_FragColor.a;
  gl_FragColor*=edgeFade(uv);
 }`
})
const quad=new T.Mesh(new T.PlaneGeometry(2,2),post)
pass.add(quad)
const palette=new Map()
function paint(hex){
 if(!palette.has(hex))palette.set(hex,new T.Color(hex))
 return palette.get(hex)
}
function lightScene({west,day,night,dawn,sunset,noon},t){
 const border=dawn+sunset
 moonlight.value=night
 sky.color.copy(paint(0x99b4ff)).lerp(paint(0xf4ebfa),day)
  .lerp(paint(0xd2edff),noon*.75).lerp(paint(0xf6c7e1),dawn*.41).lerp(paint(0xe39ac0),sunset*.43)
 sky.groundColor.copy(paint(0x8374ac)).lerp(paint(0xffb68b),day)
  .lerp(paint(0xc17a76),border*.7)
 sky.intensity=.834+day*.428+border*.105
 // Arc from the eastern ridge through a short noon shadow to the
 // afternoon key. Fade to a higher moon while the sun is below the rim.
 const lunar=night*night
 sun.position.set(-14*west*(1-lunar)-10.35*lunar,
  6.1+11.42*day*(1-.862*west*west)+6.52*lunar,7.5-3.8*border)
 sun.color.copy(paint(0x9dcaff)).lerp(paint(0xffe5b3),day)
  .lerp(paint(0xfff1d4),noon*.827).lerp(paint(0xffb679),dawn).lerp(paint(0xff9957),sunset)
 sun.intensity=1.689+day*2.893+1.496*border-.379*noon
 rim.position.set(4*west+1,5.2,-8)
 rim.color.copy(paint(0x8eb4ff)).lerp(paint(0xffdd93),day)
  .lerp(paint(0xb9c2ff),dawn).lerp(paint(0xe282b6),sunset)
 rim.intensity=1.383+day*.583+border*.293
 for(let i=0;i<lights.length;i++){
  const l=lights[i][0]
  l.intensity=lights[i][1]*(l.powerFactor??1)*(2.018-1.033*day)
 }
 for(let i=0;i<glows.length;i++)glows[i].material.opacity=(1.128-.45*day)*(.93+.072*sin(4.3*t+i))
}
const perf=window.__perfStats={fps:0,avgFrameMs:0,p95FrameMs:0,drawCalls:0,triangles:0,dpr:1,ssaoTaps:taps}
const intervals=new Float64Array(120),sorted=new Float64Array(intervals.length)
let previous=0,published=0,total=0,count=0,index=0
function recordFrame(now,resumed){
 perf.drawCalls=renderer.info.render.calls
 perf.triangles=renderer.info.render.triangles
 if(resumed){previous=now;return}
 const delta=now-previous
 previous=now
 total+=delta-intervals[index]
 intervals[index]=delta
 index=(index+1)%intervals.length
 if(count<intervals.length)count++
 if(now-published<500||total<=0)return
 published=now
 sorted.set(intervals);sorted.sort()
 perf.avgFrameMs=total/count
 perf.fps=1000/perf.avgFrameMs
 // Unused slots sort before all real frame intervals.
 perf.p95FrameMs=sorted[sorted.length-1-Math.floor(count/20)]
}
const shadowSun=V()
let w,h,lastShadow=-Infinity,mirrorDue=true
const frame=embed&&window.frameElement
const visible=new T.Vector4()
let dirty=true,cw,ch
function invalidateBounds(){dirty=true}
new ResizeObserver(invalidateBounds).observe(canvas)
if(frame){
 const events=new AbortController()
 // X/Y tuning shifts the host via CSS without sending a camera message.
 for(const event of ['resize','scroll','input'])parent.addEventListener(event,invalidateBounds,
  {capture:true,passive:true,signal:events.signal})
 addEventListener('pagehide',e=>{if(!e.persisted)events.abort()})
 addEventListener('message',e=>{
  if(e.source===parent&&e.data?.type==='living-planet:tune')invalidateBounds()
 })
}
function measureBounds(){
 dirty=false
 cw=canvas.clientWidth;ch=canvas.clientHeight
 if(!frame)return
 const r=frame.getBoundingClientRect()
 if(!r.width||!r.height){cw=ch=0;return}
 const x=cw/r.width,y=ch/r.height
 visible.set(Math.max(0,(-r.left-24)*x),Math.max(0,(r.bottom-parent.innerHeight-24)*y),
  Math.min(cw,(parent.innerWidth-r.left+24)*x),Math.min(ch,(r.bottom+24)*y))
}
function clip(rect,scale,pad){
 const x=Math.max(0,Math.floor(visible.x*scale)-pad),y=Math.max(0,Math.floor(visible.y*scale)-pad)
 const right=Math.min(Math.ceil(w*scale),Math.ceil(visible.z*scale)+pad)
 const top=Math.min(Math.ceil(h*scale),Math.ceil(visible.w*scale)+pad)
 rect.set(x,y,Math.max(0,right-x),Math.max(0,top-y))
}
// Start the screen shaders while the CPU builds the planet. Match each
// pass's output color space so the first draw reuses the queued program.
export function prepareScreen(){
 const screen=renderer.compileAsync(pass,flat)
 quad.material=occlusion
 renderer.setRenderTarget(ao)
 const ambient=renderer.compileAsync(pass,flat)
 renderer.setRenderTarget(null)
 quad.material=post
 return Promise.all([screen,ambient])
}
export function prepareWorld(){
 // Non-stock meshes survive batching. Queue their programs against the
 // complete light set before the CPU starts merging the stock geometry.
 const surviving=new T.Group()
 scene.traverse(o=>{
  if(o.material&&o.material!==solid)surviving.children.push(o)
 })
 prepareMaterials(surviving)
 renderer.setRenderTarget(target)
 renderer.compile(surviving,camera,scene)
 batch(world)
 prepareMaterials(scene)
 prepareLights(scene)
 const ready=renderer.compileAsync(scene,camera)
 renderer.setRenderTarget(null)
 return ready
}
const screen=new T.Vector4()
export function render(a,elev,zoom,light,t,aim,now,resumed,done,first){
 renderer.info.reset()
 const {day,dawn,sunset}=light
 if(dirty||resumed)measureBounds()
 if(!cw||!ch||frame&&(visible.z<=visible.x||visible.w<=visible.y)){
  dirty=true
  return false
 }
 if(denoiseFrame!==null){
  // Never count background time or skip a grid after a long GPU frame.
  if(!resumed)denoiseElapsed+=Math.min(60,Math.max(0,now-denoiseFrame))
  denoiseFrame=now
  const step=Math.min(20,Math.floor(denoiseElapsed/30))
  uDenoiseStep.value=30+step
  uDenoise.value=1-step/20
  gridCols.value=columns[Math.floor(step*(columns.length-1)/20)]
  if(!uDenoise.value)denoiseFrame=null
 }
 const scale=Math.min(devicePixelRatio||1,2,(embed?4800:3200)/Math.max(cw,ch))
 if(w!==cw||h!==ch||scale!==perf.dpr){
  w=cw;h=ch;perf.dpr=scale;mirrorDue=true
  renderer.setDrawingBufferSize(w,h,scale)
  target.setSize(canvas.width,canvas.height)
  ao.setSize(Math.ceil(canvas.width/2),Math.ceil(canvas.height/2))
  post.uniforms.res.value.set(canvas.width,canvas.height)
 }
 camera.aspect=w/h;camera.fov=Math.atan(7.47/Math.min(1,camera.aspect)/24/zoom)*360/Math.PI
 // Extend the film back symmetrically; the central disc keeps its natural FOV.
 if(embed){
  const disc=Math.min(w,h)/2.8
  camera.setViewOffset(w/h*disc,disc,(w/h*disc-w)/2,(disc-h)/2,w,h)
 }
 camera.position.set(sin(a)*cos(elev)*24,.259+24*sin(elev),cos(a)*cos(elev)*24)
 camera.position.add(aim);camera.lookAt(aim.x,aim.y+.259,aim.z);camera.updateProjectionMatrix()
 post.uniforms.focal.value=.5*canvas.height*camera.projectionMatrix.elements[5]
 post.uniforms.day.value=day
 post.uniforms.zoomF.value=zoom
 post.uniforms.twilight.value.set(dawn,sunset)
 post.uniforms.meteorTime.value=ageOfStar(t)
 post.uniforms.clock.value=t
 post.uniforms.azimuth.value=a
 lightScene(light,t)
 daylight.value=day
 updateLights()
 // Render targets store device pixels, so Three restores the main clip after
 // its unscissored shadow pass. A resting frame must survive future scrolling.
 target.scissorTest=ao.scissorTest=!!frame&&!done
 if(target.scissorTest){
  clip(screen,1,0)
  clip(ao.scissor,scale/2,2)
  // Keep depth valid beyond the bilateral footprint out to the furthest
  // spiral tap at the near plane; also cover the wide bloom kernel.
  const bloomPad=16*Math.max(4,Math.max(canvas.width,canvas.height)/640)
  clip(target.scissor,scale,Math.ceil(Math.max(.937*depth.focal.value/10,bloomPad))+8)
 }
 if(!first&&(mirrorDue||resumed||done)){
  reflectWater(renderer,scene,camera,aim,day)
  mirrorDue=false
 }else mirrorDue=true
 // Only the main camera may consume the shadow update, never a mirror layer.
 if(resumed||done||now-lastShadow>=1000/15-.5||shadowSun.distanceToSquared(sun.position)>.01){
  renderer.shadowMap.needsUpdate=true
  shadowSun.copy(sun.position);lastShadow=now
 }
 renderer.setRenderTarget(target);renderer.render(scene,camera)
 halo.draw(renderer,target,day)
 quad.material=occlusion
 renderer.setRenderTarget(ao);renderer.render(pass,flat)
 quad.material=post
 renderer.setRenderTarget(null)
 if(target.scissorTest){
  renderer.setScissor(screen);renderer.setScissorTest(true)
 }
 renderer.render(pass,flat)
 renderer.setScissorTest(false)
 recordFrame(now,resumed)
 return !renderer.getContext().isContextLost()
}
