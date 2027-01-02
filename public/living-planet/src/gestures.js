import {V,sin,cos,clamp} from './kit.js'

const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
const midpoint=(a,b)=>({x:.5*(a.x+b.x),y:.5*(a.y+b.y)})
const point=e=>({x:e.clientX,y:e.clientY})

// The recognizer is independent of DOM events so every transition,
// including a lost capture between pinch and release, can be replayed.
export function contacts({orbit,zoom,tap,embed=false}){
 const pointers=new Map()
 let press=null,dragged=false
 function down(e){
  if(pointers.size>=2||pointers.has(e.pointerId))return false
  const p=point(e)
  pointers.set(e.pointerId,p)
  press=pointers.size===1?p:null
  dragged=pointers.size>1
  return true
 }
 function move(e){
  const id=e.pointerId,last=pointers.get(id)
  if(!last)return
  const current=point(e)
  if(pointers.size===2){
   const other=Array.from(pointers.entries()).find(([key])=>key!==id)[1]
   const before=distance(last,other),after=distance(current,other)
   if(before>11&&after>11){
    zoom(after/before,midpoint(last,other),midpoint(current,other))
   }
   pointers.set(id,current)
   return
  }
  if(!press&&!dragged)return
  if(!dragged&&distance(current,press)<(e.pointerType==='touch'?7:4))return
  if(last.x===current.x&&last.y===current.y)return
  if(embed&&!dragged&&e.pointerType==='touch'&&Math.abs(current.y-last.y)>Math.abs(current.x-last.x)){press=null;return}
  dragged=true
  pointers.set(id,current)
  orbit(current.x-last.x,current.y-last.y)
 }
 function up(e,cancelled=false){
  if(!pointers.has(e.pointerId))return
  if(!cancelled)move(e)
  // A vertical pan belongs to the host page. It can reach pointerup
  // without ever orbiting, so recheck the full displacement as well.
  const shouldTap=!cancelled&&!dragged&&press&&pointers.size===1&&distance(point(e),press)<7
  pointers.delete(e.pointerId)
  if(pointers.size)dragged=true
  press=null
  if(shouldTap&&!embed)tap(e)
 }
 return {down,move,up,get count(){return pointers.size},clear(){pointers.clear();press=null;dragged=false}}
}

export function attachGestures(canvas,{hover,leave,orbit,zoom,tap,embed=false}){
 // Filter horizontal speed in CSS pixels/sec and integrate one exponential
 // coast in the render loop, independent of pointer and display rates.
 let velocity=0,last=0
 const events=contacts({embed,zoom,tap,orbit:embed?(dx)=>{
  const now=performance.now(),dt=Math.max(4,now-last)
  last=now
  velocity+=(Math.max(-1800,Math.min(1800,dx*1000/dt))-velocity)*(1-Math.exp(-dt/42))
  orbit(dx,0)
 }:orbit})
 canvas.onpointerdown=e=>{
  if(e.button!==0||embed&&events.count||!events.down(e))return
  velocity=0;last=performance.now()
  leave()
  canvas.setPointerCapture(e.pointerId)
  canvas.style.cursor='grabbing'
 }
 canvas.onpointermove=e=>{
  if(events.count===0){
   if(!embed&&e.pointerType!=='touch')hover(e)
  }else events.move(e)
 }
 function finish(e,cancel){
  if(!events.count)return
  events.up(e,cancel)
  if(cancel||performance.now()-last>85)velocity=0
  if(!events.count)canvas.style.cursor='grab'
 }
 canvas.onpointerup=e=>finish(e,false)
 canvas.onpointercancel=canvas.onlostpointercapture=e=>finish(e,true)
 canvas.onpointerleave=leave
 if(!embed)canvas.addEventListener('wheel',e=>{
  e.preventDefault()
  const units=e.deltaMode===1?16:e.deltaMode===2?canvas.clientHeight:1
  const strength=e.ctrlKey?.005:.00126
  const delta=Math.max(-.581,Math.min(.581,-e.deltaY*units*strength))
  const pointer=point(e)
  zoom(Math.exp(delta),pointer,pointer)
 },{passive:false})
 window.addEventListener('blur',()=>{
  velocity=0;events.clear()
  canvas.style.cursor='grab'
  leave()
 })
 return {
  get count(){return events.count},
  stop(){velocity=0;events.clear();canvas.style.cursor='grab'},
  coast(dt){
   if(events.count||!velocity)return
   const decay=Math.exp(-dt/.32)
   orbit(velocity*.32*(1-decay),0)
   velocity*=decay
   if(Math.abs(velocity)<2)velocity=0
  }
 }
}

// Keep the location under the cursor / pinch midpoint stable on the
// tangent plane of the visible hemisphere. Remove all offset at 1×.
export function anchorZoom(target,rect,from,to,before,after,angle,elev,base){
 if(after<=1){target.setScalar(0);return}
 const x=rect.left+rect.width*.5,y=rect.top+rect.height*.5
 const unit=2*7.47*.802/(base*Math.min(rect.width,rect.height))
 const right=V(cos(angle),0,-sin(angle))
 const up=V(-sin(angle)*sin(elev),cos(elev),-cos(angle)*sin(elev))
 const dx=(from.x-x)/Math.max(before,1)-(to.x-x)/after
 const dy=(y-from.y)/Math.max(before,1)-(y-to.y)/after
 target.addScaledVector(right,dx*unit)
 target.addScaledVector(up,dy*unit)
 target.clampLength(0,5.93*clamp((after-1)*1.21))
}
