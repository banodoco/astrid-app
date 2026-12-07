#!/usr/bin/env node
// release-guard: the install tuple and the public `release` number move together.
//
// The install tuple is the manifest without `release` and `required`, plus the
// three public bootstrap files. If the tuple changes, `release` must rise by
// exactly 1. If it does not change, `release` must stay the same. `required`
// is validated on its own.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { canonical, checkManifest, validateRequired } from './pin.mjs';

export const MANIFEST_PATH = 'public/install-manifest.json';
export const BOOTSTRAP_PATHS = ['public/install', 'public/install.ps1', 'public/install.sh'];
export const APP_RUNTIME_LOCK_PATH = 'runtime.lock.json';

const SHA = /^[0-9a-f]{40}$/;

function parseManifest(bytes, label) {
  let manifest;
  try {
    manifest = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error.message}`);
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error(`${label} must be a JSON object`);
  }
  return manifest;
}

// A base manifest without `release` is the Release-0 shape, so it reads as 0.
// A head manifest must state its release explicitly.
function releaseOf(manifest, label, { required }) {
  if (!Object.hasOwn(manifest, 'release')) {
    if (required) throw new Error(`${label} must declare an integer release`);
    return 0;
  }
  if (!Number.isSafeInteger(manifest.release) || manifest.release < 0) {
    throw new Error(`${label} release must be a non-negative integer`);
  }
  return manifest.release;
}

function tupleParts(snapshot) {
  const manifest = parseManifest(snapshot.manifest, 'install-manifest.json');
  const rest = { ...manifest };
  delete rest.release;
  delete rest.required;
  // Only the hexadecimal spelling of a valid schema digest is insignificant.
  if (typeof rest.runtime?.schema_digest === 'string' && /^sha256:[0-9a-fA-F]{64}$/.test(rest.runtime.schema_digest)) {
    rest.runtime = { ...rest.runtime, schema_digest: rest.runtime.schema_digest.toLowerCase() };
  }
  const parts = { 'manifest (without release and required)': JSON.stringify(canonical(rest)) };
  for (const file of BOOTSTRAP_PATHS) {
    const bytes = snapshot.bootstraps[file];
    if (!bytes) throw new Error(`${file} is missing from the snapshot`);
    parts[file] = bytes.toString('base64');
  }
  return parts;
}

// The owner's exact one-off R16 version-label correction (astrid-dev #3336).
// The original Git blob binds all published install inputs. The expected bytes
// change only version, versions[16], and the corrected Dev record source SHA.
// That source must separately pass the Dev exact-head approval/render gate.
const R16_ORIGINAL_MANIFEST = '8bda86fdf260d379dcd4a1834103ec7d3c8c0efb';

function isR16VersionCorrection(base, head, headManifest, changed) {
  if (changed.length !== 1 || changed[0] !== 'manifest (without release and required)') return false;
  const blob = createHash('sha1').update(`blob ${base.manifest.length}\0`).update(base.manifest).digest('hex');
  if (blob !== R16_ORIGINAL_MANIFEST) return false;
  const original = parseManifest(base.manifest, 'original R16 manifest');
  const source = headManifest.source?.sha;
  if (typeof source !== 'string' || !SHA.test(source) || source === original.source.sha) return false;
  original.version = '0.0.16';
  original.versions['16'] = '0.0.16';
  original.source.sha = source;
  return head.manifest.equals(Buffer.from(`${JSON.stringify(original, null, 2)}\n`));
}

// Snapshot shape: { manifest: Buffer, bootstraps: { 'public/install': Buffer, ... } }
export function checkReleaseGuard({ base, head }) {
  const baseManifest = parseManifest(base.manifest, 'base install-manifest.json');
  const headManifest = parseManifest(head.manifest, 'head install-manifest.json');
  const baseRelease = releaseOf(baseManifest, 'base install-manifest.json', { required: false });
  const headRelease = releaseOf(headManifest, 'head install-manifest.json', { required: true });
  validateRequired(headManifest, headRelease, 'head install-manifest.json');
  // A floor this change sets must be the release it publishes. A floor pinned before the release is bumped
  // would sit one release behind, so the guard refuses it. Release 0 is "no floor yet"; an unchanged floor is not checked.
  const requiredChanged = JSON.stringify(canonical(baseManifest.required ?? null)) !== JSON.stringify(canonical(headManifest.required ?? null));
  // An absent or zero floor is valid for an unfloored release, not a way to
  // silently erase a published requirement (including Release 16's D3 floor).
  if ((baseManifest.required?.release ?? 0) > 0 && (headManifest.required?.release ?? 0) === 0) {
    throw new Error('required.release cannot remove a published floor');
  }
  if (requiredChanged && headManifest.required && headManifest.required.release !== 0 && headManifest.required.release !== headRelease) {
    throw new Error(`required.release ${headManifest.required.release} is not the release being published (${headRelease}); bump release, then pin --require`);
  }

  const baseParts = tupleParts(base);
  const headParts = tupleParts(head);
  const changed = Object.keys(baseParts).filter((key) => baseParts[key] !== headParts[key]);

  if (baseRelease === 16 && headRelease === 16 && !requiredChanged && isR16VersionCorrection(base, head, headManifest, changed)) {
    return 'R16 version metadata corrected: 0.1.0 -> 0.0.16; release 16 unchanged.';
  }
  if (changed.length > 0) {
    if (headRelease !== baseRelease + 1) {
      throw new Error(`install tuple changed (${changed.join(', ')}) but release is ${headRelease}; a tuple change requires release ${baseRelease + 1} (exactly +1 from ${baseRelease})`);
    }
    return `install tuple changed (${changed.join(', ')}); release ${baseRelease} -> ${headRelease}.`;
  }
  if (headRelease !== baseRelease) {
    throw new Error(`release changed from ${baseRelease} to ${headRelease} without an install tuple change; release must stay ${baseRelease}`);
  }
  return `install tuple unchanged; release ${headRelease} unchanged.`;
}

function readAtRef(repo, ref, file) {
  try {
    return execFileSync('git', ['-C', repo, 'show', `${ref}:${file}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    throw new Error(`${file} cannot be read at ${ref}: ${error.stderr?.toString().trim() || error.message}`);
  }
}

function resolveCommit(repo, ref) {
  let sha;
  try {
    sha = execFileSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    throw new Error(`${ref} is not a commit in this checkout`);
  }
  if (!SHA.test(sha)) throw new Error(`${ref} did not resolve to a full commit SHA`);
  return sha;
}

export function readSnapshot(repo, ref) {
  const commit = resolveCommit(repo, ref);
  const bootstraps = {};
  for (const file of BOOTSTRAP_PATHS) bootstraps[file] = readAtRef(repo, commit, file);
  return { manifest: readAtRef(repo, commit, MANIFEST_PATH), bootstraps };
}

// The App's own runtime.lock.json must name the same Runtime the manifest pins.
export function checkAppRuntimeLock(manifest, lockBytes) {
  const lock = parseManifest(lockBytes, 'App runtime.lock.json');
  if (!SHA.test(lock.source_commit ?? '')) throw new Error('App runtime.lock.json needs a full source_commit');
  if (manifest.runtime?.sha !== lock.source_commit) {
    throw new Error(`install-manifest.json runtime.sha ${manifest.runtime?.sha ?? '(missing)'} does not match App runtime.lock.json source_commit ${lock.source_commit}`);
  }
  return `install-manifest.json runtime.sha matches App runtime.lock.json source_commit ${lock.source_commit}.`;
}

// `--pins` adds the pin.mjs --check logic at the head: the App lock agreement, then the Agent pins and schema digest.
// It needs the network (Agent and Runtime repositories), so it is opt-in; CI passes it.
async function checkHeadPins(repo, headRef, headSnapshot) {
  const manifest = parseManifest(headSnapshot.manifest, 'head install-manifest.json');
  const lockBytes = readAtRef(repo, headRef, APP_RUNTIME_LOCK_PATH);
  const lockMessage = checkAppRuntimeLock(manifest, lockBytes);
  const pinMessage = await checkManifest(manifest);
  return `${lockMessage} ${pinMessage}`;
}

async function main(argv) {
  const pins = argv.includes('--pins');
  const [baseRef, headRef = 'HEAD', ...extra] = argv.filter((arg) => arg !== '--pins');
  if (!baseRef || extra.length) {
    throw new Error('Usage: node scripts/installer/release-guard.mjs <base-ref-or-sha> [head-ref] [--pins]');
  }
  const repo = process.cwd();
  const head = readSnapshot(repo, headRef);
  let message = checkReleaseGuard({ base: readSnapshot(repo, baseRef), head });
  if (pins) message = `${message}\n${await checkHeadPins(repo, headRef, head)}`;
  process.stdout.write(`${message}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`release guard refused: ${error.message}\n`);
    process.exitCode = 1;
  });
}
