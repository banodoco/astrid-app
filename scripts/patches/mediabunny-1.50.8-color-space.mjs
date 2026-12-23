#!/usr/bin/env node

// Backport of the upstream Mediabunny decoded-frame colour-space fix
// (Vanilagy/mediabunny#555, landed in mediabunny 1.62.0): WebKitGTK can report
// non-standard VideoFrame colour enums such as 'unspecified'. Those decoded
// values must be treated as unknown (null) instead of failing validation.
// Caller-provided values keep the existing strict validation unchanged.

import { createHash, randomBytes } from 'node:crypto';
import { open, readFile, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

const EXPECTED_VERSION = '1.50.8';
const PACKAGE_RELATIVE = join('node_modules', 'mediabunny');

function sanitizedBlock(indent) {
  const pad = ' '.repeat(indent);
  const inner = ' '.repeat(indent + 4);
  return [
    `${pad}this.colorSpace = new VideoSampleColorSpace({`,
    `${inner}primaries: data.colorSpace.primaries !== null && data.colorSpace.primaries in COLOR_PRIMARIES_MAP ? data.colorSpace.primaries : null,`,
    `${inner}transfer: data.colorSpace.transfer !== null && data.colorSpace.transfer in TRANSFER_CHARACTERISTICS_MAP ? data.colorSpace.transfer : null,`,
    `${inner}matrix: data.colorSpace.matrix !== null && data.colorSpace.matrix in MATRIX_COEFFICIENTS_MAP ? data.colorSpace.matrix : null,`,
    `${inner}fullRange: data.colorSpace.fullRange,`,
    `${pad}});`,
  ].join('\n');
}

function target(relativePath, indent, originalSha256, patchedSha256) {
  const pad = ' '.repeat(indent);
  return {
    relativePath,
    originalSha256,
    patchedSha256,
    originalLine: `${pad}this.colorSpace = new VideoSampleColorSpace(data.colorSpace);`,
    patchedLine: sanitizedBlock(indent),
  };
}

const TARGETS = [
  target(
    join('dist', 'modules', 'src', 'sample.js'),
    12,
    'dbfbe6cf8044196c88199573dbc12ed724f0e12fca492ba3e1bbfa5a6c3d3f17',
    '830ea1d006f603311c0c62b4f98fcbc85e9a6b78a9ff127e784a96e3a5a3d60c',
  ),
  target(
    join('dist', 'bundles', 'mediabunny.mjs'),
    6,
    'a7ae2036be704b7a3f03cbf0811d08501f59f014f2deaba959e4f0f0faba8bed',
    '56c5b6fbe1b00611be61c351f92f6c17aceb52518bf97cdc966483f161ee5fa1',
  ),
  target(
    join('dist', 'bundles', 'mediabunny.cjs'),
    8,
    '33ce958766413e6edcffaa41e0c3d40401a4160f0c253a570edce32efece1f2f',
    '55d3c06f753e3880adb1e7ccf139ded32047ce67292774cd59645c820dd220be',
  ),
  target(
    join('dist', 'bundles', 'mediabunny.node.cjs'),
    8,
    '36112d477afaff7ceb9f6b5de49ad8519d8390fa4203638429b253fe433a1368',
    'ae7c4cefc6efd99e188307bbe34e3567394d6045daee829cb23237911e7290f6',
  ),
];

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function replaceExactlyOnce(bytes, from, to, label) {
  const text = bytes.toString('utf8');
  const occurrences = text.split(from).length - 1;
  if (occurrences !== 1) {
    throw new Error(`${label}: expected one exact patch line, found ${occurrences}`);
  }
  return Buffer.from(text.replace(from, to), 'utf8');
}

async function preflight(projectRoot) {
  const packageRoot = resolve(projectRoot, PACKAGE_RELATIVE);
  const packageJson = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
  if (packageJson.name !== 'mediabunny' || packageJson.version !== EXPECTED_VERSION) {
    throw new Error(
      `Refusing mediabunny ${packageJson.name ?? '(unnamed)'}@${packageJson.version ?? '(unknown)'}; expected mediabunny@${EXPECTED_VERSION}`,
    );
  }

  // Read and classify every target before any caller can write either file.
  return Promise.all(
    TARGETS.map(async (entry) => {
      const absolutePath = join(packageRoot, entry.relativePath);
      const [bytes, fileStat] = await Promise.all([readFile(absolutePath), stat(absolutePath)]);
      const digest = sha256(bytes);
      let state;
      if (digest === entry.originalSha256) state = 'pristine';
      else if (digest === entry.patchedSha256) state = 'patched';
      else {
        throw new Error(
          `Refusing unknown content at ${absolutePath} (sha256 ${digest}); no files were written`,
        );
      }
      return { ...entry, absolutePath, bytes, mode: fileStat.mode & 0o777, state };
    }),
  );
}

function transformedBytes(entry, direction) {
  const toPatched = direction === 'apply';
  const bytes = replaceExactlyOnce(
    entry.bytes,
    toPatched ? entry.originalLine : entry.patchedLine,
    toPatched ? entry.patchedLine : entry.originalLine,
    entry.absolutePath,
  );
  const expectedDigest = toPatched ? entry.patchedSha256 : entry.originalSha256;
  const actualDigest = sha256(bytes);
  if (actualDigest !== expectedDigest) {
    throw new Error(
      `${entry.absolutePath}: transformed bytes did not match expected sha256 ${expectedDigest} (got ${actualDigest})`,
    );
  }
  return bytes;
}

async function stageFile(targetPath, bytes, mode) {
  const tempPath = join(
    dirname(targetPath),
    `.${basename(targetPath)}.mediabunny-color-space-${process.pid}-${randomBytes(6).toString('hex')}.tmp`,
  );
  const handle = await open(tempPath, 'wx', mode);
  try {
    await handle.writeFile(bytes);
    await handle.chmod(mode);
    await handle.sync();
  } catch (error) {
    await handle.close();
    await rm(tempPath, { force: true });
    throw error;
  }
  await handle.close();
  return tempPath;
}

async function replaceAtomically(targetPath, bytes, mode) {
  const tempPath = await stageFile(targetPath, bytes, mode);
  try {
    await rename(tempPath, targetPath);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
}

async function changeFiles(projectRoot, entries, direction) {
  const sourceState = direction === 'apply' ? 'pristine' : 'patched';
  const updated = entries
    .filter((entry) => entry.state === sourceState)
    .map((entry) => ({ ...entry, nextBytes: transformedBytes(entry, direction) }));
  if (updated.length === 0) return false;

  // Stage every new file before the first rename. All content/version guards
  // have already passed for every file.
  const staged = [];
  try {
    for (const entry of updated) {
      staged.push({ ...entry, tempPath: await stageFile(entry.absolutePath, entry.nextBytes, entry.mode) });
    }
  } catch (error) {
    await Promise.all(staged.map(({ tempPath }) => rm(tempPath, { force: true })));
    throw error;
  }

  const committed = [];
  try {
    for (const entry of staged) {
      await rename(entry.tempPath, entry.absolutePath);
      committed.push(entry);
    }
    const finalEntries = await preflight(projectRoot);
    const wanted = direction === 'apply' ? 'patched' : 'pristine';
    if (finalEntries.some((entry) => entry.state !== wanted)) {
      throw new Error('Post-write verification did not reach the requested exact state');
    }
  } catch (error) {
    const rollbackErrors = [];
    for (const entry of [...committed].reverse()) {
      try {
        await replaceAtomically(entry.absolutePath, entry.bytes, entry.mode);
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError.message);
      }
    }
    await Promise.all(
      staged
        .filter((entry) => !committed.includes(entry))
        .map(({ tempPath }) => rm(tempPath, { force: true })),
    );
    const suffix = rollbackErrors.length ? `; rollback errors: ${rollbackErrors.join('; ')}` : '';
    throw new Error(`${error.message}${suffix}`);
  }
  return true;
}

function parseArgs(argv) {
  let action;
  let projectRoot = process.cwd();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') return { help: true };
    if (['--apply', '--check', '--revert'].includes(arg)) {
      if (action) throw new Error('Choose exactly one of --apply, --check, or --revert');
      action = arg.slice(2);
      continue;
    }
    if (arg === '--root') {
      const value = argv[index + 1];
      if (!value || value.startsWith('--')) throw new Error('--root requires a project root path');
      projectRoot = resolve(value);
      index += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  if (!action) throw new Error('Choose one of --apply, --check, or --revert');
  return { action, projectRoot };
}

function usage() {
  return [
    'Usage: node scripts/patches/mediabunny-1.50.8-color-space.mjs --apply|--check|--revert [--root <project-root>]',
    '--check is read-only and accepts only the exact known pristine or patched 1.50.8 files.',
  ].join('\n');
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }

  const entries = await preflight(args.projectRoot);
  const states = entries.map((entry) => `${entry.relativePath}=${entry.state}`).join(', ');
  if (args.action === 'check') {
    process.stdout.write(`Read-only preflight passed for mediabunny@${EXPECTED_VERSION}: ${states}\n`);
    return;
  }

  const changed = await changeFiles(args.projectRoot, entries, args.action);
  const finalEntries = await preflight(args.projectRoot);
  const finalStates = finalEntries.map((entry) => `${entry.relativePath}=${entry.state}`).join(', ');
  process.stdout.write(
    `${changed ? (args.action === 'apply' ? 'Applied' : 'Reverted') : 'Already in requested state'} exact Mediabunny ${EXPECTED_VERSION} color-space patch: ${finalStates}\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`Mediabunny color-space patch refused/failed: ${error.message}\n`);
  process.exitCode = 1;
});
