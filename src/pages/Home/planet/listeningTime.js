// One scene clock for the app switch, the film and the artist on both globes.
const change=.42, pause=1
const ramp=x=>x<=0?0:x>=1?1:x*x*(3-2*x)
export const breakLength=duration=>2*change+pause+duration

export function listeningPose(age,duration){
 const play=age-change-pause
 const open=ramp(age/change)*ramp((duration+change-play)/change)
 // Look in, tap play, then find the beat with a small nod. The shoulders
 // follow a little later and the first notes lift off after four beats.
 const lean=ramp((play+1)/.8)*ramp((.72-play)/.8)
 const press=ramp((play+.15)/.15)*ramp((.18-play)/.18)
 const settle=ramp((duration-play)/.7)
 const groove=(.22*ramp((play-.18)/1.52)+.78*ramp((play-1.3)/2.7))*settle
 const beats=2*play,phase=beats*Math.PI*2
 const accent=(.5+.5*Math.cos(phase/4))**5
 const phrase=.86-.14*Math.cos(phase/16)
 const pulse=groove*phrase*(.78+.38*accent)*(.86*Math.cos(phase)+.14*Math.cos(phase*2-.45))
 const sway=groove*groove*(.82*Math.sin(phase/2-.6)+.36*Math.sin(phase/8))
 const nod=.07*lean-.16*groove+.39*pulse
 return {play,open,press,groove,pulse,beats,sway,nod,notes:beats>=4&&groove>0}
}
