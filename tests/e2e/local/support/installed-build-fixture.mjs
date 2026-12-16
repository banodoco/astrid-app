// Synthetic Git checkout, no dependency install, Vite, browser, services or network.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function fixtureSource(root) {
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
  write('package-lock.json', '{}');
  write('package.json', JSON.stringify({ type: 'module', scripts: { 'build:hosted': 'node build.cjs' } }));
  write('build.cjs', `
    const { mkdirSync, writeFileSync, copyFileSync } = require('node:fs');
    for (const key of ['ASTRID_CHECKOUT','ASTRID_PUBLIC_CHECKOUT','VITE_RUNTIME_ORIGIN','RAILWAY_GIT_COMMIT_SHA']) {
      if (key in process.env) throw Error('inherited ' + key);
    }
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
  write('node_modules/vite/package.json', '{"version":"7.0.0"}');
  symlinkSync(path.dirname(fileURLToPath(import.meta.resolve('tsx/package.json'))), path.join(app, 'node_modules/tsx'));
  return { app, manifest, appSha: git('rev-parse', 'HEAD'), appTree: git('rev-parse', 'HEAD^{tree}'), dist: path.join(app, 'dist') };
}
