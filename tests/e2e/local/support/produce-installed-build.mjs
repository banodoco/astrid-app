// node produce-installed-build.mjs /clean/app APP_SHA APP_TREE DOOR_ORIGIN /outside/candidate.json
// Candidate only. Independent review selects the digest via a separate trusted channel.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { buildInputs, inspectOutput, inspectSource } from './installed-build-receipt.mjs';

const [appRoot, appSha, appTree, doorOrigin, candidate] = process.argv.slice(2);
const source = inspectSource(appRoot);
if (source.appSha !== appSha || source.appTree !== appTree) throw new Error('wrong selected App');
const dist = path.join(appRoot, 'dist');
if (existsSync(dist) || lstatSync(dist, { throwIfNoEntry: false })) throw new Error('fresh output required');
if (path.join(realpathSync(path.dirname(candidate)), path.basename(candidate)) !== candidate ||
    candidate.startsWith(appRoot + '/')) throw new Error('expected external candidate path');
if (['.env', '.env.production', '.env.local', '.env.production.local', '.npmrc'].some(name => existsSync(path.join(appRoot, name)))) {
  throw new Error('unexpected build configuration');
}
const inputs = buildInputs(appSha, doorOrigin);
const home = mkdtempSync(path.join(tmpdir(), 'installed-build-'));
try {
  const env = { HOME: home, PATH: path.dirname(process.execPath) + ':/usr/bin:/bin',
    npm_config_offline: 'true', npm_config_userconfig: '/dev/null', npm_config_globalconfig: path.join(home, 'empty'),
    ...inputs };
  const options = { cwd: appRoot, env, encoding: 'utf8' };
  // Exercise the selected App's actual resolver with the same inputs as vite.config.ts.
  // Do not execute checkout code in the verifier.
  const probe = `
    import { resolveAstridSource } from './config/vite/astridSource.ts';
    import { realpathSync } from 'node:fs';
    const primary = resolveAstridSource();
    const secondary = resolveAstridSource(process.env.ASTRID_PUBLIC_CHECKOUT ?? '', 'ASTRID_PUBLIC_CHECKOUT');
    console.log(JSON.stringify([primary, secondary].map(s => realpathSync(s.sourceRoot))));
  `;
  const roots = JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', probe], options));
  if (!isDeepStrictEqual(roots, [source.sourceRoot, source.publicSourceRoot])) throw new Error('unexpected resolved roots');
  const npm = execFileSync('npm', ['--version'], options).trim();
  const vite = JSON.parse(readFileSync(path.join(appRoot, 'node_modules/vite/package.json'))).version;
  execFileSync('npm', ['run', 'build:hosted'], { ...options, stdio: 'inherit' });
  if (!isDeepStrictEqual(inspectSource(appRoot), source)) throw new Error('App changed during build');
  const output = inspectOutput(dist, source, doorOrigin);
  const evidence = { version: 1, command: 'npm run build:hosted', node: process.version, npm, vite, inputs, ...source, ...output };
  writeFileSync(candidate, JSON.stringify(evidence, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
} finally {
  rmSync(home, { recursive: true, force: true });
}
