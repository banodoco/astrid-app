import * as T from 'three'
import {describe,expect,it} from 'vitest'
import {collision} from './collisionProbe'
import {box,fuse,group} from './kit'

describe('contact checks for the walking routes',()=>{
  it('distinguishes an open doorway from its moving leaf and frame on a tilted planet',()=>{
    const world=new T.Group(),house=group(world),walls=group(house),door=group(house)
    world.rotation.set(.7,.5,.1)
    house.scale.set(1.3,1,.7)
    for(const side of [-1,1])box(walls,0,side,0,0,1,2,.2)
    box(walls,0,0,.92,0,1,.16,.2)
    fuse(walls)
    const panel=box(door,0,0,0,0,1,1.8,.064)
    const walker=box(world,0,0,0,0,.32,1,.6)
    const contact=()=>{world.updateMatrixWorld(true);return collision(walker,house)}
    expect(contact()?.obstacle).toBe(panel)
    door.position.x=1
    expect(contact()).toBeNull()
    walker.position.x=.58
    expect(contact()?.obstacle.parent).toBe(walls)
    walker.visible=false
    expect(contact()).toBeNull()
  })
  it('rechecks deforming surfaces when the next pose changes vertices',()=>{
    const world=new T.Group(),walker=box(world,0,0,0,0,.2,.3,.4)
    const cloth=new T.Mesh(new T.PlaneGeometry(1,1))
    world.add(cloth)
    world.updateMatrixWorld(true)
    expect(collision(walker,cloth)?.obstacle).toBe(cloth)
    cloth.geometry.translate(0,0,.5)
    expect(collision(walker,cloth)).toBeNull()
  })
})
