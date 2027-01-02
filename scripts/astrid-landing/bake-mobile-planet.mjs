// Regenerate the phone-sized Vision scene from the vendored Living Planet:
// node scripts/astrid-landing/bake-mobile-planet.mjs
// Keep the district seeds and construction order in sync with src/main.js.
import { world, tick, district, V, T, lights } from '../../public/living-planet/src/kit.js';
import { land } from '../../public/living-planet/src/terrain.js';
import { rivers } from '../../public/living-planet/src/water.js';
import { front } from '../../public/living-planet/src/village.js';
import { forest } from '../../public/living-planet/src/wild.js';
import { trails } from '../../public/living-planet/src/trails.js';
import { nature, season } from '../../public/living-planet/src/life.js';
import { finish, lanterns } from '../../public/living-planet/src/details.js';
import { MeshoptSimplifier as simplifier, MeshoptEncoder as encoder } from 'meshoptimizer';
import { writeFileSync } from 'node:fs';
import { writePackedMobilePlanet } from './pack-mobile-planet.mjs';

// The upstream scene also draws 2D textures for sprites. Only the triangle
// meshes are exported here, so no browser or native canvas is needed.
const stub = new Proxy({}, { get: () => () => stub });
globalThis.document = { createElement: () => ({ getContext: () => stub }) };
for (const [seed, build] of [
  [92371, land],
  [2215003590, rivers],
  [1850040866, front],
  [2201389431, forest],
  [3736092064, finish],
  [90286, trails],
  [216335, nature],
  [1, lanterns],
]) {
  district(seed, build);
}
for (const animate of tick) animate(0, 0);
season(1, 0);
world.updateMatrixWorld(true);
await Promise.all([simplifier.ready, encoder.ready]);
// Keep the airborne models and falling water in their own animation groups.
// The group numbers and vertex packing are shared with mobilePlanet.ts.
const parts = [[], [], [], [], [], [], []];
const head = world.getObjectByName('artist-headphones').parent;
const listening = new Set();
head.traverse(child => listening.add(child));
world.traverseVisible((mesh) => {
  if (!mesh.isMesh || mesh.geometry.isInstancedBufferGeometry || mesh.material.opacity < 0.49) return;
  // The vapour vertex shader shrinks its unit quad to the width of a mug.
  // Baking the raw quad as opaque geometry covers half the monitor.
  if (mesh.name === 'tea-steam') return;
  if (listening.has(mesh)) return parts[5].push(mesh);
  if (mesh.name === 'star-panel') {
    // Keep the screen in front of the simplified bezel.
    mesh.position.z += .012;
    mesh.updateWorldMatrix(true, false);
    return parts[6].push(mesh);
  }
  let root = mesh;
  while (root.parent !== world) root = root.parent;
  const group =
    root.name === 'balloon-house'
      ? 1
      : root.name === 'wright-flyer'
        ? 2
        : root.name === 'swallow' || root.name.startsWith('little-prince')
          ? 3
          : mesh.name === 'cascade'
            ? 4
            : 0;
  parts[group].push(mesh);
});
const outputs = [];
for (const [group, meshes] of parts.entries()) {
  const count = (fn) => meshes.reduce((n, m) => n + fn(m.geometry), 0);
  const vertices = count((g) => g.attributes.position.count),
    corners = count((g) => g.index?.count ?? g.attributes.position.count);
  const pos = new Float32Array(vertices * 3),
    rgb = new Float32Array(vertices * 3),
    idx = new Uint32Array(corners);
  const locked = group === 1 ? new Uint8Array(vertices) : null;
  const v = V(),
    paint = new T.Color(),
    amber = new T.Color(0xffcc66);
  let nv = 0,
    ni = 0;
  for (const mesh of meshes) {
    const g = mesh.geometry,
      { position, color } = g.attributes;
    const tint = mesh.userData.tint ?? mesh.material.color ?? amber;
    // At phone resolution the .0055 hemp lines project below one pixel.
    // Keep them connected to the collar after vertex reduction.
    const tether = locked && g.type === 'CylinderGeometry' && g.parameters.radiusBottom === 0.0055;
    if (tether) locked.fill(1, nv, nv + position.count);
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i);
      if (tether) { v.x *= 2; v.z *= 2; }
      v.applyMatrix4(mesh.matrixWorld).toArray(pos, (nv + i) * 3);
      if (color) paint.fromBufferAttribute(color, i).multiply(tint);
      else paint.copy(tint);
      paint.convertLinearToSRGB().toArray(rgb, (nv + i) * 3);
    }
    for (let i = 0; i < (g.index?.count ?? position.count); i++) idx[ni++] = nv + (g.index?.getX(i) ?? i);
    nv += position.count;
  }
  // Weld UV seams before simplification. Lighting uses the face normals
  // of the simplified mesh and the original vertex pigments.
  const remap = simplifier.generatePositionRemap(pos, 3);
  for (let i = 0; i < idx.length; i++) idx[i] = remap[idx[i]];
  const [tri, err] = simplifier.simplifyWithAttributes(
    idx,
    pos,
    3,
    rgb,
    3,
    [0.02, 0.02, 0.02],
    locked,
    [85000, 5000, 1400, 1500, 1700, 480, 2][group] * 3,
    1,
    ['Permissive', 'Prune'],
  );
  const [map, n] = encoder.reorderMesh(tri, true, true);
  const xyz = new Float32Array(n * 3),
    color = new Float32Array(n * 3);
  for (let i = 0; i < nv; i++)
    if (map[i] !== 0xffffffff) {
      xyz.set(pos.subarray(i * 3, i * 3 + 3), map[i] * 3);
      color.set(rgb.subarray(i * 3, i * 3 + 3), map[i] * 3);
    }
  // The head is a fraction of a world unit across. Measure the error in
  // world units here so detail stays within a pixel on the phone mesh.
  if (group === 5 ? err * simplifier.getScale(pos, 3) > .04 : err > .01) {
    throw new Error('Review the simplification error for group ' + group);
  }
  outputs.push({ xyz, color, tri });
}
// Orthographic visibility per vertex. A ring of samples around and above
// the terrain gives soft shadows even on phones with no float render targets.
function exposure({ xyz, tri }) {
  const size = 768,
    depth = new Float32Array(size * size),
    view = new Float32Array(xyz.length),
    ambient = new Float32Array(xyz.length / 3);
  const samples = 32;
  for (let k = 0; k < samples; k++) {
    const y = ((k + 0.5) / samples) * 1.5 - 0.5,
      a = k * 2.399963,
      c = Math.cos(a),
      s = Math.sin(a),
      r = Math.sqrt(1 - y * y);
    for (let i = 0; i < xyz.length; i += 3) {
      const x = xyz[i],
        h = xyz[i + 1],
        z = xyz[i + 2],
        delta = x * s + z * c;
      view[i] = size * (0.5 + (x * c - z * s) / 20);
      view[i + 1] = size * (0.5 + (h * r - delta * y) / 20);
      view[i + 2] = h * y + delta * r;
    }
    depth.fill(-20);
    for (let i = 0; i < tri.length; i += 3) {
      const ai = tri[i] * 3,
        bi = tri[i + 1] * 3,
        ci = tri[i + 2] * 3;
      const x = view[ai],
        y = view[ai + 1],
        h = view[ai + 2];
      const bx = view[bi] - x,
        by = view[bi + 1] - y,
        bh = view[bi + 2] - h;
      const cx = view[ci] - x,
        cy = view[ci + 1] - y,
        ch = view[ci + 2] - h;
      const area = bx * cy - cx * by;
      if (Math.abs(area) < 0.001) continue;
      const minX = Math.ceil(x + Math.min(0, bx, cx)),
        maxX = x + Math.max(0, bx, cx);
      const minY = Math.ceil(y + Math.min(0, by, cy)),
        maxY = y + Math.max(0, by, cy);
      for (let v = minY; v <= maxY; v++)
        for (let u = minX; u <= maxX; u++) {
          const b = ((u - x) * cy - (v - y) * cx) / area,
            c = ((v - y) * bx - (u - x) * by) / area;
          if (b >= 0 && c >= 0 && b + c <= 1) depth[v * size + u] = Math.max(depth[v * size + u], h + bh * b + ch * c);
        }
    }
    for (let i = 0; i < view.length; i += 3) {
      const delta = depth[Math.round(view[i]) + size * Math.round(view[i + 1])] - view[i + 2];
      if (delta < 0.065) ambient[i / 3] += 1 / samples;
    }
  }
  return ambient;
}
const total = outputs.reduce((s, o) => s + o.xyz.length / 3, 0);
const corners = outputs.reduce((s, o) => s + o.tri.length, 0);
if (total > 65535) throw new Error('The mobile scene must fit 16-bit indices');
// Little-endian vertex count, 12-byte interleaved vertices, u16 triangle indices.
// XYZ in 1/2048 world units, animation group, sky visibility, RGB, lamplight.
const data = Buffer.alloc(4 + total * 12 + corners * 2);
data.writeUInt32LE(total);
let cursor = 4,
  base = 0,
  offset = 4 + total * 12;
const lamps = lights.map(([l, power]) => [l.getWorldPosition(V()), power]);
const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
for (const [group, part] of outputs.entries()) {
  const { xyz, color, tri } = part;
  const ambient = exposure(part);
  for (let i = 0; i < xyz.length; i += 3) {
    const pos = V().fromArray(xyz, i);
    let warm = 0;
    for (const [lamp, power] of lamps) warm += (power * 0.055) / (0.023 + lamp.distanceToSquared(pos)) ** 1.25;
    for (let j = 0; j < 3; j++) data.writeInt16LE(Math.round(xyz[i + j] * 2048), cursor + j * 2);
    data[cursor + 6] = group;
    data[cursor + 7] = byte(ambient[i / 3]);
    for (let j = 0; j < 3; j++) data[cursor + 8 + j] = byte(color[i + j]);
    data[cursor + 11] = byte(warm);
    if (group === 6) {
      // The emissive screen needs UVs in place of its two lighting bytes.
      const screen = parts[6][0];
      screen.worldToLocal(pos);
      data[cursor + 7] = byte(.5 + pos.x / screen.geometry.parameters.width);
      data[cursor + 11] = byte(.5 - pos.y / screen.geometry.parameters.height);
    }
    cursor += 12;
  }
  for (const i of tri) {
    data.writeUInt16LE(i + base, offset);
    offset += 2;
  }
  base += xyz.length / 3;
}
console.log(total, 'vertices', corners / 3, 'triangles', data.length, 'bytes');
writeFileSync(new URL('../../src/pages/Home/planet/mobile-planet.bin', import.meta.url), data);
writePackedMobilePlanet(data);
