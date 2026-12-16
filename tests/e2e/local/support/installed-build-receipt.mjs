// Offline, Linux only. Keep the selected clean checkout and dist until both runs finish.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function check(ok, message) {
  if (!ok) throw new Error('installed build: ' + message);
}
function files(root, excluded = []) {
  check(path.isAbsolute(root) && realpathSync(root) === root && lstatSync(root).isDirectory(), 'expected canonical directory');
  const paths = [];
  function visit(parent) {
    for (const raw of readdirSync(path.join(root, parent), { encoding: 'buffer' })) {
      const name = raw.toString();
      check(Buffer.from(name).equals(raw) && !/[\r\n\\]/.test(name), 'noncanonical filename');
      if (!parent && excluded.includes(name)) continue;
      const relative = path.join(parent, name);
      const info = lstatSync(path.join(root, relative));
      if (info.isDirectory()) visit(relative);
      else {
        check(info.isFile() && info.nlink === 1, 'expected regular file: ' + relative);
        paths.push(relative);
      }
    }
  }
  visit('');
  return paths.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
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
  for (const name of files(appRoot, ['.git', 'node_modules', 'dist'])) {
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
  // Both absent overrides select the bundled checkout in config/vite/astridSource.ts.
  function bundledRoot() {
    const root = path.join(appRoot, 'vendor/astrid-browser/astrid');
    check(realpathSync(root) === root && lstatSync(root).isDirectory(), 'unexpected bundled root');
    return root;
  }
  return { appRoot, appSha, appTree, agentSha, runtimeSha, release,
    sourceRoot: bundledRoot(), publicSourceRoot: bundledRoot(),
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
