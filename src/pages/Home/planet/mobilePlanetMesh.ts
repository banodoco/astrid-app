const packedMeshUrl = new URL('./mobile-planet-packed.bin', import.meta.url).href;
const meshUrl = new URL('./mobile-planet.bin', import.meta.url).href;

export interface MobilePlanetMesh {
  vertices: Uint8Array;
  indices: Uint16Array;
}

// Invert scripts/astrid-landing/pack-mobile-planet.mjs. Each byte column
// starts at zero and wraps at 256, preserving every vertex and index bit.
function unpack(data: ArrayBuffer, indexStart: number) {
  const source = new Uint8Array(data);
  const mesh = new Uint8Array(data.byteLength);
  mesh.set(source.subarray(0, 4));
  function decode(start: number, end: number, stride: number) {
    let cursor = start;
    for (let column = 0; column < stride; column++) {
      let value = 0;
      for (let i = start + column; i < end; i += stride) {
        value = (value + source[cursor++]) & 255;
        mesh[i] = value;
      }
    }
  }
  decode(4, indexStart, 12);
  decode(indexStart, mesh.length, 2);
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
  if (!count || count > 65535 || data.byteLength <= indexStart || (data.byteLength - indexStart) % 6) {
    throw new Error('Invalid mobile planet mesh');
  }
  const mesh = decoder ? unpack(data, indexStart) : data;
  return {
    vertices: new Uint8Array(mesh, 4, count * 12),
    indices: new Uint16Array(mesh, indexStart),
  };
}
