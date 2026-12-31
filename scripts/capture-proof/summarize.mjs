#!/usr/bin/env node
/**
 * One table out of the capture proof's jobs.
 *
 * Each job writes its own `results.json`; this collects them, prints what passed
 * and what did not with the evidence beside it, and fails when any job did. It is
 * what an artifact of the run is read through, so it never hides a failure
 * behind a missing file.
 *
 *   node scripts/capture-proof/summarize.mjs <downloads-dir> <out-dir>
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? 'artifacts/capture-proof-downloads');
const out = path.resolve(process.argv[3] ?? 'artifacts/capture-proof-summary');

function find(directory) {
  const found = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...find(full));
    else if (entry.name === 'results.json') found.push(full);
  }
  return found;
}

const files = fs.existsSync(root) ? find(root) : [];
const runs = files
  .map((file) => {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { ...parsed, file: path.relative(root, file) };
  })
  .sort((left, right) => String(left.job).localeCompare(String(right.job)));

const rows = [];
for (const run of runs) {
  for (const check of run.checks ?? []) {
    rows.push({
      job: run.job,
      browser: run.browser?.version ?? '',
      check: check.name,
      ok: check.ok === true,
      limit: check.limit ?? '',
      detail: String(check.detail ?? '').replace(/\s+/g, ' ').slice(0, 400),
    });
  }
}

const failed = rows.filter((row) => !row.ok);
const crashed = runs.filter((run) => run.crashed !== undefined);
const missing = ['format', 'parts', 'long', 'engine', 'crash', 'strict', 'copy'].filter((job) => !runs.some((run) => run.job === job));

const width = (name, most) => Math.min(most, Math.max(name.length, ...rows.map((row) => String(row[name] ?? '').length)));
const columns = { job: width('job', 10), check: width('check', 60), limit: width('limit', 16) };
const line = (row) =>
  `| ${String(row.job).padEnd(columns.job)} | ${row.ok ? 'ok  ' : 'FAIL'} | ${row.check.padEnd(columns.check)} | ` +
  `${String(row.limit).padEnd(columns.limit)} | ${row.detail} |`;

const table = [
  `# Recorder capture proof — ${runs.length} jobs, ${rows.length} checks, ${failed.length} failed`,
  '',
  ...runs.map(
    (run) =>
      `- **${run.job}** on chromium ${run.browser?.version ?? '?'}: ` +
      `${(run.checks ?? []).filter((check) => check.ok).length}/${(run.checks ?? []).length} checks passed, ` +
      `${run.elapsed_s}s, app ${String(run.app_commit).slice(0, 8)}, pack ${String(run.agent_commit).slice(0, 8)}`,
  ),
  '',
  '| job | | check | limit | evidence |',
  '| --- | --- | --- | --- | --- |',
  ...rows.map(line),
  '',
];

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'capture-proof.json'), `${JSON.stringify({ runs, rows, failed: failed.length, missing }, null, 2)}\n`);
fs.writeFileSync(path.join(out, 'capture-proof-table.md'), `${table.join('\n')}\n`);
process.stdout.write(`${table.join('\n')}\n`);

if (missing.length > 0) process.stderr.write(`\njobs that produced no results: ${missing.join(', ')}\n`);
if (crashed.length > 0) for (const run of crashed) process.stderr.write(`\n${run.job} crashed: ${run.crashed}\n${run.stack ?? ''}\n`);
process.exit(failed.length === 0 && crashed.length === 0 && missing.length === 0 ? 0 : 1);
