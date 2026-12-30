import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/runtime/connection.ts', () => ({ runtimeApiBase: () => 'http://127.0.0.1:17340/api/runtime' }));
vi.mock('@/shared/lib/updates/appBuildWatch.ts', async (importOriginal) => ({ ...await importOriginal<object>(), APP_BUILD: '' }));

import { fetchDiagnosticsReport } from './diagnosticsDownload.ts';

const fixtures = path.resolve(__dirname, '../../lib/updates/__fixtures__');
/** The manifest this page serves, and the Runtime's own report for Hannah's state (Release 1, storage move complete). */
const servedManifest = readFileSync(path.join(fixtures, 'served-install-manifest.json'), 'utf8');
const runtimeReport = readFileSync(path.join(fixtures, 'hannah-not-updated.diagnostics.txt'), 'utf8');

const respond = (body: string) => new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });

function serve(manifest: string | null) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url === '/build.json') return respond(JSON.stringify({ app: 'served-app-build', release: 10 }));
    if (url === '/install-manifest.json') return manifest === null ? new Response('missing', { status: 404 }) : respond(manifest);
    if (url.endsWith('/v1/diagnostics')) return respond(JSON.stringify({ report: runtimeReport }));
    throw new Error(`unexpected fetch ${url}`);
  }) as unknown as typeof fetch;
}

afterEach(() => { vi.unstubAllEnvs(); });

describe('the downloaded diagnostics file', () => {
  it('opens with the latest available release from the served manifest and the App release, above the Runtime report', async () => {
    const file = await fetchDiagnosticsReport(serve(servedManifest));
    const lines = file.split('\n');
    expect(lines.slice(0, 3)).toEqual(['Latest available: 10', 'App release: 10', 'App build: served-app-build']);
    expect(lines[3]).toBe('');
    expect(lines[4]).toMatch(/^Astrid diagnostics: NOT OK\. Installed: Release 1\. Latest: Release 10\./);
    expect(file.match(/^Latest available:/gm)).toHaveLength(1);
    expect(file.match(/^App release:/gm)).toHaveLength(1);
  });

  it('says unknown when the served manifest cannot be read, and still returns the report', async () => {
    const file = await fetchDiagnosticsReport(serve(null));
    expect(file.split('\n').slice(0, 2)).toEqual(['Latest available: unknown', 'App release: 10']);
    expect(file).toContain('--- Raw detail ---');
  });

  it('on a local checkout, names the served release from the launcher, not the checkout\'s own manifest', async () => {
    vi.stubEnv('VITE_ASTRID_LOCAL_UPDATE_STATUS', '1');
    // The checkout is Release 10; astrid.haus serves Release 11. Same-origin /install-manifest.json is the checkout's.
    const checkoutManifest = JSON.stringify({ ...JSON.parse(servedManifest) as object, release: 10 });
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === '/__astrid/local-update-status') return respond(JSON.stringify({ app: 'checkout-head', release: 10, servedApp: 'served-app', servedRelease: 11, behind: true, self_update: true }));
      return serve(checkoutManifest)(input);
    }) as unknown as typeof fetch;
    const file = await fetchDiagnosticsReport(fetchImpl);
    expect(file.split('\n').slice(0, 2)).toEqual(['Latest available: 11', 'App release: 10']);
  });

  it('on a local checkout whose launcher cannot answer, says unknown rather than the checkout\'s release', async () => {
    vi.stubEnv('VITE_ASTRID_LOCAL_UPDATE_STATUS', '1');
    const fetchImpl = vi.fn(async (input: string | URL | Request) => String(input) === '/__astrid/local-update-status'
      ? new Response(JSON.stringify({ error: 'local_update_status_unavailable' }), { status: 503 })
      : serve(servedManifest)(input)) as unknown as typeof fetch;
    const file = await fetchDiagnosticsReport(fetchImpl);
    expect(file.split('\n')[0]).toBe('Latest available: unknown');
  });

  it('shows the App half\'s own update log tail, including a failed npm ci under its label', async () => {
    // The Runtime tails the App half's log (astrid-app-update.log, written beside the selected
    // install's records) under its own label; the App shows that tail verbatim, label lines included.
    const report = [
      'Astrid diagnostics: NOT OK. Installed: Release 10. Latest: Release 10. Last update: none recorded',
      '',
      '--- Raw detail ---',
      'App update log (astrid-app-update.log, last 80 lines):',
      'prepare-install: /usr/bin/node /usr/lib/node_modules/npm/bin/npm-cli.js ci',
      'prepare-install: failed: npm ci failed: EACCES',
      'update: failed: Could not install dependencies for the update: npm ci failed: EACCES',
    ].join('\n');
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === '/build.json') return respond(JSON.stringify({ app: 'served-app-build', release: 10 }));
      if (url === '/install-manifest.json') return respond(servedManifest);
      if (url.endsWith('/v1/diagnostics')) return respond(JSON.stringify({ report }));
      throw new Error(`unexpected fetch ${url}`);
    }) as unknown as typeof fetch;
    const file = await fetchDiagnosticsReport(fetchImpl);
    expect(file.split('\n').slice(0, 3)).toEqual(['Latest available: 10', 'App release: 10', 'App build: served-app-build']);
    expect(file).toContain('prepare-install: failed: npm ci failed: EACCES');
    expect(file).toContain('update: failed: Could not install dependencies for the update: npm ci failed: EACCES');
  });
});
