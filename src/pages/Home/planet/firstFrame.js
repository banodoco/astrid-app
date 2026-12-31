// Submitting a draw does not mean the browser can show it yet. Poll once
// per paint instead of blocking the UI with finish() or reading pixels back.
export function afterFirstDraw(gl, ready) {
 const fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0)
 gl.flush()
 let frame=requestAnimationFrame(check)
 function cancel(){
  if(!frame)return
  cancelAnimationFrame(frame)
  frame=0
  if(fence)gl.deleteSync(fence)
 }
 function check(){
  if(gl.isContextLost()){cancel();return}
  if(fence&&gl.clientWaitSync(fence,0,0)===gl.TIMEOUT_EXPIRED){
   frame=requestAnimationFrame(check)
   return
  }
  cancel()
  ready()
 }
 return cancel
}
