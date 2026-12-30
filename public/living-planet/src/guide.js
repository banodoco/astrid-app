import {T,V,spots} from './kit.js'
import {occluded} from './picking.js'

const ray=new T.Raycaster(),pos=V()
export function projectSign(sign,camera,width,height,checkDepth){
 const s=sign.spot
 pos.copy(s.pos).applyMatrix4(s.p.matrixWorld)
 const d=sign.depth=pos.distanceTo(camera.position)
 pos.project(camera)
 const x=sign.x=width*(1+pos.x)*.5,y=height*(1-pos.y)*.5
 if(Math.abs(pos.z)>1||x<14||x>width-14||y<14||y>height-14){
  sign.clear=undefined
  return false
 }
 if(checkDepth||sign.clear===undefined){
  ray.setFromCamera(pos,camera)
  ray.far=d-(s.r*1.284+.028)
  sign.clear=!occluded(ray)
 }
 if(!sign.clear)return false
 // Keep the marker above the subject, except near the top edge.
 const radius=.5*height*camera.projectionMatrix.elements[5]*s.r/d
 const rise=Math.min(63,Math.max(18,radius*.824+8))
 sign.roundY=y
 sign.y=y>rise+17?y-rise:y+rise
 return true
}

// Fixed ordering avoids swapping targets when a bird passes in front.
// Offsets are in CSS pixels, independent of render resolution and DPR.
export function arrange(signs,width,height){
 const placed=[]
 for(const sign of signs){
  const x=sign.x,y=sign.y
  sign.show=false
  for(const [dx,dy] of [[0,0],[0,-30],[0,30],[30,0],[-30,0],[30,-30],[-30,-30]]){
   const a=x+dx,b=y+dy
   if(a<14||a>width-14||b<14||b>height-14)continue
   if(placed.some(other=>(other.x-a)**2+(other.y-b)**2<29**2))continue
   sign.show=true
   sign.x=a;sign.y=b
   sign.dx=dx
   placed.push(sign)
   break
  }
 }
 return placed
}

export function discovery(root,toggle,activate,invalidate){
 if(document.documentElement.classList.contains('embed'))return null
 const signs=spots.map(spot=>{
  const button=document.createElement('button')
  button.setAttribute('aria-label',spot.title)
  button.className='sign'
  const line=document.createElement('i')
  line.setAttribute('aria-hidden','true')
  const label=document.createElement('span')
  label.textContent=spot.title
  label.setAttribute('aria-hidden','true')
  button.append(line,label)
  button.onclick=e=>activate(spot,e.detail===0)
  root.append(button)
  return {spot,button,line}
 })
 let active=false,last=-Infinity,focusNext=false
 function update(enabled,keyboard=false){
  active=enabled
  toggle.setAttribute('aria-pressed',String(active))
  toggle.title=active?'Hide markers (E)':'Show markers (E)'
  root.hidden=!active
  last=-Infinity
  focusNext=keyboard&&active
  if(keyboard&&!active)toggle.focus({preventScroll:true})
  invalidate()
 }
 toggle.onclick=e=>update(!active,e.detail===0)
 function paint(camera,now,zooming,frozen){
  if(!active)return
  root.hidden=zooming
  if(root.hidden){last=-Infinity;return}
  const checkDepth=frozen||now-last>173
  const width=root.clientWidth,height=root.clientHeight
  const ready=[]
  for(const sign of signs){
   sign.show=false
   if(projectSign(sign,camera,width,height,checkDepth))ready.push(sign)
  }
  if(checkDepth)last=now
  const placed=arrange(ready,width,height)
  for(const sign of signs){
   const {button,line,show,x,y,dx}=sign
   if(!show&&document.activeElement===button)toggle.focus({preventScroll:true})
   if(button.hidden===show)button.hidden=!show
   if(!show)continue
   const dy=sign.roundY-y
   const key=[x,y,dx,dy,width].map(v=>Math.round(v*2)).join('/')
   if(sign.key===key)continue
   sign.key=key
   button.style.transform='translate3d('+Math.round(x-16)+'px,'+Math.round(y-16)+'px,0)'
   line.style.height=Math.max(0,Math.hypot(dx,dy)-5)+'px'
   line.style.transform='rotate('+Math.atan2(dx,dy)+'rad)'
   button.style.setProperty('--shift',Math.max(88-x,Math.min(width-x-88,0))+'px')
   button.classList.toggle('below',y<58)
  }
  if(focusNext){
   focusNext=false
   const first=placed[0]?.button||toggle
   first.focus({preventScroll:true})
  }
 }
 return {paint,update,get active(){return active}}
}