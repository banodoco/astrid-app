import assert from 'node:assert/strict';
import test from 'node:test';
import { sha } from './installed-editor-output.mjs';
import {
  checkAssets, checkAttachment, checkCheckpoint, checkCleanup, checkContinuity,
  checkPublication, checkReconciliation, checkRetry, stages,
} from './installed-editor-preflight.mjs';

const origin = 'https://astrid.haus', door = 'http://127.0.0.1:17340';
const owner = { pid: 123, birth: '923', group: 123 };
const runtime = 'b'.repeat(40), agent = 'a'.repeat(40), app = 'c'.repeat(40);
const installed = { release: 17, agent: { sha: agent }, runtime: { sha: runtime, schema_digest: 'schema' } };
const record = JSON.stringify({ app, release: 17 }), manifest = JSON.stringify(installed);
const tuple = { runtime, agent, app, release: 17, manifest_sha256: sha(manifest) };
const build = { tuple, origin, door, entry: '/assets/main.js', dynamic: ['/assets/editor.js'], record_sha256: sha(record),
  assets: ['/index.html', '/assets/main.js', '/assets/editor.js'].map(path => ({ path, hash: sha(path) })) };
const live = { tuple, origin, door, exclusive: true, overlay: false, owner, runtime_instance_id: 'instance',
  runtime_epoch: 4, realm_id: 'realm', process_birth_id: 'proc-start-ticks:923' };

test('attachment', () => {
  const observation = { owner, manifest, installed, record,
    discovery: { pid: 123, process_birth_id: live.process_birth_id, door_origin: origin, door_endpoint: door,
      runtime_instance_id: 'instance', active_realm: 'realm' },
    health: { status: 'ok', schema_digest: 'schema', runtime_epoch: 4, runtime_instance_id: 'instance' },
    realm: { realm_id: 'realm' } };
  checkAttachment(build, live, observation);
  for (const change of [{ overlay: true }, { exclusive: false }, { runtime_epoch: 3 }, { runtime_instance_id: 'old' },
    { realm_id: 'other' }, { owner: { ...owner, birth: 'prior' } }, { tuple: { ...tuple, agent: runtime } },
    { origin: 'https://astrid.test' }, { door: 'http://127.0.0.1:1234' }])
    assert.throws(() => checkAttachment(build, { ...live, ...change }, observation));
  for (const change of [{ record: record + ' ' }, { manifest: manifest + ' ' }, { installed: { ...installed, overlay: true } },
    { discovery: { ...observation.discovery, door_endpoint: origin } }])
    assert.throws(() => checkAttachment(build, live, { ...observation, ...change }));
  const resources = build.assets.map(({ path, hash }, i) => ({
    hash, url: origin + (i ? path : '/tools/video-editor'), status: 200, redirect: false,
    type: i ? 'script' : 'document', start: 1, end: 2, origins: i === 1 ? [door] : [],
  }));
  checkAssets(build, resources);
  assert.throws(() => checkAssets(build, resources.slice(0, 2)));
  for (const change of [{ hash: sha('wrong bytes') }, { url: 'https://other/assets/editor.js' },
    { origins: ['http://127.0.0.1:22'] }, { status: 304 }, { redirect: true }, { start: 9 }])
    assert.throws(() => checkAssets(build, [...resources.slice(0, 2), { ...resources[2], ...change }]));
  assert.throws(() => checkAssets({ ...build, assets: [...build.assets, build.assets[1]] }, resources));
  assert.throws(() => checkAssets(build, resources.map(r => ({ ...r, origins: [] }))));
});

const pins = ['video', 'audio', 'generated'].map(asset => ({
  asset, generation_id: 'g-' + asset, variant_id: 'v-' + asset, object_id: 'sha256:' + sha(asset), catalog_digest: 'sha256:' + sha('catalog'),
}));
const scope = { project_id: 'project', timeline_id: 'timeline' };
const initial = { ...scope, pins, head: { revision_id: 'r0', publication_id: 'p0' },
  canonical_document: { ...scope, parent_revision: { revision_id: 'r0', payload: {
    config: { tracks: [{ label: 'initial' }] }, opaque: { agent: true } } },
    dependency_manifest: { media: pins.map(pin => ({ media_id: pin.object_id })) } } };
const cleanup = { owner, beforeClose: owner, disconnected: true, exitCode: 0, signal: null, process: 'ESRCH', group: 'ESRCH' };

test('continuity', () => {
  checkContinuity(initial, structuredClone(initial));
  for (const field of ['project_id', 'timeline_id', 'head.revision_id', 'head.publication_id',
    'canonical_document.parent_revision.payload.opaque.agent', 'pins.0.object_id', 'pins.1.catalog_digest']) {
    const changed = structuredClone(initial);
    const keys = field.split('.');
    const key = keys.pop();
    keys.reduce((a, k) => a[k], changed)[key] = 'changed';
    assert.throws(() => checkContinuity(initial, changed), field);
  }
  const frozen = { app: '7ca231ebc348ee0a6ffa24c05fffb2e2876bd4d7', agent: '4bb39aa88ff51e25ed661cd4f963d134e6874b79',
    runtime: '759fa41ed83e8004abd610966379a6e942902c29', release: 17 };
  const plan = { initial, generation: { task: 'g' }, project_slug: 'slug', run_id: 'run', realm_id: 'realm',
    builds: Object.fromEntries(stages.map((stage, i) => [stage, { tuple: i % 2 ? frozen : { ...tuple, release: 16 } }])) };
  const first = { ...live, stage: stages[0], operation: { id: '0', kind: 'install', status: 'succeeded' },
    run_id: 'run', used_heads: [], private_realm: true };
  checkCheckpoint(plan, first, null);
  const drift = structuredClone(plan);
  drift.builds['after-update'].tuple.app = 'd'.repeat(40);
  assert.throws(() => checkCheckpoint(drift, first, null));
  assert.throws(() => checkCheckpoint(plan, { ...first, used_heads: ['r0'] }, null));
  const prior = { ...plan, checkpoints: [], saved: initial, render: { head: initial.head },
    publications: [{ response: { data: { canonical_document: initial.canonical_document } } }] };
  for (let index = 1; index < 4; index++) {
    const stage = stages[index - 1];
    const next = { ...first, stage: stages[index], runtime_epoch: 4 + index, runtime_instance_id: 'instance-' + index,
      operation: { id: String(index), kind: index === 2 ? 'rollback' : 'update', status: 'succeeded' } };
    assert.throws(() => checkCheckpoint(plan, next, prior), 'missing checkpoint');
    prior.checkpoints.push({ stage, operation: { id: String(index - 1) }, tuple: plan.builds[stage].tuple, cleanup });
    checkCheckpoint(plan, next, prior);
    assert.throws(() => checkCheckpoint(plan, next, { ...prior, realm_id: 'other' }));
    assert.throws(() => checkCheckpoint(plan, next, { ...prior, render: { head: {} } }));
    assert.throws(() => checkCheckpoint(plan, { ...next, operation: { ...next.operation, status: 'pending' } }, prior));
  }
});

test('publications', () => {
  let before = initial;
  for (const [index, action] of ['Save', 'Undo', 'Redo', 'Uncertain'].entries()) {
    const inverse = index === 1 || index === 2;
    const label = ['edit', 'initial', 'edit', 'last'][index];
    const undo_of = inverse ? [before.head.publication_id] : [];
    const request = { ...scope, source: { via: 'app' }, base_revision_id: before.head.revision_id,
      base_publication_id: before.head.publication_id, label: action + ' timeline',
      commands: inverse ? [{ op: 'timeline.inverse', args: { publications: undo_of } }] : [{ op: 'track.set' }] };
    const canonical_document = structuredClone(before.canonical_document);
    const revision_id = 'r' + (index + 1);
    canonical_document.parent_revision.revision_id = revision_id;
    canonical_document.parent_revision.payload.config.tracks[0].label = label;
    const data = { ...request, canonical_document, status: 'accepted', accepted_revision_id: revision_id,
      previous_revision_id: request.base_revision_id, previous_publication_id: request.base_publication_id };
    const receipt = { idempotency_key: action, command_kind: 'timeline.commit', project_id: scope.project_id,
      result: data, receipt_id: 'p' + (index + 1) };
    const entry = { intent: 'recorded', receipt, revision_id, previous: before.head,
      publication_id: receipt.receipt_id, records: { undo_of } };
    const post = { key: action, body: JSON.stringify(request), response: { data, receipt }, status: 200 };
    const wrong = structuredClone(post);
    wrong.response.data.canonical_document.parent_revision.payload.opaque.agent = false;
    assert.throws(() => checkPublication(before, wrong, { ...entry, receipt: wrong.response.receipt }, action, label));
    assert.throws(() => checkPublication(before, post, { ...entry, previous: {} }, action, label));
    if (inverse) assert.throws(() => checkPublication(before, post, { ...entry, records: { undo_of: ['wrong'] } }, action, label));
    before = checkPublication(before, post, entry, action, label);
    if (action !== 'Uncertain') continue;
    const lost = { ...post, failed: true, outcome: 'retry' };
    checkReconciliation([lost, post], [entry]);
    for (const change of [{ key: 'different' }, { body: post.body + ' ' }, { status: 409 }])
      assert.throws(() => checkReconciliation([lost, { ...post, ...change }], [entry]));
    assert.throws(() => checkReconciliation([lost, post], [entry, entry]));
    assert.throws(() => checkReconciliation([lost, post], []));
    assert.throws(() => checkReconciliation([{ ...lost, failed: false }, post], [entry]));
  }
});

test('retry', () => {
  const src = door + '/api/runtime/v1/objects/video';
  const record = { src, clip: 'clip', revision: 'r', requested: 60, navigations: 0, seek: 1,
    failures: [{ src, start: 2, end: 3 }], error: { src, clip: 'clip', visible: true, at: 4 },
    click: 5, read: { src, start: 6, end: 7, status: 206, bytes: 64 },
    frame: { at: 8, cleared: true, revision: 'r', src, presented: 60, comparison: { match: 0.02, wrongShot: 0.3, wrongTime: 0.2 } } };
  checkRetry(record);
  for (const change of [{ navigations: 1 }, { failures: [] }, { clip: 'other' }, { revision: 'other' }, { click: 7 },
    { error: { ...record.error, visible: false } }, { read: { ...record.read, status: 500 } },
    { read: { ...record.read, bytes: 0 } }, { read: { ...record.read, src: 'other' } },
    { frame: { ...record.frame, cleared: false } }, { frame: { ...record.frame, presented: 59 } }])
    assert.throws(() => checkRetry({ ...record, ...change }));
});

test('cleanup', () => {
  checkCleanup(cleanup);
  for (const change of [{ process: 'EPERM' }, { group: 'live' }, { exitCode: null }, { signal: 'SIGKILL' },
    { beforeClose: { ...owner, birth: 'replacement' } }, { disconnected: false }, { owner: null }])
    assert.throws(() => checkCleanup({ ...cleanup, ...change }));
});
