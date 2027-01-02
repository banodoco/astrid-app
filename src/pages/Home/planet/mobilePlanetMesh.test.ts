// @vitest-environment node
import { readFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { packMobilePlanet } from '../../../../scripts/astrid-landing/pack-mobile-planet.mjs';
import { terrainSize } from './mobilePlanetTerrain';
import { planetCamera, planetFocalLength } from './planetTime';
import { loadMobilePlanetMesh, type MobilePlanetMesh } from './mobilePlanetMesh';

const original = readFileSync(new URL('./mobile-planet.bin', import.meta.url));
const packed = readFileSync(new URL('./mobile-planet-packed.bin', import.meta.url));

function expectOriginalMesh({ vertices, indices }: MobilePlanetMesh) {
  const indexStart = 4 + 12 * original.readUInt32LE(0);
  expect(vertices.byteOffset).toBe(4);
  expect(vertices.byteLength).toBe(indexStart - 4);
  expect(indices.byteOffset).toBe(indexStart);
  expect(indices.byteLength).toBe(original.length - indexStart);
  expect(indices.buffer).toBe(vertices.buffer);
  expect(Buffer.from(vertices.buffer).equals(original)).toBe(true);
}

describe('mobile planet mesh transfer', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('ships the current bake in under 390 kB', () => {
    // The checked-in gzip uses Python zopfli.gzip.compress(gunzipData, numiterations=15)
    // on the uncompressed output of the packer. Compare the payload across deflaters.
    expect(gunzipSync(packed).equals(gunzipSync(packMobilePlanet(original)))).toBe(true);
    expect(packed.length).toBeLessThan(390_000);
  });

  it('keeps complete terrain faces before every moving face in the bake', () => {
    const start = 4 + 12 * original.readUInt32LE(0);
    const group = (offset: number) => original[4 + 12 * original.readUInt16LE(offset) + 6];
    let last = 0;
    for (let i = start; i < original.length; i += 6) {
      const current = group(i);
      if (current < last || current !== group(i + 2) || current !== group(i + 4)) {
        throw new Error(`Out-of-order or mixed planet group at byte ${i}`);
      }
      last = current;
    }
    expect(group(start)).toBe(0);
    expect(last).toBeGreaterThan(0);
  });

  it('fits every terrain vertex inside the replay textures at every camera angle', () => {
    const { distance, center, elevation, zoom } = planetCamera;
    const sin = Math.sin(elevation), cos = Math.cos(elevation);
    const focal = planetFocalLength(zoom) / 2;
    let right = 0, top = 0;
    const end = 4 + 12 * original.readUInt32LE(0);
    for (let i = 4; i < end; i += 12) {
      if (original[i + 6] !== 0) continue;
      const radius = Math.hypot(original.readInt16LE(i), original.readInt16LE(i + 4)) / 2048;
      const y = original.readInt16LE(i + 2) / 2048 - center;
      const depth = distance - y * sin;
      // Yaw sweeps the vertex around a horizontal circle. Its rightmost
      // projection is at the tangent. Height peaks at one of the two ends.
      const tangent = radius / Math.sqrt(depth ** 2 - (radius * cos) ** 2);
      right = Math.max(right, .5 + focal * 8 / 9 * tangent);
      const near = (y * cos - radius * sin) / (depth - radius * cos);
      const far = (y * cos + radius * sin) / (depth + radius * cos);
      top = Math.max(top, .5 + focal * Math.max(near, far));
    }
    const bounds = terrainSize(900, 800, zoom);
    expect(right * 900).toBeLessThan(bounds.right);
    expect(top * 800).toBeLessThan(bounds.top);
  });

  it('handles signed coordinate boundaries, palette misses and long out-of-order references', async () => {
    const count = 300;
    const mesh = Buffer.alloc(4 + count * 12 + count * 6);
    mesh.writeUInt32LE(count);
    for (let i = 0; i < count; i++) {
      const offset = 4 + i * 12;
      mesh.writeInt16LE(i % 2 ? -32768 : 32767, offset);
      mesh.writeInt16LE(i - 256, offset + 2);
      mesh.writeInt16LE(256 - i, offset + 4);
      mesh.writeUIntLE(i, offset + 8, 3);
      mesh[offset + 11] = i % 2 ? 0 : 255;
      const face = 4 + count * 12 + i * 6;
      mesh.writeUInt16LE(count - 1, face);
      mesh.writeUInt16LE(i, face + 2);
      mesh.writeUInt16LE(count - 1 - i, face + 4);
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(packMobilePlanet(mesh))));
    const { vertices } = await loadMobilePlanetMesh(new AbortController().signal);
    expect(Buffer.from(vertices.buffer).equals(mesh)).toBe(true);
  });

  it('rejects invalid indices when repacking a bake', () => {
    const mesh = Buffer.alloc(4 + 12 + 6);
    mesh.writeUInt32LE(1);
    mesh.writeUInt16LE(1, 16);
    expect(() => packMobilePlanet(mesh)).toThrow('Invalid mobile planet index');
  });

  it('reconstructs every byte from a single packed request', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(packed));
    vi.stubGlobal('fetch', fetch);
    const { signal } = new AbortController();
    expectOriginalMesh(await loadMobilePlanetMesh(signal));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/mobile-planet-packed\.bin$/), { signal });
  });

  it.each([
    ['missing DecompressionStream', undefined],
    ['unsupported gzip', class { constructor() { throw new TypeError('gzip unsupported'); } }],
  ])('uses the original mesh directly with %s', async (_, decoder) => {
    vi.stubGlobal('DecompressionStream', decoder);
    const fetch = vi.fn().mockResolvedValue(new Response(original));
    vi.stubGlobal('fetch', fetch);
    const { signal } = new AbortController();
    expectOriginalMesh(await loadMobilePlanetMesh(signal));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/mobile-planet\.bin$/), { signal });
  });

  it.each([
    ['network failure', () => Promise.reject(new Error('offline'))],
    ['HTTP error', () => new Response(null, { status: 503 })],
    ['missing body', () => new Response(null)],
    ['truncated gzip', () => new Response(packed.subarray(0, 100))],
    ['truncated packed mesh', () => new Response(gzipSync(gunzipSync(packed).subarray(0, -1)))],
    ['oversized face count', () => {
      const bytes = gunzipSync(packed);
      bytes.writeUInt32LE(0xffffffff, 4);
      return new Response(gzipSync(bytes));
    }],
    ['invalid mesh', () => new Response(gzipSync(new Uint8Array(20)))],
  ] as const)('leaves the still in place after %s without another download', async (_, reply) => {
    const fetch = vi.fn(reply);
    vi.stubGlobal('fetch', fetch);
    await expect(loadMobilePlanetMesh(new AbortController().signal)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('cancels the body during decompression when the scene is disposed', async () => {
    let reading!: () => void;
    const started = new Promise<void>(resolve => { reading = resolve; });
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) { controller.enqueue(packed.subarray(0, 100)); },
      pull() { reading(); },
      cancel,
    });
    const fetch = vi.fn().mockResolvedValue(new Response(body));
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    const pending = loadMobilePlanetMesh(controller.signal);
    await started;
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
