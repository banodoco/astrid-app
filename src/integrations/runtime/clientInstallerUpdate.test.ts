import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type Transport } from './generated.ts';
import { AstridRuntimeClient } from './client.ts';
import { OPERATIONS, SCHEMA_DIGEST } from './generated-contract-metadata.ts';
import { RUNTIME_SCHEMA_DIGEST, supportsFullV2Commit } from './contract-metadata.ts';
import { installerUpdateStatusSchema, parseInstallerUpdateStatus } from './updateStatusSchema.ts';

function bytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

const oldStatus = { available: false, state: 'none', reason: 'updater-unavailable' };
const acceptance = {
  accepted: true,
  state: 'accepted',
  operation_id: '0123456789abcdef0123456789abcdef',
  message: 'Update accepted.',
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AstridRuntimeClient installer update adapter', () => {
  it('reads an older status payload without requiring a workspace schema handshake', async () => {
    const calls: Array<{ method: string; path: string; headers: Record<string, string>; body?: unknown }> = [];
    const transport: Transport = async (method, path, headers, body) => {
      calls.push({ method, path, headers, body });
      return { status: 200, headers: {}, body: bytes(oldStatus) };
    };
    const client = new AstridRuntimeClient({ baseUrl: 'https://connector.test', token: 'secret', transport });

    await expect(client.readInstallerUpdateStatus()).resolves.toEqual(oldStatus);
    expect(calls).toEqual([{
      method: 'GET', path: '/v1/update/status',
      headers: { Accept: 'application/json', Authorization: 'Bearer secret' },
      body: undefined,
    }]);
  });

  it('bounds a stalled status read to eight seconds', async () => {
    vi.useFakeTimers();
    const transport: Transport = async () => new Promise(() => undefined);
    const client = new AstridRuntimeClient({ baseUrl: 'https://connector.test', transport });

    const pending = expect(client.readInstallerUpdateStatus()).rejects.toThrow('Installer update read timed out');
    await vi.advanceTimersByTimeAsync(8000);
    await pending;
  });

  it('uses a real fetch request with cache disabled and zero POST body bytes', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return new Response(JSON.stringify(calls.length === 1 ? oldStatus : acceptance), {
        status: calls.length === 1 ? 200 : 202,
        headers: { 'Content-Type': 'application/json' },
      });
    }));
    const client = new AstridRuntimeClient({ baseUrl: 'https://connector.test', token: 'secret' });

    await client.readInstallerUpdateStatus();
    await expect(client.startInstallerUpdate()).resolves.toEqual(acceptance);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toBe('https://connector.test/v1/update/status');
    expect(calls[0]?.init).toMatchObject({ method: 'GET', cache: 'no-store' });
    expect(calls[0]?.init.headers).toMatchObject({ Authorization: 'Bearer secret' });
    expect(calls[1]?.url).toBe('https://connector.test/v1/update');
    expect(calls[1]?.init.method).toBe('POST');
    expect(calls[1]?.init.body).toBeUndefined();
    expect(calls[1]?.init.headers).toMatchObject({ Authorization: 'Bearer secret' });
  });

  it('surfaces a lost acceptance acknowledgement after exactly one POST', async () => {
    let requests = 0;
    const transport: Transport = async () => {
      requests += 1;
      throw new TypeError('connection reset after acceptance');
    };
    const client = new AstridRuntimeClient({ baseUrl: 'https://connector.test', transport });

    await expect(client.startInstallerUpdate()).rejects.toThrow('connection reset after acceptance');
    expect(requests).toBe(1);
  });

  it('refuses to start an update from a read-only discovery client', async () => {
    const transport = vi.fn();
    const client = new AstridRuntimeClient({ baseUrl: 'https://connector.test', transport, readOnly: true });
    await expect(client.startInstallerUpdate()).rejects.toThrow('A discovery client cannot start an update');
    expect(transport).not.toHaveBeenCalled();
  });

  it('bounds a stalled POST acknowledgement without retrying the request', async () => {
    vi.useFakeTimers();
    const transport = vi.fn(async () => new Promise<never>(() => undefined));
    const client = new AstridRuntimeClient({ baseUrl: 'https://connector.test', transport });
    const pending = expect(client.startInstallerUpdate()).rejects.toThrow('acknowledgement timed out');
    await vi.advanceTimersByTimeAsync(30_000);
    await pending;
    expect(transport).toHaveBeenCalledOnce();
  });

  it('preserves producer refusal reasons for the caller to distinguish acknowledgement ambiguity', async () => {
    const transport: Transport = async () => ({
      status: 409, headers: {},
      body: bytes({ code: 'conflict', message: 'The update was accepted; check update status.', details: { reason: 'launch-acknowledgement-unknown' } }),
    });
    const client = new AstridRuntimeClient({ baseUrl: 'https://connector.test', transport });

    await expect(client.startInstallerUpdate()).rejects.toMatchObject({
      status: 409, code: 'conflict', details: { reason: 'launch-acknowledgement-unknown' },
    });
  });

  it.each([
    [401, 'unauthorized'],
    [403, 'forbidden'],
  ])('preserves authentication and permission errors (%i)', async (status, code) => {
    let requests = 0;
    const transport: Transport = async () => {
      requests += 1;
      return { status, headers: {}, body: bytes({ code, message: 'denied', details: { scope: 'installer:update' } }) };
    };
    const client = new AstridRuntimeClient({ baseUrl: 'https://connector.test', transport });

    await expect(client.startInstallerUpdate()).rejects.toMatchObject({
      status, code, details: { scope: 'installer:update' },
    } satisfies Partial<ApiError>);
    expect(requests).toBe(1);
  });

  it('reads the authenticated health identity directly, without negotiating a session', async () => {
    const health = {
      status: 'ok', protocol: 'workspace.v1', schema_digest: 'a-future-schema',
      runtime_epoch: 1, runtime_session_id: 'session', runtime_instance_id: 'instance',
      identity: { managed_by: 'source', release: 17 },
    };
    const calls: string[] = [];
    const transport: Transport = async (_method, path) => {
      calls.push(path);
      return { status: 200, headers: {}, body: bytes(health) };
    };
    const client = new AstridRuntimeClient({ baseUrl: 'https://connector.test', transport });

    await expect(client.readInstallerUpdateHealth()).resolves.toMatchObject({
      schema_digest: 'a-future-schema', release: 17, identity: { managed_by: 'source', release: 17 },
    });
    expect(calls).toEqual(['/v1/health']);
  });
});

// A real Runtime status payload, including the keys a newer producer adds on top of the durable fields
// (job_name, launch_*, cleanup_*, residue, persisted). The App must read it and keep every key.
const runtimeStatus = {
  available: true,
  self_update: true,
  state: 'terminal',
  operation_id: '0123456789abcdef0123456789abcdef',
  result: 'Astrid updated to release 19.',
  outcome: 'updated',
  target_release: 19,
  accepted_at: 1766793600,
  log_path: '/home/creator/.astrid/logs/astrid-update-1.log',
  reason: 'none',
  job_name: 'astrid-update-1',
  launch_status: 'launched',
  cleanup_status: 'clean',
  cleanup_residue: [],
  persisted: false,
};

describe('the App update-status schema kept outside the versioned contract', () => {
  it('reads a valid Runtime status payload through the client boundary and keeps every key', async () => {
    const transport: Transport = async () => ({ status: 200, headers: {}, body: bytes(runtimeStatus) });
    const client = new AstridRuntimeClient({ baseUrl: 'https://connector.test', transport });

    await expect(client.readInstallerUpdateStatus()).resolves.toEqual(runtimeStatus);
  });

  it('reads a pre-handshake old status payload that omits the newer capability fields', async () => {
    const priorStatus = { available: false, state: 'none' };
    const transport: Transport = async () => ({ status: 200, headers: {}, body: bytes(priorStatus) });
    const client = new AstridRuntimeClient({ baseUrl: 'https://connector.test', transport });

    await expect(client.readInstallerUpdateStatus()).resolves.toEqual(priorStatus);
  });

  it.each([
    ['a non-object payload', [], 'invalid installer update status response'],
    ['a missing capability flag', { state: 'none' }, 'invalid installer update status response'],
    ['an unknown state', { available: true, state: 'weird' }, 'invalid installer update status response'],
    ['a non-string operation id', { available: true, state: 'none', operation_id: 5 }, 'invalid installer update operation id'],
    ['a non-string result', { available: true, state: 'terminal', result: 7 }, 'invalid installer update result'],
    ['an unknown outcome', { available: true, state: 'terminal', outcome: 'nope' }, 'invalid installer update outcome'],
    ['a malformed target release', { available: true, state: 'none', target_release: {} }, 'invalid installer update target release'],
    ['a malformed acceptance time', { available: true, state: 'none', accepted_at: [] }, 'invalid installer update acceptance time'],
    ['a non-string log path', { available: true, state: 'none', log_path: 5 }, 'invalid installer update log path'],
    ['an empty reason', { available: true, state: 'none', reason: '' }, 'invalid installer update reason'],
    ['a non-boolean self-update flag', { available: true, state: 'none', self_update: 'yes' }, 'invalid installer update self-update flag'],
  ])('refuses %s rather than reporting a status it cannot trust', async (_label, payload, message) => {
    const transport: Transport = async () => ({ status: 200, headers: {}, body: bytes(payload) });
    const client = new AstridRuntimeClient({ baseUrl: 'https://connector.test', transport });

    await expect(client.readInstallerUpdateStatus()).rejects.toThrow(new RegExp(`^${message}$`));
  });

  it('validates without rewriting, so a newer Runtime keeps its unknown keys', () => {
    const payload = { ...runtimeStatus, future_field: 'kept' };

    expect(parseInstallerUpdateStatus(payload)).toBe(payload);
    expect(installerUpdateStatusSchema.parse(payload)).toMatchObject({ future_field: 'kept' });
  });

  it('leaves the versioned contract schema_digest and the full-v2 ABI unchanged', () => {
    // Pin the exact Runtime-produced metadata, including its digest and operation set.
    // A separate Runtime upgrade can refresh the lock. App-only status parsing cannot.
    const root = resolve(__dirname, '../../..');
    const file = 'src/integrations/runtime/generated-contract-metadata.ts';
    const metadata = readFileSync(resolve(root, file));
    const lock = JSON.parse(readFileSync(resolve(root, 'runtime.lock.json'), 'utf8')) as {
      files: Record<string, { from: string; sha256: string }>;
    };
    expect(lock.files[file]).toEqual({
      from: 'packages/typescript/src/contract-metadata.ts',
      sha256: `sha256:${createHash('sha256').update(metadata).digest('hex')}`,
    });
    expect(SCHEMA_DIGEST).toBe(/^export const SCHEMA_DIGEST = "(sha256:[0-9a-f]{64})";$/m.exec(metadata.toString())?.[1]);
    expect(RUNTIME_SCHEMA_DIGEST).toBe(SCHEMA_DIGEST);
    expect(supportsFullV2Commit()).toBe(true);
    expect(OPERATIONS as readonly string[]).not.toContain('updateStatus');
  });
});
