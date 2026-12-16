// Test-only admission for the installed-editor witness. Normal direct journeys never call this.
import { verifyBuildReceipt } from './installed-build-receipt.mjs';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fullSha = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const fail = (why) => { throw new Error(`installed editor preflight: ${why}`); };
const need = (condition, why) => { if (!condition) fail(why); };
function privateFile(file) {
  need(path.isAbsolute(file), 'receipt must be absolute');
  const s = lstatSync(file);
  need(!s.isSymbolicLink() && s.isFile() && (s.mode & 0o077) === 0, 'receipt must be a private regular file');
  return JSON.parse(readFileSync(file, 'utf8'));
}
function within(root, relative) {
  need(typeof relative === 'string' && /^\/assets\/[A-Za-z0-9._-]+\.js$/.test(relative), 'unsafe asset path');
  const file = realpathSync(path.join(root, relative.slice(1)));
  need(file.startsWith(root + path.sep), 'asset escapes dist');
  return file;
}
/** Caller obtains receipt from independent accepted build evidence; no descriptor-only identities. */
export function validateInstalledBuild({ dist, receiptFile, descriptor, discovery, ledgerAnchorFile, ledgerAnchorSha256,
  buildReceiptFile = process.env.ASTRID_INSTALLED_EDITOR_BUILD_RECEIPT,
  acceptedBuildSha256 = process.env.ASTRID_INSTALLED_EDITOR_BUILD_RECEIPT_SHA256 }) {
  need(path.isAbsolute(dist), 'dist must be absolute');
  const root = realpathSync(dist);
  const receipt = privateFile(receiptFile);
  need(receipt.version === 1 && fullSha.test(receipt.appSha ?? '') && receipt.release === 17, 'missing selected release-17 App identity');
  for (const k of ['buildSha256', 'indexSha256', 'assetSha256']) need(digest.test(receipt[k] ?? ''), `invalid ${k}`);
  const buildBytes = readFileSync(path.join(root, 'build.json'));
  need(sha256(buildBytes) === receipt.buildSha256, 'build digest mismatch');
  const build = JSON.parse(buildBytes);
  need(build.app === receipt.appSha && build.release === 17, 'build identity mismatch');
  const index = readFileSync(path.join(root, 'index.html'));
  need(sha256(index) === receipt.indexSha256, 'index digest mismatch');
  const refs = [...index.toString('utf8').matchAll(/\b(?:src|href)=["'](\/assets\/[A-Za-z0-9._-]+\.js)["']/g)].map((m) => m[1]);
  need(refs.length === 1 && refs[0] === receipt.assetPath, 'missing or ambiguous referenced asset');
  const asset = readFileSync(within(root, refs[0]));
  need(sha256(asset) === receipt.assetSha256, 'asset digest mismatch');
  const text = asset.toString('utf8');
  const assignments = [...text.matchAll(/\bVITE_RUNTIME_ORIGIN\s*:/g)];
  const literals = [...text.matchAll(/\bVITE_RUNTIME_ORIGIN\s*:\s*["']([^"']*)["']/g)];
  need(assignments.length > 0 && assignments.length === literals.length, 'missing or nonliteral compiled door origin');
  const origins = new Set(literals.map((m) => m[1]));
  need(origins.size === 1, 'missing or ambiguous compiled door origin');
  const origin = [...origins][0];
  let url;
  try { url = new URL(origin); } catch { fail('invalid compiled door origin'); }
  need(url.protocol === 'http:' && url.hostname === '127.0.0.1' && !!url.port && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password, 'invalid compiled door origin');
  need(origin === receipt.doorOrigin && origin === descriptor.doorEndpoint && origin === discovery.door_endpoint, 'door origin mismatch');
  need(/^https:\/\/astrid\.test:\d+$/.test(descriptor.hostedOrigin ?? '') && descriptor.hostedOrigin === discovery.door_origin, 'hosted origin mismatch');
  need(descriptor.realmId === discovery.active_realm && descriptor.runtimeInstanceId === discovery.runtime_instance_id, 'realm/instance mismatch');
  need(descriptor.revisions?.app === receipt.appSha, 'descriptor App mismatch');
  need(fullSha.test(receipt.agentSha ?? '') && fullSha.test(receipt.runtimeSha ?? '') && descriptor.revisions?.astrid === receipt.agentSha && descriptor.revisions?.runtime === receipt.runtimeSha, 'descriptor tuple mismatch');
  need(receipt.installedInstanceId === descriptor.runtimeInstanceId, 'installed observation instance mismatch');
  need(typeof receipt.installRoot === 'string' && path.isAbsolute(receipt.installRoot), 'missing independently selected installed root');
  const installRoot = realpathSync(receipt.installRoot);
  for (const name of ['agentModule', 'runtimeModule']) {
    const file = receipt[name];
    need(typeof file === 'string' && path.isAbsolute(file), `missing ${name}`);
    const resolved = realpathSync(file);
    need(resolved.startsWith(installRoot + path.sep), `${name} outside installed root`);
    need(digest.test(receipt[`${name}Sha256`] ?? '') && sha256(readFileSync(resolved)) === receipt[`${name}Sha256`], `${name} digest mismatch`);
  }
  need(typeof receipt.disposableRealmId === 'string' && receipt.disposableRealmId === descriptor.realmId, 'disposable realm not independently selected');
  need(typeof receipt.disposableDataRoot === 'string' && path.isAbsolute(receipt.disposableDataRoot) && descriptor.dataRoot === receipt.disposableDataRoot, 'disposable data root mismatch');
  const data = lstatSync(receipt.disposableDataRoot);
  need(!data.isSymbolicLink() && data.isDirectory() && (data.mode & 0o077) === 0, 'disposable data root must be private');
  const dataRoot = realpathSync(receipt.disposableDataRoot);
  need(typeof ledgerAnchorFile === 'string' && ledgerAnchorFile.trim() && path.isAbsolute(ledgerAnchorFile), 'missing independent ledger anchor');
  need(digest.test(ledgerAnchorSha256 ?? '') && sha256(readFileSync(ledgerAnchorFile)) === ledgerAnchorSha256, 'independent ledger anchor digest mismatch');
  const anchorPath = realpathSync(ledgerAnchorFile);
  const receiptDirectory = path.dirname(realpathSync(receiptFile));
  need(anchorPath !== realpathSync(receiptFile) && !anchorPath.startsWith(dataRoot + path.sep) && !anchorPath.startsWith(receiptDirectory + path.sep), 'ledger anchor must be outside per-run inputs');
  const anchor = privateFile(ledgerAnchorFile);
  need(anchor.version === 1 && typeof anchor.directory === 'string' && path.isAbsolute(anchor.directory), 'invalid ledger anchor');
  const ledger = realpathSync(anchor.directory);
  const ledgerStat = statSync(ledger);
  need(ledger === anchor.directory && ledger === receipt.usedHeadDirectory && !ledger.startsWith(dataRoot + path.sep) && !ledger.startsWith(receiptDirectory + path.sep), 'substituted or per-run ledger');
  need(ledgerStat.isDirectory() && (ledgerStat.mode & 0o077) === 0 && ledgerStat.dev === anchor.device && ledgerStat.ino === anchor.inode, 'ledger identity mismatch');
  for (const file of [descriptor.discoveryFile, descriptor.productCredentialFile]) {
    need(typeof file === 'string' && path.isAbsolute(file), 'missing private Runtime file');
    const resolved = realpathSync(file);
    const fileStat = lstatSync(file);
    need(!fileStat.isSymbolicLink() && fileStat.isFile() && (fileStat.mode & 0o077) === 0 && resolved.startsWith(dataRoot + path.sep), 'Runtime file outside private disposable root');
  }
  verifyBuildReceipt({ buildReceiptFile, acceptedBuildSha256, dist, receipt });
  return { origin, receipt, ledger, assetSha256: receipt.assetSha256 };
}
/** Validate separately observed Runtime records; reserve the head before the browser can edit it. */
export function validateAndReserveFixture({ receipt, ledger, descriptor, project, timeline }) {
  need(project?.project_id === descriptor.projectId && project?.slug === descriptor.projectSlug && project?.realm_id === descriptor.realmId, 'project mismatch');
  need(timeline?.project_id === descriptor.projectId && timeline?.timeline_id === descriptor.timelineId && timeline?.head_revision_id === descriptor.headRevisionId, 'timeline/project/head mismatch');
  need(ledger === receipt.usedHeadDirectory, 'substituted ledger');
  need(typeof ledger === 'string' && path.isAbsolute(ledger), 'missing head ledger');
  const info = lstatSync(ledger);
  need(!info.isSymbolicLink() && info.isDirectory() && (info.mode & 0o077) === 0, 'head ledger must be a private directory');
  const keys = [
    `project-${sha256(JSON.stringify([descriptor.realmId, descriptor.projectId]))}`,
    `timeline-${sha256(JSON.stringify([descriptor.realmId, descriptor.timelineId]))}`,
    `head-${sha256(JSON.stringify([descriptor.realmId, descriptor.projectId, descriptor.timelineId, descriptor.headRevisionId]))}`,
  ];
  for (const key of keys) {
    try { writeFileSync(path.join(ledger, key), 'reserved\n', { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error?.code === 'EEXIST') fail('fixture project, timeline or head already used'); throw error; }
  }
}
/** Explicit report check for a single selected witness, including skips and retries. */
export function assertCleanResult(stats) {
  need(stats?.expected === 1 && stats?.unexpected === 0 && stats?.skipped === 0 && stats?.flaky === 0, 'witness was skipped, retried, failed or missing');
}

export function assertFreshLabel(label) {
  need(typeof label === 'string' && !!label.trim() && label !== 'Edited in the App', 'fixture initial label is empty or already edited');
}

export function requireInstalledInputs(env) {
  for (const key of ['ASTRID_INSTALLED_EDITOR_BUILD_RECEIPT', 'ASTRID_INSTALLED_EDITOR_RECEIPT', 'ASTRID_INSTALLED_EDITOR_LEDGER_ANCHOR', 'ASTRID_QUICK_DESCRIPTOR', 'ASTRID_APP_DIRECT_DIST']) {
    need(typeof env[key] === 'string' && !!env[key].trim() && path.isAbsolute(env[key]), `missing or blank ${key}`);
  }
  need(digest.test(env.ASTRID_INSTALLED_EDITOR_BUILD_RECEIPT_SHA256 ?? ''), 'missing or invalid independently accepted build digest');
  need(digest.test(env.ASTRID_INSTALLED_EDITOR_LEDGER_ANCHOR_SHA256 ?? ''), 'missing or invalid independent ledger anchor digest');
  need((env.ASTRID_REQUIRE_LANES ?? '').split(',').map((x) => x.trim()).includes('direct-journey'), 'missing direct-journey lane');
}

export function requirePreEditHead(timeline, descriptor, observedRevision) {
  need(timeline?.project_id === descriptor.projectId && timeline?.timeline_id === descriptor.timelineId && timeline?.head_revision_id === descriptor.headRevisionId && timeline?.head_revision_id === observedRevision, 'pre-edit timeline or revision mismatch');
  need(typeof timeline.head_revision_id === 'string' && !!timeline.head_revision_id.trim() && typeof timeline.head_publication_id === 'string' && !!timeline.head_publication_id.trim(), 'missing pre-edit head pair');
  return { revision_id: timeline.head_revision_id, publication_id: timeline.head_publication_id };
}

export function isSelectedCommit({ url, method, body }, descriptor, baseHead) {
  let parsed;
  try { parsed = new URL(url); } catch { return false; }
  const expectedPath = `/api/runtime/v1/projects/${encodeURIComponent(descriptor.projectId)}/timelines/${encodeURIComponent(descriptor.timelineId)}/commit`;
  return typeof baseHead?.revision_id === 'string' && !!baseHead.revision_id.trim() && typeof baseHead?.publication_id === 'string' && !!baseHead.publication_id.trim() && method === 'POST' && parsed.origin === descriptor.doorEndpoint && parsed.pathname === expectedPath && !parsed.search && !parsed.hash && body?.project_id === descriptor.projectId && body?.timeline_id === descriptor.timelineId && body?.base_revision_id === baseHead.revision_id && body?.base_publication_id === baseHead.publication_id && (body?.dry_run === undefined || body.dry_run === false);
}

export function acceptedRevision({ status, data, receipt, requestKey }, baseHead, descriptor) {
  need(typeof baseHead?.revision_id === 'string' && !!baseHead.revision_id.trim() && typeof baseHead?.publication_id === 'string' && !!baseHead.publication_id.trim(), 'missing pre-edit head pair');
  need(status >= 200 && status < 300 && typeof data?.accepted_revision_id === 'string' && !!data.accepted_revision_id && data.accepted_revision_id !== baseHead.revision_id, 'missing successful changed commit receipt');
  need(data.status === 'accepted', 'commit is not an ordinary accepted mutation');
  need(data.base_revision_id === baseHead.revision_id && data.base_publication_id === baseHead.publication_id && data.previous_revision_id === baseHead.revision_id && data.previous_publication_id === baseHead.publication_id && data.rebased_onto === null, 'commit base, previous head or rebased_onto mismatch');
  need(receipt && typeof receipt === 'object' && !Array.isArray(receipt), 'missing mutation receipt');
  need(['receipt_id', 'command_kind', 'idempotency_key', 'request_hash', 'project_id', 'created_at'].every((key) => typeof receipt[key] === 'string') && !!receipt.receipt_id.trim(), 'invalid mutation receipt fields');
  need(receipt.project_id === descriptor.projectId && receipt.command_kind === 'timeline.commit', 'mutation receipt project or command mismatch');
  need(typeof requestKey === 'string' && /^[A-Za-z0-9][A-Za-z0-9._~-]{0,255}(?![\s\S])/.test(requestKey) && receipt.idempotency_key === requestKey, 'invalid or mismatched request key');
  need(receipt.request_hash.length === 64 && /^[a-f0-9]{64}$/.test(receipt.request_hash), 'invalid request hash');
  const stamp = receipt.created_at;
  const isoUtc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:Z|\+00:00)$/.test(stamp) ? stamp.replace(/\+00:00$/, 'Z') : '';
  const date = new Date(isoUtc);
  need(isoUtc && Number.isFinite(date.getTime()) && date.toISOString() === isoUtc, 'invalid receipt timestamp');
  need(Array.isArray(receipt.project_seq) && receipt.project_seq.length === 2 && receipt.project_seq.every((n) => Number.isSafeInteger(n) && n >= 1) && receipt.project_seq[0] === receipt.project_seq[1], 'invalid project sequence');
  need(Array.isArray(receipt.event_ids) && receipt.event_ids.length > 0 && receipt.event_ids.every((id) => typeof id === 'string' && !!id.trim()), 'missing event IDs');
  need(isDeepStrictEqual(receipt.result, data), 'receipt result differs from data');
  need(typeof data.document_digest === 'string' && /^sha256:[0-9a-f]{64}$/.test(data.document_digest) && data.id_map && typeof data.id_map === 'object' && !Array.isArray(data.id_map) && Object.entries(data.id_map).every(([key, value]) => key === value), 'invalid commit digest or identity map');
  need(data.canonical_document?.schema_version === 1 && data.canonical_document?.project_id === descriptor.projectId && data.canonical_document?.timeline_id === descriptor.timelineId && data.canonical_document?.parent_revision?.revision_id === data.accepted_revision_id, 'commit receipt identity mismatch');
  return data.accepted_revision_id;
}

export function assertAcceptedHeads(accepted, saved, reopened) {
  need(typeof accepted === 'string' && !!accepted && saved === accepted && reopened === accepted, 'accepted revision is not the saved and reopened head');
}
