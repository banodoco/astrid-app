import {T,G,TAU,sin,step,tick} from './kit.js'
import {breakLength,listeningPose} from '../../../src/pages/Home/planet/listeningTime.js'

// The screen runs first in the scene tick. Every joint, light and note reads
// this same pose, including when a hidden tab or the host pauses the planet.
const lengths=[150,150,138],fps=15
const idle=listeningPose(0,0)
export const studio={facing:true,...idle}

// Upload the watch channel once. The reel is a single texture too, so a
// new frame changes only a uniform, with no canvas redraw or texture upload.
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
 const chrome=new T.CanvasTexture(canvas),reel=new T.Texture()
 chrome.colorSpace=reel.colorSpace=T.SRGBColorSpace
 reel.generateMipmaps=false
 reel.minFilter=T.LinearFilter
 return new T.ShaderMaterial({
  uniforms:{chromeMap:{value:chrome},reel:{value:reel},frame:{value:-1},played:{value:0}},
  vertexShader:`
   varying vec2 st;
   void main(){
    st=uv;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
   }`,
  fragmentShader:`
   varying vec2 st;
   uniform sampler2D chromeMap,reel;
   uniform float frame,played;
   // Pixel coordinates on the original 480 x 324 design. Stay half a
   // source pixel inside the atlas cell, even at the edge of a shot.
   vec3 portrait(vec2 uv){
    float i=max(0.,frame);
    vec2 cell=vec2(mod(i,10.),floor(i/10.));
    vec2 inset=.5/vec2(36.,64.);
    vec2 p=(cell+clamp(uv,inset,1.-inset))/vec2(10.,15.);
    return texture2D(reel,vec2(p.x,1.-p.y)).rgb;
   }
   void main(){
    vec2 p=vec2(st.x,1.-st.y)*vec2(480.,324.);
    vec3 rgb=texture2D(chromeMap,st).rgb;
    if(p.x>=165. && p.y>=34.){
     vec2 uv=(p-vec2(241.,34.))/vec2(162.,288.);
     if(uv.x>=0. && uv.x<=1.)rgb=portrait(uv);
     else rgb=.16*portrait((floor((p-vec2(165.,34.))/vec2(52.5,29.))+.5)/vec2(6.,10.))+.004;
     if(frame<0.){
      vec2 d=p-vec2(322.,174.);
      if(length(d)<25.)rgb=rgb*.17+.008;
      if(d.x>=-6. && abs(d.y)<(12.-d.x)*.66)rgb=vec3(1.);
     }
     if(p.y>316. && p.y<319. && p.x>=174. && p.x<469.)
      rgb=p.x<174.+295.*played?vec3(.13,.17,.96):vec3(.30,.32,.5);
     if(distance(p,vec2(174.+295.*played,317.))<3.8)rgb=vec3(.87,.88,1.);
    }
    gl_FragColor=vec4(rgb,1.);
    #include <colorspace_fragment>
   }`
 })
}

// A single, low-priority local sheet per visit. Never start mid-clip if
// decoding is slow or interrupt a drawing, the tower gag or its recovery.
export function watchChannel(panel,display){
 const app=G(panel,0,0,.05)
 app.name='studio-watch-channel';app.userData.live=true;app.visible=false
 const player=channel()
 app.add(new T.Mesh(new T.PlaneGeometry(.854,.578),player))
 const {reel,frame,played}=player.uniforms
 let image,ready=false,part=0,start=null,attempt=-1
 function load(cycle){
  image=new Image()
  image.decoding='async';image.fetchPriority='low'
  image.onload=()=>{ready=true}
  image.onerror=()=>{attempt=cycle;image=null}
  image.src='melih-'+part+'.webp?v=2'
 }
 return (t,{cycle,remaining,u},drawing)=>{
  const frames=lengths[part],duration=frames/fps
  if(start===null){
   if(!studio.facing||t<.25||attempt===cycle||remaining<breakLength(duration)+.75)return
   if(!image)load(cycle)
   if(!ready||drawing<4.8||u<1.32)return
   reel.value.image=image
   reel.value.needsUpdate=true
   start=t;attempt=cycle
  }
  const age=t-start
  if(age>=breakLength(duration)){
   Object.assign(studio,idle)
   app.visible=false;display.visible=true
   part=(part+1)%lengths.length
   start=null;image=null;ready=false
   return
  }
  Object.assign(studio,listeningPose(age,duration))
  frame.value=studio.play<0?-1:Math.min(frames-1,Math.floor(studio.play*fps))
  played.value=(frame.value+1)/frames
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
 group.add(note('#ffda71',true),note('#89edff',false),note('#ffa6d8',false),note('#ffda71',true))
 // Let each note float free of the nodding head after it leaves a cup.
 tick.push(()=>{
  group.visible=studio.notes
  if(!group.visible)return
  group.children.forEach((sprite,i)=>{
   const age=((studio.beats-i)%4)/1.78
   sprite.visible=studio.beats>=4+i&&age<1
   if(!sprite.visible)return
   const side=i%2?-1:1
   sprite.position.set(side*(.29+.022*age),.74+.37*age,.028-.044*age+.024*sin(age*6+i))
   sprite.scale.setScalar((i%3?.144:.178)*step(0,.18,age)*step(1,.77,age)*studio.groove)
   sprite.material.rotation=side*(.28*sin(age*4)-.14)
  })
 })
}
