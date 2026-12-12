import * as T from 'three'
import {buildThicket} from './thicket'
import {flightAspect,viewpoint} from './approach'
import {ease} from './kit'
import {buildMakers} from './makers'
import {buildTerrain,buildTerrainSteps} from './terrain'
import {buildDay} from './day'
import {buildNight} from './night'
import {buildRiver} from './river'
import {buildAir} from './air'
import {buildCarvings} from './carvings'
import {score,type Sky} from './score'

type Hooks={onReady:()=>void,onError:()=>void}
// Also preserve the CPU visit across context loss or a change to reduced motion.
const builders=[buildTerrain,buildThicket,buildMakers,buildDay,buildNight,buildRiver,buildAir,buildCarvings]
function buildVisit(options:Sky){
 const world=new T.Group()
 const state=score(options)
 const update=builders.map(make=>make(world))
 return {world,state,update}
}
const visits=new WeakMap<object,ReturnType<typeof buildVisit>>()
// Only publish a complete visit. A navigation between steps can abandon the
// CPU-only work without touching a WebGL context or exposing a partial world.
export async function prepareVisit(key:object,options:Sky,valid:()=>boolean){
 if(visits.has(key))return
 const world=new T.Group()
 const update:ReturnType<typeof buildVisit>['update']=[]
 for(const make of builders){
   if(!valid())return
   if(make===buildTerrain){
     const steps=buildTerrainSteps(world)
     let deadline=performance.now()+9
     for(;;){
       const step=steps.next()
       if(step.done){update.push(step.value);break}
       if(performance.now()<deadline)continue
       await new Promise<void>(resolve=>setTimeout(resolve,0))
       if(!valid())return
       deadline=performance.now()+9
     }
   }else update.push(make(world))
   await new Promise<void>(resolve=>setTimeout(resolve,0))
 }
 if(valid()&&!visits.has(key))visits.set(key,{world,state:score(options),update})
}
export function initPlanetEngine(canvas:HTMLCanvasElement,hooks:Hooks,options:Sky & {fixedPose:boolean,fromPoster?:boolean,manualFrames?:boolean,session?:object}){
 let gl:T.WebGLRenderer
 try{gl=new T.WebGLRenderer({canvas,antialias:true,alpha:true,powerPreference:'low-power'})}catch{return null}
 // The live frame has horizontal headroom for flight. Review stills stay square.
 const aspect=options.fixedPose||options.manualFrames?1:flightAspect
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(2*Math.atan(Math.tan(13*Math.PI/180)*1.15)*180/Math.PI,aspect,.1,16)
 const radius=Math.sqrt(1+1/Math.pow(.79*Math.tan(13*Math.PI/180),2))
 camera.position.set(0,Math.sin(Math.PI/15)*radius,Math.cos(Math.PI/15)*radius)
 camera.lookAt(0,0,0);camera.updateMatrixWorld()
 const key=options.fixedPose?undefined:options.session
 const visit=(key&&visits.get(key))||buildVisit(options)
 if(key)visits.set(key,visit)
 const {world,state,update}=visit
 const sun=new T.DirectionalLight(0xffe6bc,2.25),fill=new T.HemisphereLight(0xfff4e3,0xffd5ac,1.55)
 const edge=new T.DirectionalLight(0xffe4ad,1.4)
 sun.position.set(-6.1,6.8,3.3);edge.position.set(3,3,-4)
 scene.add(world,sun,fill,edge)
 state.sky(options)
 const {f}=state
 // A single warm key connects the characters to the grass. Cache it between motion samples.
 gl.shadowMap.enabled=true
 gl.shadowMap.type=T.PCFShadowMap
 gl.shadowMap.autoUpdate=false
 sun.castShadow=true
 Object.assign(sun.shadow.camera,{left:-1.35,right:1.35,top:1.35,bottom:-1.35,near:6,far:12})
 sun.shadow.camera.updateProjectionMatrix()
 sun.shadow.mapSize.set(768,768);sun.shadow.bias=-.0006;sun.shadow.normalBias=.003
 sun.shadow.radius=2.2;sun.shadow.intensity=.68
 world.traverse(o=>{if(o instanceof T.Mesh&&o.material instanceof T.MeshLambertMaterial&&!o.material.transparent){o.castShadow=true;o.receiveShadow=true}})
 let lastShadow=-1,lastHour=-1
 const eye=camera.position.clone().normalize(),hidden:T.Object3D[]=[]
 const skyLight=new T.Color(0xfff4e3),earthLight=new T.Color(0xffd3b1)
 const gold=new T.Color(0xffe4af),blue=new T.Color(0x82bdff),pink=new T.Color(0xffc18c)
 const ray=new T.Raycaster(),ndc=new T.Vector2(),pos=new T.Vector3()

 // The illustration is one of eight longitudes. Start the 3D view at
 // that longitude, then carry its small remaining turn on the same axis
 // as a drag. The actual clock and residents always use the selected hour.
 let alignment=0,alignedAt=0
 let dirty=true
 function scroll(){forget();dirty=true}
 function frameCamera(){
   if(!dirty)return
   const r=canvas.getBoundingClientRect()
   const retreat=options.fixedPose?0:ease((window.scrollY-Math.max(0,r.top+window.scrollY))/Math.max(1,r.height),0,.92)
   dirty=false
   const {distance,azimuth,altitude}=viewpoint(retreat)
   camera.position.setFromSphericalCoords(radius*distance,Math.PI/2-altitude,azimuth)
   camera.lookAt(0,0,0)
   camera.updateMatrixWorld()
   eye.copy(camera.position).normalize()
 }
 window.addEventListener('scroll',scroll,{passive:true})
 function pick(x:number,y:number){
   if(x<0||y<0)return ''
   const r=canvas.getBoundingClientRect()
   ndc.set(2*(x-r.left)/r.width-1,1-2*(y-r.top)/r.height)
   ray.setFromCamera(ndc,camera)

   for(const result of ray.intersectObject(world,true)){
     let hit='',visible=true
     for(let q:T.Object3D|null=result.object;q;q=q.parent){if(!q.visible)visible=false;hit=hit||q.userData.hit}
     if(visible&&hit)return hit
     if(visible&&result.object instanceof T.Mesh&&!result.object.material.transparent)return ''
   }
   return ''
 }
 let hovered='',need=true,live=true,paused=false,dead=false,lost=false,ready=false,raf=0,previous=0
 // Let a resting pointer elicit one small gesture. There is no overlay.
 let gazeAt=0,pointerAt=0
 f.linger=id=>id===hovered?ease(f.t-gazeAt,.38,.84)*(1-ease(f.t-gazeAt,1.1,1.72)):0
 function glance(e:PointerEvent){
   if(e.buttons||e.pointerType!=='mouse'||paused){forget();return}
   pointerAt=f.t;ndc.set(e.clientX,e.clientY)
 }
 function forget(){hovered='';pointerAt=-1}
 function attend(){
   if(pointerAt<=0||f.t-pointerAt<.15)return
   pointerAt=-1
   const id=pick(ndc.x,ndc.y)
   if(hovered!==id){hovered=id;gazeAt=f.t}
 }
 canvas.addEventListener('pointermove',glance)
 canvas.addEventListener('pointerleave',forget)
 canvas.addEventListener('pointerdown',forget)
 function actions(){
   const keys=new Set<string>()
   const rect=canvas.getBoundingClientRect()
   world.traverseVisible(o=>{
     const id=o.userData.hit
     if(!id||keys.has(id))return
     o.getWorldPosition(pos)
     if(pos.dot(eye)<=.35*pos.length())return
     // A visible hemisphere may still be covered by the chapter sheet,
     // cropped by the close view or below the fold on a phone.
     pos.project(camera)
     const x=rect.left+rect.width*(1+pos.x)/2
     const y=rect.top+rect.height*(1-pos.y)/2
     if(document.elementFromPoint(x,y)===canvas)keys.add(id)
   })
   return [...keys]
 }
 // Keep at most one outstanding draw. Don't queue more work on a slow GPU
 // while the browser is trying to capture the page for a transition.
 const context=gl.getContext() as WebGL2RenderingContext
 let pendingDraw:WebGLSync|null=null
 function reveal(){
   if(pendingDraw)context.deleteSync(pendingDraw)
   pendingDraw=null;ready=true;previous=0;hooks.onReady()
 }
 function render(){
   const d=f.day
   if(!ready&&options.fromPoster){
     alignment=Math.round(f.hour/3)*3-f.hour
     alignedAt=f.t
   }
   const offset=alignment*(1-ease(f.t-alignedAt,0,1.08))
   world.rotation.y=(f.hour-12+offset)*Math.PI/12
   fill.color.set(0x779ada).lerp(skyLight,d);fill.groundColor.set(0x626799).lerp(earthLight,d)
   fill.intensity=1.48-.37*d
   sun.color.copy(blue).lerp(pink,Math.min(d*3,1)).lerp(gold,d*d)
   sun.intensity=1.65+d*1.45
   // Hold exposure through the approach. Only the sky clock relights the scene.
   edge.color.copy(blue).lerp(gold,d);edge.intensity=2.2-d
   if(lastHour!==f.hour)forget()
   else attend()
   for(const run of update)run(f)
   if(lastHour!==f.hour||f.t-lastShadow>.125){
     lastHour=f.hour;lastShadow=f.t;gl.shadowMap.needsUpdate=true
   }
   // Never draw an entire neighborhood through the back of the solid globe.
   // Keep the horizon and anything that might extend into the sky.
   pos.copy(eye).applyAxisAngle(world.up,-world.rotation.y)
   for(const node of world.children){
     if(node.visible && !node.userData.airborne && node.position.dot(pos)<-.64){
       node.visible=false;hidden.push(node)
     }
   }
   gl.render(scene,camera)
   for(const node of hidden)node.visible=true
   hidden.length=0
   if(!options.fixedPose&&!options.manualFrames){
     pendingDraw=context.fenceSync(context.SYNC_GPU_COMMANDS_COMPLETE,0)
     if(pendingDraw)context.flush()
   }
   if(!ready){
     if(pendingDraw)schedule()
     else reveal()
   }
 }
 function frame(now:number){
   raf=0
   if(dead||lost||!live||document.hidden)return
   if(pendingDraw){
     const result=context.clientWaitSync(pendingDraw,0,0)
     if(result===context.TIMEOUT_EXPIRED){schedule();return}
     if(!ready){
       reveal()
       schedule()
       return
     }
     context.deleteSync(pendingDraw)
     pendingDraw=null
   }
   const elapsed=previous?(now-previous)/1000:0
   // Catch up a slow display in small simulation steps, with only one draw.
   // Visibility changes reset previous, so returning never skips a walk.
   const span=Math.max(0,Math.min(.45,elapsed))
   const steps=Math.max(1,Math.ceil(span/.1-1e-8))
   const dt=span/steps
   previous=now
   const active=!paused&&!options.fixedPose
   if(need||active){
     if(active)for(let i=1;i<steps;i++){
       state.tick(dt)
       for(const run of update)run(f)
     }
     need=false;state.tick(active?dt:0)
     frameCamera()
     // Leave headroom for the initial page fade. Raise detail only on a sustained run of fast frames.
     if(active&&elapsed>0){
       slow=elapsed>.075?slow+1:0
       smooth=elapsed<(quality===0?.045:.026)?smooth+1:0
       if(quality>0&&slow>=5||quality<2&&smooth>=(quality===0?18:90)){
         quality+=slow>=5?-1:1
         slow=smooth=0;sizeBuffer()
       }
     }
     try{render()}catch(error){console.error(error);hooks.onError();return}
   }
   if(active)schedule()
 }
 function schedule(){if(!dead&&!raf&&live&&!lost&&!document.hidden)raf=requestAnimationFrame(frame)}
 function refresh(){need=true;schedule()}
 // Keep buffer dimensions independent of the animated CSS scale.
 let quality=options.fixedPose||options.manualFrames?2:0,slow=0,smooth=0
 function sizeBuffer(){
   // A parked portal has no layout box. Retain the completed framebuffer.
   if(!canvas.isConnected||!canvas.clientHeight)return
   const pixels=parseFloat(getComputedStyle(canvas).height)*1.08
   const height=Math.min([768,1000,1536][quality],Math.max(1,Math.round(pixels*Math.min(2,Math.max(1.25,devicePixelRatio)))))
   const width=Math.round(height*aspect)
   if(width!==canvas.width||canvas.height!==height)gl.setSize(width,height,false)
 }
 function resize(){
   dirty=true;sizeBuffer();refresh()
 }
 function visibility(){previous=0;dirty=true;forget();refresh()}
 function loss(e:Event){e.preventDefault();lost=true;ready=false;hooks.onError()}
 function restore(){lost=false;visibility()}
 canvas.addEventListener('webglcontextlost',loss);canvas.addEventListener('webglcontextrestored',restore)
 document.addEventListener('visibilitychange',visibility)
 const observer=new ResizeObserver(resize);observer.observe(canvas);resize()
 function activate(id:string){if(id&&!paused){forget();state.tap(id);refresh()}}
 return {
   actions,activate,pick,steer:state.steer,
   setSky(hours:number,darkness:number,dawn:number,dusk:number){
     state.sky({hours,darkness,dawn,dusk});refresh()
   },
   setVisible(v:boolean){
     if(live===v)return
     live=v
     if(!v){cancelAnimationFrame(raf);raf=0}
     visibility()
     // Count only time since reattachment, never the stay on Home.
     if(v&&ready)previous=performance.now()-1000/60
   },
   setPaused(v:boolean){if(paused!==v){paused=v;visibility()}},
   tap(x:number,y:number){activate(pick(x,y))},

   dispose(){
     canvas.removeEventListener('pointermove',glance)
     canvas.removeEventListener('pointerdown',forget)
     canvas.removeEventListener('pointerleave',forget)
     window.removeEventListener('scroll',scroll)
     dead=true;cancelAnimationFrame(raf);observer.disconnect()
     if(pendingDraw)context.deleteSync(pendingDraw)
     canvas.removeEventListener('webglcontextlost',loss);canvas.removeEventListener('webglcontextrestored',restore)
     document.removeEventListener('visibilitychange',visibility)
     const disposed=new Set<T.BufferGeometry|T.Material|T.Texture>()
     scene.traverse(o=>{if(o instanceof T.Mesh||o instanceof T.Sprite||o instanceof T.Line||o instanceof T.Points){
       disposed.add(o.geometry)
       for(const material of [o.material].flat()){disposed.add(material);if(material.map)disposed.add(material.map)}
     }})
     disposed.forEach(o=>o.dispose());sun.shadow.dispose();gl.dispose()
     f.linger=()=>0
     scene.remove(world)
   }
 }
}
