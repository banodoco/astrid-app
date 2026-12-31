import {T,G,TAU,sin,cos,step,tick} from './kit.js'

// The screen runs first in the scene tick. Every joint, light and note reads
// this same pose, including when a hidden tab or the host pauses the planet.
export const studio={facing:true,open:0,groove:0,pulse:0,sway:0,beats:0}
const lengths=[80,80,74],fps=8,change=.42
const idle={open:0,groove:0,pulse:0,sway:0,beats:0}

export function listeningPose(age,frames){
 const duration=frames/fps
 const play=age-change
 const open=step(0,change,age)*step(duration+change,duration,play)
 const groove=step(0,.66,play)*step(duration,duration-.65,play)
 // Alternate sharp downbeats with a slower, deeper lean on every fourth.
 const beats=2*play,phase=beats*TAU
 const accent=(.5+.5*cos(phase/4))**5
 const phrase=.86-.14*cos(phase/16)
 const pulse=groove*phrase*(.78+.38*accent)*(.86*cos(phase)+.14*cos(phase*2-.45))
 return {open,groove,pulse,beats,sway:groove*(.82*sin(phase/2-.6)+.36*sin(phase/8))}
}

// Keep the unmodified portrait frame in a watch channel. Draw the chrome
// once, then replace only the player at the frame rate of the small reel.
function channel(){
 const canvas=document.createElement('canvas')
 canvas.width=480;canvas.height=324
 const c=canvas.getContext('2d',{willReadFrequently:true})
 function rect(color,x,y,w,h,r=0){
  c.fillStyle=color
  if(!r)return c.fillRect(x,y,w,h)
  c.beginPath();c.roundRect(x,y,w,h,r);c.fill()
 }
 function dot(color,x,y,r){
  c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,TAU);c.fill()
 }
 function label(text,x,y,size,color='#e7e9f5'){
  c.font='bold '+size+'px system-ui, sans-serif';c.fillStyle=color;c.fillText(text,x,y)
 }
 const violet='#6673fa',mint='#48dbab',muted='#a3aac3'
 rect('#1b1c25',0,0,480,324)
 rect('#282933',44,0,121,324)
 // Server rail, unread pip and the little white gamepad.
 rect('#f6f7ff',0,60,4,22,2)
 rect(violet,6,6,32,32,12)
 rect('white',11,15,22,14,6)
 for(const x of [18,26])dot(violet,x,22,2.4)
 rect('#494d6a',8,44,28,2)
 rect('#f17b39',6,55,32,32,10)
 label('b',15,78,21,'#fff6d8')
 for(const [i,color] of ['#317c85','#a55f94','#353845'].entries()){
  const y=111+i*39
  dot(color,22,y,15)
  label(['✦','M','+'][i],15,y+6,16,i===2?mint:'white')
 }
 label('banodoco',54,24,16)
 label('⌄',142,22,14,muted)
 rect('#1c1d26',44,35,121,2)
 label('CHANNELS',55,61,11,muted)
 label('#  general',55,88,14,muted)
 rect('#454960',49,99,111,30,6)
 label('#  showcase',55,119,15,'#fff')
 label('#  tools',55,154,14,muted)
 label('WATCHING',55,203,11,muted)
 for(const [i,name] of ['melih','Astrid'].entries()){
  const y=225+i*31
  dot(i?'#f17b39':violet,65,y,11)
  label(i?'A':'M',60,y+5,12,'white')
  dot(mint,74,y+7,4)
  label(name,85,y+5,14)
 }
 rect('#20212b',44,282,121,42)
 label('Connected',76,308,13,mint)
 for(let i=0;i<3;i++)rect(mint,54+5*i,305-4*i,3,4+4*i)
 rect('#11121a',165,0,315,324)
 label('#  showcase',179,23,15)
 dot(violet,395,17,11);label('M',389,22,13,'white')
 label('melih',413,22,14)
 const texture=new T.CanvasTexture(canvas)
 texture.colorSpace=T.SRGBColorSpace
 // A tiny second surface bleeds the actual frame colours into its gutters.
 const wash=document.createElement('canvas')
 wash.width=6;wash.height=10
 const w=wash.getContext('2d',{willReadFrequently:true})
 return {texture,paint(image,index,count){
  const width=image.naturalWidth/10,height=image.naturalHeight/8
  const x=index%10*width,y=Math.floor(index/10)*height
  w.drawImage(image,x,y,width,height,0,0,6,10)
  rect('#090912',165,34,315,290)
  c.globalAlpha=.38;c.drawImage(wash,165,34,315,290);c.globalAlpha=1
  c.drawImage(image,x,y,width,height,241,34,162,288)
  rect('#9699bb',174,316,295,3)
  const played=295*(index+1)/count
  rect(violet,174,316,played,3);dot('#eff0ff',174+played,317,3.8)
  texture.needsUpdate=true
 }}
}

// A single, low-priority local sheet per visit. Never start mid-clip if
// decoding is slow or interrupt a drawing, the tower gag or its recovery.
export function watchChannel(panel,display){
 const app=G(panel,0,0,.05)
 app.name='studio-watch-channel';app.userData.live=true;app.visible=false
 let player,image,ready=false,part=0,previous=-1,start=null,attempt=-1
 function load(cycle){
  image=new Image()
  image.decoding='async';image.fetchPriority='low'
  image.onload=()=>{ready=true}
  image.onerror=()=>{attempt=cycle;image=null}
  image.src='melih-'+part+'.webp'
 }
 return (t,{cycle,remaining,u},drawing)=>{
  const frames=lengths[part]
  if(start===null){
   if(!studio.facing||t<.25||attempt===cycle||remaining<frames/fps+1.6)return
   if(!image)load(cycle)
   if(!ready||drawing<4.8||u<1.32)return
   if(!player){
    player=channel()
    const plane=new T.Mesh(new T.PlaneGeometry(.854,.578),new T.MeshBasicMaterial({map:player.texture}))
    app.add(plane)
   }
   start=t;attempt=cycle
  }
  const age=t-start
  if(age>=frames/fps+2*change){
   Object.assign(studio,idle)
   app.visible=false;display.visible=true
   part=(part+1)%lengths.length
   start=null;image=null;ready=false;previous=-1
   return
  }
  Object.assign(studio,listeningPose(age,frames))
  const frame=Math.min(frames-1,Math.floor(Math.max(0,age-change)*fps))
  if(frame!==previous){player.paint(image,frame,frames);previous=frame}
  // The new app springs out of the lower left of the *same* display.
  app.position.set(-.34*(1-studio.open),.006-.22*(1-studio.open),.051)
  app.scale.setScalar(studio.open)
  app.visible=studio.open>0
  display.visible=studio.open<1
 }
}

function note(color,pair){
 const canvas=document.createElement('canvas')
 canvas.width=canvas.height=96
 const c=canvas.getContext('2d',{willReadFrequently:true})
 c.fillStyle=c.strokeStyle=color
 c.lineJoin=c.lineCap='round';c.lineWidth=9
 c.shadowColor='#492041';c.shadowBlur=6;c.shadowOffsetY=3
 const x=pair?33:43
 function stem(a,b){
  c.beginPath();c.ellipse(a-10,b,15,10,-.44,0,TAU);c.fill()
  c.beginPath();c.moveTo(a,b);c.lineTo(a,b-48);c.stroke()
 }
 stem(x,72)
 if(pair)stem(x+38,62)
 c.beginPath();c.moveTo(x,24)
 if(pair)c.lineTo(x+38,14)
 else c.bezierCurveTo(x+7,33,x+30,30,x+21,51)
 c.stroke()
 const map=new T.CanvasTexture(canvas)
 map.colorSpace=T.SRGBColorSpace
 return new T.Sprite(new T.SpriteMaterial({map,depthWrite:false}))
}

export function earcupNotes(seat){
 const group=G(seat)
 group.name='artist-notes';group.userData.live=true;group.visible=false
 // Let each note float free of the nodding head after it leaves a cup.
 tick.push(()=>{
  group.visible=studio.groove>0
  if(!group.visible)return
  if(!group.children.length){
   group.add(note('#ffda71',true),note('#89edff',false),note('#ffa6d8',false),note('#ffda71',true))
  }
  group.children.forEach((sprite,i)=>{
   const age=((studio.beats+4-i)%4)/1.78
   sprite.visible=age<1
   if(!sprite.visible)return
   const side=i%2?-1:1
   sprite.position.set(side*(.29+.022*age),.74+.37*age,.028-.044*age+.024*sin(age*6+i))
   sprite.scale.setScalar((i%3?.144:.178)*step(0,.18,age)*step(1,.77,age)*studio.groove)
   sprite.material.rotation=side*(.28*sin(age*4)-.14)
  })
 })
}
