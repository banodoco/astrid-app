// Offline, Linux only. Keep the selected clean checkout and dist until both runs finish.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function check(ok, message) {
  if (!ok) throw new Error('installed build: ' + message);
}
function files(root, excluded = [], directories = null) {
  check(path.isAbsolute(root) && realpathSync(root) === root && lstatSync(root).isDirectory(), 'expected canonical directory');
  const paths = [];
  function visit(parent) {
    for (const raw of readdirSync(path.join(root, parent), { encoding: 'buffer' })) {
      const name = raw.toString();
      check(Buffer.from(name).equals(raw) && !/[\r\n\\]/.test(name), 'noncanonical filename');
      if (!parent && excluded.includes(name)) continue;
      const relative = path.join(parent, name);
      const info = lstatSync(path.join(root, relative));
      if (info.isDirectory()) {
        directories?.add(relative);
        visit(relative);
      } else {
        check(info.isFile() && info.nlink === 1, 'expected regular file: ' + relative);
        paths.push(relative);
      }
    }
  }
  visit('');
  return paths.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}

const links = {
  '@banodoco/timeline-ops': 'vendor/timeline-ops',
  '@banodoco/timeline-schema': 'vendor/timeline-schema',
  '@banodoco/timeline-theme-2rp': 'vendor/timeline-theme-2rp',
  'fake-indexeddb': 'vendor/fake-indexeddb',
};
const nestedPackages = [
  'vendor/timeline-ops/node_modules/@types/node',
  'vendor/timeline-schema/node_modules/@types/node',
  'vendor/timeline-schema/node_modules/undici-types',
];

// Inspect authenticated archives in memory without extracting or loading checkout code.
// npm strips the first directory (which differs between @types/node versions).
function inspectPackage(root, name, locked, archive) {
  check('sha512-' + createHash('sha512').update(archive).digest('base64') === locked.integrity,
    'package integrity mismatch: ' + name);
  const entries = JSON.parse(execFileSync('/usr/bin/python3', ['-I', '-S', '-c', String.raw`
import hashlib, io, json, sys, tarfile
files = {}
prefix = None
with tarfile.open(fileobj=io.BytesIO(sys.stdin.buffer.read()), mode='r:gz') as tar:
    for entry in tar:
        parts = entry.name.split('/')
        prefix = prefix or parts[0]
        if parts[0] != prefix or any(p in ('', '.', '..') or '\\' in p for p in parts):
            raise ValueError('invalid package path')
        if entry.isdir():
            continue
        key = '/'.join(parts[1:])
        if not entry.isfile() or not key or key in files:
            raise ValueError('invalid package member')
        files[key] = hashlib.sha256(tar.extractfile(entry).read()).hexdigest()
print(json.dumps(files))
`], { input: archive }));
  const directories = new Set();
  const installed = files(root, [], directories);
  check(isDeepStrictEqual(installed.sort(), Object.keys(entries).sort()), 'package inventory mismatch: ' + name);
  for (const file of installed) {
    for (let dir = path.dirname(file); dir !== '.'; dir = path.dirname(dir)) directories.delete(dir);
    check(hash(readFileSync(path.join(root, file))) === entries[file], 'package bytes mismatch: ' + name + '/' + file);
  }
  check(!directories.size, 'extra package directory: ' + name);
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json')));
  check(pkg.name === name && pkg.version === locked.version, 'wrong installed package: ' + name);
  return { root, integrity: locked.integrity, filesSha256: hash(JSON.stringify(entries)) };
}

function inspectDependencies(appRoot, read, packages) {
  const manifest = JSON.parse(read('package.json'));
  const evidence = {};
  const dep = (pkg, name) => pkg.dependencies?.[name] ?? pkg.devDependencies?.[name];
  for (const [name, target] of Object.entries(links)) {
    const installed = path.join(appRoot, 'node_modules', name);
    const locked = packages['node_modules/' + name];
    const root = path.join(appRoot, target);
    check(locked?.link === true && locked.resolved === target &&
      dep(manifest, name) === 'file:' + target && dep(packages[''], name) === 'file:' + target,
      'unexpected local dependency: ' + name);
    check(realpathSync(path.dirname(installed)) === path.dirname(installed) &&
      lstatSync(installed).isSymbolicLink() && realpathSync(installed) === root &&
      path.resolve(path.dirname(installed), readlinkSync(installed)) === root &&
      realpathSync(root) === root && lstatSync(root).isDirectory(), 'wrong local dependency root: ' + name);
    const pkg = JSON.parse(read(target + '/package.json'));
    check(pkg.name === name && pkg.version === packages[target]?.version, 'wrong local package: ' + name);
    evidence[name] = root;
  }
  const name = '@banodoco/timeline-composition';
  const locked = packages['node_modules/' + name];
  const archive = 'vendor/artifacts/banodoco-timeline-composition-' + locked.version + '.tgz';
  check(/^\d+\.\d+\.\d+$/.test(locked.version) && locked.resolved === 'file:' + archive &&
    dep(manifest, name) === locked.resolved && dep(packages[''], name) === locked.resolved,
    'unexpected composition archive');
  evidence[name] = inspectPackage(path.join(appRoot, 'node_modules', name), name, locked, read(archive));

  // The offline npm cache supplies bytes only. Trust only the Git-bound lock digest.
  const cache = process.env.npm_config_cache || path.join(homedir(), '.npm');
  for (const key of nestedPackages) {
    const entry = packages[key];
    if (!entry) continue;
    check(/^sha512-[A-Za-z0-9+/]{86}==$/.test(entry.integrity), 'missing nested integrity: ' + key);
    const hex = Buffer.from(entry.integrity.slice(7), 'base64').toString('hex');
    const file = path.join(cache, '_cacache/content-v2/sha512', hex.slice(0, 2), hex.slice(2, 4), hex.slice(4));
    evidence[key] = inspectPackage(path.join(appRoot, key), key.split('/node_modules/')[1], entry, readFileSync(file));
  }
  return evidence;
}

// Compare actual bytes to Git blobs, including ignored files that could affect Vite.
// No index refresh, filters, status cache or ambient GIT_* overrides.
export function inspectSource(appRoot) {
  const git = (...args) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd: appRoot, env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
    encoding: 'utf8', maxBuffer: 16 << 20,
  });
  check(git('rev-parse', '--show-toplevel').trim() === appRoot, 'wrong App checkout');
  const appSha = git('rev-parse', 'HEAD').trim();
  const appTree = git('rev-parse', appSha + '^{tree}').trim();
  const tracked = new Map(git('ls-tree', '-rz', appTree).split('\0').filter(Boolean).map(row => {
    const [header, ...name] = row.split('\t');
    return [name.join('\t'), header];
  }));
  const directories = new Set();
  const sourceFiles = files(appRoot, ['.git', 'node_modules', 'dist'], directories);
  // Defer nested files only until the lock and archives themselves have passed Git checks.
  const nested = [];
  for (const name of sourceFiles) {
    if (name.startsWith('vendor/') && name.includes('/node_modules/')) {
      nested.push(name);
      continue;
    }
    const file = path.join(appRoot, name);
    const bytes = readFileSync(file);
    const mode = lstatSync(file).mode & 0o100 ? '100755' : '100644';
    const blob = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
    check(tracked.get(name) === mode + ' blob ' + blob, 'unexpected or modified source: ' + name);
    tracked.delete(name);
  }
  check(!tracked.size, 'missing or excluded tracked source');
  const read = name => readFileSync(path.join(appRoot, name));
  const manifest = read('public/install-manifest.json');
  const { release, agent, runtime } = JSON.parse(manifest);
  check(release === 17, 'expected Release 17 install manifest');
  const agentSha = agent?.sha;
  const runtimeSha = runtime?.sha;
  check([appSha, appTree, agentSha, runtimeSha].every(s => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s)), 'invalid selected tuple');
  const packages = JSON.parse(read('package-lock.json')).packages;
  const dependencies = inspectDependencies(appRoot, read, packages);
  for (const name of [...nested, ...directories]) {
    if (!name.startsWith('vendor/') || !name.split('/').includes('node_modules')) continue;
    check(nestedPackages.some(key => dependencies[key] &&
      (name === key || name.startsWith(key + '/') || key.startsWith(name + '/'))), 'unexpected nested dependency: ' + name);
  }
  // Both absent overrides select the bundled checkout in config/vite/astridSource.ts.
  function bundledRoot() {
    const root = path.join(appRoot, 'vendor/astrid-browser/astrid');
    check(realpathSync(root) === root && lstatSync(root).isDirectory(), 'unexpected bundled root');
    return root;
  }
  return { appRoot, appSha, appTree, agentSha, runtimeSha, release,
    dependencies, sourceRoot: bundledRoot(), publicSourceRoot: bundledRoot(),
    manifestSha256: hash(manifest), lockSha256: hash(read('package-lock.json')) };
}

export function buildInputs(appSha, doorOrigin) {
  const port = new URL(doorOrigin).port;
  check(port && doorOrigin === 'http://127.0.0.1:' + port, 'invalid door origin');
  return { VITE_APP_BUILD: appSha, ASTRID_APP_DIRECT_DOOR_PORT: port };
}

export function inspectOutput(dist, source, doorOrigin) {
  check(dist === path.join(source.appRoot, 'dist'), 'unexpected output path');
  const read = name => readFileSync(path.join(dist, name));
  const names = files(dist);
  // Same bytes as LC_ALL=C sorted sha256sum lines for ./ relative paths.
  const lines = names.map(name => hash(read(name)) + '  ./' + name + '\n');
  const build = read('build.json');
  check(isDeepStrictEqual(JSON.parse(build), { app: source.appSha, release: 17 }), 'build identity mismatch');
  check(hash(read('install-manifest.json')) === source.manifestSha256, 'served manifest mismatch');
  const index = read('index.html');
  const refs = [...index.toString().matchAll(/\b(?:src|href)=["'](\/assets\/[A-Za-z0-9._-]+\.js)["']/g)];
  check(refs.length === 1, 'ambiguous entry');
  const assetPath = refs[0][1];
  const asset = read(assetPath.slice(1));
  const text = asset.toString();
  const count = [...text.matchAll(/\bVITE_RUNTIME_ORIGIN\s*:/g)].length;
  const values = [...text.matchAll(/\bVITE_RUNTIME_ORIGIN\s*:\s*["']([^"']*)["']\s*(?=[,}])/g)];
  check(count && count === values.length && values.every(m => m[1] === doorOrigin), 'compiled origin mismatch');
  return { fileCount: names.length, distSha256: hash(lines.join('')), buildSha256: hash(build),
    indexSha256: hash(index), assetPath, assetSha256: hash(asset), doorOrigin };
}

export function verifyBuildReceipt({ buildReceiptFile, acceptedBuildSha256, dist, receipt }) {
  check(typeof acceptedBuildSha256 === 'string' && /^[a-f0-9]{64}$/.test(acceptedBuildSha256), 'missing independently accepted digest');
  check(path.isAbsolute(buildReceiptFile) && realpathSync(buildReceiptFile) === buildReceiptFile, 'noncanonical build receipt');
  const info = lstatSync(buildReceiptFile);
  check(info.isFile() && info.nlink === 1 && !(info.mode & 0o077), 'expected private build receipt');
  const bytes = readFileSync(buildReceiptFile);
  check(hash(bytes) === acceptedBuildSha256, 'build receipt digest mismatch');
  const evidence = JSON.parse(bytes);
  const source = inspectSource(path.dirname(dist));
  const inputs = buildInputs(source.appSha, receipt.doorOrigin);
  const output = inspectOutput(dist, source, receipt.doorOrigin);
  const { node, npm, vite } = evidence;
  check([node, npm, vite].every(v => typeof v === 'string' && /^v?\d+\.\d+\.\d+$/.test(v)), 'missing tool version');
  const expected = { version: 1, command: 'npm run build:hosted', node, npm, vite, inputs, ...source, ...output };
  check(isDeepStrictEqual(evidence, expected), 'source or full dist mismatch');
  for (const key of ['appSha', 'agentSha', 'runtimeSha', 'release', 'buildSha256', 'indexSha256', 'assetPath', 'assetSha256', 'doorOrigin']) {
    check(receipt[key] === expected[key], 'installed receipt mismatch: ' + key);
  }
}
