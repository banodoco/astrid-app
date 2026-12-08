import { describe, expect, it } from 'vitest';
import { AstridRuntimeClient } from './client.ts';
import { ApiError, type AppStateAuthority, type Transport } from './generated.ts';
import { RUNTIME_SCHEMA_DIGEST, RUNTIME_TARGETED_EXECUTION_CAPABILITY } from './contract-metadata.ts';

const original: AppStateAuthority = Object.freeze({
  actor_id: 'actor/a', realm_id: 'realm/a', runtime_instance_id: 'runtime/a', runtime_session_id: 'boot/a',
});
const projectId = 'project/a';
const generationId = 'generation/a';
const taskId = 'task/a';
const projectPath = '/v1/projects/project%2Fa';
const generationsPath = `${projectPath}/generations`;
const variantsPath = '/v1/generations/generation%2Fa/variants';
const taskPath = '/v1/tasks/task%2Fa';
const timestamp = '2026-12-08T00:00:00Z';
const cursor = 'snapshot/a+1=&boundary';
const nextCursor = 'snapshot/a+2=&boundary';
const project = {
  project_id: projectId, realm_id: original.realm_id, slug: 'project-a', name: 'Project A',
  metadata: {}, version: 1, created_at: timestamp, updated_at: timestamp,
};
const generation = {
  generation_id: generationId, project_id: projectId, source_task_id: taskId, type: 'image',
  status: 'created', metadata: { prompt: 'private prompt' }, version: 1,
  created_at: timestamp, updated_at: timestamp,
};
const variant = {
  variant_id: 'variant/a', generation_id: generationId, object_id: `sha256:${'a'.repeat(64)}`,
  variant_type: 'original', metadata: {}, created_at: timestamp,
};
const task = {
  task_id: taskId, project_id: projectId, state: 'succeeded', version: 1,
  spec: { family: 'image_generation', params: { prompt: 'private prompt' }, output_policy: {} },
};
const json = (value: unknown, status = 200) => ({
  status, headers: {}, body: new TextEncoder().encode(JSON.stringify(value)),
});

/** Exercise the real generated serializer. This receiver intentionally admits an
 * omitted condition, so a dropped wire binding makes the retarget witness fail. */
function fixture() {
  let target = { ...original };
  let retargetAfterProbe: AppStateAuthority | undefined;
  let healthReads = 0;
  let handshakes = 0;
  const requests: Array<{ method: string; path: string; authority: unknown }> = [];
  const disclosed: string[] = [];
  const transport: Transport = async (method, path) => {
    if (path === '/v1/health') {
      healthReads++;
      const response = json({
        status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST,
        runtime_epoch: 1, runtime_instance_id: target.runtime_instance_id,
        runtime_session_id: target.runtime_session_id, identity: null,
      });
      // The precheck succeeds for A; the subsequent read reaches receiver B.
      if (retargetAfterProbe) {
        target = { ...retargetAfterProbe };
        retargetAfterProbe = undefined;
      }
      return response;
    }
    if (path === '/v1/handshake') {
      handshakes++;
      return json({
        protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST,
        session_id: 'handshake-is-not-the-runtime-boot', actor_id: target.actor_id, realm_id: target.realm_id,
        scopes: ['handshake', 'projects:read', 'projects:write', 'objects:read', 'objects:write', 'tasks:read', 'tasks:write'],
        capabilities: [RUNTIME_TARGETED_EXECUTION_CAPABILITY],
      });
    }
    if (path === '/v1/realm') return json({ realm_id: target.realm_id });
    const url = new URL(path, 'http://runtime.test');
    if (method !== 'GET' || ![projectPath, generationsPath, variantsPath, taskPath].includes(url.pathname)) {
      throw new Error('Unexpected request: ' + method + ' ' + path);
    }
    const query = url.searchParams.get('expected_authority');
    const authority = query === null ? undefined : JSON.parse(query) as Record<string, unknown>;
    requests.push({ method, path, authority });
    if (authority !== undefined && (Object.keys(authority).length !== 4
      || (Object.keys(target) as Array<keyof AppStateAuthority>).some(key => authority[key] !== target[key]))) {
      return json({ code: 'conflict', message: 'generation-history authority mismatch', request_id: 'retarget',
        details: { reason: 'generation_history_authority_mismatch' } }, 409);
    }
    disclosed.push(url.pathname);
    if (url.pathname === projectPath) return json(project);
    if (url.pathname === taskPath) return json(task);
    const continuation = url.searchParams.get('cursor') === nextCursor;
    return json({
      items: continuation ? [] : [url.pathname === generationsPath ? generation : variant],
      next_cursor: continuation ? null : nextCursor,
    });
  };
  const client = new AstridRuntimeClient({ baseUrl: 'http://runtime.test', transport });
  return {
    client, requests, disclosed,
    counts: () => ({ healthReads, handshakes }),
    retargetAfterNextHealth: (identity: AppStateAuthority) => { retargetAfterProbe = identity; },
    retargetNow: (identity: AppStateAuthority) => { target = { ...identity }; },
  };
}

const reads = [
  { name: 'getProject', path: projectPath, read: (client: AstridRuntimeClient) => client.getProject(projectId), result: project },
  { name: 'listGenerations', path: generationsPath, read: (client: AstridRuntimeClient) => client.listGenerations(projectId),
    result: { items: [generation], next_cursor: nextCursor } },
  { name: 'listVariants', path: variantsPath, read: (client: AstridRuntimeClient) => client.listVariants(generationId),
    result: { items: [variant], next_cursor: nextCursor } },
  { name: 'getTask', path: taskPath, read: (client: AstridRuntimeClient) => client.getTask(taskId), result: task },
] as const;

describe('generation history same-request authority', () => {
  describe.each(reads)('$name', ({ path, read, result }) => {
    it('forwards the verified runtime boot authority on the real generated request', async () => {
      const f = fixture();
      await expect(read(f.client)).resolves.toEqual(result);
      expect(f.requests).toHaveLength(1);
      expect(f.requests[0]).toMatchObject({ method: 'GET', authority: original });
      const url = new URL(f.requests[0].path, 'http://runtime.test');
      expect(url.pathname).toBe(path);
      expect(url.searchParams.getAll('expected_authority')).toEqual([JSON.stringify(original)]);
      expect(f.disclosed).toEqual([path]);
      expect(f.counts()).toEqual({ healthReads: 2, handshakes: 1 });
    });

    it.each(['actor_id', 'realm_id', 'runtime_instance_id', 'runtime_session_id'] as const)(
      'refuses a retargeted %s without disclosure, fallback or renegotiation', async field => {
        const f = fixture();
        await f.client.ensureSession();
        f.retargetAfterNextHealth({ ...original, [field]: 'replacement' });
        const error = await read(f.client).catch((cause: unknown) => cause);
        expect(error).toBeInstanceOf(ApiError);
        expect(error).toMatchObject({ status: 409, details: { reason: 'generation_history_authority_mismatch' } });
        expect(f.requests).toHaveLength(1);
        expect(f.requests[0]).toMatchObject({ method: 'GET', authority: original });
        expect(f.disclosed).toEqual([]);
        expect(f.counts()).toEqual({ healthReads: 2, handshakes: 1 });
      },
    );

    it('refuses a boot change seen by the precheck before sending the history read', async () => {
      const f = fixture();
      await f.client.ensureSession();
      f.retargetNow({ ...original, runtime_session_id: 'boot/b' });
      await expect(read(f.client)).rejects.toMatchObject({ name: 'RuntimeCompatibilityError', kind: 'identity' });
      expect(f.requests).toEqual([]);
      expect(f.disclosed).toEqual([]);
      expect(f.counts()).toEqual({ healthReads: 2, handshakes: 1 });
    });
  });

  it.each(['generations', 'variants'] as const)('preserves %s pages, opaque cursors and limits', async kind => {
    const f = fixture();
    const list = (pageCursor?: string, limit?: number) => kind === 'generations'
      ? f.client.listGenerations(projectId, pageCursor, limit)
      : f.client.listVariants(generationId, pageCursor, limit);
    const first = await list(cursor, 2);
    expect(first).toEqual({ items: [kind === 'generations' ? generation : variant], next_cursor: nextCursor });
    const second = await list(first.next_cursor!, 2);
    expect(second).toEqual({ items: [], next_cursor: null });
    await expect(list()).resolves.toEqual(first);
    expect(f.requests).toHaveLength(3);
    expect(f.requests.map(request => request.authority)).toEqual([original, original, original]);
    const queries = f.requests.map(request => new URL(request.path, 'http://runtime.test').searchParams);
    expect(queries.map(query => [query.get('cursor'), query.get('limit')])).toEqual([
      [cursor, '2'], [nextCursor, '2'], [null, '50'],
    ]);
    expect(queries.map(query => [...query.keys()].sort())).toEqual([
      ['cursor', 'expected_authority', 'limit'], ['cursor', 'expected_authority', 'limit'], ['expected_authority', 'limit'],
    ]);
    expect(f.counts()).toEqual({ healthReads: 4, handshakes: 1 });
  });
});
