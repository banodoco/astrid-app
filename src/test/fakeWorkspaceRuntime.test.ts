import { describe, expect, it } from 'vitest';

import {
  PROJECT_ID,
  runtimeFixture,
  sha256Digest,
  TIMELINE_ID,
  type RuntimeFixture,
} from '@/test/fakeWorkspaceRuntime.ts';
import type { FakeObjectStore } from '@/test/fakeObjectStore.ts';

const decode = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes)) as Record<string, any>;
const TIMELINE = `/v1/projects/${PROJECT_ID}/timelines/${TIMELINE_ID}`;

describe('runtimeFixture content-addressed mode (a shared object store is passed)', () => {
  it('mints sha256-of-bytes ids for ingest, serves them with their own ETag, and shares them across instances', async () => {
    const objects: FakeObjectStore = new Map();
    const first = runtimeFixture({ objects });
    const second = runtimeFixture({ objects, projectId: 'other', timelineId: 'other-timeline' });
    const bytes = new TextEncoder().encode('sample bytes');
    const digest = await sha256Digest(bytes);

    const ingested = await first.transport('POST', `/v1/projects/${PROJECT_ID}/objects`, { 'Content-Type': 'text/plain', 'Idempotency-Key': 'k' }, bytes);
    expect(decode(ingested.body).data.object_id).toBe(digest);

    const got = await second.transport('GET', `/v1/objects/${encodeURIComponent(digest)}`, {});
    expect(got.status).toBe(200);
    expect(got.headers.ETag).toBe(`"${digest}"`);
    expect(got.headers['Content-Type']).toBe('text/plain');
    expect(got.headers['Content-Length']).toBe(String(bytes.byteLength));
    expect(await sha256Digest(got.body)).toBe(digest);
  });

  it('imports media under the digest of the bytes, not the constant managed id', async () => {
    const objects: FakeObjectStore = new Map();
    const fixture = runtimeFixture({ objects });
    const bytes = new TextEncoder().encode('imported clip');
    const digest = await sha256Digest(bytes);

    const response = await fixture.transport('POST', `/v1/projects/${PROJECT_ID}/media-imports`, { 'Content-Type': 'video/mp4', 'Idempotency-Key': 'import-1' }, bytes);

    expect(decode(response.body).data.asset_id).toBe(digest);
    expect(response.headers.ETag).toBe(`"${digest}"`);
    expect(objects.has(digest)).toBe(true);
  });
});

describe('runtimeFixture object ranges', () => {
  async function fixtureWithObject() {
    const objects: FakeObjectStore = new Map();
    const fixture = runtimeFixture({ objects });
    const bytes = Uint8Array.from({ length: 100 }, (_, index) => index);
    const ingested = await fixture.transport('POST', `/v1/projects/${PROJECT_ID}/objects`, { 'Content-Type': 'application/octet-stream', 'Idempotency-Key': 'k' }, bytes);
    return { fixture, bytes, path: `/v1/objects/${encodeURIComponent(decode(ingested.body).data.object_id)}` };
  }

  it('serves open, closed and suffix ranges', async () => {
    const { fixture, path } = await fixtureWithObject();
    const closed = await fixture.transport('GET', path, { Range: 'bytes=10-19' });
    expect([closed.status, closed.headers['Content-Range'], closed.body.byteLength]).toEqual([206, 'bytes 10-19/100', 10]);
    const suffix = await fixture.transport('GET', path, { Range: 'bytes=-5' });
    expect([suffix.status, suffix.headers['Content-Range'], Array.from(suffix.body)]).toEqual([206, 'bytes 95-99/100', [95, 96, 97, 98, 99]]);
    const open = await fixture.transport('GET', path, { Range: 'bytes=90-' });
    expect([open.status, open.body.byteLength]).toEqual([206, 10]);
  });

  it('answers an unsatisfiable range 416 with the size, and HEAD sends the full length and no body', async () => {
    const { fixture, path } = await fixtureWithObject();
    const unsatisfiable = await fixture.transport('GET', path, { Range: 'bytes=500-' });
    expect(unsatisfiable.status).toBe(416);
    expect(unsatisfiable.headers['Content-Range']).toBe('bytes */100');
    const head = await fixture.transport('HEAD', path, {});
    expect([head.status, head.headers['Content-Length'], head.body.byteLength]).toEqual([200, '100', 0]);
  });
});

describe('runtimeFixture revision history', () => {
  it('lists the revisions it holds, newest first, with the head flagged and a later seeded head on top', async () => {
    const fixture = runtimeFixture({ priorRevisions: [], headRevisionId: 'seed-r1' });
    const initial = decode((await fixture.transport('GET', `${TIMELINE}/composition-revisions?limit=50`, {})).body);
    expect(initial.items.map((item: any) => [item.revision_id, item.is_current_head])).toEqual([['seed-r1', true]]);

    fixture.setHead('next', { config: fixture.read().config, registry: fixture.read().registry, clips: [], occurrences: [] });
    const after = decode((await fixture.transport('GET', `${TIMELINE}/composition-revisions?limit=1`, {})).body);
    expect(after.items.map((item: any) => [item.revision_id, item.is_current_head])).toEqual([['next', true]]);
    expect(after.next_cursor).toBe('1');
    const created = decode((await fixture.transport('GET', `${TIMELINE}/composition-revisions?limit=50`, {})).body).items
      .map((item: any) => item.created_at);
    expect(created[0] > created[1]).toBe(true);
  });

  it('restores any revision it holds, and 404s one it does not', async () => {
    const fixture = runtimeFixture({ priorRevisions: [], headRevisionId: 'seed-r1' });
    fixture.setHead('next', { config: fixture.read().config, registry: fixture.read().registry, clips: [], occurrences: [] });
    const restore = (revision: string, expectedHead: string) => fixture.transport(
      'POST', `${TIMELINE}/composition-revisions/${revision}/restore`, { 'Idempotency-Key': `restore-${revision}` },
      new TextEncoder().encode(JSON.stringify({ expected_head: expectedHead })),
    );

    const restored = decode((await restore('seed-r1', 'next')).body);
    expect(restored.data.new_head).toBe('restore-seed-r1');
    expect(fixture.read().headRevisionId).toBe('restore-seed-r1');
    expect((await restore('never-existed', 'restore-seed-r1')).status).toBe(404);
    expect((await restore('seed-r1', 'next')).status).toBe(409);
  });
});

describe('runtimeFixture retired timeline routes', () => {
  it.each([
    ['POST', `${TIMELINE}/composition-revisions`],
    ['POST', `${TIMELINE}/replace-parent-media`],
    ['POST', `/v1/projects/${PROJECT_ID}/timeline-documents`],
    ['GET', `/v1/projects/${PROJECT_ID}/documents/timeline%3A${TIMELINE_ID}`],
    ['PATCH', `/v1/projects/${PROJECT_ID}/documents/timeline%3A${TIMELINE_ID}`],
    ['PATCH', `/v1/timelines/${TIMELINE_ID}`],
    ['POST', `/v1/timelines/${TIMELINE_ID}/replace-clip`],
    ['POST', `/v1/timelines/${TIMELINE_ID}/shots`],
    ['POST', `/v1/timelines/${TIMELINE_ID}/references`],
    ['PATCH', '/v1/shots/shot'],
    ['POST', '/v1/shots/shot/archive'],
    ['POST', '/v1/shots/shot/recover'],
    ['PATCH', '/v1/references/reference'],
    ['POST', '/v1/references/reference/archive'],
    ['POST', '/v1/references/reference/recover'],
    ['POST', '/v1/attempts/attempt/publish-timeline-render'],
  ])('%s %s refuses without changing the timeline', async (method, path) => {
    const fixture = runtimeFixture();
    const original = structuredClone(fixture.read());
    const response = await fixture.transport(method, path, { 'Idempotency-Key': 'retired' },
      new TextEncoder().encode(JSON.stringify({ expected_head: 'stale' })));
    expect(response.status).toBe(410);
    expect(decode(response.body).code).toBe('retired_route');
    expect(fixture.read()).toEqual(original);
  });

  it('refuses composition writes before decoding malformed JSON', async () => {
    const fixture = runtimeFixture();
    const response = await fixture.transport('POST', `${TIMELINE}/composition-revisions`, {}, new TextEncoder().encode('invalid JSON'));
    expect(response.status).toBe(410);
    expect(decode(response.body)).toMatchObject({ code: 'retired_route', details: { reason: 'timeline_commit_required' } });
  });

  it('keeps timeline catalog rename supported', async () => {
    const fixture = runtimeFixture();
    const response = await fixture.transport('PATCH', TIMELINE, { 'Idempotency-Key': 'rename' },
      new TextEncoder().encode(JSON.stringify({ name: 'New name' })));
    expect(response.status).toBe(200);
    expect(decode(response.body).data.name).toBe('New name');
    expect(fixture.read().headRevisionId).toBe('parent-r1');
  });

  it('refuses historical film recovery through the catalog route', async () => {
    const fixture = runtimeFixture();
    const response = await fixture.transport('POST', `/v1/timelines/${TIMELINE_ID}/recover`, {},
      new TextEncoder().encode(JSON.stringify({ expected_version: 1, version: 2 })));
    expect(response.status).toBe(410);
    expect(decode(response.body)).toMatchObject({ code: 'retired_route', details: { reason: 'timeline_restore_required' } });
    expect(fixture.read().headRevisionId).toBe('parent-r1');
  });

  it.each([{ timeline_id: TIMELINE_ID }, { document_id: `timeline:${TIMELINE_ID}` }, { kind: 'timeline.composition' }])(
    'refuses timeline payloads through generic document creation: %j', async (body) => {
      const fixture = runtimeFixture();
      const response = await fixture.transport('POST', `/v1/projects/${PROJECT_ID}/documents`, {},
        new TextEncoder().encode(JSON.stringify(body)));
      expect(response.status).toBe(410);
      expect(decode(response.body)).toMatchObject({ code: 'retired_route', details: { reason: 'timeline_commit_required' } });
    });
});

describe('runtimeFixture timeline commits (the App\'s own write route)', () => {
  const commit = (fixture: RuntimeFixture, request: unknown, key = 'commit-1') =>
    fixture.transport('POST', `${TIMELINE}/commit`, { 'Idempotency-Key': key }, new TextEncoder().encode(JSON.stringify(request)));
  const setFps = { schema_version: 1, op: 'doc.patch', version: '1', select: null,
    args: { changes: [{ op: 'set', ref: 'parent', path: ['config', 'output', 'fps'], value: 24 }] } };
  const base = { api_version: 1, project_id: PROJECT_ID, timeline_id: TIMELINE_ID,
    base_revision_id: 'parent-r1', base_publication_id: 'publication-current', commands: [setFps] };

  it('executes the commands, advances the head and serves them back from its own history', async () => {
    const fixture = runtimeFixture();
    const accepted = await commit(fixture, base);
    expect(accepted.status).toBe(200);
    const { data, receipt } = decode(accepted.body);
    expect(receipt).toMatchObject({ command_kind: 'timeline.commit', idempotency_key: 'commit-1', project_id: PROJECT_ID });
    expect(data).toMatchObject({ status: 'accepted', base_revision_id: 'parent-r1', base_publication_id: 'publication-current',
      previous_revision_id: 'parent-r1', accepted_revision_id: data.accepted_revision_id });
    // The written effect is the published image, not the request that produced it.
    expect(data.canonical_document.parent_revision.payload.config.output.fps).toBe(24);
    expect(data.canonical_document.parent_revision.revision_id).toBe(data.accepted_revision_id);

    const revision = decode((await fixture.transport('GET', `${TIMELINE}/composition-revisions/${data.accepted_revision_id}`, {})).body);
    expect(revision.payload.config.output.fps).toBe(24);
    const head = decode((await fixture.transport('GET', `${TIMELINE}/commits?limit=50`, {})).body);
    expect(head.head).toEqual({ revision_id: data.accepted_revision_id, publication_id: receipt.receipt_id });
    // The seeded head is the chain's root, so an undo target walk always terminates.
    expect(head.items.map((item: Record<string, unknown>) => item.intent)).toEqual(['recorded', 'bootstrap']);
    // The history names the session actor the venue's own handshake answers with.
    const actor = decode((await fixture.transport('GET', '/v1/handshake', {})).body).actor_id;
    expect(head.items[0]).toMatchObject({ revision_id: data.accepted_revision_id, publication_id: receipt.receipt_id,
      previous: { revision_id: 'parent-r1', publication_id: 'publication-current' },
      publisher: actor, records: { schema_version: 1, undo_of: [] } });
  });

  it('serves the accepted head pair on the public timeline resource, not only in its history', async () => {
    const fixture = runtimeFixture();
    const accepted = await commit(fixture, base);
    const { data, receipt } = decode(accepted.body);
    // The App pairs this read with its own history read before it will edit
    // (`timelineLocalSaveHandoff.ts`: `checkHead`); a resource that advanced the revision but
    // not the publication refuses the original head and leaves every edit surface read-only.
    const resource = decode((await fixture.transport('GET', TIMELINE, {})).body);
    expect(resource).toMatchObject({ head_revision_id: data.accepted_revision_id, head_publication_id: receipt.receipt_id });
  });

  it('refuses a stale base with the Runtime\'s own conflict, leaving the head alone', async () => {
    const fixture = runtimeFixture();
    await commit(fixture, base);
    const stale = await commit(fixture, { ...base, base_revision_id: 'parent-r1' }, 'commit-2');
    expect(stale.status).toBe(409);
    expect(decode(stale.body)).toMatchObject({ code: 'conflict', details: { reason: 'stale_head', expected: { revision_id: 'parent-r1' },
      current: { revision_id: 'commit-r1', publication_id: 'publication-r1' } } });
  });

  it('replays an idempotency key and refuses the same key with different bytes', async () => {
    const fixture = runtimeFixture();
    const first = await commit(fixture, base);
    const replay = await commit(fixture, base);
    expect(replay.body).toEqual(first.body);
    const mismatch = await commit(fixture, { ...base, label: 'other' });
    expect(mismatch.status).toBe(409);
    expect(fixture.read().headRevisionId).toBe('commit-r1');
  });

  it('inverts a publication from its published before-image, and the inverse of that inverse restores the effect', async () => {
    const fixture = runtimeFixture();
    const accepted = await commit(fixture, base);
    const { data, receipt } = decode(accepted.body);
    const undo = await commit(fixture, { ...base, base_revision_id: data.accepted_revision_id, base_publication_id: receipt.receipt_id,
      commands: [{ schema_version: 1, op: 'timeline.inverse', version: '1', select: null, args: { publications: [receipt.receipt_id] } }] },
    'commit-undo');
    expect(decode(undo.body).data.canonical_document.parent_revision.payload.config.output.fps).toBe(30);
    expect(decode(undo.body).data.commands[0]).toMatchObject({ op: 'timeline.inverse' });

    const redo = await commit(fixture, { ...base, base_revision_id: 'commit-r2', base_publication_id: 'publication-r2',
      commands: [{ schema_version: 1, op: 'timeline.inverse', version: '1', select: null, args: { publications: ['publication-r2'] } }] },
    'commit-redo');
    expect(decode(redo.body).data.canonical_document.parent_revision.payload.config.output.fps).toBe(24);
    const history = decode((await fixture.transport('GET', `${TIMELINE}/commits?limit=50`, {})).body);
    expect(history.items.map((item: Record<string, unknown>) => item.records && (item.records as Record<string, unknown>).undo_of))
      .toEqual([['publication-r2'], ['publication-r1'], [], null]);
  });

  it('refuses a command it cannot execute instead of accepting a change it did not make', async () => {
    const fixture = runtimeFixture();
    const refused = await commit(fixture, { ...base, commands: [{ schema_version: 1, op: 'clip.split', version: '1', select: 'parent/clip:x',
      args: { on: 1, right_id: 'y' } }] });
    expect(refused.status).toBe(409);
    expect(decode(refused.body)).toMatchObject({ code: 'refused', details: { status: 'refused' } });
    expect(fixture.read().headRevisionId).toBe('parent-r1');
  });
});
