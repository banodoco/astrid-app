import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RUNTIME_CLIENT_SCOPES } from '@/integrations/runtime/client.ts';
import { RUNTIME_SCHEMA_DIGEST, RUNTIME_TARGETED_EXECUTION_CAPABILITY } from '@/integrations/runtime/contract-metadata.ts';
import { StarterProjectHandoff } from './StarterProjectHandoff.tsx';
import { BINDING, gateConnection } from './starterRuntimeFixture.ts';

const gate = gateConnection();
vi.mock('@/integrations/runtime/RuntimeConnectionProvider.tsx', () => ({ useRuntimeConnection: () => gate }));

interface Served { actorId: string; realmId: string; instanceId: string }

/** A real Runtime wire, answering as `served` says, that records every request the starter's own client makes. */
function stubRuntime(served: Served) {
  const requests: { method: string; path: string }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://localhost').pathname.replace(/^\/api\/[^/]+/, '');
    requests.push({ method: init?.method ?? 'GET', path });
    const body = path === '/v1/health'
      ? { status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, runtime_epoch: 1, runtime_instance_id: served.instanceId, runtime_session_id: 'session-1' }
      : path === '/v1/handshake'
        ? { protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, session_id: 's', actor_id: served.actorId, realm_id: served.realmId, scopes: [...RUNTIME_CLIENT_SCOPES], capabilities: [RUNTIME_TARGETED_EXECUTION_CAPABILITY] }
        : path === '/v1/realm'
          ? { realm_id: served.realmId, display_name: 'Local workspace', version: 1, created_at: '2026-01-01T00:00:00Z' }
          : { items: [], next_cursor: null };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  return requests;
}

const accepted: Served = { actorId: BINDING.actorId, realmId: BINDING.realmId, instanceId: BINDING.runtimeInstanceId };

beforeEach(() => {
  localStorage.clear();
  gate.reset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('StarterProjectHandoff against a Runtime that is no longer the accepted binding', () => {
  it.each([
    ['another Runtime instance', { ...accepted, instanceId: 'instance-2' }],
    ['another actor', { ...accepted, actorId: 'someone-else' }],
    ['another realm', { ...accepted, realmId: 'another-realm' }],
  ] as const)('writes nothing and opens nothing for %s answering between acceptance and the first request', async (_name, served) => {
    const requests = stubRuntime(served);
    const ready = vi.fn();
    render(<StarterProjectHandoff onReady={ready} />);

    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(ready).not.toHaveBeenCalled();
    // Refused while the session opens: not even the workspace is listed, let alone written to.
    expect(requests.some(({ path }) => path.startsWith('/v1/projects'))).toBe(false);
    // The handshake is the one POST that opens a session; no workspace write follows it.
    expect(requests.filter(({ method, path }) => method !== 'GET' && path !== '/v1/handshake')).toEqual([]);
  });

  it('does start when the Runtime is still the accepted one (the stub answers as a real wire)', async () => {
    const requests = stubRuntime(accepted);
    render(<StarterProjectHandoff onReady={vi.fn()} />);

    await waitFor(() => expect(requests.some(({ path }) => path.startsWith('/v1/projects'))).toBe(true));
  });
});
