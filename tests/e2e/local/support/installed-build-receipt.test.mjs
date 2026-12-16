import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { fixtureSource } from './installed-build-fixture.mjs';
import { verifyBuildReceipt } from './installed-build-receipt.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

test('offline candidate binds clean Git source, both roots, hosted environment and every file', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'installed-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { app, appSha, appTree, dist } = fixtureSource(root);
  const buildReceiptFile = path.join(root, 'candidate.json');
  const produce = (tree = appTree) => execFileSync(process.execPath, [
    fileURLToPath(new URL('./produce-installed-build.mjs', import.meta.url)),
    app, appSha, tree, 'http://127.0.0.1:17340', buildReceiptFile,
  ], { stdio: 'pipe', env: { PATH: process.env.PATH, ASTRID_CHECKOUT: '/bad', ASTRID_PUBLIC_CHECKOUT: '/bad',
    VITE_RUNTIME_ORIGIN: 'http://127.0.0.1:29341', RAILWAY_GIT_COMMIT_SHA: 'wrong' } });
  assert.throws(() => produce('0'.repeat(40)), /wrong selected App/);
  produce();
  assert.throws(() => produce(), /fresh output/);
  const bytes = readFileSync(buildReceiptFile);
  const receipt = JSON.parse(bytes);
  const verify = (options = {}) => verifyBuildReceipt({ buildReceiptFile, dist, receipt, ...options });
  // Synthetic trust anchor only. The real operator must supply an independently approved digest.
  const acceptedBuildSha256 = digest(bytes);
  const replay = () => verify({ acceptedBuildSha256 });
  assert.throws(() => verify(), /independently accepted/);
  assert.throws(() => verify({ acceptedBuildSha256: '0'.repeat(64) }), /receipt digest/);
  replay();
  for (const key of ['sourceRoot', 'publicSourceRoot', 'appTree', 'lockSha256', 'manifestSha256', 'inputs', 'distSha256']) {
    const edited = JSON.stringify({ ...receipt, [key]: 'wrong' });
    writeFileSync(buildReceiptFile, edited);
    assert.throws(replay, /receipt digest/);
    assert.throws(() => verify({ acceptedBuildSha256: digest(edited) }), /source or full dist/);
  }
  writeFileSync(buildReceiptFile, bytes);
  const change = (relative, content, why) => {
    const file = path.join(app, relative);
    const old = readFileSync(file);
    writeFileSync(file, content);
    assert.throws(replay, why);
    writeFileSync(file, old);
  };
  change('dist/assets/other.css', 'body{color:red}', /full dist/);
  change('dist/assets/index.js', 'x={VITE_RUNTIME_ORIGIN:"http://127.0.0.1:29341"}', /compiled origin/);
  change('dist/assets/index.js', 'x={VITE_RUNTIME_ORIGIN:"http://127.0.0.1:17340"+suffix}', /compiled origin/);
  change('dist/build.json', JSON.stringify({ app: appSha, release: 16 }), /build identity/);
  change('dist/install-manifest.json', '{}', /served manifest/);
  change('vendor/astrid-browser/astrid/input.js', 'wrong', /modified source/);
  const extra = path.join(dist, 'extra');
  writeFileSync(extra, '');
  assert.throws(replay, /full dist/);
  rmSync(extra);
  symlinkSync('assets', extra);
  assert.throws(replay, /regular file/);
  rmSync(extra);
  replay();
});
