// @vitest-environment node
import { readFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { packMobilePlanet } from '../../../../scripts/astrid-landing/pack-mobile-planet.mjs';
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

  it('ships the current bake in less than a third of the original bytes', () => {
    // zlib versions may choose different deflate blocks for identical data.
    expect(gunzipSync(packed).equals(gunzipSync(packMobilePlanet(original)))).toBe(true);
    expect(packed.length).toBeLessThan(original.length / 3);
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
