import {it,expect} from 'vitest'
import {Group,IcosahedronGeometry,Mesh} from 'three'
import {mergeVertices} from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {buildTerrainSteps,terrainSphere} from './terrain'

it('allows a pause before painting and preserves the terrain normals and draw count',()=>{
  const world=new Group()
  const build=buildTerrainSteps(world)
  let step=build.next()
  expect(step.done).toBe(false)
  const meshes:Mesh[]=[]
  const inspect=()=>world.traverse(o=>{if(o instanceof Mesh)meshes.push(o)})
  inspect()
  expect(meshes).toHaveLength(0)
  while(!step.done)step=build.next()
  expect(typeof step.value).toBe('function')
  inspect()
  expect(meshes).toHaveLength(4)
  const terrain=meshes.find(mesh=>mesh.geometry.index?.count===174960)!.geometry
  const normals=terrain.attributes.normal.array.slice()
  terrain.computeVertexNormals()
  expect(normals.findIndex((v,i)=>!Object.is(v,terrain.attributes.normal.array[i]))).toBe(-1)
})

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
