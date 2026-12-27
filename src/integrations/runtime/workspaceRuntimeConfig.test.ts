import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RUNTIME_SCHEMA_DIGEST, RUNTIME_TARGETED_EXECUTION_CAPABILITY } from './contract-metadata.ts';
import { readWorkspaceRuntimeConfig } from '../../../scripts/runtime-discovery-proxy.mjs';

const baked = { actorId: 'baked-actor', realmId: 'baked-realm', runtimeInstanceId: 'baked-instance' };
const live = { actorId: 'live-actor', realmId: 'live-realm', runtimeInstanceId: 'live-instance' };
const scopes = ['handshake', 'projects:read', 'projects:write', 'objects:read', 'objects:write', 'tasks:read', 'tasks:write'];

function runtimeFetch(config: unknown, runtime = live) {
  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const requestedPath = new URL(String(input), window.location.origin).pathname;
    calls.push(requestedPath);
    const path = requestedPath.replace('/api/astrid/', '/api/runtime/');
    if (path === '/runtime-config/v1/workspace.json') {
      return config === null
        ? new Response('missing', { status: 404 })
        : new Response(JSON.stringify(config), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const body = path === '/api/runtime/v1/health'
      ? { status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST,
          runtime_instance_id: runtime.runtimeInstanceId, runtime_session_id: `session-${runtime.runtimeInstanceId}` }
      : path === '/api/runtime/v1/handshake'
        ? { protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, actor_id: runtime.actorId, realm_id: runtime.realmId, session_id: 'test', scopes, capabilities: [RUNTIME_TARGETED_EXECUTION_CAPABILITY] }
        : path === '/api/runtime/v1/projects'
          ? { items: [{ project_id: 'project', realm_id: runtime.realmId, slug: 'film', name: 'Film' }], next_cursor: null }
          : path === '/api/runtime/v1/projects/project/timelines'
            ? { items: [{ timeline_id: 'main', project_id: 'project' }], next_cursor: null }
            : { realm_id: runtime.realmId, display_name: 'Test realm', version: 1, created_at: '2026-01-01T00:00:00Z' };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

beforeEach(() => vi.resetModules());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('workspace Runtime launch binding', () => {
  it('catalogs follow a moved local Runtime without rebinding an existing timeline writer', async () => {
    const { AstridRuntimeClient } = await import('./client.ts');
    const config = { schemaVersion: 1, endpoint: 'http://127.0.0.1:17890', ...live };
    const runtime = { ...live };
    const calls = runtimeFetch(config, runtime);
    const writer = new AstridRuntimeClient();
    await writer.ensureSession();
    const catalog = new AstridRuntimeClient({ readOnly: true });
    await expect(catalog.listProjects()).resolves.toMatchObject([{ project_id: 'project' }]);
    await expect(catalog.listTimelines('project')).resolves.toEqual([{ timeline_id: 'main', project_id: 'project' }]);

    config.endpoint = 'http://127.0.0.1:17891';
    config.runtimeInstanceId = runtime.runtimeInstanceId = 'restarted-instance';
    await expect(catalog.listProjects()).resolves.toMatchObject([{ project_id: 'project' }]);
    await expect(catalog.listTimelines('project')).resolves.toEqual([{ timeline_id: 'main', project_id: 'project' }]);
    expect((await catalog.ensureSession()).health.runtime_instance_id).toBe('restarted-instance');
    expect(calls.filter((path) => path === '/api/runtime/v1/handshake')).toHaveLength(3);

    await expect(writer.updateProject('project', 'draft-write', 1, undefined, {}))
      .rejects.toThrow('Runtime restarted—relaunch workspace');
    await expect(catalog.updateProject('project', 'catalog-write', 1, undefined, {}))
      .rejects.toThrow('read-only');
    expect(calls).not.toContain('/api/runtime/v1/projects/project');
  });

  it('does not replay a bound catalog read across a restart, but rediscovers on the next read', async () => {
    const { AstridRuntimeClient } = await import('./client.ts');
    const config = { schemaVersion: 1, endpoint: 'http://127.0.0.1:17890', ...live };
    const runtime = { ...live };
    runtimeFetch(config, runtime);
    const baseFetch = globalThis.fetch;
    const observed: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), window.location.origin);
      if (url.pathname === '/api/runtime/v1/projects') {
        observed.push(JSON.parse(url.searchParams.get('expected_authority') ?? 'null'));
        if (observed.length === 1) {
          config.endpoint = 'http://127.0.0.1:17891';
          config.runtimeInstanceId = runtime.runtimeInstanceId = 'restarted-instance';
          return new Response(JSON.stringify({ code: 'runtime_unavailable', message: 'old endpoint stopped' }), { status: 503 });
        }
      }
      return baseFetch(input, init);
    }));
    const catalog = new AstridRuntimeClient({ readOnly: true });
    await expect(catalog.listProjects()).rejects.toMatchObject({ status: 503, code: 'runtime_unavailable' });
    const authority = (instance: string) => ({
      actor_id: live.actorId, realm_id: live.realmId, runtime_instance_id: instance, runtime_session_id: `session-${instance}`,
    });
    expect(observed).toEqual([authority(live.runtimeInstanceId)]);
    await expect(catalog.listProjects()).resolves.toMatchObject([{ project_id: 'project' }]);
    expect(observed).toEqual([authority(live.runtimeInstanceId), authority('restarted-instance')]);
    expect((await catalog.ensureSession()).health.runtime_instance_id).toBe('restarted-instance');
  });

  it('re-resolves discovery and retries the unbound workspace selection once after a move', async () => {
    const { AstridRuntimeClient } = await import('./client.ts');
    const config = { schemaVersion: 1, endpoint: 'http://127.0.0.1:17890', ...live };
    const runtime = { ...live };
    const calls = runtimeFetch(config, runtime);
    const baseFetch = globalThis.fetch;
    let attempts = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (new URL(String(input), window.location.origin).pathname !== '/api/runtime/v1/projects/selection') {
        return baseFetch(input, init);
      }
      if (++attempts === 1) {
        config.endpoint = 'http://127.0.0.1:17891';
        config.runtimeInstanceId = runtime.runtimeInstanceId = 'restarted-instance';
        return new Response(JSON.stringify({ code: 'runtime_unavailable', message: 'old endpoint stopped' }), { status: 503 });
      }
      const timestamp = '2026-01-01T00:00:00Z';
      return Response.json({
        scope: 'workspace', actor_id: runtime.actorId, updated_at: timestamp,
        project: {
          project_id: 'project', realm_id: runtime.realmId, slug: 'film', name: 'Film',
          metadata: {}, version: 1, created_at: timestamp, updated_at: timestamp,
        },
      });
    }));
    const catalog = new AstridRuntimeClient({ readOnly: true });
    await expect(catalog.currentWorkspaceProjectId()).resolves.toBe('project');
    expect(attempts).toBe(2);
    expect(calls.filter(path => path === '/api/runtime/v1/handshake')).toHaveLength(2);
    expect((await catalog.ensureSession()).health.runtime_instance_id).toBe('restarted-instance');
  });

  it('does not let a catalog follow discovery into a different realm', async () => {
    const { AstridRuntimeClient } = await import('./client.ts');
    const config = { schemaVersion: 1, endpoint: 'http://127.0.0.1:17890', ...live };
    const runtime = { ...live };
    runtimeFetch(config, runtime);
    const catalog = new AstridRuntimeClient({ readOnly: true });
    await catalog.listProjects();
    config.realmId = runtime.realmId = 'another-realm';
    await expect(catalog.listProjects()).rejects.toThrow('changed the selected actor or realm');
  });

  it('renegotiates both native editor transports after local discovery moves', async () => {
    const { assertNativeEditorConnection } = await import('../astrid/nativeEditorConnection.ts');
    const config = { schemaVersion: 1, endpoint: 'http://127.0.0.1:17890', ...live };
    const runtime = { ...live };
    const calls = runtimeFetch(config, runtime);
    await assertNativeEditorConnection();
    config.endpoint = 'http://127.0.0.1:17891';
    config.runtimeInstanceId = runtime.runtimeInstanceId = 'restarted-instance';
    await expect(assertNativeEditorConnection()).resolves.toBeUndefined();
    expect(calls.filter((path) => path === '/api/runtime/v1/handshake')).toHaveLength(2);
    expect(calls.filter((path) => path === '/api/astrid/v1/handshake')).toHaveLength(2);
  });

  it('loads runtime config before the first Runtime call and prefers it over baked ids', async () => {
    const { AstridRuntimeClient } = await import('./client.ts');
    vi.stubEnv('VITE_WORKSPACE_RUNTIME_EXPECTED_ACTOR_ID', baked.actorId);
    vi.stubEnv('VITE_WORKSPACE_RUNTIME_EXPECTED_REALM_ID', baked.realmId);
    vi.stubEnv('VITE_WORKSPACE_RUNTIME_EXPECTED_INSTANCE_ID', baked.runtimeInstanceId);
    const calls = runtimeFetch({ schemaVersion: 1, endpoint: 'http://127.0.0.1:17890', ...live });
    const first = new AstridRuntimeClient();
    const second = new AstridRuntimeClient();
    await expect(first.ensureSession()).resolves.toBeTruthy();
    await expect(second.updateProject('project', 'test-key', 1, undefined, {})).resolves.toBeTruthy();
    expect(calls[0]).toBe('/runtime-config/v1/workspace.json');
    expect(calls).toContain('/api/runtime/v1/handshake');
    expect(calls.filter((path) => path === '/runtime-config/v1/workspace.json')).toHaveLength(1);

    const restarted = { ...live, runtimeInstanceId: 'restarted-instance' };
    const restartCalls = runtimeFetch({ schemaVersion: 1, endpoint: 'http://127.0.0.1:17891', ...restarted }, restarted);
    await expect(new AstridRuntimeClient().ensureSession())
      .rejects.toMatchObject({ code: 'runtime_incompatible' });
    expect(restartCalls).not.toContain('/runtime-config/v1/workspace.json');

    vi.resetModules(); // A new module instance models a full page reload.
    const { AstridRuntimeClient: ReloadedClient } = await import('./client.ts');
    await expect(new ReloadedClient().ensureSession()).resolves.toBeTruthy();
    expect(restartCalls.filter((path) => path === '/runtime-config/v1/workspace.json')).toHaveLength(1);
  });

  it('still refuses a handshake or instance that disagrees with runtime config', async () => {
    const { AstridRuntimeClient } = await import('./client.ts');
    vi.stubEnv('VITE_WORKSPACE_RUNTIME_EXPECTED_ACTOR_ID', baked.actorId);
    vi.stubEnv('VITE_WORKSPACE_RUNTIME_EXPECTED_REALM_ID', baked.realmId);
    vi.stubEnv('VITE_WORKSPACE_RUNTIME_EXPECTED_INSTANCE_ID', baked.runtimeInstanceId);
    runtimeFetch({ schemaVersion: 1, endpoint: 'http://127.0.0.1:17890', ...live }, { ...live, runtimeInstanceId: 'other-instance' });
    await expect(new AstridRuntimeClient({ identityStore: new Map() }).ensureSession())
      .rejects.toMatchObject({ code: 'runtime_incompatible' });
  });

  it('uses baked ids when the runtime config is absent', async () => {
    const { AstridRuntimeClient } = await import('./client.ts');
    vi.stubEnv('VITE_WORKSPACE_RUNTIME_EXPECTED_ACTOR_ID', baked.actorId);
    vi.stubEnv('VITE_WORKSPACE_RUNTIME_EXPECTED_REALM_ID', baked.realmId);
    vi.stubEnv('VITE_WORKSPACE_RUNTIME_EXPECTED_INSTANCE_ID', baked.runtimeInstanceId);
    const calls = runtimeFetch(null, baked);
    await expect(new AstridRuntimeClient({ identityStore: new Map() }).ensureSession()).resolves.toBeTruthy();
    expect(calls[0]).toBe('/runtime-config/v1/workspace.json');
  });
});

it('serves only non-secret identity and rereads discovery after a restart', () => {
  const directory = mkdtempSync(join(tmpdir(), 'astrid-app-workspace-config-'));
  try {
    const root = join(directory, 'realm');
    mkdirSync(root);
    const credential = join(directory, 'credential.json');
    const discovery = join(directory, 'discovery.json');
    writeFileSync(credential, JSON.stringify({ version: 1, scope: 'astrid', actor_id: live.actorId, token: 'must-stay-private' }));
    writeFileSync(join(directory, 'catalog.json'), JSON.stringify({ selected_realm_id: live.realmId, realms: [{ realm_id: live.realmId, source_profile: 'astrid', data_root: root }] }));
    const writeDiscovery = (runtimeInstanceId: string) => writeFileSync(discovery, JSON.stringify({ endpoint: 'http://127.0.0.1:17890', credential_file: credential, active_realm: live.realmId, realm_root: root, runtime_instance_id: runtimeInstanceId }));
    writeDiscovery(live.runtimeInstanceId);
    expect(readWorkspaceRuntimeConfig(discovery)).toEqual({ schemaVersion: 1, endpoint: 'http://127.0.0.1:17890', ...live });
    writeDiscovery('restarted-instance');
    expect(readWorkspaceRuntimeConfig(discovery).runtimeInstanceId).toBe('restarted-instance');
    expect(JSON.stringify(readWorkspaceRuntimeConfig(discovery))).not.toContain('must-stay-private');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
