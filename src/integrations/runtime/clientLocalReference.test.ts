import { afterEach, describe, expect, it, vi } from 'vitest';
import { AstridRuntimeClient, RUNTIME_CLIENT_SCOPES } from './client.ts';
import { RUNTIME_SCHEMA_DIGEST, RUNTIME_TARGETED_EXECUTION_CAPABILITY } from './contract-metadata.ts';

const expectedIdentity = { actorId: 'editor', realmId: 'realm-1', runtimeInstanceId: 'local-1' };
const localReferenceScope = { origin: 'http://127.0.0.1:51390', projectId: 'p', timelineId: 't' };
const target = { shot_occurrence: 'occ-film', input_id: 'street', expected_revision: 'r12', component: 'image' as const };
const edit = { ...target, value: .65, provider: 'candidate', selection_revision: 'offer', request_id: 'gesture-1' };
const path = '/api/runtime/v1/projects/p/timelines/t/reference-edits';

function start() {
  let instance = expectedIdentity.runtimeInstanceId;
  const posts: [string, RequestInit][] = [];
  const sent = vi.fn(async () => new Response(JSON.stringify({ ok: false, error: { code: 'conflict' } })));
  const serve = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input).replace(/^\/api\/runtime/, '');
    if (url.startsWith('/v1/projects/')) {
      posts.push([String(input), init ?? {}]);
      return sent();
    }
    const body = url === '/v1/health'
      ? { status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST,
        runtime_epoch: 1, runtime_instance_id: instance }
      : url === '/v1/handshake'
        ? { protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, session_id: 's',
          actor_id: expectedIdentity.actorId, realm_id: expectedIdentity.realmId,
          scopes: [...RUNTIME_CLIENT_SCOPES], capabilities: [RUNTIME_TARGETED_EXECUTION_CAPABILITY] }
        : { realm_id: expectedIdentity.realmId, display_name: 'realm', version: 1, created_at: '2026-01-01T00:00:00Z' };
    return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('location', { origin: localReferenceScope.origin });
  vi.stubGlobal('fetch', serve);
  const options = { baseUrl: '/api/runtime', expectedIdentity, identityStore: new Map(), localReferenceScope };
  const client = new AstridRuntimeClient(options);
  const inspector = client.localReferenceInspector('p', 't');
  if (!inspector) throw new Error('test scope unavailable');
  return { options, inspector, client, serve, sent, posts, restart: () => { instance = 'local-2'; } };
}

afterEach(() => vi.unstubAllGlobals());

describe('local reference binding', () => {
  it('resolves exact unplaced references from the bound catalog without fetching bytes or local paths', async () => {
    const { inspector, sent, posts } = start();
    const id = 'sha256:' + 'b'.repeat(64);
    const page = (items: unknown[], next_cursor: string | null) => new Response(JSON.stringify({ items, next_cursor }),
      { headers: { 'Content-Type': 'application/json' } });
    sent.mockResolvedValueOnce(page([{ object_id: id, digest: 'other', media_type: 'video/webm' }], 'next'))
      .mockResolvedValueOnce(page([{ object_id: id, digest: id, media_type: 'image/png' }], null));
    const signal = new AbortController().signal;
    expect(await inspector.resolveMediaKinds!([id, id, 'bad-id'], signal)).toEqual(new Map([[id, 'image']]));
    expect(posts.map(([url]) => url)).toEqual(['/api/runtime/v1/projects/p/objects?limit=200',
      '/api/runtime/v1/projects/p/objects?limit=200&cursor=next']);
  });

  it('blocks stale instances and navigation before catalog reads', async () => {
    const { inspector, posts, restart } = start();
    const id = 'sha256:' + 'a'.repeat(64);
    const cancelled = new AbortController();
    cancelled.abort();
    await expect(inspector.resolveMediaKinds!([id], cancelled.signal)).rejects.toThrow();
    restart();
    await expect(inspector.resolveMediaKinds!([id], new AbortController().signal)).rejects.toThrow();
    expect(posts).toHaveLength(0);
  });

  it('is absent by default, on read-only clients and outside the exact trusted scope', () => {
    const { options, client, serve } = start();
    for (const change of [{ localReferenceScope: undefined }, { readOnly: true },
      { baseUrl: 'https://other.invalid/api/runtime' }, { token: 'untrusted' }, { transport: vi.fn() }]) {
      expect(new AstridRuntimeClient({ ...options, ...change }).localReferenceInspector('p', 't')).toBeNull();
    }
    expect(client.localReferenceInspector('other', 't')).toBeNull();
    expect(client.localReferenceInspector('p', 'other')).toBeNull();
    for (const timelineId of ['..', 'a/b', 'a%2fb', '?other', '/']) {
      const bad = new AstridRuntimeClient({ ...options, localReferenceScope: { ...localReferenceScope, timelineId } });
      expect(bad.localReferenceInspector('p', timelineId)).toBeNull();
    }
    vi.stubGlobal('location', { origin: 'https://other.invalid' });
    expect(client.localReferenceInspector('p', 't')).toBeNull();
    expect(serve).not.toHaveBeenCalled();
  });

  it('submits exactly one scoped input per gesture and passes refusal through for the existing decoder', async () => {
    const { inspector, posts } = start();
    await expect(inspector.preview(target)).resolves.toMatchObject({ ok: false, error: { code: 'conflict' } });
    const copy = { ...edit };
    const pending = inspector.edit(copy);
    copy.value = 0;
    await pending;
    const reset = { ...target, reset: true as const, request_id: 'gesture-2' };
    await inspector.edit(reset);
    expect(posts.map(([url]) => url)).toEqual([path + '/preview', path, path]);
    expect(posts.map(([, options]) => JSON.parse(String(options.body)))).toEqual([target, edit, reset]);
    for (const [, init] of posts) {
      expect(init).toMatchObject({ method: 'POST', credentials: 'omit', cache: 'no-store', mode: 'same-origin', redirect: 'error' });
      expect(init.headers).not.toHaveProperty('Authorization');
    }
    expect(posts[0][1].headers).not.toHaveProperty('Idempotency-Key');
    expect(posts[1][1].headers).toHaveProperty('Idempotency-Key', edit.request_id);
    expect(posts[2][1].headers).toHaveProperty('Idempotency-Key', reset.request_id);
  });

  it('refuses missing keys, changed origin and a restarted instance before editing', async () => {
    const { inspector, posts, restart } = start();
    await expect(inspector.edit({ ...edit, request_id: '' })).rejects.toThrow('request id');
    await inspector.preview(target);
    restart();
    await expect(inspector.edit(edit)).rejects.toThrow(/restart|relaunch/i);
    vi.stubGlobal('location', { origin: 'http://localhost:5000' });
    await expect(inspector.preview(target)).rejects.toThrow();
    expect(posts.map(([url]) => url)).toEqual([path + '/preview']);
  });

  it('never retries a lost reply or an HTTP error or creates a synthetic success', async () => {
    const { inspector, sent, posts } = start();
    sent.mockRejectedValueOnce(new TypeError('reply lost'));
    await expect(inspector.edit(edit)).rejects.toThrow('reply lost');
    expect(posts).toHaveLength(1);
    sent.mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    await expect(inspector.edit(edit)).rejects.toThrow('could not be verified');
    expect(posts).toHaveLength(2);
    expect(posts[0][1].headers).toEqual(posts[1][1].headers);
    expect(posts[0][1].body).toEqual(posts[1][1].body);
  });
});
