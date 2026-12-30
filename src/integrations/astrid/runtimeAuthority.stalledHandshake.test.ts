import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Transport } from '@/integrations/runtime/generated.ts';
import { RUNTIME_SCHEMA_DIGEST, RUNTIME_TARGETED_EXECUTION_CAPABILITY } from '@/integrations/runtime/contract-metadata.ts';

// The page's real Runtime client, negotiating over a transport the test controls (the default one is the browser's fetch).
const runtime = vi.hoisted(() => ({ transport: null as unknown as Transport }));
vi.mock('@/integrations/runtime/client', async (original) => {
  const actual = await original<typeof import('@/integrations/runtime/client')>();
  return {
    ...actual,
    AstridRuntimeClient: class extends actual.AstridRuntimeClient {
      constructor() { super({ baseUrl: 'http://runtime.test', transport: runtime.transport }); }
    },
  };
});

import { createRuntimeAuthorityProvider } from './runtimeAuthority.ts';

const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

function negotiatingTransport(stallFirstHealth: boolean) {
  const calls: string[] = [];
  let healthCalls = 0;
  const transport: Transport = async (_method, path) => {
    calls.push(path);
    if (path === '/v1/health') {
      healthCalls += 1;
      // The Runtime accepts the connection and never answers it.
      if (stallFirstHealth && healthCalls === 1) return new Promise<never>(() => undefined);
      return { status: 200, headers: {}, body: json({ status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, runtime_epoch: 7, runtime_session_id: 'session-1', runtime_instance_id: 'instance-1' }) };
    }
    if (path === '/v1/handshake') {
      return { status: 200, headers: {}, body: json({ protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, session_id: 'session-1', actor_id: 'actor-1', realm_id: 'realm-1', scopes: ['handshake', 'projects:read', 'projects:write', 'objects:read', 'objects:write', 'tasks:read', 'tasks:write'], capabilities: [RUNTIME_TARGETED_EXECUTION_CAPABILITY] }) };
    }
    if (path === '/v1/realm') {
      return { status: 200, headers: {}, body: json({ realm_id: 'realm-1', display_name: 'Realm', version: 1, created_at: '2026-09-11T00:00:00Z' }) };
    }
    throw new Error(`unexpected request ${path}`);
  };
  return { transport, calls };
}

describe('the default authority provider over the real client', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('negotiates afresh on the next read after the first handshake stalled, instead of joining it', async () => {
    const fixture = negotiatingTransport(true);
    runtime.transport = fixture.transport;
    const provider = createRuntimeAuthorityProvider(5000);

    const stalled = provider();
    const outcome = expect(stalled).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(5000);
    await outcome;

    await expect(provider()).resolves.toEqual({ actor_id: 'actor-1', realm_id: 'realm-1', runtime_instance_id: 'instance-1', runtime_session_id: 'session-1' });
    // The second attempt ran its own health, handshake and realm reads.
    expect(fixture.calls.filter((path) => path === '/v1/health').length).toBeGreaterThanOrEqual(2);
    expect(fixture.calls).toContain('/v1/handshake');
    expect(fixture.calls).toContain('/v1/realm');
  });

  it('keeps a completed negotiation: a later read does not negotiate again', async () => {
    const fixture = negotiatingTransport(false);
    runtime.transport = fixture.transport;
    const provider = createRuntimeAuthorityProvider(5000);
    await provider();
    const handshakes = () => fixture.calls.filter((path) => path === '/v1/handshake').length;
    expect(handshakes()).toBe(1);
    await provider();
    expect(handshakes()).toBe(1);
  });
});
