import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const agentRepo = 'banodoco/astrid-agent';
const runtimeRepo = 'banodoco/astrid-runtime';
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

// Plan 09-B1: these are allocation classes, not paths. The Agent consumer must
// resolve their actual roots and add budgets that share a volume. Existing user
// data/pack copies and workspace backups need additional, locally measured bytes.
const capacityDestinations = ['program', 'python', 'uv_cache', 'npm_cache', 'browser_cache', 'temp', 'packs'];
const supportedCapacityTargets = ['linux-arm64', 'linux-x64', 'macos-arm64', 'macos-x64', 'windows-x64'];

function record(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value;
}

function exactKeys(value, keys, label) {
  record(value, label);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new Error(`${label} must contain exactly: ${keys.join(', ')}`);
  }
}

// Bind every manifest input, including future fields, except the capacity record
// itself. Object order and the established schema-digest hex spelling are immaterial;
// ordered multi-download URL/hash arrays remain ordered. No Agent-only binding.
export function capacityRevision(manifest) {
  const { capacity, ...inputs } = record(manifest, 'install-manifest.json');
  if (typeof inputs.runtime?.schema_digest === 'string' && /^sha256:[0-9a-fA-F]{64}$/.test(inputs.runtime.schema_digest)) {
    inputs.runtime = { ...inputs.runtime, schema_digest: inputs.runtime.schema_digest.toLowerCase() };
  }
  return `sha256:${createHash('sha256').update(JSON.stringify(canonical(inputs))).digest('hex')}`;
}

function capacityTargets(manifest) {
  // Only complete tool targets are installable. A Node-only windows-arm64 asset
  // does not supply the missing Bun/FFmpeg payloads or authorize an emulation path.
  const assets = ['bun', 'node', 'ffmpeg'].map((tool) => record(manifest.tools?.[tool]?.assets, `tools.${tool}.assets`));
  const targets = Object.keys(assets[0]).filter((target) => assets.every((map) => Object.hasOwn(map, target))).sort();
  if (targets.length !== supportedCapacityTargets.length || targets.some((target, index) => target !== supportedCapacityTargets[index])) {
    throw new Error('capacity needs exactly the five supported complete Bun/Node/FFmpeg targets');
  }
  return targets;
}

// A measured entry records simultaneous allocations plus explicit margins, not
// installed tree size or compressed download length. Missing measurements are
// explicit unmeasured entries bound to the same full manifest revision. Never
// reuse input.capacity, guess bytes, or admit a stale or malformed receipt.
export function emitCapacity(manifest, receipt, requireEmittedPeaks = false) {
  const revision = capacityRevision(manifest);
  const targets = capacityTargets(manifest);
  if (receipt === undefined) {
    if (requireEmittedPeaks) throw new Error('capacity receipt is required in the emitted manifest; run pin.mjs to emit capacity');
    receipt = { schema_version: 1, revision, targets: {} };
  }
  exactKeys(receipt, ['schema_version', 'revision', 'targets'], 'capacity');
  if (receipt.schema_version !== 1) throw new Error('capacity.schema_version must be 1');
  if (receipt.revision !== revision) throw new Error(`capacity revision does not match the pinned manifest; expected ${revision}`);
  record(receipt.targets, 'capacity.targets');
  if (requireEmittedPeaks) {
    exactKeys(receipt.targets, targets, 'capacity.targets');
  } else if (Object.keys(receipt.targets).some((target) => !targets.includes(target))) {
    throw new Error(`capacity.targets must contain only supported targets: ${targets.join(', ')}`);
  }
  const output = {};
  for (const target of targets) {
    const label = `capacity.targets.${target}`;
    const input = Object.hasOwn(receipt.targets, target) ? receipt.targets[target] : { status: 'unmeasured' };
    if (input?.status === 'unmeasured') {
      exactKeys(input, ['status'], label);
      output[target] = { status: 'unmeasured' };
      continue;
    }
    exactKeys(input, ['evidence', 'destinations'], label);
    exactKeys(input.evidence, ['url', 'sha256', 'method'], `${label}.evidence`);
    let url;
    if (typeof input.evidence.url !== 'string') throw new Error(`${label}.evidence.url must be HTTPS`);
    try { url = new URL(input.evidence.url); } catch { throw new Error(`${label}.evidence.url must be HTTPS`); }
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error(`${label}.evidence.url must be HTTPS without credentials`);
    if (typeof input.evidence.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(input.evidence.sha256) || /^0+$/.test(input.evidence.sha256)) {
      throw new Error(`${label}.evidence.sha256 must identify the measurement artifact`);
    }
    if (typeof input.evidence.method !== 'string' || !input.evidence.method.trim()) throw new Error(`${label}.evidence.method must describe measurement coverage and margin`);
    exactKeys(input.destinations, capacityDestinations, `${label}.destinations`);
    const destinations = {};
    let totalPeak = 0;
    for (const destination of capacityDestinations) {
      const location = `${label}.destinations.${destination}`;
      const bytes = record(input.destinations[destination], location);
      const emitted = Object.hasOwn(bytes, 'peak_bytes');
      exactKeys(bytes, ['measured_peak_bytes', 'margin_bytes', ...(emitted ? ['peak_bytes'] : [])], location);
      for (const key of ['measured_peak_bytes', 'margin_bytes']) {
        if (!Number.isSafeInteger(bytes[key]) || bytes[key] < 0) throw new Error(`${location}.${key} must be a non-negative safe integer`);
      }
      if (destination === 'program' && bytes.measured_peak_bytes === 0) throw new Error(`${location}.measured_peak_bytes must be positive`);
      if (bytes.measured_peak_bytes > 0 && bytes.margin_bytes === 0) throw new Error(`${location}.margin_bytes must be positive for a nonzero allocation`);
      const peak = bytes.measured_peak_bytes + bytes.margin_bytes;
      if (!Number.isSafeInteger(peak)) throw new Error(`${location}.peak_bytes exceeds the safe integer range`);
      totalPeak += peak;
      if (!Number.isSafeInteger(totalPeak)) throw new Error(`${label} combined peak_bytes exceeds the safe integer range`);
      if ((requireEmittedPeaks || emitted) && bytes.peak_bytes !== peak) throw new Error(`${location}.peak_bytes must equal measured_peak_bytes + margin_bytes`);
      destinations[destination] = { measured_peak_bytes: bytes.measured_peak_bytes, margin_bytes: bytes.margin_bytes, peak_bytes: peak };
    }
    output[target] = { evidence: { ...input.evidence }, destinations };
  }
  return { schema_version: 1, revision, targets: output };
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

export async function pinManifest(input, agentSha, receipt, reader = readRaw, reason) {
  if (!/^[0-9a-f]{40}$/i.test(agentSha ?? '')) throw new Error('Agent pin must be a full commit SHA');
  agentSha = agentSha.toLowerCase();
  const manifest = structuredClone(input);
  if (!manifest.agent || !manifest.runtime) throw new Error('install-manifest.json needs agent and runtime records');
  const runtimeSha = await readAgentRuntime(agentSha, reader);
  const schemaDigest = await runtimeSchemaDigest(runtimeSha, reader);
  manifest.agent.sha = agentSha;
  manifest.runtime.sha = runtimeSha;
  manifest.runtime.schema_digest = schemaDigest;
  const sources = await readAgentSources(agentSha, reader);
  manifest.vibecomfy = sources.vibecomfy;
  manifest.lifecycle = sources.lifecycle;
  if (reason !== undefined) applyRequiredPin(manifest, reason);
  manifest.capacity = emitCapacity(manifest, receipt);
  return manifest;
}

async function pin(agentSha, reason, capacityPath) {
  const receipt = capacityPath === undefined ? undefined : JSON.parse(await readFile(capacityPath, 'utf8'));
  const manifest = await pinManifest(JSON.parse(await readFile(manifestPath, 'utf8')), agentSha, receipt, readRaw, reason);
  await writeFile(outputPath, `${JSON.stringify(manifest, null, 2)}\n`);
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
  emitCapacity(manifest, manifest.capacity, true);
  return `Manifest pins agent ${agentSha}, Runtime ${runtimeSha}, and ${schemaDigest}.`;
}

async function check() {
  process.stdout.write(`${await checkManifest(JSON.parse(await readFile(manifestPath, 'utf8')))}\n`);
}

async function main() {
  const args = process.argv.slice(2);
  let capacityPath;
  // `--in <manifest>` reads another base manifest and `--out <file>` writes the result there (defaults: the repo manifest).
  for (const flag of ['--in', '--out', '--capacity']) {
    const at = args.indexOf(flag);
    if (at === -1) continue;
    if (!args[at + 1] || args[at + 1].startsWith('--')) throw new Error(`${flag} needs a file`);
    const file = path.resolve(args[at + 1]);
    if (flag === '--in') manifestPath = file;
    else if (flag === '--out') outputPath = file;
    else capacityPath = file;
    args.splice(at, 2);
  }
  if (args.includes('--check') ? false : (manifestPath !== defaultPath && outputPath === defaultPath)) throw new Error('--in needs --out so the input file is never overwritten');
  if (args.length === 1 && args[0] === '--check') {
    if (capacityPath) throw new Error('--check reads the emitted manifest capacity; --capacity is only for pinning');
    return check();
  }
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
      throw new Error('Usage: node scripts/installer/pin.mjs <agent-sha> [--capacity <receipt.json>] [--require "<reason>"] | --check');
    }
  }
  if (agentSha) return pin(agentSha, reason, capacityPath);
  throw new Error('Usage: node scripts/installer/pin.mjs <agent-sha> [--capacity <receipt.json>] [--require "<reason>"] | --check');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
