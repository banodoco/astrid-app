import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { failure, fixture, observe, preparation, repo, terminalInterrupt } from './fixture.mjs';

const execute = promisify(execFile);
const installer = path.join(repo, 'public/install');
const margin = Number((await readFile(installer, 'utf8')).match(/PREFLIGHT_SAFETY_MARGIN_BYTES=([0-9]+)/)[1]);
const refusalMax = Number((await readFile(installer, 'utf8')).match(/REFUSAL_LOG_MAX_BYTES=([0-9]+)/)[1]);
const oneMiB = 1024 * 1024;

async function scenario(fn) {
  const context = await fixture();
  try { await fn(context); } finally { await context.cleanup(); }
}

const run = (context, args = [], env = {}) => context.run('/bin/sh', [installer, ...args], env);

async function df(file) {
  const { stdout } = await execute('df', ['-Pk', file]);
  return parseDf(stdout);
}

function parseDf(text) {
  const fields = text.trim().split('\n').at(-1).trim().split(/[ \t]+/);
  const percent = fields.findLastIndex((field) => /^\d+%$/.test(field));
  assert.ok(percent >= 4, text);
  return { mount: fields.slice(percent + 1).join(' '), free: Number(fields[percent - 1]) * 1024 };
}

async function tree(root) {
  const entries = [];
  async function walk(directory, prefix) {
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      entries.push(entry.isDirectory() ? `${relative}/` : relative);
      if (entry.isDirectory()) await walk(path.join(directory, entry.name), relative);
    }
  }
  await walk(root, '');
  return entries;
}

const fixtureFiles = ['source-manifest.json', 'calls.jsonl', 'fetched-url'];

function destinationPeaks(context) {
  return JSON.parse(context.serialize(context.manifest)).capacity.targets[context.target].destinations;
}

async function stagingDirectories(directory) {
  try {
    return (await readdir(directory)).filter((name) => name.startsWith('astrid-install.'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

// A second real volume when the machine has one; otherwise the test still
// exercises the grouping with a df that reports a distinct mount for one path.
async function secondVolume(context) {
  try {
    const shm = '/dev/shm';
    if ((await df(shm)).mount === (await df(os.tmpdir())).mount) return null;
    const directory = path.join(shm, `astrid-preflight-test-${process.pid}`);
    await mkdir(directory, { recursive: true });
    return { directory, real: true };
  } catch {
    return null;
  }
}

async function refuseWithVolume(context, { directory, mount, free }) {
  // The mount name is only synthesised when no second volume exists.
  if (mount) {
    const realDf = (await execute('sh', ['-c', 'command -v df'])).stdout.trim();
    await writeFile(path.join(context.root, 'bin', 'df'), `#!/bin/sh
if [ "$1" = "-Pk" ] && [ "$2" = "$MOCK_SECOND_VOLUME" ]; then
    printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n'
    printf 'fixture 1000 0 ${Math.floor(free / 1024)} 0%% ${mount}\\n'
    exit 0
fi
exec ${realDf} "$@"
`, { mode: 0o755 });
    context.env.MOCK_SECOND_VOLUME = directory;
  }
}

// The recorded environment of every mock child, one JSON object per line.
async function recordedEnvironment(record) {
  return (await readFile(record, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
}

// The manifest's peak for a destination is its measured peak plus its own margin.
function destinationPeak(context, name) {
  return context.peaks[name] + (context.peaks[name] > 0 ? 1024 : 0);
}

test('POSIX exports the single volume budget with the bytes the plan allows and the free space at preflight', () => scenario(async (context) => {
  const free = 2 * oneMiB * 1024;
  // The mount name carries a quote and a backslash, which the JSON must escape.
  const mount = '/single "v"\\olume';
  await writeFile(path.join(context.root, 'bin', 'df'), `#!/bin/sh
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n'
printf 'fixture 1000 0 %s 0%% %s\\n' '${free / 1024}' '${mount}'
`, { mode: 0o755 });
  const record = path.join(context.root, 'recorded-env.jsonl');
  const result = await run(context, [], { MOCK_RECORD_ENV: record });
  assert.equal(result.code, 0, result.stderr);
  const records = await recordedEnvironment(record);
  assert.ok(records.length >= 2, `only ${records.length} mock children recorded`);
  const expected = [{
    mount,
    bytes: ['program', 'python', 'packs', 'uv_cache', 'npm_cache', 'browser_cache', 'temp']
      .reduce((total, name) => total + destinationPeak(context, name), margin),
    free_at_start: free,
  }];
  // Every child after the export sees the same compact JSON array.
  for (const recorded of records) {
    assert.equal(recorded.ASTRID_INSTALL_VOLUME_BUDGETS, JSON.stringify(expected));
  }
  const parsed = JSON.parse(records.at(-1).ASTRID_INSTALL_VOLUME_BUDGETS);
  assert.ok(Array.isArray(parsed), 'one volume is still an array');
  assert.deepEqual(parsed, expected);
}));

test('POSIX exports one entry per target volume and the stage volume', () => scenario(async (context) => {
  const second = path.join(context.root, 'second volume root');
  await mkdir(second, { recursive: true });
  const dataFree = 3 * oneMiB * 1024;
  const tempFree = 1 * oneMiB * 1024;
  const realDf = (await execute('sh', ['-c', 'command -v df'])).stdout.trim();
  await writeFile(path.join(context.root, 'bin', 'df'), `#!/bin/sh
if [ "$1" = "-Pk" ]; then
    case "$2" in
        "$MOCK_SECOND_VOLUME"|"$MOCK_SECOND_VOLUME"/*)
            printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n'
            printf 'fixture 1000 0 ${tempFree / 1024} 0%% /second-volume\\n'
            exit 0
            ;;
    esac
    printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n'
    printf 'fixture 1000 0 ${dataFree / 1024} 0%% /data-volume\\n'
    exit 0
fi
exec ${realDf} "$@"
`, { mode: 0o755 });
  const record = path.join(context.root, 'recorded-env.jsonl');
  const result = await run(context, [], { TMPDIR: second, MOCK_SECOND_VOLUME: second, MOCK_RECORD_ENV: record });
  assert.equal(result.code, 0, result.stderr);
  const records = await recordedEnvironment(record);
  assert.ok(records.length >= 2, `only ${records.length} mock children recorded`);
  const expected = [
    {
      mount: '/data-volume',
      bytes: ['program', 'python', 'packs'].reduce((total, name) => total + destinationPeak(context, name), margin),
      free_at_start: dataFree,
    },
    {
      mount: '/second-volume',
      bytes: ['uv_cache', 'npm_cache', 'browser_cache', 'temp'].reduce((total, name) => total + destinationPeak(context, name), margin),
      free_at_start: tempFree,
    },
  ];
  for (const recorded of records) {
    assert.equal(recorded.ASTRID_INSTALL_VOLUME_BUDGETS, JSON.stringify(expected));
    // The stage/temp volume is the second entry: every child keeps its temporaries there.
    assert.ok(recorded.TMPDIR.startsWith(second), `TMPDIR is ${recorded.TMPDIR}`);
  }
  assert.deepEqual(JSON.parse(records.at(-1).ASTRID_INSTALL_VOLUME_BUDGETS), expected);
}));

test('POSIX preflight refuses a volume that is one unit short and names every volume need and available space', () => scenario(async (context) => {
  const second = await secondVolume(context);
  const directory = second?.directory ?? path.join(context.root, 'second volume root');
  if (!second) await mkdir(directory, { recursive: true });
  const free = second ? (await df(directory)).free : 1000 * 1024;
  // The temp volume is one unit short once the stated safety margin is included.
  // The manifest's own per-destination margin is part of the peak the installer reads.
  const overhead = destinationPeaks(context).temp.peak_bytes - context.peaks.temp;
  context.peaks.temp = free + 1 - margin - overhead;
  context.peaks.uv_cache = 0;
  context.peaks.npm_cache = 0;
  context.peaks.browser_cache = 0;
  await refuseWithVolume(context, second ? {} : { directory, mount: '/second-volume', free });
  const logDirectory = path.dirname(context.env.MOCK_LOG);
  const before = await tree(context.root);
  const result = await run(context, [], { TMPDIR: directory });
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /Astrid couldn't finish\. Your work is kept\./);
  assert.match(result.stderr, /This computer doesn't have enough free disk space to install Astrid:/);
  const lines = result.stderr.split('\n').filter((line) => /needs [0-9]+ bytes; [0-9]+ bytes available\./.test(line));
  assert.ok(lines.length >= 2, result.stderr);
  for (const line of lines) assert.match(line, /^  \S/, `a volume line is indented by exactly two spaces: ${JSON.stringify(line)}`);
  const mount = second ? (await df(directory)).mount : '/second-volume';
  const short = lines.find((line) => line.includes(mount));
  assert.ok(short, result.stderr);
  const [, need, available] = short.match(/needs ([0-9]+) bytes; ([0-9]+) bytes available\./);
  assert.equal(Number(need), Number(available) + 1, `one unit short: ${short}`);
  // Nothing outside staging was written: only the bounded refusal log is new.
  const logRelative = path.relative(context.root, context.env.MOCK_LOG);
  const additions = (await tree(context.root)).filter((entry) => !before.includes(entry));
  assert.deepEqual(additions.filter((entry) => entry !== logRelative && !logRelative.startsWith(entry) && !fixtureFiles.includes(entry)), [], additions.join(', '));
  assert.deepEqual(await stagingDirectories(directory), []);
  const log = await readFile(context.env.MOCK_LOG, 'utf8');
  assert.ok(Buffer.byteLength(log) <= refusalMax, `refusal log is ${Buffer.byteLength(log)} bytes`);
  assert.match(log, /doesn't have enough free disk space/);
  assert.equal((await context.calls()).filter((args) => args.includes('-m')).length, 0, 'the core never runs');
}));

test('POSIX preflight refuses when a target volume cannot be measured and never exports a partial budget array', () => scenario(async (context) => {
  const realDf = (await execute('sh', ['-c', 'command -v df'])).stdout.trim();
  const unmeasurable = context.env.XDG_DATA_HOME;
  // Every measurement reports whether the budget variable is already exported.
  const probe = path.join(context.root, 'df-env.jsonl');
  await writeFile(path.join(context.root, 'bin', 'df'), `#!/bin/sh
printf '%s\n' "\${ASTRID_INSTALL_VOLUME_BUDGETS-unset}" >> "$MOCK_DF_PROBE"
if [ "$1" = "-Pk" ] && [ "$2" = "$MOCK_UNMEASURABLE" ]; then exit 1; fi
exec ${realDf} "$@"
`, { mode: 0o755 });
  const temporary = path.join(context.root, 'unmeasurable-tmp');
  await mkdir(temporary);
  const result = await run(context, [], { MOCK_UNMEASURABLE: unmeasurable, TMPDIR: temporary, MOCK_DF_PROBE: probe });
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /It couldn't measure the free space on a volume it needs to write to/);
  assert.match(result.stderr, new RegExp(unmeasurable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal((await context.calls()).length, 0, 'nothing runs when a volume cannot be measured');
  assert.deepEqual(await readdir(temporary), [], 'no staging directory is created');
  // The refusal comes before the export: no measurement, and so no child, ever
  // sees a partial array.
  const measurements = (await readFile(probe, 'utf8')).trim().split('\n');
  assert.ok(measurements.length >= 3, `only ${measurements.length} measurements recorded`);
  assert.deepEqual([...new Set(measurements)], ['unset'], 'a partial array was exported');
}));

test('POSIX preflight refuses an unmeasured capacity record', () => scenario(async (context) => {
  const manifest = path.join(context.root, 'unmeasured.json');
  const unmeasured = { ...context.manifest, capacity: { schema_version: 1, revision: 'sha256:' + '0'.repeat(64), targets: { [context.target]: { status: 'unmeasured' } } } };
  await writeFile(manifest, JSON.stringify(unmeasured));
  const result = await run(context, ['--manifest', manifest]);
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /has not measured disk space for this platform yet/);
  assert.equal((await context.calls()).length, 0);
}));

test('POSIX preflight refuses a manifest without any capacity record', () => scenario(async (context) => {
  const manifest = path.join(context.root, 'no-capacity.json');
  await writeFile(manifest, JSON.stringify(context.manifest));
  const result = await run(context, ['--manifest', manifest]);
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /The install manifest has no capacity record for this platform/);
  assert.equal((await context.calls()).length, 0);
}));

test('POSIX confines downloads, caches and child-process temporaries to one staging directory', () => scenario(async (context) => {
  const temporary = path.join(context.root, 'confined-tmp');
  await mkdir(temporary);
  const record = path.join(os.tmpdir(), `astrid-env-${process.pid}.jsonl`);
  // Each sandbox command can reuse the same pid, so never append to an old run.
  await rm(record, { force: true });
  const release = path.join(context.root, 'release-stage');
  const before = await tree(context.root);
  const child = await context.start('/bin/sh', [installer], {
    TMPDIR: temporary, MOCK_STAGE_RELEASE: release, MOCK_RECORD_ENV: record, MOCK_STAGE_BYTES: '4096',
  });
  const output = observe(child);
  // Capture while the child is blocked, then assert only after it has exited, so
  // a failing assertion cannot leave a child behind.
  let staging = [];
  let recordText = '';
  let additions = [];
  let stagedBytes = 0;
  try {
    await output.until('Installing Astrid.');
    staging = (await stagingDirectories(temporary)).map((name) => path.join(temporary, name));
    recordText = await readFile(record, 'utf8');
    additions = (await tree(context.root)).filter((entry) => !before.includes(entry));
    stagedBytes = await stat(path.join(staging[0], 'mock-stage-bytes.bin')).then((info) => info.size).catch(() => 0);
  } finally { await writeFile(release, 'continue'); }
  const result = await output.result;
  assert.equal(result.code, 0, result.stderr);
  assert.equal(staging.length, 1, 'exactly one staging directory');
  assert.equal(stagedBytes, 4096, 'a child-process temporary lands inside staging');
  // Every mock child, not just the last one, sees every variable the installer
  // claims to redirect. Removing XDG_CACHE_HOME (or any other export) from
  // public/install fails here.
  const records = recordText.trim().split('\n').map((line) => JSON.parse(line));
  assert.ok(records.length >= 2, `only ${records.length} mock children recorded`);
  for (const recorded of records) {
    for (const name of ['TMPDIR', 'TMP', 'TEMP', 'UV_CACHE_DIR', 'PIP_CACHE_DIR', 'PYTHONPYCACHEPREFIX', 'npm_config_cache', 'XDG_CACHE_HOME']) {
      assert.ok(recorded[name]?.startsWith(staging[0]), `${name} is ${recorded[name]}`);
    }
  }
  // Scan the whole fixture, data/, cache/ and home/ included: no stray write
  // may land anywhere but staging, the admitted log or the bootstrap tree.
  const stagingPrefix = `${path.relative(context.root, staging[0])}/`;
  const bootstrapPrefix = path.relative(context.root, context.bootstrap);
  const logPrefix = path.relative(context.root, path.dirname(context.env.MOCK_LOG));
  const within = (entry, prefix) => {
    const name = entry.replace(/\/$/, '');
    return name === prefix || name.startsWith(`${prefix}/`) || `${prefix}/`.startsWith(`${name}/`);
  };
  const outside = additions.filter((entry) => !entry.startsWith(stagingPrefix)
    && !fixtureFiles.includes(entry)
    && !within(entry, bootstrapPrefix)
    && !within(entry, logPrefix));
  assert.deepEqual(outside, [], `files outside staging and the Astrid roots: ${outside.join(', ')}`);
  assert.deepEqual(additions.filter((entry) => entry.startsWith('cache/')), [], 'XDG cache is redirected to staging');
  assert.deepEqual(additions.filter((entry) => entry.startsWith('home/') && !within(entry, logPrefix)), [], 'home is untouched');
  assert.deepEqual(additions.filter((entry) => entry.startsWith('data/') && !within(entry, bootstrapPrefix)), [], 'data is untouched');
  assert.match(result.stdout, /Astrid is ready\./);
  assert.deepEqual(await stagingDirectories(temporary), [], 'staging is removed on success');
}))

test('POSIX removes staging after a failed install', () => scenario(async (context) => {
  const temporary = path.join(context.root, 'failed-tmp');
  await mkdir(temporary);
  const result = await run(context, [], { TMPDIR: temporary, MOCK_PYTHON_EXIT: '17' });
  assert.equal(result.code, 1);
  assert.deepEqual(await stagingDirectories(temporary), []);
  assert.match(result.stderr, /It couldn't prepare Python on this computer\./);
}));

test('POSIX removes staging after a terminal interrupt', () => scenario(async (context) => {
  const temporary = path.join(context.root, 'interrupted-tmp');
  await mkdir(temporary);
  const receipt = path.join(context.root, 'interrupted');
  const result = await context.run('python3', ['-c', terminalInterrupt, '/bin/sh', installer], {
    TMPDIR: temporary,
    MOCK_STAGE_RELEASE: path.join(context.root, 'never-release'),
    MOCK_INTERRUPTED: receipt,
  }, 120_000);
  assert.equal(result.code, 0, result.stderr);
  const terminal = JSON.parse(result.stdout);
  assert.equal(terminal.code, 19, terminal.output);
  assert.match(await readFile(receipt, 'utf8'), /KeyboardInterrupt reached installer/);
  assert.deepEqual(await stagingDirectories(temporary), []);
}));

test('POSIX stops when a write crosses a volume budget during the install', () => scenario(async (context) => {
  const temporary = path.join(context.root, 'budget-tmp');
  await mkdir(temporary);
  // The plan allows about 8 MiB plus the safety margin; a child then writes 32 MiB.
  context.peaks.temp = 8 * oneMiB;
  context.peaks.uv_cache = 0;
  context.peaks.npm_cache = 0;
  context.peaks.browser_cache = 0;
  const result = await run(context, [], { TMPDIR: temporary, MOCK_STAGE_BYTES: String(32 * oneMiB) });
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /The install used more disk space than planned on .*: the plan allowed [0-9]+ bytes and the install had used [0-9]+ bytes\./);
  assert.deepEqual(await stagingDirectories(temporary), [], 'the crossing is cleaned up');
  const log = await readFile(context.env.MOCK_LOG, 'utf8');
  assert.ok(Buffer.byteLength(log) <= refusalMax, `refusal log is ${Buffer.byteLength(log)} bytes`);
  assert.equal((await context.calls()).filter((args) => args.includes('-m')).length, 0, 'the core never runs');
}));

test('POSIX caps every download by the remaining budget', () => scenario(async (context) => {
  const arguments_ = path.join(os.tmpdir(), `astrid-curl-${process.pid}.jsonl`);
  const result = await run(context, [], { MOCK_CURL_ARGS: arguments_ });
  assert.equal(result.code, 0, result.stderr);
  const calls = (await readFile(arguments_, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
    .filter((call) => call.includes('--output'));
  assert.ok(calls.length >= 1, JSON.stringify(calls));
  const free = (await df(os.tmpdir())).free;
  for (const call of calls) {
    const cap = Number(call[call.indexOf('--max-filesize') + 1]);
    assert.ok(Number.isSafeInteger(cap) && cap > 0, JSON.stringify(call));
    assert.ok(cap <= free, `cap ${cap} exceeds the ${free} bytes available`);
  }
}));

test('POSIX uninstall succeeds on a full disk because it skips the free-space preflight', () => scenario(async (context) => {
  const temporary = path.join(context.root, 'full-tmp');
  await mkdir(temporary);
  // The fixture's df reports a volume with no free bytes at all.
  await refuseWithVolume(context, { directory: temporary, mount: '/full-disk', free: 0 });
  const record = path.join(context.root, 'recorded-env.jsonl');
  // A budget left behind by an earlier install must not reach an uninstall.
  const result = await run(context, ['--uninstall'], {
    TMPDIR: temporary, MOCK_REMOVE_BOOTSTRAP: '1', MOCK_RECORD_ENV: record,
    ASTRID_INSTALL_VOLUME_BUDGETS: '[{"mount":"/stale","bytes":1,"free_at_start":1}]',
  });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout.trim(), `${preparation}\nAstrid was uninstalled.`);
  assert.doesNotMatch(result.stderr, /doesn't have enough free disk space/);
  assert.doesNotMatch(result.stderr, /unbound variable|parameter not set/, 'an uninstall prints no shell error');
  assert.deepEqual(await stagingDirectories(temporary), [], 'staging is removed on success');
  const records = await recordedEnvironment(record);
  assert.ok(records.length >= 2, `only ${records.length} mock children recorded`);
  for (const recorded of records) assert.equal(recorded.ASTRID_INSTALL_VOLUME_BUDGETS, null, 'an uninstall never carries a budget');
}));

test('POSIX --update is still refused by a short volume, truthfully', () => scenario(async (context) => {
  const temporary = path.join(context.root, 'short-tmp');
  await mkdir(temporary);
  await refuseWithVolume(context, { directory: temporary, mount: '/short-disk', free: 0 });
  const result = await run(context, ['--update'], { TMPDIR: temporary });
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /Astrid couldn't finish\. Your work is kept\./);
  assert.match(result.stderr, /This computer doesn't have enough free disk space to install Astrid:/);
  assert.match(result.stderr, /\/short-disk needs [0-9]+ bytes; 0 bytes available\./);
  assert.deepEqual(await stagingDirectories(temporary), []);
  assert.equal((await context.calls()).filter((args) => args.includes('-m')).length, 0, 'the core never runs');
}));

for (const [signal, code] of [['SIGHUP', 129], ['SIGTERM', 143]]) {
  test(`POSIX exits ${code} on ${signal} and removes staging once the child finishes`, () => scenario(async (context) => {
    const temporary = path.join(context.root, `${signal.toLowerCase()}-tmp`);
    await mkdir(temporary);
    const release = path.join(context.root, `release-${signal}`);
    const child = await context.start('/bin/sh', [installer], { TMPDIR: temporary, MOCK_STAGE_RELEASE: release });
    const output = observe(child);
    try {
      await output.until('Installing Astrid.');
      assert.equal((await stagingDirectories(temporary)).length, 1, 'staging exists while the child runs');
      child.kill(signal);
    } finally { await writeFile(release, 'continue'); }
    const result = await output.result;
    assert.equal(result.code, code, result.stderr);
    assert.deepEqual(await stagingDirectories(temporary), [], 'staging is removed after the signal');
    assert.doesNotMatch(result.stderr, /Astrid couldn't finish/);
  }));
}

// Only wget exists on this machine: no curl, so the capped-download fallback runs.
async function wgetOnlyPath(context) {
  const directory = path.join(context.root, 'wget-only-bin');
  await mkdir(directory, { recursive: true });
  for (const folder of ['/bin', '/usr/bin']) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.name === 'curl' || entry.name === 'wget') continue;
      const target = path.join(folder, entry.name);
      try { await access(target, 1); } catch { continue; }
      await symlink(target, path.join(directory, entry.name)).catch(() => {});
    }
  }
  await writeFile(path.join(directory, 'wget'), await readFile(path.join(context.root, 'bin/wget')), { mode: 0o755 });
  return directory;
}

test('POSIX wget fallback checks Content-Length before a download and refuses what cannot fit', () => scenario(async (context) => {
  const arguments_ = path.join(context.root, 'wget-args.jsonl');
  const localManifest = path.join(context.root, 'local-wget-manifest.json');
  await writeFile(localManifest, context.serialize(context.manifest));
  const result = await context.run('/bin/sh', [installer, '--manifest', localManifest], {
    PATH: await wgetOnlyPath(context),
    MOCK_WGET_ARGS: arguments_,
    MOCK_WGET_SPIDER_LENGTH: String(64 * 1024 * 1024 * 1024),
    // A mismatching uv forces the bootstrap to download uv.sh through wget.
    MOCK_UV_VERSION: 'uv 0.0.1',
  });
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /Astrid couldn't finish\. Your work is kept\./);
  assert.match(result.stderr, /A download needs [0-9]+ bytes, but only [0-9]+ bytes remain in this install's disk budget\./);
  const calls = (await readFile(arguments_, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.ok(calls.some((call) => call.includes('--spider')), JSON.stringify(calls));
  const downloads = calls.filter((call) => call.includes('-O') && call[call.indexOf('-O') + 1] !== '-');
  assert.deepEqual(downloads, [], `no file download after the refusal: ${JSON.stringify(downloads)}`);
}));

test('PowerShell source measures every target volume after the admitted roots and bounds the refusal log', async () => {
  const script = await readFile(path.join(repo, 'public/install.ps1'), 'utf8');
  const scan = script.indexOf('for ($Index = 0; $Index -lt $InstallerArgs.Count; $Index++)');
  const inMemory = script.indexOf('Invoke-WebRequest -UseBasicParsing $ManifestUrl\n');
  const preflight = script.indexOf('try { Invoke-Preflight $ManifestText }');
  const download = script.indexOf('Invoke-WebRequest -UseBasicParsing $ManifestUrl -OutFile $Manifest');
  const pinRead = script.indexOf('Get-Content -Raw -Encoding UTF8 $Manifest | ConvertFrom-Json');
  assert.ok(scan >= 0 && inMemory > scan && preflight > inMemory && download > preflight && pinRead > download,
    'the manifest is read into memory, then measured, then written to a file and read as pins');
  // The organization-policy gate needs the admitted log directory first, so on
  // Windows the Astrid directories precede the measurement; a refusal removes them.
  assert.match(script, /foreach \(\$Directory in \$CreatedDirectories\) \{ Remove-Item -LiteralPath \$Directory -Recurse -Force -ErrorAction SilentlyContinue \}/g);
  assert.equal((script.match(/foreach \(\$Directory in \$CreatedDirectories\) \{ Remove-Item/g) || []).length, 2);
  assert.match(script, /\[IO\.DriveInfo\]/);
  assert.match(script, /function Get-VolumeUsed/);
  assert.match(script, /\$Budget = \[int64\]\$script:Budgets\[\$Root\]\.Need \+ \[int64\]\$PreflightSafetyMarginBytes/);
  assert.match(script, /if \(\[int64\]\$Used -gt \$Budget\)/);
  assert.match(script, /\$RefusalLogMaxBytes = 4096/);
  assert.match(script, /\$PreflightSafetyMarginBytes = 16777216/);
  assert.match(script, /\$env:TEMP = \$Staging/);
  assert.match(script, /\$env:TMP = \$Staging/);
  assert.match(script, /\$env:UV_CACHE_DIR = Join-Path \$Staging/);
  assert.match(script, /Remove-Item -Recurse -Force -ErrorAction SilentlyContinue \$Temp/);
});

// PowerShell reads "$Name:" in a double-quoted string as a scope-qualified variable
// reference (like $env:PATH) and refuses to parse the script when ':' is not followed
// by a valid name. Only ${Name}: delimits it. Hosted PowerShell caught this once; this
// guard catches it on a machine that has no pwsh.
test('PowerShell double-quoted strings never put a colon directly after a bare variable name', async () => {
  const script = await readFile(path.join(repo, 'public/install.ps1'), 'utf8');
  const scoped = new Set(['env', 'script', 'global', 'local', 'private', 'using', 'variable', 'function', 'alias']);
  const offenders = [];
  script.split('\n').forEach((line, index) => {
    for (const quoted of line.matchAll(/"((?:[^"`]|`.)*)"/g)) {
      for (const match of quoted[1].matchAll(/\$([A-Za-z_][A-Za-z0-9_]*):(?![A-Za-z_{$])/g)) {
        if (!scoped.has(match[1].toLowerCase())) offenders.push(`install.ps1:${index + 1}: $${match[1]}:`);
      }
    }
  });
  assert.deepEqual(offenders, [], 'write ${Name}: when a colon follows a variable in a double-quoted string');
});
