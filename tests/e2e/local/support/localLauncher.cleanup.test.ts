/**
 * A failed start may not leak anything (Plan 155, R1.2 finding F9).
 *
 * The launcher journey's own machinery is what this test drives — `TempRuntime.start`, `LocalLauncher.start` and their
 * teardown — with its two expensive dependencies replaced by fixtures that fail on purpose:
 *
 *   - a Runtime that becomes healthy and then refuses to be seeded, so `TempRuntime.start` throws after it has spawned a
 *     detached daemon and written a temp root;
 *   - a launcher that never becomes ready, so `LocalLauncher.start` throws after it has created a git worktree, spawned a
 *     detached process group and started its private Vite cache directory;
 *   - a Runtime interpreter that removes itself after the Runtime's CLI call, and a launcher executable that does not
 *     exist, so both spawn paths fail the way a missing executable does — an `'error'` event and never an `'exit'`;
 *   - a canonicalization that fails on the private Vite cache directory after that directory has been made, so the
 *     directory's own creation is the only record the rollback has of it.
 *
 * `TMPDIR` is pointed at this file's own scratch directory, so every temp root the subjects create lands in one listing:
 * "no leftovers" is then a directory comparison, "no surviving process" is a `ps` search for that path, and the
 * fixtures' own helpers (a process each parent deliberately left running) are found by the same search.
 *
 *   node --import tsx --test tests/e2e/local/support/localLauncher.cleanup.test.ts
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { APP_ROOT, LocalLauncher, TempRuntime, processesMentioning, waitForNoProcesses, type SeedProject } from './localLauncher.ts';

const SCRATCH = realpathSync(mkdtempSync(path.join(tmpdir(), 'astrid-launcher-cleanup-')));
/** Every temp root the subjects create is made here, so one listing answers "did anything survive?". */
const TEMP_HOME = path.join(SCRATCH, 'tmp');
mkdirSync(TEMP_HOME, { recursive: true });
const ORIGINAL_TMPDIR = process.env.TMPDIR;
process.env.TMPDIR = TEMP_HOME;

const TAG = path.basename(SCRATCH);
const RUNTIME_MARKER = `astrid-cleanup-runtime-${TAG}`;
const LAUNCHER_MARKER = `astrid-cleanup-launcher-${TAG}`;
const RUNTIME_CANARY = path.join(SCRATCH, 'runtime-canary.json');
const LAUNCHER_CANARY = path.join(SCRATCH, 'launcher-canary.json');

/** A stand-in Runtime: healthy over loopback, and refusing the seed that makes `TempRuntime.start` fail. */
const FAKE_RUNTIME = `
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => { const index = args.indexOf(name); return index === -1 ? undefined : args[index + 1]; };
const dataRoot = flag('--data-root');
if (!args.includes('run')) {
  mkdirSync(path.join(dataRoot, 'runtime'), { recursive: true });
  process.exit(0);
}
const credentialPath = path.join(dataRoot, 'credential.json');
// A helper process this Runtime did not need: cleanup has to kill the group, not only the process it spawned.
const helper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)', process.env.ASTRID_CLEANUP_RUNTIME_MARKER], { stdio: 'ignore' });
const send = (response, status, body) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body)); };
const server = createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  if (request.method === 'GET' && url.pathname === '/v1/health') return send(response, 200, { status: 'ok', runtime_instance_id: 'fixture-runtime', runtime_session_id: 'fixture-session' });
  if (request.method === 'POST' && url.pathname === '/v1/projects') return send(response, 400, { error: 'the fixture Runtime refuses to be seeded' });
  return send(response, 404, { error: 'no such route' });
});
server.listen(0, '127.0.0.1', () => {
  mkdirSync(path.join(dataRoot, 'runtime'), { recursive: true });
  writeFileSync(credentialPath, JSON.stringify({ token: 'fixture-token' }));
  writeFileSync(path.join(dataRoot, 'runtime', 'discovery.json'), JSON.stringify({
    endpoint: 'http://127.0.0.1:' + server.address().port,
    credential_file: credentialPath,
    runtime_instance_id: 'fixture-runtime',
    active_realm: 'fixture-realm',
    realm_root: path.join(dataRoot, 'realm'),
    pid: process.pid,
  }));
  writeFileSync(process.env.ASTRID_CLEANUP_RUNTIME_CANARY, JSON.stringify({ runtimePid: process.pid, helperPid: helper.pid, dataRoot }));
});
`;

/** A launcher checkout that never gets as far as printing a URL, and leaves a Vite-shaped helper in its group. */
const FAKE_LAUNCHER = `
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const helper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 600000)', process.env.ASTRID_CLEANUP_LAUNCHER_MARKER], { stdio: 'ignore' });
writeFileSync(process.env.ASTRID_CLEANUP_LAUNCHER_CANARY, JSON.stringify({ launcherPid: process.pid, helperPid: helper.pid }));
// A line shaped exactly like the printed handoff, on the wrong stream: it must never be read as the launcher's URL.
process.stderr.write('Open http://127.0.0.1:1/tools/video-editor?connect=1\\n');
process.stderr.write('the fixture launcher never prints a URL\\n');
process.exit(1);
`;

const fixtures = (() => {
  const runtimeCheckout = path.join(SCRATCH, 'astrid-runtime');
  const sourceCheckout = path.join(SCRATCH, 'astrid-agent');
  const appRoot = path.join(SCRATCH, 'fixture-app');
  mkdirSync(path.join(runtimeCheckout, 'runtime_protocol'), { recursive: true });
  writeFileSync(path.join(runtimeCheckout, 'runtime_protocol', 'cli.py'), '# the real checkout check is a file test\n');
  mkdirSync(path.join(sourceCheckout, 'astrid'), { recursive: true });
  writeFileSync(path.join(sourceCheckout, 'astrid', '__init__.py'), '');
  const fakeRuntimePath = path.join(SCRATCH, 'fake-runtime.mjs');
  writeFileSync(fakeRuntimePath, FAKE_RUNTIME);
  // The Runtime's interpreter is a file the launcher runs; it only has to be executable and shape itself like `python`.
  const python = path.join(SCRATCH, 'python');
  writeFileSync(python, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} -- ${JSON.stringify(fakeRuntimePath)} "$@"\n`);
  chmodSync(python, 0o755);
  const launcherApp = path.join(appRoot, 'scripts');
  mkdirSync(launcherApp, { recursive: true });
  writeFileSync(path.join(launcherApp, 'dev-local-workspace.mjs'), FAKE_LAUNCHER);
  process.env.ASTRID_RUNTIME_PYTHON = python;
  process.env.ASTRID_RUNTIME_CHECKOUT = runtimeCheckout;
  process.env.ASTRID_CHECKOUT = sourceCheckout;
  process.env.ASTRID_CLEANUP_RUNTIME_MARKER = RUNTIME_MARKER;
  process.env.ASTRID_CLEANUP_RUNTIME_CANARY = RUNTIME_CANARY;
  process.env.ASTRID_CLEANUP_LAUNCHER_MARKER = LAUNCHER_MARKER;
  process.env.ASTRID_CLEANUP_LAUNCHER_CANARY = LAUNCHER_CANARY;
  return { appRoot, dataRoot: path.join(SCRATCH, 'data-root') };
})();

mkdirSync(fixtures.dataRoot, { recursive: true });

/** The git worktrees this repository has: a launcher's own worktree is one of these lines. */
function gitWorktrees(): string[] {
  return execFileSync('git', ['-C', APP_ROOT, 'worktree', 'list'], { encoding: 'utf8' }).trim().split('\n');
}

/** Every temp root the subjects are allowed to create, by the prefixes `localLauncher.ts` uses. */
function tempRoots(): string[] {
  return readdirSync(TEMP_HOME).filter((name) => /^astrid-launcher-(app|entry|vite-cache|preview)-/.test(name)).sort();
}

/** Whether a pid is still alive: the check that "no surviving PIDs" is about processes, not bookkeeping. */
function pidIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test.after(() => {
  if (ORIGINAL_TMPDIR === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = ORIGINAL_TMPDIR;
  rmSync(SCRATCH, { recursive: true, force: true });
});

test('a seed failure inside TempRuntime.start leaves no Runtime process and no temp root behind', async () => {
  const rootsBefore = tempRoots();
  const rejected: SeedProject = { name: 'Rejected Project', slug: 'rejected-project', timelineId: 'rejected-main', timelineName: 'Main' };

  await assert.rejects(
    TempRuntime.start({ hostedOrigin: 'off', projects: [rejected], selectName: rejected.name }),
    /HTTP 400/,
    'the Runtime must be healthy first, so the failure really is the seed step',
  );

  // The fixture proves itself: it really started, and really left a process running.
  const canary = JSON.parse(readFileSync(RUNTIME_CANARY, 'utf8')) as { runtimePid: number; helperPid: number; dataRoot: string };
  assert.ok(canary.runtimePid > 0 && canary.helperPid > 0, 'the fixture Runtime started and left its helper running');
  assert.deepEqual(await waitForNoProcesses(RUNTIME_MARKER), [], 'the helper process must not outlive the failed start');
  assert.equal(pidIsAlive(canary.runtimePid), false, `the Runtime process ${canary.runtimePid} must not survive its failed start`);
  assert.equal(pidIsAlive(canary.helperPid), false, `the process ${canary.helperPid} the Runtime left behind must not survive it`);
  assert.deepEqual(processesMentioning(canary.dataRoot), [], 'no process may still name the Runtime temp root');
  assert.equal(existsSync(canary.dataRoot), false, 'the Runtime temp root must be removed');
  assert.deepEqual(tempRoots(), rootsBefore, 'no temp root may be left behind');
});

test('a launcher that never becomes ready leaves no Vite process, worktree or temp root behind', async () => {
  const rootsBefore = tempRoots();
  const worktreesBefore = gitWorktrees();

  await assert.rejects(
    LocalLauncher.start({ dataRoot: fixtures.dataRoot, mode: 'dev', hostedOrigin: 'off', appRoot: fixtures.appRoot }),
    /exited before printing its URL/,
    'the launcher must fail readiness, not something earlier — and must never parse its handoff out of stderr',
  );

  const canary = JSON.parse(readFileSync(LAUNCHER_CANARY, 'utf8')) as { launcherPid: number; helperPid: number };
  assert.ok(canary.launcherPid > 0 && canary.helperPid > 0, 'the fixture launcher started and left its Vite-shaped helper running');
  assert.deepEqual(await waitForNoProcesses(LAUNCHER_MARKER), [], 'the helper process must not outlive the failed launcher');
  assert.equal(pidIsAlive(canary.launcherPid), false, `the launcher process ${canary.launcherPid} must not survive its failed start`);
  assert.equal(pidIsAlive(canary.helperPid), false, `the Vite-shaped process ${canary.helperPid} must not survive it`);
  assert.deepEqual(processesMentioning(fixtures.appRoot), [], 'no process may still name the launcher checkout');
  assert.deepEqual(tempRoots(), rootsBefore, 'the private Vite cache directory must be removed');
});

test('a launcher that fails readiness removes the real worktree it created', async () => {
  const rootsBefore = tempRoots();
  const worktreesBefore = gitWorktrees();
  const missingPreview = path.join(SCRATCH, 'no-such-preview-output');

  // No `appRoot`: this is the journey's own path, where the launcher makes a git worktree of this repository.
  const failure = await LocalLauncher.start({ dataRoot: fixtures.dataRoot, mode: 'preview', previewDirectory: missingPreview, hostedOrigin: 'off' })
    .then(() => null, (error: unknown) => error as Error);
  assert.ok(failure, 'a preview launch with no built output must not become ready');
  assert.match(failure.message, /preview|dist|Runtime|not set up|Couldn't start/i, `the launcher failed on its own terms: ${failure.message}`);

  assert.deepEqual(gitWorktrees(), worktreesBefore, 'the worktree and its metadata entry must be removed');
  assert.deepEqual(tempRoots(), rootsBefore, 'the worktree scratch root and the Vite cache must be removed');
  const leftover = readdirSync(TEMP_HOME);
  assert.deepEqual(leftover, [], `nothing may be left in the temp home: ${leftover.join(', ')}`);
});

test('a preview launch with no preview directory is rejected before anything is allocated', async () => {
  const rootsBefore = tempRoots();
  const worktreesBefore = gitWorktrees();

  await assert.rejects(
    LocalLauncher.start({ dataRoot: fixtures.dataRoot, mode: 'preview', hostedOrigin: 'off' }),
    /needs its emitted output directory/,
    'an option the launch cannot honour must be rejected before the launch starts, not after it has made its worktree',
  );

  assert.deepEqual(gitWorktrees(), worktreesBefore, 'a launch rejected outright may not create a worktree');
  assert.deepEqual(tempRoots(), rootsBefore, 'nor a launcher scratch root, nor a private Vite cache directory');
  assert.deepEqual(readdirSync(TEMP_HOME), [], 'nothing may be left in the temp home');
});

test('a Runtime interpreter that vanishes before its daemon starts leaves no temp root and no unhandled error', async () => {
  const rootsBefore = tempRoots();
  const configured = process.env.ASTRID_RUNTIME_PYTHON;
  const vanishing = path.join(SCRATCH, 'vanishing-python');
  // It answers the Runtime's CLI call and then removes itself, so the daemon `spawn` straight after it fails the way a
  // missing executable does: an `'error'` event with no `'exit'`, which the start has to roll back from instead of
  // hanging on a process that will never run, or crashing on an event nothing listened for.
  writeFileSync(vanishing, '#!/bin/sh\nif [ "$3" = "workspace" ]; then rm -f "$0"; exit 0; fi\nexit 0\n');
  chmodSync(vanishing, 0o755);
  process.env.ASTRID_RUNTIME_PYTHON = vanishing;
  try {
    await assert.rejects(TempRuntime.start({ hostedOrigin: 'off' }), /ENOENT/, 'the spawn failure must reject the start');
  } finally {
    if (configured === undefined) delete process.env.ASTRID_RUNTIME_PYTHON;
    else process.env.ASTRID_RUNTIME_PYTHON = configured;
  }

  assert.equal(existsSync(vanishing), false, 'the fixture interpreter really removed itself, so the Runtime spawn really failed');
  assert.deepEqual(tempRoots(), rootsBefore, 'the Runtime temp root must be removed');
  assert.deepEqual(readdirSync(TEMP_HOME), [], 'nothing may be left in the temp home');
});

test('a canonicalization failure after the Vite cache directory is made still removes the cache and the worktree', async () => {
  const rootsBefore = tempRoots();
  const worktreesBefore = gitWorktrees();
  // The launcher makes its private Vite cache directory and then canonicalizes it. The replacement below is the real
  // failure mode of that second step, so what it is handed is the only thing that can still name the directory: if the
  // assignment happens after canonicalization instead of before it, the rollback has nothing to remove and this leaks.
  let canonicalized: string | null = null;
  const failure = await LocalLauncher.start({
    dataRoot: fixtures.dataRoot,
    mode: 'dev',
    hostedOrigin: 'off',
    canonicalizePath: (directory: string) => {
      canonicalized = directory;
      assert.equal(existsSync(directory), true, 'canonicalization is asked about a directory that has already been made');
      throw new Error(`canonicalization of ${directory} failed`);
    },
  }).then(() => null, (error: unknown) => error as Error);

  assert.ok(failure, 'a launcher whose canonicalization failed must not be reported as one that is still starting');
  assert.match(failure.message, /canonicalization of .* failed/, `the launcher failed on its own terms: ${failure.message}`);
  assert.ok(canonicalized !== null, 'the launcher canonicalized the Vite cache directory it made before it failed');
  assert.equal(existsSync(canonicalized), false, `the Vite cache directory ${canonicalized} must not outlive the failed start`);
  assert.deepEqual(gitWorktrees(), worktreesBefore, 'the worktree and its metadata entry must be removed');
  assert.deepEqual(tempRoots(), rootsBefore, 'the worktree scratch root and the Vite cache must be removed');
  assert.deepEqual(readdirSync(TEMP_HOME), [], `nothing may be left in the temp home: ${readdirSync(TEMP_HOME).join(', ')}`);
});

test('a launcher whose executable cannot be spawned rolls back the worktree and cache it made', async () => {
  const rootsBefore = tempRoots();
  const worktreesBefore = gitWorktrees();
  const executable = process.execPath;
  // The launcher runs under this process's own executable, so a path that does not exist is a real spawn failure: ENOENT
  // on the `'error'` event, no `'exit'` and no `pid`. No `appRoot` is given, so a worktree and a cache directory exist by
  // the time it fails and both are the rollback's business.
  process.execPath = path.join(SCRATCH, 'no-such-node');
  try {
    await assert.rejects(
      LocalLauncher.start({ dataRoot: fixtures.dataRoot, mode: 'dev', hostedOrigin: 'off' }),
      /ENOENT/,
      'a launcher that could not be started must reject, never be reported as one that is still starting',
    );
  } finally {
    process.execPath = executable;
  }

  assert.deepEqual(processesMentioning(fixtures.dataRoot), [], 'no process may name the launcher data root');
  assert.deepEqual(gitWorktrees(), worktreesBefore, 'the worktree and its metadata entry must be removed');
  assert.deepEqual(tempRoots(), rootsBefore, 'the worktree scratch root and the Vite cache must be removed');
  assert.deepEqual(readdirSync(TEMP_HOME), [], 'nothing may be left in the temp home');
});
