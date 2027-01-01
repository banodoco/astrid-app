// Repack the existing geometry with node scripts/astrid-landing/pack-mobile-planet.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const folder = new URL('../../src/pages/Home/planet/', import.meta.url);

// RGB and relative triangle corners both repeat in triples. A one-byte
// reference handles the common triples, 255 introduces three literal bytes.
function palette(triples) {
  const counts = new Map();
  for (const triple of triples) counts.set(triple, (counts.get(triple) ?? 0) + 1);
  const common = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a)).slice(0, 255);
  const codes = new Map(common.map((triple, code) => [triple, code]));
  const bytes = Buffer.alloc(255 * 3 + triples.length * 4);
  common.forEach((triple, i) => bytes.writeUIntLE(triple, i * 3, 3));
  let cursor = 255 * 3;
  for (const triple of triples) {
    const code = codes.get(triple) ?? 255;
    bytes[cursor++] = code;
    if (code === 255) cursor = bytes.writeUIntLE(triple, cursor, 3);
  }
  return bytes.subarray(0, cursor);
}

export function packMobilePlanet(mesh) {
  const count = mesh.readUInt32LE(0);
  const indexStart = 4 + 12 * count;
  if (!count || count > 65535 || mesh.length <= indexStart || (mesh.length - indexStart) % 6) {
    throw new Error('Invalid mobile planet mesh');
  }
  const triangles = (mesh.length - indexStart) / 6;
  const data = Buffer.alloc(8 + count * 9);
  data.writeUInt32LE(count);
  data.writeUInt32LE(triangles, 4);

  // Delta each 16-bit coordinate before separating byte columns. Nearby
  // positions often have the same high byte even across a 256-unit boundary.
  const colors = new Uint32Array(count);
  for (let i = 0, offset = 4; i < count; i++, offset += 12) {
    for (let axis = 0; axis < 3; axis++) {
      const p = offset + 2 * axis;
      const delta = mesh.readUInt16LE(p) - (i ? mesh.readUInt16LE(p - 12) : 0);
      data[8 + axis * count + i] = delta;
      data[8 + (axis + 3) * count + i] = delta >> 8;
    }
    data[8 + 6 * count + i] = mesh[offset + 6]; // animation group
    data[8 + 7 * count + i] = mesh[offset + 7]; // sky visibility
    data[8 + 8 * count + i] = mesh[offset + 11] - (i ? mesh[offset - 1] : 0); // lamplight
    colors[i] = mesh.readUIntLE(offset + 8, 3);
  }

  // The bake introduces vertices in first-use order. Encode the distance
  // from the next unseen vertex, keeping long references in a separate tail.
  const faces = new Uint32Array(triangles);
  const overflow = [];
  let next = 0;
  for (let i = 0, offset = indexStart; i < triangles; i++) {
    for (let corner = 0; corner < 3; corner++, offset += 2) {
      const index = mesh.readUInt16LE(offset);
      if (index >= count) throw new Error('Invalid mobile planet index');
      const distance = (next - index) & 65535;
      if (distance >= 255) overflow.push(distance >> 8, distance & 255);
      faces[i] |= Math.min(distance, 255) << (corner * 8);
      next = Math.max(next, index + 1);
    }
  }
  return gzipSync(Buffer.concat([data, palette(colors), palette(faces), Buffer.from(overflow.reverse())]), { level: 9 });
}

export function writePackedMobilePlanet(mesh) {
  const packed = packMobilePlanet(mesh);
  writeFileSync(new URL('mobile-planet-packed.bin', folder), packed);
  console.log('Mobile planet packed from', mesh.length, 'to', packed.length, 'bytes');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writePackedMobilePlanet(readFileSync(new URL('mobile-planet.bin', folder)));
}
