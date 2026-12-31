// @vitest-environment-options {"url":"http://127.0.0.1:5180/tools/video-editor"}
import React, { useEffect, useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setRuntimeOrigin } from '@/integrations/runtime/connection.ts';
import {
  RuntimeConnectionGate,
  RuntimeConnectionProvider,
  useRuntimeConnection,
  type RuntimeConnectionValue,
  type RuntimeGateLoss,
} from '@/integrations/runtime/RuntimeConnectionProvider.tsx';
import { RUNTIME_SCHEMA_DIGEST } from '@/integrations/runtime/contract-metadata.ts';
import { LOCAL_WORKSPACE_ENTRY_META_NAME } from '@/app/localWorkspaceWitness.ts';
import { LOCAL_WORKSPACE_ORIGIN_HEADER } from '@/integrations/runtime/workspaceRuntimeConfig.ts';
import { isRecoveryCardShowing, useOnRecoveryCardCleared, useRecoveryCardShowing } from '@/integrations/runtime/recoveryCard.ts';
import { RuntimeConnectorRecoveryBanner } from '@/shared/components/RuntimeConnection/RuntimeConnectorRecoveryBanner.tsx';
import { EditorConnectionPanel, RuntimeDocumentBoundary } from './RuntimeDocumentBoundary.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.head.querySelector(`meta[name="${LOCAL_WORKSPACE_ENTRY_META_NAME}"]`)?.remove();
});

describe('editor gate: the local (same-origin) path', () => {
  it('never touches navigator.permissions, never fetches, and shows no step', () => {
    setRuntimeOrigin({});
    const query = vi.fn();
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query } });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    render(
      <RuntimeConnectionProvider>
        <RuntimeConnectionGate panel={(connection, exit) => <EditorConnectionPanel connection={connection} exit={exit} />}>
          <div data-testid="editor" />
        </RuntimeConnectionGate>
      </RuntimeConnectionProvider>,
    );
    expect(screen.getByTestId('editor')).toBeInTheDocument();
    expect(screen.queryByTestId('runtime-not-connected')).not.toBeInTheDocument();
    expect(query).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

/** The launcher's own witness: the one serve-time declaration that makes this document a local workspace. */
function declareLocalWorkspace(): void {
  const meta = document.createElement('meta');
  meta.name = LOCAL_WORKSPACE_ENTRY_META_NAME;
  meta.content = '1';
  document.head.append(meta);
}

interface FakeLocalWorkspace {
  /** Every URL the page read, in order: the evidence that a fence stopped the reading. */
  readonly calls: string[];
  /** The launcher's config: the identity it declares. */
  readonly declared: { actorId: string; realmId: string; runtimeInstanceId: string };
  /** What the Runtime answers, switchable between readings. */
  readonly served: { config: boolean; health: boolean; schemaDigest: string; realmId: string; instanceId: string; packHost: 'running' | 'failed' | null };
  /** The identity the editor's clients bound to when the page booted: what the launcher declared then. */
  readonly pageIdentity: () => Promise<{ actorId: string; realmId: string; runtimeInstanceId: string } | undefined>;
  readonly fetchImpl: typeof fetch;
}

/** The launcher's config and the Runtime's own answers, each switchable between readings. */
function fakeLocalWorkspace(): FakeLocalWorkspace {
  const calls: string[] = [];
  const declared = { actorId: 'actor-a', realmId: 'realm-a', runtimeInstanceId: 'instance-1' };
  const served: FakeLocalWorkspace['served'] = { config: true, health: true, schemaDigest: RUNTIME_SCHEMA_DIGEST, realmId: 'realm-a', instanceId: 'instance-1', packHost: null };
  const booted = { ...declared };
  const json = (body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', ...headers } });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('/runtime-config/v1/workspace.json')) {
      return served.config
        ? json({ schemaVersion: 1, ...declared, endpoint: 'http://127.0.0.1:17340' },
          { [LOCAL_WORKSPACE_ORIGIN_HEADER]: window.location.origin })
        : new Response(null, { status: 404 });
    }
    if (url.endsWith('/v1/health')) {
      // A closed port: the CORS-less follow-up that tells a refusal from nothing listening fails too.
      if (!served.health) throw new TypeError('Failed to fetch');
      return json({
        status: 'ok', protocol: 'workspace.v1', schema_digest: served.schemaDigest, runtime_instance_id: served.instanceId,
        ...(served.packHost === null ? {} : {
          services: [{ name: 'pack-host', state: served.packHost, last_exit: null, restart_count: 2, reason: served.packHost === 'failed' ? 'cleanup_failed' : null }],
        }),
      });
    }
    if (url.endsWith('/v1/realm')) return json({ realm_id: served.realmId, display_name: 'Local workspace' });
    throw new Error(`unexpected request ${url}${init?.mode ?? ''}`);
  }) as unknown as typeof fetch;
  return { calls, declared, served, pageIdentity: async () => booted, fetchImpl };
}

interface Observation {
  value: RuntimeConnectionValue | null;
  losses: RuntimeGateLoss[];
  /** What the page looked like at the instant a loss was reported, before React could render the fence. */
  atFire: { reason: RuntimeGateLoss; connected: boolean; inert: boolean }[];
}

function observe(): Observation {
  return { value: null, losses: [], atFire: [] };
}

function Watch({ observed }: { readonly observed: Observation }) {
  const connection = useRuntimeConnection();
  useEffect(() => { observed.value = connection; });
  const { subscribeGateLoss } = connection;
  useEffect(() => subscribeGateLoss((reason) => {
    const editor = document.querySelector('[data-testid="editor"]');
    observed.losses.push(reason);
    observed.atFire.push({
      reason,
      connected: observed.value?.isConnected === true,
      inert: editor !== null && editor.closest('[inert]') !== null,
    });
  }), [subscribeGateLoss]);
  return null;
}

let editorMounts = 0;

/** An editor with state to lose: the draft it holds and its React identity are the evidence a fence must not cost. */
function Editor() {
  const [draft, setDraft] = useState('draft');
  useEffect(() => { editorMounts += 1; }, []);
  return <div data-testid="editor"><input aria-label="draft" value={draft} onChange={(event) => setDraft(event.currentTarget.value)} /></div>;
}

/** The real editor composition: the boot provider, the editor's own boundary, its panel, and the app beneath it. */
function renderEditor(workspace: FakeLocalWorkspace, observed: Observation) {
  return render(
    <MemoryRouter initialEntries={['/tools/video-editor']}>
      <RuntimeConnectionProvider fetchImpl={workspace.fetchImpl} pageIdentity={workspace.pageIdentity} pollIntervalMs={20}>
        <RuntimeDocumentBoundary>
          <Editor />
          <Watch observed={observed} />
        </RuntimeDocumentBoundary>
      </RuntimeConnectionProvider>
    </MemoryRouter>,
  );
}

/** The panel is drawn over the app until it has shown it connected, then leaves in its own time (about 1.6s). */
async function panelLeft() {
  await waitFor(() => expect(screen.queryByTestId('runtime-not-connected')).toBeNull(), { timeout: 5000 });
}

const editorNode = () => screen.getByTestId('editor');
const draftValue = () => (screen.getByLabelText('draft') as HTMLInputElement).value;
const inertWrapper = () => editorNode().closest('[inert]');
const setupBlock = () => document.querySelector('[aria-label="Astrid setup"]');
const installCommand = () => document.body.textContent?.includes('curl -fsSL https://astrid.haus/install') ?? false;

/** Settles every polling trigger the tests use, so a fence can be shown to have stopped the reading. */
async function quiet(ms = 80) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

beforeEach(() => {
  setRuntimeOrigin({});
  editorMounts = 0;
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  );
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
});

describe('editor gate: a declared local workspace', () => {
  it('gates the editor with the launcher, reads its identity, and asks the browser for nothing', async () => {
    declareLocalWorkspace();
    const workspace = fakeLocalWorkspace();
    const permissionQuery = vi.fn(async () => ({ state: 'prompt', onchange: null }));
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: permissionQuery } });
    const observed = observe();

    renderEditor(workspace, observed);

    await waitFor(() => expect(editorNode()).toBeInTheDocument());
    expect(observed.value?.gated).toBe(true);
    expect(observed.value?.localWorkspace).toBe(true);
    expect(observed.value?.binding).toEqual({ actorId: 'actor-a', realmId: 'realm-a', runtimeInstanceId: 'instance-1' });
    expect(observed.value?.isConnected).toBe(true);
    expect(observed.value?.gateLoss).toBeNull();
    expect(permissionQuery).not.toHaveBeenCalled();
    expect(workspace.calls.some((url) => url.includes('/runtime-config/v1/workspace.json'))).toBe(true);
    expect(installCommand()).toBe(false);
    expect(setupBlock()).toBeNull();
    expect(observed.losses).toEqual([]);
  });

  it('shows local retry and restart guidance when the launcher has no Astrid, never install help or a tour', async () => {
    declareLocalWorkspace();
    const workspace = fakeLocalWorkspace();
    workspace.served.health = false;
    const permissionQuery = vi.fn(async () => ({ state: 'prompt', onchange: null }));
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: permissionQuery } });
    const observed = observe();

    renderEditor(workspace, observed);

    await waitFor(() => expect(screen.getByTestId('runtime-not-connected')).toHaveAttribute('data-state', 'local_unavailable'));
    expect(screen.getByRole('button', { name: 'Retry connection' })).toBeInTheDocument();
    expect(screen.getByText('Restart your local launcher, or the Astrid Runtime it started, then retry.')).toBeInTheDocument();
    // Nothing here installs Astrid, offers the tour, or asks the browser: the launcher owns this Runtime.
    expect(installCommand()).toBe(false);
    expect(setupBlock()).toBeNull();
    expect(screen.queryByRole('button', { name: /Back/ })).toBeNull();
    expect(screen.queryByText(/Opening your project/)).toBeNull();
    expect(editorNode).toThrow();
    expect(permissionQuery).not.toHaveBeenCalled();
    // Nothing was ever connected, so no invalidation is reported.
    expect(observed.losses).toEqual([]);

    // The launcher starts its Astrid: the same page connects by itself.
    workspace.served.health = true;
    await waitFor(() => expect(editorNode()).toBeInTheDocument());
    expect(observed.value?.binding).toEqual({ actorId: 'actor-a', realmId: 'realm-a', runtimeInstanceId: 'instance-1' });
  });

  it('reports the outage as it happens, keeps the editor and its draft, and resumes it in place', async () => {
    declareLocalWorkspace();
    const workspace = fakeLocalWorkspace();
    const observed = observe();
    renderEditor(workspace, observed);

    await waitFor(() => expect(observed.value?.isConnected).toBe(true));
    await panelLeft();
    const editor = editorNode();
    const draft = screen.getByLabelText('draft');
    fireEvent.change(draft, { target: { value: 'typed draft' } });
    expect(inertWrapper()).toBeNull();

    // The launcher's Astrid stops answering.
    workspace.served.health = false;
    await waitFor(() => expect(observed.losses).toEqual(['unavailable']));
    // It was reported at the moment of the invalidation, before React had re-rendered the fence.
    expect(observed.atFire).toEqual([{ reason: 'unavailable', connected: true, inert: false }]);
    expect(observed.value?.gateLoss).toBe('unavailable');
    expect(observed.value?.isConnected).toBe(false);
    // The accepted binding is kept for the comparison, and the editor is held inert rather than unmounted.
    expect(observed.value?.binding).toEqual({ actorId: 'actor-a', realmId: 'realm-a', runtimeInstanceId: 'instance-1' });
    expect(editorNode()).toBe(editor);
    expect(draftValue()).toBe('typed draft');
    expect(inertWrapper()).not.toBeNull();
    expect(await screen.findByRole('button', { name: 'Retry connection' })).toBeInTheDocument();

    // The same Runtime answers again: the editor resumes where it was, without a remount.
    workspace.served.health = true;
    await waitFor(() => expect(observed.value?.isConnected).toBe(true));
    expect(observed.value?.gateLoss).toBeNull();
    expect(observed.losses).toEqual(['unavailable']);
    expect(editorNode()).toBe(editor);
    expect(draftValue()).toBe('typed draft');
    expect(editorMounts).toBe(1);
    await panelLeft();
  });

  it('fences a restarted Runtime on the same realm with instance-changed, and never resumes it silently', async () => {
    declareLocalWorkspace();
    const workspace = fakeLocalWorkspace();
    const observed = observe();
    renderEditor(workspace, observed);

    await waitFor(() => expect(observed.value?.isConnected).toBe(true));
    await panelLeft();
    const editor = editorNode();
    fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'kept work' } });

    // The launcher's Astrid restarted: same realm and actor, another instance.
    workspace.declared.runtimeInstanceId = 'instance-2';
    workspace.served.instanceId = 'instance-2';
    await waitFor(() => expect(observed.losses).toEqual(['instance-changed']));
    expect(observed.atFire[0]).toEqual({ reason: 'instance-changed', connected: true, inert: false });
    expect(observed.value?.gateLoss).toBe('instance-changed');
    expect(observed.value?.isConnected).toBe(false);
    expect(editorNode()).toBe(editor);
    expect(draftValue()).toBe('kept work');
    expect(await screen.findByRole('heading', { name: 'Astrid restarted' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry connection' })).toBeNull();
    expect(installCommand()).toBe(false);

    // Nothing reads on, and nothing rebinds the page to the new instance.
    const reads = workspace.calls.length;
    await quiet();
    expect(workspace.calls.length).toBe(reads);
    expect(observed.losses).toEqual(['instance-changed']);
    expect(observed.value?.isConnected).toBe(false);
  });

  it('fences a switched realm and a switched actor, naming the workspace change rather than adopting it', async () => {
    declareLocalWorkspace();
    const workspace = fakeLocalWorkspace();
    const observed = observe();
    renderEditor(workspace, observed);

    await waitFor(() => expect(observed.value?.isConnected).toBe(true));
    workspace.declared.realmId = 'realm-b';
    workspace.served.realmId = 'realm-b';
    await waitFor(() => expect(observed.losses).toEqual(['realm-changed']));
    expect(observed.value?.gateLoss).toBe('realm-changed');
    expect(observed.value?.isConnected).toBe(false);
    expect(await screen.findByRole('heading', { name: 'This launcher serves a different workspace' })).toBeInTheDocument();
    expect(editorNode()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('fences a switched actor the same way, keeping the editor it was holding', async () => {
    declareLocalWorkspace();
    const workspace = fakeLocalWorkspace();
    const observed = observe();
    renderEditor(workspace, observed);

    await waitFor(() => expect(observed.value?.isConnected).toBe(true));
    const editor = editorNode();
    workspace.declared.actorId = 'actor-b';
    await waitFor(() => expect(observed.losses).toEqual(['actor-changed']));
    expect(observed.value?.gateLoss).toBe('actor-changed');
    expect(observed.value?.isConnected).toBe(false);
    expect(editorNode()).toBe(editor);
    expect(inertWrapper()).not.toBeNull();
    expect(await screen.findByRole('heading', { name: 'This launcher serves a different workspace' })).toBeInTheDocument();
  });

  it('shows local update and restart guidance for an incompatible Runtime, and recovers when it is updated', async () => {
    declareLocalWorkspace();
    const workspace = fakeLocalWorkspace();
    const observed = observe();
    renderEditor(workspace, observed);

    await waitFor(() => expect(observed.value?.isConnected).toBe(true));
    workspace.served.schemaDigest = 'sha256:stale-runtime';
    await waitFor(() => expect(observed.losses).toEqual(['incompatible']));
    expect(observed.value?.gateLoss).toBe('incompatible');
    expect(await screen.findByRole('heading', { name: 'Update Astrid on this computer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry connection' })).toBeInTheDocument();
    expect(installCommand()).toBe(false);
    expect(setupBlock()).toBeNull();

    workspace.served.schemaDigest = RUNTIME_SCHEMA_DIGEST;
    await waitFor(() => expect(observed.value?.isConnected).toBe(true));
    expect(observed.losses).toEqual(['incompatible']);
  });
});

describe('editor gate: a failed pack-host service on a declared local workspace', () => {
  const warning = () => screen.queryByTestId('runtime-host-warning');
  const countOf = (workspace: FakeLocalWorkspace, suffix: string) => workspace.calls.filter((url) => url.endsWith(suffix)).length;

  it('warns in the connected editor without touching the draft, adds no poller, and clears on same-instance recovery', async () => {
    declareLocalWorkspace();
    const workspace = fakeLocalWorkspace();
    workspace.served.packHost = 'running';
    const observed = observe();
    renderEditor(workspace, observed);

    await waitFor(() => expect(observed.value?.isConnected).toBe(true));
    await panelLeft();
    const editor = editorNode();
    fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'typed draft' } });
    expect(warning()).toBeNull();
    expect(observed.value?.packHostFailed).toBe(false);

    // Top-level health stays ok; only the pack-host service failed (cleanup_failed).
    workspace.served.packHost = 'failed';
    expect(await screen.findByTestId('runtime-host-warning')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Local rendering is unavailable' })).toBeInTheDocument();
    expect(screen.getByText(/Editing is still available/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download diagnostics' })).toBeInTheDocument();
    expect(observed.value?.packHostFailed).toBe(true);
    // The editor was not fenced, reset, remounted or reloaded, and no install instruction appeared.
    expect(observed.value?.isConnected).toBe(true);
    expect(observed.value?.gateLoss).toBeNull();
    expect(observed.losses).toEqual([]);
    expect(editorNode()).toBe(editor);
    expect(draftValue()).toBe('typed draft');
    expect(inertWrapper()).toBeNull();
    expect(editorMounts).toBe(1);
    expect(screen.queryByTestId('runtime-not-connected')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Astrid restarted' })).toBeNull();
    expect(installCommand()).toBe(false);
    expect(setupBlock()).toBeNull();
    expect(isRecoveryCardShowing()).toBe(false);

    // The warning rides the provider's own re-reading: one health read per launcher read, never a second poller.
    await quiet(120);
    const configReads = countOf(workspace, '/runtime-config/v1/workspace.json');
    const healthReads = countOf(workspace, '/v1/health');
    expect(configReads).toBeGreaterThan(2);
    expect(Math.abs(healthReads - configReads)).toBeLessThanOrEqual(1);
    expect(workspace.calls.every((url) => /\/(workspace\.json|v1\/health|v1\/realm)$/.test(url))).toBe(true);

    // The same instance recovers: the warning clears in place.
    workspace.served.packHost = 'running';
    await waitFor(() => expect(warning()).toBeNull());
    expect(observed.value?.packHostFailed).toBe(false);
    expect(editorNode()).toBe(editor);
    expect(draftValue()).toBe('typed draft');
    expect(editorMounts).toBe(1);
    expect(observed.losses).toEqual([]);
  });

  it('is shown from the first connection when the host is already failed', async () => {
    declareLocalWorkspace();
    const workspace = fakeLocalWorkspace();
    workspace.served.packHost = 'failed';
    const observed = observe();
    renderEditor(workspace, observed);
    await waitFor(() => expect(observed.value?.isConnected).toBe(true));
    expect(await screen.findByTestId('runtime-host-warning')).toBeInTheDocument();
    expect(editorNode()).toBeInTheDocument();
  });

  it('gives way to an outage, and returns on the same instance if the host is still failed', async () => {
    declareLocalWorkspace();
    const workspace = fakeLocalWorkspace();
    workspace.served.packHost = 'failed';
    const observed = observe();
    renderEditor(workspace, observed);
    await waitFor(() => expect(observed.value?.isConnected).toBe(true));
    const editor = editorNode();
    fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'kept' } });
    await screen.findByTestId('runtime-host-warning');

    workspace.served.health = false;
    await waitFor(() => expect(observed.losses).toEqual(['unavailable']));
    expect(await screen.findByRole('button', { name: 'Retry connection' })).toBeInTheDocument();
    expect(warning()).toBeNull();
    expect(observed.value?.packHostFailed).toBeFalsy();
    expect(editorNode()).toBe(editor);

    workspace.served.health = true;
    await waitFor(() => expect(observed.value?.isConnected).toBe(true));
    expect(await screen.findByTestId('runtime-host-warning')).toBeInTheDocument();
    expect(draftValue()).toBe('kept');
    expect(editorMounts).toBe(1);
  });

  it('gives way to a real identity loss, which only a reload clears, and never shows beside it', async () => {
    declareLocalWorkspace();
    const workspace = fakeLocalWorkspace();
    workspace.served.packHost = 'failed';
    const observed = observe();
    renderEditor(workspace, observed);
    await waitFor(() => expect(observed.value?.isConnected).toBe(true));
    const editor = editorNode();
    fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'kept work' } });
    await screen.findByTestId('runtime-host-warning');

    workspace.declared.runtimeInstanceId = 'instance-2';
    workspace.served.instanceId = 'instance-2';
    await waitFor(() => expect(observed.losses).toEqual(['instance-changed']));
    expect(await screen.findByRole('heading', { name: 'Astrid restarted' })).toBeInTheDocument();
    expect(warning()).toBeNull();
    expect(editorNode()).toBe(editor);
    expect(draftValue()).toBe('kept work');

    // Nothing rebinds to the new instance, and the warning does not come back beside the restart card.
    workspace.served.packHost = 'failed';
    await quiet(80);
    expect(warning()).toBeNull();
    expect(observed.losses).toEqual(['instance-changed']);
  });
});

let refetches = 0;
let retried = 0;

/**
 * The timeline shell's own contract with the recovery signal (`TimelineEditorShellCore`): a failed refetch keeps the
 * loaded timeline on screen while the connection card is up, and the failed read is retried when the card clears.
 */
function TimelineShell() {
  const recoveryShowing = useRecoveryCardShowing();
  const [loadError, setLoadError] = useState<Error | null>(null);
  useOnRecoveryCardCleared(() => {
    if (loadError) {
      retried += 1;
      setLoadError(null);
    }
  });
  return (
    <div data-testid="editor">
      <div data-testid="timeline">loaded timeline</div>
      <button type="button" onClick={() => { refetches += 1; setLoadError(new Error('bridge unreachable')); }}>Refetch</button>
      {loadError && !recoveryShowing ? <div data-testid="timeline-load-error">Unable to load this timeline</div> : null}
      {loadError ? <RuntimeConnectorRecoveryBanner error={loadError} onRetry={() => undefined} /> : null}
    </div>
  );
}

function renderTimeline(workspace: FakeLocalWorkspace) {
  return render(
    <MemoryRouter initialEntries={['/tools/video-editor']}>
      <RuntimeConnectionProvider fetchImpl={workspace.fetchImpl} pageIdentity={workspace.pageIdentity} pollIntervalMs={20}>
        <RuntimeDocumentBoundary><TimelineShell /></RuntimeDocumentBoundary>
      </RuntimeConnectionProvider>
    </MemoryRouter>,
  );
}

describe('editor gate: a local outage owns the recovery signal', () => {
  beforeEach(() => {
    refetches = 0;
    retried = 0;
  });

  it('keeps the loaded timeline and its own banner quiet through an outage that spans a refetch, then retries on the same binding', async () => {
    declareLocalWorkspace();
    const workspace = fakeLocalWorkspace();
    vi.stubGlobal('fetch', workspace.fetchImpl);
    renderTimeline(workspace);

    await waitFor(() => expect(screen.getByTestId('timeline')).toBeInTheDocument());
    await panelLeft();
    expect(isRecoveryCardShowing()).toBe(false);

    workspace.served.health = false;
    await waitFor(() => expect(isRecoveryCardShowing()).toBe(true));
    expect(await screen.findByRole('button', { name: 'Retry connection' })).toBeInTheDocument();

    // The refetch that fails during the outage: the person sees the connection panel, not a second error or dialog.
    fireEvent.click(screen.getByRole('button', { name: 'Refetch' }));
    await quiet(30);
    expect(refetches).toBe(1);
    expect(screen.getByTestId('timeline')).toBeInTheDocument();
    expect(screen.queryByTestId('timeline-load-error')).toBeNull();
    expect(screen.queryByTestId('runtime-connector-alert')).toBeNull();
    expect(retried).toBe(0);

    workspace.served.health = true;
    await waitFor(() => expect(isRecoveryCardShowing()).toBe(false));
    expect(retried).toBe(1);
    expect(screen.getByTestId('timeline')).toBeInTheDocument();
    await panelLeft();
  });

  it('stays quiet behind an identity fence, which only a reload clears, and never retries onto the other workspace', async () => {
    declareLocalWorkspace();
    const workspace = fakeLocalWorkspace();
    vi.stubGlobal('fetch', workspace.fetchImpl);
    renderTimeline(workspace);

    await waitFor(() => expect(screen.getByTestId('timeline')).toBeInTheDocument());
    await panelLeft();
    workspace.declared.runtimeInstanceId = 'instance-2';
    workspace.served.instanceId = 'instance-2';
    await waitFor(() => expect(isRecoveryCardShowing()).toBe(true));
    expect(await screen.findByRole('heading', { name: 'Astrid restarted' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Refetch' }));
    await quiet(120);
    expect(isRecoveryCardShowing()).toBe(true);
    expect(screen.getByTestId('timeline')).toBeInTheDocument();
    expect(screen.queryByTestId('timeline-load-error')).toBeNull();
    expect(screen.queryByTestId('runtime-connector-alert')).toBeNull();
    expect(retried).toBe(0);
  });
});
