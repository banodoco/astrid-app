import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RUNTIME_SCHEMA_DIGEST } from '@/integrations/runtime/contract-metadata.ts';
import { LOCAL_WORKSPACE_ENTRY_META_NAME } from '@/app/localWorkspaceWitness.ts';
import { LOCAL_WORKSPACE_ORIGIN_HEADER } from '@/integrations/runtime/workspaceRuntimeConfig.ts';
import WelcomeConnection from './WelcomeConnection.tsx';

const mocks = vi.hoisted(() => ({
  origin: '',
  prepareStarterProject: vi.fn(),
}));

vi.mock('@/integrations/runtime/connection.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/integrations/runtime/connection.ts')>();
  return { ...actual, runtimeOrigin: () => mocks.origin };
});
vi.mock('./prepareStarterProject.ts', () => ({ prepareStarterProject: mocks.prepareStarterProject }));

const REALM = { realm_id: 'realm-local-test', display_name: 'Local Test' };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

beforeEach(() => {
  cleanup();
  // Model the localhost hosted-mode preview: a Runtime origin is configured, but it is the page's own origin.
  mocks.origin = window.location.origin;
  mocks.prepareStarterProject.mockReset().mockReturnValue(new Promise(() => {}));
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
  );
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: { query: vi.fn(async () => ({ state: 'prompt', onchange: null })) },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.head.querySelector(`meta[name="${LOCAL_WORKSPACE_ENTRY_META_NAME}"]`)?.remove();
});

/** The launcher's own witness: the serve-time declaration that makes this document a local workspace. */
function declareLocalWorkspace(): void {
  const meta = document.createElement('meta');
  meta.name = LOCAL_WORKSPACE_ENTRY_META_NAME;
  meta.content = '1';
  document.head.append(meta);
}

describe('same-origin WelcomeConnection', () => {
  it('keeps the project handoff gated until a real local Runtime answers, without querying browser permission', async () => {
    let completedHealthProbes = 0;
    const fetchImpl = vi.fn(async () => {
      completedHealthProbes += 1;
      return json({ error: 'runtime_unavailable' }, 503);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const permissionQuery = vi.mocked(navigator.permissions.query);

    render(<WelcomeConnection />);
    await waitFor(() => expect(completedHealthProbes).toBe(1));
    expect(screen.getByTestId('runtime-not-connected')).toBeInTheDocument();
    expect(screen.queryByRole('main', { name: 'Opening your project' })).not.toBeInTheDocument();
    expect(mocks.prepareStarterProject).not.toHaveBeenCalled();

    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(completedHealthProbes).toBe(2));
    expect(screen.getByTestId('runtime-not-connected')).toHaveAttribute('data-state', 'not_running');
    expect(screen.queryByRole('main', { name: 'Opening your project' })).not.toBeInTheDocument();
    expect(mocks.prepareStarterProject).not.toHaveBeenCalled();
    expect(permissionQuery).not.toHaveBeenCalled();
  });

  it('opens the project handoff after the proxied local Runtime health and realm checks succeed', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/v1/health')) {
        return json({ status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST });
      }
      if (url.endsWith('/v1/realm')) return json(REALM);
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const permissionQuery = vi.mocked(navigator.permissions.query);

    render(<WelcomeConnection />);

    await waitFor(() => expect(mocks.prepareStarterProject).toHaveBeenCalledOnce());
    expect(screen.getByRole('main', { name: 'Opening your project' })).toBeInTheDocument();
    expect(fetchImpl.mock.calls.map(([input]) => String(input))).toEqual([
      '/api/runtime/v1/health',
      '/api/runtime/v1/realm',
    ]);
    expect(permissionQuery).not.toHaveBeenCalled();
  });

  it('gates a declared local workspace with its launcher, offering the local retry and no permission request', async () => {
    mocks.origin = '';
    declareLocalWorkspace();
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/runtime-config/v1/workspace.json')) {
        return json({
          schemaVersion: 1,
          actorId: 'actor-local',
          realmId: 'realm-local-test',
          runtimeInstanceId: 'instance-1',
          endpoint: 'http://127.0.0.1:17340',
        });
      }
      if (url.endsWith('/v1/health')) return json({ error: 'runtime_unavailable' }, 503);
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const permissionQuery = vi.mocked(navigator.permissions.query);

    render(<WelcomeConnection />);

    // Two unanswered readings: the interval is this provider's own (three seconds), so the wait outlasts it.
    await waitFor(
      () => expect(screen.getByTestId('runtime-not-connected')).toHaveAttribute('data-state', 'local_unavailable'),
      { timeout: 8000 },
    );
    expect(screen.getByRole('button', { name: 'Retry connection' })).toBeInTheDocument();
    expect(document.querySelector('[aria-label="Astrid setup"]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(mocks.prepareStarterProject).not.toHaveBeenCalled();
    expect(permissionQuery).not.toHaveBeenCalled();
  });

  it('opens the handoff for a declared local workspace once its launcher, health and realm answer', async () => {
    mocks.origin = '';
    declareLocalWorkspace();
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/runtime-config/v1/workspace.json')) {
        return new Response(JSON.stringify({
          schemaVersion: 1,
          actorId: 'actor-local',
          realmId: 'realm-local-test',
          runtimeInstanceId: 'instance-1',
          endpoint: 'http://127.0.0.1:17340',
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', [LOCAL_WORKSPACE_ORIGIN_HEADER]: window.location.origin },
        });
      }
      if (url.endsWith('/v1/health')) {
        return json({ status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, runtime_instance_id: 'instance-1' });
      }
      if (url.endsWith('/v1/realm')) return json({ realm_id: 'realm-local-test', display_name: 'Local Test' });
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const permissionQuery = vi.mocked(navigator.permissions.query);

    render(<WelcomeConnection />);

    await waitFor(() => expect(mocks.prepareStarterProject).toHaveBeenCalledOnce());
    expect(permissionQuery).not.toHaveBeenCalled();
  });

  it('probes the same-origin Runtime in an unsupported browser without requesting local-network permission', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Firefox/153.0');
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/v1/health')) {
        return json({ status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST });
      }
      if (String(input).endsWith('/v1/realm')) return json(REALM);
      throw new Error(`Unexpected request: ${String(input)}`);
    });
    vi.stubGlobal('fetch', fetchImpl);
    const permissionQuery = vi.mocked(navigator.permissions.query);

    render(<WelcomeConnection />);

    await waitFor(() => expect(mocks.prepareStarterProject).toHaveBeenCalledOnce());
    expect(screen.getByRole('main', { name: 'Opening your project' })).toBeInTheDocument();
    expect(permissionQuery).not.toHaveBeenCalled();
  });
});
