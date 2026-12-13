// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import renderedManifest from '@/shared/lib/updates/__fixtures__/rendered-install-manifest.json';
import { RuntimeCompatibilityError } from '@/integrations/runtime/client.ts';
import { RuntimeConnectionPanel } from './RuntimeConnectionPanel.tsx';
import { RuntimeConnectorRecoveryBanner } from './RuntimeConnectorRecoveryBanner.tsx';
import { connectionFor } from './connectionFixture.ts';
import { installCommand } from './copy.ts';

const harness = vi.hoisted(() => ({ connection: null as unknown }));
vi.mock('@/shared/contexts/AuthContext.tsx', () => ({ useAuthSafe: () => ({ isAuthenticated: true }) }));
vi.mock('@/integrations/runtime/RuntimeConnectionProvider.tsx', () => ({
  useRuntimeConnection: () => harness.connection,
  useRuntimeConnectionSafe: () => harness.connection,
}));
vi.mock('@/integrations/runtime/connection.ts', () => ({
  runtimeOrigin: () => 'https://astrid.test',
  runtimeApiBase: () => 'https://astrid.test/api/runtime',
}));
vi.mock('./AppBuildProvider.tsx', () => ({ usePageStale: () => false }));

afterEach(() => {
  cleanup();
  harness.connection = null;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(['connection panel', 'recovery banner'] as const)('%s release versions', (surface) => {
  it.each([
    ['mapped install', renderedManifest.versions, '0.0.1'],
    ['unmapped install', Object.fromEntries(Object.entries(renderedManifest.versions).filter(([release]) => release !== '1')), 'an earlier version'],
  ] as const)('shows the rendered manifest labels for a %s without changing recovery actions', async (_label, versions, installed) => {
    vi.stubEnv('VITE_ASTRID_LOCAL_UPDATE_STATUS', '0');
    const connection = connectionFor({ status: 'update_needed' });
    harness.connection = connection;
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      let body: unknown;
      if (url.endsWith('/v1/health')) {
        body = {
          status: 'ok', protocol: 'workspace.v1', schema_digest: 'schema-test',
          runtime_instance_id: 'recovery-instance', runtime_session_id: 'session', runtime_epoch: 1,
          release: 1, identity: { managed_by: null, release: 1 },
        };
      } else if (url.endsWith('/v1/update/status')) {
        body = { available: false, self_update: false, state: 'none' };
      } else if (url === '/build.json') {
        body = { app: 'served-build', release: renderedManifest.release };
      } else if (url === '/install-manifest.json') {
        body = { ...renderedManifest, versions };
      } else {
        return new Response('{}', { status: 404 });
      }
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetcher);

    if (surface === 'connection panel') {
      render(<RuntimeConnectionPanel connection={connection} />);
    } else {
      render(<RuntimeConnectorRecoveryBanner error={new RuntimeCompatibilityError('schema', 'Update required', 'https://astrid.test/api/runtime')} onRetry={vi.fn()} />);
    }

    await screen.findByText('Astrid 0.1.0 is ready');
    const copy = await screen.findByText(/You have .*Versions before 0\.0\.10/);
    expect(copy).toHaveTextContent(`You have ${installed}. Versions before 0.0.10 can't update from this page`);
    expect(copy).toHaveTextContent(renderedManifest.required.reason);
    if (installed === '0.0.1') expect(copy).not.toHaveTextContent('an earlier version');
    else expect(copy).not.toHaveTextContent('You have 0.0.1.');

    expect(screen.getByRole('button', { name: 'Copy instructions for your agent' })).toBeInTheDocument();
    expect(screen.getByText('Run it yourself')).toBeInTheDocument();
    expect(screen.getByText(installCommand('update'), { exact: true })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Update( now)?$/ })).not.toBeInTheDocument();
    await waitFor(() => expect(fetcher.mock.calls.some(([input]) => String(input).endsWith('/v1/update/status'))).toBe(true));
    expect(fetcher.mock.calls.some(([input, init]) => String(input).endsWith('/v1/update') && init?.method === 'POST')).toBe(false);
  });
});
