// @vitest-environment node
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  IMMUTABLE_OBJECT_CACHE_CONTROL, isImmutableObjectRead, objectCacheControl,
} from '../../../config/vite/objectCachePolicy.mjs';
import { createRuntimeProxyServer } from '../../../scripts/runtime-discovery-proxy.mjs';

const DIGEST = 'a'.repeat(64);
const OBJECT = `/v1/objects/sha256:${DIGEST}`;

describe('object cache policy', () => {
  it('makes only GET/HEAD of a digest-addressed object immutable and private', () => {
    expect(IMMUTABLE_OBJECT_CACHE_CONTROL).toBe('private, max-age=31536000, immutable');
    for (const path of [OBJECT, `/v1/objects/sha256%3A${DIGEST}`, `/v1/objects/${DIGEST}`, `/api/runtime${OBJECT}`, `${OBJECT}?x=1`]) {
      expect(isImmutableObjectRead('GET', path), path).toBe(true);
      expect(isImmutableObjectRead('HEAD', path), path).toBe(true);
    }
  });

  it.each([
    ['POST', OBJECT],
    ['PUT', OBJECT],
    ['GET', '/v1/objects/card'],
    ['GET', `/v1/objects/sha256:${'a'.repeat(63)}`],
    ['GET', `${OBJECT}/location`],
    ['GET', `/v1/projects/p/objects/sha256:${DIGEST}/location`],
    ['GET', '/v1/projects'],
    ['GET', '/v1/projects/p/timelines/t'],
    ['GET', '/v1/tasks/sha256'],
  ])('keeps %s %s no-store', (method, path) => {
    expect(isImmutableObjectRead(method, path)).toBe(false);
  });

  it('caches only successful object responses', () => {
    expect(objectCacheControl('GET', OBJECT, 200)).toBe(IMMUTABLE_OBJECT_CACHE_CONTROL);
    expect(objectCacheControl('GET', OBJECT, 206)).toBe(IMMUTABLE_OBJECT_CACHE_CONTROL);
    expect(objectCacheControl('GET', OBJECT, 304)).toBe(IMMUTABLE_OBJECT_CACHE_CONTROL);
    for (const status of [404, 416, 500, 502, 503, 504]) expect(objectCacheControl('GET', OBJECT, status)).toBeUndefined();
  });
});

describe('dev runtime discovery proxy', () => {
  const cleanup: Array<() => Promise<void>> = [];
  afterEach(async () => { await Promise.all(cleanup.splice(0).map((fn) => fn())); });

  const listen = (server: Server) => new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as { port: number }).port)));
  const close = (server: Server) => async () => { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); };

  async function venue(handler: Parameters<typeof createServer>[1], timeouts: { connectTimeoutMs?: number; idleTimeoutMs?: number; stallTimeoutMs?: number } = {}) {
    return (await venueParts(handler, timeouts)).get;
  }

  async function venueParts(handler: Parameters<typeof createServer>[1], timeouts: { connectTimeoutMs?: number; idleTimeoutMs?: number; stallTimeoutMs?: number } = {}) {
    const runtime = createServer(handler);
    const runtimePort = await listen(runtime);
    cleanup.push(close(runtime));
    const directory = await mkdtemp(join(tmpdir(), 'runtime-proxy-test-'));
    cleanup.push(() => rm(directory, { recursive: true, force: true }));
    await writeFile(join(directory, 'token'), 'local-token');
    await writeFile(join(directory, 'discovery.json'), JSON.stringify({ endpoint: `http://127.0.0.1:${runtimePort}`, credential_file: join(directory, 'token') }));
    const proxy = createRuntimeProxyServer({ discoveryPath: join(directory, 'discovery.json'), ...timeouts });
    const port = await listen(proxy);
    cleanup.push(close(proxy));
    const get = (path: string, method = 'GET', headers: Record<string, string> = {}) => new Promise<{ status: number; headers: IncomingHttpHeaders; body: string; error?: Error }>((resolve) => {
      const call = request({ hostname: '127.0.0.1', port, path, method, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        const finish = (error?: Error) => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks).toString(), error });
        res.on('end', () => finish());
        res.on('error', finish);
        res.on('aborted', () => finish(new Error('aborted')));
      });
      call.end();
    });
    return { get, port };
  }

  // Mirrors the Runtime: always no-store, strong digest ETag, byte ranges.
  const runtimeObject: Parameters<typeof createServer>[1] = (req, res) => {
    const bytes = Buffer.from('0123456789');
    const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range ?? ''));
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Number(range[2]) : bytes.length - 1;
    const base = { 'Cache-Control': 'no-store', 'Content-Type': 'audio/mpeg', ETag: `"sha256:${DIGEST}"`, 'Accept-Ranges': 'bytes' };
    if (req.url?.startsWith('/v1/objects/')) {
      res.writeHead(range ? 206 : 200, { ...base, ...(range ? { 'Content-Range': `bytes ${start}-${end}/${bytes.length}` } : {}) });
      res.end(req.method === 'HEAD' ? undefined : bytes.subarray(start, end + 1));
    } else {
      res.writeHead(200, { ...base, 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    }
  };

  it('serves a digest object as cacheable with range support, and keeps API JSON no-store', async () => {
    const get = await venue(runtimeObject);
    const full = await get(OBJECT);
    expect(full).toMatchObject({ status: 200, body: '0123456789' });
    expect(full.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect(full.headers['accept-ranges']).toBe('bytes');
    expect(full.headers.etag).toBe(`"sha256:${DIGEST}"`);

    const part = await get(OBJECT, 'GET', { Range: 'bytes=2-4' });
    expect(part).toMatchObject({ status: 206, body: '234' });
    expect(part.headers['content-range']).toBe('bytes 2-4/10');
    expect(part.headers['cache-control']).toBe('private, max-age=31536000, immutable');

    expect((await get(OBJECT, 'HEAD')).headers['cache-control']).toBe('private, max-age=31536000, immutable');

    for (const path of ['/v1/projects', '/v1/objects/card', `/v1/projects/p/objects/sha256:${DIGEST}/location`]) {
      const other = await get(path);
      expect(other.headers['cache-control'], path).toBe('no-store');
    }
  });

  it('logs one upstream error line without the query string when the Runtime drops the socket', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    cleanup.push(async () => { errorSpy.mockRestore(); });
    const get = await venue((req) => { req.socket.destroy(); });
    const reply = await get('/v1/projects/p?token=secret');
    expect(reply.status).toBe(503);
    const lines = errorSpy.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith('runtime proxy upstream error'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^runtime proxy upstream error \d{4}-\d{2}-\d{2}T\S+ GET \/v1\/projects\/p code=ECONNRESET message=socket hang up reusedSocket=(true|false) elapsedMs=\d+ inFlight=1$/);
    expect(lines[0]).not.toContain('token');
    expect(lines[0]).not.toContain('secret');
  });

  it('does not cache a failed object read', async () => {
    const get = await venue((_req, res) => { res.writeHead(404, { 'Cache-Control': 'no-store' }); res.end('{}'); });
    expect((await get(OBJECT)).headers['cache-control']).toBe('no-store');
  });

  it('lets a slow but steadily streaming response run past the idle window', async () => {
    const get = await venue((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      let sent = 0;
      const tick = setInterval(() => {
        res.write('x');
        if (++sent === 8) { clearInterval(tick); res.end(); }
      }, 60);
      res.on('close', () => clearInterval(tick));
    }, { idleTimeoutMs: 200 });
    // 8 chunks x 60ms = ~480ms of wall clock, well past the 200ms idle window.
    expect(await get(OBJECT)).toMatchObject({ status: 200, body: 'xxxxxxxx' });
  });

  it('times out an upstream that goes silent before responding with 504, not 503', async () => {
    const get = await venue(() => { /* never answers */ }, { idleTimeoutMs: 150 });
    expect(await get(OBJECT)).toMatchObject({ status: 504 });
  });

  it('cuts a stream that stalls after it started', async () => {
    const get = await venue((_req, res) => { res.writeHead(200); res.write('x'); }, { idleTimeoutMs: 150 });
    const result = await get(OBJECT);
    expect(result.body).toBe('x');
    expect(result.error).toBeDefined();
  });

  // A large body floods the loopback buffers, so a paused reader backpressures the proxy,
  // which in turn pauses the upstream response: the upstream socket then goes silent.
  const LARGE_OBJECT_BYTES = 64 * 1024 * 1024;
  function largeObjectRuntime(events?: { closedAt: number }): Parameters<typeof createServer>[1] {
    return (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(LARGE_OBJECT_BYTES) });
      const chunk = Buffer.alloc(64 * 1024, 0x78);
      let offset = 0;
      let closed = false;
      res.on('close', () => { closed = true; if (events) events.closedAt = Date.now(); });
      const pump = () => {
        while (offset < LARGE_OBJECT_BYTES && !closed) {
          const slice = chunk.subarray(0, Math.min(chunk.length, LARGE_OBJECT_BYTES - offset));
          offset += slice.length;
          if (!res.write(slice)) { res.once('drain', pump); return; }
        }
        if (!closed) res.end();
      };
      pump();
    };
  }

  function pausedObjectRequest(port: number, pauseMs: number | null) {
    let received = 0;
    let ended = false;
    let pausedAt = 0;
    let settled = false;
    let res: import('node:http').IncomingMessage | undefined;
    let resolvePromise: (value: { status: number; received: number; ended: boolean; error?: Error; timedOut: boolean; elapsedMs: number }) => void = () => {};
    const promise = new Promise<{ status: number; received: number; ended: boolean; error?: Error; timedOut: boolean; elapsedMs: number }>((resolve) => { resolvePromise = resolve; });
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      resolvePromise({ status: res?.statusCode ?? 0, received, ended, error, timedOut: false, elapsedMs: pausedAt ? Date.now() - pausedAt : 0 });
    };
    const call = request({ hostname: '127.0.0.1', port, path: OBJECT }, (reply) => {
      res = reply;
      reply.on('data', (chunk: Buffer) => {
        received += chunk.length;
        if (!pausedAt) {
          pausedAt = Date.now();
          reply.pause();
          if (pauseMs !== null) setTimeout(() => reply.resume(), pauseMs);
        }
      });
      reply.on('end', () => { ended = true; finish(); });
      reply.on('error', (error) => finish(error));
      reply.on('aborted', () => finish(new Error('aborted')));
      reply.on('close', () => finish(ended ? undefined : new Error('aborted')));
    });
    const guard = setTimeout(() => {
      if (settled) return;
      settled = true;
      call.destroy();
      resolvePromise({ status: res?.statusCode ?? 0, received, ended, timedOut: true, elapsedMs: pausedAt ? Date.now() - pausedAt : 0 });
    }, 15_000);
    call.on('error', (error) => finish(error));
    call.end();
    return { promise, destroy: () => call.destroy(), getPausedAt: () => pausedAt };
  }

  it('keeps a large object flowing to a downstream reader paused beyond the idle window, within the stall limit', async () => {
    const { port } = await venueParts(largeObjectRuntime(), { idleTimeoutMs: 250, stallTimeoutMs: 30_000 });
    const result = await pausedObjectRequest(port, 1_200).promise;
    expect(result.timedOut).toBe(false);
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(200);
    expect(result.ended).toBe(true);
    expect(result.received).toBe(LARGE_OBJECT_BYTES);
  });

  it('cuts off a downstream reader that never resumes after the stall limit', async () => {
    // A paused client stream withholds its own close events, so the cutoff is observed
    // where it happens: the proxy destroying the upstream connection to the Runtime.
    const events = { closedAt: 0 };
    const { port } = await venueParts(largeObjectRuntime(events), { idleTimeoutMs: 250, stallTimeoutMs: 700 });
    const handle = pausedObjectRequest(port, null);
    const deadline = Date.now() + 10_000;
    while (!events.closedAt && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
    const upstreamClosedAfterPauseMs = events.closedAt && handle.getPausedAt() ? events.closedAt - handle.getPausedAt() : -1;
    handle.destroy();
    const result = await handle.promise;
    expect(events.closedAt).toBeGreaterThan(0);
    // Bounded by the stall limit (700ms from when backpressure stalls the upstream),
    // not by the 250ms idle window and never unbounded.
    expect(upstreamClosedAfterPauseMs).toBeGreaterThanOrEqual(500);
    expect(upstreamClosedAfterPauseMs).toBeLessThan(10_000);
    expect(result.ended).toBe(false);
    expect(result.received).toBeLessThan(LARGE_OBJECT_BYTES);
  });

  it('exports a downstream stall limit longer than the idle timeout', async () => {
    const proxyModule = await import('../../../scripts/runtime-discovery-proxy.mjs');
    expect(proxyModule.STALL_TIMEOUT_MS).toBeGreaterThan(proxyModule.IDLE_TIMEOUT_MS);
    expect(proxyModule.STALL_TIMEOUT_MS).toBeGreaterThanOrEqual(5 * 60_000);
  });

  it('answers 503 when the Runtime is unreachable', async () => {
    const dead = createServer();
    const deadPort = await listen(dead);
    await close(dead)();
    const directory = await mkdtemp(join(tmpdir(), 'runtime-proxy-test-'));
    cleanup.push(() => rm(directory, { recursive: true, force: true }));
    await writeFile(join(directory, 'token'), 't');
    await writeFile(join(directory, 'discovery.json'), JSON.stringify({ endpoint: `http://127.0.0.1:${deadPort}`, credential_file: join(directory, 'token') }));
    const proxy = createRuntimeProxyServer({ discoveryPath: join(directory, 'discovery.json') });
    const port = await listen(proxy);
    cleanup.push(close(proxy));
    const status = await new Promise<number>((resolve) => request({ hostname: '127.0.0.1', port, path: '/v1/health' }, (res) => { res.resume(); resolve(res.statusCode!); }).end());
    expect(status).toBe(503);
  });
});
