import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { failure, fixture, observe, repo, terminalInterrupt } from './fixture.mjs';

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

const fixtureRoots = ['bin/', 'home/', 'data/', 'state/', 'cache/', 'config/'];
const fixtureFiles = ['source-manifest.json', 'calls.jsonl', 'fetched-url'];

function destinationPeaks(context) {
  return JSON.parse(context.serialize(context.manifest)).capacity.targets[context.target].destinations;
}

async function assertNothingOutsideStaging(context, stagingPrefix, allowed = []) {
  const outside = (await tree(context.root)).filter((entry) =>
    !fixtureRoots.some((root) => entry.startsWith(root))
    && !fixtureFiles.includes(entry)
    && !(stagingPrefix && entry.startsWith(stagingPrefix))
    && !allowed.some((prefix) => entry.startsWith(prefix)));
  assert.deepEqual(outside, [], `files outside staging and the Astrid roots: ${outside.join(', ')}`);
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

test('POSIX preflight refuses when a target volume cannot be measured', () => scenario(async (context) => {
  const realDf = (await execute('sh', ['-c', 'command -v df'])).stdout.trim();
  const unmeasurable = context.env.XDG_DATA_HOME;
  await writeFile(path.join(context.root, 'bin', 'df'), `#!/bin/sh
if [ "$1" = "-Pk" ] && [ "$2" = "$MOCK_UNMEASURABLE" ]; then exit 1; fi
exec ${realDf} "$@"
`, { mode: 0o755 });
  const temporary = path.join(context.root, 'unmeasurable-tmp');
  await mkdir(temporary);
  const result = await run(context, [], { MOCK_UNMEASURABLE: unmeasurable, TMPDIR: temporary });
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /It couldn't measure the free space on a volume it needs to write to/);
  assert.match(result.stderr, new RegExp(unmeasurable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal((await context.calls()).length, 0, 'nothing runs when a volume cannot be measured');
  assert.deepEqual(await readdir(temporary), [], 'no staging directory is created');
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
  const record = path.join(os.tmpdir(), `astrid-env-${process.pid}.json`);
  const release = path.join(context.root, 'release-stage');
  const child = await context.start('/bin/sh', [installer], {
    TMPDIR: temporary, MOCK_STAGE_RELEASE: release, MOCK_RECORD_ENV: record, MOCK_STAGE_BYTES: '4096',
  });
  const output = observe(child);
  try {
    await output.until('Installing Astrid.');
    const staging = (await stagingDirectories(temporary)).map((name) => path.join(temporary, name));
    assert.equal(staging.length, 1, 'exactly one staging directory');
    assert.equal(await stat(path.join(staging[0], 'mock-stage-bytes.bin')).then((info) => info.size).catch(() => 0), 4096,
      'a child-process temporary lands inside staging');
    const recorded = JSON.parse(await readFile(record, 'utf8'));
    for (const name of ['TMPDIR', 'TMP', 'TEMP', 'UV_CACHE_DIR', 'PIP_CACHE_DIR', 'PYTHONPYCACHEPREFIX', 'npm_config_cache']) {
      assert.ok(recorded[name]?.startsWith(staging[0]), `${name} is ${recorded[name]}`);
    }
    await assertNothingOutsideStaging(context, `${path.relative(context.root, staging[0])}/`, [`${path.relative(context.root, temporary)}/`]);
  } finally { await writeFile(release, 'continue'); }
  const result = await output.result;
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Astrid is ready\./);
  assert.deepEqual(await stagingDirectories(temporary), [], 'staging is removed on success');
}));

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
