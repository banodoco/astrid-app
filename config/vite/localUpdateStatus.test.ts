import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLocalUpdateStatusPlugin, localUpdateBehind, validLocalStatusRequest } from './localUpdateStatus.ts';
import renderedManifest from '../../src/shared/lib/updates/__fixtures__/rendered-install-manifest.json';

const tempDirs: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('local update status endpoint boundary', () => {
  it('accepts only an empty same-origin request to its exact loopback endpoint', () => {
    const valid = (...overrides: Parameters<typeof validLocalStatusRequest>) => validLocalStatusRequest(...overrides);
    const base = ['POST', '/__astrid/local-update-status', '127.0.0.1:4317', 'http://127.0.0.1:4317', 'same-origin', '0', undefined, 'application/json', 'application/json', 4317] as const;
    expect(valid(...base)).toBe(true);
    expect(valid('GET', ...base.slice(1))).toBe(false);
    expect(valid('POST', '/__astrid/local-update-status?x=1', ...base.slice(2))).toBe(false);
    expect(valid('POST', base[1], base[2], 'https://127.0.0.1:4317', ...base.slice(4))).toBe(false);
    expect(valid('POST', base[1], base[2], 'http://127.0.0.1:4318', ...base.slice(4))).toBe(false);
    expect(valid('POST', base[1], 'example.test:4317', 'http://example.test:4317', ...base.slice(4))).toBe(false);
    expect(valid('POST', base[1], 'user@127.0.0.1:4317', base[3], ...base.slice(4))).toBe(false);
    expect(valid('POST', base[1], base[2], base[3], 'cross-site', ...base.slice(5))).toBe(false);
    expect(valid('POST', base[1], base[2], base[3], base[4], '1', ...base.slice(6))).toBe(false);
    expect(valid('POST', base[1], base[2], base[3], base[4], base[5], 'chunked', ...base.slice(7))).toBe(false);
    expect(valid('POST', base[1], base[2], base[3], base[4], base[5], undefined, 'text/plain', base[8], base[9])).toBe(false);
  });

  it('reports behind from the backend release alone', () => {
    expect(localUpdateBehind(5, 4, true)).toBe(true);
    expect(localUpdateBehind(4, 4, true)).toBe(false);
    expect(localUpdateBehind(3, 4, false)).toBe(false);
    expect(localUpdateBehind(3, 4, true)).toBe(false);
  });

  it('judges behind by release numbers alone, never by App Git ancestry', () => {
    // Behind: installed release lower than the available release, whatever Git says.
    expect(localUpdateBehind(5, 3, true)).toBe(true);
    expect(localUpdateBehind(5, 3, false)).toBe(true);
    // Equal releases are current even when App Git history is behind: not behind.
    expect(localUpdateBehind(4, 4, false)).toBe(false);
    expect(localUpdateBehind(4, 4, true)).toBe(false);
    // Ahead: installed release higher than available is never behind (no downgrade offer).
    expect(localUpdateBehind(4, 5, false)).toBe(false);
    expect(localUpdateBehind(4, 5, true)).toBe(false);
    // Unknown either side is never behind: the caller offers diagnosis, not an update.
    expect(localUpdateBehind(undefined, 3, false)).toBe(false);
    expect(localUpdateBehind(5, undefined, false)).toBe(false);
    expect(localUpdateBehind(undefined, undefined, false)).toBe(false);
    expect(localUpdateBehind(Number.NaN, 3, false)).toBe(false);
    expect(localUpdateBehind(5, Number.NaN, false)).toBe(false);
    expect(localUpdateBehind(-1, 3, false)).toBe(false);
    expect(localUpdateBehind(5, -1, false)).toBe(false);
    expect(localUpdateBehind(1.5, 3, false)).toBe(false);
    expect(localUpdateBehind(5, 1.5, false)).toBe(false);
  });

  it('does not call an equal or ahead local install behind when the served App is not an ancestor', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'astrid-local-update-direction-'));
    tempDirs.push(dir);
    const checkout = path.join(dir, 'checkout');
    await mkdir(checkout);
    execFileSync('git', ['init', '-q', '-b', 'main', checkout]);
    execFileSync('git', ['-C', checkout, 'config', 'user.name', 'Update test']);
    execFileSync('git', ['-C', checkout, 'config', 'user.email', 'update-test@example.test']);
    await writeFile(path.join(checkout, 'tracked.txt'), 'local checkout');
    execFileSync('git', ['-C', checkout, 'add', 'tracked.txt']);
    execFileSync('git', ['-C', checkout, 'commit', '-qm', 'fixture']);
    const localHead = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const manifestPath = path.join(dir, 'install-manifest.json');
    const originalFlag = process.env.ASTRID_LOCAL_UPDATE_STATUS;
    process.env.ASTRID_LOCAL_UPDATE_STATUS = '1';
    const plugin = createLocalUpdateStatusPlugin({ manifestPath });
    let middleware!: (request: unknown, response: unknown, next: () => void) => Promise<void>;
    const server = { config: { root: checkout, server: { port: 4317 } }, middlewares: { use: (handler: typeof middleware) => { middleware = handler; } } };
    plugin.configureServer?.(server as never);
    const request = { method: 'POST', url: '/__astrid/local-update-status', headers: {
      host: '127.0.0.1:4317', origin: 'http://127.0.0.1:4317', 'sec-fetch-site': 'same-origin', 'content-length': '0', 'content-type': 'application/json', accept: 'application/json',
    } };
    const run = async () => {
      const headers: Record<string, string> = {};
      const response = { statusCode: 0, setHeader: (name: string, value: string) => { headers[name.toLowerCase()] = value; }, end: (body: string) => { (response as { body?: string }).body = body; }, body: '' };
      await middleware(request, response, () => { throw new Error('Unexpected middleware pass-through'); });
      return { response, headers, body: JSON.parse(response.body) as Record<string, unknown> };
    };
    // A served App outside this checkout's ancestry: Git history alone must not say "behind".
    const notAncestor = '0000000000000000000000000000000000000000';
    const serve = (servedRelease: number, servedApp: string) => vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url === 'https://astrid.haus/build.json') return new Response(JSON.stringify({ app: servedApp, release: servedRelease }), { status: 200 });
      if (url === 'https://astrid.haus/install-manifest.json') return new Response(JSON.stringify({ release: servedRelease }), { status: 200 });
      throw new Error(`Unexpected fetch ${url}`);
    }));
    try {
      // Equal releases, served App not an ancestor: current, not behind.
      await writeFile(manifestPath, JSON.stringify({ release: 5 }));
      serve(5, notAncestor);
      const equal = await run();
      expect(equal.response.statusCode).toBe(200);
      expect(equal.body).toMatchObject({ release: 5, servedRelease: 5, behind: false });

      // Ahead of the available release: never behind (no update or downgrade offer).
      await writeFile(manifestPath, JSON.stringify({ release: 6 }));
      serve(5, notAncestor);
      const ahead = await run();
      expect(ahead.response.statusCode).toBe(200);
      expect(ahead.body).toMatchObject({ release: 6, servedRelease: 5, behind: false });

      // Behind by release number: behind, whatever Git says.
      await writeFile(manifestPath, JSON.stringify({ release: 3 }));
      serve(5, localHead);
      const behind = await run();
      expect(behind.response.statusCode).toBe(200);
      expect(behind.body).toMatchObject({ release: 3, servedRelease: 5, behind: true });

      // Unknown installed release: diagnosis (503), never a behind claim or an update offer.
      await writeFile(manifestPath, JSON.stringify({ release: 'oops' }));
      serve(5, notAncestor);
      const unknownLocal = await run();
      expect(unknownLocal.response.statusCode).toBe(503);
      expect(unknownLocal.body).toMatchObject({ error: 'local_update_status_unavailable' });
      expect(unknownLocal.body).not.toHaveProperty('behind');
    } finally {
      if (originalFlag === undefined) delete process.env.ASTRID_LOCAL_UPDATE_STATUS;
      else process.env.ASTRID_LOCAL_UPDATE_STATUS = originalFlag;
    }
  });

  it('reads required update from the served manifest and release from the local manifest', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'astrid-local-update-'));
    tempDirs.push(dir);
    const checkout = path.join(dir, 'checkout');
    await mkdir(checkout);
    execFileSync('git', ['init', '-q', '-b', 'main', checkout]);
    execFileSync('git', ['-C', checkout, 'config', 'user.name', 'Update test']);
    execFileSync('git', ['-C', checkout, 'config', 'user.email', 'update-test@example.test']);
    await writeFile(path.join(checkout, 'tracked.txt'), 'local checkout');
    execFileSync('git', ['-C', checkout, 'add', 'tracked.txt']);
    execFileSync('git', ['-C', checkout, 'commit', '-qm', 'fixture']);
    const localHead = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const manifestPath = path.join(dir, 'install-manifest.json');
    await writeFile(manifestPath, JSON.stringify({ release: 3 }));
    const originalFlag = process.env.ASTRID_LOCAL_UPDATE_STATUS;
    process.env.ASTRID_LOCAL_UPDATE_STATUS = '1';
    const plugin = createLocalUpdateStatusPlugin({ manifestPath });
    let middleware!: (request: unknown, response: unknown, next: () => void) => Promise<void>;
    const server = { config: { root: checkout, server: { port: 4317 } }, middlewares: { use: (handler: typeof middleware) => { middleware = handler; } } };
    plugin.configureServer?.(server as never);
    const request = { method: 'POST', url: '/__astrid/local-update-status', headers: {
      host: '127.0.0.1:4317', origin: 'http://127.0.0.1:4317', 'sec-fetch-site': 'same-origin', 'content-length': '0', 'content-type': 'application/json', accept: 'application/json',
    } };
    const run = async () => {
      const headers: Record<string, string> = {};
      const response = { statusCode: 0, setHeader: (name: string, value: string) => { headers[name.toLowerCase()] = value; }, end: (body: string) => { (response as { body?: string }).body = body; }, body: '' };
      await middleware(request, response, () => { throw new Error('Unexpected middleware pass-through'); });
      return { response, headers, body: JSON.parse(response.body) as Record<string, unknown> };
    };
    try {
      const servedFetch = (app: string) => vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url === 'https://astrid.haus/build.json') return new Response(JSON.stringify({ app, release: 5 }), { status: 200 });
        if (url === 'https://astrid.haus/install-manifest.json') return new Response(JSON.stringify({ release: 5, required: { release: 5, reason: 'Security fix' } }), { status: 200 });
        throw new Error(`Unexpected fetch ${url}`);
      });
      vi.stubGlobal('fetch', servedFetch(localHead));
      const ancestor = await run();
      expect(ancestor.response.statusCode).toBe(200);
      expect(ancestor.body).toMatchObject({ app: localHead, release: 3, servedApp: localHead, servedRelease: 5, behind: true, requiredRelease: 5, requiredReason: 'Security fix' });
      vi.stubGlobal('fetch', servedFetch('0000000000000000000000000000000000000000'));
      const notAncestor = await run();
      expect(notAncestor.body).toMatchObject({ behind: true, requiredRelease: 5 });
      expect(notAncestor.body).not.toHaveProperty('versions');

      await writeFile(manifestPath, JSON.stringify({ release: 15 }));
      vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url === 'https://astrid.haus/build.json') return new Response(JSON.stringify({ app: localHead, release: renderedManifest.release }));
        if (url === 'https://astrid.haus/install-manifest.json') return new Response(JSON.stringify(renderedManifest));
        throw new Error(`Unexpected fetch ${url}`);
      }));
      const rendered = await run();
      expect(rendered.response.statusCode).toBe(200);
      expect(rendered.body).toMatchObject({
        release: 15, servedRelease: 16, behind: true, version: '0.1.0', versions: renderedManifest.versions,
        requiredRelease: renderedManifest.required.release, requiredReason: renderedManifest.required.reason,
      });
      // These parsed shapes are asserted against actual render output in Dev's test_required.
      const { required: d3, ...noFloor } = renderedManifest;
      const zero = { release: 0, reason: 'No floor yet' };
      const readManifest = async (manifest: object) => {
        vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
          const url = String(input);
          if (url === 'https://astrid.haus/build.json') return new Response(JSON.stringify({ app: localHead, release: 16 }));
          if (url === 'https://astrid.haus/install-manifest.json') return new Response(JSON.stringify(manifest));
          throw new Error(`Unexpected fetch ${url}`);
        }));
        return run();
      };
      for (const required of [undefined, zero, d3]) {
        const status = await readManifest(required === undefined ? noFloor : { ...noFloor, required });
        expect(status.response.statusCode).toBe(200);
        expect(status.body.requiredRelease).toBe(required?.release);
        expect(status.body.requiredReason).toBe(required?.reason);
        expect(status.body.versions).toEqual(renderedManifest.versions);
        expect(status.body).toMatchObject({ release: 15, servedRelease: 16, behind: true, version: '0.1.0' });
        if (required === undefined) {
          expect(status.body).not.toHaveProperty('requiredRelease');
          expect(status.body).not.toHaveProperty('requiredReason');
        }
      }
      for (const required of [null, [], 0, {}, { release: -1, reason: 'fix' },
        { release: 17, reason: 'fix' }, { release: '15', reason: 'fix' },
        { release: true, reason: 'fix' }, { release: 15 },
        { release: 15, reason: '' }, { release: 15, reason: '  ' }]) {
        const status = await readManifest({ ...noFloor, required });
        expect(status.response.statusCode).toBe(503);
        expect(status.body).toEqual({ error: 'local_update_status_unavailable', stage: 'served_manifest_validation' });
      }
    } finally {
      if (originalFlag === undefined) delete process.env.ASTRID_LOCAL_UPDATE_STATUS;
      else process.env.ASTRID_LOCAL_UPDATE_STATUS = originalFlag;
    }
  });

  it('parses both manifests through the typed install-manifest schema', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'astrid-local-update-schema-'));
    tempDirs.push(dir);
    const checkout = path.join(dir, 'checkout');
    await mkdir(checkout);
    execFileSync('git', ['init', '-q', '-b', 'main', checkout]);
    execFileSync('git', ['-C', checkout, 'config', 'user.name', 'Update test']);
    execFileSync('git', ['-C', checkout, 'config', 'user.email', 'update-test@example.test']);
    await writeFile(path.join(checkout, 'tracked.txt'), 'local checkout');
    execFileSync('git', ['-C', checkout, 'add', 'tracked.txt']);
    execFileSync('git', ['-C', checkout, 'commit', '-qm', 'fixture']);
    const localHead = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const manifestPath = path.join(dir, 'install-manifest.json');
    const originalFlag = process.env.ASTRID_LOCAL_UPDATE_STATUS;
    process.env.ASTRID_LOCAL_UPDATE_STATUS = '1';
    const plugin = createLocalUpdateStatusPlugin({ manifestPath });
    let middleware!: (request: unknown, response: unknown, next: () => void) => Promise<void>;
    const server = { config: { root: checkout, server: { port: 4317 } }, middlewares: { use: (handler: typeof middleware) => { middleware = handler; } } };
    plugin.configureServer?.(server as never);
    const request = { method: 'POST', url: '/__astrid/local-update-status', headers: {
      host: '127.0.0.1:4317', origin: 'http://127.0.0.1:4317', 'sec-fetch-site': 'same-origin', 'content-length': '0', 'content-type': 'application/json', accept: 'application/json',
    } };
    const run = async () => {
      const headers: Record<string, string> = {};
      let raw = '';
      const response = { statusCode: 0, setHeader: (name: string, value: string) => { headers[name.toLowerCase()] = value; }, end: (body: string) => { raw = body; } };
      await middleware(request, response, () => { throw new Error('Unexpected middleware pass-through'); });
      return { response, headers, body: JSON.parse(raw) as Record<string, unknown> };
    };
    const serve = (manifest: object) => vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url === 'https://astrid.haus/build.json') return new Response(JSON.stringify({ app: localHead, release: 5 }), { status: 200 });
      if (url === 'https://astrid.haus/install-manifest.json') return new Response(JSON.stringify(manifest), { status: 200 });
      throw new Error(`Unexpected fetch ${url}`);
    }));
    try {
      await writeFile(manifestPath, JSON.stringify({ release: 3 }));
      // The served manifest's version metadata is the schema's to validate: a bad label is refused, never filtered out.
      for (const served of [{ release: 5, version: 'v5' }, { release: 5, versions: { '5': 'not a version' } },
        { release: 5, versions: { five: '0.0.5' } }, { release: 5, app: { sha: 'short' } }]) {
        serve(served);
        const status = await run();
        expect(status.response.statusCode).toBe(503);
        expect(status.body).toEqual({ error: 'local_update_status_unavailable', stage: 'served_manifest_validation' });
      }
      // A valid served manifest answers with the version metadata the schema parsed, whatever shape `app` takes.
      for (const app of [{ sha: localHead }, localHead]) {
        serve({ release: 5, app, version: '0.0.5', versions: { '5': '0.0.5' } });
        const served = await run();
        expect(served.response.statusCode).toBe(200);
        expect(served.body).toMatchObject({ release: 3, servedRelease: 5, behind: true, version: '0.0.5', versions: { '5': '0.0.5' } });
      }
      // The local install manifest goes through the same schema: an invalid field is a diagnostic, not a silent release read.
      serve({ release: 5 });
      for (const local of [{ release: 3, version: 'v3' }, { release: 3, versions: { '3': 'nope' } }, { release: 3, agent: { sha: 'short' } }]) {
        await writeFile(manifestPath, JSON.stringify(local));
        const status = await run();
        expect(status.response.statusCode).toBe(503);
        expect(status.body).toMatchObject({ error: 'local_update_status_unavailable' });
        expect(status.body).not.toHaveProperty('behind');
      }
      // A valid local manifest still answers, its release read through the same schema.
      await writeFile(manifestPath, JSON.stringify({ release: 3, version: '0.0.3', versions: { '3': '0.0.3' } }));
      const local = await run();
      expect(local.response.statusCode).toBe(200);
      expect(local.body).toMatchObject({ release: 3, servedRelease: 5, behind: true });
    } finally {
      if (originalFlag === undefined) delete process.env.ASTRID_LOCAL_UPDATE_STATUS;
      else process.env.ASTRID_LOCAL_UPDATE_STATUS = originalFlag;
    }
  });

  it('answers the status under vite preview with the same request checks, never 501', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'astrid-local-update-preview-'));
    tempDirs.push(dir);
    const checkout = path.join(dir, 'checkout');
    await mkdir(checkout);
    execFileSync('git', ['init', '-q', '-b', 'main', checkout]);
    execFileSync('git', ['-C', checkout, 'config', 'user.name', 'Update test']);
    execFileSync('git', ['-C', checkout, 'config', 'user.email', 'update-test@example.test']);
    await writeFile(path.join(checkout, 'tracked.txt'), 'local checkout');
    execFileSync('git', ['-C', checkout, 'add', 'tracked.txt']);
    execFileSync('git', ['-C', checkout, 'commit', '-qm', 'fixture']);
    const localHead = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const manifestPath = path.join(dir, 'install-manifest.json');
    await writeFile(manifestPath, JSON.stringify({ release: 3 }));
    const originalFlag = process.env.ASTRID_LOCAL_UPDATE_STATUS;
    process.env.ASTRID_LOCAL_UPDATE_STATUS = '1';
    const plugin = createLocalUpdateStatusPlugin({ manifestPath });
    let middleware!: (request: unknown, response: unknown, next: () => void) => Promise<void>;
    // A preview server exposes its own resolved preview port; the status must check the Host against it.
    const server = { config: { root: checkout, server: { port: 5173 }, preview: { port: 4317 } }, middlewares: { use: (handler: typeof middleware) => { middleware = handler; } } };
    plugin.configurePreviewServer?.(server as never);
    const request = (overrides: Record<string, string> = {}) => ({ method: 'POST', url: '/__astrid/local-update-status', headers: {
      host: '127.0.0.1:4317', origin: 'http://127.0.0.1:4317', 'sec-fetch-site': 'same-origin', 'content-length': '0', 'content-type': 'application/json', accept: 'application/json', ...overrides,
    } });
    const run = async (req: ReturnType<typeof request>) => {
      const headers: Record<string, string | number> = {};
      const response = { statusCode: 0, setHeader: (name: string, value: string | number) => { headers[name.toLowerCase()] = value; }, end: (body: string) => { (response as { body?: string }).body = body; }, body: '' };
      await middleware(req, response, () => { throw new Error('Unexpected middleware pass-through'); });
      return { response, headers, body: response.body };
    };
    try {
      vi.stubGlobal('fetch', vi.fn(async (input: unknown) => new Response(JSON.stringify(
        String(input) === 'https://astrid.haus/build.json'
          ? { app: localHead, release: 5 }
          : { release: 5, required: { release: 5, reason: 'Security fix' } },
      ), { status: 200 })));
      const status = await run(request());
      expect(status.response.statusCode).not.toBe(501);
      expect(status.response.statusCode).toBe(200);
      expect(status.headers).toMatchObject({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      expect(JSON.parse(status.body)).toEqual({ app: localHead, release: 3, requiredRelease: 5, requiredReason: 'Security fix', servedApp: localHead, servedRelease: 5, behind: true, self_update: false, reason: 'source' });

      const crossOrigin = await run(request({ origin: 'http://evil.test' }));
      expect(crossOrigin.response.statusCode).toBe(403);
      expect(crossOrigin.body).toBe(JSON.stringify({ error: 'request_refused' }));
      const wrongPort = await run(request({ host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173' }));
      expect(wrongPort.response.statusCode).toBe(403);
    } finally {
      if (originalFlag === undefined) delete process.env.ASTRID_LOCAL_UPDATE_STATUS;
      else process.env.ASTRID_LOCAL_UPDATE_STATUS = originalFlag;
    }
  });

  it('degrades safely with a stable diagnostic stage for each status lookup failure', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'astrid-local-update-failure-'));
    tempDirs.push(dir);
    const checkout = path.join(dir, 'not-a-git-checkout');
    await mkdir(checkout);
    const manifestPath = path.join(dir, 'install-manifest.json');
    await writeFile(manifestPath, JSON.stringify({ release: 3 }));
    const originalFlag = process.env.ASTRID_LOCAL_UPDATE_STATUS;
    process.env.ASTRID_LOCAL_UPDATE_STATUS = '1';
    const plugin = createLocalUpdateStatusPlugin({ manifestPath });
    let middleware!: (request: unknown, response: unknown, next: () => void) => Promise<void>;
    const server = { config: { root: checkout, server: { port: 4317 } }, middlewares: { use: (handler: typeof middleware) => { middleware = handler; } } };
    plugin.configureServer?.(server as never);
    const request = { method: 'POST', url: '/__astrid/local-update-status', headers: {
      host: '127.0.0.1:4317', origin: 'http://127.0.0.1:4317', 'sec-fetch-site': 'same-origin', 'content-length': '0', 'content-type': 'application/json', accept: 'application/json',
    } };
    const run = async () => {
      const headers: Record<string, string | number> = {};
      const response = { statusCode: 0, setHeader: (name: string, value: string | number) => { headers[name.toLowerCase()] = value; }, end: (body: string) => { (response as { body?: string }).body = body; }, body: '' };
      await middleware(request, response, () => { throw new Error('Unexpected middleware pass-through'); });
      return { response, headers, rawBody: response.body, body: JSON.parse(response.body) as Record<string, unknown> };
    };
    const unavailable = (stage: string) => expect.objectContaining({
      response: expect.objectContaining({ statusCode: 503 }),
      headers: expect.objectContaining({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }),
      body: { error: 'local_update_status_unavailable', stage },
    });
    try {
      vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline token=very-secret-token'); }));
      const offline = await run();
      expect(offline).toEqual(unavailable('upstream_fetch'));
      expect(offline.rawBody).not.toContain('very-secret-token');

      vi.stubGlobal('fetch', vi.fn(async (input: unknown) => new Response(JSON.stringify(
        String(input) === 'https://astrid.haus/build.json'
          ? { app: '0000000000000000000000000000000000000000', release: 3 }
          : { release: 2, required: { release: 'credential-path-token', reason: 'invalid' } },
      ), { status: 200 })));
      const invalidServedManifest = await run();
      expect(invalidServedManifest).toEqual(unavailable('served_manifest_validation'));
      expect(invalidServedManifest.rawBody).not.toContain('credential-path-token');

      vi.stubGlobal('fetch', vi.fn(async (input: unknown) => new Response(JSON.stringify(
        String(input) === 'https://astrid.haus/build.json'
          ? { app: '0000000000000000000000000000000000000000', release: 3 }
          : { release: 3 },
      ), { status: 200 })));
      const localGit = await run();
      expect(localGit).toEqual(unavailable('local_git_ancestry_lookup'));
      expect(localGit.rawBody).not.toContain(checkout);
    } finally {
      if (originalFlag === undefined) delete process.env.ASTRID_LOCAL_UPDATE_STATUS;
      else process.env.ASTRID_LOCAL_UPDATE_STATUS = originalFlag;
    }
  });

});
