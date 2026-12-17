// One invocation per QJ-3 callback. The supervisor pins the frozen plan separately
// from the live handoff. Later callbacks carry the preceding receipt, including
// the original generation and accepted editor chain, never a fresh seed.
import assert from 'node:assert/strict';
import { lstatSync, readFileSync, realpathSync, readdirSync, readlinkSync } from 'node:fs';
import { sha } from './installed-editor-output.mjs';

export const stages = ['before-update', 'after-update', 'rollback', 're-update'];
const digest = /^[0-9a-f]{64}$/;
const id = value => assert.ok(typeof value === 'string' && value.trim().length > 0);
export function regular(file) {
  assert.equal(realpathSync(file), file);
  assert.ok(lstatSync(file).isFile());
  return file;
}

export function frozenInput(file, fingerprint) {
  const bytes = readFileSync(regular(file));
  assert.equal(sha(bytes), fingerprint);
  return JSON.parse(bytes);
}

export function processIdentity(pid) {
  assert.ok(Number.isSafeInteger(pid) && pid > 1);
  const stat = readFileSync('/proc/' + pid + '/stat', 'utf8');
  const fields = stat.slice(stat.lastIndexOf(') ') + 2).split(' ');
  assert.ok(!['Z', 'X'].includes(fields[0]) && /^\d+$/.test(fields[19]));
  return { pid, birth: fields[19], group: Number(fields[2]) };
}

// Verify the owner of the one loopback listener, not just a live PID.
export function doorOwner(door, pid) {
  const endpoint = new URL(door);
  assert.equal(endpoint.hostname, '127.0.0.1');
  assert.equal(endpoint.protocol, 'http:');
  assert.equal(endpoint.origin, door);
  const port = Number(endpoint.port).toString(16).toUpperCase().padStart(4, '0');
  const listeners = readFileSync('/proc/net/tcp', 'utf8').trim().split('\n').slice(1)
    .map(line => line.trim().split(/\s+/)).filter(row => row[3] === '0A' && row[1] === '0100007F:' + port);
  assert.equal(listeners.length, 1, 'ambiguous Runtime listener');
  const owner = processIdentity(pid);
  const dir = '/proc/' + pid + '/fd/';
  assert.ok(readdirSync(dir).some(fd => {
    try { return readlinkSync(dir + fd) === 'socket:[' + listeners[0][9] + ']'; }
    catch (error) { if (error.code !== 'ENOENT') throw error; return false; }
  }), 'Runtime PID does not own door');
  return owner;
}

export function checkAttachment(build, live, observation) {
  assert.deepEqual(live.tuple, build.tuple);
  const { app, release, agent, runtime, manifest_sha256 } = build.tuple;
  for (const pin of [app, agent, runtime]) assert.match(pin, /^[a-f0-9]{40}$/);
  assert.ok(Number.isSafeInteger(release) && release > 0);
  assert.match(manifest_sha256, digest);
  assert.equal(live.origin, build.origin);
  const origin = new URL(build.origin);
  assert.equal(origin.origin, build.origin);
  assert.ok(origin.protocol === 'https:' || origin.hostname === '127.0.0.1' && origin.protocol === 'http:');
  assert.equal(live.door, build.door);
  assert.equal(live.exclusive, true);
  assert.equal(live.overlay, false);
  id(live.runtime_instance_id); id(live.realm_id); id(live.owner.birth);
  assert.ok(Number.isSafeInteger(live.runtime_epoch) && live.runtime_epoch > 0);
  assert.deepEqual(observation.owner, live.owner);
  const { health, realm, manifest, installed, discovery, record } = observation;
  assert.equal(discovery.pid, live.owner.pid);
  assert.equal(discovery.process_birth_id, live.process_birth_id);
  assert.ok(discovery.process_birth_id.split(';')[0] === 'proc-start-ticks:' + live.owner.birth
    || discovery.process_birth_id === live.boot_id + ':' + live.owner.birth);
  assert.equal(discovery.active_realm, live.realm_id);
  assert.equal(discovery.runtime_instance_id, live.runtime_instance_id);
  assert.equal(discovery.door_origin, build.origin);
  assert.equal(discovery.door_endpoint, build.door);
  assert.deepEqual(JSON.parse(record), { app, release });
  assert.equal(sha(record), build.record_sha256);
  assert.equal(health.status, 'ok');
  for (const key of ['runtime_epoch', 'runtime_instance_id']) assert.equal(health[key], live[key]);
  assert.equal(realm.realm_id, live.realm_id);
  assert.equal(sha(manifest), manifest_sha256);
  const raw = JSON.parse(manifest);
  assert.equal(raw.release, release);
  assert.equal(raw.agent.sha, agent);
  assert.equal(raw.runtime.sha, runtime);
  assert.equal(raw.runtime.schema_digest, health.schema_digest);
  assert.deepEqual(installed, raw);
}

export function checkAssets(build, responses) {
  const assets = new Map();
  for (const { path, hash } of build.assets) {
    assert.match(hash, digest);
    assert.ok(path.startsWith('/') && !assets.has(path) && new URL(path, build.origin).pathname === path);
    assets.set(path, hash);
  }
  assert.ok(build.dynamic.length > 0 && !build.dynamic.includes(build.entry));
  const received = new Set();
  const compiled = new Set();
  for (const response of responses) {
    const url = new URL(response.url);
    assert.equal(url.origin, build.origin);
    assert.ok(!response.redirect && response.status === 200 && !url.hash);
    const path = response.type === 'document' ? '/index.html' : url.pathname;
    if (response.type === 'document') assert.equal(url.pathname, '/tools/video-editor');
    else assert.equal(url.search, '');
    assert.ok(assets.has(path), 'unfrozen browser resource ' + path);
    assert.equal(response.hash, assets.get(path), path);
    assert.ok(response.start <= response.end && response.start > 0);
    if (response.type === 'script' || response.type === 'document') received.add(path);
    if (response.type === 'script') for (const origin of response.origins) compiled.add(origin);
  }
  assert.deepEqual([...compiled], [build.door], 'ambiguous or missing compiled Runtime origin');
  for (const path of ['/index.html', build.entry, ...build.dynamic]) assert.ok(received.has(path), 'missing browser bytes ' + path);
}

export function checkContinuity(expected, observed) {
  assert.deepEqual(observed, expected);
  const { project_id, timeline_id, head, canonical_document: doc, pins } = observed;
  for (const value of [project_id, timeline_id, head.revision_id, head.publication_id]) id(value);
  assert.equal(doc.project_id, project_id);
  assert.equal(doc.timeline_id, timeline_id);
  assert.equal(doc.parent_revision.revision_id, head.revision_id);
  assert.ok(pins.length >= 3);
  const ids = new Set();
  for (const pin of pins) {
    assert.deepEqual(Object.keys(pin).sort(), ['asset', 'catalog_digest', 'generation_id', 'object_id', 'variant_id']);
    Object.values(pin).forEach(id);
    assert.match(pin.catalog_digest, /^sha256:[a-f0-9]{64}$/);
    assert.ok(!ids.has(pin.object_id), 'ambiguous media selection');
    ids.add(pin.object_id);
  }
  assert.deepEqual(ids, new Set(doc.dependency_manifest.media.map(media => media.media_id)));
}

export function checkCheckpoint(plan, live, prior) {
  const index = stages.indexOf(live.stage);
  assert.ok(index >= 0);
  assert.equal(live.run_id, plan.run_id);
  id(plan.run_id);
  assert.equal(live.realm_id, plan.realm_id);
  id(plan.project_slug);
  assert.deepEqual(plan.builds['before-update'].tuple, plan.builds.rollback.tuple);
  assert.deepEqual(plan.builds['after-update'].tuple, plan.builds['re-update'].tuple);
  assert.ok(plan.builds['before-update'].tuple.release < plan.builds['after-update'].tuple.release);
  const candidate = plan.builds['after-update'].tuple;
  assert.equal(candidate.release, 17);
  assert.equal(candidate.app, '7ca231ebc348ee0a6ffa24c05fffb2e2876bd4d7');
  assert.equal(candidate.agent, '4bb39aa88ff51e25ed661cd4f963d134e6874b79');
  assert.equal(candidate.runtime, '759fa41ed83e8004abd610966379a6e942902c29');
  assert.equal(live.operation.status, 'succeeded');
  id(live.operation.id);
  assert.equal(live.operation.kind, ['install', 'update', 'rollback', 'update'][index]);
  if (!index) {
    assert.equal(prior, null);
    assert.ok(Array.isArray(live.used_heads) && !live.used_heads.includes(plan.initial.head.revision_id));
    assert.equal(live.private_realm, true);
    checkContinuity(plan.initial, plan.initial);
  } else {
    assert.equal(prior.run_id, plan.run_id);
    assert.equal(prior.realm_id, plan.realm_id);
    assert.deepEqual(prior.checkpoints.map(c => c.stage), stages.slice(0, index));
    for (const c of prior.checkpoints) {
      assert.deepEqual(c.tuple, plan.builds[c.stage].tuple);
      assert.notEqual(c.operation.id, live.operation.id);
      checkCleanup(c.cleanup);
    }
    assert.deepEqual(prior.generation, plan.generation);
    assert.deepEqual(prior.saved.pins, plan.initial.pins);
    assert.equal(prior.saved.project_id, plan.initial.project_id);
    assert.equal(prior.saved.timeline_id, plan.initial.timeline_id);
    assert.deepEqual(prior.saved.head, prior.render.head);
    assert.deepEqual(prior.saved.canonical_document, prior.publications.at(-1).response.data.canonical_document);
  }
  return plan.builds[live.stage];
}

export function checkPublication(before, post, entry, action, label) {
  const request = JSON.parse(post.body);
  const { data, receipt } = post.response;
  id(post.key);
  assert.equal(data.status, 'accepted');
  assert.equal(receipt.idempotency_key, post.key);
  assert.equal(receipt.command_kind, 'timeline.commit');
  assert.equal(receipt.project_id, before.project_id);
  assert.deepEqual(receipt.result, data);
  assert.deepEqual(entry.receipt, receipt);
  assert.equal(entry.publication_id, receipt.receipt_id);
  assert.equal(entry.revision_id, data.accepted_revision_id);
  assert.deepEqual(entry.previous, before.head);
  assert.equal(entry.intent, 'recorded');
  assert.equal(request.source.via, 'app');
  assert.equal(request.project_id, before.project_id);
  assert.equal(request.timeline_id, before.timeline_id);
  assert.deepEqual(request.commands, data.commands);
  for (const key of ['revision_id', 'publication_id']) {
    assert.equal(request['base_' + key], before.head[key]);
    assert.equal(data['base_' + key], before.head[key]);
    assert.equal(data['previous_' + key], before.head[key]);
    assert.notEqual(entry[key], before.head[key]);
  }
  const inverse = action === 'Undo' || action === 'Redo';
  assert.deepEqual(entry.records.undo_of, inverse ? [before.head.publication_id] : []);
  if (inverse) {
    assert.equal(request.label, action + ' timeline');
    assert.equal(request.commands.length, 1);
    assert.equal(request.commands[0].op, 'timeline.inverse');
    assert.deepEqual(request.commands[0].args.publications, entry.records.undo_of);
  }
  const canonical_document = data.canonical_document;
  const payload = structuredClone(before.canonical_document.parent_revision.payload);
  // This journey changes one App track label only. The Agent edit, opaque data
  // and every dependency must all survive, including through inverse commits.
  assert.notEqual(payload.config.tracks[0].label, label);
  payload.config.tracks[0].label = label;
  assert.deepEqual(canonical_document.parent_revision.payload, payload);
  for (const field of ['shot_revisions', 'internal_timeline_revisions', 'dependency_manifest'])
    assert.deepEqual(canonical_document[field], before.canonical_document[field]);
  const head = { revision_id: entry.revision_id, publication_id: entry.publication_id };
  const next = { ...before, head, canonical_document };
  checkContinuity(next, next);
  return next;
}

export function checkReconciliation(posts, history) {
  assert.equal(posts.length, 2);
  const [lost, replay] = posts;
  assert.equal(lost.failed, true);
  assert.equal(lost.outcome, 'retry');
  assert.equal(replay.status, 200);
  assert.equal(lost.key, replay.key);
  assert.equal(lost.body, replay.body);
  assert.deepEqual(lost.response, replay.response);
  const matches = history.filter(entry => entry.receipt.idempotency_key === lost.key);
  assert.equal(matches.length, 1);
  assert.deepEqual(matches[0].receipt, replay.response.receipt);
}

export function checkRetry(record) {
  const { src, clip, revision, failures, error, read, frame } = record;
  [src, clip, revision].forEach(id);
  assert.equal(record.navigations, 0);
  assert.ok(failures.length > 0);
  for (const failure of failures) {
    assert.equal(failure.src, src);
    assert.ok(failure.start >= record.seek && failure.end >= failure.start && failure.end <= error.at);
  }
  assert.equal(error.src, src);
  assert.equal(error.clip, clip);
  assert.equal(error.visible, true);
  assert.equal(read.src, src);
  assert.ok([200, 206].includes(read.status) && read.bytes > 0);
  assert.ok(error.at <= record.click && record.click <= read.start && read.start <= read.end && read.end <= frame.at);
  assert.equal(frame.cleared, true);
  assert.equal(frame.revision, revision);
  assert.equal(frame.src, src);
  assert.equal(frame.presented, record.requested);
  assert.ok(frame.comparison.match < 0.08 && frame.comparison.wrongShot > 0.08 && frame.comparison.wrongTime > 0.08);
}

export function checkCleanup(record) {
  assert.ok(Number.isSafeInteger(record.owner.pid) && record.owner.pid > 1);
  id(record.owner.birth);
  assert.equal(record.owner.group, record.owner.pid);
  assert.deepEqual(record.beforeClose, record.owner);
  assert.equal(record.disconnected, true);
  assert.equal(record.exitCode, 0);
  assert.equal(record.signal, null);
  assert.equal(record.process, 'ESRCH');
  assert.equal(record.group, 'ESRCH');
}
