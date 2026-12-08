import { describe, expect, it } from 'vitest';
import { AstridRuntimeClient } from './client';
import { ApiError, type AppStateAuthority, type Transport } from './generated';
import { RUNTIME_SCHEMA_DIGEST, RUNTIME_TARGETED_EXECUTION_CAPABILITY } from './contract-metadata';
import { createRuntimeAppStateApi } from '@/shared/settings/runtimeAppStateApi';

const authority: AppStateAuthority = {
  actor_id: 'actor-a', realm_id: 'realm-a', runtime_instance_id: 'runtime-a', runtime_session_id: 'boot-a',
};
const json = (body: unknown, status = 200) => ({ status, headers: {}, body: new TextEncoder().encode(JSON.stringify(body)) });

function receiver() {
  let target = { ...authority };
  let retargetOnSecondGenerationPage = false;
  let repeatCursor = false;
  const requests: Array<{ method: string; path: string; expected?: AppStateAuthority; body?: Record<string, unknown> }> = [];
  const disclosed: string[] = [];
  const written: string[] = [];
  const project = { project_id: 'project-a', realm_id: authority.realm_id, slug: 'project-a', name: 'A',
    metadata: {}, version: 1, created_at: '', updated_at: '' };
  const generation = (id: string) => ({ generation_id: id, project_id: project.project_id, source_task_id: 'original-task',
    type: 'image', status: 'created', metadata: {}, version: 1, created_at: '', updated_at: '' });
  const variant = (id: string, generationId: string) => ({ variant_id: id, generation_id: generationId,
    object_id: `sha256:${'a'.repeat(64)}`, variant_type: 'magic_edit', created_at: '2026-12-08T00:00:00Z',
    metadata: { source_task_id: `task-${id}`, output_name: 'generated_images', output_ordinal: 0 } });
  const transport: Transport = async (method, path, _headers, bytes) => {
    if (path === '/v1/health') return json({ status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST,
      runtime_epoch: 1, runtime_instance_id: target.runtime_instance_id, runtime_session_id: target.runtime_session_id, identity: null });
    if (path === '/v1/handshake') return json({ protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST,
      session_id: 'handshake-id', actor_id: target.actor_id, realm_id: target.realm_id,
      scopes: ['handshake', 'projects:read', 'projects:write', 'objects:read', 'objects:write', 'tasks:read', 'tasks:write'],
      capabilities: [RUNTIME_TARGETED_EXECUTION_CAPABILITY] });
    if (path === '/v1/realm') return json({ realm_id: target.realm_id });
    const url = new URL(path, 'http://runtime.test');
    const body = bytes ? JSON.parse(new TextDecoder().decode(bytes as Uint8Array)) : undefined;
    const expected = method === 'GET'
      ? JSON.parse(url.searchParams.get('expected_authority') ?? 'null') : body?.expected_authority;
    if (retargetOnSecondGenerationPage && url.searchParams.has('cursor') && url.pathname.endsWith('/generations')) {
      target.actor_id = 'actor-b';
    }
    requests.push({ method, path, expected, body });
    // Omitted conditions would disclose/write: these tests catch a dropped wire binding.
    if (expected && Object.keys(authority).some(key => expected[key] !== target[key as keyof AppStateAuthority])) {
      return json({ code: 'conflict', message: 'authority mismatch', request_id: 'retarget',
        details: { reason: 'app_state_authority_mismatch' } }, 409);
    }
    if (url.pathname.startsWith('/v1/app-state/user/')) {
      const state = { actor_id: target.actor_id, scope: 'user', key: decodeURIComponent(url.pathname.split('/').pop()!),
        version: method === 'PUT' ? body.expected_version + 1 : 2,
        content: method === 'PUT' ? body.content : { count: 3 }, created_at: null, updated_at: null };
      if (method === 'PUT') { written.push(path); return json({ data: state, receipt: null }); }
      disclosed.push(path);
      return json(state);
    }
    if (url.pathname.endsWith('/documents/ui.settings')) {
      if (method === 'GET') return json({ document_id: 'ui.settings', project_id: project.project_id, kind: 'ui.settings',
        content: { travel: { steps: 5 } }, version: 1, created_at: '', updated_at: '' });
    }
    disclosed.push(path);
    if (url.pathname === '/v1/projects/project-a') return json(project);
    if (url.pathname === '/v1/projects/project-a/generations') {
      return json({ items: [generation(url.searchParams.has('cursor') ? 'g2' : 'g1')],
        next_cursor: repeatCursor || !url.searchParams.has('cursor') ? 'page/+2=&' : null });
    }
    const match = url.pathname.match(/^\/v1\/generations\/(g[12])\/variants$/);
    if (match) {
      const more = url.searchParams.has('cursor');
      return json({ items: [variant(`${match[1]}-${more ? 'b' : 'a'}`, match[1])], next_cursor: more ? null : 'variant/page+2' });
    }
    if (url.pathname.startsWith('/v1/tasks/')) return json({ task_id: url.pathname.split('/').pop(), project_id: project.project_id,
      state: 'succeeded', capability_id: 'generation.generate_image_edit', spec: { spec: {
        family: 'generation.generate_image_edit', producer_origin: 'astrid-app.edit-images.v1',
        params: { count: 1, execution: 'cloud', mode: 'edit', model: 'qwen-image-edit-2511' },
      } } });
    throw new Error(`Unexpected request ${method} ${path}`);
  };
  const client = new AstridRuntimeClient({ baseUrl: 'http://runtime.test', transport });
  return { client, requests, disclosed, written,
    retarget: (field: keyof AppStateAuthority) => { target = { ...target, [field]: 'replacement' }; },
    retargetPages: () => { retargetOnSecondGenerationPage = true; },
    loopPages: () => { repeatCursor = true; } };
}

describe('settings and preferences receiving authority', () => {
  it('uses the verified Runtime boot tuple and freezes an explicit GET condition before awaits', async () => {
    const f = receiver();
    expect(await f.client.getAppStateAuthority()).toEqual(authority);
    const supplied = { ...authority };
    const read = f.client.getUserAppState('ui.panes', supplied);
    supplied.actor_id = 'changed-after-call';
    await expect(read).resolves.toMatchObject({ actor_id: authority.actor_id, content: { count: 3 } });
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0].expected).toEqual(authority);
  });

  it.each(['actor_id', 'realm_id', 'runtime_instance_id', 'runtime_session_id'] as const)(
    'refuses a retargeted %s for GET and non-extension PUT without an unbound fallback', async field => {
      const f = receiver();
      const original = await f.client.getAppStateAuthority();
      f.retarget(field);
      await expect(f.client.getUserAppState('ui.panes', original)).rejects.toBeInstanceOf(ApiError);
      // Instance replacement may also be caught before a PUT by the existing pre-write check.
      await expect(f.client.updateUserAppState('ui.panes', { count: 7 }, 2, original)).rejects.toThrow();
      expect(f.requests.every(request => JSON.stringify(request.expected) === JSON.stringify(authority))).toBe(true);
      expect(f.disclosed).toEqual([]);
      expect(f.written).toEqual([]);
    },
  );

  it('forwards a non-extension PUT condition, version and content through the real serializer', async () => {
    const f = receiver();
    await expect(f.client.updateUserAppState('ui.panes', { count: 7 }, 2, authority)).resolves.toMatchObject({ version: 3 });
    expect(f.requests[0]).toMatchObject({ method: 'PUT', expected: authority,
      body: { expected_authority: authority, expected_version: 2, content: { count: 7 } } });
  });

  it('binds hashed private preference keys and preserves the actor and exact scope', async () => {
    const f = receiver();
    const api = createRuntimeAppStateApi(f.client);
    const owner = await api.authority!();
    await api.get('preferences:["lightbox","project/a"]', owner);
    await api.get('preferences:["lightbox","project-a"]', owner);
    expect(f.requests[0].path).not.toBe(f.requests[1].path);
    for (const request of f.requests) {
      expect(new URL(request.path, 'http://runtime.test').pathname).toMatch(/\/app-state\/user\/[a-f0-9]{64}$/);
      expect(request.expected).toEqual(authority);
    }
  });
});

describe('complete publication history', () => {
  it('reads all generation and variant pages and each variant source task under one frozen authority', async () => {
    const f = receiver();
    const history = await f.client.getPublishedGenerationHistory('project-a', authority);
    expect(history.entries).toHaveLength(4);
    expect(history.entries.map(entry => entry.task.task_id)).toEqual(['task-g1-a', 'task-g1-b', 'task-g2-a', 'task-g2-b']);
    expect(history.entries.every(entry => entry.task.task_id !== entry.generation.source_task_id)).toBe(true);
    expect(f.requests.every(request => JSON.stringify(request.expected) === JSON.stringify(authority))).toBe(true);
    expect(f.requests.filter(request => request.path.includes('cursor=')).map(request => new URL(request.path, 'http://runtime.test').searchParams.get('cursor')))
      .toEqual(['page/+2=&', 'variant/page+2', 'variant/page+2']);
  });

  it('refuses incomplete history when a later page is retargeted', async () => {
    const f = receiver();
    f.retargetPages();
    await expect(f.client.getPublishedGenerationHistory('project-a', authority)).rejects.toMatchObject({ status: 409 });
    expect(f.disclosed).toHaveLength(2); // project and first generation page only
    expect(f.requests).toHaveLength(3);
    expect(f.written).toEqual([]);
  });

  it('rejects repeated pagination cursors instead of selecting from a partial history', async () => {
    const f = receiver();
    f.loopPages();
    await expect(f.client.getPublishedGenerationHistory('project-a', authority)).rejects.toThrow('pagination');
    expect(f.requests).toHaveLength(3);
  });

  it('does not rebind an old caller authority to a freshly negotiated owner', async () => {
    const f = receiver();
    f.retarget('actor_id');
    await expect(f.client.getPublishedGenerationHistory('project-a', authority)).rejects.toThrow('expected_authority');
    expect(f.requests).toEqual([]);
    await expect(f.client.getDocument('project-a', 'ui.settings', authority)).rejects.toThrow('expected_authority');
    expect(f.requests).toEqual([]);
  });
});
