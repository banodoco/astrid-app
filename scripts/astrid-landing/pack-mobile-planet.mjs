// Repack the existing geometry with node scripts/astrid-landing/pack-mobile-planet.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const folder = new URL('../../src/pages/Home/planet/', import.meta.url);

// Keep the vertex count intact. Group matching bytes of consecutive vertices
// and indices, storing their differences modulo 256 so gzip sees repeated runs.
export function packMobilePlanet(mesh) {
  const count = mesh.readUInt32LE(0);
  const indexStart = 4 + 12 * count;
  if (!count || count > 65535 || mesh.length <= indexStart || (mesh.length - indexStart) % 6) {
    throw new Error('Invalid mobile planet mesh');
  }
  const packed = Buffer.alloc(mesh.length);
  packed.writeUInt32LE(count);
  function encode(start, end, stride) {
    let cursor = start;
    for (let column = 0; column < stride; column++) {
      let previous = 0;
      for (let i = start + column; i < end; i += stride) {
        packed[cursor++] = mesh[i] - previous;
        previous = mesh[i];
      }
    }
  }
  encode(4, indexStart, 12);
  encode(indexStart, mesh.length, 2);
  return gzipSync(packed, { level: 9 });
}

export function writePackedMobilePlanet(mesh) {
  const packed = packMobilePlanet(mesh);
  writeFileSync(new URL('mobile-planet-packed.bin', folder), packed);
  console.log('Mobile planet packed from', mesh.length, 'to', packed.length, 'bytes');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writePackedMobilePlanet(readFileSync(new URL('mobile-planet.bin', folder)));
}
