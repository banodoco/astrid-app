/**
 * Plan 87 card 87-03, "Small parity smoke before any heavy run". Proof only.
 *
 * This test is the whole change. Nothing in the product is touched, no workflow
 * file is added — the App-broker token has no `workflows` write — and nothing is
 * pushed to the Plan 87 branch. It reproduces, step for step, the isolated hosted
 * job `film-shaped-23` (release-19-lead ruling R19-FIXES-8703-NO-WORKFLOW-VENUE,
 * banodoco/astrid-dev#4423) on a standard hosted ubuntu-24.04 CPU runner ($0,
 * public repository) through the App's existing `Focused proof` workflow:
 *
 *   python3 <astrid-dev>/plans/87-render-works/evidence/r16/render_parity.py \
 *     --app <app> --variant film-shaped --clips 23 --content-extent \
 *     --times 1,3,5,10,17,30,100,190
 *
 * Inputs, all pinned in this file:
*   * App under test: the Plan 87 product head, branch release/18/plan-87,
*     c763e9404346b71cce6efdfc1ed8654da7703944, plus this lane's preview
*     witness change on branch fix/87-03-preview-media-classification
*     (commit f742b2d6, whose parent is the classification repair 1f50c576c
*     on the same branch): the DOM-visibility exclusion is reverted, so the
*     witness again reads every canvas/video/img node under the composition and
*     reports the hidden-ancestor count as `non_picture_mounts`, diagnostic
*     only — it never removes a node from `media`. It is checked out explicitly
*     because the parity driver needs 87-02/87-02a/87-02b (the independently
 *     verified source-frame witness) which only that line carries. Its manifest
 *     pins the Agent and Runtime below; assert the motion source rather than
 *     trusting a moving branch.
 *   * Motion source: the App manifest's own pin
 *     (banodoco/poms_packs 81dcf0b4, pack-tree-v1 be6abd1f...), delivered by the
 *     isolated installer as a release default. Never a local-folder `packs add`:
 *     the pinned Agent treats a local source without commit provenance as
 *     unpinned and the release-pin check refuses it. The default is verified
 *     read-only (installed tree, PIN, group admission and build provenance) and
 *     the smoke stops before rendering if it is absent or mismatched.
 *   * Renderer environment: the App head's own Plan 87 focused proof resolves
 *     ASTRID_REMOTION_PROJECT_DIR and ASTRID_NODE_EXECUTABLE from the selected
 *     install's version.json and exports them before it renders. The card's
 *     authored workflow omitted that hand-off, so its fixture stops at the
 *     pinned Agent's renderer compiler with "does not declare esbuild"; the
 *     hand-off below is that same provenance-checked resolution.
 *   * Proof implementation: astrid-dev render_parity.py, bound by sha256 below.
 *
 * Ordered steps. Every product checkout happens before the isolated stack
 * starts (the App plan head in step 2, astrid-dev in step 4), and the stack is
 * then restarted through the launcher the parity driver exports before it
 * renders, so the owner's captured startup identity and the render CLI's
 * requested identity are the same value.
 *
 * Two values still have to agree beyond the launcher path: the identity the
 * live owner publishes and the identity the render command captures for
 * itself. Runtime captures the latter from the caller's environment first and
 * only falls back to the source checkouts when the caller carries no installer
 * stamp, while astrid-dev render_parity.py drops every ASTRID_RUNTIME_* the
 * caller exported and re-adds its own four. So step 7b exports the selected
 * install's own declared environment (version.json `env`, including
 * ASTRID_INSTALL_RELEASE / ASTRID_INSTALL_MANAGED_BY /
 * ASTRID_HOST_EXECUTION_PROFILE and ASTRID_SOURCE_PROVENANCE_ROOT) for both
 * the restarted owner and the render command, instead of letting the render
 * fall through to the checkout branch and be refused as an older Astrid.
 * Nothing here changes a pinned input, the variant, the clip count, the disk
 * floor or the pass/fail criterion, and nothing here weakens the gate: the
 * refusal still happens when the two values differ, and both are now recorded.
 *
 * The `Focused proof` runner writes one JUnit report and prints no test output,
 * so every step states its verdict in an assertion message and the smoke rows
 * are additionally written to REPORT_DIR/p87-03-evidence.xml for the artifact.
 *
 * A non-zero render is the one step whose reason lives in a child process, so
 * the failure branch copies the render command's own captured streams, a
 * recursive listing of its SAVE_LOOP_ROOT/render-parity-* scratch directory and
 * the tail of any *.log inside it to REPORT_DIR/p87-03-render-failure.txt (and
 * its .xml twin, which the artifact's *.xml glob picks up) and into the
 * assertion message. Nothing else about the smoke changes.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const RUNNER_TEMP = process.env.RUNNER_TEMP || os.tmpdir();
const SCRATCH = path.join(RUNNER_TEMP, 'p87-03-sl1');
const STACK_LOG = path.join(RUNNER_TEMP, 'p87-03-stack.log');
const RESULT_JSON = path.join(RUNNER_TEMP, 'p87-03-result.json');
const PACK_VERIFY_JSON = path.join(RUNNER_TEMP, 'p87-03-pack-verify.json');
const DEFAULTS_REPAIR_JSON = path.join(RUNNER_TEMP, 'p87-03-defaults-needs-repair.json');
const RESULTS_JSONL = path.join(SCRATCH, 'results.jsonl');
const VERSIONS_JSON = path.join(SCRATCH, 'versions.json');
const RESTART_LOG = path.join(RUNNER_TEMP, 'p87-03-runtime-restart.log');

// The two operands the Runtime's identity gate compares are written out even
// when they agree, so a refused render names which side differed.
const OWNER_HEALTH_JSON = path.join(RUNNER_TEMP, 'p87-03-owner-health.json');
const IDENTITY_OPERANDS_JSON = path.join(RUNNER_TEMP, 'p87-03-identity-operands.json');

// A failed render is invisible on the hosted runner (it prints no test output
// and discards RUNNER_TEMP), so the failure branch below copies the render
// command's own streams out to the artifact directory.
const RENDER_FAILURE_TXT = 'p87-03-render-failure.txt';
const RENDER_FAILURE_XML = 'p87-03-render-failure.xml';

// The card's pinned inputs, verbatim from the authored workflow.
const APP_REPO = 'https://github.com/banodoco/astrid-app';
// The App plan product head (release/18/plan-87 @ c763e940) plus this card's preview witness
// change on `fix/87-03-preview-media-classification`: the DOM-visibility exclusion is reverted, so
// the witness reads every canvas/video/img node under the composition and reports the count of
// nodes under a hidden ancestor as `non_picture_mounts` — diagnostic only, no node is excluded.
const APP_UNDER_TEST = 'f742b2d6eac2c978ef57ca82df8f3c0ab050473c';
const ASTRID_DEV_REPO = 'https://github.com/banodoco/astrid-dev';
const ASTRID_DEV_REF = 'e705a0d7c97fbc3dbd1f9f22a96879a2a396fc3e';
const RENDER_PARITY_PATH = 'plans/87-render-works/evidence/r16/render_parity.py';
const RENDER_PARITY_SHA256 = 'ab4f1b2ab1d194fbd15388dfe3e24c2eacb51bce494e686c737822d4598da4ec';
const MOTION_REPO = 'https://github.com/banodoco/poms_packs';
const MOTION_COMMIT = '81dcf0b499217532140b3392b723b28575e6f7af';
const MOTION_DIGEST = 'be6abd1feb9759eca56364c6a2ccded470977aaf965a8e208cdd4f1bedcf77cf';
const RGB_BOUND = 3;
const TIMES = '1,3,5,10,17,30,100,190';
const TOOLCHAINS = ['/usr/local/lib/android', '/opt/ghc', '/usr/share/dotnet', '/usr/local/share/boost'];

// State shared by the ordered steps below.
let appDir;
let astridDevDir;
let renderParity;
let stackProcess;
let stackRoot;
let stackHome;
let stackEnv;
let editorPort;
let stackPython;
let stackVersion;
let runtimeIdentity;
let rendererEnv;
let installedEnv;

function run(command, args = [], options = {}) {
  const result = spawnSync(command, args, {encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...options});
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited ${result.status}\n--- stdout ---\n${result.stdout ?? ''}\n--- stderr ---\n${result.stderr ?? ''}`);
  }
  return result.stdout ?? '';
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

// A clean, shallow checkout of one pinned commit, exactly as actions/checkout
// resolves a full SHA: fetch just that commit, detach, then read it back.
function checkout(repository, ref, destination) {
  mkdirSync(destination, {recursive: true});
  run('git', ['init', '--quiet', destination]);
  run('git', ['-C', destination, 'remote', 'add', 'origin', repository]);
  run('git', ['-C', destination, 'fetch', '--no-tags', '--depth=1', 'origin', ref], {timeout: 900_000});
  run('git', ['-C', destination, 'checkout', '--quiet', '--detach', 'FETCH_HEAD']);
  return run('git', ['-C', destination, 'rev-parse', 'HEAD']).trim();
}

function freeKiB(target) {
  const rows = run('df', ['-Pk', target]).trimEnd().split('\n');
  return Number(rows[1].split(/\s+/)[3]);
}

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => (
    {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'}[character]));
}

function record(body) {
  const reportDir = process.env.REPORT_DIR;
  if (reportDir) {
    mkdirSync(reportDir, {recursive: true});
    writeFileSync(path.join(reportDir, 'p87-03-evidence.xml'),
      `<?xml version="1.0" encoding="utf-8"?>\n<testsuite name="p87-03-isolated-smoke-evidence">\n  <system-out>${escapeXml(body)}</system-out>\n</testsuite>\n`);
  }
  return body;
}

test('records the runner image and frees runner disk for the isolated stack', () => {
  console.log(`ImageOS=${process.env.ImageOS ?? ''} ImageVersion=${process.env.ImageVersion ?? ''}`);
  console.log(run('uname', ['-a']).trimEnd());
  console.log(readFileSync('/etc/os-release', 'utf8').trimEnd());
  console.log(run('df', ['-h', '/']).trimEnd());

  for (const toolchain of TOOLCHAINS) {
    // Hosted images carry toolchains this smoke does not use; the isolated stack
    // installs its own Runtime, Remotion tree and browsers and needs the 15 GiB
    // floor in scripts/save-loop/start-isolated-linux.sh.
    const removed = spawnSync('sudo', ['rm', '-rf', toolchain], {encoding: 'utf8'});
    console.log(`free: sudo rm -rf ${toolchain} -> ${removed.status === 0 ? 'ok' : 'tolerated'}`);
  }

  console.log(run('df', ['-h', '/']).trimEnd());
});

test('checks out the App plan product head and asserts its manifest pins', () => {
  appDir = path.join(RUNNER_TEMP, 'p87-03-app');
  const head = checkout(APP_REPO, APP_UNDER_TEST, appDir);
  assert.equal(head, APP_UNDER_TEST, `App checkout is not the pinned product head: ${head}`);

  const manifest = JSON.parse(readFileSync(path.join(appDir, 'public/install-manifest.json'), 'utf8'));
  for (const [name, sha] of [['agent', manifest.agent?.sha], ['runtime', manifest.runtime?.sha]]) {
    assert.match(sha ?? '', /^[0-9a-f]{40}$/, `App manifest ${name} pin is not a full SHA: ${sha}`);
  }

  const motion = manifest.packs?.astrid_motion;
  assert.ok(motion, 'App manifest declares no packs.astrid_motion release default');
  assert.equal(motion.repo, MOTION_REPO,
    `App manifest motion repo is not the card's pin: ${JSON.stringify(motion)}`);
  assert.equal(motion.commit, MOTION_COMMIT,
    `App manifest motion commit is not the card's pin: ${JSON.stringify(motion)}`);
  assert.equal(motion.digest_rule, 'pack-tree-v1',
    `App manifest motion digest rule is not pack-tree-v1: ${JSON.stringify(motion)}`);
  assert.equal(motion.digest, MOTION_DIGEST,
    `App manifest motion digest is not the card's pin: ${JSON.stringify(motion)}`);
  console.log(`packs.astrid_motion = ${JSON.stringify(motion)}`);

  const runtimeLock = JSON.parse(readFileSync(path.join(appDir, 'runtime.lock.json'), 'utf8'));
  assert.match(runtimeLock.source_commit ?? '', /^[0-9a-f]{40}$/,
    `runtime.lock.json has no full source_commit: ${runtimeLock.source_commit}`);

  // The parity driver requires this witness; name its absence here rather than
  // after an expensive render.
  const builder = readFileSync(path.join(appDir, 'scripts/save-loop/build-fixture.mjs'), 'utf8');
  assert.ok(builder.includes('source_frame_witness'),
    'App head has no 87-02b source_frame_witness in scripts/save-loop/build-fixture.mjs');
  assert.ok(builder.includes('non_media_clips'),
    'App head has no 87-02b non_media_clips in scripts/save-loop/build-fixture.mjs');
  console.log(`fixture witness present; app=${head} runtime.lock.json source_commit=${runtimeLock.source_commit}`);
});

test('enforces the isolated-runner disk floor', () => {
  assert.ok(process.env.RUNNER_TEMP, 'RUNNER_TEMP is not set; the disk floor has no filesystem to check');
  const availableKiB = freeKiB(RUNNER_TEMP);
  console.log(`free on ${RUNNER_TEMP}: ${Math.floor(availableKiB / 1024)} MiB`);
  assert.ok(availableKiB >= 16 * 1024 * 1024,
    `Hosted runner has ${Math.floor(availableKiB / 1024)} MiB free on ${RUNNER_TEMP}; the isolated stack needs 15 GiB plus install headroom (df -Pk says ${availableKiB} KiB)`);
});

test('binds the proof implementation by content', () => {
  astridDevDir = path.join(SCRATCH, 'astrid-dev');
  const head = checkout(ASTRID_DEV_REPO, ASTRID_DEV_REF, astridDevDir);
  assert.equal(head, ASTRID_DEV_REF, `astrid-dev checkout is not the pinned proof implementation: ${head}`);

  renderParity = path.join(astridDevDir, RENDER_PARITY_PATH);
  const digest = createHash('sha256').update(readFileSync(renderParity)).digest('hex');
  assert.equal(digest, RENDER_PARITY_SHA256,
    `render_parity.py sha256 is ${digest}, not the pinned ${RENDER_PARITY_SHA256}`);
  run('python3', [renderParity, '--help'], {stdio: ['ignore', 'ignore', 'ignore']});
  console.log(`render_parity.py sha256=${digest} lines=${run('wc', ['-l', renderParity]).trim()}`);
});

test('starts the isolated stack and records its versions', async () => {
  assert.ok(appDir, 'the App checkout is missing; step 2 did not finish');
  mkdirSync(SCRATCH, {recursive: true});
  stackRoot = path.join(SCRATCH, 'stack');

  const descriptor = openSync(STACK_LOG, 'w');
  stackProcess = spawn(path.join(appDir, 'scripts/save-loop/start-isolated-linux.sh'), [], {
    cwd: appDir,
    env: {...process.env, SL1_SCRATCH: SCRATCH},
    stdio: ['ignore', descriptor, descriptor],
  });
  await new Promise((resolve, reject) => {
    stackProcess.once('spawn', resolve);
    stackProcess.once('error', reject);
  });
  closeSync(descriptor);

  const infoPath = path.join(stackRoot, 'stack-info.txt');
  let ready = false;
  const deadline = Date.now() + 900_000;
  while (Date.now() < deadline) {
    if (stackProcess.exitCode !== null || stackProcess.signalCode !== null) {
      console.log(readFileSync(STACK_LOG, 'utf8'));
      throw new Error(`isolated stack wrapper exited early (code=${stackProcess.exitCode} signal=${stackProcess.signalCode})`);
    }
    if (existsSync(infoPath) && statSync(infoPath).size > 0) {
      const candidate = /^EDITOR_PORT=(.*)$/m.exec(readFileSync(infoPath, 'utf8'))?.[1];
      if (candidate && spawnSync('curl', ['--silent', '--fail',
        `http://127.0.0.1:${candidate}/api/runtime/v1/health`], {stdio: 'ignore'}).status === 0) {
        ready = true;
        break;
      }
    }
    await sleep(2000);
  }
  if (!ready) {
    console.log(readFileSync(STACK_LOG, 'utf8'));
    throw new Error(`isolated stack did not become ready within 900 s; see ${STACK_LOG}`);
  }

  const stackInfo = readFileSync(infoPath, 'utf8');
  console.log(stackInfo.trimEnd());
  console.log(run('df', ['-h', SCRATCH]).trimEnd());

  const rows = Object.fromEntries(stackInfo.split('\n').filter((line) => line.includes('='))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
  editorPort = rows.EDITOR_PORT;
  stackHome = path.join(stackRoot, 'home');
  stackEnv = {
    HOME: stackHome,
    XDG_DATA_HOME: path.join(stackHome, '.local/share'),
    XDG_STATE_HOME: path.join(stackHome, '.local/state'),
    XDG_CACHE_HOME: path.join(stackHome, '.cache'),
    XDG_CONFIG_HOME: path.join(stackHome, '.config'),
  };

  const version = readFileSync(path.join(stackRoot, 'program/current'), 'utf8').trim();
  stackPython = path.join(stackRoot, 'program/versions', version, 'py/bin/python');
  stackVersion = version;
  assert.ok(existsSync(stackPython), `the isolated stack installed no Python at ${stackPython}`);
  assert.equal(rows.APP_SHA, APP_UNDER_TEST,
    `the isolated stack built ${rows.APP_SHA}, not the App under test ${APP_UNDER_TEST}`);
  assert.match(rows.AGENT_SHA ?? '', /^[0-9a-f]{40}$/, `the isolated stack reported no Agent pin: ${rows.AGENT_SHA}`);
  assert.match(rows.EDITOR_PORT ?? '', /^[0-9]+$/, `the isolated stack reported no editor port: ${rows.EDITOR_PORT}`);

  writeFileSync(VERSIONS_JSON, `${JSON.stringify({
    app: rows.APP_SHA, agent: rows.AGENT_SHA, runtime: rows.RUNTIME_SHA,
    editor_port: rows.EDITOR_PORT, project_id: rows.PROJECT_ID, timeline_id: rows.TIMELINE_ID,
  }, null, 2)}\n`);
  console.log(readFileSync(VERSIONS_JSON, 'utf8').trimEnd());
});

test('verifies the release-default motion pack read-only', () => {
  assert.ok(stackEnv && editorPort && stackPython, 'the isolated stack is not running; step 5 did not finish');
  const pack = path.join(stackHome, 'Astrid/packs/astrid_motion');
  if (!existsSync(pack)) {
    console.log(spawnSync('ls', ['-la', path.join(stackHome, 'Astrid/packs')], {encoding: 'utf8'}).stdout ?? '');
    throw new Error(`STOP: the isolated installer installed no astrid_motion release default at ${pack}`);
  }

  const environment = {...process.env, ...stackEnv, PACK: pack,
    APP_MANIFEST: path.join(appDir, 'public/install-manifest.json')};
  const verify = run(stackPython,
    ['-X', 'utf8', '-I', '-c',
      "import json,os;from pathlib import Path;from astrid.core.pack.release_manifest import verify_release_default;from astrid.core.pack.identity import pack_digest,read_pin;m=json.loads(Path(os.environ['APP_MANIFEST']).read_text());pin=m['packs']['astrid_motion'];p=Path(os.environ['PACK']);rec=verify_release_default(p,pin);print(json.dumps({'pack_id':'astrid_motion','pack_path':str(p),'declared_pin':pin,'installed_pin':read_pin(p/'PIN'),'tree_digest':pack_digest(p),'admitted_record':rec},sort_keys=True))"],
    {env: environment});
  writeFileSync(PACK_VERIFY_JSON, verify);
  console.log(verify.trimEnd());

  const repair = run(stackPython,
    ['-X', 'utf8', '-I', '-m', 'astrid.installer.default_packs', 'needs-repair'],
    {env: {...process.env, ...stackEnv}});
  writeFileSync(DEFAULTS_REPAIR_JSON, repair);
  console.log(repair.trimEnd());

  const installed = JSON.parse(readFileSync(PACK_VERIFY_JSON, 'utf8'));
  const defaults = JSON.parse(readFileSync(DEFAULTS_REPAIR_JSON, 'utf8'));
  assert.equal(installed.tree_digest, MOTION_DIGEST,
    `installed motion tree digest is ${installed.tree_digest}, not the App manifest pin ${MOTION_DIGEST}`);
  assert.equal(installed.installed_pin?.digest, MOTION_DIGEST,
    `installed motion PIN digest is ${installed.installed_pin?.digest}, not the App manifest pin ${MOTION_DIGEST}`);
  assert.equal(installed.installed_pin?.commit, MOTION_COMMIT,
    `installed motion PIN commit is ${installed.installed_pin?.commit}, not the App manifest pin ${MOTION_COMMIT}`);
  assert.equal(installed.installed_pin?.origin, 'default',
    `installed motion PIN origin is ${installed.installed_pin?.origin}, not the installer's release default`);
  assert.equal(defaults.needed, false,
    `installed release defaults do not match their pins: ${JSON.stringify(defaults)}`);
  console.log('release-default motion pack verified: tree, PIN, admission and build provenance');
});

test('resolves the installed renderer environment for the fixture', () => {
  assert.ok(stackPython && stackVersion, 'the isolated stack is not running; step 5 did not finish');
  const program = `
import json, os, subprocess, sys
from pathlib import Path
from astrid.core.element.project_packs import _renderer_compiler

version = Path(sys.argv[1]).resolve(strict=True)
record = json.loads((version / 'version.json').read_text())
if Path(record['root']).resolve(strict=True) != version:
    raise RuntimeError('version record root mismatch')
names = ('ASTRID_REMOTION_PROJECT_DIR', 'ASTRID_NODE_EXECUTABLE')
paths = {name: Path(record['env'][name]).resolve(strict=True) for name in names}
if any(not path.is_relative_to(version) for path in paths.values()):
    raise RuntimeError('renderer path is outside the selected install')
project, node = (paths[name] for name in names)
package = json.loads((project / 'package.json').read_text())
lock = json.loads((project / 'package-lock.json').read_text())
pin = package['dependencies']['esbuild']
if (pin != '0.27.7' or lock['packages']['']['dependencies']['esbuild'] != pin
        or lock['packages']['node_modules/esbuild']['version'] != pin):
    raise RuntimeError('Remotion esbuild pin or lock mismatch')
os.environ.update({name: str(paths[name]) for name in names})
admitted_node, api = _renderer_compiler()
if admitted_node.resolve(strict=True) != node or not api.resolve(strict=True).is_relative_to(version):
    raise RuntimeError('renderer compiler escaped the selected install')
node_version = subprocess.check_output([str(node), '--version'], text=True).strip()
print(json.dumps({'remotion_project': str(project), 'node': str(node), 'node_version': node_version,
                  'esbuild_api': str(api), 'esbuild_version': pin}, sort_keys=True))
`;
  const resolution = JSON.parse(run(stackPython,
    ['-X', 'utf8', '-I', '-c', program, path.join(stackRoot, 'program/versions', stackVersion)],
    {env: {...process.env, ...stackEnv}}));
  console.log(JSON.stringify(resolution, null, 2));

  // The App's own Plan 87 focused proof hands these two paths to every process
  // that admits a project element; the card's authored workflow omitted the
  // hand-off, so the fixture cannot reach the renderer without it.
  rendererEnv = {
    ASTRID_REMOTION_PROJECT_DIR: resolution.remotion_project,
    ASTRID_NODE_EXECUTABLE: resolution.node,
  };
  for (const [name, value] of Object.entries(rendererEnv)) {
    assert.ok(path.isAbsolute(value) && existsSync(value), `${name} is not an absolute installed path: ${value}`);
  }
});

test('exports the selected install identity the render command is judged by', () => {
  assert.ok(stackRoot && stackVersion, 'the isolated stack is not running; step 5 did not finish');
  const versionRoot = path.join(stackRoot, 'program/versions', stackVersion);
  const record = JSON.parse(readFileSync(path.join(versionRoot, 'version.json'), 'utf8'));
  const env = record.env ?? {};

  // The installed version record is where the selected install declares its own
  // identity; Runtime's capture_startup_identity reads exactly these names from
  // the caller's environment and only inspects the source checkouts when they
  // are absent, which is what a bare runner environment leaves it to do.
  for (const name of ['ASTRID_INSTALL_RELEASE', 'ASTRID_INSTALL_MANAGED_BY', 'ASTRID_HOST_EXECUTION_PROFILE']) {
    assert.equal(typeof env[name], 'string', `the installed version record declares no ${name}: ${JSON.stringify(env[name])}`);
  }
  assert.match(env.ASTRID_INSTALL_RELEASE, /^\d+$/,
    `ASTRID_INSTALL_RELEASE is not a decimal release: ${env.ASTRID_INSTALL_RELEASE}`);
  assert.equal(Number(env.ASTRID_INSTALL_RELEASE), record.identity?.release,
    `installed release ${env.ASTRID_INSTALL_RELEASE} is not the version record identity ${JSON.stringify(record.identity)}`);
  assert.equal(env.ASTRID_INSTALL_MANAGED_BY, record.identity?.managed_by ?? '',
    `ASTRID_INSTALL_MANAGED_BY ${env.ASTRID_INSTALL_MANAGED_BY} is not the version record identity ${JSON.stringify(record.identity)}`);
  assert.equal(env.ASTRID_HOST_EXECUTION_PROFILE, 'installed',
    `ASTRID_HOST_EXECUTION_PROFILE is ${env.ASTRID_HOST_EXECUTION_PROFILE}, not the installed profile`);
  assert.equal(env.ASTRID_RUNTIME_DATA_ROOT, path.join(stackRoot, 'data'),
    `ASTRID_RUNTIME_DATA_ROOT is ${env.ASTRID_RUNTIME_DATA_ROOT}, not this stack's data root`);
  assert.equal(typeof env.ASTRID_SOURCE_PROVENANCE_ROOT, 'string', 'the install declares no ASTRID_SOURCE_PROVENANCE_ROOT');
  const relative = path.relative(versionRoot, env.ASTRID_SOURCE_PROVENANCE_ROOT);
  assert.ok(relative !== '' && !relative.startsWith('..'),
    `ASTRID_SOURCE_PROVENANCE_ROOT escapes the selected install ${versionRoot}: ${env.ASTRID_SOURCE_PROVENANCE_ROOT}`);

  // Exactly the identity the install declares, and nothing else: the render
  // command's other inputs (PATH, the renderer hand-off) stay as they were, and
  // the gate still refuses whenever the two identities differ.
  installedEnv = Object.fromEntries(IDENTITY_ENVIRONMENT_NAMES
    .filter((name) => !name.startsWith('ASTRID_RUNTIME_'))
    .map((name) => [name, env[name]]));
  console.log(`installed identity exported for the owner and the render command: ${JSON.stringify(installedEnv)}`);
});

test('re-binds the isolated Runtime identity after every product checkout', async () => {
  assert.ok(stackRoot && stackVersion && editorPort && stackEnv, 'the isolated stack is not running; step 5 did not finish');
  const dataRoot = path.join(stackRoot, 'data');
  const launcher = path.join(stackRoot, 'program/versions', stackVersion, 'py/bin/astrid-runtime');
  assert.ok(existsSync(launcher), `the isolated stack installed no astrid-runtime launcher at ${launcher}`);

  // Ordering only, and deliberately so. The parity driver renders through the
  // installed `astrid` CLI, whose bootstrap re-derives this Runtime's startup
  // identity from the Runtime source profile; scripts/save-loop/
  // start-isolated-linux.sh started the owner earlier, through a different
  // launcher path, and the render was refused with code=identity_mismatch /
  // lifecycle_code=runtime_identity_mismatch before it produced a frame. Every
  // product checkout is already on disk by now, so restarting the owner here,
  // through the exact launcher the driver exports as ASTRID_RUNTIME_LAUNCHER
  // and with the same base environment the driver passes, makes the two
  // identities agree by construction.
  const doorPort = readFileSync(path.join(stackRoot, 'ports'), 'utf8').trim().split(',')[2];
  const env = {...process.env, ...stackEnv, ...installedEnv, ASTRID_RUNTIME_DATA_ROOT: dataRoot,
    ASTRID_RUNTIME_DOOR_PORT: doorPort, ASTRID_RUNTIME_CLI: launcher, ASTRID_RUNTIME_LAUNCHER: launcher};
  const restarted = spawnSync(launcher, ['restart', '--profile', 'astrid', '--data-root', dataRoot, '--json'],
    {encoding: 'utf8', env, maxBuffer: 256 * 1024 * 1024});
  const receipt = `${launcher} restart --profile astrid --data-root ${dataRoot} --json\n`
    + `exit=${restarted.status} signal=${restarted.signal ?? 'none'}\n`
    + `--- stdout ---\n${restarted.stdout ?? ''}--- stderr ---\n${restarted.stderr ?? ''}`;
  writeFileSync(RESTART_LOG, receipt);
  console.log(receipt);
  assert.equal(restarted.status, 0,
    `astrid-runtime restart exited ${restarted.status}; see ${RESTART_LOG}:\n${tailLines(receipt, FAILURE_MESSAGE_LINES)}`);

  // Wait for the restarted owner to answer, exactly as step 5 waited for the stack.
  const deadline = Date.now() + 300_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (spawnSync('curl', ['--silent', '--fail', `http://127.0.0.1:${editorPort}/api/runtime/v1/health`],
      {stdio: 'ignore'}).status === 0) {
      ready = true;
      break;
    }
    await sleep(2000);
  }
  assert.ok(ready,
    `the restarted Runtime did not answer /api/runtime/v1/health within 300 s; see ${RESTART_LOG}`);

  // Record both operands the identity gate compares. The owner publishes its
  // startup identity through /v1/health (the driver's owned_stack re-checks it
  // against the installed version record) and the render command captures its
  // own from the environment below, so a refused render can say which side
  // differed: on 52672624244 the render was refused with
  // code=identity_mismatch and the run captured neither.
  const healthText = run('curl', ['--silent', '--fail',
    `http://127.0.0.1:${editorPort}/api/runtime/v1/health`]);
  writeFileSync(OWNER_HEALTH_JSON, `${healthText.trimEnd()}\n`);
  const health = JSON.parse(healthText);
  const installed = JSON.parse(readFileSync(path.join(stackRoot, 'program/versions', stackVersion,
    'version.json'), 'utf8')).identity ?? null;
  runtimeIdentity = {
    live_health: health.identity ?? null,
    installed_version: installed,
    runtime_instance_id: health.runtime_instance_id ?? null,
    restart_exit: restarted.status,
  };
  console.log(`runtime identity: ${JSON.stringify(runtimeIdentity)}`);

  // Probe the other operand in the render command's own environment, built the
  // way astrid-dev render_parity.py builds it, so the recorded value is the one
  // the render will be judged by rather than this process's.
  const renderEnv = renderCommandEnvironment();
  const probe = spawnSync(stackPython, ['-X', 'utf8', '-I', '-c', IDENTITY_PROBE,
    path.join(stackRoot, 'program/versions', stackVersion), dataRoot],
    {encoding: 'utf8', env: renderEnv, maxBuffer: 256 * 1024 * 1024});
  let probed = null;
  try {
    probed = JSON.parse(probe.stdout ?? '');
  } catch {
    // Keep the raw streams below; the probe is diagnostic and never gates.
  }
  writeFileSync(IDENTITY_OPERANDS_JSON, `${JSON.stringify({
    render_command_environment: Object.fromEntries(IDENTITY_ENVIRONMENT_NAMES.map((name) => [name, renderEnv[name] ?? null])),
    probe_exit: probe.status,
    probe_output: probed,
    probe_stdout: probed ? undefined : (probe.stdout ?? ''),
    probe_stderr: probe.stderr ?? '',
  }, null, 2)}\n`);
  console.log(`identity operands: ${JSON.stringify(probed ?? (probe.stdout ?? '').trim())}`);
  console.log(`restarted Runtime is ready; receipt at ${RESTART_LOG}`);

});

test('runs the 23-clip film-shaped parity smoke', () => {
  assert.ok(stackEnv && editorPort && stackPython && rendererEnv, 'the isolated stack is not running; step 5 or 6 did not finish');
  run('npx', ['playwright', 'install', 'chromium'], {cwd: REPO, timeout: 1_800_000});
  const chrome = run('node', ['-e', 'process.stdout.write(require("playwright").chromium.executablePath())'],
    {cwd: REPO}).trim();
  assert.ok(path.isAbsolute(chrome), `no Playwright Chromium executable path: ${chrome}`);
  assert.equal(spawnSync('test', ['-x', chrome], {stdio: 'ignore'}).status, 0,
    `Playwright Chromium is not executable: ${chrome}`);
  console.log(`SAVE_LOOP_CHROME=${chrome}`);

  const pack = path.join(stackHome, 'Astrid/packs/astrid_motion');
  const result = spawnSync('python3', [renderParity, '--app', appDir, '--variant', 'film-shaped', '--clips', '23',
    '--content-extent', '--times', TIMES], {
    encoding: 'utf8',
    cwd: appDir,
    maxBuffer: 256 * 1024 * 1024,
    env: {...process.env, ...stackEnv, ...installedEnv, ...rendererEnv, SAVE_LOOP_ROOT: stackRoot,
      SAVE_LOOP_BASE_URL: `http://127.0.0.1:${editorPort}`, SAVE_LOOP_COLLECTION_PACK: pack,
      SAVE_LOOP_CHROME: chrome},
  });
  writeFileSync(RESULT_JSON, result.stdout ?? '');
  console.log(result.stdout ?? '');
  if (result.stderr) console.log(result.stderr);
  // The pass criterion is unchanged: a non-zero render exit still fails. This
  // only makes the reason visible by copying the render command's own streams
  // (SAVE_LOOP_ROOT/render-parity-*/render.{stdout,stderr}) and a listing of
  // its scratch directory into the report directory and the assertion message.
  let failure = `parity smoke exited ${result.status}: ${summarise(result.stdout ?? '')}`;
  if (result.status !== 0) {
    failure = renderFailure(result);
    const reportDir = process.env.REPORT_DIR;
    if (reportDir) {
      mkdirSync(reportDir, {recursive: true});
      writeFileSync(path.join(reportDir, RENDER_FAILURE_TXT), `${failure}\n`);
      // The artifact upload globs REPORT_DIR/*.xml, so the same text also
      // travels as an XML companion alongside the runner's JUnit report.
      writeFileSync(path.join(reportDir, RENDER_FAILURE_XML),
        `<?xml version="1.0" encoding="utf-8"?>\n<testsuite name="p87-03-render-failure">\n  <system-out>${escapeXml(failure)}</system-out>\n</testsuite>\n`);
    }
    console.log(failure);
  }
  assert.equal(result.status, 0,
    `parity smoke exited ${result.status}; first ${FAILURE_MESSAGE_LINES} lines of ${RENDER_FAILURE_TXT}:\n${firstLines(failure, FAILURE_MESSAGE_LINES)}`);
});

test('summarises the smoke rows', () => {
  assert.ok(existsSync(RESULT_JSON), `the parity smoke wrote no report at ${RESULT_JSON}`);
  const report = JSON.parse(readFileSync(RESULT_JSON, 'utf8'));
  const rows = [];
  for (const sample of report.samples ?? []) {
    rows.push(JSON.stringify({kind: 'sample', variant: report.variant, status: report.status, ...sample}));
  }
  rows.push(JSON.stringify({
    kind: 'run', unit: report.unit, variant: report.variant, status: report.status, stage: report.stage,
    error: report.error ?? null, tuple: report.tuple ?? null, task_id: report.task_id ?? null,
    run_id: report.run_id ?? null, revision_id: report.revision_id ?? null,
    content_extent_seconds: report.content_extent_seconds ?? null,
    decoded_length_seconds: report.decoded_length_seconds ?? null, decoded_frames: report.decoded_frames ?? null,
    output_sha256: report.output_sha256 ?? null, rgb_mean_bound: report.rgb_mean_bound ?? null,
    render_wall_seconds: report.render_wall_seconds ?? null,
    minimum_free_disk_bytes: report.minimum_free_disk_bytes ?? null,
    preview_media_readiness: report.preview_media_readiness?.status ?? null,
  }));
  mkdirSync(path.dirname(RESULTS_JSONL), {recursive: true});
  writeFileSync(RESULTS_JSONL, `${rows.join('\n')}\n`);
  console.log(rows.join('\n'));

  const samples = report.samples ?? [];
  const bound = report.rgb_mean_bound ?? RGB_BOUND;
  const within = samples.filter((row) => (row.rgb_mean_absolute_difference ?? Infinity) <= bound).length;
  const line = `PARITY-SMOKE status=${report.status ?? 'no-report'} stage=${report.stage ?? 'n/a'} samples=${within}/${samples.length} within-bound error=${report.error ?? 'none'}`;
  console.log(line);
  record([
    line,
    `variant=${report.variant ?? 'n/a'}`,
    `tuple=${JSON.stringify(report.tuple ?? null)}`,
    `content_extent_seconds=${report.content_extent_seconds ?? 'n/a'}`,
    `decoded_length_seconds=${report.decoded_length_seconds ?? 'n/a'}`,
    `decoded_frames=${report.decoded_frames ?? 'n/a'}`,
    `output_sha256=${report.output_sha256 ?? 'n/a'}`,
    `render_wall_seconds=${report.render_wall_seconds ?? 'n/a'}`,
    `preview_media_readiness=${report.preview_media_readiness?.status ?? 'n/a'}`,
    `runtime_identity=${JSON.stringify(runtimeIdentity?.live_health ?? null)}`,
    `installed_version_identity=${JSON.stringify(runtimeIdentity?.installed_version ?? null)}`,
    `runtime_restart_exit=${runtimeIdentity?.restart_exit ?? 'n/a'}`,
    `results=${RESULTS_JSONL}`,
    ...identityOperands(),
  ].join('\n'));

  assert.equal(report.status, 'pass',
    `parity smoke reported status=${report.status} stage=${report.stage} error=${report.error ?? 'none'}`);
  assert.ok(samples.length > 0, 'parity report has no sampled frames');
  assert.equal(within, samples.length,
    `${samples.length - within}/${samples.length} sampled frames exceed the RGB mean bound ${bound}: ${JSON.stringify(samples)}`);
});

test('stops the isolated stack', async () => {
  if (!stackProcess || stackProcess.exitCode !== null || stackProcess.signalCode !== null) return;
  stackProcess.kill('SIGTERM');
  await once(stackProcess, 'exit');
  console.log('isolated stack stopped');
});

function summarise(output) {
  try {
    const report = JSON.parse(output);
    return `status=${report.status} stage=${report.stage} error=${report.error ?? 'none'}`;
  } catch {
    return output.trim().split('\n').slice(-3).join(' | ');
  }
}

// astrid-dev render_parity.py runs the product render CLI as a child and keeps
// that child's streams in SAVE_LOOP_ROOT/render-parity-*/render.{stdout,stderr}
// (its run_render writes the files, then raises "product render command failed").
// Nothing here changes the pinned tuple, the variant, the clip count or the pass
// criterion: it only reports why the same smoke exited non-zero.
const FAILURE_TAIL_LINES = 200;
const FAILURE_MESSAGE_LINES = 40;

function firstLines(text, count) {
  return String(text ?? '').replace(/\r\n/g, '\n').split('\n').slice(0, count).join('\n').replace(/\s+$/, '');
}

function tailLines(text, count) {
  const rows = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  return (rows.length > count ? rows.slice(-count) : rows).join('\n').replace(/\s+$/, '');
}

function listTree(root, depth) {
  const rows = [];
  const walk = (directory, remaining) => {
    for (const entry of readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        rows.push(`d          ${full}`);
        if (remaining > 0) walk(full, remaining - 1);
      } else if (entry.isSymbolicLink()) {
        rows.push(`l          ${full}`);
      } else {
        rows.push(`f ${String(statSync(full).size).padStart(10)} ${full}`);
      }
    }
  };
  try {
    walk(root, depth);
  } catch (error) {
    rows.push(`! ${root}: ${error.message}`);
  }
  return rows.join('\n');
}

// Every diagnostic file the render command left behind: its own captured streams
// plus any *.log at any depth inside the scratch directory.
function renderDiagnosticFiles(directory) {
  const files = [];
  const walk = (current, depth) => {
    let entries = [];
    try {
      entries = readdirSync(current, {withFileTypes: true});
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (depth > 0) walk(full, depth - 1);
      } else if (entry.name === 'render.stdout' || entry.name === 'render.stderr' || entry.name.endsWith('.log')) {
        files.push(full);
      }
    }
  };
  walk(directory, 2);
  return files.sort();
}

function renderScratchDirs(result) {
  const dirs = [];
  try {
    const scratch = JSON.parse(result.stdout ?? '')?.scratch;
    if (typeof scratch === 'string' && scratch) dirs.push(scratch);
  } catch {
    // The driver printed no report; fall back to the scratch root below.
  }
  if (dirs.length === 0 && stackRoot && existsSync(stackRoot)) {
    for (const name of readdirSync(stackRoot)) {
      if (name.startsWith('render-parity-')) dirs.push(path.join(stackRoot, name));
    }
  }
  return dirs.filter((dir) => existsSync(dir));
}

function renderFailure(result) {
  const lines = [
    `parity smoke: python3 ${RENDER_PARITY_PATH} --app ${appDir} --variant film-shaped --clips 23 --content-extent --times ${TIMES}`,
    `exit status=${result.status} signal=${result.signal ?? 'none'}`,
    `driver verdict: ${summarise(result.stdout ?? '')}`,
  ];
  const dirs = renderScratchDirs(result);
  if (dirs.length === 0) lines.push('(no render-parity-* scratch directory found under the isolated stack root)');
  for (const directory of dirs) {
    lines.push('', `=== ${directory} ===`);
    for (const file of renderDiagnosticFiles(directory)) {
      lines.push('', `--- ${file} (last ${FAILURE_TAIL_LINES} lines) ---`,
        tailLines(readFileSync(file, 'utf8'), FAILURE_TAIL_LINES) || '(empty)');
    }
    lines.push('', `--- listing (depth 2, size in bytes) ---`, listTree(directory, 2));
  }
  lines.push('', '--- parity driver stdout (tail) ---', tailLines(result.stdout, FAILURE_TAIL_LINES) || '(empty)');
  lines.push('', '--- parity driver stderr (tail) ---', tailLines(result.stderr, FAILURE_TAIL_LINES) || '(empty)');
  const operands = runtimeIdentityFiles();
  lines.push('', '=== runtime startup-identity operands (published owner identity vs the profile the render CLI resolves) ===');
  lines.push(...identityOperands());
  if (operands.length === 0) lines.push('(no identity operand file was found under the isolated stack root)');
  for (const [label, file] of operands) {
    lines.push('', `--- ${label}: ${file} (last ${FAILURE_TAIL_LINES} lines) ---`,
      tailLines(readFileSync(file, 'utf8'), FAILURE_TAIL_LINES) || '(empty)');
  }
  return lines.join('\n');
}

// The two operands the Runtime's identity gate compares: the identity the live
// owner published (the installed version's own record, which the driver's
// owned_stack re-checks against /v1/health) and the Runtime source profile the
// render CLI resolves. Naming both is what lets a refused render say which one
// differed; the render command's own text alone cannot.
function runtimeIdentityFiles() {
  const files = [
    ['runtime restart receipt', RESTART_LOG],
    // The live owner's own published identity, and the identity the render
    // command captures for itself in its own environment: the two operands.
    ['published owner health', OWNER_HEALTH_JSON],
    ['render command identity probe', IDENTITY_OPERANDS_JSON],
  ];
  if (stackRoot && stackVersion) {
    const installed = path.join(stackRoot, 'program/versions', stackVersion);
    files.push(
      ['published owner identity (installed version record)', path.join(installed, 'version.json')],
      ['data-root Runtime catalog', path.join(stackRoot, 'data/runtime/catalog.json')],
      ['profile the render CLI resolves', path.join(stackRoot, 'data/runtime/source-profiles/astrid.json')],
      ['live owner discovery record', path.join(stackRoot, 'data/runtime/discovery.json')],
    );
  }
  return files.filter(([, file]) => existsSync(file));
}

// The identity variables Runtime's capture_startup_identity reads from the
// caller's environment, plus the launcher and data root the driver re-adds.
const IDENTITY_ENVIRONMENT_NAMES = [
  'ASTRID_INSTALL_RELEASE', 'ASTRID_INSTALL_MANAGED_BY', 'ASTRID_HOST_EXECUTION_PROFILE',
  'ASTRID_SOURCE_PROVENANCE_ROOT', 'ASTRID_RUNTIME_DATA_ROOT', 'ASTRID_RUNTIME_LAUNCHER',
];

// Exactly the environment astrid-dev render_parity.py's owned_stack hands the
// render command: it drops every ASTRID_RUNTIME_* the caller exported, then sets
// its own four and the stack's XDG roots. Reproducing it here is what makes the
// probed identity the render command's identity.
function renderCommandEnvironment() {
  const env = {...process.env, ...stackEnv, ...installedEnv, ...rendererEnv};
  for (const name of Object.keys(env)) {
    if (name.startsWith('ASTRID_RUNTIME_')) delete env[name];
  }
  const home = path.join(stackRoot, 'home');
  const launcher = path.join(stackRoot, 'program/versions', stackVersion, 'py/bin/astrid-runtime');
  return {...env, HOME: home, TMPDIR: path.join(stackRoot, 'tmp'),
    XDG_DATA_HOME: path.join(home, '.local/share'), XDG_STATE_HOME: path.join(home, '.local/state'),
    XDG_CACHE_HOME: path.join(home, '.cache'), XDG_CONFIG_HOME: path.join(home, '.config'),
    ASTRID_RUNTIME_DATA_ROOT: path.join(stackRoot, 'data'), ASTRID_RUNTIME_DOOR_PORT: stackDoorPort(),
    ASTRID_RUNTIME_CLI: launcher, ASTRID_RUNTIME_LAUNCHER: launcher};
}

function stackDoorPort() {
  return readFileSync(path.join(stackRoot, 'ports'), 'utf8').trim().split(',')[2];
}

// Reports the two operands in one place: the identity the live owner published
// through /v1/health, and the identity the render command captures from its own
// (possibly different) environment. Never throws: a red run must still say what
// was compared, which is what 52672624244 could not.
function identityOperands() {
  const lines = [
    `owner published identity (live /v1/health): ${JSON.stringify(runtimeIdentity?.live_health ?? null)}`,
    `installed version record identity: ${JSON.stringify(runtimeIdentity?.installed_version ?? null)}`,
  ];
  if (!existsSync(IDENTITY_OPERANDS_JSON)) {
    lines.push(`render command requested identity: no probe record at ${IDENTITY_OPERANDS_JSON}`);
    return lines;
  }
  let probe;
  try {
    probe = JSON.parse(readFileSync(IDENTITY_OPERANDS_JSON, 'utf8'));
  } catch (error) {
    lines.push(`render command requested identity: ${IDENTITY_OPERANDS_JSON} is unreadable: ${error.message}`);
    return lines;
  }
  lines.push(`render command environment identity: ${JSON.stringify(probe.render_command_environment ?? null)}`);
  const output = probe.probe_output ?? null;
  for (const [label, key] of [['requested identity (installed version profile)', 'requested_from_installed_profile'],
    ['requested identity (profile the render CLI resolves)', 'requested_from_data_profile'],
    ['owner kernel installer stamp', 'owner_kernel_stamp_identity']]) {
    lines.push(`${label}: ${JSON.stringify(output?.[key] ?? output?.[`${key}_error`] ?? null)}`);
  }
  if (!output) {
    lines.push(`probe exit=${probe.probe_exit ?? 'n/a'}`,
      `probe stdout: ${(probe.probe_stdout ?? '').trim() || '(empty)'}`,
      `probe stderr: ${(probe.probe_stderr ?? '').trim() || '(empty)'}`);
  }
  return lines;
}

// Runs inside the selected install's Python, in the render command's
// environment, and captures the identity Runtime's identity gate will capture
// there: the caller side through requested_startup_identity for each profile
// the CLI can resolve, and the owner side through the kernel's copy of the
// owner's initial environment. Every step is guarded so the probe always prints.
const IDENTITY_PROBE = `
import json, os, sys
from pathlib import Path

version = Path(sys.argv[1]).resolve(strict=True)
data = Path(sys.argv[2]).resolve(strict=True)
out = {"version": str(version), "data_root": str(data), "environment": {name: os.environ.get(name) for name in (
    "ASTRID_INSTALL_RELEASE", "ASTRID_INSTALL_MANAGED_BY", "ASTRID_HOST_EXECUTION_PROFILE",
    "ASTRID_SOURCE_PROVENANCE_ROOT", "ASTRID_RUNTIME_DATA_ROOT", "ASTRID_RUNTIME_LAUNCHER")}}

def captured(label, profile):
    try:
        from astrid_runtime.bootstrap import SourceProfile
        from astrid_runtime.identity import requested_startup_identity
        record = SourceProfile(profile=str(profile["profile"]),
                               runtime_checkout=str(profile["runtime_checkout"]),
                               source_checkout=str(profile["source_checkout"]),
                               runtime_environment=profile.get("runtime_environment"),
                               worker_profile=profile.get("worker_profile"),
                               service_declaration=profile.get("service_declaration"),
                               source_digest=profile.get("source_digest") or "",
                               lock_digest=profile.get("lock_digest") or "",
                               capability_digest=profile.get("capability_digest") or "")
        out[label] = requested_startup_identity(record)
    except Exception as exc:
        out[label + "_error"] = type(exc).__name__ + ": " + str(exc)

for label, path in (("requested_from_installed_profile", version / "profile.json"),
                    ("requested_from_data_profile", data / "runtime/source-profiles/astrid.json")):
    try:
        captured(label, json.loads(path.read_text(encoding="utf-8")))
    except Exception as exc:
        out[label + "_error"] = type(exc).__name__ + ": " + str(exc)

# Which profile the CLI resolves decides which checkout pair the caller side
# inspects, so record the catalog that names it and every profile on disk.
try:
    out["catalog"] = json.loads((data / "runtime/catalog.json").read_text(encoding="utf-8"))
except Exception as exc:
    out["catalog_error"] = type(exc).__name__ + ": " + str(exc)
try:
    out["source_profiles"] = sorted(item.name for item in (data / "runtime/source-profiles").iterdir())
except Exception as exc:
    out["source_profiles_error"] = type(exc).__name__ + ": " + str(exc)

try:
    pid = int(json.loads((data / "runtime/discovery.json").read_text(encoding="utf-8"))["pid"])
    out["owner_pid"] = pid
    try:
        from runtime_protocol.native_owner_peer import process_startup_identity
        out["owner_kernel_stamp_identity"] = process_startup_identity(pid)
    except Exception as exc:
        out["owner_kernel_stamp_identity_error"] = type(exc).__name__ + ": " + str(exc)
except Exception as exc:
    out["owner_pid_error"] = type(exc).__name__ + ": " + str(exc)

print(json.dumps(out, sort_keys=True))
`;
