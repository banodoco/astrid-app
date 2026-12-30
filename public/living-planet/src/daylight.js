import {step,TAU,cos,sin} from './kit.js'

export function minuteOfDay(h){
 const t=Math.round(h*60)
 return (t%1440+1440)%1440
}
export function hhmm(h){
 const t=minuteOfDay(h)
 return String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0')
}
// The arc is periodic, so the same palette is reached whether the clock
// slid through midnight, turned backwards or arrived via a preset.
export function lightAt(hour,solar){
 if(solar){
  // Use the host's local horizon and twilight interval even during a drag.
  // Interpolating a fixed 07:00–19:00 day makes winter nights look sunlit.
  const {sunrise,sunset,before,after}=solar
  const wrap=h=>(h%24+24)%24
  const local=wrap(hour)
  const up=local>sunrise&&local<sunset
  const intoDay=up?Math.min(local-sunrise,sunset-local):-Math.min(wrap(local-sunset),wrap(sunrise-local))
  const night=Math.max(0,Math.min(1,(before-intoDay)/(before+after)))
  const noonHour=(sunrise+sunset)/2
  const h=(local-noonHour)*TAU/24
  const horizon=t=>Math.max(0,1-Math.abs(wrap(local-t+12)-12)/1.5)
  return {altitude:cos(h),west:sin(h),day:1-night,night,dawn:horizon(sunrise),sunset:horizon(sunset),
   stars:night,noon:step(.758,1,cos(h))*(1-night)}
 }
 const h=(hour-13)*TAU/24
 const altitude=cos(h),west=sin(h)
 const day=step(-.32,.421,altitude),night=1-step(-.64,.063,altitude)
 const edge=step(-.502,-.033,altitude)*step(.641,.074,altitude)
 const dawn=edge*(.5-.5*west),sunset=edge*(.5+.5*west)
 return {altitude,west,day,night,dawn,sunset,stars:step(.367,-.383,altitude),noon:step(.758,1,altitude)}
}

export function clockMenu(button,panel,choose){
 const range=panel.querySelector('input')
 const subtitle=panel.querySelector('b')
 const presets=Array.from(panel.querySelectorAll('[data-hour]'))
 let desired=16,last=-1
 function show(open,keyboard=false){
  panel.hidden=!open
  button.setAttribute('aria-expanded',String(open))
  if(open){last=-1;sync(desired)}
  if(keyboard)(open?range:button).focus({preventScroll:true})
 }
 function sync(hour){
  desired=hour
  if(panel.hidden)return
  const minute=minuteOfDay(hour)
  if(last===minute)return
  last=minute
  if(+range.value!==minute)range.value=minute
  range.setAttribute('aria-valuetext',hhmm(hour))
  subtitle.textContent=hhmm(hour)
  for(const b of presets)b.setAttribute('aria-pressed',String(minute===+b.dataset.hour*60))
 }
 button.onclick=e=>show(panel.hidden,e.detail===0)
 range.oninput=()=>{
  const h=+range.value/60
  sync(h)
  choose(h,true)
 }
 for(const b of presets)b.onclick=e=>{choose(+b.dataset.hour);show(false,e.detail===0)}
 const outside=target=>target!==button&&!button.contains(target)&&!panel.contains(target)
 document.addEventListener('pointerdown',e=>{if(!panel.hidden&&outside(e.target))show(false)})
 document.addEventListener('focusin',e=>{if(!panel.hidden&&outside(e.target))show(false)})
 document.addEventListener('keydown',e=>{
  if(panel.hidden||e.key!=='Escape')return
  e.preventDefault();e.stopPropagation()
  show(false,true)
 })
 return {sync,close:()=>show(false)}
}