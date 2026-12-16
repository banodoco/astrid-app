// Synthetic Git checkout, no dependency install, Vite, browser, services or network.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function fixtureSource(root, { nested = false, badIntegrity = false, mutateBuild = false } = {}) {
  const app = path.join(root, 'app');
  const write = (name, text) => {
    const file = path.join(app, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  const manifest = JSON.stringify({ release: 17, agent: { sha: 'b'.repeat(40) }, runtime: { sha: 'c'.repeat(40) } });
  write('public/install-manifest.json', manifest);
  write('vendor/astrid-browser/astrid/input.js', '');
  write('config/vite/astridSource.ts', `
    export function resolveAstridSource(value = process.env.ASTRID_CHECKOUT) {
      return { sourceRoot: value || process.cwd() + '/vendor/astrid-browser/astrid' };
    }
  `);
  const dependencies = {};
  const packages = { '': { dependencies } };
  const links = {
    '@banodoco/timeline-ops': 'vendor/timeline-ops',
    '@banodoco/timeline-schema': 'vendor/timeline-schema',
    '@banodoco/timeline-theme-2rp': 'vendor/timeline-theme-2rp',
    'fake-indexeddb': 'vendor/fake-indexeddb',
  };
  for (const [name, target] of Object.entries(links)) {
    dependencies[name] = 'file:' + target;
    packages['node_modules/' + name] = { link: true, resolved: target };
    packages[target] = { name, version: '1.0.0' };
    write(target + '/package.json', JSON.stringify(packages[target]));
  }
  const archive = (name, target) => {
    const dir = path.join(root, name);
    const pkg = JSON.stringify({ name, version: '1.0.0' });
    mkdirSync(path.join(dir, 'package'), { recursive: true });
    writeFileSync(path.join(dir, 'package/package.json'), pkg);
    writeFileSync(path.join(dir, 'package/index.js'), 'export default 1');
    const bytes = execFileSync('tar', ['-czf', '-', '-C', dir, 'package']);
    const digest = createHash('sha512').update(bytes).digest();
    packages[target] = { version: '1.0.0', integrity: 'sha512-' + digest.toString('base64') };
    return { bytes, digest, install() {
      write(target + '/package.json', pkg);
      write(target + '/index.js', 'export default 1');
    } };
  };
  const name = '@banodoco/timeline-composition';
  const target = 'node_modules/' + name;
  const composition = archive(name, target);
  const relative = 'vendor/artifacts/banodoco-timeline-composition-1.0.0.tgz';
  dependencies[name] = packages[target].resolved = 'file:' + relative;
  if (badIntegrity) packages[target].integrity = 'sha512-bad';
  write(relative, composition.bytes);
  const nestedKey = 'vendor/timeline-schema/node_modules/undici-types';
  const extra = nested && archive('undici-types', nestedKey);
  write('package-lock.json', JSON.stringify({ packages }));
  write('package.json', JSON.stringify({ type: 'module', dependencies, scripts: { 'build:hosted': 'node build.cjs' } }));
  write('build.cjs', `
    const { mkdirSync, writeFileSync, copyFileSync } = require('node:fs');
    for (const key of ['ASTRID_CHECKOUT','ASTRID_PUBLIC_CHECKOUT','VITE_RUNTIME_ORIGIN','RAILWAY_GIT_COMMIT_SHA']) {
      if (key in process.env) throw Error('inherited ' + key);
    }
    if (${mutateBuild}) writeFileSync('node_modules/@banodoco/timeline-composition/index.js', 'changed');
    mkdirSync('dist/assets', {recursive:true});
    copyFileSync('public/install-manifest.json', 'dist/install-manifest.json');
    writeFileSync('dist/build.json',JSON.stringify({app:process.env.VITE_APP_BUILD, release:17}));
    writeFileSync('dist/index.html','<script type="module" src="/assets/index.js"></script>');
    writeFileSync('dist/assets/index.js','x={VITE_RUNTIME_ORIGIN:"http://127.0.0.1:' + process.env.ASTRID_APP_DIRECT_DOOR_PORT + '"}');
    writeFileSync('dist/assets/other.css','body{}');
  `);
  const git = (...args) => execFileSync('git', args, { cwd: app, encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' } }).trim();
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'synthetic');
  composition.install();
  for (const [name, target] of Object.entries(links)) {
    symlinkSync(path.join(app, target), path.join(app, 'node_modules', name));
  }
  let cacheFile;
  if (nested) {
    extra.install();
    const hex = extra.digest.toString('hex');
    cacheFile = path.join(root, '_cacache/content-v2/sha512', hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
    mkdirSync(path.dirname(cacheFile), { recursive: true });
    writeFileSync(cacheFile, extra.bytes);
  }
  write('node_modules/vite/package.json', '{"version":"7.0.0"}');
  symlinkSync(path.dirname(fileURLToPath(import.meta.resolve('tsx/package.json'))), path.join(app, 'node_modules/tsx'));
  return { app, manifest, nestedKey, cacheFile, appSha: git('rev-parse', 'HEAD'), appTree: git('rev-parse', 'HEAD^{tree}'), dist: path.join(app, 'dist') };
}
