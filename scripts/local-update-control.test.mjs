import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';

import {
  controlReceiptPath, requestLocalUpdate, startLocalUpdateControl,
  EDITOR_RUNTIME_SKEW_STATES, resolveEditorRuntimeSkew, incompatibleRuntimeMessage,
} from './local-update-control.mjs';

const execFileAsync = promisify(execFile);
async function gitRepo() {
  const cwd = await mkdtemp(join(tmpdir(), 'astrid-control-test-'));
  await execFileAsync('git', ['init', cwd]);
  return { cwd, close: () => rm(cwd, { recursive: true, force: true }) };
}
const actualRequest = ({ url, headers, body }) => new Promise((resolve, reject) => {
  const address = new URL(url);
  const request = httpRequest({ hostname: address.hostname, port: address.port, path: address.pathname, method: 'POST', headers }, (response) => {
    let raw = '';
    response.setEncoding('utf8');
    response.on('data', (chunk) => { raw += chunk; });
    response.on('end', () => resolve({ status: response.statusCode, body: JSON.parse(raw) }));
  });
  request.on('error', reject);
  request.end(body);
});
const rawRequest = (receipt, overrides = {}, requestId = '0123456789abcdef0123456789abcdef') => actualRequest({
  url: receipt.url,
  headers: {
    Host: new URL(receipt.url).host,
    Origin: receipt.origin,
    Authorization: `Bearer ${receipt.token}`,
    'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(JSON.stringify({ requestId }))),
    ...overrides,
  },
  body: JSON.stringify({ requestId }),
});

test('control binds a loopback ephemeral port, writes a private receipt, validates origin/host/secret, and cleans the receipt', async (t) => {
  const repo = await gitRepo(); t.after(repo.close);
  const origin = 'http://127.0.0.1:4173';
  let calls = 0;
  const control = await startLocalUpdateControl({ cwd: repo.cwd, origin, update: async () => { calls += 1; return { status: 'updated' }; } });
  t.after(() => control.close());
  const receiptPath = await controlReceiptPath(repo.cwd);
  const diskReceipt = JSON.parse(await readFile(receiptPath, 'utf8'));
  assert.equal(diskReceipt.token, control.receipt.token);
  assert.equal(diskReceipt.cwd, repo.cwd);
  assert.equal(new URL(diskReceipt.url).hostname, '127.0.0.1');
  assert.ok(Number(new URL(diskReceipt.url).port) > 0);
  if (process.platform !== 'win32') assert.equal((await stat(receiptPath)).mode & 0o777, 0o600);

  const wrongOrigin = await rawRequest(control.receipt, { Origin: 'http://localhost:4173' }, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  const wrongHost = await rawRequest(control.receipt, { Host: 'localhost:4173' }, 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  const wrongSecret = await rawRequest(control.receipt, { Authorization: 'Bearer wrong' }, 'cccccccccccccccccccccccccccccccc');
  assert.deepEqual([wrongOrigin.status, wrongHost.status, wrongSecret.status], [403, 403, 403]);
  assert.equal(calls, 0);

  const accepted = await rawRequest(control.receipt, {}, 'dddddddddddddddddddddddddddddddd');
  assert.equal(accepted.status, 200);
  assert.deepEqual(accepted.body, { result: { status: 'updated' } });
  assert.equal(calls, 1);
  await control.close();
  await assert.rejects(readFile(receiptPath), { code: 'ENOENT' });
});

test('control rejects replay and concurrent requests with distinct receipt codes', async (t) => {
  const repo = await gitRepo(); t.after(repo.close);
  let enter;
  let release;
  const entered = new Promise((resolve) => { enter = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  const control = await startLocalUpdateControl({ cwd: repo.cwd, origin: 'http://127.0.0.1:4173', update: async () => { calls += 1; enter(); await gate; return 'done'; } });
  t.after(() => control.close());

  const firstPromise = rawRequest(control.receipt, {}, '11111111111111111111111111111111');
  await entered;
  assert.equal(control.busy, true);
  const concurrent = await rawRequest(control.receipt, {}, '22222222222222222222222222222222');
  assert.equal(concurrent.status, 409);
  assert.equal(concurrent.body.code, 'update_busy');
  release();
  const first = await firstPromise;
  assert.equal(first.status, 200);
  assert.equal(calls, 1);
  const replay = await rawRequest(control.receipt, {}, '11111111111111111111111111111111');
  assert.equal(replay.status, 409);
  assert.equal(replay.body.code, 'replay');
});

test('start refuses non-exact origins and an already-owned receipt', async (t) => {
  const repo = await gitRepo(); t.after(repo.close);
  await assert.rejects(startLocalUpdateControl({ cwd: repo.cwd, origin: 'http://127.0.0.1:4173/path', update: async () => {} }), /exact editor origin/);
  const control = await startLocalUpdateControl({ cwd: repo.cwd, origin: 'http://127.0.0.1:4173', update: async () => {} });
  t.after(() => control.close());
  await assert.rejects(startLocalUpdateControl({ cwd: repo.cwd, origin: 'http://127.0.0.1:4173', update: async () => {} }), /still running/);
});

test('CLI request reads the receipt and sends a fresh authenticated request', async (t) => {
  const repo = await gitRepo(); t.after(repo.close);
  const control = await startLocalUpdateControl({ cwd: repo.cwd, origin: 'http://127.0.0.1:4173', update: async () => ({ ok: true }) });
  t.after(() => control.close());
  assert.deepEqual(await requestLocalUpdate({ cwd: repo.cwd }), { ok: true });
  let captured;
  const result = await requestLocalUpdate({ cwd: repo.cwd, request: async (url, options) => {
    captured = { url, options };
    return { ok: true, status: 200, json: async () => ({ result: { ok: true } }) };
  } });
  assert.deepEqual(result, { ok: true });
  assert.equal(captured.url, control.receipt.url);
  assert.equal(captured.options.method, 'POST');
  assert.equal(captured.options.redirect, 'error');
  assert.equal(captured.options.headers.Origin, control.receipt.origin);
  assert.equal(captured.options.headers.Authorization, `Bearer ${control.receipt.token}`);
  assert.match(captured.options.headers['Content-Length'], /^\d+$/);
  assert.match(JSON.parse(captured.options.body).requestId, /^[0-9a-f]{32}$/);
});

test('CLI request reports a clear connect-launcher error when no receipt exists', async (t) => {
  const repo = await gitRepo(); t.after(repo.close);
  await assert.rejects(requestLocalUpdate({ cwd: repo.cwd }), (error) => error.step === 'connect-launcher' && /Start Astrid/.test(error.message));
});

test('CLI request classifies malformed receipt URLs as a connect-launcher error', async (t) => {
  const repo = await gitRepo(); t.after(repo.close);
  await writeFile(await controlReceiptPath(repo.cwd), JSON.stringify({
    format: 'astrid-local-update/v1', cwd: repo.cwd, url: 'not a URL', origin: 'also not a URL', token: 'bad',
  }));
  await assert.rejects(
    requestLocalUpdate({ cwd: repo.cwd }),
    (error) => error.step === 'connect-launcher' && /receipt is invalid/i.test(error.message),
  );
});

test('C1 busy blockers and stop evidence survive the launcher control channel', async (t) => {
  const repo = await gitRepo(); t.after(repo.close);
  const details = { blockers: [{ task_id: 'task-1', kind: 'render', state: 'running', age_seconds: 17 }] };
  const control = await startLocalUpdateControl({ cwd: repo.cwd, origin: 'http://127.0.0.1:5180', update: async () => {
    throw Object.assign(new Error('Astrid is busy (1 tasks running). task-1 [render; running; 17s]'), {
      step: 'stop-runtime', details, stopRefused: true, stopCompleted: false,
    });
  } });
  t.after(() => control.close());
  await assert.rejects(requestLocalUpdate({ cwd: repo.cwd }), (error) => {
    assert.equal(error.step, 'stop-runtime');
    assert.deepEqual(error.details, details);
    assert.equal(error.stopRefused, true);
    assert.equal(error.stopCompleted, false);
    return true;
  });
});

test('the Agent receipt exit code and its Next and Details lines survive the launcher control channel', async (t) => {
  const repo = await gitRepo(); t.after(repo.close);
  const lines = ['Astrid did NOT update: Astrid or another installer is busy; try again when it finishes.', 'Astrid is still Release 13.',
    'Next: open astrid.haus > Settings > Updates > Download diagnostics, and send the file to support.', 'Details: /tmp/install.log'];
  const control = await startLocalUpdateControl({ cwd: repo.cwd, origin: 'http://127.0.0.1:5180', update: async () => {
    throw Object.assign(new Error('busy'), { step: 'lock', exitCode: 1, lines, outcome: { kind: 'failed', exit_code: 1 } });
  } });
  t.after(() => control.close());
  await assert.rejects(requestLocalUpdate({ cwd: repo.cwd }), (error) => {
    assert.equal(error.exitCode, 1);
    assert.deepEqual(error.lines, lines);
    return true;
  });
});

const pageReceipt = (control) => ({ url: control.receipt.page.url, origin: control.receipt.origin, token: control.receipt.page.token });
const preflight = (url, headers) => new Promise((resolve, reject) => {
  const address = new URL(url);
  const request = httpRequest({ hostname: address.hostname, port: address.port, path: address.pathname, method: 'OPTIONS', headers }, (response) => {
    response.resume();
    response.on('end', () => resolve({ status: response.statusCode, headers: response.headers }));
  });
  request.on('error', reject);
  request.end();
});

test('page route is absent unless enabled and never accepts the CLI secret', async (t) => {
  const repo = await gitRepo(); t.after(repo.close);
  const off = await startLocalUpdateControl({ cwd: repo.cwd, origin: 'http://127.0.0.1:4173', update: async () => ({ status: 'updated' }) });
  assert.equal(off.receipt.page, undefined);
  const attempt = await rawRequest({ ...off.receipt, url: off.receipt.url.replace('/update', '/page-update') });
  assert.equal(attempt.status, 403);
  await off.close();

  const on = await startLocalUpdateControl({ cwd: repo.cwd, origin: 'http://127.0.0.1:4173', page: true, update: async () => ({ status: 'updated' }) });
  t.after(() => on.close());
  assert.notEqual(on.receipt.page.token, on.receipt.token);
  const cliSecretOnPage = await rawRequest({ ...on.receipt, url: on.receipt.page.url });
  const pageSecretOnCli = await rawRequest({ ...on.receipt, token: on.receipt.page.token });
  assert.deepEqual([cliSecretOnPage.status, pageSecretOnCli.status], [403, 403]);
});

test('page route checks secret, exact Origin and Host, answers the CORS preflight, and rotates its secret', async (t) => {
  const repo = await gitRepo(); t.after(repo.close);
  const origin = 'http://127.0.0.1:4173';
  let calls = 0;
  const control = await startLocalUpdateControl({ cwd: repo.cwd, origin, page: true, update: async () => { calls += 1; return { status: 'updated' }; } });
  t.after(() => control.close());
  const first = pageReceipt(control);
  assert.equal(JSON.parse(await readFile(await controlReceiptPath(repo.cwd), 'utf8')).page.token, first.token);

  const host = new URL(first.url).host;
  const ok = await preflight(first.url, { Host: host, Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers['access-control-allow-origin'], origin);
  const badOrigin = await preflight(first.url, { Host: host, Origin: 'http://localhost:4173', 'Access-Control-Request-Method': 'POST' });
  assert.equal(badOrigin.status, 403);

  const wrong = [
    await rawRequest(first, { Origin: 'http://localhost:4173' }, 'a'.repeat(32)),
    await rawRequest(first, { Host: 'localhost:4173' }, 'b'.repeat(32)),
    await rawRequest(first, { Authorization: 'Bearer wrong' }, 'c'.repeat(32)),
    await rawRequest(first, { 'Sec-Fetch-Site': 'cross-site' }, 'd'.repeat(32)),
  ];
  assert.deepEqual(wrong.map(({ status }) => status), [403, 403, 403, 403]);
  assert.equal(calls, 0);

  const accepted = await rawRequest(first, { 'Sec-Fetch-Site': 'same-site' }, 'e'.repeat(32));
  assert.equal(accepted.status, 200);
  assert.deepEqual(accepted.body, { result: { status: 'updated' } });
  assert.equal((await rawRequest(first, {}, 'e'.repeat(32))).body.code, 'replay');

  await control.rotatePageToken();
  const second = pageReceipt(control);
  assert.notEqual(second.token, first.token);
  assert.equal((await rawRequest(first, {}, 'f'.repeat(32))).status, 403);
  assert.equal((await rawRequest(second, {}, '1'.repeat(32))).status, 200);
  assert.equal(JSON.parse(await readFile(await controlReceiptPath(repo.cwd), 'utf8')).page.token, second.token);
  assert.equal(calls, 2);
});

test('page route maps busy, non-fast-forward and dirty-edit failures to 409 refusals and others to 422', async (t) => {
  const repo = await gitRepo(); t.after(repo.close);
  const failures = [
    Object.assign(new Error('diverged'), { step: 'preflight', code: 'non_fast_forward' }),
    Object.assign(new Error('overlap'), { step: 'preflight', code: 'local_edits_conflict' }),
    Object.assign(new Error('boom'), { step: 'prepare-install', code: 'prepare_install_failed' }),
  ];
  let release; const gate = new Promise((resolve) => { release = resolve; });
  let next = 0;
  const control = await startLocalUpdateControl({ cwd: repo.cwd, origin: 'http://127.0.0.1:4173', page: true, update: async () => {
    if (next === failures.length) { await gate; return { status: 'updated' }; }
    throw failures[next++];
  } });
  t.after(() => control.close());
  const receipt = pageReceipt(control);
  const outcomes = [];
  for (let index = 0; index < failures.length; index += 1) {
    const response = await rawRequest(receipt, {}, String(index).repeat(32));
    outcomes.push([response.status, response.body.code, response.body.refusal]);
  }
  assert.deepEqual(outcomes, [[409, 'non_fast_forward', 'non_fast_forward'], [409, 'local_edits_conflict', 'dirty'], [422, 'prepare_install_failed', undefined]]);
  const running = rawRequest(receipt, {}, 'a'.repeat(32));
  while (!control.busy) await new Promise((resolve) => setTimeout(resolve, 5));
  const busy = await rawRequest(receipt, {}, 'b'.repeat(32));
  assert.deepEqual([busy.status, busy.body.code, busy.body.refusal], [409, 'update_busy', 'update_busy']);
  release();
  assert.equal((await running).status, 200);
});

const skewOrigin = 'http://127.0.0.1:4173';

test('skew mode serves the CLI alone, records its mode, and never exposes the page route', async (t) => {
  const repo = await gitRepo(); t.after(repo.close);
  const control = await startLocalUpdateControl({ cwd: repo.cwd, origin: skewOrigin, page: true, mode: 'skew', update: async () => ({ status: 'updated' }) });
  t.after(() => control.close());
  assert.equal(control.mode, 'skew');
  assert.equal(control.receipt.page, undefined);
  assert.equal(JSON.parse(await readFile(await controlReceiptPath(repo.cwd), 'utf8')).mode, 'skew');
  const refused = await rawRequest({ ...control.receipt, url: control.receipt.url.replace('/update', '/page-update') }, {}, 'a'.repeat(32));
  assert.equal(refused.status, 403);
  await control.rotatePageToken();
  assert.equal(control.receipt.page, undefined);
  assert.deepEqual(await requestLocalUpdate({ cwd: repo.cwd }), { status: 'updated' });
});

test('live mode keeps the receipt shape and an unknown mode is refused on both sides', async (t) => {
  const repo = await gitRepo(); t.after(repo.close);
  const control = await startLocalUpdateControl({ cwd: repo.cwd, origin: skewOrigin, mode: 'live', update: async () => ({ status: 'updated' }) });
  t.after(() => control.close());
  assert.equal(control.mode, 'live');
  assert.equal('mode' in control.receipt, false);
  assert.equal(JSON.parse(await readFile(await controlReceiptPath(repo.cwd), 'utf8')).mode, undefined);
  await assert.rejects(startLocalUpdateControl({ cwd: repo.cwd, origin: skewOrigin, mode: 'skewed', update: async () => {} }), /"live" or "skew"/);

  const other = await gitRepo(); t.after(other.close);
  await writeFile(await controlReceiptPath(other.cwd), JSON.stringify({
    format: 'astrid-local-update/v1', cwd: other.cwd, url: 'http://127.0.0.1:1/update', origin: skewOrigin, token: 'a'.repeat(64), mode: 'weird',
  }));
  await assert.rejects(requestLocalUpdate({ cwd: other.cwd }), (error) => error.step === 'connect-launcher' && /receipt is invalid/i.test(error.message));
});

test('resolveEditorRuntimeSkew names incompatible schema/protocol skew and its transition per backend', () => {
  assert.deepEqual(resolveEditorRuntimeSkew({ backendKind: 'installed', compatibility: 'incompatible', editorRelease: 3, runtimeRelease: 5 }), {
    state: 'runtime-ahead-incompatible', transition: 'local-update', canStartEditor: false, canUpdate: true, updateApp: true, updateRuntime: true });
  assert.deepEqual(resolveEditorRuntimeSkew({ backendKind: 'installed', compatibility: 'incompatible', editorRelease: 5, runtimeRelease: 3 }), {
    state: 'editor-ahead-incompatible', transition: 'local-update', canStartEditor: false, canUpdate: true, updateApp: true, updateRuntime: true });
  assert.deepEqual(resolveEditorRuntimeSkew({ compatibility: 'incompatible', editorRelease: 4, runtimeRelease: 4 }), {
    state: 'schema-incompatible', transition: 'update-checkouts', canStartEditor: false, canUpdate: false, updateApp: false, updateRuntime: false });
  assert.deepEqual(resolveEditorRuntimeSkew({ backendKind: 'pinokio', compatibility: 'incompatible', editorRelease: 4, runtimeRelease: 4 }), {
    state: 'schema-incompatible', transition: 'pinokio-restart', canStartEditor: false, canUpdate: false, updateApp: false, updateRuntime: false });
  assert.deepEqual(resolveEditorRuntimeSkew({ backendKind: 'source', compatibility: 'incompatible' }), {
    state: 'schema-incompatible', transition: 'update-checkouts', canStartEditor: false, canUpdate: false, updateApp: false, updateRuntime: false });
});

test('resolveEditorRuntimeSkew holds a degraded Runtime at restart and an interrupted editor at recovery', () => {
  assert.deepEqual(resolveEditorRuntimeSkew({ backendKind: 'pinokio', compatibility: 'degraded' }), {
    state: 'runtime-degraded', transition: 'pinokio-restart', canStartEditor: true, canUpdate: false, updateApp: false, updateRuntime: false });
  assert.deepEqual(resolveEditorRuntimeSkew({ backendKind: 'installed', compatibility: 'degraded' }), {
    state: 'runtime-degraded', transition: 'restart-launcher', canStartEditor: true, canUpdate: false, updateApp: false, updateRuntime: false });
  assert.deepEqual(resolveEditorRuntimeSkew({ interrupted: true, backendKind: 'pinokio', compatibility: 'incompatible' }), {
    state: 'interrupted', transition: 'recover', canStartEditor: false, canUpdate: true, updateApp: false, updateRuntime: false });
});

test('resolveEditorRuntimeSkew compares editor, Runtime and served releases for build skew', () => {
  const installed = (input) => resolveEditorRuntimeSkew({ backendKind: 'installed', servedRelease: 2, ...input });
  assert.deepEqual(installed({ editorRelease: 1, runtimeRelease: 1 }), {
    state: 'both-behind', transition: 'update-both', canStartEditor: true, canUpdate: true, updateApp: true, updateRuntime: true });
  assert.deepEqual(installed({ editorRelease: 1, runtimeRelease: 3 }), {
    state: 'editor-behind', transition: 'update-app', canStartEditor: true, canUpdate: true, updateApp: true, updateRuntime: false });
  assert.deepEqual(installed({ editorRelease: 2, runtimeRelease: 1 }), {
    state: 'runtime-behind', transition: 'update-runtime', canStartEditor: true, canUpdate: true, updateApp: false, updateRuntime: true });
  assert.deepEqual(installed({ editorRelease: 3, runtimeRelease: 1 }), {
    state: 'editor-ahead-runtime-behind', transition: 'update-runtime', canStartEditor: true, canUpdate: true, updateApp: false, updateRuntime: true });
  assert.deepEqual(installed({ editorRelease: 2, runtimeRelease: 2, appContainsTarget: false }), {
    state: 'same-release-app-drift', transition: 'update-app', canStartEditor: true, canUpdate: true, updateApp: true, updateRuntime: false });
  assert.equal(installed({ editorRelease: 2, runtimeRelease: 2 }).state, 'current');
  assert.equal(installed({ editorRelease: 4, runtimeRelease: 4 }).state, 'both-ahead');
  assert.equal(installed({ editorRelease: 3, runtimeRelease: 2 }).state, 'editor-ahead');
  assert.equal(installed({ editorRelease: 2, runtimeRelease: 3 }).state, 'runtime-ahead');
  assert.deepEqual(installed({ editorRelease: 2 }), {
    state: 'runtime-release-unknown', transition: 'settle-backend', canStartEditor: true, canUpdate: true, updateApp: false, updateRuntime: true });
  assert.equal(resolveEditorRuntimeSkew({ backendKind: 'installed' }).state, 'release-unknown');
  assert.equal(resolveEditorRuntimeSkew({}).state, 'source-backend');
});

test('resolveEditorRuntimeSkew refuses unknown inputs and incompatibleRuntimeMessage is one plain line', () => {
  assert.equal(EDITOR_RUNTIME_SKEW_STATES.length, 17);
  assert.equal(new Set(EDITOR_RUNTIME_SKEW_STATES).size, 17);
  assert.ok(Object.isFrozen(EDITOR_RUNTIME_SKEW_STATES));
  assert.throws(() => resolveEditorRuntimeSkew({ backendKind: 'docker' }), RangeError);
  assert.throws(() => resolveEditorRuntimeSkew({ compatibility: 'maybe' }), RangeError);
  const pinokio = incompatibleRuntimeMessage({ backendKind: 'pinokio' });
  const installed = incompatibleRuntimeMessage({ backendKind: 'installed' });
  const source = incompatibleRuntimeMessage({ backendKind: 'source', sourceAction: 'update your checkouts', restartCommand: 'npm run dev' });
  assert.equal(pinokio, "Astrid's engine doesn't match this App. Stop and start Astrid in Pinokio.");
  assert.equal(installed, "Astrid's engine doesn't match this App. Run npm run update in this checkout to bring them in sync.");
  assert.equal(source, "Astrid's engine doesn't match this App: update your checkouts, then restart its engine: npm run dev");
  for (const line of [pinokio, installed, source]) assert.doesNotMatch(line, /sha256|schema|workspace\.v1/i);
});
