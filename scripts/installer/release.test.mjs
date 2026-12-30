import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { applyRequiredPin, checkManifest } from './pin.mjs';
import * as guard from './release-guard.mjs';
import { checkReleaseGuard, readSnapshot } from './release-guard.mjs';
import { servedMismatches } from './served-manifest.mjs';

const releaseGuardPath = fileURLToPath(new URL('./release-guard.mjs', import.meta.url));
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const DIGEST = `sha256:${'c'.repeat(64)}`;

const bootstrapDefaults = {
  'public/install': Buffer.from('#!/bin/sh\necho install v1\n'),
  'public/install.ps1': Buffer.from('Write-Output "install v1"\n'),
  'public/install.sh': Buffer.from('#!/bin/sh\necho install.sh v1\n'),
};

function manifestOf(overrides = {}) {
  return {
    schema_version: 1,
    release: 3,
    agent: { sha: SHA_A },
    runtime: { sha: SHA_B, schema_digest: DIGEST },
    tools: { uv: { version: '0.11.32' } },
    ...overrides,
  };
}

function withoutRelease(manifest) {
  const copy = { ...manifest };
  delete copy.release;
  return copy;
}

// A snapshot is what readSnapshot returns: manifest bytes plus bootstrap bytes.
function snapshot(manifest, bootstraps = {}) {
  return {
    manifest: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`),
    bootstraps: { ...bootstrapDefaults, ...bootstraps },
  };
}

// A served snapshot is what served-manifest reads: parsed manifest plus bootstrap bytes.
// served-manifest keys bootstrap bytes by their public/ file name.
function served(manifest, bootstraps = {}) {
  const byName = Object.fromEntries(Object.entries({ ...bootstrapDefaults, ...bootstraps }).map(([file, bytes]) => [file.slice('public/'.length), bytes]));
  return { manifest, bootstraps: byName };
}

test('an install tuple change with release +1 passes the guard', () => {
  const base = snapshot(manifestOf());
  const head = snapshot(manifestOf({ release: 4, agent: { sha: SHA_B } }));
  assert.match(checkReleaseGuard({ base, head }), /install tuple changed \(manifest \(without release and required\)\); release 3 -> 4/);
});

test('an install tuple change without release +1 fails the guard', () => {
  const base = snapshot(manifestOf());
  assert.throws(
    () => checkReleaseGuard({ base, head: snapshot(manifestOf({ agent: { sha: SHA_B } })) }),
    /install tuple changed .* a tuple change requires release 4/,
  );
  assert.throws(
    () => checkReleaseGuard({ base, head: snapshot(manifestOf({ release: 5, agent: { sha: SHA_B } })) }),
    /a tuple change requires release 4 \(exactly \+1 from 3\)/,
  );
});

test('a bootstrap byte change needs release +1: refused at the same release, passes at +1', () => {
  const base = snapshot(manifestOf());
  const edited = { 'public/install.sh': Buffer.from('#!/bin/sh\necho install.sh v2\n') };
  assert.throws(
    () => checkReleaseGuard({ base, head: snapshot(manifestOf(), edited) }),
    /install tuple changed \(public\/install\.sh\) but release is 3/,
  );
  assert.match(
    checkReleaseGuard({ base, head: snapshot(manifestOf({ release: 4 }), edited) }),
    /install tuple changed \(public\/install\.sh\); release 3 -> 4/,
  );
  assert.throws(
    () => checkReleaseGuard({ base, head: snapshot(manifestOf({ release: 5 }), { 'public/install.ps1': Buffer.from('changed\n') }) }),
    /install tuple changed \(public\/install\.ps1\) but release is 5; a tuple change requires release 4/,
  );
});

test('a release change without a tuple change fails the guard, up or down', () => {
  const base = snapshot(manifestOf());
  assert.throws(
    () => checkReleaseGuard({ base, head: snapshot(manifestOf({ release: 4 })) }),
    /release changed from 3 to 4 without an install tuple change; release must stay 3/,
  );
  assert.throws(
    () => checkReleaseGuard({ base, head: snapshot(manifestOf({ release: 2 })) }),
    /release changed from 3 to 2 without an install tuple change/,
  );
});

test('no tuple change and no release change passes, including a valid required floor', () => {
  const base = snapshot(manifestOf({ release: 5 }));
  assert.match(checkReleaseGuard({ base, head: snapshot(manifestOf({ release: 5 })) }), /install tuple unchanged; release 5 unchanged/);
  assert.match(
    checkReleaseGuard({ base, head: snapshot(manifestOf({ release: 5, required: { release: 5, reason: 'Security fix' } })) }),
    /install tuple unchanged; release 5 unchanged/,
  );
});

test('a pure reformat or key reorder of the manifest is not a tuple change', () => {
  const base = snapshot(manifestOf());
  const reordered = Buffer.from(JSON.stringify({ tools: { uv: { version: '0.11.32' } }, runtime: { schema_digest: DIGEST, sha: SHA_B }, agent: { sha: SHA_A }, release: 3, schema_version: 1 }));
  assert.match(checkReleaseGuard({ base, head: { manifest: reordered, bootstraps: bootstrapDefaults } }), /install tuple unchanged/);
});

test('a base manifest without release reads as release 0', () => {
  const base = snapshot(withoutRelease(manifestOf()));
  assert.match(
    checkReleaseGuard({ base, head: snapshot(manifestOf({ release: 1, agent: { sha: SHA_B } })) }),
    /release 0 -> 1/,
  );
  assert.throws(
    () => checkReleaseGuard({ base, head: snapshot(manifestOf({ release: 2, agent: { sha: SHA_B } })) }),
    /a tuple change requires release 1 \(exactly \+1 from 0\)/,
  );
  assert.throws(
    () => checkReleaseGuard({ base, head: snapshot(manifestOf({ release: 1 })) }),
    /release changed from 0 to 1 without an install tuple change/,
  );
});

test('the head manifest must declare an integer release', () => {
  const base = snapshot(manifestOf());
  assert.throws(() => checkReleaseGuard({ base, head: snapshot(withoutRelease(manifestOf())) }), /must declare an integer release/);
  assert.throws(() => checkReleaseGuard({ base, head: snapshot(manifestOf({ release: '4' })) }), /release must be a non-negative integer/);
});

test('required must satisfy 0 <= required.release <= release and carry a non-empty reason', () => {
  const base = snapshot(manifestOf());
  assert.throws(
    () => checkReleaseGuard({ base, head: snapshot(manifestOf({ required: { release: 4, reason: 'Ahead of release' } })) }),
    /required\.release 4 exceeds release 3/,
  );
  assert.throws(
    () => checkReleaseGuard({ base, head: snapshot(manifestOf({ required: { release: -1, reason: 'Negative' } })) }),
    /required\.release must be a non-negative integer/,
  );
  assert.throws(
    () => checkReleaseGuard({ base, head: snapshot(manifestOf({ required: { release: 3, reason: '   ' } })) }),
    /required\.reason must be a non-empty string/,
  );
  assert.throws(
    () => checkReleaseGuard({ base, head: snapshot(manifestOf({ required: { release: 3 } })) }),
    /required\.reason must be a non-empty string/,
  );
  assert.match(
    checkReleaseGuard({ base, head: snapshot(manifestOf({ required: { release: 0, reason: 'No floor yet' } })) }),
    /install tuple unchanged/,
  );
});

test('rendered no-floor, zero-floor and D3 manifests preserve the floor contract', async () => {
  // Same D3 bytes as Dev's rendered-manifest.json; Dev test_required pins the other shapes.
  const rendered = JSON.parse(await readFile(new URL('../../src/shared/lib/updates/__fixtures__/rendered-install-manifest.json', import.meta.url), 'utf8'));
  const { required: d3, ...noFloor } = rendered;
  const zeroFloor = { ...noFloor, required: { release: 0, reason: 'No floor yet' } };
  const noFloorBase = snapshot(noFloor);
  for (const head of [noFloor, zeroFloor]) {
    assert.match(checkReleaseGuard({ base: noFloorBase, head: snapshot(head) }), /install tuple unchanged; release 16 unchanged/);
  }
  assert.match(checkReleaseGuard({ base: snapshot(zeroFloor), head: noFloorBase }), /install tuple unchanged; release 16 unchanged/);
  assert.equal(d3.release, 15);
  const floored = snapshot(rendered);
  assert.match(checkReleaseGuard({ base: floored, head: snapshot(rendered) }), /install tuple unchanged; release 16 unchanged/);
  for (const head of [noFloor, zeroFloor]) {
    assert.throws(() => checkReleaseGuard({ base: floored, head: snapshot(head) }), /required\.release cannot remove a published floor/);
  }
  for (const required of [null, [], 0, {}, { release: -1, reason: 'fix' },
    { release: 17, reason: 'fix' }, { release: '15', reason: 'fix' },
    { release: true, reason: 'fix' }, { release: 15 }, { release: 15, reason: '' },
    { release: 15, reason: '  ' }]) {
    assert.throws(() => checkReleaseGuard({ base: noFloorBase, head: snapshot({ ...noFloor, required }) }), /required/);
  }
});

test('equivalent rendered D3, lifecycle and schema digest representations do not change the tuple', async () => {
  const rendered = JSON.parse(await readFile(new URL('../../src/shared/lib/updates/__fixtures__/rendered-install-manifest.json', import.meta.url), 'utf8'));
  const reorderedFloor = { reason: rendered.required.reason, release: rendered.required.release };
  const reorderedLifecycle = { version: rendered.lifecycle.version, sha: rendered.lifecycle.sha, repo: rendered.lifecycle.repo };
  const upperDigest = 'sha256:' + rendered.runtime.schema_digest.slice(7).toUpperCase();
  const variants = [
    { ...rendered, required: reorderedFloor },
    { ...rendered, lifecycle: reorderedLifecycle },
    { ...rendered, runtime: { ...rendered.runtime, schema_digest: upperDigest } },
    { ...rendered, required: reorderedFloor, lifecycle: reorderedLifecycle,
      runtime: { ...rendered.runtime, schema_digest: upperDigest } },
  ];
  for (const candidate of variants) {
    for (const [base, head] of [[rendered, candidate], [candidate, rendered]]) {
      assert.match(checkReleaseGuard({ base: snapshot(base), head: snapshot(head) }), /install tuple unchanged; release 16 unchanged/);
    }
    assert.throws(() => checkReleaseGuard({ base: snapshot(rendered), head: snapshot({ ...candidate, release: 17 }) }),
      /without an install tuple change/);
  }
  const changedReason = { ...rendered, required: { ...reorderedFloor, reason: reorderedFloor.reason.toUpperCase() } };
  assert.throws(() => checkReleaseGuard({ base: snapshot(rendered), head: snapshot(changedReason) }),
    /required\.release 15 is not the release being published \(16\)/);
  const { vibecomfy, ...withoutVibecomfy } = rendered;
  const { lifecycle, ...withoutLifecycle } = rendered;
  for (const head of [
    { ...rendered, lifecycle: { ...lifecycle, sha: SHA_A } },
    { ...rendered, vibecomfy: { ...vibecomfy, sha: SHA_B } },
    { ...rendered, runtime: { ...rendered.runtime, schema_digest: DIGEST } },
    { ...rendered, runtime: { ...rendered.runtime, schema_digest: upperDigest + '\n' } },
    { ...rendered, runtime: { ...rendered.runtime, sha: rendered.runtime.sha.toUpperCase() } },
    withoutVibecomfy, withoutLifecycle,
  ]) {
    assert.throws(() => checkReleaseGuard({ base: snapshot(rendered), head: snapshot(head) }), /install tuple changed .*requires release 17/);
  }
});

test('pin checks accept equivalent lifecycle keys and digest hex, not changed or missing pins', async () => {
  const rendered = JSON.parse(await readFile(new URL('../../src/shared/lib/updates/__fixtures__/rendered-install-manifest.json', import.meta.url), 'utf8'));
  const { agent, runtime, vibecomfy, lifecycle } = rendered;
  // Fixed offline Runtime contract bytes; digest independently computed using the
  // contract's length-prefixed path/data encoding. No external pin reads.
  const digest = 'sha256:0c07382be9110fae89cc30123aa6afcfd3e4ef999f5629bffc6478952bbf4027';
  const reader = async (repo, sha, file) => {
    if (repo === 'banodoco/astrid-agent') {
      assert.equal(sha, agent.sha);
      if (file === 'runtime.lock.json') return Buffer.from(JSON.stringify({ source_commit: runtime.sha }));
      if (file === 'astrid/packs/runpod/pins.json') return Buffer.from(JSON.stringify({ sources: {
        vibecomfy: { revision: vibecomfy.sha },
        lifecycle: { repository: lifecycle.repo, revision: lifecycle.sha, version: lifecycle.version },
      } }));
    }
    if (repo === 'banodoco/astrid-runtime') {
      assert.equal(sha, runtime.sha);
      if (file === 'contract/manifest.json') return Buffer.from('{"openapi":"openapi.json","schemas":["schema.json"]}');
      if (file === 'contract/openapi.json') return Buffer.from('{"openapi":"3.1.0"}');
      if (file === 'contract/schema.json') return Buffer.from('{"type":"object"}');
    }
    throw new Error('unexpected read of ' + repo + '/' + sha + '/' + file);
  };
  const manifest = { ...rendered, runtime: { ...runtime, schema_digest: digest } };
  const reordered = { version: lifecycle.version, sha: lifecycle.sha, repo: lifecycle.repo };
  for (const value of [
    manifest,
    { ...manifest, lifecycle: reordered },
    { ...manifest, runtime: { ...runtime, schema_digest: 'sha256:' + digest.slice(7).toUpperCase() } },
    { ...manifest, lifecycle: reordered, runtime: { ...runtime, schema_digest: 'sha256:' + digest.slice(7).toUpperCase() } },
  ]) {
    assert.match(await checkManifest(value, reader), /Manifest pins agent/);
  }
  for (const [name, changed] of [
    ['vibecomfy', { sha: SHA_A }],
    ['lifecycle', { ...reordered, sha: SHA_B }],
    ['lifecycle', { ...reordered, repo: 'https://example.invalid/other.git' }],
    ['lifecycle', { ...reordered, version: 'changed' }],
    ['lifecycle', { ...reordered, extra: true }],
  ]) {
    await assert.rejects(() => checkManifest({ ...manifest, [name]: changed }, reader), new RegExp(name + ' does not match Agent'));
  }
  for (const name of ['vibecomfy', 'lifecycle']) {
    const missing = { ...manifest };
    delete missing[name];
    await assert.rejects(() => checkManifest(missing, reader), new RegExp('missing the ' + name + ' block'));
  }
  for (const schema_digest of [DIGEST, 'SHA256:' + digest.slice(7), digest + '\n', 'sha256:' + 'g'.repeat(64)]) {
    await assert.rejects(() => checkManifest({ ...manifest, runtime: { ...runtime, schema_digest } }, reader), /runtime\.schema_digest .*does not match Runtime/s);
  }
});

test('pin --require sets required.release to the manifest own release and never writes release', () => {
  const manifest = manifestOf();
  applyRequiredPin(manifest, 'Security fix');
  assert.equal(manifest.release, 3);
  assert.deepEqual(manifest.required, { release: 3, reason: 'Security fix' });
  applyRequiredPin(manifest, 'Later fix');
  assert.equal(manifest.release, 3);
  assert.deepEqual(manifest.required, { release: 3, reason: 'Later fix' });
  assert.throws(() => applyRequiredPin(manifest, '  '), /non-empty reason/);
});

test('the CLI compares committed base and head refs and exits non-zero on refusal', async (t) => {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'release-guard-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  const commitState = async ({ manifest, bootstraps = {} }) => {
    for (const [file, bytes] of Object.entries({ 'public/install-manifest.json': Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`), ...bootstrapDefaults, ...bootstraps })) {
      await mkdir(path.dirname(path.join(repo, file)), { recursive: true });
      await writeFile(path.join(repo, file), bytes);
    }
    git('add', '.');
    git('-c', 'user.name=Release guard test', '-c', 'user.email=release-guard-test@example.invalid', 'commit', '-q', '-m', 'state');
    return git('rev-parse', 'HEAD');
  };
  const run = (ref) => spawnSync(process.execPath, [releaseGuardPath, ref, 'HEAD'], { cwd: repo, encoding: 'utf8' });

  git('init', '-q', '-b', 'main');
  const base = await commitState({ manifest: manifestOf() });
  // Each scenario is a separate commit on top of the same base, so a passing
  // scenario cannot make a later refusal pass.
  const scenario = async (state) => {
    git('reset', '-q', '--hard', base);
    await commitState(state);
    return run(base);
  };

  const passing = await scenario({ manifest: manifestOf({ release: 4, agent: { sha: SHA_B } }) });
  assert.equal(passing.status, 0, passing.stderr);
  assert.match(passing.stdout, /release 3 -> 4/);

  const bootstrapRefused = await scenario({ manifest: manifestOf(), bootstraps: { 'public/install.sh': Buffer.from('#!/bin/sh\nchanged\n') } });
  assert.equal(bootstrapRefused.status, 1);
  assert.match(bootstrapRefused.stderr, /release guard refused: install tuple changed \(public\/install\.sh\) but release is 3/);

  const tupleSkippedRelease = await scenario({ manifest: manifestOf({ release: 5, agent: { sha: SHA_B } }) });
  assert.equal(tupleSkippedRelease.status, 1);
  assert.match(tupleSkippedRelease.stderr, /a tuple change requires release 4 \(exactly \+1 from 3\)/);

  const releaseOnly = await scenario({ manifest: manifestOf({ release: 4 }) });
  assert.equal(releaseOnly.status, 1);
  assert.match(releaseOnly.stderr, /release guard refused: release changed from 3 to 4 without an install tuple change/);
});

test('readSnapshot rejects a ref that is not a commit', () => {
  assert.throws(() => readSnapshot(process.cwd(), '0'.repeat(40)), /is not a commit in this checkout/);
});

test('the served canary reports release and bootstrap-byte mismatches and accepts a matching deployment', () => {
  const expected = served(manifestOf({ release: 4 }));
  const deployed = 'd'.repeat(40);
  assert.deepEqual(servedMismatches(expected, served(manifestOf({ release: 4 })), deployed), []);
  assert.deepEqual(
    servedMismatches(expected, served(manifestOf({ release: 3 })), deployed),
    [`release: deployed ${deployed} public value 4, served value 3`],
  );
  assert.deepEqual(
    servedMismatches(expected, served(manifestOf({ release: 4 }), { 'public/install': Buffer.from('old bytes\n') }), deployed),
    [`install: served bytes differ from deployed ${deployed} public/install`],
  );
  assert.deepEqual(
    servedMismatches(expected, served(manifestOf({ release: 4 }), { 'public/install.ps1': Buffer.from('old\n') }), deployed),
    [`install.ps1: served bytes differ from deployed ${deployed} public/install.ps1`],
  );
});

test('served canary compares valid schema digests by hex value only', () => {
  const manifest = manifestOf();
  const expected = served(manifest);
  const deployed = 'd'.repeat(40);
  const variant = (schema_digest) => served({ ...manifest, runtime: { ...manifest.runtime, schema_digest } });
  assert.deepEqual(servedMismatches(expected, variant('sha256:' + DIGEST.slice(7).toUpperCase()), deployed), []);
  for (const digest of ['sha256:' + 'd'.repeat(64), DIGEST + '\n']) {
    assert.deepEqual(servedMismatches(expected, variant(digest), deployed),
      ['runtime.schema_digest: deployed ' + deployed + ' public value ' + DIGEST + ', served value ' + digest]);
  }
});

test('a floor pinned before release is bumped is refused, and a floor at the published release passes', () => {
  const base = snapshot(manifestOf({ release: 2 }));
  // Pinned before the bump: the floor stays at the old release while release 3 is published.
  assert.throws(
    () => checkReleaseGuard({ base, head: snapshot(manifestOf({ release: 3, agent: { sha: SHA_B }, required: { release: 2, reason: 'Security fix' } })) }),
    /required\.release 2 is not the release being published \(3\)/,
  );
  // Bumped first, then pinned: the floor is the published release.
  assert.match(
    checkReleaseGuard({ base, head: snapshot(manifestOf({ release: 3, agent: { sha: SHA_B }, required: { release: 3, reason: 'Security fix' } })) }),
    /install tuple changed/,
  );
  // A floor that is not changed is not the guard's business.
  const floored = snapshot(manifestOf({ release: 3, required: { release: 2, reason: 'Old fix' } }));
  assert.match(checkReleaseGuard({ base: floored, head: snapshot(manifestOf({ release: 3, required: { release: 2, reason: 'Old fix' } })) }), /release 3 unchanged/);
});


test('the App runtime.lock.json source_commit must be the runtime.sha the manifest pins', () => {
  const SHA_C = 'c'.repeat(40);
  const lockFor = (sha) => Buffer.from(`${JSON.stringify({ source_commit: sha }, null, 2)}\n`);
  assert.match(guard.checkAppRuntimeLock(manifestOf(), lockFor(SHA_B)), /runtime\.sha matches App runtime\.lock\.json source_commit/);
  assert.throws(
    () => guard.checkAppRuntimeLock(manifestOf(), lockFor(SHA_C)),
    { message: `install-manifest.json runtime.sha ${SHA_B} does not match App runtime.lock.json source_commit ${SHA_C}` },
  );
});

test('the pin check refuses a manifest runtime.sha that disagrees with the Agent runtime.lock.json', async () => {
  const SHA_C = 'c'.repeat(40);
  const reader = async (repository, sha, file) => {
    if (file === 'runtime.lock.json') return Buffer.from(JSON.stringify({ source_commit: SHA_C }));
    throw new Error(`unexpected read of ${file}`);
  };
  await assert.rejects(
    () => checkManifest(manifestOf(), reader),
    { message: `install-manifest.json runtime.sha ${SHA_B} does not match agent ${SHA_A} runtime.lock.json source_commit ${SHA_C}` },
  );
});

async function pinGuardRepo(t) {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'release-guard-pins-'));
  t.after(() => rm(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  const commitState = async (manifest, appLockSha) => {
    const files = {
      'public/install-manifest.json': Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`),
      'runtime.lock.json': Buffer.from(`${JSON.stringify({ source_commit: appLockSha }, null, 2)}\n`),
      'config/astrid-cli-surface/vendor.lock.json': JSON.stringify({ producer: 'astrid-agent', source_commit: SHA_A }),
      ...bootstrapDefaults,
    };
    for (const [file, bytes] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(repo, file)), { recursive: true });
      await writeFile(path.join(repo, file), bytes);
    }
    git('add', '.');
    git('-c', 'user.name=Release guard test', '-c', 'user.email=release-guard-test@example.invalid', 'commit', '-q', '-m', 'state');
    return git('rev-parse', 'HEAD');
  };

  git('init', '-q', '-b', 'main');
  const base = await commitState(manifestOf(), SHA_B);
  return { repo, base, commitState };
}

test('the CLI with --pins refuses a head whose runtime.sha disagrees with the App runtime.lock.json', async (t) => {
  const SHA_C = 'c'.repeat(40);
  const { repo, base, commitState } = await pinGuardRepo(t);
  // Release +1 with a moved runtime.sha, but the App lock still names the old Runtime: the tuple passes, the pin does not.
  await commitState(manifestOf({ release: 4, runtime: { sha: SHA_C, schema_digest: DIGEST } }), SHA_B);
  const result = spawnSync(process.execPath, [releaseGuardPath, '--pins', base, 'HEAD'], { cwd: repo, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stdout);
  assert.ok(
    result.stderr.includes(`release guard refused: install-manifest.json runtime.sha ${SHA_C} does not match App runtime.lock.json source_commit ${SHA_B}`),
    result.stderr,
  );
});

test('--pins checks the requested commit even when the working tree has a repaired CLI lock', async (t) => {
  const { repo, base, commitState } = await pinGuardRepo(t);
  const sha = 'c'.repeat(40);
  const head = await commitState(manifestOf({ release: 4, agent: { sha } }), SHA_B);
  const lock = 'config/astrid-cli-surface/vendor.lock.json';
  await writeFile(path.join(repo, lock), JSON.stringify({ producer: 'astrid-agent', source_commit: sha }));
  const result = spawnSync(process.execPath, [releaseGuardPath, '--pins', base, head], { cwd: repo, encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stdout);
  assert.ok(result.stderr.includes(`agent.sha ${sha} does not match ${lock} source_commit ${SHA_A}`), result.stderr);
});

test('rendered floor representations and equivalent tuple encodings agree with the guard', async () => {
  const d3 = JSON.parse(await readFile(new URL('../../src/shared/lib/updates/__fixtures__/rendered-install-manifest.json', import.meta.url), 'utf8'));
  const { required, ...noFloor } = d3;
  const zero = { ...noFloor, required: { release: 0, reason: 'No floor yet' } };
  // The Dev producer test renders these same parsed shapes. No floor can only
  // pass on an unfloored base, never by erasing the approved D3 floor.
  for (const manifest of [noFloor, zero, d3]) {
    assert.match(checkReleaseGuard({ base: snapshot(manifest), head: snapshot(manifest) }), /install tuple unchanged/);
  }
  for (const head of [noFloor, zero]) {
    assert.throws(() => checkReleaseGuard({ base: snapshot(d3), head: snapshot(head) }), /cannot remove a published floor/);
  }
  for (const floor of [null, [], 0, {}, { release: 17, reason: 'fix' }, { release: 15, reason: ' ' }]) {
    assert.throws(() => checkReleaseGuard({ base: snapshot(d3), head: snapshot({ ...d3, required: floor }) }), /required/);
  }
  const reverse = (value) => Object.fromEntries(Object.entries(value).reverse());
  const reordered = { ...d3, required: reverse(required), lifecycle: reverse(d3.lifecycle),
    runtime: { ...d3.runtime, schema_digest: 'sha256:' + d3.runtime.schema_digest.slice(7).toUpperCase() } };
  assert.match(checkReleaseGuard({ base: snapshot(d3), head: snapshot(reordered) }), /install tuple unchanged/);
  assert.throws(() => checkReleaseGuard({ base: snapshot(d3), head: snapshot({ ...d3, required: { ...required, reason: 'Different reason' } }) }), /not the release being published/);
  assert.throws(() => checkReleaseGuard({ base: snapshot(d3), head: snapshot({ ...d3, lifecycle: { ...d3.lifecycle, sha: SHA_A } }) }), /install tuple changed/);
});

test('pin check validates floors, compares source objects independent of key order and accepts digest hex case', async () => {
  const rendered = JSON.parse(await readFile(new URL('../../src/shared/lib/updates/__fixtures__/rendered-install-manifest.json', import.meta.url), 'utf8'));
  // An offline reader stands in for the pinned repositories; compute the actual
  // digest over its contract bytes rather than bypassing runtimeSchemaDigest.
  const bytes = Buffer.from('{"openapi":"fixture"}\n');
  const name = Buffer.from('contract/openapi.json');
  const nameLength = Buffer.alloc(4);
  const bytesLength = Buffer.alloc(8);
  nameLength.writeUInt32BE(name.length);
  bytesLength.writeBigUInt64BE(BigInt(bytes.length));
  const digest = 'sha256:' + createHash('sha256').update(nameLength).update(name).update(bytesLength).update(bytes).digest('hex');
  const { required, ...base } = rendered;
  const noFloor = { ...base, runtime: { ...base.runtime, schema_digest: digest } };
  const zero = { ...noFloor, required: { release: 0, reason: 'No floor yet' } };
  const d3 = { ...noFloor, required };
  const reader = async (_repo, _sha, file) => {
    if (file === 'runtime.lock.json') return Buffer.from(JSON.stringify({ source_commit: rendered.runtime.sha }));
    if (file === 'astrid/packs/runpod/pins.json') return Buffer.from(JSON.stringify({ sources: {
      vibecomfy: { revision: rendered.vibecomfy.sha },
      lifecycle: { repository: rendered.lifecycle.repo, revision: rendered.lifecycle.sha, version: rendered.lifecycle.version },
    } }));
    if (file === 'contract/manifest.json') return Buffer.from(JSON.stringify({ openapi: 'openapi.json', schemas: [] }));
    if (file === 'contract/openapi.json') return bytes;
    throw new Error(`unexpected read of ${file}`);
  };
  for (const manifest of [noFloor, zero, d3]) assert.match(await checkManifest(manifest, reader), /Manifest pins agent/);
  const reverse = (value) => Object.fromEntries(Object.entries(value).reverse());
  const equivalent = { ...d3, lifecycle: reverse(d3.lifecycle), required: reverse(required),
    runtime: { ...d3.runtime, schema_digest: 'sha256:' + digest.slice(7).toUpperCase() } };
  assert.match(await checkManifest(equivalent, reader), /Manifest pins agent/);
  for (const floor of [null, [], 0, {}, { release: -1, reason: 'fix' }, { release: 17, reason: 'fix' },
    { release: 15, reason: '' }, { release: 15, reason: '  ' }]) {
    await assert.rejects(() => checkManifest({ ...d3, required: floor }, reader), /required/);
  }
  for (const source of ['lifecycle', 'vibecomfy']) {
    const missing = { ...d3 };
    delete missing[source];
    await assert.rejects(() => checkManifest(missing, reader), new RegExp(`missing the ${source} block`));
    await assert.rejects(() => checkManifest({ ...d3, [source]: { ...d3[source], sha: SHA_A } }, reader), /does not match Agent/);
  }
  await assert.rejects(() => checkManifest({ ...d3, runtime: { ...d3.runtime, schema_digest: DIGEST } }, reader), /does not match Runtime/);
});

test('a later push to main never cancels the release guard for an earlier one', async () => {
  const workflow = await readFile(fileURLToPath(new URL('../../.github/workflows/test.yml', import.meta.url)), 'utf8');
  assert.match(workflow, /cancel-in-progress: \$\{\{ github\.ref != 'refs\/heads\/main' && !\(startsWith\(github\.ref, 'refs\/heads\/release\/'\) && endsWith\(github\.ref, '\/main'\)\) \}\}/);
  assert.doesNotMatch(workflow, /cancel-in-progress: true/);
});
