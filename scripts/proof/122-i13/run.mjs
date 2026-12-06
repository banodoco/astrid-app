import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const pin = '01d4b83b114b6088534b009b204f576a91f0b41f';
const tree = 'f9c282cb7d1dacad357c7409c6d0c0c9ec44f422';
const feedCommit = '935ace04881410e3b29b7ac5b47fe8f1663c76e6';
const feedBlob = '507aea3cb9ad86f4f60d1556acc758739e51019a';
const feedRevision = '3d80002f83ef32d5342882a9a4df30536938efd8';
const root = process.env.GITHUB_WORKSPACE;
const temp = process.env.RUNNER_TEMP;
const proof = path.join(root, 'proof');
const source = path.join(root, 'source');
const work = path.join(root, 'i13-execution');
const evidence = path.join(temp, 'i13-evidence');
const spec = 'tests/e2e/public-astrid-vision-roadmap.spec.ts';
const setup = 'tests/e2e/extension-harness.setup.ts';
const observer = 'tests/e2e/i13-proof-observer.mjs';
const proofFiles = [
  '.github/workflows/proof-122-i13.yml',
  'scripts/proof/122-i13/observer.mjs',
  'scripts/proof/122-i13/run.mjs',
];
const blobs = {
  [spec]: 'd44e45909e2e0686d941779d3b06ab0b1f6e7841',
  'tests/fixtures/public-vision.ts': 'ecf2330387f13aaf2d33781d8d90017ab6d097f8',
  'playwright.config.ts': '45fe8f4d282a32b2c2288bf7cf6f86b205366600',
  'src/pages/Home/VisionRoadmap.tsx': '18cf955a7422d15e540f4be2dd25bcd301a01832',
  [setup]: '69824a2c1c3087e45b85929b5ebfc2a1bd7b5f42',
  'config/testing/playwrightSkipGuard.ts': '2373473e9d6624cd6df8c0f48341daa3a77cb3f8',
};
const projects = ['chromium-condensed', 'chromium-mobile'];
const titles = [
  'releases lead into their milestone, with compact hover and keyboard details',
  'scrolling a long release list stays stable when release hover details change',
  'tablet exposes an explicit horizontal scroll control and keeps cards inside the viewport',
  'capture real Vision roadmap: release-group',
  'capture real Vision roadmap: release-drilldown',
  'capture real Vision roadmap: milestone',
  'capture real Vision roadmap: individual-release',
  'capture real Vision roadmap: future-milestone',
];
const setupTitle = 'prewarms the deterministic extension harness before parallel device gates';
const expected = new Set([
  ...projects.flatMap(project => titles.map(title => project + '|' + spec + '|' + title)),
  'extension-harness-setup|' + setup + '|' + setupTitle,
]);
const oldImport = "import { expect, test, type Page } from '@playwright/test';";
const newImport = "import { expect, type Page } from '@playwright/test'; import { test } from './i13-proof-observer.mjs';";
const json = (file, value) => fs.writeFileSync(path.join(evidence, file), JSON.stringify(value, null, 2) + '\n');
const digest = value => createHash('sha256').update(value).digest('hex');
const assert = (condition, label) => { if (!condition) throw new Error(label); };
function command(file, args, cwd, env = process.env) {
  return spawnSync(file, args, { cwd, env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
}
function git(cwd, ...args) {
  const result = command('git', args, cwd);
  assert(result.status === 0, 'git-guard');
  return result.stdout.trim();
}
function logged(file, args, cwd, name, env = process.env) {
  const fd = fs.openSync(path.join(evidence, name), 'w');
  try {
    const result = spawnSync(file, args, { cwd, env, stdio: ['ignore', fd, fd] });
    return result.status === null ? 1 : result.status;
  } finally { fs.closeSync(fd); }
}
function sourceGuard() {
  assert(git(source, 'rev-parse', 'HEAD') === pin, 'App head');
  assert(git(source, 'rev-parse', 'HEAD^{tree}') === tree, 'App tree');
  assert(git(source, 'status', '--porcelain', '--untracked-files=no') === '', 'pristine App source');
  for (const [file, blob] of Object.entries(blobs))
    assert(git(source, 'hash-object', file) === blob, 'source blob ' + file);
}
function workGuard(original, wrapped) {
  assert(git(work, 'rev-parse', 'HEAD') === pin, 'execution head');
  assert(git(work, 'rev-parse', 'HEAD^{tree}') === tree, 'execution tree');
  assert(git(work, 'diff', '--name-only', 'HEAD') === spec, 'only temporary import changed');
  assert(fs.readFileSync(path.join(work, spec), 'utf8') === wrapped, 'exact temporary wrapper');
  assert(fs.readFileSync(path.join(source, spec), 'utf8') === original, 'original spec unchanged');
  assert(fs.readFileSync(path.join(work, observer)).equals(fs.readFileSync(path.join(proof, proofFiles[1]))), 'observer identity');
  for (const [file, blob] of Object.entries(blobs))
    if (file !== spec) assert(git(work, 'hash-object', file) === blob, 'execution blob ' + file);
}
function report(file) {
  return JSON.parse(fs.readFileSync(path.join(evidence, file), 'utf8'));
}
function census(data) {
  const rows = new Map();
  function visit(suite) {
    for (const item of suite.specs || []) {
      for (const test of item.tests || []) {
        const rootDir = data.config?.rootDir;
        assert(typeof rootDir === 'string' && path.isAbsolute(rootDir)
          && (rootDir === work || rootDir.startsWith(work + path.sep)), 'report root');
        const candidates = new Set([rootDir, work].map(dir => path.relative(work, path.resolve(dir, item.file)))
          .filter(file => file === spec || file === setup));
        assert(candidates.size === 1, 'report file identity');
        const key = test.projectName + '|' + [...candidates][0] + '|' + item.title;
        assert(!rows.has(key), 'duplicate test identity');
        rows.set(key, { id: item.id, line: item.line, column: item.column, test });
      }
    }
    for (const child of suite.suites || []) visit(child);
  }
  for (const suite of data.suites || []) visit(suite);
  assert(rows.size === expected.size && [...expected].every(key => rows.has(key)), 'exact 16+1 census');
  return rows;
}
function identity(rows) {
  return [...rows].map(([key, row]) => ({ key, id: row.id, line: row.line, column: row.column }))
    .sort((a, b) => a.key.localeCompare(b.key));
}
function safeAttachment(result) {
  const entries = (result.attachments || []).filter(a => a.name === 'i13-pointer-feed');
  if (entries.length !== 1) return null;
  const entry = entries[0];
  if (entry.contentType !== 'application/json' || typeof entry.path !== 'string') return null;
  const absolute = fs.realpathSync(path.resolve(work, entry.path));
  const output = fs.realpathSync(path.join(evidence, 'test-results')) + path.sep;
  if (!absolute.startsWith(output)) return null;
  return JSON.parse(fs.readFileSync(absolute, 'utf8'));
}

fs.mkdirSync(evidence, { recursive: true });
let original, wrapped, ran = false;
let red = false;
try {
  assert(process.env.RUNNER_ENVIRONMENT === 'github-hosted' && process.env.RUNNER_OS === 'Linux', 'hosted Linux only');
  assert(process.env.GITHUB_REF === 'refs/heads/proof/122/i13-observer-01d4b83b' && process.env.GITHUB_RUN_ATTEMPT === '1', 'one-shot route');
  assert(git(proof, 'rev-parse', 'HEAD') === process.env.GITHUB_SHA, 'proof head');
  assert(git(proof, 'rev-parse', 'HEAD^') === '3d8d02f0f2cc337e79a95a1ec96d3491bed88b1b'
    && git(proof, 'rev-parse', 'HEAD~2') === '9038c9982f6ef4283d63f9877c23d9883b64874c'
    && git(proof, 'rev-parse', 'HEAD~3') === pin, 'proof ancestry');
  assert(git(proof, 'hash-object', proofFiles[1]) === '433e3ed9123dc45645726784631f750ce65cfef4', 'reviewed observer blob');
  assert(git(proof, 'diff', '--name-only', pin, 'HEAD').split('\n').sort().join('\n') === proofFiles.slice().sort().join('\n'), 'proof-only paths');
  assert(git(proof, 'status', '--porcelain', '--untracked-files=no') === '', 'proof checkout clean');
  sourceGuard();
  json('source.json', { app: pin, tree, proof: process.env.GITHUB_SHA, blobs, feedCommit, feedBlob, feedRevision,
    projects, titles, setup: setupTitle, node: process.version, observerSha256: digest(fs.readFileSync(path.join(proof, proofFiles[1]))) });
  const feedFile = path.join(evidence, 'retained-public-feed.json');
  assert(logged('curl', ['--fail', '--silent', '--show-error', '--location', '--max-time', '60', '--output', feedFile,
    'https://raw.githubusercontent.com/banodoco/astrid-dev/' + feedCommit + '/vision.json'], source, 'feed-fetch.log') === 0, 'retained feed fetch');
  assert(git(source, 'hash-object', feedFile) === feedBlob, 'retained feed git blob');
  const bytes = fs.readFileSync(feedFile);
  const feed = JSON.parse(bytes.toString('utf8'));
  assert(feed.schemaVersion === 1 && feed.source?.repository === 'banodoco/astrid-dev'
    && feed.source?.revision === feedRevision && Array.isArray(feed.roadmap) && feed.roadmap.length === 10, 'retained feed identity');
  const canonical = digest(JSON.stringify(feed));
  json('feed-identity.json', { commit: feedCommit, blob: feedBlob, sourceRevision: feedRevision,
    byteSha256: digest(bytes), canonicalSha256: canonical, roadmapCount: feed.roadmap.length });
  assert(logged('git', ['worktree', 'add', '--detach', work, pin], source, 'worktree.log') === 0, 'disposable worktree');
  assert(logged('npm', ['ci', '--legacy-peer-deps'], work, 'npm-ci.log') === 0, 'locked install');
  const playwright = path.join(work, 'node_modules/.bin/playwright');
  assert(logged(playwright, ['install', '--with-deps', 'chromium'], work, 'chromium-install.log') === 0, 'Chromium install');
  original = fs.readFileSync(path.join(source, spec), 'utf8');
  assert(original.startsWith(oldImport + '\n') && original.split(oldImport).length === 2, 'one exact import');
  wrapped = newImport + original.slice(oldImport.length);
  assert(original.slice(oldImport.length) === wrapped.slice(newImport.length), 'unchanged test body bytes');
  const grep = '(?:^| )(?:' + titles.join('|') + ')$';
  const args = ['test', '--config', 'playwright.config.ts', spec,
    '--project=chromium-condensed', '--project=chromium-mobile', '--grep', grep, '--workers=2', '--retries=0'];
  const env = { ...process.env, PUBLIC_VISION_FEED_FILE: feedFile };
  json('selectors.json', { args, expected: [...expected].sort(), note: 'setup dependency preserved; original skip guard retained in execution' });
  assert(logged(playwright, [...args, '--list', '--reporter=json'], work, 'original-list.log',
    { ...env, PLAYWRIGHT_JSON_OUTPUT_FILE: path.join(evidence, 'original-list.json') }) === 0, 'original list');
  const initial = identity(census(report('original-list.json')));
  fs.copyFileSync(path.join(proof, proofFiles[1]), path.join(work, observer), fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(path.join(work, spec), wrapped);
  workGuard(original, wrapped);
  fs.writeFileSync(path.join(evidence, 'original-vs-wrapper.diff'), git(work, 'diff', '--', spec) + '\n');
  json('wrapper-identity.json', { originalSha256: digest(original), wrappedSha256: digest(wrapped),
    originalImport: oldImport, temporaryImport: newImport, testBodySha256: digest(original.slice(oldImport.length)) });
  assert(logged(playwright, [...args, '--list', '--reporter=json'], work, 'wrapper-list.log',
    { ...env, PLAYWRIGHT_JSON_OUTPUT_FILE: path.join(evidence, 'wrapper-list.json') }) === 0, 'wrapper list');
  assert(JSON.stringify(initial) === JSON.stringify(identity(census(report('wrapper-list.json')))), 'original vs wrapper IDs/lines');
  const output = path.join(evidence, 'test-results');
  ran = true;
  const status = logged(playwright, [...args, '--output', output, '--trace=on',
    '--reporter=json,junit,./config/testing/playwrightSkipGuard.ts'], work, 'playwright.log', {
    ...env, PLAYWRIGHT_JSON_OUTPUT_FILE: path.join(evidence, 'results.json'),
    PLAYWRIGHT_JUNIT_OUTPUT_FILE: path.join(evidence, 'results.xml'),
  });
  const rows = census(report('results.json'));
  assert(JSON.stringify(initial) === JSON.stringify(identity(rows)), 'execution IDs/lines');
  const verdicts = [];
  let testRed = false, evidenceRed = false;
  for (const [key, row] of rows) {
    const test = row.test;
    const results = test.results || [];
    const result = results[0] || {};
    const item = { key, id: row.id, status: result.status || 'not-run', expectedStatus: test.expectedStatus,
      attempts: results.length, observation: 'not-applicable' };
    if (test.expectedStatus !== 'passed' || results.length !== 1 || result.retry !== 0 || result.status !== 'passed') testRed = true;
    if (!key.startsWith('extension-harness-setup|')) {
      item.observation = 'incomplete';
      item.observationReasons = [];
      try {
        const observation = safeAttachment(result);
        if (!observation || observation.project !== test.projectName || observation.title !== key.split('|')[2]
          || observation.retry !== 0 || observation.invalid !== 0 || observation.errors.length !== 0) {
          item.observationReasons.push('missing-or-invalid-attachment');
        } else {
          const title = observation.title;
          const capture = title.startsWith('capture real Vision roadmap: ');
          const count = title === titles[1] ? 20 : 5;
          const viewport = title === titles[2] ? { width: 900, height: 768 }
            : { width: 1440, height: capture ? 1000 : 900 };
          if (!observation.initialViewport || observation.finalViewport?.width !== viewport.width
            || observation.finalViewport?.height !== viewport.height
            || !observation.samples.some(s => s.document === 'blank' && s.kind === 'initial')
            || !observation.samples.some(s => s.document === 'page' && s.kind === 'initial')
            || !observation.samples.some(s => s.document === 'page' && ['pointerenter', 'pointermove'].includes(s.kind))
            || !observation.samples.some(s => s.document === 'page' && ['after-pointerenter', 'after-pointermove'].includes(s.kind))
            || !observation.samples.some(s => s.document === 'page' && s.kind === 'final')) {
            item.observationReasons.push('viewport-or-pointer-projection-incomplete');
          }
          if (observation.responseCount < 1 || observation.responseCount > 4
            || observation.feeds.length !== observation.responseCount
            || !observation.feeds.every(observed => observed.status === 200 && observed.roadmapCount === 10
              && observed.schemaVersion === 1
              && (capture ? observed.revision === feedRevision && observed.canonicalSha256 === canonical
                : observed.revision === 'a'.repeat(40) && observed.releaseCounts[0] === count && observed.releaseCounts[1] === 2))
            || new Set(observation.feeds.map(feed => feed.canonicalSha256)).size !== 1) {
            item.observationReasons.push('feed-projection-incomplete-or-mismatched');
          }
          if (!item.observationReasons.length) item.observation = 'recorded';
        }
      } catch { item.observationReasons.push('malformed-observation'); }
      if (item.observation !== 'recorded') evidenceRed = true;
    }
    verdicts.push(item);
  }
  json('per-id-verdicts.json', { playwrightExit: status, verdicts, testRed, independentEvidenceRed: evidenceRed });
  if (status !== 0 || testRed || evidenceRed) throw new Error('test or evidence red');
} catch (error) {
  red = true;
  // Print no test output, arbitrary error text, data or credentials in Actions
  // logs. Raw process output and reports stay in the restricted artifact.
  const label = error instanceof Error ? error.message : 'unknown';
  const safe = /^[a-zA-Z0-9 +.\/_-]{1,120}$/.test(label) ? label : 'unclassified failure';
  json('disposition.json', { ran, red, stage: safe });
} finally {
  try {
    if (fs.existsSync(work)) {
      const captures = path.join(work, 'test-results/vision-captures');
      if (fs.existsSync(captures)) fs.cpSync(captures, path.join(evidence, 'vision-captures'), { recursive: true });
      if (wrapped !== undefined) workGuard(original, wrapped);
    }
    sourceGuard();
    json('final-source-guard.json', { app: pin, tree, trackedSourceClean: true, temporaryWrapperOnly: wrapped !== undefined });
  } catch {
    red = true;
    json('final-source-guard.json', { app: pin, tree, trackedSourceClean: false, guard: 'failed' });
  }
}
console.log(red ? 'I13 proof red; inspect retained artifacts; no retry.' : 'I13 proof complete; inspect retained per-ID artifacts.');
process.exitCode = red ? 1 : 0;
