import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { repo } from './fixture.mjs';
import { parseInstallManifest } from './manifest-schema.mjs';

const readJson = async (file) => JSON.parse(await readFile(path.join(repo, file), 'utf8'));
// The two manifests the schema must accept: what astrid.haus serves today, and what RL-1a renders.
const servedManifest = () => readJson('public/install-manifest.json');
const renderedManifest = () => readJson('src/shared/lib/updates/__fixtures__/rendered-install-manifest.json');

test('accepts the served manifest and the RL-1a rendered manifest', async () => {
  for (const manifest of [await servedManifest(), await renderedManifest()]) {
    assert.equal(parseInstallManifest(manifest).release, manifest.release);
    assert.deepEqual(parseInstallManifest(manifest).versions, manifest.versions);
  }
});

test('accepts an older manifest with no version metadata, app block or source', () => {
  assert.deepEqual(parseInstallManifest({ release: 4 }), { release: 4 });
});

test('rejects a bad versions entry', async () => {
  const manifest = await renderedManifest();
  assert.throws(() => parseInstallManifest({ ...manifest, versions: { ...manifest.versions, '3': 'not a version' } }), /versions\.3/);
  assert.throws(() => parseInstallManifest({ ...manifest, versions: { ...manifest.versions, latest: '0.1.0' } }), /versions\.latest/);
});

test('rejects a non-integer release', async () => {
  const manifest = await renderedManifest();
  assert.throws(() => parseInstallManifest({ ...manifest, release: 1.5 }), /release/);
  assert.throws(() => parseInstallManifest({ ...manifest, release: '16' }), /release/);
});

test('rejects a short app.sha', async () => {
  const manifest = await renderedManifest();
  assert.throws(() => parseInstallManifest({ ...manifest, app: { sha: 'abc' } }), /app\.sha/);
});

test('rejects a response that is not a manifest object', () => {
  assert.throws(() => parseInstallManifest([]), /Invalid install manifest/);
  assert.throws(() => parseInstallManifest(null), /Invalid install manifest/);
});
