import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RuntimeConnectionProvider } from '@/integrations/runtime/RuntimeConnectionProvider.tsx';
import { RUNTIME_SCHEMA_DIGEST } from '@/integrations/runtime/contract-metadata.ts';
import type * as RuntimeClient from '@/integrations/runtime/client.ts';
import type { Project } from '@/integrations/runtime/generated.ts';
import type { PermissionsLike } from '@/integrations/runtime/localNetworkPermission.ts';
import { StarterProjectHandoff } from './StarterProjectHandoff.tsx';
import { runtimeWorkspace } from './starterRuntimeFixture.ts';

const wire = vi.hoisted(() => ({ methods: {} as Record<string, unknown>, signals: [] as (AbortSignal | undefined)[] }));
vi.mock('@/integrations/runtime/client.ts', async importOriginal => {
  const actual = await importOriginal<typeof RuntimeClient>();
  // The starter's own client, driven by the test: whatever the Runtime would answer, answered when the test says.
  class StarterClient {
    constructor(options: { signal?: AbortSignal }) {
      wire.signals.push(options.signal);
      Object.assign(this, wire.methods);
    }
  }
  return { ...actual, AstridRuntimeClient: StarterClient };
});

/** The browser's real permission surface: a status object whose `onchange` the page installs. */
function permissionStatus(initial: string) {
  const status: { state: string; onchange: ((this: unknown, event: Event) => unknown) | null } = { state: initial, onchange: null };
  const permissions: PermissionsLike = { query: vi.fn(async () => status) };
  return { permissions, change(next: string) { status.state = next; status.onchange?.call(status, new Event('change')); } };
}

const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const healthyRuntime = (async (input: RequestInfo | URL) => {
  const path = String(input);
  if (path.endsWith('/v1/health')) return answer({ status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST });
  if (path.endsWith('/v1/realm')) return answer({ realm_id: 'realm/local', display_name: 'Direct Journey' });
  throw new Error(`unexpected request ${path}`);
}) as unknown as typeof fetch;

beforeEach(() => {
  localStorage.clear();
  wire.signals.length = 0;
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('StarterProjectHandoff when the browser revokes the hosted permission', () => {
  it.each(['denied', 'prompt'] as const)('stops the attempt inside the browser event, so an answer arriving before React renders writes nothing (%s)', async (revoked) => {
    const workspace = runtimeWorkspace();
    wire.methods = workspace.methods;
    let release!: (projects: Project[]) => void;
    const discovery = new Promise<Project[]>(resolve => { release = resolve; });
    workspace.methods.listProjects.mockReturnValueOnce(discovery);
    const permission = permissionStatus('granted');
    const ready = vi.fn();
    render(
      <RuntimeConnectionProvider gated requireLocalNetworkPermission fetchImpl={healthyRuntime} permissions={permission.permissions} pollIntervalMs={600_000}>
        <StarterProjectHandoff onReady={ready} />
      </RuntimeConnectionProvider>,
    );
    await waitFor(() => expect(workspace.methods.listProjects).toHaveBeenCalledOnce());
    const attempt = wire.signals[0]!;
    expect(attempt.aborted).toBe(false);

    // Outside `act`: the revocation is handled by the page's own `onchange` and nothing has rendered or run an effect.
    const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    environment.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      permission.change(revoked);
      expect(attempt.aborted).toBe(true);
      // The first workspace is discovered empty immediately afterwards, which is when the old attempt would have created it.
      release([]);
      await discovery;
      await new Promise(resolve => setTimeout(resolve, 30));
    } finally {
      environment.IS_REACT_ACT_ENVIRONMENT = true;
    }
    await act(async () => {});
    expect(workspace.methods.createProject).not.toHaveBeenCalled();
    expect(workspace.methods.createTimeline).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('lets an attempt that starts after the loss die at once, and a regrant look but not create', async () => {
    const workspace = runtimeWorkspace();
    wire.methods = workspace.methods;
    const permission = permissionStatus('granted');
    const ready = vi.fn();
    render(
      <RuntimeConnectionProvider gated requireLocalNetworkPermission fetchImpl={healthyRuntime} permissions={permission.permissions} pollIntervalMs={600_000}>
        <StarterProjectHandoff onReady={ready} />
      </RuntimeConnectionProvider>,
    );
    await waitFor(() => expect(workspace.methods.listProjects).toHaveBeenCalled());
    await waitFor(() => expect(ready).toHaveBeenCalled());
    workspace.methods.createProject.mockClear();

    act(() => permission.change('denied'));
    act(() => permission.change('granted'));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    expect(workspace.methods.createProject).not.toHaveBeenCalled();
  });
});
