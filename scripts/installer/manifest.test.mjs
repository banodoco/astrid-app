import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { repo } from './fixture.mjs';
import { capacityRevision, checkManifest, emitCapacity, pinManifest } from './pin.mjs';

test('every production manifest download has its own exact SHA256 digest', async () => {
  const manifest = JSON.parse(await readFile(path.join(repo, 'public/install-manifest.json'), 'utf8'));
  for (const [tool, pin] of Object.entries(manifest.tools)) {
    for (const [platform, asset] of Object.entries(pin.assets || {})) {
      const label = `${tool}/${platform}`;
      const urls = asset.urls || [asset.url];
      const hashes = asset.urls ? asset.sha256 : [asset.sha256];
      assert.ok(Array.isArray(hashes), `${label} needs one digest per URL`);
      assert.equal(hashes.length, urls.length, `${label} digest count`);
      for (const [index, url] of urls.entries()) {
        assert.equal(new URL(url).protocol, 'https:', `${label} must use HTTPS`);
        assert.match(hashes[index], /^[0-9a-f]{64}$/, `${label} checksum ${index}`);
        assert.notEqual(hashes[index], '0'.repeat(64), `${label} placeholder digest`);
      }
    }
  }
});

test('both bootstraps agree with the manifest uv and Python pins', async () => {
  const manifest = JSON.parse(await readFile(path.join(repo, 'public/install-manifest.json'), 'utf8'));
  const posix = await readFile(path.join(repo, 'public/install'), 'utf8');
  const powershell = await readFile(path.join(repo, 'public/install.ps1'), 'utf8');
  assert.equal(posix.match(/^UV_VERSION=(\S+)$/m)?.[1], manifest.tools.uv.version);
  assert.equal(posix.match(/^PYTHON_VERSION=(\S+)$/m)?.[1], manifest.tools.python.version);
  assert.equal(powershell.match(/\$UvVersion = '([^']+)'/)?.[1], manifest.tools.uv.version);
  assert.equal(powershell.match(/\$PythonVersion = '([^']+)'/)?.[1], manifest.tools.python.version);
});

test('manifest pins its agent Runtime and schema digest', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pin-real-manifest-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(await readFile(path.join(repo, 'public/install-manifest.json'), 'utf8'));
  // Validate the actual pinned sources without changing the checked-in manifest.
  // Until publication emits capacity, generate the explicit unmeasured record
  // for this exact tuple in a temporary copy. Never replace a supplied record.
  if (!Object.hasOwn(manifest, 'capacity')) manifest.capacity = emitCapacity(manifest);
  await writeFile(file, JSON.stringify(manifest));
  const result = spawnSync(process.execPath, [path.join(repo, 'scripts/installer/pin.mjs'), '--check', '--in', file], {
    cwd: repo,
    encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test('--check refuses a manifest whose lifecycle block is missing', async () => {
  const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
  const os = await import('node:os');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pin-check-'));
  await mkdir(path.join(dir, 'public'));
  const manifest = JSON.parse(await readFile(path.join(repo, 'public/install-manifest.json'), 'utf8'));
  delete manifest.lifecycle;
  await writeFile(path.join(dir, 'public/install-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  const result = spawnSync(process.execPath, [path.join(repo, 'scripts/installer/pin.mjs'), '--check'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /missing the lifecycle block/);
});

test('--in checks another manifest file without touching the repo manifest', async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const os = await import('node:os');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pin-in-'));
  const file = path.join(dir, 'other.json');
  const manifest = JSON.parse(await readFile(path.join(repo, 'public/install-manifest.json'), 'utf8'));
  delete manifest.lifecycle;
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`);
  const result = spawnSync(process.execPath, [path.join(repo, 'scripts/installer/pin.mjs'), '--check', '--in', file], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /missing the lifecycle block/);
});

test('--in without --out refuses instead of overwriting its input', async () => {
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const os = await import('node:os');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pin-in-only-'));
  const file = path.join(dir, 'other.json');
  const before = await readFile(path.join(repo, 'public/install-manifest.json'), 'utf8');
  await writeFile(file, before);
  const result = spawnSync(process.execPath, [path.join(repo, 'scripts/installer/pin.mjs'), '0'.repeat(40), '--in', file], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /--in needs --out/);
  assert.equal(await readFile(file, 'utf8'), before);
});

test('manifest pins the default motion pack to exact source and digest', async () => {
  const manifest = JSON.parse(await readFile(path.join(repo, 'public/install-manifest.json'), 'utf8'));
  const pin = manifest.packs?.astrid_motion;
  assert.equal(pin?.repo, 'https://github.com/banodoco/poms_packs');
  assert.match(pin?.commit ?? '', /^[0-9a-f]{40}$/);
  assert.equal(pin?.digest_rule, 'pack-tree-v1');
  assert.match(pin?.digest ?? '', /^[0-9a-f]{64}$/);
});

// These numbers are synthetic producer inputs, never installation measurements.
async function capacityFixture() {
  return JSON.parse(await readFile(new URL('./fixtures/capacity.json', import.meta.url), 'utf8'));
}

function fixtureReader(fixture) {
  return async (repository, sha, file) => {
    const key = `${repository}/${sha}/${file}`;
    assert.ok(Object.hasOwn(fixture.sources, key), `unexpected source read: ${key}`);
    return Buffer.from(fixture.sources[key]);
  };
}

test('pin emits distinct per-target destination peaks bound to its newly selected sources', async () => {
  const fixture = await capacityFixture();
  const input = structuredClone(fixture.manifest);
  input.agent.sha = 'a'.repeat(40);
  input.runtime.sha = 'b'.repeat(40);
  input.runtime.schema_digest = 'sha256:' + 'c'.repeat(64);
  input.vibecomfy.sha = 'd'.repeat(40);
  input.lifecycle.sha = 'e'.repeat(40);
  input.capacity = { stale: 'must never be reused' };
  const before = structuredClone(input);
  const result = await pinManifest(input, fixture.manifest.agent.sha, fixture.receipt, fixtureReader(fixture));
  assert.deepEqual(input, before);
  const { capacity, ...pinned } = result;
  assert.deepEqual(pinned, fixture.manifest);
  assert.equal(capacity.revision, 'sha256:0f7f8679921cb2cb69ceaf2dda66f5dae60bf4fb523357d2e141fbd8a4b10856');
  assert.deepEqual(Object.keys(capacity.targets), ['linux-arm64', 'linux-x64', 'macos-arm64', 'macos-x64', 'windows-x64']);
  // Node's extra asset alone must not invent a Windows ARM64 install route.
  assert.equal(Object.hasOwn(capacity.targets, 'windows-arm64'), false);
  assert.equal(capacity.targets['linux-arm64'].destinations.program.peak_bytes, 1010);
  assert.equal(capacity.targets['linux-x64'].destinations.temp.peak_bytes, 2525);
  assert.equal(capacity.targets['macos-arm64'].destinations.browser_cache.peak_bytes, 3434);
  assert.equal(capacity.targets['macos-x64'].destinations.uv_cache.peak_bytes, 4242);
  assert.equal(capacity.targets['windows-x64'].destinations.packs.peak_bytes, 5656);
  for (const [target, entry] of Object.entries(capacity.targets)) {
    assert.deepEqual(entry.evidence, fixture.receipt.targets[target].evidence);
    assert.deepEqual(Object.keys(entry.destinations), ['program', 'python', 'uv_cache', 'npm_cache', 'browser_cache', 'temp', 'packs']);
    for (const bytes of Object.values(entry.destinations)) assert.ok(Number.isSafeInteger(bytes.peak_bytes) && bytes.peak_bytes > 0);
  }
  assert.match(await checkManifest(result, fixtureReader(fixture)), /Manifest pins agent/);
});

test('pin without a receipt emits all five unmeasured targets and never reuses input capacity', async () => {
  const fixture = await capacityFixture();
  const input = { ...fixture.manifest, capacity: emitCapacity(fixture.manifest, fixture.receipt) };
  const before = structuredClone(input);
  const result = await pinManifest(input, input.agent.sha, undefined, fixtureReader(fixture));
  assert.deepEqual(input, before);
  assert.deepEqual(result.capacity, {
    schema_version: 1,
    revision: fixture.receipt.revision,
    targets: {
      'linux-arm64': { status: 'unmeasured' },
      'linux-x64': { status: 'unmeasured' },
      'macos-arm64': { status: 'unmeasured' },
      'macos-x64': { status: 'unmeasured' },
      'windows-x64': { status: 'unmeasured' },
    },
  });
  assert.match(await checkManifest(result, fixtureReader(fixture)), /Manifest pins agent/);
});

test('pin emits measured peaks only for supplied targets and marks every other target unmeasured', async () => {
  const fixture = await capacityFixture();
  const input = { ...fixture.manifest, capacity: emitCapacity(fixture.manifest, fixture.receipt) };
  const receipt = {
    ...fixture.receipt,
    targets: {
      'linux-x64': fixture.receipt.targets['linux-x64'],
      'windows-x64': { status: 'unmeasured' },
    },
  };
  const result = await pinManifest(input, input.agent.sha, receipt, fixtureReader(fixture));
  assert.equal(result.capacity.revision, fixture.receipt.revision);
  assert.deepEqual(Object.keys(result.capacity.targets), ['linux-arm64', 'linux-x64', 'macos-arm64', 'macos-x64', 'windows-x64']);
  assert.deepEqual(result.capacity.targets['linux-x64'], input.capacity.targets['linux-x64']);
  assert.equal(result.capacity.targets['linux-x64'].destinations.temp.peak_bytes, 2525);
  for (const target of ['linux-arm64', 'macos-arm64', 'macos-x64', 'windows-x64']) {
    assert.deepEqual(result.capacity.targets[target], { status: 'unmeasured' });
  }
  assert.match(await checkManifest(result, fixtureReader(fixture)), /Manifest pins agent/);
});

test('capacity binding is stable under key order and schema hex case but covers every input', async () => {
  const { manifest, receipt } = await capacityFixture();
  const reverse = (value) => Array.isArray(value) ? value.map(reverse) : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reverse(item)])) : value;
  const equivalent = reverse(manifest);
  equivalent.runtime.schema_digest = 'sha256:' + equivalent.runtime.schema_digest.slice(7).toUpperCase();
  assert.equal(capacityRevision(equivalent), receipt.revision);
  assert.equal(capacityRevision({ ...manifest, capacity: { ignored: 'self-reference' } }), receipt.revision);
  const changes = [
    (m) => { m.agent.sha = 'a'.repeat(40); },
    (m) => { m.runtime.sha = 'b'.repeat(40); },
    (m) => { m.runtime.schema_digest = 'sha256:' + 'c'.repeat(64); },
    (m) => { m.lifecycle.repo += '/other'; },
    (m) => { m.vibecomfy.sha = 'd'.repeat(40); },
    (m) => { m.packs.astrid_motion.digest = 'e'.repeat(64); },
    (m) => { m.packs.extra = { ...m.packs.astrid_motion }; },
    (m) => { m.tools.python.version += '-different'; },
    (m) => { m.tools.uv.version += '-different'; },
    (m) => { m.tools.omp.source.sha = 'f'.repeat(40); },
    (m) => { m.tools.ffmpeg.assets['macos-x64'].urls.reverse(); },
    (m) => { m.tools.ffmpeg.assets['macos-x64'].sha256.reverse(); },
    (m) => { m.app.sha = '9'.repeat(40); },
    (m) => { m.source.sha = '9'.repeat(40); },
    (m) => { m.release++; },
    (m) => { m.required.reason += ' changed'; },
    (m) => { m.versions['18'] = 'another'; },
    (m) => { m.future_payload = { sha: 'a'.repeat(40) }; },
  ];
  for (const change of changes) {
    const changed = structuredClone(manifest);
    change(changed);
    assert.notEqual(capacityRevision(changed), receipt.revision);
    assert.throws(() => emitCapacity(changed, receipt), /capacity revision does not match/);
  }
});

test('pin checks the receipt after deriving the new Agent Runtime and sources', async () => {
  const fixture = await capacityFixture();
  const input = structuredClone(fixture.manifest);
  input.agent.sha = 'a'.repeat(40);
  const oldReceipt = { ...fixture.receipt, revision: capacityRevision(input) };
  await assert.rejects(() => pinManifest(input, fixture.manifest.agent.sha, oldReceipt, fixtureReader(fixture)), /capacity revision does not match/);
});

test('capacity refuses invalid supplied targets, destinations, evidence, unsafe bytes and bad arithmetic', async () => {
  const { manifest, receipt } = await capacityFixture();
  const program = (r) => r.targets['linux-x64'].destinations.program;
  const cases = [
    ['null receipt', () => undefined, /capacity must be an object/],
    ['wrong schema', (r) => { r.schema_version = 2; }, /schema_version/],
    ['unknown field', (r) => { r.fallback = 5 * 1024 ** 3; }, /contain exactly/],
    ['extra target', (r) => { r.targets['windows-arm64'] = r.targets['windows-x64']; }, /capacity.targets must contain only supported targets/],
    ['null target', (r) => { r.targets['macos-arm64'] = null; }, /capacity.targets.macos-arm64 must be an object/],
    ['invalid status', (r) => { r.targets['macos-arm64'] = { status: 'unknown' }; }, /contain exactly/],
    ['unmeasured with invented bytes', (r) => { r.targets['macos-arm64'] = { status: 'unmeasured', peak_bytes: 123 }; }, /contain exactly/],
    ['missing destination', (r) => { delete r.targets['linux-x64'].destinations.temp; }, /destinations must contain exactly/],
    ['unknown destination', (r) => { r.targets['linux-x64'].destinations.other = program(r); }, /destinations must contain exactly/],
    ['missing evidence', (r) => { delete r.targets['linux-x64'].evidence; }, /contain exactly/],
    ['insecure evidence', (r) => { r.targets['linux-x64'].evidence.url = 'http://example.invalid/receipt'; }, /HTTPS/],
    ['embedded credential', (r) => { r.targets['linux-x64'].evidence.url = 'https://user:secret@example.invalid/receipt'; }, /without credentials/],
    ['placeholder digest', (r) => { r.targets['linux-x64'].evidence.sha256 = '0'.repeat(64); }, /measurement artifact/],
    ['missing method', (r) => { r.targets['linux-x64'].evidence.method = ' '; }, /measurement coverage and margin/],
    ['negative bytes', (r) => { program(r).measured_peak_bytes = -1; }, /non-negative safe integer/],
    ['fractional bytes', (r) => { program(r).measured_peak_bytes = 1.5; }, /non-negative safe integer/],
    ['string bytes', (r) => { program(r).measured_peak_bytes = '2000'; }, /non-negative safe integer/],
    ['boolean bytes', (r) => { program(r).measured_peak_bytes = true; }, /non-negative safe integer/],
    ['unsafe bytes', (r) => { program(r).measured_peak_bytes = Number.MAX_SAFE_INTEGER + 1; }, /non-negative safe integer/],
    ['zero program allocation', (r) => { program(r).measured_peak_bytes = 0; }, /must be positive/],
    ['no margin', (r) => { program(r).margin_bytes = 0; }, /margin_bytes must be positive/],
    ['overflow', (r) => { program(r).measured_peak_bytes = Number.MAX_SAFE_INTEGER; }, /safe integer range/],
    ['combined overflow', (r) => { program(r).measured_peak_bytes = Number.MAX_SAFE_INTEGER - 1000; }, /combined peak_bytes/],
    ['contradictory total', (r) => { program(r).peak_bytes = 1; }, /must equal/],
  ];
  for (const [label, change, error] of cases) {
    const changed = structuredClone(receipt);
    change(changed);
    assert.throws(() => emitCapacity(manifest, label === 'null receipt' ? null : changed), error, label);
  }
  const explicitZero = structuredClone(receipt);
  explicitZero.targets['linux-x64'].destinations.temp = { measured_peak_bytes: 0, margin_bytes: 0 };
  assert.equal(emitCapacity(manifest, explicitZero).targets['linux-x64'].destinations.temp.peak_bytes, 0);
});

test('manifest check requires complete emitted capacity with no legacy path', async () => {
  const fixture = await capacityFixture();
  const reader = fixtureReader(fixture);
  await assert.rejects(() => checkManifest(fixture.manifest, reader), /capacity receipt is required/);
  const manifest = { ...fixture.manifest, capacity: emitCapacity(fixture.manifest) };
  delete manifest.capacity.targets['macos-arm64'];
  await assert.rejects(() => checkManifest(manifest, reader), /capacity.targets must contain exactly/);
  manifest.capacity = emitCapacity(fixture.manifest);
  manifest.capacity.targets['macos-arm64'].peak_bytes = 123;
  await assert.rejects(() => checkManifest(manifest, reader), /contain exactly/);
  manifest.capacity = emitCapacity(fixture.manifest, fixture.receipt);
  delete manifest.capacity.targets['macos-x64'].destinations.program.peak_bytes;
  await assert.rejects(() => checkManifest(manifest, reader), /peak_bytes must equal/);
  manifest.capacity = emitCapacity(fixture.manifest, fixture.receipt);
  manifest.capacity.targets['macos-x64'].destinations.program.peak_bytes--;
  await assert.rejects(() => checkManifest(manifest, reader), /peak_bytes must equal/);
});

async function pinCliFixture(t) {
  const fixture = await capacityFixture();
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pin-capacity-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'input.json');
  const receipt = path.join(dir, 'capacity.json');
  const output = path.join(dir, 'output.json');
  const preload = path.join(dir, 'fixture-fetch.mjs');
  // Exercise the real CLI and readRaw path offline; reject any unpinned request.
  await writeFile(preload, `const sources = ${JSON.stringify(fixture.sources)};
globalThis.fetch = async (url) => {
  const prefix = 'https://raw.githubusercontent.com/';
  const key = String(url).slice(prefix.length);
  if (!String(url).startsWith(prefix) || !Object.hasOwn(sources, key)) throw new Error('unrecorded fixture source: ' + url);
  return new Response(sources[key], { status: 200 });
};\n`);
  const before = JSON.stringify(fixture.manifest, null, 2) + '\n';
  await writeFile(input, before);
  await writeFile(receipt, JSON.stringify(fixture.receipt));
  return { fixture, dir, input, receipt, output, before, run(args) {
    return spawnSync(process.execPath, ['--import', preload, path.join(repo, 'scripts/installer/pin.mjs'), ...args], { cwd: dir, encoding: 'utf8' });
  } };
}

test('CLI writes and checks the emitted capacity without changing its input manifest', async (t) => {
  const f = await pinCliFixture(t);
  const result = f.run([f.fixture.manifest.agent.sha, '--in', f.input, '--out', f.output, '--capacity', f.receipt]);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(f.input, 'utf8'), f.before);
  const emitted = JSON.parse(await readFile(f.output, 'utf8'));
  assert.equal(emitted.capacity.targets['windows-x64'].destinations.packs.peak_bytes, 5656);
  assert.equal(emitted.capacity.revision, f.fixture.receipt.revision);
  const checked = f.run(['--check', '--in', f.output]);
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /Manifest pins agent/);
});

test('CLI without a receipt writes a revision-bound unmeasured manifest and checks it', async (t) => {
  const f = await pinCliFixture(t);
  const result = f.run([f.fixture.manifest.agent.sha, '--in', f.input, '--out', f.output]);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(f.input, 'utf8'), f.before);
  const emitted = JSON.parse(await readFile(f.output, 'utf8'));
  assert.equal(emitted.capacity.revision, f.fixture.receipt.revision);
  assert.deepEqual(Object.keys(emitted.capacity.targets), ['linux-arm64', 'linux-x64', 'macos-arm64', 'macos-x64', 'windows-x64']);
  for (const entry of Object.values(emitted.capacity.targets)) assert.deepEqual(entry, { status: 'unmeasured' });
  const checked = f.run(['--check', '--in', f.output]);
  assert.equal(checked.status, 0, checked.stderr);
});

test('CLI refuses stale or invalid supplied capacity without overwriting output or input', async (t) => {
  const f = await pinCliFixture(t);
  await writeFile(f.output, 'existing output must survive\n');
  const args = [f.fixture.manifest.agent.sha, '--in', f.input, '--out', f.output];
  await writeFile(f.receipt, 'null');
  const invalid = f.run([...args, '--capacity', f.receipt]);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /capacity must be an object/);
  assert.equal(await readFile(f.output, 'utf8'), 'existing output must survive\n');
  assert.equal(await readFile(f.input, 'utf8'), f.before);
  const stale = { ...f.fixture.receipt, revision: 'sha256:' + '0'.repeat(64) };
  await writeFile(f.receipt, JSON.stringify(stale));
  const refused = f.run([...args, '--capacity', f.receipt]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /capacity revision does not match/);
  assert.equal(await readFile(f.output, 'utf8'), 'existing output must survive\n');
  assert.equal(await readFile(f.input, 'utf8'), f.before);
});

test('CLI check cannot inject a receipt to bypass missing emitted capacity', async (t) => {
  const f = await pinCliFixture(t);
  const result = f.run(['--check', '--in', f.input, '--capacity', f.receipt]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--capacity is only for pinning/);
  const missing = f.run(['--check', '--in', f.input]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /capacity receipt is required/);
});
