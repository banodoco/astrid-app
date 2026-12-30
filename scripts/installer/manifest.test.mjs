import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { repo } from './fixture.mjs';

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

test('manifest pins its agent Runtime and schema digest', () => {
  const result = spawnSync(process.execPath, [path.join(repo, 'scripts/installer/pin.mjs'), '--check'], {
    cwd: repo,
    encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

async function pinCheckout(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pin-check-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const lock = 'config/astrid-cli-surface/vendor.lock.json';
  await mkdir(path.join(dir, 'public'));
  await mkdir(path.join(dir, path.dirname(lock)), { recursive: true });
  await copyFile(path.join(repo, lock), path.join(dir, lock));
  await copyFile(path.join(repo, 'public/install-manifest.json'), path.join(dir, 'public/install-manifest.json'));
  return dir;
}

test('--check refuses a stale CLI vendor source and leaves both files untouched', async (t) => {
  const dir = await pinCheckout(t);
  const lockPath = path.join(dir, 'config/astrid-cli-surface/vendor.lock.json');
  const manifestPath = path.join(dir, 'public/install-manifest.json');
  const manifest = await readFile(manifestPath, 'utf8');
  const lock = JSON.parse(await readFile(lockPath, 'utf8'));
  const sha = JSON.parse(manifest).agent.sha;
  lock.source_commit = (sha[0] === 'a' ? 'b' : 'a') + sha.slice(1);
  const before = JSON.stringify(lock);
  await writeFile(lockPath, before);
  for (const args of [[], ['--in', manifestPath]]) {
    const result = spawnSync(process.execPath, [path.join(repo, 'scripts/installer/pin.mjs'), '--check', ...args], {
      cwd: dir, encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stdout);
    assert.ok(result.stderr.includes(`agent.sha ${sha} does not match config/astrid-cli-surface/vendor.lock.json source_commit ${lock.source_commit}`), result.stderr);
    assert.equal(await readFile(lockPath, 'utf8'), before);
    assert.equal(await readFile(manifestPath, 'utf8'), manifest);
  }
});

test('--check requires the full Agent commit from the CLI lock', async (t) => {
  const dir = await pinCheckout(t);
  const lockPath = path.join(dir, 'config/astrid-cli-surface/vendor.lock.json');
  const lock = JSON.parse(await readFile(lockPath, 'utf8'));
  for (const change of [{ producer: 'astrid-runtime' }, { source_commit: lock.source_commit.slice(0, 12) }]) {
    await writeFile(lockPath, JSON.stringify({ ...lock, ...change }));
    const result = spawnSync(process.execPath, [path.join(repo, 'scripts/installer/pin.mjs'), '--check'], {
      cwd: dir, encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /vendor\.lock\.json needs the astrid-agent producer and its full source_commit/);
  }
});

test('--check refuses a manifest whose lifecycle block is missing', async (t) => {
  const dir = await pinCheckout(t);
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

async function motionFixture(t) {
  const dir = await pinCheckout(t);
  const base = path.join(dir, 'public/install-manifest.json');
  const original = JSON.parse(await readFile(base, 'utf8'));
  const source = path.join(dir, 'group.json');
  const out = path.join(dir, 'scratch.json');
  const ids = ['astrid_motion', 'steerable_motion', 'nkd', 'ramp', 'dials', 'context_smashing'];
  const group = {
    packs: Object.fromEntries(ids.map((id, i) => [id, {
      ...original.packs.astrid_motion, commit: 'a'.repeat(40),
      digest: i ? String(i).repeat(64) : original.packs.astrid_motion.digest,
    }])),
    requested_packs: ids.slice(0, 2),
  };
  await writeFile(source, JSON.stringify(group));
  // Only serve the exact offline Agent and Runtime inputs used by the real CLI.
  const agent = 'd'.repeat(40);
  const runtime = 'c'.repeat(40);
  const loader = path.join(dir, 'fetch.mjs');
  const inputs = {
    [`astrid-agent/${agent}/runtime.lock.json`]: { source_commit: runtime },
    [`astrid-agent/${agent}/astrid/packs/runpod/pins.json`]: { sources: {
      vibecomfy: { revision: 'e'.repeat(40) },
      lifecycle: { repository: original.lifecycle.repo, revision: 'f'.repeat(40), version: '0.1.0' },
    } },
    [`astrid-runtime/${runtime}/contract/manifest.json`]: { openapi: 'openapi.json', schemas: [] },
    [`astrid-runtime/${runtime}/contract/openapi.json`]: {},
  };
  await writeFile(loader, `
    const inputs = ${JSON.stringify(inputs)};
    globalThis.fetch = async url => {
      const input = inputs[url.replace('https://raw.githubusercontent.com/banodoco/', '')];
      if (!input) throw Error('unexpected request ' + url);
      return Response.json(input);
    };`);
  const pin = (...args) => {
    const result = spawnSync(process.execPath, [
      '--import', pathToFileURL(loader).href, path.join(repo, 'scripts/installer/pin.mjs'), ...args,
    ], { cwd: dir, encoding: 'utf8' });
    assert.ifError(result.error);
    return result;
  };
  const run = (...args) => pin('--steerable-motion', source, ...args);
  return { base, original, source, out, group, pin, run, agent, runtime };
}

test('Steerable Motion stages six exact pins and only the two install roots in scratch', async (t) => {
  const { base, original, out, group, pin, run, agent, runtime } = await motionFixture(t);
  const ordinary = pin(agent, '--in', base, '--out', out + '.ordinary');
  assert.equal(ordinary.status, 0, ordinary.stderr);
  assert.deepEqual(JSON.parse(await readFile(out + '.ordinary', 'utf8')).packs, original.packs);
  const built = run(agent, '--in', base, '--out', out);
  assert.equal(built.status, 0, built.stderr);
  const result = JSON.parse(await readFile(out, 'utf8'));
  assert.deepEqual(result.packs, group.packs);
  assert.deepEqual(result.requested_packs, group.requested_packs);
  assert.equal(result.agent.sha, agent);
  assert.equal(result.runtime.sha, runtime);
  for (const key of ['release', 'version', 'versions', 'required', 'tools']) assert.deepEqual(result[key], original[key]);
  const checked = run('--check', '--in', out);
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /Steerable Motion/);
  assert.match(run(agent, '--out', out).stderr, /EEXIST/);
  assert.deepEqual(JSON.parse(await readFile(out, 'utf8')), result);
  result.packs.nkd.digest = '9'.repeat(64);
  await writeFile(out, JSON.stringify(result));
  assert.match(run('--check', '--in', out).stderr, /does not match/);
  await writeFile(out, JSON.stringify({ ...result, packs: group.packs, requested_packs: Object.keys(group.packs) }));
  assert.match(run('--check', '--in', out).stderr, /does not match/);
  assert.deepEqual(JSON.parse(await readFile(base, 'utf8')), original);
});

test('Steerable Motion refuses incomplete or mixed groups, forced add-ons and destructive writes', async (t) => {
  const { base, original, source, out, group, run, agent } = await motionFixture(t);
  assert.match(run(agent).stderr, /--out/);
  assert.match(run(agent, '--out', path.join(path.dirname(base), 'other.json')).stderr, /public/);
  assert.match(run(agent, '--out', out, '--require', 'test').stderr, /--require/);
  const extra = structuredClone(original);
  extra.packs.other = extra.packs.astrid_motion;
  const otherBase = out + '.base';
  await writeFile(otherBase, JSON.stringify(extra));
  assert.match(run(agent, '--in', otherBase, '--out', out).stderr, /other/);
  for (const mutate of [
    g => { delete g.packs.dials; },
    g => { g.packs.h3_nkd_steering = g.packs.nkd; },
    g => { g.packs.nkd.commit = 'b'.repeat(40); },
    g => { for (const pin of Object.values(g.packs)) pin.commit = 'main'; },
    g => { g.packs.ramp.repo = 'https://example.org/packs'; },
    g => { g.packs.ramp.digest_rule = 'other'; },
    g => { g.packs.steerable_motion.subpath = '.'; },
    g => { g.packs.context_smashing.digest = '0'.repeat(64); },
    g => { g.packs.astrid_motion.digest = '9'.repeat(64); },
    g => { delete g.requested_packs; },
    g => { g.requested_packs.push('ramp'); },
    g => { g.release = 19; },
  ]) {
    const broken = structuredClone(group);
    mutate(broken);
    await writeFile(source, JSON.stringify(broken));
    const result = run(agent, '--out', out);
    assert.equal(result.status, 1, String(mutate));
    assert.match(result.stderr, /Steerable Motion/);
    await assert.rejects(readFile(out), { code: 'ENOENT' });
  }
  assert.deepEqual(JSON.parse(await readFile(base, 'utf8')), original);
});
