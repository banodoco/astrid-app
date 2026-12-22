import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { repo } from './fixture.mjs';
import { checkBootstrapPins } from './manifest-check.mjs';

const manifestPath = path.join(repo, 'public/install-manifest.json');
const manifestCheck = path.join(repo, 'scripts/installer/manifest-check.mjs');
const readManifest = async () => JSON.parse(await readFile(manifestPath, 'utf8'));

test('every production manifest download has its own exact SHA256 digest', async () => {
  const manifest = await readManifest();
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
  await checkBootstrapPins(await readManifest());
});

test('the bootstrap agreement refuses a manifest that names a different tool version', async () => {
  const manifest = await readManifest();
  manifest.tools.uv.version = '0.0.0';
  await assert.rejects(checkBootstrapPins(manifest), /install pins uv 0\.11\.32 but the manifest names 0\.0\.0/);
});

test('manifest-check validates the pinned manifest', () => {
  const result = spawnSync(process.execPath, [manifestCheck, manifestPath], { cwd: repo, encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});

test('manifest-check refuses a manifest whose lifecycle block is missing', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'manifest-check-'));
  const file = path.join(dir, 'install-manifest.json');
  const manifest = await readManifest();
  delete manifest.lifecycle;
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`);
  const result = spawnSync(process.execPath, [manifestCheck, file], { cwd: repo, encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /missing the lifecycle block/);
});

test('manifest-check refuses a manifest with a bad versions entry', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'manifest-check-versions-'));
  const file = path.join(dir, 'install-manifest.json');
  const manifest = await readManifest();
  manifest.versions = { ...manifest.versions, '3': 'not a version' };
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`);
  const result = spawnSync(process.execPath, [manifestCheck, file], { cwd: repo, encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /versions\.3/);
});

test('manifest-check checks another manifest file without touching the repo manifest', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'manifest-check-in-'));
  const file = path.join(dir, 'other.json');
  const before = await readFile(manifestPath, 'utf8');
  const manifest = JSON.parse(before);
  delete manifest.lifecycle;
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`);
  const result = spawnSync(process.execPath, [manifestCheck, file], { cwd: repo, encoding: 'utf8' });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /missing the lifecycle block/);
  assert.equal(await readFile(manifestPath, 'utf8'), before);
});

test('--in without --out refuses instead of overwriting its input', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pin-in-only-'));
  const file = path.join(dir, 'other.json');
  const before = await readFile(manifestPath, 'utf8');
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
  const manifest = await readManifest();
  const pin = manifest.packs?.astrid_motion;
  assert.equal(pin?.repo, 'https://github.com/banodoco/poms_packs');
  assert.match(pin?.commit ?? '', /^[0-9a-f]{40}$/);
  assert.equal(pin?.digest_rule, 'pack-tree-v1');
  assert.match(pin?.digest ?? '', /^[0-9a-f]{64}$/);
});
