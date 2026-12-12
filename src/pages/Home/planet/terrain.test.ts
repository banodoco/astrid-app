import {it,expect} from 'vitest'
import {IcosahedronGeometry} from 'three'
import {mergeVertices} from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {terrainSphere} from './terrain'

it('preserves every terrain vertex and triangle in the seeded painting order',()=>{
  const old=new IcosahedronGeometry(1,53)
  old.deleteAttribute('normal')
  old.deleteAttribute('uv')
  const reference=mergeVertices(old,.00001)
  const actual=terrainSphere()
  try{
    const positions=actual.getAttribute('position')
    const triangles=actual.getIndex()!
    expect(positions.count).toBe(29162)
    expect(triangles.count).toBe(174960)
    // Compare the entire buffers without allocating a matcher per vertex.
    expect(positions.array.findIndex((v,i)=>!Object.is(v,reference.attributes.position.array[i]))).toBe(-1)
    expect(triangles.array.findIndex((v,i)=>v!==reference.index!.array[i])).toBe(-1)
  }finally{
    old.dispose()
    reference.dispose()
    actual.dispose()
  }
})
