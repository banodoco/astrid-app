// Render continuously while the world moves. While it is paused,
// coalesce input into one frame and stop once interpolation has settled.
export function frameLoop(draw,request,cancel,onError){
 let next=null,last=null,hidden=false,lost=false,failed=false
 function invalidate(){
  if(!hidden&&!lost&&!failed&&next===null)next=request(frame)
 }
 function frame(now){
  next=null
  if(hidden||lost||failed)return
  const resumed=last===null
  const dt=resumed?1/60:Math.max(0,Math.min(.067,(now-last)/1000))
  last=now
  try{
   if(draw(now,dt,resumed))invalidate()
   else last=null
  }catch(error){
   failed=true
   onError(error)
  }
 }
 function sync(){
  if(hidden||lost||failed){
   if(next!==null)cancel(next)
   next=null
   last=null
  }else invalidate()
 }
 return {
  invalidate,
  visibility(visible){hidden=!visible;sync()},
  context(ready){lost=!ready;sync()}
 }
}
export function settled({angle,targetA,zoom,targetZoom,tilt,targetTilt,hours,clock,aim,point}){
 return Math.abs(angle-targetA)<.001&&Math.abs(zoom-targetZoom)<.00002&&
  Math.abs(tilt-targetTilt)<.00001&&Math.abs(clock-hours)<.0001&&aim.distanceToSquared(point)<1e-8
}
