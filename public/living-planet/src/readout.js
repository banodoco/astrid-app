// Optional local frame diagnostics. Activated only by ?stats.
export function diagnostics(renderer){
 const el=document.createElement('output')
 el.style.cssText='position:fixed;z-index:12;top:96px;left:13px;background:#140f18eb;color:#fff3cb;border-radius:9px;padding:8px 12px;font:12px/1.5 Consolas,monospace;white-space:pre;pointer-events:none'
 document.body.append(el)
 const {info}=renderer
 info.autoReset=false
 let then=0,start=0,total=0,measure=0
 const frames=[],cpu=[]
 const percentile=(arr,q)=>arr[Math.floor((arr.length-1)*q)].toFixed(1)
 return {
  begin(t){
   info.reset()
   if(then&&t-then<500){frames.push(t-then);total+=t-then}
   then=t
   start=performance.now()
  },
  end(idle){
   if(idle){
    el.textContent='Idle · animation paused'
    then=frames.length=cpu.length=total=0
    return
   }
   const t=performance.now()
   cpu.push(t-start)
   if(t-measure<1500||frames.length<5)return
   const {width,height}=renderer.domElement
   frames.sort((a,b)=>a-b);cpu.sort((a,b)=>a-b)
   el.textContent=[
    (frames.length*1000/total).toFixed(1)+' fps   '+width+' × '+height,
    'P50 '+percentile(frames,.5)+'   P95 '+percentile(frames,.95)+' ms',
    'JS+GL '+percentile(cpu,.5)+' ms   '+info.render.calls+' calls',
    Math.round(info.render.triangles/1000)+'k triangles'
   ].join('\n')
   frames.length=cpu.length=total=0;measure=t
  }
 }
}
