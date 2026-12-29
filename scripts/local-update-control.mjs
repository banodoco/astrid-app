import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile, unlink, chmod, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
/** The launcher's private receipt, under the checkout's git directory. */
export const LOCAL_UPDATE_RECEIPT = 'astrid-local-update.json';
export async function controlReceiptPath(cwd) {
  const { stdout } = await exec('git', ['rev-parse', '--git-path', LOCAL_UPDATE_RECEIPT], { cwd, encoding: 'utf8' });
  return resolve(cwd, stdout.trim());
}

/** Every editor/Runtime skew the launcher can name, in resolution order. */
export const EDITOR_RUNTIME_SKEW_STATES = Object.freeze([
  'interrupted', 'runtime-ahead-incompatible', 'editor-ahead-incompatible', 'schema-incompatible',
  'runtime-degraded', 'source-backend', 'release-unknown', 'runtime-release-unknown',
  'both-behind', 'editor-behind', 'runtime-behind', 'editor-ahead-runtime-behind',
  'same-release-app-drift', 'both-ahead', 'editor-ahead', 'runtime-ahead', 'current',
]);
const isRelease = (value) => Number.isSafeInteger(value) && value >= 0;
const BACKEND_KINDS = ['installed', 'pinokio', 'source'];
const COMPATIBILITIES = ['compatible', 'degraded', 'incompatible'];

/**
 * Name the one skew between the editor, the Runtime and the served release, and
 * its one transition. Incompatible and degraded skews come first because they
 * decide whether an editor may start at all; otherwise the editor's and the
 * Runtime's positions against the served release decide what an update touches.
 * `appContainsTarget: false` is not skew of its own: it only widens an update to
 * reinstall the App's own build. Every state resolves to a transition.
 */
export function resolveEditorRuntimeSkew({ backendKind = 'source', compatibility = 'compatible',
  editorRelease, runtimeRelease, servedRelease, appContainsTarget, interrupted = false } = {}) {
  if (!BACKEND_KINDS.includes(backendKind)) throw new RangeError(`Unknown backend kind: ${backendKind}`);
  if (!COMPATIBILITIES.includes(compatibility)) throw new RangeError(`Unknown compatibility: ${compatibility}`);
  if (interrupted) {
    return Object.freeze({ state: 'interrupted', transition: 'recover', canStartEditor: false, canUpdate: true, updateApp: false, updateRuntime: false });
  }
  if (compatibility === 'incompatible') {
    const state = !isRelease(editorRelease) || !isRelease(runtimeRelease) ? 'schema-incompatible'
      : runtimeRelease > editorRelease ? 'runtime-ahead-incompatible'
        : editorRelease > runtimeRelease ? 'editor-ahead-incompatible' : 'schema-incompatible';
    if (backendKind === 'pinokio') {
      return Object.freeze({ state, transition: 'pinokio-restart', canStartEditor: false, canUpdate: false, updateApp: false, updateRuntime: false });
    }
    if (backendKind === 'source') {
      return Object.freeze({ state, transition: 'update-checkouts', canStartEditor: false, canUpdate: false, updateApp: false, updateRuntime: false });
    }
    return Object.freeze({ state, transition: 'local-update', canStartEditor: false, canUpdate: true, updateApp: true, updateRuntime: true });
  }
  if (compatibility === 'degraded') {
    return Object.freeze({ state: 'runtime-degraded', transition: backendKind === 'pinokio' ? 'pinokio-restart' : 'restart-launcher',
      canStartEditor: true, canUpdate: false, updateApp: false, updateRuntime: false });
  }
  if (backendKind === 'source') {
    return Object.freeze({ state: 'source-backend', transition: 'update-checkouts', canStartEditor: true, canUpdate: false, updateApp: false, updateRuntime: false });
  }
  if (!isRelease(editorRelease) || !isRelease(servedRelease)) {
    return Object.freeze({ state: 'release-unknown', transition: 'diagnose', canStartEditor: true, canUpdate: false, updateApp: false, updateRuntime: false });
  }
  if (!isRelease(runtimeRelease)) {
    return Object.freeze({ state: 'runtime-release-unknown', transition: 'settle-backend', canStartEditor: true, canUpdate: true,
      updateApp: editorRelease < servedRelease || appContainsTarget === false, updateRuntime: true });
  }
  const editorCmp = Math.sign(editorRelease - servedRelease);
  const runtimeCmp = Math.sign(runtimeRelease - servedRelease);
  if (editorCmp < 0 && runtimeCmp < 0) {
    return Object.freeze({ state: 'both-behind', transition: 'update-both', canStartEditor: true, canUpdate: true, updateApp: true, updateRuntime: true });
  }
  if (editorCmp < 0 && runtimeCmp >= 0) {
    return Object.freeze({ state: 'editor-behind', transition: 'update-app', canStartEditor: true, canUpdate: true, updateApp: true, updateRuntime: false });
  }
  if (editorCmp === 0 && runtimeCmp < 0) {
    return Object.freeze({ state: 'runtime-behind', transition: 'update-runtime', canStartEditor: true, canUpdate: true,
      updateApp: appContainsTarget === false, updateRuntime: true });
  }
  if (editorCmp > 0 && runtimeCmp < 0) {
    return Object.freeze({ state: 'editor-ahead-runtime-behind', transition: 'update-runtime', canStartEditor: true, canUpdate: true, updateApp: false, updateRuntime: true });
  }
  if (editorCmp > 0 && runtimeCmp > 0) {
    return Object.freeze({ state: 'both-ahead', transition: 'no-downgrade', canStartEditor: true, canUpdate: false, updateApp: false, updateRuntime: false });
  }
  if (editorCmp > 0 && runtimeCmp === 0) {
    return Object.freeze({ state: 'editor-ahead', transition: 'no-downgrade', canStartEditor: true, canUpdate: false, updateApp: false, updateRuntime: false });
  }
  if (editorCmp === 0 && runtimeCmp > 0) {
    return Object.freeze({ state: 'runtime-ahead', transition: 'no-downgrade', canStartEditor: true, canUpdate: false, updateApp: false, updateRuntime: false });
  }
  const appDrift = appContainsTarget === false;
  return Object.freeze({ state: appDrift ? 'same-release-app-drift' : 'current', transition: appDrift ? 'update-app' : 'noop',
    canStartEditor: true, canUpdate: appDrift, updateApp: appDrift, updateRuntime: false });
}

/**
 * The one plain line each backend shows when the engine and App disagree. It
 * names the reader's own next action and no internal identifiers.
 */
export function incompatibleRuntimeMessage({ backendKind = 'source', sourceAction, restartCommand } = {}) {
  if (backendKind === 'pinokio') return "Astrid's engine doesn't match this App. Stop and start Astrid in Pinokio.";
  if (backendKind === 'installed') return "Astrid's engine doesn't match this App. Run npm run update in this checkout to bring them in sync.";
  return `Astrid's engine doesn't match this App: ${sourceAction}, then restart its engine: ${restartCommand}`;
}

const equalSecret = (left, right) => typeof left === 'string' && Buffer.byteLength(left) === Buffer.byteLength(right)
  && timingSafeEqual(Buffer.from(left), Buffer.from(right));
const reply = (response, status, body) => {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
};

// Refusals the page shows with the two options. `dirty` is the checkout's
// `local_edits_conflict` code; the other two keep their own codes.
const PAGE_REFUSALS = new Map([['update_busy', 'update_busy'], ['non_fast_forward', 'non_fast_forward'], ['local_edits_conflict', 'dirty']]);

/**
 * The running launcher is the only update coordinator. `/update` serves the CLI
 * through a private receipt. With `page: true`, `/page-update` also serves the
 * editor page with its own secret, which config/vite/localUpdatePage.ts reads from
 * the receipt's `page` entry on the Vite server side, and which rotates whenever the
 * launcher restarts the editor (see `rotatePageToken`). `mode: 'skew'` serves the
 * CLI alone: with no editor running there is no page to update.
 */
export async function startLocalUpdateControl({ cwd, origin, update, page = false, mode = 'live' }) {
  if (mode !== 'live' && mode !== 'skew') throw new Error('The local updater mode must be "live" or "skew"');
  if (new URL(origin).origin !== origin) throw new Error('The local updater requires an exact editor origin');
  const receiptPath = await controlReceiptPath(cwd);
  let previous;
  try { previous = JSON.parse(await readFile(receiptPath, 'utf8')); } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('The local updater receipt is unreadable; repair it before starting');
  }
  if (previous) {
    if (!Number.isSafeInteger(previous.pid) || previous.pid < 1) throw new Error('The local updater receipt has an invalid owner');
    try { process.kill(previous.pid, 0); throw new Error('Another local updater launcher is still running'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
    await unlink(receiptPath);
  }
  const token = randomBytes(32).toString('hex');
  let pageToken = randomBytes(32).toString('hex');
  let host, busy = false, closing = false, closePromise;
  const consumed = new Set();
  let active;
  const effectivePage = mode === 'skew' ? false : page;
  const pageReply = (response, status, body) => {
    response.setHeader('Access-Control-Allow-Origin', origin);
    response.setHeader('Vary', 'Origin');
    reply(response, status, body);
  };
  const server = createServer(async (request, response) => {
    const isPage = effectivePage && request.url === '/page-update';
    const send = isPage ? pageReply : reply;
    const placeOk = request.headers.host === host && request.headers.origin === origin;
    if (isPage && request.method === 'OPTIONS' && !closing && placeOk
        && request.headers['access-control-request-method'] === 'POST') {
      request.resume();
      response.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Max-Age': '0', Vary: 'Origin', 'Cache-Control': 'no-store' });
      response.end(); return;
    }
    if (closing || request.method !== 'POST' || (request.url !== '/update' && !isPage)
        || !placeOk
        || !equalSecret(request.headers.authorization, `Bearer ${isPage ? pageToken : token}`)
        || (isPage && request.headers['sec-fetch-site'] === 'cross-site')
        || request.headers['content-type'] !== 'application/json'
        || request.headers['transfer-encoding'] || !/^\d+$/.test(request.headers['content-length'] ?? '')
        || Number(request.headers['content-length']) > 256) {
      request.resume(); send(response, 403, { error: 'The local update request was refused', step: 'control-channel', code: 'request_refused' }); return;
    }
    let raw = '';
    try {
      for await (const chunk of request) {
        raw += chunk;
        if (Buffer.byteLength(raw) > 256) throw new Error('Request too large');
      }
      const body = JSON.parse(raw);
      if (!body || Object.keys(body).length !== 1 || !/^[0-9a-f]{32}$/.test(body.requestId ?? '')) throw new Error('Invalid request');
      if (consumed.has(body.requestId) || consumed.size >= 4096) {
        send(response, 409, { error: 'This update request was already used; retry with a fresh request', step: 'control-channel', code: 'replay' }); return;
      }
      consumed.add(body.requestId);
      if (busy) { send(response, 409, { error: 'Another Astrid update is already running', step: 'control-channel', code: 'update_busy', ...(isPage ? { refusal: 'update_busy' } : {}) }); return; }
      busy = true;
      try {
        active = Promise.resolve().then(update);
        send(response, 200, { result: await active });
      } catch (error) {
        const refusal = isPage ? PAGE_REFUSALS.get(error.code) : undefined;
        send(response, refusal ? 409 : 422, { error: error.message, step: error.step ?? 'update', code: error.code ?? 'update_failed',
          ...(refusal ? { refusal } : {}),
          details: error.details, stopRefused: error.stopRefused, stopCompleted: error.stopCompleted,
          ...(Array.isArray(error.lines) ? { lines: error.lines, exitCode: error.exitCode } : {}) });
      } finally { busy = false; active = undefined; }
    } catch {
      if (!response.headersSent) send(response, 400, { error: 'Invalid update request', step: 'control-channel', code: 'invalid_request' });
    }
  });
  server.requestTimeout = 0; // Preparation may take several minutes; the transaction owns recovery.
  await new Promise((ready, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', ready); });
  host = `127.0.0.1:${server.address().port}`;
  const receipt = { format: 'astrid-local-update/v1', pid: process.pid, cwd: resolve(cwd), url: `http://${host}/update`, origin, token,
    ...(effectivePage ? { page: { url: `http://${host}/page-update`, token: pageToken } } : {}),
    ...(mode === 'skew' ? { mode: 'skew' } : {}) };
  try {
    await writeFile(receiptPath, JSON.stringify(receipt), { mode: 0o600, flag: 'wx' });
    await chmod(receiptPath, 0o600);
  } catch (error) { server.close(); throw error; }
  return {
    receipt,
    get mode() { return mode; },
    /** A restarted editor gets a fresh page secret; the previous page's secret stops working. */
    async rotatePageToken() {
      if (!effectivePage) return;
      pageToken = randomBytes(32).toString('hex');
      receipt.page = { url: receipt.page.url, token: pageToken };
      const temporary = `${receiptPath}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(receipt), { mode: 0o600 });
      await rename(temporary, receiptPath);
    },
    get busy() { return busy; },
    close() { return closePromise ??= (async () => {
      closing = true;
      await active?.catch(() => {});
      await new Promise((closed) => { server.close(closed); server.closeIdleConnections(); });
      const current = JSON.parse(await readFile(receiptPath, 'utf8').catch(() => '{}'));
      if (current.token === token) await unlink(receiptPath);
    })(); },
  };
}

export async function requestLocalUpdate({ cwd = process.cwd(), request = fetch } = {}) {
  let receipt;
  try { receipt = JSON.parse(await readFile(await controlReceiptPath(cwd), 'utf8')); }
  catch { throw Object.assign(new Error('Start Astrid with npm run dev:local, then run npm run update in this checkout.'), { step: 'connect-launcher' }); }
  let address, configuredOrigin;
  try { address = new URL(receipt.url); configuredOrigin = new URL(receipt.origin).origin; }
  catch { throw Object.assign(new Error('The local update launcher receipt is invalid. Restart Astrid.'), { step: 'connect-launcher' }); }
  if (receipt.format !== 'astrid-local-update/v1' || receipt.cwd !== resolve(cwd)
      || address.protocol !== 'http:' || address.hostname !== '127.0.0.1' || !address.port
      || address.pathname !== '/update' || address.search || address.hash || address.username || address.password
      || !/^[0-9a-f]{64}$/.test(receipt.token ?? '') || configuredOrigin !== receipt.origin
      || (receipt.mode !== undefined && receipt.mode !== 'live' && receipt.mode !== 'skew')) {
    throw Object.assign(new Error('The local update launcher receipt is invalid. Restart Astrid.'), { step: 'connect-launcher' });
  }
  const body = JSON.stringify({ requestId: randomBytes(16).toString('hex') });
  const response = await request(receipt.url, { method: 'POST', redirect: 'error', headers: {
    Origin: receipt.origin, Authorization: `Bearer ${receipt.token}`, 'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(body)),
  }, body });
  const result = await response.json();
  if (!response.ok || result.error) throw Object.assign(new Error(result.error ?? `Update request failed (HTTP ${response.status})`), {
    step: result.step ?? 'control-channel', code: result.code, details: result.details,
    stopRefused: result.stopRefused, stopCompleted: result.stopCompleted,
    ...(Array.isArray(result.lines) ? { lines: result.lines, exitCode: result.exitCode } : {}),
  });
  return result.result;
}
