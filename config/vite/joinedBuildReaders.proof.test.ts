// Proof only, never merged (R16-31-B stage 2): feed the build.json files emitted by the exact joined
// App Docker builds (run 47735158199, artifact joined-build-metadata 16023227359) to the local and hosted readers.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLocalUpdateStatusPlugin } from './localUpdateStatus.ts';
import { fetchBuildInfo } from '../../src/shared/lib/updates/appBuildWatch.ts';

const JOINED = '9c0d3e3b788c1f26f5a4b011e3124e55212e75a3';
const dir = path.join(__dirname, '__proof__');
const read = (name: string) => readFileSync(path.join(dir, name), 'utf8');
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const servedR15 = readFileSync(path.join(process.cwd(), 'public/install-manifest.json'), 'utf8');
const floor15 = JSON.stringify({ release: 15, required: { release: 15, reason: 'Floor 15 (throwaway fixture)' } });

afterEach(() => vi.unstubAllGlobals());

async function localStatus(buildJson: string, installManifest: string) {
  process.env.ASTRID_LOCAL_UPDATE_STATUS = '1';
  const plugin = createLocalUpdateStatusPlugin({ manifestPath: path.join(process.cwd(), 'public/install-manifest.json') });
  let middleware!: (request: unknown, response: unknown, next: () => void) => Promise<void>;
  plugin.configureServer?.({ config: { root: process.cwd(), server: { port: 4317 } }, middlewares: { use: (h: typeof middleware) => { middleware = h; } } } as never);
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url === 'https://astrid.haus/build.json') return new Response(buildJson, { status: 200 });
    if (url === 'https://astrid.haus/install-manifest.json') return new Response(installManifest, { status: 200 });
    throw new Error(`Unexpected fetch ${url}`);
  }));
  const request = { method: 'POST', url: '/__astrid/local-update-status', headers: {
    host: '127.0.0.1:4317', origin: 'http://127.0.0.1:4317', 'sec-fetch-site': 'same-origin', 'content-length': '0', 'content-type': 'application/json', accept: 'application/json' } };
  const response: { statusCode: number; body: string; setHeader: (n: string, v: string) => void; end: (b: string) => void } = {
    statusCode: 0, body: '', setHeader: () => {}, end: (b: string) => { response.body = b; } };
  await middleware(request, response, () => { throw new Error('Unexpected pass-through'); });
  return { status: response.statusCode, body: JSON.parse(response.body) as Record<string, unknown> };
}

describe('joined build.json artifacts through the readers (floor 15)', () => {
  it('retained artifacts are the ones the hosted build emitted', () => {
    expect(JSON.parse(read('git-sha.json'))).toEqual({ app: JOINED, release: 15 });
    const noSha = JSON.parse(read('no-sha.json')) as { app: string; release: number };
    expect(noSha.release).toBe(15);
    expect(noSha.app).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    console.log('SHA256 git-sha.json', sha256(read('git-sha.json')), 'no-sha.json', sha256(read('no-sha.json')));
  });

  it('local reader accepts the SHA build against the served R15 manifest and a floor-15 manifest', async () => {
    for (const manifest of [servedR15, floor15]) {
      const result = await localStatus(read('git-sha.json'), manifest);
      expect(result.status).toBe(200);
      expect(result.body).toMatchObject({ release: 15, servedApp: JOINED, servedRelease: 15, behind: false });
      console.log('LOCAL SHA build ->', JSON.stringify(result.body).slice(0, 300));
    }
  });

  it('local reader refuses the SHA-less build', async () => {
    const result = await localStatus(read('no-sha.json'), servedR15);
    expect(result.status).toBe(503);
    expect(result.body).toEqual({ error: 'local_update_status_unavailable', stage: 'served_manifest_validation' });
    console.log('LOCAL SHA-less build ->', result.status, JSON.stringify(result.body));
  });

  it('hosted reader returns the SHA build exactly and reports what it does for the SHA-less build', async () => {
    const asFetch = (text: string) => async () => new Response(text, { status: 200 });
    expect(await fetchBuildInfo(asFetch(read('git-sha.json')))).toEqual({ app: JOINED, release: 15 });
    const hostedNoSha = await fetchBuildInfo(asFetch(read('no-sha.json')));
    console.log('HOSTED SHA-less build ->', JSON.stringify(hostedNoSha));
    expect(hostedNoSha).toEqual(JSON.parse(read('no-sha.json')));
  });
});
