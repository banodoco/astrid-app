import { describe, expect, it } from 'vitest';
import { AstridRuntimeClient } from './client.ts';
import { ApiError, type AppStateAuthority, type Transport } from './generated.ts';
import { RUNTIME_SCHEMA_DIGEST, RUNTIME_TARGETED_EXECUTION_CAPABILITY } from './contract-metadata.ts';

const privateKinds = ['ui.hidden-shots', 'media.stroke-draft', 'editor.effect-drafts', 'join.pending-clips'] as const;
const original: AppStateAuthority = Object.freeze({
  actor_id: 'actor-a', realm_id: 'realm-a', runtime_instance_id: 'runtime-a', runtime_session_id: 'boot-a',
});
const project = 'project/a';
const collection = '/v1/projects/project%2Fa/documents';
const json = (value: unknown, status = 200) => ({ status, headers: {}, body: new TextEncoder().encode(JSON.stringify(value)) });

/** A connector whose receiver compares the request condition against its current
 * authenticated identity, like R2. An omitted condition intentionally succeeds:
 * the test must fail if the sender drops the wire condition. */
function fixture() {
  let target = { ...original };
  let retargetAfterProbe: AppStateAuthority | undefined;
  let healthReads = 0;
  let handshakes = 0;
  const requests: Array<{ method: string; path: string; authority: unknown; payload: Record<string, unknown> | undefined; key: string | undefined }> = [];
  const admitted: string[] = [];
  const transport: Transport = async (method, path, headers, body) => {
    if (path === '/v1/health') {
      healthReads++;
      const response = json({
        status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST,
        runtime_epoch: 1, runtime_instance_id: target.runtime_instance_id,
        runtime_session_id: target.runtime_session_id, identity: null,
      });
      // Return the original successful probe, but route the subsequent request
      // to the replacement authenticated receiver.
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
        session_id: 'handshake-not-runtime-boot', actor_id: target.actor_id, realm_id: target.realm_id,
        scopes: ['handshake', 'installer:update', 'projects:read', 'projects:write', 'objects:read', 'objects:write', 'tasks:read', 'tasks:write'],
        capabilities: [RUNTIME_TARGETED_EXECUTION_CAPABILITY],
      });
    }
    if (path === '/v1/realm') return json({ realm_id: target.realm_id });
    const url = new URL(path, 'http://runtime.test');
    if (!url.pathname.startsWith(collection)) throw new Error('Unexpected request: ' + path);
    const payload = body === undefined ? undefined : JSON.parse(new TextDecoder().decode(body as Uint8Array)) as Record<string, unknown>;
    const query = url.searchParams.get('expected_authority');
    const authority = method === 'GET' ? (query === null ? undefined : JSON.parse(query)) : payload?.expected_authority;
    requests.push({ method, path, authority, payload, key: headers['Idempotency-Key'] });
    if (authority !== undefined && (Object.keys(target).some(key => authority[key] !== target[key as keyof AppStateAuthority])
      || Object.keys(authority).length !== 4)) {
      return json({ code: 'conflict', message: 'project-document authority mismatch', request_id: 'retarget',
        details: { reason: 'project_document_authority_mismatch' } }, 409);
    }
    admitted.push(method);
    const document = { document_id: 'draft', project_id: project, kind: payload?.kind ?? 'ui.hidden-shots',
      content: payload?.content ?? {}, version: method === 'PATCH' ? 2 : 1 };
    if (method === 'GET') return json(url.pathname === collection ? { items: [document], next_cursor: null } : document);
    return json({ data: document, receipt: {
      receipt_id: 'receipt-' + headers['Idempotency-Key'],
      command_kind: method === 'POST' ? 'document.create' : 'document.update',
      idempotency_key: headers['Idempotency-Key'],
      project_id: project, request_hash: 'sha256:' + 'a'.repeat(64),
      project_seq: [1, 1], event_ids: [], result: {}, created_at: '2026-12-08T00:00:00Z',
    } }, method === 'POST' ? 201 : 200);
  };
  const client = new AstridRuntimeClient({ baseUrl: 'http://runtime.test', transport });
  return { client, requests, admitted,
    counts: () => ({ healthReads, handshakes }),
    retargetAfterNextHealth: (identity: AppStateAuthority) => { retargetAfterProbe = identity; },
    retargetNow: (identity: AppStateAuthority) => { target = { ...identity }; },
  };
}

describe('project document same-request authority', () => {
  it.each(privateKinds)('refuses %s create when the connector retargets after the precheck', async kind => {
    const f = fixture();
    await f.client.ensureSession();
    f.retargetAfterNextHealth({ ...original, actor_id: 'actor-b' });
    const error = await f.client.createDocument(project, 'draft', kind, { value: 1 }, 'create-key').catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, details: { reason: 'project_document_authority_mismatch' } });
    expect(f.counts()).toEqual({ healthReads: 2, handshakes: 1 });
    expect(f.requests).toEqual([{ method: 'POST', path: collection, authority: original,
      payload: { document_id: 'draft', kind, content: { value: 1 }, expected_authority: original }, key: 'create-key' }]);
    expect(f.admitted).toEqual([]);
  });

  it.each(['realm_id', 'runtime_instance_id', 'runtime_session_id'] as const)('also fences a retargeted %s at the receiver', async field => {
    const f = fixture();
    await f.client.ensureSession();
    f.retargetAfterNextHealth({ ...original, [field]: 'replacement' });
    await expect(f.client.createDocument(project, 'draft', privateKinds[0], {}, 'create-key'))
      .rejects.toMatchObject({ status: 409, details: { reason: 'project_document_authority_mismatch' } });
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0].authority).toEqual(original);
    expect(f.admitted).toEqual([]);
  });

  it('forwards the frozen boot identity on filtered and unfiltered list, get, create and update', async () => {
    const f = fixture();
    await f.client.listDocuments(project, 'cursor', 2, privateKinds[0]);
    await f.client.listDocuments(project);
    await f.client.getDocument(project, 'draft');
    await f.client.createDocument(project, 'draft', privateKinds[0], { value: 1 }, 'create-key');
    await f.client.updateDocument(project, 'draft', 1, { value: 2 }, 'update-key');
    expect(f.requests.map(r => [r.method, r.authority])).toEqual([
      ['GET', original], ['GET', original], ['GET', original], ['POST', original], ['PATCH', original],
    ]);
    const filtered = new URL(f.requests[0].path, 'http://runtime.test').searchParams;
    expect([filtered.get('cursor'), filtered.get('limit'), filtered.get('kind')]).toEqual(['cursor', '2', privateKinds[0]]);
    expect(f.requests[4]).toMatchObject({ key: 'update-key', payload: {
      expected_version: 1, content: { value: 2 }, expected_authority: original,
    } });
    expect(f.admitted).toEqual(['GET', 'GET', 'GET', 'POST', 'PATCH']);
    expect(f.counts()).toEqual({ healthReads: 6, handshakes: 1 });
  });

  it.each(['list', 'get', 'update'] as const)('refuses retargeted %s without disclosure or retry', async operation => {
    const f = fixture();
    await f.client.ensureSession();
    f.retargetAfterNextHealth({ ...original, actor_id: 'actor-b' });
    const request = operation === 'list' ? f.client.listDocuments(project) : operation === 'get'
      ? f.client.getDocument(project, 'draft') : f.client.updateDocument(project, 'draft', 1, {}, 'update-key');
    await expect(request).rejects.toMatchObject({ status: 409, details: { reason: 'project_document_authority_mismatch' } });
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0].authority).toEqual(original);
    expect(f.admitted).toEqual([]);
    expect(f.counts()).toEqual({ healthReads: 2, handshakes: 1 });
  });

  it('refuses a changed boot observed by the precheck before sending a document operation', async () => {
    const f = fixture();
    await f.client.ensureSession();
    f.retargetNow({ ...original, runtime_session_id: 'boot-b' });
    await expect(f.client.createDocument(project, 'draft', privateKinds[0], {}, 'create-key'))
      .rejects.toMatchObject({ name: 'RuntimeCompatibilityError', kind: 'identity' });
    expect(f.requests).toEqual([]);
    expect(f.admitted).toEqual([]);
  });
});
