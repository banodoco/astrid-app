import {describe,expect,it} from 'vitest'
import * as T from 'three'
import {buildDay,stitchedBall} from './day'
import {heightAt} from './relief'
import {score} from './score'
import {collision} from './collisionProbe'

const sky=(hours:number)=>({hours,darkness:0,dawn:6,dusk:18})
function study(h:number){
  const scene=new T.Group()
  const run=buildDay(scene)
  const s=score(sky(h))
  const frame=(dt:number)=>{s.tick(dt);run(s.f)}
  const advance=(seconds:number)=>{
    for(let i=0;i<Math.round(seconds*20);i++)frame(.05)
  }
  frame(0)
  const ball=scene.getObjectByName('stitched-ball')!
  const axle=ball.children[0]
  return {scene,s,frame,advance,ball,axle}
}

describe('Maple and the stitched ball',()=>{
  it.each([12,30,60])('touches the leather without burying the nose during either nudge at %i fps',fps=>{
    for(const tapped of [true,false]){
      const {scene,frame,s,ball,axle}=study(8.9)
      const head=scene.getObjectByName('maple')!.children[0]
      const start=ball.position.clone(),centre=new T.Vector3(),nose=new T.Vector3()
      let nearest=Infinity,lastRestingGap=Infinity
      for(let i=0;i<fps*4;i++){
        if(tapped&&i===fps/2)s.tap('maple')
        frame(1/fps)
        head.localToWorld(nose.set(.039,-.002,0))
        const distance=nose.distanceTo(axle.getWorldPosition(centre))
        nearest=Math.min(nearest,distance)
        if(ball.position.distanceTo(start)<1e-6)lastRestingGap=distance
      }
      // Ball and nose radii sum to .050. Allow the leather to yield by .002.
      expect(nearest).toBeGreaterThan(.048)
      expect(lastRestingGap).toBeLessThan(.054)
      expect(ball.position.distanceTo(start)).toBeGreaterThan(.01)
    }
  })
  it('leaves the ground, loses bounce height, rolls to a stop and stays there',()=>{
    const ball=stitchedBall()
    const start=ball.lon
    ball.kick()
    const peaks:number[]=[]
    let peak=0
    for(let i=0;i<360;i++){
      ball.advance(1/120)
      expect(ball.rise).toBeGreaterThanOrEqual(0)
      peak=Math.max(peak,ball.rise)
      if(!ball.rise&&peak){peaks.push(peak);peak=0}
    }
    expect(peaks.length).toBeGreaterThan(1)
    expect(peaks[0]).toBeGreaterThan(.03)
    expect(peaks[1]).toBeLessThan(peaks[0]*.5)
    expect(ball.lon).toBeLessThan(start-6)
    expect(ball.moving()).toBe(false)
    expect(ball.rise).toBe(0)
    const stop=[ball.lon,ball.spin]
    ball.advance(120)
    expect([ball.lon,ball.spin]).toEqual(stop)
    expect(ball.kick()).toBe(true)
    expect([ball.lon,ball.spin]).toEqual(stop)
    ball.advance(3)
    expect(ball.lon).toBeGreaterThan(stop[0]+5)
  })
  it('stays on the grassy shelf under repeated taps at different frame rates',()=>{
    const a=stitchedBall(),b=stitchedBall()
    for(let pass=0;pass<24;pass++){
      for(const [ball,fps] of [[a,30],[b,60]] as const){
        expect(ball.kick()).toBe(true)
        for(let i=0;i<fps*3;i++)ball.advance(1/fps)
        expect(ball.moving()).toBe(false)
        expect(ball.lon).toBeGreaterThan(25)
        expect(ball.lon).toBeLessThan(42)
      }
      expect(a.lon).toBeCloseTo(b.lon,7)
      expect(a.spin).toBeCloseTo(b.spin,7)
    }
  })
  it('plays one unprompted nudge and ignores extra taps in flight',()=>{
    const {advance,ball,s}=study(9)
    const start=ball.position.clone()
    advance(3.5)
    expect(ball.position.distanceTo(start)).toBeGreaterThan(.015)
    s.tap('ball')
    advance(3)
    const settled=ball.position.clone()
    const expected=stitchedBall()
    expected.kick();expected.advance(3)
    const lon=Math.atan2(settled.x,settled.z)*180/Math.PI
    expect(lon).toBeCloseTo(expected.lon,6)
    advance(5)
    expect(ball.position.distanceTo(settled)).toBeLessThan(1e-8)
  })
  it('answers a tap on Maple, but only nudges a ball that is in reach',()=>{
    const {scene,s,advance,ball}=study(9)
    const maple=scene.getObjectByName('maple')!
    expect(maple.userData.hit).toBe('maple')
    expect(ball.userData.hit).toBe('ball')
    const start=ball.position.clone()
    s.tap('maple')
    advance(.4)
    expect(start.distanceTo(ball.position)).toBeLessThan(1e-8)
    advance(4)
    const stop=ball.position.clone()
    expect(stop.distanceTo(start)).toBeGreaterThan(.1)
    const before=maple.children[0].quaternion.clone()
    s.tap('maple')
    advance(.4)
    expect(before.angleTo(maple.children[0].quaternion)).toBeGreaterThan(.2)
    advance(3)
    expect(ball.position.distanceTo(stop)).toBeLessThan(1e-8)
    s.tap('ball')
    advance(1)
    expect(ball.position.distanceTo(stop)).toBeGreaterThan(.06)
  })
  it('preserves one prop, its roll angle and its actual resting point across dusk, dawn and a second tap',()=>{
    const {scene,s,frame,advance,ball,axle}=study(9)
    const start=ball.position.clone()
    const maple=scene.getObjectByName('maple')!
    const station=maple.position.clone()
    s.tap('ball')
    advance(.2)
    expect(maple.position.distanceTo(station)).toBeLessThan(1e-8)
    expect(ball.position.distanceTo(start)).toBeGreaterThan(.025)
    expect(axle.position.y).toBeGreaterThan(.075)
    s.sky(sky(15))
    advance(3)
    const stop=ball.position.clone()
    const angle=axle.rotation.z
    expect(stop.distanceTo(start)).toBeGreaterThan(.085)
    const lon=Math.atan2(stop.x,stop.z)*180/Math.PI
    expect(stop.length()).toBeCloseTo(1+heightAt(lon,-32),6)
    for(const hour of [18,23.9,.2,6.6,6.8,8.25,9]){
      s.sky(sky(hour));advance(.1)
      expect(stop.distanceTo(ball.position)).toBeLessThan(1e-8)
      expect(axle.rotation.z).toBe(angle)
    }
    advance(10)
    expect(ball.position.distanceTo(stop)).toBeLessThan(1e-8)
    s.tap('ball');frame(0)
    expect(ball.position.distanceTo(stop)).toBeLessThan(1e-8)
    advance(3)
    expect(ball.position.distanceTo(stop)).toBeGreaterThan(.075)
    expect(scene.getObjectsByProperty('name','stitched-ball')).toHaveLength(1)
  })
})

describe('visible dawn routes',()=>{
  it('lets the three runners leave separately and return through the den on a reversal',()=>{
    const {scene,s,advance,frame}=study(6.5)
    const actors=['bramble','clover','juniper'].map(n=>scene.getObjectByName(n)!)
    const active=()=>actors.filter(a=>a.visible).length
    expect(active()).toBe(0)
    s.sky(sky(6.7));advance(.2);expect(active()).toBe(0)
    advance(.95);expect(active()).toBe(0)
    advance(.7);expect(active()).toBe(1)
    advance(1);expect(active()).toBe(2)
    advance(1);expect(active()).toBe(3)
    const previous=actors.map(a=>a.position.clone())
    s.sky(sky(6.5));frame(.05)
    actors.forEach((a,i)=>expect(a.position.distanceTo(previous[i])).toBeLessThan(.001))
    advance(5.4)
    expect(active()).toBe(0)
    s.sky(sky(7))
    advance(10)
    expect(active()).toBe(3)
    actors.forEach(a=>expect(a.position.length()).toBeGreaterThan(.97))
  })
  it('brings Ash up from the roots, retaining position when a drag crosses dawn',()=>{
    const {scene,s,advance}=study(4.95)
    const ash=scene.getObjectByName('ash')!
    expect(ash.visible).toBe(true)
    expect(ash.position.y).toBeCloseTo(.026,4)
    expect(ash.children[0].position.y).toBeLessThan(.023)
    s.sky(sky(5.1));advance(1.45)
    expect(ash.position.x).toBeCloseTo(-.102,4)
    advance(1.7)
    expect(ash.visible).toBe(true)
    const halfway=ash.position.clone()
    expect(halfway.x).toBeLessThan(0)
    expect(halfway.x).toBeGreaterThan(-.095)
    s.sky(sky(4.95));advance(.25)
    expect(halfway.distanceTo(ash.position)).toBeLessThan(.001)
    s.sky(sky(5.1));advance(4)
    expect(ash.position.x).toBeGreaterThan(.04)
    s.sky(sky(4.95));advance(5.8)
    expect(ash.visible).toBe(true)
    expect(ash.position.y).toBeCloseTo(.026,4)
    expect(ash.children[0].position.y).toBeLessThan(.023)
  })
})

it('carries the caught leaf without a jump when the clock crosses dawn',()=>{
  const {scene,s,advance,frame}=study(6)
  const leaf=scene.getObjectByName('ash-leaf')!
  s.tap('elder');advance(3)
  expect(leaf.position.x).toBeGreaterThan(.07)
  s.sky(sky(4.95))
  const previous=leaf.position.clone()
  for(let i=0;i<360;i++){
    frame(1/60)
    expect(leaf.position.distanceTo(previous)).toBeLessThan(.004)
    previous.copy(leaf.position)
  }
  expect(leaf.position.x).toBeLessThan(-.12)
})

it.each([.1,6,10,11,12.5,22,22.1,28,31,40,40.1])('keeps runners in separate lanes returning from %ss of play',seconds=>{
  const {scene,s,frame}=study(9.5)
  const actors=['bramble','clover','juniper'].map(n=>scene.getObjectByName(n)!)
  for(let i=0;i<seconds*60;i++)frame(1/60)
  s.sky(sky(6.31))
  let closest=Infinity
  for(let i=0;i<600;i++){
    frame(1/60)
    for(const [j,a] of actors.entries())for(const b of actors.slice(j+1)){
      if(a.visible&&b.visible&&Math.min(a.position.length(),b.position.length())>.98){
        closest=Math.min(closest,a.position.distanceTo(b.position))
      }
    }
  }
  expect(actors.some(a=>a.visible)).toBe(false)
  expect(closest).toBeLessThan(Infinity)
  expect(closest).toBeGreaterThan(.04)
})

it('keeps Maple clear of a returning kick and the moving door during the dawn walk',()=>{
  const {scene,s,frame,ball,axle}=study(9)
  const maple=scene.getObjectByName('maple')!
  const door=scene.getObjectByName('Maple door')!
  const contact=scene.getObjectByName('Ball contact')!
  const b=new T.Vector3(),p=new T.Vector3(),local=new T.Vector3()
  const inv=new T.Matrix4(),previous=maple.position.clone()
  let clearance=Infinity,fastest=0
  for(let i=0;i<30*25;i++){
    if(i===0||i===90||i===180||i===270)s.tap('ball')
    if(i===210)s.sky(sky(6.6))
    if(i===480){expect(maple.visible).toBe(false);s.sky(sky(8.9))}
    frame(1/30)
    scene.updateMatrixWorld(true)
    axle.getWorldPosition(b)
    expect(contact.getWorldPosition(p).distanceTo(ball.position)).toBeCloseTo(.002,5)
    expect(b.distanceTo(ball.position)).toBeGreaterThanOrEqual(.04399)
    inv.copy(door.matrixWorld).invert()
    if(maple.visible){
      fastest=Math.max(fastest,previous.distanceTo(maple.position)*30)
      maple.traverse(o=>{
        if(!(o instanceof T.Mesh)||o.material.transparent)return
        const a=o.geometry.attributes.position
        for(let j=0;j<a.count;j++){
          p.fromBufferAttribute(a,j).applyMatrix4(o.matrixWorld)
          clearance=Math.min(clearance,b.distanceTo(p))
          local.copy(p).applyMatrix4(inv)
          if(Math.abs(local.z)<.009&&(local.x-.061)**2+local.y**2<.064**2)
            throw Error('Door intersects Maple at '+i/30)
        }
      })
    }
    previous.copy(maple.position)
  }
  expect(maple.visible).toBe(true)
  expect(clearance).toBeGreaterThan(.043)
  expect(fastest).toBeLessThan(.36)
})

it('keeps tea companions apart on the evening trail and return, even after a tap at bedtime',()=>{
  const {scene,s,frame}=study(14.5)
  const pip=scene.getObjectByName('Pip')!,milo=scene.getObjectByName('Milo')!
  let closest=Infinity
  for(let i=0;i<26*30;i++){
    if(!i)s.sky(sky(19))
    if(i===360){s.tap('tea');expect(pip.visible||milo.visible).toBe(false)}
    if(i===390)s.sky(sky(14.5))
    frame(1/30)
    if(pip.visible&&milo.visible)closest=Math.min(closest,pip.position.distanceTo(milo.position))
  }
  expect(closest).toBeGreaterThan(.085)
  expect(pip.visible&&milo.visible).toBe(true)
})

it('takes the same paths when the garden turns out of view for a second',()=>{
  const {scene,s,advance}=study(9.5)
  const walkers=['maple','ash','bramble','clover','juniper'].map(name=>scene.getObjectByName(name)!)
  s.sky(sky(21));advance(1)
  for(const w of walkers)expect(w.visible).toBe(true)
  s.sky(sky(9.5));advance(1.5)
  for(const w of walkers)expect(w.visible).toBe(true)
})

describe('Daytime contact and reversals',()=>{
  it('clears the slab, both cup rims and the sloped trail throughout a tea visit',()=>{
    const {scene,frame,s}=study(14.5)
    const find=(name:string)=>scene.getObjectByName(name)!
    const table=find('Tea table'),pip=find('Pip'),milo=find('Milo')
    const tea=find('Tea cup'),dry=find('Dry cup')
    const inv=new T.Matrix4(),point=new T.Vector3(),a=new T.Vector3(),b=new T.Vector3()
    let separation=Infinity,arm=0,feet=0,throughTable=0
    for(let i=0;i<42*30;i++){
      if(i===11*30)s.tap('tea')
      if(i===15*30)s.sky(sky(19))
      if(i===27*30){expect(pip.visible||milo.visible).toBe(false);s.sky(sky(14.5))}
      frame(1/30);scene.updateMatrixWorld(true)
      inv.copy(table.matrixWorld).invert()
      if(i<15*30)separation=Math.min(separation,tea.getWorldPosition(a).distanceTo(dry.getWorldPosition(b)))
      for(const actor of [pip,milo]){
        if(!actor.visible)continue
        point.copy(actor.position).applyMatrix4(inv)
        if(Math.abs(point.x)<.079&&Math.abs(point.z+.006)<.062&&point.y<.03&&point.y>-.025)throughTable++
        // The two arm skins each run from the shoulder to the end of a paw.
        for(const k of [4,7]){
          const pos=(actor.children[k] as T.Mesh).geometry.attributes.position
          a.fromBufferAttribute(pos,0);b.fromBufferAttribute(pos,pos.count-1)
          arm=Math.max(arm,a.distanceTo(b))
        }
        for(const k of [6,9]){
          actor.children[k].getWorldPosition(a)
          const lon=Math.atan2(a.x,a.z)*180/Math.PI,lat=Math.asin(a.y/a.length())*180/Math.PI
          feet=Math.max(feet,a.length()-1-heightAt(lon,lat)-.006)
        }
      }
    }
    expect(separation).toBeGreaterThan(.037)
    expect(throughTable).toBe(0)
    expect(arm).toBeLessThan(.085)
    expect(feet).toBeLessThan(.023)
  })
  it('finishes the pour while the mill has focus, with the stream inside the rim',()=>{
    const {scene,s,advance,frame}=study(13.25)
    const pour=scene.getObjectByName('Pour')!,cup=scene.getObjectByName('Tea cup')!
    advance(1.6)
    expect(s.f.focus).toBe('mill')
    expect(pour.visible).toBe(true)
    const point=new T.Vector3(0,-.5,0)
    cup.worldToLocal(pour.localToWorld(point))
    expect(Math.hypot(point.x,point.z)).toBeLessThan(.013)
    expect(point.y).toBeCloseTo(.0218,4)
    s.sky(sky(12));frame(.05)
    advance(2)
    expect(pour.visible).toBe(false)
  })
  it('starts the ripple under Clover’s extended paw on the contact frame',()=>{
    const {scene,frame}=study(9.5)
    const actor=scene.getObjectByName('clover')!
    const ring=scene.getObjectByName('Pond ripple')!
    for(let i=0;i<30*10&&!ring.visible;i++)frame(1/30)
    expect(ring.visible).toBe(true)
    const paw=actor.children[7] as T.Mesh
    const pos=paw.geometry.attributes.position
    const tip=paw.localToWorld(new T.Vector3().fromBufferAttribute(pos,pos.count-1))
    expect(tip.distanceTo(ring.getWorldPosition(new T.Vector3()))).toBeLessThan(.012)
  })
  it('rests the leaf on the tail, then places it in Ash’s near paw',()=>{
    const {scene,s,advance}=study(6.5)
    const ash=scene.getObjectByName('ash')!,leaf=scene.getObjectByName('ash-leaf')!
    function distance(k:number){
      const mesh=ash.children[k] as T.Mesh
      const pos=mesh.geometry.attributes.position
      const point=new T.Vector3(),origin=leaf.getWorldPosition(new T.Vector3())
      mesh.updateWorldMatrix(true,false)
      let closest=Infinity
      for(let j=0;j<pos.count;j++)closest=Math.min(closest,origin.distanceTo(point.fromBufferAttribute(pos,j).applyMatrix4(mesh.matrixWorld)))
      return closest
    }
    advance(9.5)
    expect(distance(3)).toBeLessThan(.01)
    s.tap('elder');advance(2)
    expect(distance(7)).toBeLessThan(.01)
  })
})

it('threads every daytime doorway without striking roof, jamb, rear wall or door, even on a reversal',()=>{
  const {scene,s,frame}=study(6)
  const find=(k:string)=>scene.getObjectByName(k)!
  const doors=[
    ['Tea burrow','Pip','Milo'],
    ['Meadow burrow','bramble','clover','juniper'],
    ['Maple bank','maple']
  ].map(([house,...names])=>({house:find(house),walkers:names.map(find)}))
  const through=new Set<string>()
  const local=new T.Vector3()
  for(let i=0;i<930;i++){
    if(i===0||i===136||i===640)s.sky(sky(9))
    if(i===88||i===400||i===692)s.sky(sky(20))
    if(i===44)s.tap('meadow')
    if(i===135)expect(s.f.routine(1.72)).toBe(20)
    if(i===691)expect(s.f.routine(1.72)).toBe(9)
    frame(.05)
    scene.updateMatrixWorld(true)
    for(const {house,walkers} of doors){
      for(const actor of walkers){
        if(!actor.visible||actor.position.distanceTo(house.position)>.39)continue
        house.worldToLocal(local.copy(actor.position))
        if(Math.abs(local.z-.069)<.013&&Math.abs(local.x)<.02)through.add(actor.name)
        const foot=actor.position
        const lon=Math.atan2(foot.x,foot.z)*180/Math.PI,lat=Math.asin(foot.y/foot.length())*180/Math.PI
        expect(foot.length()-1-heightAt(lon,lat)).toBeGreaterThan(-.004)
        const hit=collision(actor,house)
        if(hit)throw Error(actor.name+' hit '+house.name+' on frame '+i+' at '+house.worldToLocal(hit.point).toArray())
      }
    }
  }
  expect(through.size).toBe(6)
},60000)

it('keeps runners’ heads and shoulders above the grassy bank on a lap and return',()=>{
  const {scene,s,frame}=study(6)
  const runners=['bramble','clover','juniper'].map(name=>scene.getObjectByName(name)!)
  const v=new T.Vector3()
  let head=Infinity,chest=Infinity
  function altitude(){
    const lon=Math.atan2(v.x,v.z)*180/Math.PI,lat=Math.asin(v.y/v.length())*180/Math.PI
    return v.length()-1-heightAt(lon,lat)
  }
  for(let i=0;i<470;i++){
    if(i===0)s.sky(sky(9.5))
    if(i===350)s.sky(sky(20))
    frame(1/12)
    for(const actor of runners){
      if(!actor.visible)continue
      actor.children[0].getWorldPosition(v)
      head=Math.min(head,altitude())
      const torso=actor.children[2] as T.Mesh
      for(const id of [0,222,365]){
        torso.localToWorld(v.fromBufferAttribute(torso.geometry.attributes.position,id))
        chest=Math.min(chest,altitude())
      }
    }
  }
  expect(runners.some(a=>a.visible)).toBe(false)
  expect(head).toBeGreaterThan(.014)
  expect(chest).toBeGreaterThan(0)
})

describe('Ash and the yellow leaf',()=>{
  it.each([0,9.5])('catches the leaf at %ss and tosses it again from the resting paw',start=>{
    const {scene,s,advance,frame}=study(6.5)
    const ash=scene.getObjectByName('ash')!,leaf=scene.getObjectByName('ash-leaf')!
    const paw=ash.children[7],head=ash.children[0],eyes=head.children[1]
    advance(start)
    for(let toss=0;toss<3;toss++){
      const origin=leaf.position.clone()
      let peak=0,lift=0,step=0
      s.tap('elder')
      for(let i=0;i<78;i++){
        const previous=leaf.position.clone()
        frame(1/30)
        scene.updateMatrixWorld(true)
        peak=Math.max(peak,leaf.position.y)
        lift=Math.max(lift,head.rotation.z)
        step=Math.max(step,previous.distanceTo(leaf.position))
        expect(collision(leaf,head)).toBeNull()
        if(i===18){
          expect(eyes.scale.y).toBeGreaterThan(.1)
          expect(collision(leaf,paw)).toBeNull()
        }
      }
      expect(peak).toBeGreaterThan(.17)
      expect(lift).toBeGreaterThan(.65)
      expect(step).toBeLessThan(.028)
      expect(eyes.scale.y).toBeLessThan(.1)
      expect(collision(leaf,paw)).not.toBeNull()
      if(toss)expect(leaf.position.distanceTo(origin)).toBeLessThan(.0001)
    }
  })
  it('finishes the first catch before honoring a tap in midair',()=>{
    const {scene,s,advance}=study(6.5)
    const leaf=scene.getObjectByName('ash-leaf')!
    s.tap('elder');advance(.7)
    const previous=leaf.position.clone()
    s.tap('elder');advance(.05)
    expect(leaf.position.distanceTo(previous)).toBeLessThan(.03)
    advance(1)
    expect(leaf.position.y).toBeLessThan(.09)
    advance(1)
    expect(leaf.position.y).toBeGreaterThan(.2)
    advance(2)
    expect(leaf.position.y).toBeLessThan(.09)
  })
})
