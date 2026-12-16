import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { fixtureSource } from './installed-build-fixture.mjs';
import { inspectSource, verifyBuildReceipt } from './installed-build-receipt.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');

test('offline candidate binds clean Git source, both roots, hosted environment and every file', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'installed-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { app, appSha, appTree, dist } = fixtureSource(root);
  const buildReceiptFile = path.join(root, 'candidate.json');
  const produce = (tree = appTree) => execFileSync(process.execPath, [
    fileURLToPath(new URL('./produce-installed-build.mjs', import.meta.url)),
    app, appSha, tree, 'http://127.0.0.1:17340', buildReceiptFile,
  ], { stdio: 'pipe', env: { PATH: process.env.PATH, TMPDIR: root, ASTRID_CHECKOUT: '/bad', ASTRID_PUBLIC_CHECKOUT: '/bad',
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
  for (const key of ['dependencies', 'sourceRoot', 'publicSourceRoot', 'appTree', 'lockSha256', 'manifestSha256', 'inputs', 'distSha256']) {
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
  change('node_modules/@banodoco/timeline-composition/index.js', 'wrong', /package bytes/);
  change('vendor/timeline-ops/package.json', 'wrong', /modified source/);
  change('vendor/artifacts/banodoco-timeline-composition-1.0.0.tgz', 'wrong', /modified source/);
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

function checkout(t, options) {
  const root = mkdtempSync(path.join(tmpdir(), 'local-dependencies-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, ...fixtureSource(root, options) };
}

test('all four dependencies require direct links into this checkout and canonical parents', t => {
  const { app, root } = checkout(t);
  const { app: other } = checkout(t);
  const inspect = () => inspectSource(app);
  const { dependencies } = inspect();
  for (const name of ['@banodoco/timeline-ops', '@banodoco/timeline-schema', '@banodoco/timeline-theme-2rp', 'fake-indexeddb']) {
    const link = path.join(app, 'node_modules', name);
    const target = dependencies[name];
    rmSync(link);
    assert.throws(inspect, /ENOENT/);
    symlinkSync(path.join(other, path.relative(app, target)), link);
    assert.throws(inspect, /wrong local dependency root/);
    rmSync(link);
    mkdirSync(link);
    assert.throws(inspect, /wrong local dependency root/);
    rmSync(link, { recursive: true });
    symlinkSync(target, link);
  }
  const linked = path.join(app, 'node_modules/fake-indexeddb');
  const indirect = path.join(root, 'indirect');
  symlinkSync(dependencies['fake-indexeddb'], indirect);
  rmSync(linked);
  symlinkSync(indirect, linked);
  assert.throws(inspect, /wrong local dependency root/);
  rmSync(linked);
  symlinkSync(dependencies['fake-indexeddb'], linked);
  const scope = path.join(app, 'node_modules/@banodoco');
  renameSync(scope, path.join(root, 'elsewhere'));
  symlinkSync(path.join(root, 'elsewhere'), scope);
  assert.throws(inspect, /wrong local dependency root/);
});

test('tracked archive requires lock integrity and exact installed tree', t => {
  const { app: wrong } = checkout(t, { badIntegrity: true });
  assert.throws(() => inspectSource(wrong), /package integrity/);
  const { app } = checkout(t);
  const pkg = path.join(app, 'node_modules/@banodoco/timeline-composition');
  const inspect = () => inspectSource(app);
  writeFileSync(path.join(pkg, 'extra'), '');
  assert.throws(inspect, /inventory mismatch/);
  rmSync(path.join(pkg, 'extra'));
  rmSync(path.join(pkg, 'index.js'));
  assert.throws(inspect, /inventory mismatch/);
  symlinkSync(path.join(app, 'package.json'), path.join(pkg, 'index.js'));
  assert.throws(inspect, /regular file/);
});

test('nested installs require exact lock-bound cached archive, contents and location', t => {
  const { app, root, nestedKey, cacheFile } = checkout(t, { nested: true });
  const saved = process.env.npm_config_cache;
  process.env.npm_config_cache = root;
  t.after(() => {
    if (saved === undefined) delete process.env.npm_config_cache;
    else process.env.npm_config_cache = saved;
  });
  const inspect = () => inspectSource(app);
  const pkg = path.join(app, nestedKey);
  assert.equal(inspect().dependencies[nestedKey].root, pkg);
  const extra = path.join(pkg, '../extra');
  mkdirSync(extra);
  assert.throws(inspect, /unexpected nested dependency/);
  writeFileSync(path.join(extra, 'index.js'), '');
  assert.throws(inspect, /unexpected nested dependency/);
  rmSync(extra, { recursive: true });
  symlinkSync(root, extra);
  assert.throws(inspect, /regular file/);
  rmSync(extra);
  writeFileSync(path.join(pkg, 'index.js'), 'changed');
  assert.throws(inspect, /package bytes/);
  writeFileSync(cacheFile, 'changed');
  assert.throws(inspect, /package integrity/);
  rmSync(cacheFile);
  assert.throws(inspect, /ENOENT/);
});

test('producer rechecks installed bytes after the hosted build', t => {
  const { root, app, appSha, appTree } = checkout(t, { mutateBuild: true });
  assert.throws(() => execFileSync(process.execPath, [
    fileURLToPath(new URL('./produce-installed-build.mjs', import.meta.url)),
    app, appSha, appTree, 'http://127.0.0.1:17340', path.join(root, 'candidate.json'),
  ], { stdio: 'pipe', env: { PATH: process.env.PATH, TMPDIR: root } }), /package bytes/);
});
