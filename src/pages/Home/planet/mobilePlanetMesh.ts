const packedMeshUrl = new URL('./mobile-planet-packed.bin', import.meta.url).href;
const meshUrl = new URL('./mobile-planet.bin', import.meta.url).href;

export interface MobilePlanetMesh {
  vertices: Uint8Array;
  indices: Uint16Array;
}

// Invert scripts/astrid-landing/pack-mobile-planet.mjs directly into the
// interleaved buffer used by WebGL. Each position wraps at 16 bits.
function unpack(data: ArrayBuffer, count: number, indexStart: number) {
  const source = new Uint8Array(data);
  const triangles = data.byteLength >= 8 ? new DataView(data).getUint32(4, true) : 0;
  let cursor = 8 + count * 9;
  const paletteBytes = 255 * 3;
  // Even a perfect palette needs one code for each vertex and triangle.
  if (!triangles || cursor + 2 * paletteBytes + count + triangles > source.length) {
    throw new Error('Invalid mobile planet mesh');
  }
  const mesh = new Uint8Array(indexStart + triangles * 6);
  mesh.set(source.subarray(0, 4));
  const shorts = new Uint16Array(mesh.buffer);
  for (let axis = 0; axis < 3; axis++) {
    let value = 0;
    const low = 8 + axis * count, high = low + count * 3;
    for (let i = 0; i < count; i++) {
      value = (value + source[low + i] + (source[high + i] << 8)) & 65535;
      shorts[2 + axis + i * 6] = value;
    }
  }

  // A palette code points at a triple. Escape 255 puts it inline.
  function triple(palette: number) {
    const code = source[cursor++];
    if (code !== 255) return palette + code * 3;
    cursor += 3;
    return cursor - 3;
  }

  const colors = cursor;
  cursor += paletteBytes;
  let warm = 0;
  for (let i = 0, offset = 4; i < count; i++, offset += 12) {
    const rgb = triple(colors);
    mesh[offset + 6] = source[8 + 6 * count + i];
    mesh[offset + 7] = source[8 + 7 * count + i];
    mesh[offset + 8] = source[rgb];
    mesh[offset + 9] = source[rgb + 1];
    mesh[offset + 10] = source[rgb + 2];
    warm += source[8 + 8 * count + i];
    mesh[offset + 11] = warm;
  }

  const faces = cursor;
  cursor += paletteBytes;
  let next = 0, tail = source.length;
  for (let i = 0, offset = indexStart / 2; i < triangles; i++) {
    const face = triple(faces);
    for (let corner = 0; corner < 3; corner++) {
      let distance = source[face + corner];
      if (distance === 255) {
        tail -= 2;
        distance = source[tail] | (source[tail + 1] << 8);
      }
      const index = (next - distance) & 65535;
      if (index >= count) throw new Error('Invalid mobile planet index');
      shorts[offset++] = index;
      next = Math.max(next, index + 1);
    }
  }
  if (cursor !== tail) throw new Error('Invalid mobile planet mesh');
  return mesh.buffer;
}

// Choose once before fetching. On a network or decode failure the host
// keeps its still, without a second, larger transfer on a slow connection.
function gzipDecoder() {
  if (typeof DecompressionStream !== 'function') return null;
  try { return new DecompressionStream('gzip'); }
  catch { return null; }
}

export async function loadMobilePlanetMesh(signal: AbortSignal): Promise<MobilePlanetMesh> {
  const decoder = gzipDecoder();
  const response = await fetch(decoder ? packedMeshUrl : meshUrl, { signal });
  if (!response.ok) throw new Error('Planet mesh unavailable');
  let data: ArrayBuffer;
  if (decoder) {
    if (!response.body) throw new Error('Missing planet mesh');
    data = await new Response(response.body.pipeThrough(decoder, { signal })).arrayBuffer();
  } else {
    data = await response.arrayBuffer();
  }
  if (signal.aborted) throw signal.reason;
  const count = data.byteLength >= 4 ? new DataView(data).getUint32(0, true) : 0;
  const indexStart = 4 + count * 12;
  if (!count || count > 65535) throw new Error('Invalid mobile planet mesh');
  const mesh = decoder ? unpack(data, count, indexStart) : data;
  if (mesh.byteLength <= indexStart || (mesh.byteLength - indexStart) % 6) {
    throw new Error('Invalid mobile planet mesh');
  }
  return {
    vertices: new Uint8Array(mesh, 4, count * 12),
    indices: new Uint16Array(mesh, indexStart),
  };
}
