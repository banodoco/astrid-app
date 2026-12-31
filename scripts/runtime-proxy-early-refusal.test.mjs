import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer as createRawServer } from 'node:net';
import { createServer, request } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OPERATION_PREFIX as O, createRuntimeProxyServer } from './runtime-discovery-proxy.mjs';
import {
  createRuntimeOperationAdmissionPlugin, createRuntimeOperationProxyOptions, createWorkspaceRuntimeProxyOptions,
} from '../config/vite/runtimeProxy.ts';

// The Runtime refuses an oversized upload with 413 before reading it, then closes. Whatever
// the browser sees must be that 413, never a failure the proxy made up from the closing socket.
const REFUSAL = JSON.stringify({ code: 'payload_too_large', message: 'upload exceeds the limit' });
const UPLOAD_BYTES = 12 * 1024 * 1024;
const H = 'X-Astrid-Operation-Handle';

const listen = (server, port = 0) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, '127.0.0.1', () => resolve(server.address().port));
});
const close = (server) => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); });

/** A Runtime that answers the first bytes it reads: `refuse` (413, linger, then reset), `drop` (reset, no reply) or `ok`. */
async function runtime(t, behavior) {
  const seen = [];
  const sockets = new Set();
  const server = behavior === 'ok'
    ? createServer(async (req, res) => {
      let size = 0;
      for await (const chunk of req) size += chunk.length;
      seen.push({ path: req.url, size });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    })
    : createRawServer((socket) => {
      sockets.add(socket);
      socket.on('error', () => {});
      socket.once('data', () => {
        if (behavior === 'drop') { socket.destroy(); return; }
        socket.write(`HTTP/1.1 413 Payload Too Large\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(REFUSAL)}\r\nConnection: close\r\n\r\n${REFUSAL}`);
        // Linger so the reply is read, then reset with the rest of the upload unread.
        setTimeout(() => socket.destroy(), 200);
      });
    });
  const port = await listen(server);
  t.after(async () => { for (const socket of sockets) socket.destroy(); await close(server); });
  return { port, seen };
}

function discovery(t, runtimePort) {
  const directory = mkdtempSync(join(tmpdir(), 'early-refusal-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const realm = join(directory, 'realm');
  mkdirSync(realm);
  writeFileSync(join(directory, 'catalog.json'), JSON.stringify({ selected_realm_id: 'realm',
    realms: [{ realm_id: 'realm', source_profile: 'astrid', data_root: realm }] }));
  writeFileSync(join(directory, 'credential.json'), JSON.stringify({ version: 1, scope: 'astrid', actor_id: 'app', token: 'token' }));
  writeFileSync(join(directory, 'discovery.json'), JSON.stringify({ endpoint: `http://127.0.0.1:${runtimePort}`,
    credential_file: join(directory, 'credential.json'), active_realm: 'realm', runtime_instance_id: 'instance', realm_root: realm }));
  return { directory, discoveryPath: join(directory, 'discovery.json') };
}

/** Hop 1: the loopback discovery proxy. Hop 2: the real Vite dev server's proxy options. Both take the same traffic. */
const hops = {
  async discovery(t, runtimePort) {
    const { discoveryPath } = discovery(t, runtimePort);
    const origin = 'http://127.0.0.1:1';
    const proxy = createRuntimeProxyServer({ discoveryPath, allowedOrigin: origin, expectedHost: () => `127.0.0.1:${port}`,
      idleTimeoutMs: 3000, connectTimeoutMs: 1000 });
    const port = await listen(proxy);
    t.after(() => close(proxy));
    return { port, ordinary: '/v1/commit', operationOrigin: origin, operationHost: `127.0.0.1:${port}` };
  },
  async vite(t, runtimePort) {
    const { createServer: createViteServer } = await import('vite');
    const { directory, discoveryPath } = discovery(t, runtimePort);
    const probe = createServer();
    const port = await listen(probe);
    await close(probe);
    const origin = `http://127.0.0.1:${port}`;
    const target = `http://127.0.0.1:${runtimePort}`;
    // The operation route is relayed by the discovery proxy, which is its own hop behind Vite.
    let relayPort;
    const relay = createRuntimeProxyServer({ discoveryPath, allowedOrigin: origin, expectedHost: () => `127.0.0.1:${relayPort}`, idleTimeoutMs: 3000, connectTimeoutMs: 1000 });
    relayPort = await listen(relay);
    t.after(() => close(relay));
    const vite = await createViteServer({ configFile: false, root: directory, cacheDir: join(directory, '.vite'),
      logLevel: 'silent', appType: 'custom', optimizeDeps: { noDiscovery: true, include: [] },
      plugins: [createRuntimeOperationAdmissionPlugin(origin)],
      server: { host: '127.0.0.1', port, strictPort: true, watch: null, hmr: false, proxy: {
        [O]: createRuntimeOperationProxyOptions(`http://127.0.0.1:${relayPort}`),
        '/api/runtime': createWorkspaceRuntimeProxyOptions(target, 'token'),
      } } });
    await vite.listen();
    t.after(() => vite.close());
    return { port, ordinary: '/api/runtime/v1/commit', operationOrigin: origin, operationHost: `127.0.0.1:${port}` };
  },
};

/** Stream `bytes` of body like a browser would; settle on the reply, or on the request failing without one. */
function upload(port, path, { bytes = UPLOAD_BYTES, headers = {} } = {}) {
  return new Promise((resolve) => {
    const chunks = [];
    let status = 0;
    const req = request({ hostname: '127.0.0.1', port, path, method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes, ...headers } }, (res) => {
      status = res.statusCode;
      res.on('data', (chunk) => chunks.push(chunk));
      res.once('end', () => { resolve({ status, body: Buffer.concat(chunks).toString() }); req.destroy(); });
      res.once('error', (error) => resolve({ status, body: '', error }));
      res.once('aborted', () => resolve({ status, body: '', error: new Error('aborted') }));
    });
    req.once('error', (error) => setImmediate(() => resolve({ status, body: '', error })));
    const chunk = Buffer.alloc(64 * 1024);
    let sent = 0;
    const pump = () => {
      while (sent < bytes) {
        sent += chunk.length;
        if (!req.write(chunk)) { req.once('drain', pump); return; }
      }
      req.end();
    };
    pump();
  });
}

for (const [name, makeHop] of Object.entries(hops)) {
  const scenario = (title, run) => test(`${name} hop: ${title}`, { timeout: 30_000 }, run);

  scenario('an upstream 413 sent before the upload is read reaches the browser as 413 with its JSON body', async (t) => {
    const upstream = await runtime(t, 'refuse');
    const hop = await makeHop(t, upstream.port);
    // Repeated: the failure was a race between the reply and the reset that follows it.
    for (let attempt = 0; attempt < 5; attempt++) {
      const result = await upload(hop.port, hop.ordinary);
      assert.equal(result.status, 413, `attempt ${attempt}: ${result.error?.message ?? result.body}`);
      assert.deepEqual(JSON.parse(result.body), JSON.parse(REFUSAL));
    }
  });

  scenario('the same refusal through the operation relay is forwarded, not turned into operation_unavailable', async (t) => {
    const upstream = await runtime(t, 'refuse');
    const hop = await makeHop(t, upstream.port);
    const origin = { Origin: hop.operationOrigin, Host: hop.operationHost };
    const acquired = await new Promise((resolve) => {
      const req = request({ hostname: '127.0.0.1', port: hop.port, path: O, method: 'POST',
        headers: { ...origin, 'Content-Type': 'application/json' } }, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.once('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
      });
      req.end('{}');
    });
    assert.equal(acquired.status, 201, acquired.body);
    // The refusal must also leave the handle usable: a 413 is the caller's error, not a retired operation.
    for (let attempt = 0; attempt < 5; attempt++) {
      const result = await upload(hop.port, `${O}/runtime/v1/commit`, { headers: { ...origin, [H]: JSON.parse(acquired.body).handle } });
      assert.equal(result.status, 413, `attempt ${attempt}: ${result.error?.message ?? result.body}`);
      assert.deepEqual(JSON.parse(result.body), JSON.parse(REFUSAL));
    }
  });

  scenario('a connection dropped with no reply stays an upstream failure and is never reported as 413', async (t) => {
    const upstream = await runtime(t, 'drop');
    const hop = await makeHop(t, upstream.port);
    const result = await upload(hop.port, hop.ordinary);
    assert.notEqual(result.status, 413);
    assert(result.status >= 500 || (result.status === 0 && result.error), `status ${result.status}`);
    assert(!result.body.includes('payload_too_large'));
  });

  scenario('a normal upload still gets its 200', async (t) => {
    const upstream = await runtime(t, 'ok');
    const hop = await makeHop(t, upstream.port);
    const result = await upload(hop.port, hop.ordinary, { bytes: 3 * 1024 * 1024 });
    assert.equal(result.status, 200, result.error?.message);
    assert.deepEqual(JSON.parse(result.body), { ok: true });
    assert.equal(upstream.seen.at(-1).size, 3 * 1024 * 1024);
  });
}
