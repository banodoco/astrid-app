import {studio} from './listening.js'
import {T,world,tick,district,spots,V,clamp,mix,step,rand,TAU,sin,cos} from './kit.js'
import {land} from './terrain.js'
import {rivers,touchWater} from './water.js'
import {front} from './village.js'
import {forest} from './wild.js'
import {trails} from './trails.js'
import {skyEvents,nature,season} from './life.js'
import {finish,lanterns} from './details.js'
import {frameLoop,settled} from './schedule.js'
import {attachGestures,anchorZoom} from './gestures.js'
import {targetAt,warmPicking} from './picking.js'
import {clockMenu,lightAt,hhmm,minuteOfDay} from './daylight.js'
import {discovery} from './guide.js'
import {diagnostics} from './readout.js'
import {renderer,render,camera,prepareScreen,prepareWorld} from './renderer.js'
import {afterFirstDraw} from './firstFrame.js'

const $=s=>document.querySelector(s),canvas=$('#world'),rad=Math.PI/180,level=.285
const icons={
 pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0ZM15 10a3 3 0 1 0-6 0 3 3 0 1 0 6 0',
 sun:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 0-10 0 5 5 0 1 0 10 0',
 moon:'M20.6 14.2A9.1 9.1 0 0 1 9.8 3.4a9 9 0 1 0 10.8 10.8Z',
 split:'M12 2v20M9 5H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h5m6 0h5a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-5',
 reset:'M3 11a9 9 0 1 1 2.3 7M3 4v7h7',minus:'M5 12h14',plus:'M5 12h14M12 5v14',left:'m14 6-6 6 6 6',right:'m10 6 6 6-6 6',
 pause:'M9 5v14M15 5v14',play:'M7 4v16l12-8z',help:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9.5 9a2.6 2.6 0 1 1 3.7 2.4c-1.1.6-1.2 1-1.2 2.2M12 17h.01',close:'M6 6l12 12M6 18 18 6'
}
function icon(b,k){b.querySelector('svg')?.remove();b.insertAdjacentHTML('afterbegin','<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+icons[k]+'"/></svg>')}
const opts=new URLSearchParams(location.search)
const embed=opts.has('embed')
if(!embed)document.querySelectorAll('[data-icon]').forEach(b=>icon(b,b.dataset.icon))
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches
const mod=(n,m)=>(n%m+m)%m
const dirs=['Front','Front right','Right','Rear right','Rear','Rear left','Left','Front left']
const defaultZoom=embed?Math.max(.4,Math.min(3.6,Number(opts.get('zoom'))||2.40)):1
// The parent reserves a 3.15 × 2.8 disc surface around the natural view.
const filmHeight=embed?2.8:1
let hostVisible=true,userDriven=false
// Preserve the opening pose and leave the main thread to the host until
// its matching preview gives way. Input and resize can still request frames.
let awaitingReveal=embed&&parent!==window&&!reduced
let cancelFirstDraw
if(embed){
 canvas.removeAttribute('aria-describedby')
 canvas.setAttribute('aria-label','Astrid living planet. Drag horizontally or use left and right arrows to turn through the day.')
}
const stats=opts.has('stats')&&!embed?diagnostics(renderer):null
let targetA=Number(opts.get('angle'))||0,angle=targetA,tilt=level,targetTilt=level,zoom=defaultZoom,targetZoom=defaultZoom
const initial=Number(opts.get('hour'))
function localSun(sun){
 return sun&&[sun.sunrise,sun.sunset,sun.before,sun.after].every(Number.isFinite)&&sun.before+sun.after>0?sun:null
}
let solar=embed?localSun(Object.fromEntries(['sunrise','sunset','before','after'].map(key=>[key,Number(opts.get(key))]))):null
let hours=16,clock=hours,paused=reduced,compare=false,selected=null
let aim=V(),point=V(),buttons=[],lastDegree=-1,lastIndex=-1,lastMinute=-1,t=0,intro=embed||reduced?2:0
let lightHour,light
const notice=$('#load'),pointer=new T.Vector2(),hoverPoint={clientX:0,clientY:0}
function failure(error){
 markLost()
 notice.hidden=false
 notice.textContent='The planet couldn’t load. Refresh the page to try again.'
 console.error(error)
}
const frames=frameLoop(loop,requestAnimationFrame.bind(window),cancelAnimationFrame.bind(window),failure)
let prepared=false
const invalidate=frames.invalidate
let guide
function press(b,v){b.setAttribute('aria-pressed',String(v))}
function reset(){invalidate();hideHint();targetTilt=level;targetZoom=defaultZoom;point.setScalar(0);selected=null;$('#story').hidden=true}
function goto(a){reset();targetA+=mod(a-targetA+180,360)-180}
if(!embed)for(let i=0;i<8;i++){
 let b=document.createElement('button');b.title=(45*i)+'° · '+dirs[i];b.setAttribute('aria-label',b.title)
 b.onclick=()=>goto(i*45);buttons.push(b);$('#dots').append(b)
}
function turn(d){goto((Math.round(targetA/45)+d)*45)}
function setTime(h,instant=false){
 invalidate()
 hours+=mod(h-hours+12,24)-12
 if(instant)clock=hours
}
// A four-decimal seed can round the last instant of the day to 24.
setTime(opts.has('night')?22:opts.has('hour')&&Number.isFinite(initial)&&initial>=0&&initial<=24?initial:16,true)
const sunDial=embed?null:clockMenu($('#time'),$('#clock-menu'),setTime)
function motion(){
 $('#resume').hidden=!paused
 let b=$('#motion');icon(b,paused?'play':'pause')
 b.title=paused?'Resume animation':'Pause animation';b.setAttribute('aria-label',b.title)
}
function match(){
 compare=!compare;reset()
 document.body.classList.toggle('compare',compare)
 $('#ref').hidden=!compare;press($('#compare'),compare)
 if(compare){goto(Math.round(targetA/45)*45);setTime(16);lastIndex=-1}
}
$('#prev').onclick=()=>turn(-1);$('#next').onclick=()=>turn(1)
$('#compare').onclick=match;$('#reset').onclick=reset
$('#sun').onclick=()=>setTime(16);$('#moon').onclick=()=>setTime(22)
$('#motion').onclick=()=>{paused=!paused;motion();invalidate()};if(!embed)motion()
$('#resume').onclick=()=>{
 if(paused)$('#motion').click()
 canvas.focus({preventScroll:true})
}
$('#help').onclick=()=>{sunDial.close();$('dialog').showModal()}
function magnify(d,from,to){
 invalidate()
 const prior=targetZoom
 targetZoom=Math.min(2.42,Math.max(.73,targetZoom*d))
 if(!selected){
  const rect=canvas.getBoundingClientRect()
  const center={x:rect.left+rect.width*.5,y:rect.top+rect.height*.5}
  anchorZoom(point,rect,from||center,to||center,prior,targetZoom,targetA*rad,targetTilt,compare?1.061:.918)
 }
}
$('#plus').onclick=()=>magnify(1.2);$('#minus').onclick=()=>magnify(1/1.2)
const hint=$('#hover')
let cursor=null
function hideHint(){hint.hidden=true;cursor=null}
function over(e){
 let b=canvas.getBoundingClientRect(),mx=e.clientX-b.left,my=e.clientY-b.top
 pointer.set(2*mx/b.width-1,1-2*my/b.height)
 return targetAt(camera,pointer,b.width,b.height,e.pointerType==='touch'?24:17)
}
function explore(s,keyboard=false){
 hideHint()
 invalidate()
 if(!s){reset();return}
 s.action?.()
 if(skyEvents.shoot){skyEvents.shoot=false;skyEvents.start=t+.55;setTime(22)}
 selected=s
 $('#story').classList.toggle('above',s.pos.clone().applyMatrix4(s.p.matrixWorld).project(camera).y<-.106)
 $('#story b').textContent=s.title;$('#story p').textContent=s.desc;$('#story').hidden=false
 if(keyboard)$('#close').focus({preventScroll:true})
 if(s.airborne){point.setScalar(0);targetZoom=1;return}
 let focus=s.focus?.clone()||s.pos.clone().applyMatrix4(s.p.matrixWorld)
 focus.y-=.259
 targetZoom=Math.min(s.zoom||1.71,2.42);point.copy(focus).multiplyScalar(.741)
}
function slope(delta){invalidate();targetTilt=Math.max(-.21,Math.min(1.22,targetTilt+delta))}
function rotate(delta){
 targetA+=delta
 hours+=delta/15
 if(embed&&delta!==0)userDriven=true
 invalidate()
}
// The host can show the full film on a deliberate tap. Project just the
// open studio wall instead of raycasting the whole island on pointermove.
const studioPoint=V()
function overStudio(e){
 if(!studio.facing)return false
 const rect=canvas.getBoundingClientRect()
 studioPoint.set(3.21,1.58,3.35).project(camera)
 const radius=.56*rect.height*camera.projectionMatrix.elements[5]/21
 const dx=e.clientX-rect.left-rect.width*(.5+.5*studioPoint.x)
 const dy=e.clientY-rect.top-rect.height*(.5-.5*studioPoint.y)
 return Math.hypot(dx,dy)<Math.max(22,radius)
}
function visitStudio(){
 if(parent!==window)parent.postMessage({type:'living-planet:studio'},location.origin)
}
if(embed)$('#tips').textContent='Turn the planet with the arrow keys. Press Enter to watch the artist in the studio.'
const gestures=attachGestures(canvas,{
 embed,
 hover(e){
  if(embed){canvas.style.cursor=overStudio(e)?'pointer':'grab';return}
  hoverPoint.clientX=e.clientX;hoverPoint.clientY=e.clientY;cursor=hoverPoint;if(paused)updateHover()},
 leave:hideHint,
 orbit(dx,dy){
  if(selected)reset()
  const delta=-dx*155*filmHeight/Math.min(canvas.clientWidth,canvas.clientHeight)
  rotate(delta)
  if(!embed)slope(dy*2.14/canvas.clientHeight)
 },
 zoom:magnify,
 tap(e){
  if(embed){if(overStudio(e))visitStudio();return}
  invalidate()
  const spot=over(e),rect=canvas.getBoundingClientRect()
  const position=new T.Vector2(2*(e.clientX-rect.left)/rect.width-1,1-2*(e.clientY-rect.top)/rect.height)
  if(spot||!touchWater(camera,position))explore(spot)
 }
})
function dismiss(){
 const restore=$('#story').contains(document.activeElement)
 reset()
 if(restore){
  if(guide.active)guide.update(true,true)
  else canvas.focus({preventScroll:true})
 }
}
$('#close').onclick=dismiss
addEventListener('message',e=>{
 if(e.source!==window.parent||e.origin!==location.origin)return
 const d=e.data
 if(embed&&(d?.type==='living-planet:visibility'||d?.type==='living-planet:set-paused'&&typeof d.paused==='boolean')){
  hostVisible=d.type==='living-planet:visibility'?d.visible===true:!d.paused
  if(!hostVisible){gestures.stop();userDriven=false}
  refreshVisibility()
  return
 }
 if(embed&&d?.type==='living-planet:denoise-finish'){
  awaitingReveal=false
  invalidate()
  return
 }
 if(embed&&d?.type==='living-planet:tune'){
  if(![d.zoom,d.yawDeg,d.pitchDeg].every(Number.isFinite))return
  gestures.stop()
  userDriven=false
 targetZoom=Math.max(.4,Math.min(3.6,d.zoom))
  targetTilt=Math.max(-.21,Math.min(1.22,level+d.pitchDeg*rad))
  targetA+=mod(d.yawDeg-targetA+180,360)-180
  invalidate()
  return
 }
 if(d?.type!=='living-planet:set-time'||!Number.isFinite(d.hours))return
 if(embed){
  if(gestures.count)return
  userDriven=false
  gestures.stop()
  // Keep the same longitude for the same hour on entry, Now and Back.
  // Advance by the shortest arc, preserving an explicit camera adjustment.
  targetA+=(mod(d.hours-hours+12,24)-12)*15
  angle=targetA
  solar=localSun(d.sun)??solar
  lightHour=undefined
  setTime(d.hours,true)
 }else if(minuteOfDay(hours)!==minuteOfDay(d.hours))setTime(d.hours)
})
window.onkeydown=e=>{
 if($('dialog').open||e.ctrlKey||e.altKey||e.metaKey||e.target.matches('input,textarea,select')||e.isComposing)return
 const k=e.key.toLowerCase()
 if(embed){
  if(k==='enter'&&!e.repeat){visitStudio();return}
  if(k!=='arrowleft'&&k!=='arrowright')return
  gestures.stop()
  rotate(k==='arrowleft'?-15:15)
  e.preventDefault()
  return
 }
 if(e.repeat&&['e','k',' ','?','escape'].includes(k))return
 switch(k){
  case 'arrowleft':turn(-1);break
  case 'arrowright':turn(1);break
  case 'arrowup':slope(.099);break
  case 'arrowdown':slope(-.099);break
  case 'home':reset();break
  case 'escape':
   if(!selected&&guide.active)guide.update(false,true)
   else dismiss()
   break
  case 'k':match();break
  case 'e':guide.update(!guide.active,true);break
  case '?':$('#help').click();break
  case '+':case '=':magnify(1.2);break
  case '-':magnify(1/1.2);break
  case ' ':
   if(e.target.closest('button'))return
   $('#motion').click()
   break
  default:if(/^[1-8]$/.test(k))goto((+k-1)*45);else return
 }
 e.preventDefault()
}
const sky=$('#sky'),stars=sky.getContext('2d'),sparks=$('#sparks'),ctx=sparks.getContext('2d')
const motes=Array.from({length:245},()=>[rand(),rand(),rand(.51,1.83),rand(0,TAU)])
function resize(){for(let c of [sky,sparks]){c.width=innerWidth;c.height=innerHeight}}
window.addEventListener('resize',()=>{if(!embed)resize();invalidate()})
function markLost(){
 if(!embed||parent===window)return
 cancelFirstDraw?.()
 awaitingReveal=!reduced
 delete document.documentElement.dataset.drawn
 parent.postMessage({type:'living-planet:lost'},location.origin)
}
function refreshVisibility(){
 const visible=hostVisible&&!document.hidden
 frames.visibility(visible)
 // The embedded canvas preserves its pixels. A dialog, scroll or tab
 // switch is a pause, not a lost render context.
 if(!visible){cancelFirstDraw?.();return}
 if(!prepared||awaitingReveal||renderer.getContext().isContextLost())return
 // A queued animation frame can be later than the first composited frame.
 // Re-measure the host and repaint without advancing simulation time.
 try{loop(performance.now(),0,true)}catch(error){frames.visibility(false);failure(error)}
}
addEventListener('pagehide',()=>{frames.visibility(false);markLost()})
addEventListener('pageshow',refreshVisibility)
document.addEventListener('visibilitychange',()=>{
 hideHint()
 refreshVisibility()
})
canvas.addEventListener('webglcontextlost',e=>{
 e.preventDefault()
 frames.context(false)
 markLost()
 notice.hidden=false
 notice.textContent='Restoring the scene…'
})
canvas.addEventListener('webglcontextrestored',()=>{
 frames.context(true)
 refreshVisibility()
})
if(!embed)resize()
const noonLayer=$('#noon'),dawnLayer=$('#dawn'),nightLayer=$('#night'),duskLayer=$('#dusk')
let paintedLight
function atmosphere({day,night,sunset,dawn,noon,stars:starLight}){
 if(paintedLight!==light){
  paintedLight=light
  noonLayer.style.opacity=noon*.896
  dawnLayer.style.opacity=dawn*.932
  nightLayer.style.opacity=night
  duskLayer.style.opacity=sunset*.96
  document.body.classList.toggle('dark',night>.38)
 }
 stars.clearRect(0,0,innerWidth,innerHeight)
 stars.fillStyle='#fff8cb'
 for(let [u,v,r,a] of motes){
  const visibility=r>1.42?.716+.284*starLight:starLight
  if(visibility<.018)continue
  let x=mod((u-angle/360)*innerWidth,innerWidth),y=v*innerHeight+sin(t*.46+a)*8
  stars.globalAlpha=(.57+.29*cos(t*1.168+a))*visibility
  stars.beginPath();stars.arc(x,y,r,0,TAU);stars.fill()
  if(r>1.69){stars.fillRect(x-4.5,y-.55,9,1.1);stars.fillRect(x-.55,y-4.5,1.1,9)}
 }
 if(intro<1.59){
  let w=innerWidth,h=innerHeight,rad=Math.min(w,h),s=step(0,1.324,intro)
  canvas.style.opacity=step(.015,.66,intro);canvas.style.transform='scale('+(s*.146+.854)+')'
  ctx.clearRect(0,0,w,h)
  for(let [u,v,r,a] of motes){
   let f=step(0,1+v*.56,intro),rho=rad*(.12+u*.41)*(1.57-f)
   let x=w/2+rho*sin(a+f*2),y=h/2+rho*cos(a+f*2)
   ctx.globalAlpha=(1-f)*.862;ctx.fillStyle=u<.53?'#e69530':'#fffdf0'
   ctx.beginPath();ctx.arc(x,y,r*1.79,0,TAU);ctx.fill()
  }
 }else if(!sparks.hidden){sparks.hidden=true;canvas.style.opacity='1';canvas.style.transform=''}
}
function hud(){
 document.body.classList.toggle('zoomed',zoom>1.115)
 const deg=mod(Math.round(angle),360),idx=mod(Math.round(deg/45),8)
 if(deg!==lastDegree){$('#angle').textContent=deg+'° · '+dirs[idx];lastDegree=deg}
 if(lastIndex!==idx){
  buttons.forEach((b,i)=>press(b,i===idx))
  if(compare)$('#ref img').src='./references/reference-angle-'+idx*45+'.png'
  $('#ref img').alt=idx*45+'° · '+dirs[idx]+' concept art'
  lastIndex=idx
 }
 sunDial.sync(hours)
 const mins=minuteOfDay(clock)
 if(lastMinute!==mins){
  const txt=hhmm(clock)
  $('#time').textContent=txt;lastMinute=mins
  $('#time').setAttribute('aria-label',txt+' · Set the time')
  press($('#sun'),mins>=390&&mins<1140);press($('#moon'),mins<390||mins>=1140)
 }
}
function updateHover(){
 if(!cursor)return
 const spot=over(cursor)
 hint.hidden=!spot||spot===selected
 canvas.style.cursor=spot?'pointer':'grab'
 if(hint.hidden)return
 if(hint.textContent!==spot.title)hint.textContent=spot.title
 const edge=hint.offsetWidth*.5+8
 hint.style.left=Math.max(edge,Math.min(innerWidth-edge,cursor.clientX))+'px'
 hint.style.top=Math.max(54,cursor.clientY-21)+'px'
}
function loop(now,dt,resumed){
 if(!prepared)return false
 stats?.begin(now)
 if(embed&&!reduced)gestures.coast(dt)
 let f=reduced?1:1-Math.exp(-(gestures.count?33:10)*dt)
 angle=mix(angle,targetA,f);tilt=mix(tilt,targetTilt,f);zoom=mix(zoom,targetZoom,f);clock=mix(clock,hours,f);aim.lerp(point,f)
 if(!paused||t===0){
  t+=dt
  studio.facing=cos(angle*rad-.093)>.62
  for(let i=0;i<tick.length;i++)tick[i](t,paused?0:dt)
 }
 if(selected?.p.userData.live&&!selected.airborne&&!selected.focus){
  selected.p.updateWorldMatrix(true,false)
  point.copy(selected.pos).applyMatrix4(selected.p.matrixWorld)
  point.y-=.259;point.multiplyScalar(.741)
 }
 const done=paused&&intro>=1.59&&settled({angle,targetA,zoom,targetZoom,tilt,targetTilt,hours,clock,aim,point})
 if(done){angle=targetA;zoom=targetZoom;tilt=targetTilt;clock=hours;aim.copy(point)}
 if(clock!==lightHour){lightHour=clock;light=lightAt(clock,solar)}
 const {day}=light
 intro+=dt;season(day,t)
 if(!embed){atmosphere(light);hud()}
 else if(userDriven){
  // Consume each drag, inertial step or keyboard scrub once. Interpolation
  // alone never writes the host clock, even while the camera settles.
  userDriven=false
  if(window.parent!==window)window.parent.postMessage({type:'living-planet:time',hours:mod(hours,24),userDriven:true},location.origin)
 }
 const first=embed&&!notice.hidden
 if(!render(angle*rad,tilt,(compare?1.061:.918)*zoom,light,t,aim,now,resumed,done,first)){
  if(renderer.getContext().isContextLost())markLost()
  return embed&&hostVisible&&!document.hidden
 }
 notice.hidden=true
 if(embed&&parent!==window&&!document.documentElement.hasAttribute('data-drawn')){
  cancelFirstDraw?.()
  cancelFirstDraw=afterFirstDraw(renderer.getContext(),()=>{
   document.documentElement.dataset.drawn=''
   parent.postMessage({type:'living-planet:ready'},location.origin)
  })
 }
 guide?.paint(camera,now,!!selected||!!gestures.count||intro<1.33,done)
 if(!embed)updateHover()
 stats?.end(done)
 return !awaitingReveal&&(first||!done)
}
async function buildWorld(){
 // Keep the seed order deterministic, but give input and the composited
 // preview a turn between expensive districts on slower desktop CPUs.
 let start=performance.now()
 for(const [seed,build] of [[92371,land],[2215003590,rivers],[1850040866,front],
  [2201389431,forest],[3736092064,finish],[90286,trails],[216335,nature]]){
  district(seed,build)
  if(embed&&performance.now()-start>10){
   if(window.scheduler?.yield)await window.scheduler.yield()
   else await new Promise(resolve=>setTimeout(resolve,0))
   start=performance.now()
  }
 }
 lanterns()
 const worldReady=prepareWorld()
 if(!embed)warmPicking()
 if(!embed)guide=discovery($('#points'),$('#guide'),explore,()=>{
  if(guide?.active&&selected)reset()
  hideHint();invalidate()
 })
 if(!embed&&opts.has('compare'))match()
 return worldReady
}
async function startPlanet(){
 await Promise.all([prepareScreen(),buildWorld()])
 prepared=true
 frames.visibility(hostVisible&&!document.hidden)
}
startPlanet().catch(failure)
