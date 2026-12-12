import {clamp,type Frame} from './kit'
export const centers:Record<string,number>={mill:12,fish:12.5,tea:14.5,meadow:9.5,maple:8.25,ball:9,sheep:3.5,door:8.25,elder:6.5,stars:0,rose:3.5,seed:18,studio:21,monolith:1.5,derrick:16.25,hand:12.75,quarry:10.75,cave:7.75,library:20.5,plane:10,courier:5.25,moth:3.5}
export const dist=(a:number,b:number)=>Math.abs(((a-b+36)%24)-12)
export type Sky={hours:number,darkness:number,dawn:number,dusk:number}
export function score(initial:Sky){
 let settled=1,entered=false,targetAway=false,lastTap='',tapUntil=0
 const taps=new Map<string,number>(),clocks=new Map<string,number>()
 const f:Frame={hour:initial.hours,t:0,day:1,dawn:6,dusk:18,mill:0,away:false,home:0,crest:-14,dt:0,focus:'',
 linger:()=>0,age:id=>f.t-(taps.get(id)??-Infinity),near:(center,r=4)=>dist(center,f.hour)<=r,elapsed:id=>clocks.get(id)??0}
 function sky(s:Sky){
   const moving=dist(s.hours,f.hour)>.003
   f.hour=s.hours;f.day=1-clamp(s.darkness)
   const normal=Number.isFinite(s.dawn+s.dusk)&&s.dusk>s.dawn
   f.dawn=normal?Math.min(7.5,Math.max(5.5,s.dawn)):6
   f.dusk=normal?Math.min(20,Math.max(17,s.dusk)):18
   const departure=Math.min(16.75,f.dusk-.5)
   const away=f.hour>=departure||f.hour<f.dawn+1/6
   if(!entered){
     // Only a cold entry gets an initial tableau. A dial sample is a request
     // to start or reverse a journey, never a new position on that journey.
     f.away=away
     f.home=away && (f.hour<departure || f.hour-departure>.5)?19:0
     entered=true
   }else if(moving || away!==targetAway)settled=0
   targetAway=away
 }
 sky(initial)
 function tick(dt:number){
   f.t+=dt;f.dt=dt;settled+=dt
   // Ignore transient reversals as the pointer rocks over a boundary. This
   // leaves the siblings 350 ms to turn in place before walking again.
   if(settled>=.05)f.away=targetAway
   const running=settled>.4
   if(running && dt>0){
     // The whole route, from the east bank through the west-facing door,
     // is on the far side here. Never use a single building's visibility
     // as permission to move a resident who may be halfway across the river.
     if(f.away && f.near(.5,.75))f.home=19
     else f.home=Math.min(19,Math.max(0,f.home+(f.away?dt:-dt)))
   }
   const home=(f.away?f.home<19:f.home>0)&&f.near(14.55,3.8)
   const repair=!f.away&&f.home===0&&f.near(12,2.1)&&f.mill<24
   const tapped=tapUntil>f.t?lastTap:''
   f.focus=!running?'turn':tapped||(home?'home':repair?'mill':'')
   // Once the peg falls the downstream ripple has its own momentum.
   if((running&&repair)||(f.mill>=13&&f.mill<24))f.mill=Math.min(24,f.mill+dt)
   f.crest=f.mill-14
   for(const [id,h] of Object.entries(centers)){
     // A focal story may own the big beat without stopping its neighbours.
     if(!running||(!f.near(h)&&id!==tapped))continue
     clocks.set(id,f.elapsed(id)+dt)
   }
 }
 function tap(id:string){
   if(f.age(id)<.35)return
   if(id==='fish'&&f.crest>-.65&&f.crest<1.6)return
   taps.set(id,f.t);tapUntil=f.t+2;lastTap=id
 }
 return {f,sky,tick,tap,settled:()=>settled}
}
