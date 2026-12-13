import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./mediabunny-1.50.8-color-space.mjs', import.meta.url));
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SOURCE_ROOT = process.env.MEDIABUNNY_SOURCE_ROOT ?? join(REPO_ROOT, 'node_modules', 'mediabunny');
const VERSION = '1.50.8';
const TARGETS = [
  {
    relativePath: 'dist/modules/src/sample.js',
    originalSha256: 'dbfbe6cf8044196c88199573dbc12ed724f0e12fca492ba3e1bbfa5a6c3d3f17',
    patchedSha256: '830ea1d006f603311c0c62b4f98fcbc85e9a6b78a9ff127e784a96e3a5a3d60c',
  },
  {
    relativePath: 'dist/bundles/mediabunny.mjs',
    originalSha256: 'a7ae2036be704b7a3f03cbf0811d08501f59f014f2deaba959e4f0f0faba8bed',
    patchedSha256: '56c5b6fbe1b00611be61c351f92f6c17aceb52518bf97cdc966483f161ee5fa1',
  },
  {
    relativePath: 'dist/bundles/mediabunny.cjs',
    originalSha256: '33ce958766413e6edcffaa41e0c3d40401a4160f0c253a570edce32efece1f2f',
    patchedSha256: '55d3c06f753e3880adb1e7ccf139ded32047ce67292774cd59645c820dd220be',
  },
  {
    relativePath: 'dist/bundles/mediabunny.node.cjs',
    originalSha256: '36112d477afaff7ceb9f6b5de49ad8519d8390fa4203638429b253fe433a1368',
    patchedSha256: 'ae7c4cefc6efd99e188307bbe34e3567394d6045daee829cb23237911e7290f6',
  },
];

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function run(action, root) {
  return spawnSync(process.execPath, [SCRIPT, action, '--root', root], { encoding: 'utf8' });
}

function assertSuccess(result) {
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
}

// Copy only the target files, then revert in the isolated fixture so tests
// always begin with exact pristine bytes even after postinstall patched the
// installed package in place.
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'mediabunny-color-space-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const packageRoot = join(root, 'node_modules', 'mediabunny');
  await mkdir(packageRoot, { recursive: true });
  await writeFile(join(packageRoot, 'package.json'), JSON.stringify({ name: 'mediabunny', version: VERSION }));
  for (const entry of TARGETS) {
    const destination = join(packageRoot, entry.relativePath);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(join(SOURCE_ROOT, entry.relativePath), destination);
  }
  assertSuccess(run('--revert', root));
  for (const entry of TARGETS) {
    assert.equal(
      sha256(await readFile(join(packageRoot, entry.relativePath))),
      entry.originalSha256,
      `${entry.relativePath} fixture must start with exact pristine bytes`,
    );
  }
  return { root, packageRoot };
}

test('four-file fixture: check is readonly; apply is exact/idempotent; revert restores pristine bytes', async (t) => {
  const { root, packageRoot } = await fixture(t);
  const paths = TARGETS.map((entry) => join(packageRoot, entry.relativePath));
  const pristineBytes = await Promise.all(paths.map((path) => readFile(path)));

  assertSuccess(run('--check', root));
  assert.deepEqual(await Promise.all(paths.map((path) => readFile(path))), pristineBytes);

  assertSuccess(run('--apply', root));
  for (let index = 0; index < paths.length; index += 1) {
    assert.equal(sha256(await readFile(paths[index])), TARGETS[index].patchedSha256);
  }

  const beforeInodes = await Promise.all(paths.map((path) => stat(path)));
  assertSuccess(run('--apply', root));
  const afterInodes = await Promise.all(paths.map((path) => stat(path)));
  assert.deepEqual(
    afterInodes.map(({ ino }) => ino),
    beforeInodes.map(({ ino }) => ino),
    'idempotent apply must not rewrite already-patched files',
  );

  assertSuccess(run('--check', root));
  assertSuccess(run('--revert', root));
  assert.deepEqual(await Promise.all(paths.map((path) => readFile(path))), pristineBytes);
});

test('unknown content refuses before any target is written', async (t) => {
  const { root, packageRoot } = await fixture(t);
  const paths = TARGETS.map((entry) => join(packageRoot, entry.relativePath));
  const before = await Promise.all(paths.map((path) => readFile(path)));
  const lastPath = paths.at(-1);
  const tampered = Buffer.concat([before.at(-1), Buffer.from('\n// unknown fixture content\n')]);
  await writeFile(lastPath, tampered);

  const result = run('--apply', root);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unknown content/i);
  for (let index = 0; index < paths.length - 1; index += 1) {
    assert.deepEqual(await readFile(paths[index]), before[index]);
  }
  assert.deepEqual(await readFile(lastPath), tampered);
});

test('unknown version refuses before any target is written', async (t) => {
  const { root, packageRoot } = await fixture(t);
  const paths = TARGETS.map((entry) => join(packageRoot, entry.relativePath));
  const before = await Promise.all(paths.map((path) => readFile(path)));
  await writeFile(join(packageRoot, 'package.json'), JSON.stringify({ name: 'mediabunny', version: '1.62.0' }));

  const result = run('--apply', root);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /expected mediabunny@1\.50\.8/i);
  assert.deepEqual(await Promise.all(paths.map((path) => readFile(path))), before);
});

class FakeVideoFrame {
  constructor(colorSpace) {
    this.format = 'I420';
    this.codedWidth = 16;
    this.codedHeight = 16;
    this.displayWidth = 16;
    this.displayHeight = 16;
    this.visibleRect = null;
    this.timestamp = 0;
    this.duration = 33333;
    this.colorSpace = colorSpace;
  }
}

const WEBKIT_COLOR_SPACE = { primaries: 'unspecified', transfer: 'bt709', matrix: 'unspecified', fullRange: null };

test('decoded-frame unknown colour values become unknown; caller-provided values stay validated', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'mediabunny-color-space-semantic-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const packageRoot = join(root, 'node_modules', 'mediabunny');
  await cp(SOURCE_ROOT, packageRoot, { recursive: true });
  assertSuccess(run('--revert', root));

  globalThis.VideoFrame = FakeVideoFrame;
  const sampleUrl = pathToFileURL(join(packageRoot, 'dist', 'modules', 'src', 'sample.js')).href;

  const pristine = await import(`${sampleUrl}?case=pristine`);
  assert.throws(
    () => new pristine.VideoSample(new FakeVideoFrame(WEBKIT_COLOR_SPACE)),
    /init\.colorSpace\.primaries, when provided, must be one of bt709, bt470bg, smpte170m, bt2020, smpte432\./,
    'pristine mediabunny 1.50.8 must fail on a WebKitGTK decoded frame (original red)',
  );

  assertSuccess(run('--apply', root));
  const patched = await import(`${sampleUrl}?case=patched`);

  const sanitized = new patched.VideoSample(new FakeVideoFrame(WEBKIT_COLOR_SPACE));
  assert.deepEqual(sanitized.colorSpace.toJSON(), {
    primaries: null,
    transfer: 'bt709',
    matrix: null,
    fullRange: null,
  });

  const known = new patched.VideoSample(new FakeVideoFrame({
    primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt470bg', fullRange: true,
  }));
  assert.deepEqual(known.colorSpace.toJSON(), {
    primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt470bg', fullRange: true,
  });

  const allUnknown = new patched.VideoSample(new FakeVideoFrame({
    primaries: 'unspecified', transfer: 'unspecified', matrix: 'unspecified', fullRange: null,
  }));
  assert.deepEqual(allUnknown.colorSpace.toJSON(), {
    primaries: null, transfer: null, matrix: null, fullRange: null,
  });

  // Caller-provided validation is retained in both forms.
  for (const mod of [pristine, patched]) {
    assert.throws(
      () => new mod.VideoSampleColorSpace({ primaries: 'unspecified' }),
      /init\.colorSpace\.primaries, when provided, must be one of/,
    );
    assert.throws(
      () => new mod.VideoSampleColorSpace({ transfer: 'unspecified' }),
      /init\.colorSpace\.transfer, when provided, must be one of/,
    );
    assert.throws(
      () => new mod.VideoSampleColorSpace({ matrix: 'unspecified' }),
      /init\.colorSpace\.matrix, when provided, must be one of/,
    );
  }
});
