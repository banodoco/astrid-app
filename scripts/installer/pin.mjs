import { createHash } from 'node:crypto';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const agentRepo = 'banodoco/astrid-agent';
const runtimeRepo = 'banodoco/astrid-runtime';
const usage = 'Usage: node scripts/installer/pin.mjs <agent-sha> [--require "<reason>"] | --check\n' +
  'Scratch: node scripts/installer/pin.mjs --steerable-motion <pins.json> --in <manifest> (<agent-sha> --out <new-file> | --check)';
export const CLI_VENDOR_LOCK_PATH = 'config/astrid-cli-surface/vendor.lock.json';
let manifestPath = path.join(process.cwd(), 'public/install-manifest.json');
const defaultPath = manifestPath;
let outputPath = manifestPath;

function rawUrl(repository, sha, file) {
  return `https://raw.githubusercontent.com/${repository}/${sha}/${file}`;
}

async function readRaw(repository, sha, file) {
  const response = await fetch(rawUrl(repository, sha, file));
  if (!response.ok) throw new Error(`Could not read ${repository}/${file} at ${sha}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

function sourcePath(value, label) {
  if (typeof value !== 'string' || !value || path.posix.isAbsolute(value)) {
    throw new Error(`Runtime contract manifest has an invalid ${label} path`);
  }
  const normalized = path.posix.normalize(value);
  if (normalized === '..' || normalized.startsWith('../')) {
    throw new Error(`Runtime contract manifest has an invalid ${label} path`);
  }
  return `contract/${normalized}`;
}

async function runtimeSchemaDigest(runtimeSha, reader = readRaw) {
  const contract = JSON.parse((await reader(runtimeRepo, runtimeSha, 'contract/manifest.json')).toString('utf8'));
  if (!Array.isArray(contract.schemas)) throw new Error('Runtime contract manifest needs a schemas list');
  const paths = [sourcePath(contract.openapi, 'OpenAPI'), ...contract.schemas.map((file) => sourcePath(file, 'schema'))];
  const contents = await Promise.all(paths.map((file) => reader(runtimeRepo, runtimeSha, file)));
  const hash = createHash('sha256');
  for (const [index, file] of paths.entries()) {
    const name = Buffer.from(file, 'utf8');
    const data = contents[index];
    const nameLength = Buffer.alloc(4);
    const dataLength = Buffer.alloc(8);
    nameLength.writeUInt32BE(name.length);
    dataLength.writeBigUInt64BE(BigInt(data.length));
    hash.update(nameLength).update(name).update(dataLength).update(data);
  }
  return `sha256:${hash.digest('hex')}`;
}

// `reader` is readRaw by default; the release guard and tests pass their own so the pin logic can run offline.
async function readAgentRuntime(agentSha, reader = readRaw) {
  const lock = JSON.parse((await reader(agentRepo, agentSha, 'runtime.lock.json')).toString('utf8'));
  if (!/^[0-9a-f]{40}$/.test(lock.source_commit ?? '')) {
    throw new Error(`Agent ${agentSha} runtime.lock.json needs a full source_commit`);
  }
  return lock.source_commit;
}

async function readAgentSources(agentSha, reader = readRaw) {
  const pins = JSON.parse((await reader(agentRepo, agentSha, 'astrid/packs/runpod/pins.json')).toString('utf8'));
  const sources = pins?.sources ?? {};
  const vibecomfy = sources.vibecomfy;
  const lifecycle = sources.lifecycle;
  if (!/^[0-9a-f]{40}$/.test(vibecomfy?.revision ?? '')) {
    throw new Error(`Agent ${agentSha} pins.json needs a full vibecomfy revision`);
  }
  if (!/^[0-9a-f]{40}$/.test(lifecycle?.revision ?? '') || typeof lifecycle.repository !== 'string') {
    throw new Error(`Agent ${agentSha} pins.json needs a full lifecycle revision and repository`);
  }
  if (typeof lifecycle.version !== 'string' || !lifecycle.version.trim()) {
    throw new Error(`Agent ${agentSha} pins.json needs a lifecycle version`);
  }
  return {
    vibecomfy: { sha: vibecomfy.revision },
    lifecycle: { repo: lifecycle.repository, sha: lifecycle.revision, version: lifecycle.version },
  };
}

// Sorted keys make the tuple independent of key order and whitespace, so a pure
// reformat of the manifest is not a tuple change. Any value change is.
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

export function validateRequired(manifest, release, label) {
  if (!Object.hasOwn(manifest, 'required')) return;
  const { required } = manifest;
  if (!required || typeof required !== 'object' || Array.isArray(required)) {
    throw new Error(`${label} required must be an object`);
  }
  if (!Number.isSafeInteger(required.release) || required.release < 0) {
    throw new Error(`${label} required.release must be a non-negative integer`);
  }
  if (required.release > release) {
    throw new Error(`${label} required.release ${required.release} exceeds release ${release}`);
  }
  if (typeof required.reason !== 'string' || !required.reason.trim()) {
    throw new Error(`${label} required.reason must be a non-empty string`);
  }
}

// pin.mjs never writes `release`. A change to the install tuple must raise
// `release` by exactly 1 in the same change; release-guard enforces that.
// `--require` sets the floor to the manifest's own release, the one being published. Bump release first:
// release-guard refuses a floor set in the same change that is below the release it publishes.
export function applyRequiredPin(manifest, reason) {
  if (typeof reason !== 'string' || !reason.trim()) throw new Error('--require needs a non-empty reason');
  const currentRelease = Object.hasOwn(manifest, 'release') ? manifest.release : 0;
  if (!Number.isSafeInteger(currentRelease) || currentRelease < 0) {
    throw new Error('install-manifest.json release must be a non-negative integer');
  }
  manifest.required = {
    release: currentRelease,
    reason: reason.trim(),
  };
  return manifest;
}

// Consume the Agent's flat release pins as one group. Only the two hosts are
// roots. The Agent resolves default_addons and preserves per-user decisions.
async function readMotionGroup(file) {
  const group = JSON.parse(await readFile(file, 'utf8'));
  const roots = ['astrid_motion', 'steerable_motion'];
  const ids = [...roots, 'nkd', 'ramp', 'dials', 'context_smashing'].sort();
  if (!isDeepStrictEqual(Object.keys(group ?? {}).sort(), ['packs', 'requested_packs'])
      || !Array.isArray(group.requested_packs)
      || !isDeepStrictEqual([...group.requested_packs].sort(), roots)
      || !isDeepStrictEqual(Object.keys(group.packs ?? {}).sort(), ids)) {
    throw new Error('Steerable Motion needs exactly six pins and only astrid_motion and steerable_motion as requested_packs');
  }
  const commit = group.packs.astrid_motion?.commit;
  const repo = 'https://github.com/banodoco/poms_packs';
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit) || commit === '0'.repeat(40)) {
    throw new Error('Steerable Motion needs one full poms_packs commit');
  }
  for (const id of ids) {
    const pin = group.packs[id];
    const digest = pin?.digest;
    if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest) || digest === '0'.repeat(64)
        || !isDeepStrictEqual(pin, { repo, commit, digest_rule: 'pack-tree-v1', digest })) {
      throw new Error(`Steerable Motion needs an exact pack-tree-v1 pin for ${id} from ${repo}@${commit}`);
    }
  }
  return group;
}

async function pin(agentSha, reason, motionFile) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  if (!manifest.agent || !manifest.runtime) throw new Error('install-manifest.json needs agent and runtime records');
  if (motionFile) {
    if (reason !== undefined) throw new Error('--steerable-motion cannot change --require');
    if (outputPath === defaultPath) throw new Error('--steerable-motion needs --out pointing to a new scratch file');
    const directory = path.dirname(outputPath);
    if ([directory, await realpath(directory)].some(dir => dir.split(path.sep).includes('public'))) {
      throw new Error('Write the scratch manifest outside public/');
    }
    const group = await readMotionGroup(motionFile);
    const motion = group.packs.astrid_motion;
    if (!isDeepStrictEqual({ ...manifest.packs?.astrid_motion, commit: motion.commit }, motion)) {
      throw new Error('Steerable Motion must preserve the Astrid Motion repository and tree digest');
    }
    for (const id of Object.keys(manifest.packs)) {
      if (id !== 'h3_nkd_steering' && !Object.hasOwn(group.packs, id)) {
        throw new Error(`Steerable Motion would discard an existing default: ${id}`);
      }
    }
    manifest.packs = group.packs;
    manifest.requested_packs = group.requested_packs;
  }
  const runtimeSha = await readAgentRuntime(agentSha);
  const schemaDigest = await runtimeSchemaDigest(runtimeSha);
  manifest.agent.sha = agentSha;
  manifest.runtime.sha = runtimeSha;
  manifest.runtime.schema_digest = schemaDigest;
  const sources = await readAgentSources(agentSha);
  manifest.vibecomfy = sources.vibecomfy;
  manifest.lifecycle = sources.lifecycle;
  if (reason !== undefined) applyRequiredPin(manifest, reason);
  await writeFile(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, { flag: motionFile ? 'wx' : 'w' });
}

export async function checkManifest(manifest, reader = readRaw) {
  const release = Object.hasOwn(manifest ?? {}, 'release') ? manifest.release : 0;
  if (!Number.isSafeInteger(release) || release < 0) throw new Error('install-manifest.json release must be a non-negative integer');
  validateRequired(manifest ?? {}, release, 'install-manifest.json');
  const agentSha = manifest?.agent?.sha;
  if (!/^[0-9a-f]{40}$/.test(agentSha ?? '')) throw new Error('install-manifest.json agent.sha must be a full commit SHA');
  const runtimeSha = await readAgentRuntime(agentSha, reader);
  if (manifest.runtime?.sha !== runtimeSha) {
    throw new Error(`install-manifest.json runtime.sha ${manifest.runtime?.sha ?? '(missing)'} does not match agent ${agentSha} runtime.lock.json source_commit ${runtimeSha}`);
  }
  if (manifest.runpod !== undefined) {
    throw new Error('install-manifest.json must not carry a runpod block; lifecycle is the single RunPod source');
  }
  const sources = await readAgentSources(agentSha, reader);
  for (const name of ['vibecomfy', 'lifecycle']) {
    if (manifest[name] === undefined) {
      throw new Error(`install-manifest.json is missing the ${name} block; run pin.mjs ${agentSha}`);
    }
    if (JSON.stringify(canonical(manifest[name])) !== JSON.stringify(canonical(sources[name]))) {
      throw new Error(`install-manifest.json ${name} does not match Agent ${agentSha} pins; run pin.mjs ${agentSha}`);
    }
  }
  const schemaDigest = await runtimeSchemaDigest(runtimeSha, reader);
  const actualDigest = manifest.runtime?.schema_digest;
  if (typeof actualDigest !== 'string' || !/^sha256:[0-9a-fA-F]{64}$/.test(actualDigest) || actualDigest.toLowerCase() !== schemaDigest) {
    throw new Error(`install-manifest.json runtime.schema_digest ${manifest.runtime?.schema_digest ?? '(missing)'} does not match Runtime ${runtimeSha} contract digest ${schemaDigest}`);
  }
  return `Manifest pins agent ${agentSha}, Runtime ${runtimeSha}, and ${schemaDigest}.`;
}

// The boundary job checks the vendored CLI against the Agent selected by the
// installer. A metadata mismatch still matters when the file hashes agree.
export function checkCliVendorLock(manifest, lock) {
  if (lock?.producer !== 'astrid-agent' || typeof lock.source_commit !== 'string' || !/^[0-9a-f]{40}$/.test(lock.source_commit)) {
    throw new Error(`${CLI_VENDOR_LOCK_PATH} needs the astrid-agent producer and its full source_commit`);
  }
  const agentSha = manifest?.agent?.sha;
  if (agentSha !== lock.source_commit) {
    throw new Error(
      `install-manifest.json agent.sha ${agentSha ?? '(missing)'} does not match ${CLI_VENDOR_LOCK_PATH} source_commit ${lock.source_commit}. ` +
      'Re-vendor the CLI from the selected Agent with scripts/vendor-lock.mjs',
    );
  }
}

async function check(motionFile) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  // astrid-release also checks isolated, generated --in manifests. Only the
  // checkout's own public manifest selects its checked-in CLI artifacts.
  if (manifestPath === defaultPath) {
    checkCliVendorLock(manifest, JSON.parse(await readFile(CLI_VENDOR_LOCK_PATH, 'utf8')));
  }
  if (motionFile) {
    const group = await readMotionGroup(motionFile);
    if (!isDeepStrictEqual(group, { packs: manifest.packs, requested_packs: manifest.requested_packs })) {
      throw new Error('The manifest does not match the Steerable Motion pins and install roots');
    }
  }
  process.stdout.write(`${await checkManifest(manifest)}\n`);
  if (motionFile) process.stdout.write(`Steerable Motion matches the supplied pins for poms_packs@${manifest.packs.steerable_motion.commit}.\n`);
}

async function main() {
  const args = process.argv.slice(2);
  let motionFile;
  // `--in <manifest>` reads another base manifest and `--out <file>` writes the result there (defaults: the repo manifest).
  for (const flag of ['--in', '--out', '--steerable-motion']) {
    const at = args.indexOf(flag);
    if (at === -1) continue;
    if (!args[at + 1] || args[at + 1].startsWith('--')) throw new Error(`${flag} needs a file`);
    const file = path.resolve(args[at + 1]);
    if (flag === '--in') manifestPath = file;
    else if (flag === '--out') outputPath = file;
    else motionFile = file;
    args.splice(at, 2);
  }
  if (args.length === 1 && args[0] === '--check') return check(motionFile);
  if (manifestPath !== defaultPath && outputPath === defaultPath) throw new Error('--in needs --out so the input file is never overwritten');
  let reason;
  let agentSha;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--require') {
      if (reason !== undefined || !args[index + 1]) throw new Error('--require needs one non-empty reason');
      reason = args[index + 1];
      index += 1;
    } else if (!agentSha && /^[0-9a-f]{40}$/i.test(args[index])) {
      agentSha = args[index];
    } else {
      throw new Error(usage);
    }
  }
  if (!agentSha) throw new Error(usage);
  return pin(agentSha, reason, motionFile);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
