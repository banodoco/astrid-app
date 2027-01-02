// Passive open (Plan 06, PK-14): opening a project never installs, fetches or runs a pack.
//
// Opening a project mounts the editor page, whose only pack I/O is the installed-pack hook
// (`useRuntimePackExtensions`). The Runtime HTTP boundary is the only fake here: every request the open makes is
// recorded and judged. A read of the installed inventory is allowed; an install, an asset fetch or a lease (the
// step that precedes running an admitted module) is not.
import { createHash } from 'node:crypto';
import { RUNTIME_CLIENT_SCOPES } from '@/integrations/runtime/client';
import { RUNTIME_SCHEMA_DIGEST, RUNTIME_TARGETED_EXECUTION_CAPABILITY } from '@/integrations/runtime/contract-metadata';

import { renderHook, waitFor } from '@testing-library/react';
import { createFakeIndexedDB } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIndexedDBExtensionStateRepository } from './extensionStateRepositoryIndexedDB';
import { useRuntimePackExtensions } from './useRuntimePackExtensions';

const INVENTORY = '/api/runtime/packs/inventory';
const HEX = (char: string) => char.repeat(64);

const AUTHORITY = {
  actor_id: 'fixture-actor', realm_id: 'fixture-realm',
  runtime_instance_id: 'fixture-instance', runtime_session_id: 'fixture-session',
};
const FIXTURE_TIME = '2026-11-02T00:00:00.000Z';
const APP_STATE = '/api/runtime/v1/app-state/user/';
function sessionReply(url: string, method: string): unknown | undefined {
  if (method === 'GET' && url === '/api/runtime/v1/health') {
    return { status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST,
      runtime_epoch: 1, runtime_instance_id: AUTHORITY.runtime_instance_id,
      runtime_session_id: AUTHORITY.runtime_session_id, identity: null };
  }
  if (method === 'POST' && url === '/api/runtime/v1/handshake') {
    return { protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST,
      actor_id: AUTHORITY.actor_id, realm_id: AUTHORITY.realm_id,
      session_id: AUTHORITY.runtime_session_id, scopes: RUNTIME_CLIENT_SCOPES,
      capabilities: [RUNTIME_TARGETED_EXECUTION_CAPABILITY] };
  }
  if (method === 'GET' && url === '/api/runtime/v1/realm') {
    return { realm_id: AUTHORITY.realm_id, display_name: 'Fixture', version: 1, created_at: FIXTURE_TIME };
  }
}
function appStateFixture() {
  const records = new Map<string, { version: number; content: Record<string, unknown> }>();
  return (key: string, method: string, body?: any) => {
    const current = records.get(key);
    const resource = (record = current) => ({
      scope: 'user', actor_id: AUTHORITY.actor_id, key,
      version: record?.version ?? 0, content: record?.content ?? null,
      created_at: record ? FIXTURE_TIME : null, updated_at: record ? FIXTURE_TIME : null,
    });
    if (method === 'GET') return { status: 200, body: resource() };
    if (method !== 'PUT' || !key.startsWith('ext.')) return { status: 405, body: { error: 'unexpected mutation' } };
    const expected = body?.expected_authority;
    if (!expected || Object.keys(expected).length !== 4
        || Object.entries(AUTHORITY).some(([field, value]) => expected[field] !== value)
        || body.expected_version !== (current?.version ?? 0)
        || !body.content || typeof body.content !== 'object' || Array.isArray(body.content)) {
      return { status: 409, body: { error: { code: 'conflict', message: 'invalid conditional app-state fixture write' } } };
    }
    const next = { version: (current?.version ?? 0) + 1, content: body.content };
    records.set(key, next);
    return { status: 200, body: { data: resource(next), receipt: null } };
  };
}

interface Seen { url: string; method: string; inventoryProjection?: true }

function inventoryResponse(packs: unknown[]) {
  return new Response(JSON.stringify({ version: 1, revision: packs.length, packs }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
}

const SHARED_SPECIFIERS = ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client', 'react-dom', 'remotion', '@astrid/editor-sdk'];
const SHARED_MODULES = Object.fromEntries(SHARED_SPECIFIERS.map((specifier, index) => [specifier,
  { sha256: HEX(String(index + 1)), version: '1.0.0', url: `/assets/shared-${index}.js` }]));

/** The builder's and Runtime's canonical JSON (sorted keys), so the admission digest is the one the loader recomputes. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).filter((key) => record[key] !== undefined).sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** The host page's pinned import map and shared-module lock, as the production build emits them. */
function installHostImportMap() {
  const map = document.createElement('script');
  map.id = 'astrid-extension-importmap';
  map.type = 'importmap';
  map.textContent = JSON.stringify({ imports: Object.fromEntries(SHARED_SPECIFIERS.map((specifier) => [specifier, SHARED_MODULES[specifier].url])) });
  const lock = document.createElement('script');
  lock.id = 'astrid-extension-shared-modules';
  lock.type = 'application/json';
  lock.textContent = JSON.stringify({ version: 1, shared_modules: SHARED_MODULES });
  document.head.append(map, lock);
  return () => { map.remove(); lock.remove(); };
}

/** A complete Runtime admission of a pack whose editor effect the project names: everything the loader checks before it leases and imports. */
function admittedPack() {
  const extensionManifest = {
    id: 'com.astrid.test.live-effect', version: '1.0.0', apiVersion: 1, label: 'Live effect',
    publisher: 'Astrid PK-14 fixture', license: 'MIT', settingsSchema: { version: 1 },
    contributions: [{ id: 'effect', kind: 'effect', effectId: 'live-effect' }],
  };
  const artifactManifest = {
    version: 1, packId: 'live_effect', sourceDigest: HEX('a'), digest: HEX('b'), graphIndexDigest: HEX('c'),
    toolchainDigest: HEX('d'), entry: 'index.js', extensionManifest, sharedModules: SHARED_MODULES,
    files: [{ path: 'index.js', sha256: HEX('b'), mime: 'text/javascript' }],
  };
  return {
    packId: 'live_effect', sourceDigest: HEX('a'), digest: HEX('b'),
    artifactManifestDigest: createHash('sha256').update(canonical(artifactManifest)).digest('hex'),
    enabled: true, url: `/api/runtime/packs/assets/live_effect/${HEX('b')}/index.js`, artifactManifest,
  };
}

/** The hook mirrors already-admitted inventory into its metadata repository.
 * Classify only the exact existing pack projection as bookkeeping, never a pack action.
 */
function isInventoryProjection(body: any, packs: unknown[]): boolean {
  if (!packs.length || typeof body?.content?.value !== 'string'
      || Object.keys(body.content).join(',') !== 'value') return false;
  try {
    const projected = JSON.parse(body.content.value);
    if (!projected || typeof projected !== 'object' || Array.isArray(projected)
        || Object.keys(projected).length !== packs.length) return false;
    return (packs as ReturnType<typeof admittedPack>[]).every(admission => {
      const manifest = admission.artifactManifest.extensionManifest;
      const record = projected[manifest.id];
      return record?.extensionId === manifest.id
        && record.version === manifest.version && record.apiVersion === manifest.apiVersion
        && record.publisher === manifest.publisher && record.license === manifest.license
        && record.bundleContentRef === 'runtime:' + admission.packId + ':' + admission.digest
        && canonical(record.manifestSnapshot) === canonical(manifest);
    });
  } catch {
    return false;
  }
}

function recordFetch(packs: unknown[]) {
  const seen: Seen[] = [];
  const appState = appStateFixture();
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, window.location.origin).pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    const observed: Seen = { url, method };
    seen.push(observed);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json' },
    });
    if (url === INVENTORY && method === 'GET') return inventoryResponse(packs);
    const session = sessionReply(url, method);
    if (session !== undefined) return json(session);
    if (url.startsWith(APP_STATE)) {
      const body = init?.body == null ? undefined : JSON.parse(
        typeof init.body === 'string' ? init.body : new TextDecoder().decode(init.body as Uint8Array),
      );
      const key = decodeURIComponent(url.slice(APP_STATE.length));
      const reply = appState(key, method, body);
      if (method === 'PUT' && key === 'ext.state.packs' && reply.status === 200
          && isInventoryProjection(body, packs)) observed.inventoryProjection = true;
      return json(reply.body, reply.status);
    }
    return new Response('{"error":"not expected on open"}', { status: 404 });
  }));
  return seen;
}

/** Exclude only passive reads, session setup, and the validated projection
 * of already-admitted inventory. Any other PUT or unexpected route counts as work.
 */
function packWork(seen: Seen[]) {
  return seen.filter(({ url, method, inventoryProjection }) => !(
    (method === 'PUT' && url === APP_STATE + 'ext.state.packs' && inventoryProjection === true)
    ||
    (method === 'GET' && (url === INVENTORY || url.startsWith(APP_STATE + 'ext.')
      || url === '/runtime-config/v1/workspace.json'))
    || sessionReply(url, method) !== undefined
  ));
}

/** Mount the editor's pack wiring as a project open does, wait for it to settle, then close the project. */
async function openProject(seen: Seen[]) {
  const before = seen.length;
  const { result, unmount } = renderHook(() => useRuntimePackExtensions(undefined, 25));
  await waitFor(() => expect(seen.length).toBeGreaterThan(before));
  await waitFor(() => expect(result.current.repository).not.toBeNull());
  await waitFor(() => expect(seen.slice(before).some(request =>
    request.method === 'GET' && request.url === APP_STATE + 'ext.state.enablement',
  )).toBe(true));
  await waitFor(() => expect(result.current.isResolving).toBe(false));
  // Let a few refresh ticks pass so anything the open schedules has had its chance to run.
  await new Promise((resolve) => setTimeout(resolve, 120));
  const state = { resolved: result.current.resolvedExtensions, entries: result.current.packageStateEntries };
  unmount();
  return state;
}

describe('project open is passive', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', createFakeIndexedDB());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('opening a project that names an uninstalled pack effect never installs, fetches or runs a pack', async () => {
    const seen = recordFetch([]);
    // Open a project, then open another one: each open reads the installed inventory and does nothing else.
    const first = await openProject(seen);
    const second = await openProject(seen);

    expect(seen.length).toBeGreaterThan(0);
    expect(packWork(seen), 'an open only reads the installed inventory and metadata').toEqual([]);
    expect(seen.some((request) => /install/i.test(request.url))).toBe(false);
    expect(first.resolved).toEqual([]);
    expect(second.resolved).toEqual([]);

    const repository = createIndexedDBExtensionStateRepository();
    await repository.initialize();
    expect(await repository.getAllPackRecords(), 'nothing is recorded as installed by an open').toEqual([]);
    await repository.dispose();
  });

  it('opening a project never runs an installed pack the user disabled', async () => {
    const removeImportMap = installHostImportMap();
    const pack = admittedPack();
    const seen = recordFetch([pack]);
    const repository = createIndexedDBExtensionStateRepository();
    await repository.initialize();
    await repository.putEnablementState({
      extensionId: pack.artifactManifest.extensionManifest.id, enabled: false,
      lastToggledAt: new Date(0).toISOString(), toggleReason: 'user disabled via manager',
    });
    await repository.dispose();
    expect(seen).toContainEqual({ url: APP_STATE + 'ext.state.enablement', method: 'PUT' });
    // The user's explicit disable is setup, not part of opening the project.
    seen.splice(0);

    const opened = await openProject(seen);

    expect(seen).toContainEqual({
      url: APP_STATE + 'ext.state.packs', method: 'PUT', inventoryProjection: true,
    });
    // Running an admitted module starts with a lease and an asset import: neither happens for a disabled pack.
    expect(packWork(seen), 'no lease, asset or install request on open').toEqual([]);
    expect(opened.resolved.map((extension) => extension.manifest.id)).not.toContain('com.astrid.test.live-effect');
    removeImportMap();
  });
});
