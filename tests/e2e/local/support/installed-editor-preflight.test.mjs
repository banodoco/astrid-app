import { fixtureSource } from './installed-build-fixture.mjs';
import { buildInputs, inspectSource } from './installed-build-receipt.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { validateInstalledBuild, validateAndReserveFixture, assertCleanResult, assertFreshLabel, requireInstalledInputs, requirePreEditHead, isSelectedCommit, acceptedRevision, assertAcceptedHeads } from './installed-editor-preflight.mjs';
import Reporter from '../../../../config/testing/installed-editor-reporter.mjs';

const hash = (s) => createHash('sha256').update(s).digest('hex');
function setup(t, { release = 17, script = 'x={VITE_RUNTIME_ORIGIN:"http://127.0.0.1:17340"}' } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'installed-editor-offline-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { dist, manifest, appSha, app } = fixtureSource(root); const ledger = path.join(root, 'ledger');
  mkdirSync(path.join(dist, 'assets'), { recursive: true }); mkdirSync(ledger, { mode: 0o700 });
  writeFileSync(path.join(dist, 'install-manifest.json'), manifest);
  const build = JSON.stringify({ app: appSha, release });
  const index = '<script type="module" src="/assets/index.js"></script>';
  writeFileSync(path.join(dist, 'build.json'), build); writeFileSync(path.join(dist, 'index.html'), index);
  writeFileSync(path.join(dist, 'assets/index.js'), script);
  const runDir = path.join(root, 'run'); mkdirSync(runDir, { mode: 0o700 });
  const receiptFile = path.join(runDir, 'receipt.json');
  const ledgerAnchorFile = path.join(root, 'independent-anchor.json');
  const ledgerStat = statSync(ledger);
  const ledgerAnchorContent = JSON.stringify({ version: 1, directory: ledger, device: ledgerStat.dev, inode: ledgerStat.ino });
  writeFileSync(ledgerAnchorFile, ledgerAnchorContent, { mode: 0o600 });
  const ledgerAnchorSha256 = hash(ledgerAnchorContent);
  const dataRoot = path.join(root, 'data'); mkdirSync(dataRoot, { mode: 0o700 });
  const discoveryFile = path.join(dataRoot, 'discovery.json'); const credentialFile = path.join(dataRoot, 'credential.json');
  writeFileSync(discoveryFile, '{}', { mode: 0o600 }); writeFileSync(credentialFile, '{}', { mode: 0o600 });
  const installRoot = path.join(root, 'install'); mkdirSync(installRoot);
  const agentModule = path.join(installRoot, 'agent.py'); const runtimeModule = path.join(installRoot, 'runtime.py');
  writeFileSync(agentModule, 'agent'); writeFileSync(runtimeModule, 'runtime');
  const receipt = { version: 1, appSha, agentSha: 'b'.repeat(40), runtimeSha: 'c'.repeat(40), release: 17, buildSha256: hash(build), indexSha256: hash(index), assetSha256: hash(script), assetPath: '/assets/index.js', doorOrigin: 'http://127.0.0.1:17340', installedInstanceId: 'instance', installRoot, agentModule, runtimeModule, agentModuleSha256: hash('agent'), runtimeModuleSha256: hash('runtime'), disposableRealmId: 'realm', disposableDataRoot: dataRoot, usedHeadDirectory: ledger };
  writeFileSync(receiptFile, JSON.stringify(receipt), { mode: 0o600 });
  const descriptor = { doorEndpoint: receipt.doorOrigin, hostedOrigin: 'https://astrid.test:4444', realmId: 'realm', runtimeInstanceId: 'instance', dataRoot, discoveryFile, productCredentialFile: credentialFile, revisions: { app: appSha, astrid: receipt.agentSha, runtime: receipt.runtimeSha }, projectId: 'project', projectSlug: 'slug', timelineId: 'timeline', headRevisionId: 'head' };
  const discovery = { door_endpoint: receipt.doorOrigin, door_origin: descriptor.hostedOrigin, active_realm: 'realm', runtime_instance_id: 'instance' };
  const project = { project_id: 'project', slug: 'slug', realm_id: 'realm' };
  const timeline = { project_id: 'project', timeline_id: 'timeline', head_revision_id: 'head' };
  const buildReceiptFile = path.join(root, 'candidate.json');
  const distSha256 = hash([[script, 'assets/index.js'], [build, 'build.json'], [index, 'index.html'], [manifest, 'install-manifest.json']]
    .map(([bytes, name]) => hash(bytes) + '  ./' + name + '\n').join(''));
  const candidate = JSON.stringify({ version: 1, command: 'npm run build:hosted', node: process.version,
    npm: '10.0.0', vite: '7.0.0', inputs: buildInputs(appSha, receipt.doorOrigin), ...inspectSource(app),
    fileCount: 4, distSha256, buildSha256: hash(build), indexSha256: hash(index),
    assetPath: receipt.assetPath, assetSha256: hash(script), doorOrigin: receipt.doorOrigin });
  writeFileSync(buildReceiptFile, candidate, { mode: 0o600 });
  return { buildReceiptFile, acceptedBuildSha256: hash(candidate), dist, receiptFile, receipt, descriptor, discovery, project, timeline, ledger, ledgerAnchorFile, ledgerAnchorSha256 };
}
const reject = (f, msg) => assert.throws(f, msg);
test('valid installed receipt joins build, discovery, project and a fresh head', (t) => {
  const f = setup(t); assert.equal(validateInstalledBuild(f).origin, f.descriptor.doorEndpoint);
  validateAndReserveFixture(f); reject(() => validateAndReserveFixture(f), /already used/);
  f.descriptor.headRevisionId = 'new-head'; f.timeline.head_revision_id = 'new-head';
  reject(() => validateAndReserveFixture(f), /already used/);
});
test('wrong endpoint or hosted origin fails closed', (t) => {
  const f = setup(t); f.discovery.door_endpoint = 'http://127.0.0.1:29341'; reject(() => validateInstalledBuild(f), /door origin mismatch/);
  f.discovery.door_endpoint = f.descriptor.doorEndpoint; f.discovery.door_origin = 'https://other.test:4444'; reject(() => validateInstalledBuild(f), /hosted origin mismatch/);
});
test('release 16, wrong asset hash and ambiguous origin fail', (t) => {
  const prior = setup(t, { release: 16 }); reject(() => validateInstalledBuild(prior), /build identity mismatch/);
  const wrong = setup(t); writeFileSync(path.join(wrong.dist, 'assets/index.js'), 'different'); reject(() => validateInstalledBuild(wrong), /asset digest mismatch/);
  const ambiguous = setup(t, { script: 'x={VITE_RUNTIME_ORIGIN:"http://127.0.0.1:17340"}; y={VITE_RUNTIME_ORIGIN:"http://127.0.0.1:29341"}' });
  reject(() => validateInstalledBuild(ambiguous), /ambiguous compiled door origin/);
});
test('wrong selected App identity and borrowed tuple fail', (t) => {
  const f = setup(t); f.receipt.appSha = 'd'.repeat(40); writeFileSync(f.receiptFile, JSON.stringify(f.receipt));
  reject(() => validateInstalledBuild(f), /build identity mismatch/);
  const g = setup(t); g.descriptor.revisions.astrid = 'e'.repeat(40);
  reject(() => validateInstalledBuild(g), /descriptor tuple mismatch/);
  const h = setup(t); h.receipt.agentModule = path.join(h.dist, 'index.html'); writeFileSync(h.receiptFile, JSON.stringify(h.receipt));
  reject(() => validateInstalledBuild(h), /outside installed root/);
});
test('missing compiled origin and incorrect or extra referenced asset fail', (t) => {
  const missing = setup(t, { script: 'const x=1' }); reject(() => validateInstalledBuild(missing), /missing or nonliteral compiled door origin/);
  const dynamic = setup(t, { script: 'x={VITE_RUNTIME_ORIGIN:"http://127.0.0.1:17340"}; y={VITE_RUNTIME_ORIGIN:resolve()}' });
  reject(() => validateInstalledBuild(dynamic), /missing or nonliteral compiled door origin/);
  const f = setup(t); const index = '<script src="/assets/index.js"></script><script src="/assets/extra.js"></script>';
  writeFileSync(path.join(f.dist, 'index.html'), index); f.receipt.indexSha256 = hash(index); writeFileSync(f.receiptFile, JSON.stringify(f.receipt));
  reject(() => validateInstalledBuild(f), /ambiguous referenced asset/);
});
test('wrong project, timeline and stale head fail', (t) => {
  const f = setup(t); f.project.slug = 'wrong'; reject(() => validateAndReserveFixture(f), /project mismatch/);
  f.project.slug = 'slug'; f.timeline.timeline_id = 'wrong'; reject(() => validateAndReserveFixture(f), /timeline\/project\/head mismatch/);
  f.timeline.timeline_id = 'timeline'; f.timeline.head_revision_id = 'old'; reject(() => validateAndReserveFixture(f), /timeline\/project\/head mismatch/);
  f.timeline.head_revision_id = 'head'; f.timeline.project_id = 'wrong'; reject(() => validateAndReserveFixture(f), /timeline\/project\/head mismatch/);
  delete f.timeline.project_id; reject(() => validateAndReserveFixture(f), /timeline\/project\/head mismatch/);
});
test('swapped receipt ledger is refused by independent anchor', (t) => {
  const f = setup(t); validateInstalledBuild(f); validateAndReserveFixture(f);
  const other = path.join(path.dirname(f.ledger), 'new-ledger'); mkdirSync(other, { mode: 0o700 });
  f.receipt.usedHeadDirectory = other; writeFileSync(f.receiptFile, JSON.stringify(f.receipt));
  reject(() => validateInstalledBuild(f), /substituted or per-run ledger/);
  const changed = statSync(other);
  writeFileSync(f.ledgerAnchorFile, JSON.stringify({ version: 1, directory: other, device: changed.dev, inode: changed.ino }));
  reject(() => validateInstalledBuild(f), /anchor digest mismatch/);
});
test('installed config requires nonblank inputs and lane', () => {
  const env = { ASTRID_INSTALLED_EDITOR_BUILD_RECEIPT: '/build', ASTRID_INSTALLED_EDITOR_BUILD_RECEIPT_SHA256: hash('candidate'), ASTRID_INSTALLED_EDITOR_RECEIPT: '/receipt', ASTRID_INSTALLED_EDITOR_LEDGER_ANCHOR: '/anchor', ASTRID_INSTALLED_EDITOR_LEDGER_ANCHOR_SHA256: 'f'.repeat(64), ASTRID_QUICK_DESCRIPTOR: '/descriptor', ASTRID_APP_DIRECT_DIST: '/dist', ASTRID_REQUIRE_LANES: 'direct-journey' };
  requireInstalledInputs(env);
  for (const key of Object.keys(env)) for (const value of [undefined, '', '   ']) reject(() => requireInstalledInputs({ ...env, [key]: value }), /missing/);
});
test('health-only, wrong project, failed receipt and different reopened head are rejected', () => {
  const d = { doorEndpoint: 'http://127.0.0.1:17340', projectId: 'p', timelineId: 't', headRevisionId: 'old' };
  const basePin = { revision_id: 'old', publication_id: 'pub-old' };
  const timeline = { project_id: 'p', timeline_id: 't', head_revision_id: 'old', head_publication_id: 'pub-old' };
  assert.deepEqual(requirePreEditHead(timeline, d, 'old'), basePin);
  reject(() => requirePreEditHead({ ...timeline, head_publication_id: null }, d, 'old'), /missing pre-edit head pair/);
  reject(() => requirePreEditHead({ ...timeline, head_revision_id: null }, d, 'old'), /pre-edit timeline or revision mismatch/);
  reject(() => requirePreEditHead({ ...timeline, head_revision_id: 'other' }, d, 'old'), /pre-edit timeline or revision mismatch/);
  const req = { url: `${d.doorEndpoint}/api/runtime/v1/projects/p/timelines/t/commit`, method: 'POST', body: { project_id: 'p', timeline_id: 't', base_revision_id: 'old', base_publication_id: 'pub-old' } };
  assert.equal(isSelectedCommit(req, d, basePin), true);
  assert.equal(isSelectedCommit({ ...req, method: 'GET', url: `${d.doorEndpoint}/api/runtime/v1/health` }, d, basePin), false);
  assert.equal(isSelectedCommit({ ...req, url: `${d.doorEndpoint}/api/runtime/v1/projects/other/timelines/t/commit` }, d, basePin), false);
  assert.equal(isSelectedCommit({ ...req, url: `${d.doorEndpoint}/api/runtime/v1/projects/p/timelines/other/commit` }, d, basePin), false);
  assert.equal(isSelectedCommit({ ...req, body: { ...req.body, project_id: 'other' } }, d, basePin), false);
  assert.equal(isSelectedCommit({ ...req, body: { ...req.body, base_revision_id: 'other' } }, d, basePin), false);
  assert.equal(isSelectedCommit({ ...req, body: { ...req.body, base_publication_id: 'other' } }, d, basePin), false);
  const noPublication = { ...req.body }; delete noPublication.base_publication_id;
  assert.equal(isSelectedCommit({ ...req, body: noPublication }, d, basePin), false);
  const noRevision = { ...req.body }; delete noRevision.base_revision_id;
  assert.equal(isSelectedCommit({ ...req, body: noRevision }, d, basePin), false);
  assert.equal(isSelectedCommit({ ...req, body: { ...req.body, dry_run: true } }, d, basePin), false);
  assert.equal(isSelectedCommit({ ...req, body: { ...req.body, dry_run: 'false' } }, d, basePin), false);
  assert.equal(isSelectedCommit({ ...req, body: { ...req.body, dry_run: false } }, d, basePin), true);
  const canonical = (value) => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) : item);
  const digested = (value) => `sha256:${hash(canonical(value))}`;
  const parentPayload = { config: { tracks: [{ id: 'V1', kind: 'visual', label: 'Edited in the App' }], clips: [] }, registry: { assets: {} }, clips: [], occurrences: [] };
  const doc = { schema_version: 1, project_id: 'p', timeline_id: 't', parent_revision: { revision_id: 'new', content_digest: digested(parentPayload), payload: parentPayload }, shot_revisions: [], internal_timeline_revisions: [], dependency_manifest: { shots: [], internal_timelines: [], media: [], documents: [] } };
  const commands = [{ schema_version: 1, op: 'track.set', version: '1', select: 'parent/track:V1', args: { values: { label: 'Edited in the App' }, clear: [] } }];
  const request = { api_version: 1, project_id: 'p', timeline_id: 't', base_revision_id: 'old', base_publication_id: 'pub-old', commands };
  const data = { status: 'accepted', base_revision_id: 'old', base_publication_id: 'pub-old', previous_revision_id: 'old', previous_publication_id: 'pub-old', accepted_revision_id: 'new', rebased_onto: null, document_digest: digested(doc), id_map: {}, canonical_document: doc, commands, provider_version: 'provider-1', compiler_version: 'compiler-1', publisher: 'actor-1' };
  const example = (kind = 'accepted') => {
    const result = { ...structuredClone(data), status: kind };
    if (kind !== 'accepted') { result.previous_revision_id = 'intervening'; result.previous_publication_id = 'pub-intervening'; result.rebased_onto = { revision_id: 'intervening', publication_id: 'pub-intervening' }; }
    const requestHash = hash(canonical({ operation: 'commitTimeline', path: '/v1/projects/p/timelines/t/commit', publisher: result.publisher, request }));
    return { status: 200, data: result, requestKey: 'key.1', receipt: { receipt_id: 'txn', command_kind: 'timeline.commit', idempotency_key: 'key.1', request_hash: requestHash, project_id: 'p', created_at: '2026-12-16T03:18:00.000+00:00', result: structuredClone(result), project_seq: [1, 1], event_ids: ['event-1'] } };
  };
  assert.equal(acceptedRevision(example('accepted'), basePin, d), 'new');
  for (const status of ['rebased', 'merged']) reject(() => acceptedRevision(example(status), basePin, d), /not an ordinary accepted mutation/);
  const reordered = example(); reordered.receipt.result = Object.fromEntries(Object.entries(reordered.data).reverse());
  assert.equal(acceptedRevision(reordered, basePin, d), 'new');
  const bad = (change, pattern) => { const value = example(); change(value); reject(() => acceptedRevision(value, basePin, d), pattern); };
  bad((x) => { x.status = 500; }, /successful changed/);
  bad((x) => { x.data.accepted_revision_id = 'old'; }, /successful changed/);
  bad((x) => { x.data.status = 'preview'; }, /not an ordinary accepted mutation/);
  for (const field of ['base_revision_id', 'base_publication_id', 'previous_revision_id', 'previous_publication_id']) {
    bad((x) => { x.data[field] = 'other'; x.receipt.result[field] = 'other'; }, /commit base, previous head or rebased_onto mismatch/);
    bad((x) => { delete x.data[field]; delete x.receipt.result[field]; }, /commit base, previous head or rebased_onto mismatch/);
  }
  bad((x) => { x.data.rebased_onto = { revision_id: 'other', publication_id: 'pub-other' }; x.receipt.result.rebased_onto = structuredClone(x.data.rebased_onto); }, /commit base, previous head or rebased_onto mismatch/);
  bad((x) => { delete x.data.rebased_onto; delete x.receipt.result.rebased_onto; }, /commit base, previous head or rebased_onto mismatch/);
  bad((x) => { x.receipt = null; }, /missing mutation receipt/);
  bad((x) => { x.receipt.project_id = 'other'; }, /project or command mismatch/);
  bad((x) => { x.receipt.command_kind = 'timeline.preview'; }, /project or command mismatch/);
  bad((x) => { x.receipt.receipt_id = ''; }, /invalid mutation receipt fields/);
  bad((x) => { x.receipt.idempotency_key = ''; }, /invalid or mismatched request key/);
  bad((x) => { x.receipt.idempotency_key = 'other'; }, /invalid or mismatched request key/);
  bad((x) => { x.requestKey = 'bad key'; }, /invalid or mismatched request key/);
  bad((x) => { x.requestKey = null; }, /invalid or mismatched request key/);
  bad((x) => { x.requestKey = 'key.1\n'; x.receipt.idempotency_key = 'key.1\n'; }, /invalid or mismatched request key/);
  bad((x) => { x.receipt.request_hash = ''; }, /invalid request hash/);
  bad((x) => { x.receipt.request_hash = 'A'.repeat(64); }, /invalid request hash/);
  bad((x) => { x.receipt.request_hash = `${'a'.repeat(64)}\n`; }, /invalid request hash/);
  bad((x) => { x.receipt.created_at = ''; }, /invalid receipt timestamp/);
  bad((x) => { x.receipt.created_at = '2026-02-30T03:18:00.000+00:00'; }, /invalid receipt timestamp/);
  for (const seq of [[1, 2], [9, 1], [0, 0]]) bad((x) => { x.receipt.project_seq = seq; }, /invalid project sequence/);
  for (const events of [[], ['']]) bad((x) => { x.receipt.event_ids = events; }, /missing event IDs/);
  bad((x) => { x.receipt.result = null; }, /receipt result differs/);
  bad((x) => { x.receipt.result = { ...x.data, status: 'merged' }; }, /receipt result differs/);
  bad((x) => { x.data.canonical_document.project_id = 'other'; x.receipt.result = structuredClone(x.data); }, /receipt identity mismatch/);
  bad((x) => { x.data.document_digest = 'bad'; x.receipt.result = structuredClone(x.data); }, /invalid commit digest/);
  assertAcceptedHeads('new', 'new', 'new');
  assert.equal(JSON.stringify({ same: true }), JSON.stringify({ same: true }));
  reject(() => assertAcceptedHeads('new', 'new', 'other'), /not the saved and reopened head/);
});
test('fresh initial label is nonempty and differs from the saved label', () => {
  assertFreshLabel('V1');
  for (const label of ['', '   ', 'Edited in the App']) reject(() => assertFreshLabel(label), /initial label/);
});
test('single clean result only; skipped, flaky and absent fail', () => {
  assertCleanResult({ expected: 1, unexpected: 0, skipped: 0, flaky: 0 });
  for (const stats of [{ expected: 0, unexpected: 0, skipped: 1, flaky: 0 }, { expected: 1, unexpected: 0, skipped: 0, flaky: 1 }, { expected: 0, unexpected: 0, skipped: 0, flaky: 0 }]) reject(() => assertCleanResult(stats), /skipped/);
  const reporter = new Reporter(); reporter.onTestEnd({ expectedStatus: 'passed' }, { status: 'skipped', retry: 0 }); assert.deepEqual(reporter.onEnd(), { status: 'failed' });
  const retried = new Reporter(); retried.onTestEnd({ expectedStatus: 'passed' }, { status: 'passed', retry: 1 }); assert.deepEqual(retried.onEnd(), { status: 'failed' });
  const empty = new Reporter(); assert.deepEqual(empty.onEnd(), { status: 'failed' });
  const ok = new Reporter(); ok.onTestEnd({ expectedStatus: 'passed' }, { status: 'passed', retry: 0 }); assert.equal(ok.onEnd(), undefined);
});
test('normal direct prerequisite still refuses missing Runtime checkout', () => {
  const script = `import { harnessUnavailableReason } from './config/testing/skipConditions.mjs'; console.log(harnessUnavailableReason())`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: process.cwd(), env: { ...process.env, ASTRID_RUNTIME_CHECKOUT: '/definitely-not-a-runtime-checkout', ASTRID_INSTALLED_EDITOR_RECEIPT: '' }, encoding: 'utf8' });
  assert.match(out, /Runtime venv not found/);
});

test('real Playwright config refuses blank inputs before setup and collects one valid synthetic witness', { timeout: 90_000 }, (t) => {
  const f = setup(t);
  const descriptorFile = path.join(path.dirname(f.receiptFile), 'descriptor.json');
  const descriptor = { ...f.descriptor, version: 1, sourceManifest: path.join(f.descriptor.dataRoot, 'source.json'), astridCredentialFile: f.descriptor.productCredentialFile, resultFile: path.join(f.descriptor.dataRoot, 'result.json') };
  writeFileSync(descriptorFile, JSON.stringify(descriptor), { mode: 0o600 });
  writeFileSync(f.descriptor.discoveryFile, JSON.stringify(f.discovery));
  const env = { ...process.env, ASTRID_INSTALLED_EDITOR_BUILD_RECEIPT: f.buildReceiptFile, ASTRID_INSTALLED_EDITOR_BUILD_RECEIPT_SHA256: f.acceptedBuildSha256, ASTRID_INSTALLED_EDITOR_RECEIPT: f.receiptFile, ASTRID_INSTALLED_EDITOR_LEDGER_ANCHOR: f.ledgerAnchorFile, ASTRID_INSTALLED_EDITOR_LEDGER_ANCHOR_SHA256: f.ledgerAnchorSha256, ASTRID_QUICK_DESCRIPTOR: descriptorFile, ASTRID_APP_DIRECT_DIST: f.dist, ASTRID_REQUIRE_LANES: 'direct-journey' };
  delete env.NODE_OPTIONS; delete env.NODE_PATH; delete env.PYTHONPATH;
  const args = ['test', '-c', 'playwright.installed-editor.config.ts', '--list', '--reporter=list'];
  const playwright = path.resolve('node_modules/.bin/playwright');
  for (const key of ['ASTRID_INSTALLED_EDITOR_BUILD_RECEIPT', 'ASTRID_INSTALLED_EDITOR_BUILD_RECEIPT_SHA256', 'ASTRID_INSTALLED_EDITOR_RECEIPT', 'ASTRID_INSTALLED_EDITOR_LEDGER_ANCHOR', 'ASTRID_INSTALLED_EDITOR_LEDGER_ANCHOR_SHA256', 'ASTRID_QUICK_DESCRIPTOR', 'ASTRID_APP_DIRECT_DIST', 'ASTRID_REQUIRE_LANES']) {
    for (const value of [undefined, '   ']) {
      const invalid = { ...env }; if (value === undefined) delete invalid[key]; else invalid[key] = value;
      let failure;
      try { execFileSync(playwright, args, { cwd: process.cwd(), env: invalid, encoding: 'utf8', stdio: 'pipe' }); }
      catch (error) { failure = error; }
      assert.ok(failure, `${key} ${String(value)} must fail`);
      const output = String(failure.stdout ?? '') + String(failure.stderr ?? '');
      assert.match(output, /installed editor preflight: missing/);
      assert.doesNotMatch(output, /\[direct\] building/);
    }
  }
  const list = execFileSync(playwright, args, { cwd: process.cwd(), env, encoding: 'utf8', stdio: 'pipe' });
  assert.match(list, /Total: 1 test in 1 file/);
  assert.match(list, /App: open the seeded project, edit, save, reload byte-identical/);
});
