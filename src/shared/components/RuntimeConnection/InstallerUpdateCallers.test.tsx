// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { agentSessionQueryKey } from '@/tools/video-editor/hooks/useAgentSession.ts';
import renderedManifest from '@/shared/lib/updates/__fixtures__/rendered-install-manifest.json';

const harness = vi.hoisted(() => ({
  auth: { isAuthenticated: true },
  connection: { isConnected: true, managedByPinokio: false, state: { status: 'connected' } },
  instance: 'runtime-instance-a',
  manager: null as string | null,
  statusAvailable: true,
  statusState: 'none' as string,
  statusReason: null as string | null,
  origin: 'https://astrid.test',
  operationId: null as string | null,
  result: 'Update accepted.',
  outcome: 'updated' as 'updated' | 'rolled_back' | 'failed',
  pageStale: false,
  manifestRequired: false,
  postPending: false,
  releasePost: (() => undefined) as () => void,
}));

vi.mock('@/shared/contexts/AuthContext.tsx', () => ({ useAuthSafe: () => harness.auth }));
vi.mock('@/integrations/runtime/RuntimeConnectionProvider.tsx', () => ({
  useRuntimeConnection: () => harness.connection,
  useRuntimeConnectionSafe: () => harness.connection,
}));
vi.mock('@/integrations/runtime/connection.ts', () => ({
  runtimeOrigin: () => harness.origin,
  runtimeApiBase: () => 'https://astrid.test/api/runtime',
}));
vi.mock('@/shared/components/RuntimeConnection/AppBuildProvider.tsx', () => ({ usePageStale: () => harness.pageStale }));

import { AstridUpdatesSection } from '@/shared/components/SettingsModal/sections/AstridUpdatesSection.tsx';
import { QuietUpdateNotice } from './QuietUpdateNotice.tsx';
import { RuntimeConnectorRecoveryBanner } from './RuntimeConnectorRecoveryBanner.tsx';
import { RuntimeCompatibilityError } from '@/integrations/runtime/client.ts';
import { RuntimeUnavailableError } from '@/integrations/runtime/client.ts';
import { RuntimeConnectionPanel } from './RuntimeConnectionPanel.tsx';
import { connectionFor } from './connectionFixture.ts';
import { ASTRID_COMMANDS, installCommand, LOCAL_UPDATE_COMMAND, PINOKIO_UPDATE_INSTRUCTION } from './copy.ts';
import type { RuntimeConnectionValue } from '@/integrations/runtime/RuntimeConnectionProvider.tsx';

const connection = () => ({ isConnected: true, managedByPinokio: false } as RuntimeConnectionValue);
const calls = () => vi.mocked(fetch).mock.calls.map(([input, init]) => ({ url: String(input), method: init?.method ?? 'GET', body: init?.body }));

beforeEach(() => {
  harness.auth = { isAuthenticated: true };
  harness.connection = { isConnected: true, managedByPinokio: false, state: { status: 'connected' } };
  harness.instance = 'runtime-instance-a';
  harness.manager = null;
  harness.statusAvailable = true;
  harness.statusState = 'none';
  harness.statusReason = null;
  harness.origin = 'https://astrid.test';
  harness.operationId = null;
  harness.result = 'Update accepted.';
  harness.outcome = 'updated';
  harness.pageStale = false;
  harness.manifestRequired = false;
  harness.postPending = false;
  harness.releasePost = () => undefined;
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    let body: unknown;
    if (url.endsWith('/v1/health')) {
      body = {
        status: 'ok', protocol: 'workspace.v1', schema_digest: 'schema-test',
        runtime_instance_id: harness.instance, runtime_session_id: 'session-a', runtime_epoch: 1,
        release: 10, identity: { managed_by: harness.manager, release: 10 },
      };
    } else if (url.endsWith('/v1/update/status')) {
      body = {
        available: harness.statusAvailable, self_update: harness.statusAvailable, state: harness.statusState,
        ...(harness.statusReason ? { reason: harness.statusReason } : {}),
        ...(harness.operationId ? { operation_id: harness.operationId, result: harness.result } : {}),
        ...(harness.statusState === 'terminal' ? { outcome: harness.outcome } : {}),
      };
    } else if (url.endsWith('/v1/update') && method === 'POST') {
      if (harness.postPending) await new Promise<void>((resolve) => { harness.releasePost = resolve; });
      harness.operationId = '0123456789abcdef0123456789abcdef';
      harness.statusState = 'active';
      body = { accepted: true, state: 'accepted', operation_id: '0123456789abcdef0123456789abcdef', message: 'Update accepted.' };
    } else if (url === '/build.json') {
      body = { app: 'served-build', release: 11 };
    } else if (url === '/install-manifest.json') {
      body = { release: 11, version: renderedManifest.versions['11'], versions: Object.fromEntries(Object.entries(renderedManifest.versions).filter(([release]) => Number(release) <= 11)), ...(harness.manifestRequired ? { required: { release: 11, reason: 'Security fix' } } : {}) };
    } else if (url.includes('/v1/diagnostics')) {
      body = { report: 'Last update result: none\nInstaller transaction log:\n\nRetained back-end copies: 0 bytes' };
    } else {
      return new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify(body), {
      status: url.endsWith('/v1/update') && method === 'POST' ? 202 : 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// The same-origin launcher path: the page reads the launcher's status (a build flag), and the install type needs the Runtime identity.
describe('the same-origin launcher card waits for the install type', () => {
  const launcherBody = { app: 'a'.repeat(40), release: 10, servedApp: 'b'.repeat(40), servedRelease: 11, behind: true, self_update: true };
  const withLauncher = (health: () => Promise<Response> | Response) => {
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/__astrid/local-update-status')) return new Response(JSON.stringify(launcherBody), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/v1/health')) return health();
      return base(input, init);
    }));
  };
  beforeEach(() => {
    vi.stubEnv('VITE_ASTRID_LOCAL_UPDATE_STATUS', '1');
    harness.origin = '';
  });
  afterEach(() => vi.unstubAllEnvs());

  it('shows no shell command while the Runtime identity (and so the install type) is still unknown', async () => {
    withLauncher(() => new Promise<Response>(() => undefined));
    render(<AstridUpdatesSection isOpen />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(document.body.textContent).not.toMatch(/curl|irm |npm run update|--update/);
  });

  it('when the Runtime health cannot be read, shows no command, only the neutral check line, never the fully-local command', async () => {
    withLauncher(() => new Response('unavailable', { status: 503 }));
    render(<AstridUpdatesSection isOpen />);
    await screen.findByText('Could not check Astrid update status. Check your connection and try again.');
    expect(document.body.textContent).not.toMatch(/curl|irm |npm run update|--update/);
  });

  it('a Pinokio-managed fully local install gets the Pinokio instruction once the identity is known', async () => {
    // The connection does not know it is Pinokio; only the Runtime's own identity (health) says so.
    harness.manager = 'pinokio';
    harness.connection = { isConnected: true, managedByPinokio: false, state: { status: 'connected' } };
    withLauncher(() => new Response(JSON.stringify({ status: 'ok', protocol: 'workspace.v1', schema_digest: 'schema-test', runtime_instance_id: harness.instance, runtime_session_id: 'session-a', runtime_epoch: 1, identity: { managed_by: 'pinokio', release: 10 } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    render(<AstridUpdatesSection isOpen />);
    await screen.findAllByText(PINOKIO_UPDATE_INSTRUCTION);
    expect(document.body.textContent).not.toMatch(/curl|irm |npm run update|--update/);
  });
});

describe('installer update callers', () => {
  // A recovery the Runtime refuses as busy: no in-app Update, and the install type's own update instruction.
  // Hosted-origin Apps read the installer status route. Same-origin Apps (developer checkout, fully local) read the
  // launcher's status instead (localUpdateStatus, a build flag), which this harness does not drive.
  it.each([
    ['hosted astrid.haus', 'https://astrid.test', null, { command: installCommand('update') }],
    ['installer install', 'http://127.0.0.1:17340', null, { command: installCommand('update') }],
    ['Pinokio hosted', 'https://astrid.test', 'pinokio', { pinokio: true }],
    ['Windows, hosted astrid.haus', 'https://astrid.test', 'windows', { command: ASTRID_COMMANDS.windowsUpdate }],
  ] as const)('a recovery refused as busy, on %s: no in-app Update and the right update instruction', async (_name, origin, manager, expected) => {
    if (manager === 'windows') {
      vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows');
    }
    harness.origin = origin;
    // A Windows row is hosted and not Pinokio: the manager stays unset, but the platform is Windows.
    harness.manager = manager === 'windows' ? null : manager;
    harness.connection = { isConnected: true, managedByPinokio: manager === 'pinokio', state: { status: 'connected' } };
    harness.statusState = 'recovery-needed';
    harness.statusReason = 'busy';
    render(<AstridUpdatesSection isOpen />);
    if ('pinokio' in expected) {
      await screen.findAllByText(PINOKIO_UPDATE_INSTRUCTION);
      expect(document.body.textContent).not.toMatch(/curl|irm |npm run update|--update/);
    } else {
      await screen.findByRole('button', { name: 'Copy instructions for your agent' });
      expect(screen.getByText(expected.command, { exact: true })).toBeInTheDocument();
      if (expected.command !== LOCAL_UPDATE_COMMAND) expect(document.body.textContent).not.toContain('npm run update');
    }
    expect(screen.queryByRole('button', { name: /^Update( now)?$/ })).not.toBeInTheDocument();
  });

  it('removes execution after permission/auth loss and keeps both command options', async () => {
    const view = render(<AstridUpdatesSection isOpen />);
    const staleButton = await screen.findByRole('button', { name: 'Update now' });
    harness.auth = { isAuthenticated: false };
    harness.connection = { isConnected: false, managedByPinokio: false, state: { status: 'blocked' } };
    view.rerender(<AstridUpdatesSection isOpen />);
    expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy instructions for your agent' })).toBeInTheDocument();
    expect(screen.getByText('Run it yourself')).toBeInTheDocument();
    fireEvent.click(staleButton);
    await act(async () => { fireEvent.focus(window); });
    expect(calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST')).toHaveLength(0);
  });

  it('keeps both command options on an older Runtime without the F1 route', async () => {
    const original = vi.mocked(fetch).getMockImplementation()!;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith('/v1/update/status')) return new Response('{}', { status: 404 });
      return original(input, init);
    }));
    render(<AstridUpdatesSection isOpen />);
    await screen.findByRole('button', { name: 'Copy instructions for your agent' });
    expect(screen.getByText('Run it yourself')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();
    expect(calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST')).toHaveLength(0);
  });

  it('shares status reads across the quiet notice and Settings, and sends one empty POST for Update now', async () => {
    render(<>
      <QuietUpdateNotice connection={connection()} />
      <AstridUpdatesSection isOpen />
    </>);

    await screen.findAllByText('Update available: Astrid 0.0.11');
    const statusReads = calls().filter((call) => call.url.endsWith('/v1/update/status'));
    expect(statusReads.length).toBeGreaterThan(0);
    expect(statusReads.every((call) => call.method === 'GET')).toBe(true);
    expect(screen.getAllByRole('button', { name: 'Copy instructions for your agent' }).length).toBeGreaterThan(0);
    // An available update replaces the quiet Check for updates link.
    expect(screen.queryByRole('button', { name: 'Check for updates' })).not.toBeInTheDocument();
    expect(calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST')).toHaveLength(0);

    const updateNow = (await screen.findAllByRole('button', { name: 'Update now' })).at(-1)!;
    await act(async () => { fireEvent.click(updateNow); });
    await waitFor(() => expect(calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST')).toHaveLength(1));
    const post = calls().find((call) => call.url.endsWith('/v1/update') && call.method === 'POST');
    expect(post?.body).toBeUndefined();
    expect(calls().filter((call) => call.url.endsWith('/v1/update/status')).every((call) => call.method === 'GET')).toBe(true);
  });

  it('deduplicates simultaneous Update now clicks from Settings and the hard recovery card', async () => {
    harness.postPending = true;
    render(<>
      <QuietUpdateNotice connection={connection()} />
      <AstridUpdatesSection isOpen />
      <RuntimeConnectorRecoveryBanner error={new RuntimeCompatibilityError('schema', 'Update required', 'https://astrid.test/api/runtime')} onRetry={vi.fn()} />
      <RuntimeConnectionPanel connection={connectionFor({ status: 'update_needed' })} />
    </>);
    await screen.findAllByRole('button', { name: 'Update now' });
    const actions = screen.getAllByRole('button', { name: 'Update now' });
    expect(actions.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(actions[0]);
    fireEvent.click(actions[1]);
    await waitFor(() => expect(calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST')).toHaveLength(1));
    expect(calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST')[0].body).toBeUndefined();
    await act(async () => { harness.releasePost(); });
  });

  it.each([
    ['updated', 'Astrid updated. Reload to continue.'],
    ['rolled_back', 'The update did not finish. Astrid was restored to its previous version.'],
  ] as const)('refreshes on focus and reconnect, then confirms a matching %s result after remount and instance change', async (outcome, result) => {
    const view = render(<AstridUpdatesSection isOpen />);
    await screen.findByRole('button', { name: 'Update now' });
    const readsBeforeFocus = calls().filter((call) => call.url.endsWith('/v1/update/status')).length;
    await act(async () => { fireEvent.focus(window); });
    await waitFor(() => expect(calls().filter((call) => call.url.endsWith('/v1/update/status')).length).toBeGreaterThan(readsBeforeFocus));

    harness.auth = { isAuthenticated: false };
    harness.auth = { isAuthenticated: false };
    harness.connection = { isConnected: false, managedByPinokio: false, state: { status: 'not_running' } };
    view.rerender(<AstridUpdatesSection isOpen={false} />);
    const readsWhileDisconnected = calls().filter((call) => call.url.endsWith('/v1/update/status')).length;
    harness.auth = { isAuthenticated: true };
    harness.connection = { isConnected: true, managedByPinokio: false, state: { status: 'connected' } };
    view.rerender(<AstridUpdatesSection isOpen />);
    await waitFor(() => expect(calls().filter((call) => call.url.endsWith('/v1/update/status')).length).toBeGreaterThan(readsWhileDisconnected));

    fireEvent.click(await screen.findByRole('button', { name: 'Update now' }));
    await waitFor(() => expect(calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST')).toHaveLength(1));
    await waitFor(() => expect(screen.getByText('Update in progress. Astrid may disconnect while it restarts.')).toBeInTheDocument());
    expect(harness.statusState).toBe('active');
    harness.auth = { isAuthenticated: false };
    harness.connection = { isConnected: false, managedByPinokio: false, state: { status: 'not_running' } };
    view.rerender(<AstridUpdatesSection isOpen={false} />);
    const readsBeforeOfflineFocus = calls().filter((call) => call.url.endsWith('/v1/update/status')).length;
    await act(async () => { fireEvent.focus(window); });
    await waitFor(() => expect(calls().filter((call) => call.url.endsWith('/v1/update/status')).length).toBeGreaterThan(readsBeforeOfflineFocus));
    view.unmount();
    harness.instance = 'runtime-instance-b';
    harness.statusState = 'terminal';
    harness.result = result;
    harness.outcome = outcome;
    harness.auth = { isAuthenticated: true };
    harness.connection = { isConnected: true, managedByPinokio: false, state: { status: 'connected' } };
    render(<AstridUpdatesSection isOpen />);
    await waitFor(() => expect(screen.getByText('Astrid restarted. Reload when your drafts can be saved.')).toBeInTheDocument());
    expect(screen.getAllByText(outcome === 'updated' ? 'Astrid updated. Reload to continue.' : 'The update did not finish. Astrid was restored to its previous version.').length).toBeGreaterThan(0);
    expect(calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
  });

  it('re-reads the selected Runtime instance after a reconnect', async () => {
    const view = render(<AstridUpdatesSection isOpen />);
    await screen.findByRole('button', { name: 'Update now' });
    const healthReads = () => calls().filter((call) => call.url.endsWith('/v1/health')).length;
    const before = healthReads();
    harness.connection = { isConnected: false, managedByPinokio: false };
    view.rerender(<AstridUpdatesSection isOpen />);
    harness.instance = 'runtime-instance-b';
    harness.connection = { isConnected: true, managedByPinokio: false };
    view.rerender(<AstridUpdatesSection isOpen />);
    await waitFor(() => expect(healthReads()).toBeGreaterThan(before));
  });

  it.each([
    ['unauthenticated', () => { harness.auth = { isAuthenticated: false }; }],
    ['disconnected', () => { harness.connection = { isConnected: false, managedByPinokio: false }; }],
    ['Pinokio managed', () => { harness.connection = { isConnected: true, managedByPinokio: true }; }],
    ['source managed', () => { harness.manager = 'source'; }],
    ['launcher unavailable', () => { harness.statusAvailable = false; }],
    ['recovery required', () => { harness.statusState = 'recovery-needed'; }],
  ])('respects installer action availability and explicit recovery Update when %s', async (_label, configure) => {
    configure();
    render(<AstridUpdatesSection isOpen />);
    // Installer status is read only when the workspace is authenticated and the transport is up.
    const statusReadable = !['unauthenticated', 'disconnected'].includes(_label);
    if (statusReadable) await waitFor(() => expect(calls().some((call) => call.url.endsWith('/v1/update/status'))).toBe(true));
    if (_label === 'disconnected') await screen.findByText('Connect to Astrid before checking its release.');
    else if (_label === 'source managed') {
      // A source checkout has no release to install: the status line follows the resolver, which has no update to offer.
      await screen.findAllByText(/^Astrid is up to date/);
      expect(screen.queryByText(/Update available/)).not.toBeInTheDocument();
    } else if (_label === 'recovery required') {
      const recoveryCopy = 'Astrid needs recovery. Select Update to check the previous operation before continuing.';
      await screen.findAllByText(recoveryCopy);
      const update = screen.getByRole('button', { name: 'Update', exact: true });
      expect(update).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Update anyway' })).not.toBeInTheDocument();
      expect(calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST')).toHaveLength(0);
      fireEvent.click(update);
      await waitFor(() => expect(calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST')).toHaveLength(1));
    }
    else await screen.findAllByText('Update available: Astrid 0.0.11');
    if (!statusReadable) expect(calls().some((call) => call.url.endsWith('/v1/update/status'))).toBe(false);
    expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();
    const postCount = calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST').length;
    expect(postCount).toBe(_label === 'recovery required' ? 1 : 0);
  });

  it('keeps page-stale reload precedence over the available installer update', async () => {
    harness.pageStale = true;
    render(<RuntimeConnectorRecoveryBanner error={new RuntimeCompatibilityError('schema', 'Schema is unsupported', 'https://astrid.test/api/runtime')} onRetry={vi.fn()} />);
    await screen.findByRole('button', { name: 'Reload' });
    expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();
    expect(calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST')).toHaveLength(0);
  });

  it('uses Reload in Updates Settings when the page is stale', async () => {
    harness.pageStale = true;
    render(<AstridUpdatesSection isOpen />);
    await screen.findByRole('button', { name: 'Reload' });
    expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();
    expect(calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST')).toHaveLength(0);
  });

  it('shows a required reason through a connected recovery caller and keeps newer-than-served precedence', async () => {
    harness.manifestRequired = true;
    const recoveryError = new Error('Workspace discovery failed');
    render(<RuntimeConnectorRecoveryBanner error={recoveryError} onRetry={vi.fn()} />);
    await screen.findByText(/This update is required: Security fix/);
    expect(screen.getByRole('button', { name: 'Update now' })).toBeInTheDocument();
    cleanup();
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/v1/health')) return new Response(JSON.stringify({
        status: 'ok', protocol: 'workspace.v1', schema_digest: 'schema-test', runtime_instance_id: harness.instance,
        runtime_session_id: 'session-a', runtime_epoch: 1, release: 12, identity: { managed_by: null, release: 12 },
      }), { status: 200 });
      if (url.endsWith('/v1/update/status')) return new Response(JSON.stringify({ available: true, self_update: true, state: 'none' }), { status: 200 });
      if (url === '/build.json') return new Response(JSON.stringify({ app: 'served-build', release: 11 }), { status: 200 });
      if (url === '/install-manifest.json') return new Response(JSON.stringify({ release: 11 }), { status: 200 });
      return new Response('{}', { status: 200 });
    }));
    render(<RuntimeConnectorRecoveryBanner error={recoveryError} onRetry={vi.fn()} />);
    await screen.findByText(/newer than astrid\.haus/);
    expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();
    expect(calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST')).toHaveLength(0);
  });

  it('keeps Runtime-unreachable precedence over cached required and page-stale state', async () => {
    harness.manifestRequired = true;
    const view = render(<AstridUpdatesSection isOpen />);
    await screen.findByRole('button', { name: 'Update now' });
    harness.pageStale = true;
    view.rerender(<RuntimeConnectorRecoveryBanner error={new RuntimeUnavailableError(new Error('unreachable'), 'https://astrid.test/api/runtime')} onRetry={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reload' })).not.toBeInTheDocument();
    expect(calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST')).toHaveLength(0);
  });

  it('keeps status failures visible and does not turn them into an update action', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/v1/update/status')) return new Response('offline', { status: 503 });
      if (url.endsWith('/v1/health')) return new Response(JSON.stringify({
        status: 'ok', protocol: 'workspace.v1', schema_digest: 'schema-test',
        runtime_instance_id: harness.instance, runtime_session_id: 'session-a', runtime_epoch: 1,
        release: 10, identity: { managed_by: null, release: 10 },
      }), { status: 200 });
      if (url === '/build.json') return new Response(JSON.stringify({ app: 'served-build', release: 11 }), { status: 200 });
      if (url === '/install-manifest.json') return new Response(JSON.stringify({ release: 11 }), { status: 200 });
      return new Response('{}', { status: 200 });
    }));
    render(<AstridUpdatesSection isOpen />);
    await screen.findAllByText('Update available: an earlier version');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();
  });
});

describe('installer update while an agent turn runs', () => {
  const TURN_WARNING = 'An agent turn is running; updating will interrupt it';
  const postCount = () => calls().filter((call) => call.url.endsWith('/v1/update') && call.method === 'POST').length;
  const renderWithSession = (status: 'processing' | 'waiting_user') => {
    const client = new QueryClient();
    client.setQueryData(agentSessionQueryKey('session-1', 'project-1'), { id: 'session-1', status, turns: [], taskLinks: [] });
    return render(<QueryClientProvider client={client}><AstridUpdatesSection isOpen /></QueryClientProvider>);
  };

  it('sends Update now without a dialog when no agent turn is running', async () => {
    renderWithSession('waiting_user');
    fireEvent.click(await screen.findByRole('button', { name: 'Update now' }));
    await waitFor(() => expect(postCount()).toBe(1));
    expect(screen.queryByText(TURN_WARNING)).not.toBeInTheDocument();
  });

  it('sends Update now directly without an agent-turn confirmation', async () => {
    renderWithSession('processing');
    const updateNow = await screen.findByRole('button', { name: 'Update now' });
    expect(screen.queryByText(TURN_WARNING)).not.toBeInTheDocument();
    fireEvent.click(updateNow);
    await waitFor(() => expect(postCount()).toBe(1));
    expect(screen.queryByText(TURN_WARNING)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Update anyway' })).not.toBeInTheDocument();
  });

  it('does not automatically post or expose legacy agent-turn controls', async () => {
    renderWithSession('processing');
    await screen.findByRole('button', { name: 'Update now' });
    expect(screen.queryByText(TURN_WARNING)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Wait' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Update anyway' })).not.toBeInTheDocument();
    expect(postCount()).toBe(0);
  });

  it('uses the normal Update action instead of an Update anyway bypass', async () => {
    renderWithSession('processing');
    const updateNow = await screen.findByRole('button', { name: 'Update now' });
    expect(screen.queryByRole('button', { name: 'Update anyway' })).not.toBeInTheDocument();
    fireEvent.click(updateNow);
    await waitFor(() => expect(postCount()).toBe(1));
    expect(screen.queryByText(TURN_WARNING)).not.toBeInTheDocument();
  });
});
