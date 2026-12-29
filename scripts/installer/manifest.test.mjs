import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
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
