/**
 * Plan A journey harness (phase A0): the hosted app used from a browser on the same machine as the
 * user's Runtime, through the Runtime's own browser door (tasks/2026-10-16-plan-a-same-machine-direct.md §3;
 * astrid-runtime `runtime_protocol/door.py`). Nothing from this repo runs between the page and the Runtime.
 *
 *   npm run test:e2e:direct            # builds dist if it is stale, then runs this file
 *
 * Not part of `npm test`. CI runs it from .github/workflows/direct-journey.yml (pull requests touching the launcher,
 * runtime integration or media helpers; nightly; on demand), which expects exactly the expected failures below.
 *
 * What runs: a production build served over HTTPS at https://astrid.test:<port> (test certificate made at
 * run time, host mapped by Chromium's --host-resolver-rules, the page marked "public" with
 * --ip-address-space-overrides so Chromium applies its public -> loopback rules), and a real Runtime daemon on a
 * throwaway SQLite realm whose door listens on its well-known port (17340, override with ASTRID_APP_DIRECT_DOOR_PORT).
 * See support/harness.ts for how each is started and torn down.
 *
 * Design: tasks/2026-10-16-plan-a-same-machine-direct.md (revision 3): the App reaches the door at
 * http://127.0.0.1:17340/api/runtime and /api/astrid with the hosted Origin as the only credential, probes with
 * /api/runtime/v1/health, and asks Chrome for the local-network permission only after a Connect click.
 *
 * Expected failures: cases that need App or door behaviour that does not exist yet are marked as expected
 * failures, each with a `known-failure:` comment naming the cause (file:line) and the card that fixes it
 * (tasks/2026-10-16-plan-a-execution.md). When the card lands, the case starts passing, Playwright reports it as
 * an unexpected pass, and the marker comes off in the same commit that lowers the budget in
 * scripts/quality/check-known-failures.mjs. The budget must equal the number of markers in this file.
 *
 * App contract the UI cases assert (A2.S and A2.P chose these names):
 *   [data-testid="runtime-connection-status"][data-state="connected"]   the status container: nothing visible while connected (screen-reader text only)
 *   [data-testid="runtime-not-connected"]                               the connection panel (permission, blocked, unanswered, update needed)
 *   a button named "Connect" in the permission panel                    triggers Chrome's local-network prompt
 *   a visible install/update command and a button named "Copy" inside that panel
 *   a button named "Reload" in the "Astrid restarted" card; the "Astrid stopped" card clears by itself
 */
import { expect, test as installedTest, type Frame, type Page, type Route, type Request, type TestInfo } from '@playwright/test';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BIG_DOWNLOAD_BYTES, BIG_UPLOAD_BYTES, DirectHarness, DOOR_PORT, rawRequest, sha256Hex, compositionPublication } from './support/harness.ts';
import { installedCheckpoint, type InstalledSession } from './support/harness.ts';
import { title as installedTitle } from '../../../config/testing/installed-editor-reporter.mjs';
import { checkPublication, checkReconciliation, checkRetry, regular } from './support/installed-editor-preflight.mjs';
import { audio, checkBytes, compareAudio, compareFrame, frame, sha } from './support/installed-editor-output.mjs';
import { APP_ENTRY_ROUTE, UI, commandOutboxes, currentHead, editFirstTrackName, expectConnected, firstTrackName, holdTimelineSaves, openApp, openSeededTimeline, revisionBody, test, waitForAudit } from './support/app.ts';
import { skipWhen } from '../support/declaredSkip.ts';
import { DIST_DIR } from '../../../config/testing/skipConditions.mjs';
import { SpeedTable } from './support/measure.ts';
import { LOCAL_NETWORK_PERMISSION, readLocalNetworkState, setLocalNetworkPermission } from './support/permission.ts';

/** The Runtime's RSS (it serves the door) may grow by at most this much while streaming a 60 or 200 MB body ("bounded" means well under the file size). */
const RUNTIME_RSS_GROWTH_LIMIT = 100 * 1024 * 1024;
/** The realm's display name (harness.ts creates the realm and starts the Runtime with it); the Runtime reports it, the page no longer shows it. */
const REALM_DISPLAY_NAME = 'Direct Journey';

test.describe.configure({ mode: 'serial' });
if (process.env.ASTRID_INSTALLED_EDITOR_CONFIG === '1') {
  installedTest(installedTitle, async ({ browserName }, info) => {
    expect(browserName).toBe('chromium');
    expect(path.basename(info.config.configFile!)).toBe('playwright.installed-editor.config.ts');
    const receipt = await installedCheckpoint(session => witnessEditor(session, info));
    // QJ-3 consumes this only after the dedicated reporter exits successfully.
    const file = info.outputPath('installed-editor.json');
    writeFileSync(file, JSON.stringify(receipt), { flag: 'wx', mode: 0o600 });
    await info.attach('installed-editor', { path: file, contentType: 'application/json' });
  });
}
// The direct prerequisite guard still applies to every existing test, even
// if the caller supplied the installed adapter's selection variable.
test.beforeEach(({ browserName }, info) => {
  if (info.title === installedTitle && browserName === 'chromium'
      && path.basename(info.config.configFile!) === 'playwright.installed-editor.config.ts') return;
  skipWhen('direct-journey-harness');
});

const speed = new SpeedTable();
let lastDownload: Buffer | undefined;

// ---------------------------------------------------------------------------------------------
// Helpers

interface PageResponse { status: number; headers: Record<string, string>; text: string }

/** fetch() executed inside the page, so CORS, preflights and local-network rules apply as in a real visit. */
async function pageFetch(page: Page, url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<PageResponse> {
  return page.evaluate(async ({ url, init }) => {
    const response = await fetch(url, init);
    return { status: response.status, headers: Object.fromEntries(response.headers.entries()), text: await response.text() };
  }, { url, init });
}

const json = <T = any>(response: PageResponse): T => JSON.parse(response.text);

async function openHostedPage(page: Page, harness: DirectHarness) {
  await page.goto(`${harness.origin}/__blank.html`);
}

function reportRss(what: string, baselineBytes: number, growthBytes: number) {
  const description = `${what}: Runtime RSS baseline ${(baselineBytes / 1048576).toFixed(0)} MB, peak growth ${(growthBytes / 1048576).toFixed(0)} MB (limit ${RUNTIME_RSS_GROWTH_LIMIT / 1048576} MB)`;
  test.info().annotations.push({ type: 'runtime-rss', description });
}

/**
 * Nothing rides in the URL: the visit opened the bare workspace route, and nothing is added to it but the editor's own
 * project and timeline selection (the editor writes that once it has picked a project). No hash, no token, no link.
 */
function expectBareUrl(page: Page, harness: DirectHarness) {
  const url = new URL(page.url());
  expect(url.origin).toBe(harness.origin);
  expect(url.pathname).toBe(APP_ENTRY_ROUTE);
  expect(url.hash).toBe('');
  expect([...url.searchParams.keys()].filter((key) => !['project', 'timeline'].includes(key))).toEqual([]);
}

/** The App's probe, as a raw request: `GET /api/runtime/v1/health` with the hosted Origin (or the given Origin and Host). */
function healthProbe(harness: DirectHarness, options: { origin?: string | null; host?: string; path?: string } = {}) {
  const headers: Record<string, string> = {};
  if (options.origin !== null) headers.Origin = options.origin ?? harness.origin;
  return rawRequest({ port: harness.doorPort, path: options.path ?? '/api/runtime/v1/health', headers, host: options.host });
}

// ---------------------------------------------------------------------------------------------
// 1. Zero-click connection

test.describe('zero-click connection (App)', () => {
  test('opening the hosted origin connects to the local Runtime with nothing in the URL', async ({ page, harness }) => {
    const doorRequests = await openApp(page, harness);
    await expectConnected(page);
    expectBareUrl(page, harness);
    // The probe is the existing health route under /api/runtime; there is no /v1/connect.
    expect(doorRequests.some((request) => request.startsWith('GET ') && request.endsWith('/api/runtime/v1/health'))).toBe(true);
    expect(doorRequests.some((request) => request.endsWith('/v1/connect'))).toBe(false);
    // Nothing about the connection is visible while it holds: the editor already shows the project.
    await expect(page.locator(UI.status)).toHaveText('Connected to Astrid');
    await expect(page.locator(UI.status)).toHaveClass(/sr-only/);
    await expect(page.getByText(harness.seed.projectName)).toBeVisible();
    await expect(page.getByText(/Connected ·/)).toHaveCount(0);
  });

  test('a reload stays connected', async ({ page, harness }) => {
    await openApp(page, harness);
    await expectConnected(page);
    await page.reload();
    await expectConnected(page);
    expectBareUrl(page, harness);
  });

  test('with Astrid stopped the panel offers the install line, then connects by itself once it starts', async ({ page, harness, context }) => {
    // grantPermissions replaces the origin's grants, so the local-network permission the fixture context holds is listed again.
    await context.grantPermissions(['clipboard-read', 'clipboard-write', LOCAL_NETWORK_PERMISSION], { origin: harness.origin });
    await harness.stopRuntime(); // the door goes with it
    try {
      await openApp(page, harness);
      await page.evaluate(() => { (window as unknown as { __noReload: boolean }).__noReload = true; });
      const panel = page.locator(UI.panel);
      await expect(panel).toBeVisible();
      await expect(panel.getByRole('code')).toHaveText('curl -fsSL https://astrid.haus/install | sh -s -- --yes');
      await panel.getByRole('button', { name: UI.copy }).click();
      await expect(panel.getByRole('button', { name: 'Command copied' })).toBeVisible();
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied).toBe('curl -fsSL https://astrid.haus/install | sh -s -- --yes');
      await harness.startRuntime();
      await expect(page.locator(UI.status)).toHaveAttribute('data-state', 'connected', { timeout: 20_000 });
      // The card shows that it worked, then leaves by itself once the editor beneath has opened.
      await expect(panel.getByText('Connected to Astrid')).toBeVisible();
      await expect(page.locator(UI.panel)).toHaveCount(0);
      expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true);
    } finally {
      await harness.resetToHealthy();
    }
  });
});

// The bare domain keeps its two faces: the public landing page for a first visit, the app for someone who has connected
// before (src/app/entryClassification.ts). Connecting to the Runtime for the first time is what makes a visitor a returning one.
test.describe('the bare domain (App)', () => {
  test('a first visit to the bare domain shows the landing page and sends nothing to the door', async ({ page, harness }) => {
    const doorRequests: string[] = [];
    page.on('request', (request) => { if (request.url().startsWith(`http://127.0.0.1:${DOOR_PORT}/`)) doorRequests.push(`${request.method()} ${request.url()}`); });
    const auditedBefore = harness.audit().length;
    await page.goto(`${harness.origin}/`);
    await expect(page.getByRole('heading', { level: 1, name: /creative limits/i })).toBeVisible();
    await page.waitForLoadState('load');
    expect(new URL(page.url()).pathname).toBe('/');
    await expect(page.locator(UI.panel)).toHaveCount(0);
    await expect(page.locator(UI.status)).toHaveCount(0);
    expect(doorRequests, 'the landing page does not talk to the local Runtime').toEqual([]);
    expect(harness.audit().length, 'the door saw nothing').toBe(auditedBefore);
  });

  test('the installer root URL enters the app, connects, and preserves its other URL parts', async ({ page, harness }) => {
    const doorRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().startsWith(`http://127.0.0.1:${DOOR_PORT}/`)) {
        doorRequests.push(`${request.method()} ${request.url()}`);
      }
    });

    const initialSearch = new URLSearchParams({
      connect: '1',
      project: harness.seed.projectId,
      timeline: harness.seed.timelineId,
      source: 'installer',
    });
    await page.goto(`${harness.origin}/?${initialSearch}#continue`);
    await expectConnected(page);
    await openSeededTimeline(page, harness);

    const url = new URL(page.url());
    expect(url.pathname).toBe(APP_ENTRY_ROUTE);
    const expectedSearch = new URLSearchParams({
      project: harness.seed.projectId,
      timeline: harness.seed.timelineId,
      source: 'installer',
    });
    expect(url.search).toBe(`?${expectedSearch}`);
    expect(url.hash).toBe('#continue');
    expect(doorRequests.some((request) => request.startsWith('GET ') && request.endsWith('/api/runtime/v1/health'))).toBe(true);
  });

  test('a returning visitor at the bare domain goes straight into the app and connects with no click', async ({ page, harness }) => {
    // Connecting once is what marks this browser as one that chose the app; the context (and its localStorage) is the same for both visits.
    await openApp(page, harness);
    await expectConnected(page);

    await page.goto(`${harness.origin}/`);
    await expect(page.locator(UI.status)).toHaveAttribute('data-state', 'connected');
    // Nothing is asked of the visitor: not the landing page, not the panel, no demo project that this Runtime does not have.
    await expect(page.getByRole('heading', { level: 1, name: /creative limits/i })).toHaveCount(0);
    await expect(page.locator(UI.panel)).toHaveCount(0);
    await openSeededTimeline(page, harness);
    await expect(page.getByText('Project not found')).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expectBareUrl(page, harness);
  });
});

test.describe('first time and returning panels (App)', () => {
  test('a fresh granted profile and a returning profile see the same single unanswered card', async ({ page, harness }) => {
    // Same context for both phases, so localStorage carries over; the fixture context is fresh, so nothing is remembered at the start.
    await harness.stopRuntime();
    try {
      await openApp(page, harness);
      const panel = page.locator(UI.panel);
      await expect(panel).toBeVisible();
      await expect(panel.getByRole('heading', { name: "Astrid isn't answering on this computer" })).toBeVisible();
      await expect(panel.getByText("Your coding agent can start it, or install it if it isn't there yet.")).toBeVisible();
      await expect(panel.getByRole('code')).toHaveText('curl -fsSL https://astrid.haus/install | sh -s -- --yes');
      await expect(panel.getByRole('button', { name: UI.copy })).toBeVisible();

      await harness.startRuntime();
      await expect(page.locator(UI.status)).toHaveAttribute('data-state', 'connected', { timeout: 20_000 });

      await harness.stopRuntime();
      await page.reload();
      await expect(panel.getByRole('heading', { name: "Astrid isn't answering on this computer" })).toBeVisible();
      await expect(panel.getByText("Your coding agent can start it, or install it if it isn't there yet.")).toBeVisible();
      await expect(panel.getByRole('button', { name: UI.copy })).toBeVisible();
      await expect(panel.getByRole('code')).toHaveText('curl -fsSL https://astrid.haus/install | sh -s -- --yes');
      await expect(panel.getByText('Set up Astrid on this computer')).toHaveCount(0);
    } finally {
      await harness.resetToHealthy();
    }
  });
});

// Fresh profiles see the permission explanation before any door request. The installer handoff starts the same prompt automatically.
test.describe('permission gate and readiness (App)', () => {
  test('a fresh profile sees the permission explanation before Connect asks Chrome, and the installer handoff still starts it', async ({ browser, harness }) => {
    const context = await browser.newContext({ storageState: harness.contextOptions.storageState }); // no grant: the permission reads `prompt`
    let promptOverride: Awaited<ReturnType<typeof setLocalNetworkPermission>> | undefined;
    try {
      const page = await context.newPage();
      const doorRequests = await openApp(page, harness);
      expect(await readLocalNetworkState(page)).toBe('prompt');
      const panel = page.locator(UI.panel);
      await expect(panel).toHaveAttribute('data-state', 'permission');
      await expect(panel.getByRole('heading', { name: 'Connect to Astrid on this computer' })).toBeVisible();
      await expect(panel.getByText('Chrome will ask to let astrid.haus reach Astrid on this computer. Choose Allow.')).toBeVisible();
      await expect(panel.getByRole('button', { name: UI.connect })).toBeVisible();
      await expect(panel.getByRole('code')).toHaveCount(0);
      expect(doorRequests, 'a fresh profile does not probe the door before Connect').toEqual([]);

      // Connect asks Chrome. Chrome holds the door request until the person answers its prompt, and headless
      // Chromium has no prompt (it fails the request instead, leaving the permission screen in place), so the test holds the request
      // the way the prompt does and releases it with the grant.
      const heldRequests: Route[] = [];
      let promptOpen = true;
      await page.route(`http://127.0.0.1:${DOOR_PORT}/**`, (route) => (promptOpen ? void heldRequests.push(route) : void route.continue()));
      await panel.getByRole('button', { name: UI.connect }).click();
      await expect(panel).toHaveAttribute('data-state', 'pending');
      await expect(panel.getByRole('heading', { name: 'Choose Allow in Chrome' })).toBeVisible();
      await expect.poll(() => heldRequests.length, { message: 'Connect asked the door while Chrome’s prompt is open' }).toBeGreaterThan(0);
      promptOpen = false;
      await context.grantPermissions([LOCAL_NETWORK_PERMISSION], { origin: harness.origin });
      await Promise.all(heldRequests.splice(0).map((route) => route.continue().catch(() => undefined)));
      await expectConnected(page);
      expect(doorRequests.length).toBeGreaterThan(0);

      // Clearing the grant simulates a fresh permission prompt for the installer handoff. Its URL flag starts Connect itself.
      await context.clearPermissions();
      await page.goto(`${harness.origin}/__blank.html?permission=prompt`);
      promptOverride = await setLocalNetworkPermission(browser, page, harness.origin, 'prompt');
      expect(await readLocalNetworkState(page)).toBe('prompt');
      const installerRequests: Route[] = [];
      let installerPromptOpen = true;
      await page.unroute(`http://127.0.0.1:${DOOR_PORT}/**`);
      await page.route(`http://127.0.0.1:${DOOR_PORT}/**`, (route) => (installerPromptOpen ? void installerRequests.push(route) : void route.continue()));
      await page.goto(`${harness.origin}/?connect=1#continue`);
      await expect(page.locator(UI.panel)).toHaveAttribute('data-state', 'pending');
      await expect(page.locator(UI.panel).getByRole('heading', { name: 'Choose Allow in Chrome' })).toBeVisible();
      await expect.poll(() => installerRequests.length, { message: 'the installer handoff starts the permission request' }).toBeGreaterThan(0);
      installerPromptOpen = false;
      await context.grantPermissions([LOCAL_NETWORK_PERMISSION], { origin: harness.origin });
      await Promise.all(installerRequests.splice(0).map((route) => route.continue().catch(() => undefined)));
      await expectConnected(page);
      expect(installerRequests.length).toBe(0);
    } finally {
      await promptOverride?.detach().catch(() => {});
      await context.close();
    }
  });

  test('a denied local-network permission shows how to allow Astrid in Chrome', async ({ browser, harness }, testInfo) => {
    const context = await browser.newContext({ storageState: harness.contextOptions.storageState });
    let override: Awaited<ReturnType<typeof setLocalNetworkPermission>> | undefined;
    try {
      const page = await context.newPage();
      // Browser.setPermission needs the browser context id, which Playwright does not expose: support/permission.ts reads it
      // from this page's target, so the page first goes to a URL that is its own.
      await page.goto(`${harness.origin}/__blank.html?permission=denied`);
      override = await setLocalNetworkPermission(browser, page, harness.origin, 'denied');
      expect(await readLocalNetworkState(page)).toBe('denied');
      const doorRequests = await openApp(page, harness);
      const panel = page.locator(UI.panel);
      await expect(panel.getByRole('heading', { name: 'Allow Astrid in Chrome' })).toBeVisible();
      await expect(panel.getByText('Local network access')).toBeVisible();
      await expect(panel.getByText('Come back here and it opens by itself.')).toBeVisible();
      await expect(panel.getByText('Connect Astrid on this computer')).toHaveCount(0);
      expect(doorRequests, 'a denied permission is not retried as if nothing were listening').toEqual([]);
      // Phone width (CP3): the steps wrap inside the card instead of scrolling the page sideways.
      await page.setViewportSize({ width: 360, height: 740 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await testInfo.attach('panel-blocked-360.png', { body: await page.screenshot(), contentType: 'image/png' });
    } finally {
      await override?.detach().catch(() => {});
      await context.close();
    }
  });

  test('G1 browser half: a door that listens before Astrid is ready shows one unanswered card, then connects by itself', async ({ page, harness }) => {
    // Listening is not readiness: without the product credential the door answers `runtime_unavailable`, as it does
    // between the daemon starting and `astrid-runtime up` provisioning that credential.
    harness.withdrawProductCredential();
    try {
      await openApp(page, harness);
      await page.evaluate(() => { (window as unknown as { __noReload: boolean }).__noReload = true; });
      const panel = page.locator(UI.panel);
      await expect(panel.getByRole('heading', { name: "Astrid isn't answering on this computer" })).toBeVisible();
      await expect(panel.getByText("Your coding agent can start it, or install it if it isn't there yet.")).toBeVisible();
      await expect(panel.getByText('Set up Astrid on this computer')).toHaveCount(0);
      await expect(panel).not.toContainText(/Runtime|workspace|realm|gateway|door|reload/i);
      const notReadyReadings = harness.audit().filter((entry) => entry.path === '/v1/health' && entry.status === 503).length;
      expect(notReadyReadings, 'the listening door answered the health checks it could not serve yet').toBeGreaterThan(0);
      harness.restoreProductCredential();
      await expect(page.locator(UI.status)).toHaveAttribute('data-state', 'connected', { timeout: 20_000 });
      expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true);
      expect(harness.runtimeRunning).toBe(true);
    } finally {
      await harness.resetToHealthy();
    }
  });
});

// Revision 3 has no /v1/connect: the App probes the existing health route under /api/runtime with the hosted Origin as
// its only credential. These cases pin who the probe answers: the configured origin at Host 127.0.0.1:<port>, nobody else.
test.describe('probe through the door (door)', () => {
  test('answers the configured origin at /api/runtime/v1/health with the realm and Runtime instance', async ({ harness }) => {
    const response = await healthProbe(harness);
    expect(response.status).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe(harness.origin);
    expect(response.json()).toMatchObject({ status: 'ok', protocol: 'workspace.v1', runtime_instance_id: harness.runtimeInstanceId });
    const realm = await healthProbe(harness, { path: '/api/runtime/v1/realm' });
    expect(realm.status).toBe(200);
    expect(realm.json()).toMatchObject({ realm_id: harness.realmId, display_name: REALM_DISPLAY_NAME });
    // The Astrid prefix answers the same probe; neither answer carries a secret or a link.
    const astrid = await healthProbe(harness, { path: '/api/astrid/v1/health' });
    expect(astrid.status).toBe(200);
    for (const text of [response.text, realm.text, astrid.text]) {
      expect(text).not.toContain(harness.productToken);
      expect(text).not.toContain('/session/');
    }
  });

  test('refuses another origin', async ({ harness }) => {
    expect((await healthProbe(harness)).status).toBe(200);
    const refused = await healthProbe(harness, { origin: harness.otherOrigin });
    expect(refused.status).toBe(403);
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
    expect(refused.text).not.toContain(harness.runtimeInstanceId);
    expect(refused.text).not.toContain(harness.realmId);
  });

  test('refuses a rebinding Host, including localhost', async ({ harness }) => {
    expect((await healthProbe(harness)).status).toBe(200);
    const port = harness.doorPort;
    for (const host of [`evil.test:${port}`, '127.0.0.1', 'localhost', `localhost:${port}`, `[::1]:${port}`, `127.0.0.1:${port + 1}`, `127.0.0.1.evil.test:${port}`]) {
      const refused = await healthProbe(harness, { host });
      expect(refused.status, `Host ${host}`).toBe(403);
      expect(refused.json().error, `Host ${host}`).toBe('invalid_host');
      expect(refused.text).not.toContain(harness.runtimeInstanceId);
    }
  });

  test('refuses a request without an Origin', async ({ harness }) => {
    expect((await healthProbe(harness)).status).toBe(200);
    const refused = await healthProbe(harness, { origin: null });
    expect(refused.status).toBe(403);
    expect(refused.json().error).toBe('hosted_origin_required');
    expect(refused.text).not.toContain(harness.runtimeInstanceId);
  });
});

// ---------------------------------------------------------------------------------------------
// 2. Core journey

test.describe('core journey', () => {
  test('App: open the seeded project, edit, save, reload byte-identical', async ({ page, harness }) => {
    await openApp(page, harness);
    await expectConnected(page);
    await openSeededTimeline(page, harness);
    const headBefore = await currentHead(harness);
    await editFirstTrackName(page, 'Edited in the App');
    // The editor saves by itself: the Runtime's head moves to the revision the App published.
    await expect.poll(() => currentHead(harness), { timeout: 20_000 }).not.toBe(headBefore);
    const before = await revisionBody(harness, await currentHead(harness));
    await page.reload();
    await expectConnected(page);
    await openSeededTimeline(page, harness);
    await expect(firstTrackName(page)).toHaveValue('Edited in the App');
    const after = await revisionBody(harness, await currentHead(harness));
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
  });

  test('App: a second writer saves first, the App shows the conflict and keeps the draft', async ({ page, harness }) => {
    await openApp(page, harness);
    await expectConnected(page);
    await openSeededTimeline(page, harness);
    const { projectId, timelineId } = harness.seed;
    const base = (await harness.runtimeJson<{ head: { revision_id: string; publication_id: string } }>('GET', `/v1/projects/${projectId}/timelines/${timelineId}/commits?limit=1`)).body.head;
    // Hold the App's own commit until the competing write has landed, so both writers start from the same head.
    let releaseAppCommit!: () => void;
    const appCommitHeld = new Promise<void>((resolve) => { releaseAppCommit = resolve; });
    let appCommitIntercepted!: () => void;
    const intercepted = new Promise<void>((resolve) => { appCommitIntercepted = resolve; });
    await page.route(/\/timelines\/[^/]+\/commit$/, async (route) => { appCommitIntercepted(); await appCommitHeld; await route.continue(); });
    await editFirstTrackName(page, 'Draft from the first writer');
    // Handshake: the App's commit must be held in the route before the competing write is published.
    await intercepted;
    // The second writer edits the same field (track V1's label) through a guarded /commit against the same base.
    const second = await harness.runtimeJson<{ data: { accepted_revision_id: string } }>('POST', `/v1/projects/${projectId}/timelines/${timelineId}/commit`, {
      api_version: 1, project_id: projectId, timeline_id: timelineId,
      base_revision_id: base.revision_id, base_publication_id: base.publication_id,
      commands: [{ schema_version: 1, op: 'track.set', version: '1', select: 'parent/track:V1', args: { values: { label: 'Second writer' }, clear: [] } }],
    });
    expect(second.status).toBe(200);
    releaseAppCommit();
    const conflict = page.getByRole('alertdialog', { name: 'This timeline changed somewhere else' });
    await expect(conflict).toBeVisible({ timeout: 20_000 });
    await expect(conflict.getByText('Keep your changes, or switch to the latest version.')).toBeVisible();
    await expect(conflict.getByRole('button', { name: 'Keep my changes' })).toBeVisible();
    await expect(conflict.getByRole('button', { name: 'Use latest version' })).toBeVisible();
    // The dialog is modal, so the editor behind it is hidden from the accessibility tree but still holds the draft.
    const draftField = page.getByRole('textbox', { name: 'Track name', includeHidden: true }).first();
    await expect(draftField).toHaveValue('Draft from the first writer');
    // The stale save was refused, not applied: the second writer's revision is still the head.
    expect(await currentHead(harness)).toBe(second.body.data.accepted_revision_id);
  });

  test('through the hosted origin: open, read the timeline, save with the expected head, reload byte-identical', async ({ page, harness }) => {
    const { projectId, timelineId } = harness.seed;
    await openHostedPage(page, harness);
    const call = (suffix: string, init?: Parameters<typeof pageFetch>[2]) => pageFetch(page, `${harness.doorBase}${suffix}`, init);

    const projects = await call('/v1/projects?limit=100');
    expect(projects.status).toBe(200);
    expect(json(projects).items.map((item: any) => item.project_id)).toContain(projectId);

    const inspectPath = `/v1/projects/${projectId}/timelines/${timelineId}/inspect`;
    const read = await call(inspectPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(read.status).toBe(200);
    const direct = await harness.runtimeFetch(inspectPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(read.text).toBe(await direct.text());

    const pin = json(await call(`/v1/projects/${projectId}/timelines/${timelineId}/commits?limit=1`)).head;
    // The composition name is a field of the parent: read its current value from the head document, and guard the set with it.
    const headDoc = await revisionBody(harness, pin.revision_id);
    const currentName = headDoc.payload?.name;
    const saved = await call(`/v1/projects/${projectId}/timelines/${timelineId}/commit`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify({ api_version: 1, project_id: projectId, timeline_id: timelineId, base_revision_id: pin.revision_id, base_publication_id: pin.publication_id,
        commands: [{ schema_version: 1, op: 'doc.patch', version: '1', select: null, created: [], args: { changes: [{ op: 'set', ref: 'parent', path: ['name'],
          before: currentName === undefined ? { state: 'absent' } : { state: 'present', value: currentName }, value: 'Main (edited through the door)' }] } }] }),
    });
    expect(saved.status, saved.text).toBe(200);
    const newHead: string = json(saved).data.accepted_revision_id;
    expect(newHead).not.toBe(pin.revision_id);

    const revisionPath = `/v1/projects/${projectId}/timelines/${timelineId}/composition-revisions/${newHead}`;
    const beforeReload = await call(revisionPath);
    expect(beforeReload.status).toBe(200);
    // The composition name, read from the Runtime after the save: exactly the value the guarded doc.patch set.
    expect(json(beforeReload).payload?.name).toBe('Main (edited through the door)');
    const afterReadInspect = await call(inspectPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });

    await page.reload();
    const afterReload = await call(revisionPath);
    expect(afterReload.text).toBe(beforeReload.text);
    expect((await call(inspectPath, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).text).toBe(afterReadInspect.text);
    // And the bytes the Runtime holds are the same bytes the page saw.
    expect(await (await harness.runtimeFetch(revisionPath)).text()).toBe(afterReload.text);
  });

  test('through the hosted origin: a second writer saves first, the stale save is refused and the first writer keeps its draft', async ({ page, harness }) => {
    const { projectId, timelineId } = harness.seed;
    await openHostedPage(page, harness);
    const commitUrl = `${harness.doorBase}/v1/projects/${projectId}/timelines/${timelineId}/commit`;
    const base = (await harness.runtimeJson<{ head: { revision_id: string; publication_id: string } }>('GET', `/v1/projects/${projectId}/timelines/${timelineId}/commits?limit=1`)).body.head;
    // A guarded commit of one track-label edit against the head this writer read.
    const commit = (label: string, pin: { revision_id: string; publication_id: string }) => ({
      api_version: 1, project_id: projectId, timeline_id: timelineId,
      base_revision_id: pin.revision_id, base_publication_id: pin.publication_id,
      commands: [{ schema_version: 1, op: 'track.set', version: '1', select: 'parent/track:V1', args: { values: { label }, clear: [] } }],
    });
    const draft = commit('First writer draft', base); // held by the caller

    // A unique competing label: a label a sibling already left would be a no-op that Runtime merges (200, not a conflict).
    const second = await harness.runtimeJson<{ data: { accepted_revision_id: string }; receipt: { receipt_id: string } }>('POST', `/v1/projects/${projectId}/timelines/${timelineId}/commit`, commit(`Hosted second writer ${randomUUID()}`, base));
    expect(second.status).toBe(200);
    const secondHead = { revision_id: second.body.data.accepted_revision_id, publication_id: second.body.receipt.receipt_id };
    expect(secondHead.revision_id).not.toBe(base.revision_id);

    const refused = await pageFetch(page, commitUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'journey-stale-save' }, body: JSON.stringify(draft) });
    expect(refused.status).toBe(409);
    // The native conflict envelope: the track label is the conflicting address, and the current head is the second writer's.
    expect(json(refused).details).toMatchObject({ status: 'conflict', current: { revision_id: secondHead.revision_id } });
    expect(json(refused).details.conflicts).toEqual(expect.arrayContaining([expect.objectContaining({ ref: 'parent/track:V1', path: expect.arrayContaining(['label']) })]));
    // Nothing of the draft reached the Runtime; the draft object itself is untouched for a retry.
    expect(await currentHead(harness)).toBe(secondHead.revision_id);
    expect(draft.base_revision_id).toBe(base.revision_id);
    expect(draft.commands[0].args).toEqual({ values: { label: 'First writer draft' }, clear: [] });
    const rebased = await pageFetch(page, commitUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'journey-rebased-save' }, body: JSON.stringify(commit('First writer draft', secondHead)) });
    expect(rebased.status, rebased.text).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------
// 3. Media and big files

test.describe('media', () => {
  const objectUrl = (harness: DirectHarness, objectId: string) => `${harness.doorBase}/v1/objects/${encodeURIComponent(objectId)}`;

  test('an image element loads with crossorigin=anonymous (Origin), and without it is refused', async ({ page, harness }) => {
    await openHostedPage(page, harness);
    const src = objectUrl(harness, harness.seed.image.objectId);
    const load = (variant: 'cors' | 'plain' | 'referrer-origin') => page.evaluate(({ src, variant }) => new Promise<number[] | string>((resolve) => {
      const image = new Image();
      if (variant === 'cors') image.crossOrigin = 'anonymous';
      if (variant === 'referrer-origin') image.referrerPolicy = 'origin';
      image.onload = () => resolve([image.naturalWidth, image.naturalHeight]);
      image.onerror = () => resolve('error');
      image.src = `${src}?${variant}=1`;
    }), { src, variant });
    expect(await load('cors'), 'crossorigin=anonymous').toEqual([64, 48]);
    // Plan A D5: the default referrer policy sends no Referer on https -> http, and the door accepts no Referer in
    // place of Origin (A3.R removed that fallback), so media must say crossorigin; even a Referer sent on purpose is refused.
    expect(await load('plain'), 'no crossorigin attribute, default referrer policy').toBe('error');
    expect(await load('referrer-origin'), 'no crossorigin attribute, referrerpolicy=origin').toBe('error');
    const objectPath = `/v1/objects/${harness.seed.image.objectId}`;
    const served = await waitForAudit(harness, (entry) => entry.path === objectPath && entry.status === 200);
    expect(served.some((entry) => entry.origin === harness.origin)).toBe(true); // browser sent Origin
    expect(served.every((entry) => entry.origin === harness.origin), 'every success carried the hosted Origin').toBe(true);
    const refused = harness.audit().filter((entry) => entry.path === objectPath && entry.origin === null && entry.status === 403);
    expect(refused.length, 'the plain and the referrer-policy requests').toBe(2);
  });

  test('a video poster follows the video\'s crossorigin: with it the door sees Origin, without it the poster is refused', async ({ page, harness }) => {
    await openHostedPage(page, harness);
    const src = objectUrl(harness, harness.seed.image.objectId);
    const objectPath = `/v1/objects/${harness.seed.image.objectId}`;
    // The poster is an image the video element fetches, so the video's attribute decides whether it sends Origin.
    // Each variant is a fresh URL, and the door's audit entry for it is the one new request on this object.
    const posterRequest = async (variant: 'cors' | 'plain') => {
      const before = harness.audit().length;
      await page.evaluate(({ src, variant }) => {
        const video = document.createElement('video');
        if (variant === 'cors') video.crossOrigin = 'anonymous';
        video.poster = `${src}?poster-${variant}=1`;
        document.body.append(video);
      }, { src, variant });
      await expect.poll(() => harness.audit().slice(before).filter((entry) => entry.path === objectPath).length, { message: `the ${variant} poster reached the door` }).toBe(1);
      return harness.audit().slice(before).find((entry) => entry.path === objectPath)!;
    };
    expect(await posterRequest('cors'), 'poster of a video with crossorigin=anonymous').toMatchObject({ origin: harness.origin, status: 200 });
    expect(await posterRequest('plain'), 'poster of a video without crossorigin').toMatchObject({ origin: null, status: 403 });
  });

  test('a video loads, and seeking it is a 206 Range read', async ({ page, harness }) => {
    const { video } = harness.seed;
    skipWhen('direct-journey-ffmpeg');
    await openHostedPage(page, harness);
    const result = await page.evaluate(({ src }) => new Promise<{ duration: number; seekedTo: number } | string>((resolve) => {
      const element = document.createElement('video');
      element.crossOrigin = 'anonymous';
      element.muted = true;
      element.preload = 'auto';
      element.onerror = () => resolve(`error ${element.error?.code}`);
      element.onloadedmetadata = () => { element.currentTime = element.duration * 0.6; };
      element.onseeked = () => resolve({ duration: element.duration, seekedTo: element.currentTime });
      element.src = src;
      document.body.append(element);
    }), { src: objectUrl(harness, video.objectId) });
    expect(typeof result).toBe('object');
    const outcome = result as { duration: number; seekedTo: number };
    expect(outcome.duration).toBeGreaterThan(10);
    expect(outcome.seekedTo).toBeGreaterThan(5);
    const ranged = await waitForAudit(harness, (entry) => entry.path === `/v1/objects/${video.objectId}` && entry.status === 206);
    expect(ranged.length).toBeGreaterThan(0);
  });

  test('Range reads return 206 with the exact bytes, an unsatisfiable range is refused', async ({ page, harness }) => {
    const { video } = harness.seed;
    await openHostedPage(page, harness);
    const url = objectUrl(harness, video.objectId);
    const whole = Buffer.from(await (await harness.runtimeFetch(`/v1/objects/${encodeURIComponent(video.objectId)}`)).arrayBuffer());
    expect(sha256Hex(whole)).toBe(video.digest);

    const slice = await page.evaluate(async ({ url }) => {
      const response = await fetch(url, { headers: { Range: 'bytes=100-1123' } });
      const bytes = new Uint8Array(await response.arrayBuffer());
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      return { status: response.status, contentRange: response.headers.get('content-range'), acceptRanges: response.headers.get('accept-ranges'), length: bytes.length, digest: Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') };
    }, { url });
    expect(slice.status).toBe(206);
    expect(slice.contentRange).toBe(`bytes 100-1123/${whole.length}`);
    expect(slice.length).toBe(1024);
    expect(slice.digest).toBe(createHash('sha256').update(whole.subarray(100, 1124)).digest('hex'));

    const tail = await pageFetch(page, url, { headers: { Range: 'bytes=-64' } });
    expect(tail.status).toBe(206);
    expect(tail.headers['content-range']).toBe(`bytes ${whole.length - 64}-${whole.length - 1}/${whole.length}`);
    const beyond = await pageFetch(page, url, { headers: { Range: `bytes=${whole.length + 10}-` } });
    expect(beyond.status).toBe(416);
  });

  test('a 60 MB download keeps its digest and the door streams it in bounded memory', async ({ page, harness }) => {
    const { big } = harness.seed;
    await openHostedPage(page, harness);
    const { result, growthBytes, baselineBytes } = await harness.withRssSampling(() => page.evaluate(async ({ url }) => {
      const response = await fetch(url);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      return { status: response.status, length: bytes.length, contentLength: response.headers.get('content-length'), digest: `sha256:${Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')}` };
    }, { url: objectUrl(harness, big.objectId) }));
    expect(result.status).toBe(200);
    expect(result.length).toBe(BIG_DOWNLOAD_BYTES);
    expect(result.contentLength).toBe(String(BIG_DOWNLOAD_BYTES));
    expect(result.digest).toBe(big.digest);
    reportRss('60 MB download', baselineBytes, growthBytes);
    expect(growthBytes).toBeLessThan(RUNTIME_RSS_GROWTH_LIMIT);
  });

  test('a 200 MB upload from the page keeps its digest and the door streams it in bounded memory', async ({ page, harness }) => {
    await openHostedPage(page, harness);
    const { result, growthBytes, baselineBytes } = await harness.withRssSampling(() => page.evaluate(async ({ url, bytes, projectUrl }) => {
      const chunk = new Uint8Array(1024 * 1024);
      const parts: Uint8Array[] = [];
      for (let i = 0; i < bytes / chunk.length; i++) {
        const part = new Uint8Array(chunk.length);
        for (let offset = 0; offset < part.length; offset += 65536) crypto.getRandomValues(part.subarray(offset, offset + 65536));
        parts.push(part);
      }
      const blob = new Blob(parts as BlobPart[], { type: 'application/octet-stream' });
      const expected = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
      const response = await fetch(`${url}${projectUrl}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'Idempotency-Key': crypto.randomUUID(), 'X-Original-Name': 'upload-200mb.bin' }, body: blob });
      const body = await response.json();
      return { status: response.status, digest: body?.data?.digest, size: body?.data?.size, expected: `sha256:${Array.from(expected, (b) => b.toString(16).padStart(2, '0')).join('')}` };
    }, { url: harness.doorBase, bytes: BIG_UPLOAD_BYTES, projectUrl: `/v1/projects/${harness.seed.projectId}/objects` }));
    expect(result.status).toBe(201);
    expect(result.size).toBe(BIG_UPLOAD_BYTES);
    expect(result.digest).toBe(result.expected);
    reportRss('200 MB upload', baselineBytes, growthBytes);
    expect(growthBytes).toBeLessThan(RUNTIME_RSS_GROWTH_LIMIT);
    // The Runtime holds exactly those bytes.
    const stored = await harness.runtimeFetch(`/v1/objects/${encodeURIComponent(result.digest)}`, { method: 'HEAD' });
    expect(stored.status).toBe(200);
    expect(stored.headers.get('content-length')).toBe(String(BIG_UPLOAD_BYTES));
  });
});

// ---------------------------------------------------------------------------------------------
// 4. Restarts

test.describe('restarts', () => {
  test.afterEach(async ({ harness }) => { await harness.resetToHealthy(); });

  test('the Runtime comes back on a new port with the same realm, data and credential', async ({ harness }) => {
    const { oldPort, oldInstanceId } = await harness.restartRuntime();
    expect(harness.runtimePort).not.toBe(oldPort);
    expect(harness.runtimeInstanceId).not.toBe(oldInstanceId);
    const realm = await harness.runtimeJson('GET', '/v1/realm');
    expect(realm.status).toBe(200);
    expect(JSON.stringify(realm.body)).toContain(harness.realmId);
    const projects = await harness.runtimeJson('GET', '/v1/projects?limit=100');
    expect(projects.body.items.map((item: any) => item.project_id)).toContain(harness.seed.projectId);
    const image = await harness.runtimeFetch(`/v1/objects/${encodeURIComponent(harness.seed.image.objectId)}`);
    expect(sha256Hex(Buffer.from(await image.arrayBuffer()))).toBe(harness.seed.image.digest);
  });

  test('the door comes back on its fixed port when the Runtime restarts on a new one', async ({ harness }) => {
    await harness.restartRuntime();
    const response = await harness.doorRequest('/v1/health');
    expect(response.status).toBe(200);
    expect(response.json().runtime_instance_id).toBe(harness.runtimeInstanceId);
  });

  test('App: an Astrid restart on a new port reloads by itself, and the draft is delivered only after its outbox bytes survive', async ({ page, harness }) => {
    await openApp(page, harness);
    await expectConnected(page);
    await openSeededTimeline(page, harness);
    const headBefore = await currentHead(harness);
    const hold = await holdTimelineSaves(page);
    await editFirstTrackName(page, 'Draft kept across the restart');
    await expect.poll(() => hold.requests.length, { timeout: 20_000 }).toBeGreaterThan(0);
    const sentBody = hold.requests[0].postData()!;
    const sentKey = hold.requests[0].headers()['idempotency-key'];
    const retained = (await commandOutboxes(page, harness.seed.timelineId))
      .find((owner) => owner.pending?.request.key === sentKey)!;
    expect(retained.pending!.request.body).toBe(sentBody);
    // A mark on this page: the App's own reload replaces the page and clears it.
    await page.evaluate(() => { (window as unknown as { __beforeRestart: boolean }).__beforeRestart = true; });

    // The Runtime comes back as a new instance on a new port. The App detects it and reloads by itself
    // (RuntimeConnectionPill.tsx:64-72; draftSafeReload.ts:130-145 flushes and preserves the draft before navigating).
    const instanceBefore = harness.runtimeInstanceId;
    await harness.restartRuntime();
    expect(harness.runtimeInstanceId, 'the Runtime came back as a new instance').not.toBe(instanceBefore);
    // The test-owned route is not a socket to the stopped Runtime: it stays pending forever unless we abort it.
    // Let the old save settle so the guarded automatic reload can preserve it. Recovery delivery remains held.
    await expect(page.getByRole('heading', { name: 'Astrid restarted' })).toBeVisible({ timeout: 20_000 });
    await hold.abortHeld();
    await page.waitForFunction(() => !(window as unknown as { __beforeRestart?: boolean }).__beforeRestart, undefined, { timeout: 60_000 });
    await expectConnected(page);
    await expect(page.getByRole('heading', { name: 'Astrid restarted' })).toHaveCount(0);

    // Native recovery: the retained owner's outbox holds the exact bytes and key the old page sent, and nothing reached the
    // Runtime yet. The recovery delivery is held by the same gate, so it cannot go before these bytes are verified.
    await expect.poll(async () => (await commandOutboxes(page, harness.seed.timelineId))
      .find((owner) => owner.ownerId === retained.ownerId)?.pending?.request, { timeout: 30_000 }).toEqual(retained.pending!.request);
    expect(await currentHead(harness)).toBe(headBefore);
    await openSeededTimeline(page, harness);
    await expect.poll(() => hold.requests.length, { timeout: 30_000 }).toBeGreaterThan(1);
    expect(hold.requests.slice(1).every((request) => request.postData() === sentBody
      && request.headers()['idempotency-key'] === sentKey), 'recovery sends only the retained bytes and key').toBe(true);

    // Recovery delivery is allowed: the draft reaches the Runtime and the editor shows it.
    await hold.release(true);
    await expect.poll(() => currentHead(harness), { timeout: 20_000 }).not.toBe(headBefore);
    await expect(firstTrackName(page)).toHaveValue('Draft kept across the restart');
  });

  test('App: a stale-build reload waits for a durable timeline save before reloading', async ({ page, harness }) => {
    await page.route('**/build.json', route => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify({ app: 'older-or-newer-app-build', release: 0 }) }));
    await openApp(page, harness);
    await expectConnected(page);
    await openSeededTimeline(page, harness);
    const headBefore = await currentHead(harness);
    const reloadButton = page.getByRole('status').getByRole('button', { name: 'Reload' });
    await expect(reloadButton).toBeVisible();
    const hold = await holdTimelineSaves(page);
    await page.evaluate(() => { (window as unknown as { __noReload: boolean }).__noReload = true; });
    await editFirstTrackName(page, 'Saved before App reload');
    await reloadButton.click();
    await expect.poll(() => hold.requests.length, { timeout: 20_000 }).toBeGreaterThan(0);
    await expect(page.getByRole('status').getByRole('button', { name: 'Saving drafts…' })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload), 'reload waits while the save is unacknowledged').toBe(true);
    const pageReload = page.waitForNavigation({ waitUntil: 'domcontentloaded' });
    await hold.release(true);
    await pageReload;
    await expectConnected(page);
    await openSeededTimeline(page, harness);
    await expect.poll(() => currentHead(harness), { timeout: 20_000 }).not.toBe(headBefore);
    await expect(firstTrackName(page)).toHaveValue('Saved before App reload');
    await expect(page.getByRole('alert').filter({ hasText: 'You have unsaved changes' })).toHaveCount(0);
    await page.unroute('**/build.json');
  });

  test('App: a stale-build reload stays open and shows an error when timeline persistence fails', async ({ page, harness }) => {
    await page.route('**/build.json', route => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify({ app: 'older-or-newer-app-build', release: 0 }) }));
    await openApp(page, harness);
    await expectConnected(page);
    await openSeededTimeline(page, harness);
    const headBefore = await currentHead(harness);
    await page.route(/\/timelines\/[^/]+\/commit$/, async route => {
      if (route.request().method() === 'POST') return route.abort('failed');
      return route.fallback();
    });
    // Reload may fall back to a verified local draft when the Runtime cannot
    // acknowledge. Fail that durable boundary too, while leaving outbox storage
    // and readonly inspection available. A transport abort alone allows reload.
    await page.evaluate(() => {
      const transaction = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
        if (this.name === 'astrid.timeline-drafts' && args[1] === 'readwrite') {
          throw new DOMException('Injected timeline persistence failure', 'QuotaExceededError');
        }
        return transaction.apply(this, args);
      };
    });
    await page.evaluate(() => { (window as unknown as { __noReload: boolean }).__noReload = true; });
    await editFirstTrackName(page, 'Keep this unsaved draft');
    const reloadButton = page.getByRole('status').getByRole('button', { name: 'Reload' });
    await expect(reloadButton).toBeVisible();
    await reloadButton.click();
    const reloadError = page.getByRole('alert').filter({ hasText: 'Could not safely reload' });
    await expect(reloadError).toContainText('Timeline owner: Injected timeline persistence failure');
    expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload), 'failed persistence prevents navigation').toBe(true);
    await expect(firstTrackName(page)).toHaveValue('Keep this unsaved draft');
    expect(await currentHead(harness)).toBe(headBefore);
    await page.unroute('**/build.json');
  });

  test('App: Astrid stopping while the page is connected shows "Astrid stopped", and the card clears by itself when it is back', async ({ page, harness }) => {
    await openApp(page, harness);
    await expectConnected(page);
    await page.evaluate(() => { (window as unknown as { __noReload: boolean }).__noReload = true; });

    // The same Runtime stops being usable and becomes usable again: a Runtime that restarts is a new instance and
    // shows the restart card (above), so this is its door losing the product credential and getting it back.
    harness.withdrawProductCredential();
    try {
      await expect(page.getByRole('heading', { name: 'Astrid stopped' })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText('Give these instructions to your coding agent to start Astrid again. Your changes are kept.')).toBeVisible();
      await expect(page.getByRole('button', { name: UI.copy })).toBeVisible();
      // The status no longer claims "Connected", and the editor's own technical recovery card is not there.
      await expect(page.locator(UI.status)).toHaveAttribute('data-state', 'stopped');
      await expect(page.locator(UI.status)).not.toContainText('Connected');
      await expect(page.getByText('Workspace connection unavailable')).toHaveCount(0);
      harness.restoreProductCredential();
      await expect(page.getByRole('heading', { name: 'Astrid stopped' })).toHaveCount(0, { timeout: 20_000 });
      await expectConnected(page);
      expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload), 'the page carries on without a reload').toBe(true);
    } finally {
      await harness.resetToHealthy();
    }
  });

  test('a stopped Runtime takes its door with it (Node and the page are refused); started again it serves on the same fixed port', async ({ page, harness }) => {
    await openHostedPage(page, harness);
    const before = harness.doorBase;
    await harness.stopRuntime();
    await expect(rawRequest({ port: harness.doorPort, path: '/api/runtime/v1/health', headers: { Origin: harness.origin } })).rejects.toMatchObject({ code: 'ECONNREFUSED' });
    const fromPage = await page.evaluate(async (url) => { try { await fetch(url); return 'responded'; } catch { return 'failed'; } }, `${before}/v1/health`);
    expect(fromPage).toBe('failed');

    await harness.startRuntime();
    expect(harness.doorBase).toBe(before);
    expect(new URL(before).port).toBe(String(DOOR_PORT));
    const health = await pageFetch(page, `${before}/v1/health`);
    expect(health.status).toBe(200);
    expect(json(health).runtime_instance_id).toBe(harness.runtimeInstanceId);
    const projects = await harness.doorRequest('/v1/projects?limit=100');
    expect(projects.json().items.map((item: any) => item.project_id)).toContain(harness.seed.projectId);
  });
});

// ---------------------------------------------------------------------------------------------
// 5. Security

test.describe('security', () => {
  test('another origin is refused by the door (Node) and cannot read anything from a page', async ({ page, harness }) => {
    const refused = await harness.doorRequest('/v1/projects?limit=100', { origin: harness.otherOrigin });
    expect(refused.status).toBe(403);
    expect(refused.json().error).toBe('hosted_origin_required');
    expect(refused.headers['access-control-allow-origin']).toBeUndefined();
    expect(refused.text).not.toContain(harness.seed.projectId);
    const sameSite = await harness.doorRequest('/v1/projects?limit=100', { origin: `https://${'astrid.test'}.evil.test:${harness.originPort}` });
    expect(sameSite.status).toBe(403);
    const plainHttp = await harness.doorRequest('/v1/projects?limit=100', { origin: harness.origin.replace('https:', 'http:') });
    expect(plainHttp.status).toBe(403);

    // A page on another origin: the browser may send the request, but the page can read nothing back.
    await page.goto(`${harness.otherOrigin}/__blank.html`);
    const outcomes = await page.evaluate(async (base) => {
      const results: Record<string, string> = {};
      try { await fetch(`${base}/v1/projects?limit=100`); results.cors = 'responded'; } catch { results.cors = 'blocked'; }
      try { const response = await fetch(`${base}/v1/projects?limit=100`, { mode: 'no-cors' }); results.noCors = `${response.type}/${response.status}`; } catch { results.noCors = 'blocked'; }
      return results;
    }, harness.doorBase);
    expect(outcomes.cors).toBe('blocked');
    expect(['blocked', 'opaque/0']).toContain(outcomes.noCors);
    const fromEvil = harness.audit().filter((entry) => entry.origin === harness.otherOrigin);
    expect(fromEvil.every((entry) => entry.status === 403)).toBe(true);
    // The no-cors request carries no Origin and a foreign Referer: it must not have reached the Runtime either.
    expect(harness.audit().filter((entry) => entry.origin === null && entry.path.startsWith('/v1/projects') && entry.status === 200)).toHaveLength(0);
  });

  test('a rebinding Host is refused on the product routes', async ({ harness }) => {
    const port = harness.doorPort;
    for (const host of [`evil.test:${port}`, `127.0.0.1.evil.test:${port}`, '127.0.0.1', 'localhost', `localhost:${port}`, `127.0.0.1:${port + 1}`, `[::1]:${port}`, `astrid.test:${port}`]) {
      for (const requestPath of ['/api/runtime/v1/health', '/api/astrid/v1/health']) {
        const refused = await harness.doorRequest(requestPath, { host, fromRoot: true });
        expect(refused.status, `Host ${host} ${requestPath}`).toBe(403);
        expect(refused.json().error).toBe('invalid_host');
      }
    }
    expect((await harness.doorRequest('/v1/health', { host: `127.0.0.1:${port}` })).status).toBe(200);
  });

  test('the old /session/ paths and paths outside /api/runtime and /api/astrid are refused', async ({ harness }) => {
    const port = harness.doorPort;
    const capability = 'A'.repeat(43);
    for (const requestPath of ['/v1/health', '/v1/connect', `/session/${capability}/api/runtime/v1/health`, `/session/${capability}/api/astrid/v1/health`, '/session//api/runtime/v1/health', '/api/runtime', '/api/runtime/', '/api/other/v1/health', '/']) {
      // The hosted origin gets a plain 404 from the door, so the refusals below are the Origin check and not a missing route.
      const own = await rawRequest({ port, path: requestPath, headers: { Origin: harness.origin } });
      expect(own.status, requestPath).toBe(404);
      expect(own.json().error).toBe('route_not_allowed');
      // Another origin, or none, is refused before the route is looked at: it learns nothing about which paths exist.
      const foreign = await rawRequest({ port, path: requestPath, headers: { Origin: harness.otherOrigin } });
      expect(foreign.status, `another origin ${requestPath}`).toBe(403);
      expect(foreign.json().error).toBe('hosted_origin_required');
      expect(foreign.headers['access-control-allow-origin']).toBeUndefined();
      expect((await rawRequest({ port, path: requestPath })).status, `no origin ${requestPath}`).toBe(403);
    }
    // The control: the product paths themselves are served for the same origin.
    for (const requestPath of ['/api/runtime/v1/health', '/api/astrid/v1/health']) {
      expect((await rawRequest({ port, path: requestPath, headers: { Origin: harness.origin } })).status, requestPath).toBe(200);
    }
  });

  test('admin, worker, credential, compose, ACP and unlisted routes are refused with the right origin', async ({ harness }) => {
    const refusals: Array<[string, string]> = [
      ['POST', '/v1/credentials'], ['GET', '/v1/credentials'],
      ['POST', '/v1/doctor'], ['GET', '/v1/doctor'], ['POST', '/v1/backup'], ['POST', '/v1/restore'], ['POST', '/v1/export'],
      ['POST', '/v1/realm/tombstone'], ['POST', '/v1/realm/purge'], ['POST', '/v1/realm/recover'],
      ['POST', '/v1/tasks/claim'], ['POST', '/v1/attempts/x/complete'], ['GET', '/v1/executors'], ['POST', '/v1/executors/register'],
      ['POST', '/v1/recovery/x'], ['POST', '/v1/control/local-worker/start'],
      ['DELETE', '/v1/projects/abc'], ['PUT', '/v1/projects'], ['GET', '/v1/health/../doctor'],
      ['GET', '/v1/projects/%2e%2e/doctor'], ['GET', '/v1/projects/a%252fb'], ['GET', '/v1/projects/a%2fb'], ['GET', '//v1/health'],
    ];
    for (const [method, requestPath] of refusals) {
      const init = { method, headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : '{}' };
      const response = await harness.doorRequest(requestPath, init);
      expect(response.status, `${method} ${requestPath}`).toBe(404);
      expect(response.json().error).toBe('route_not_allowed');
      // Beside the 404 for the hosted origin: another origin and no origin are refused by the Origin check, whatever the route.
      expect((await harness.doorRequest(requestPath, { ...init, origin: harness.otherOrigin })).status, `another origin ${method} ${requestPath}`).toBe(403);
      expect((await harness.doorRequest(requestPath, { ...init, origin: null })).status, `no origin ${method} ${requestPath}`).toBe(403);
    }
    // Compose is a local-dev route, and chat lives only under /api/astrid: neither is served here.
    const notServed: Array<[string, string]> = [
      ['POST', '/api/astrid/generation/compose'], ['POST', '/api/runtime/generation/compose'], ['POST', '/api/runtime/acp/connect'],
    ];
    for (const [method, requestPath] of notServed) {
      const init = { method, fromRoot: true, headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : '{}' };
      const response = await harness.doorRequest(requestPath, init);
      expect(response.status, `${method} ${requestPath}`).toBe(404);
      expect(response.json().error).toBe('route_not_allowed');
      expect((await harness.doorRequest(requestPath, { ...init, origin: harness.otherOrigin })).status, `another origin ${method} ${requestPath}`).toBe(403);
      expect((await harness.doorRequest(requestPath, { ...init, origin: null })).status, `no origin ${method} ${requestPath}`).toBe(403);
    }
    // Chat routes exist, but no chat service runs on this computer: a refusal the page can read and show calmly.
    for (const [method, requestPath] of [['POST', '/api/astrid/acp/connect'], ['GET', '/api/astrid/acp/health'], ['POST', '/api/astrid/acp/c1/rpc'], ['GET', '/api/astrid/acp/c1/events']] as const) {
      const init = { method, fromRoot: true, headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : '{}' };
      const response = await harness.doorRequest(requestPath, init);
      expect(response.status, `${method} ${requestPath}`).toBe(503);
      expect(response.json().error).toBe('acp_unavailable');
      expect(response.headers['access-control-allow-origin']).toBe(harness.origin);
      expect((await harness.doorRequest(requestPath, { ...init, origin: harness.otherOrigin })).status, `another origin ${method} ${requestPath}`).toBe(403);
    }
    // The door answered every one itself (404, 403 or 503) and still serves allowed routes.
    expect((await harness.doorRequest('/v1/projects?limit=1')).status).toBe(200);
    expect((await harness.runtimeJson('GET', '/v1/projects?limit=1')).status).toBe(200);
  });

  test('browser credentials, a foreign Referer and the Private Network preflight', async ({ harness }) => {
    const withAuthorization = await harness.doorRequest('/v1/health', { headers: { Authorization: `Bearer ${harness.productToken}` } });
    expect(withAuthorization.status).toBe(403);
    expect(withAuthorization.json().error).toBe('browser_credentials_forbidden');
    const withCookie = await harness.doorRequest('/v1/health', { headers: { Cookie: 'a=b' } });
    expect(withCookie.status).toBe(403);

    // A media-style request without Origin is refused, whatever its Referer: the hosted one included.
    const asMedia = (referer?: string) => harness.doorRequest(`/v1/objects/${encodeURIComponent(harness.seed.image.objectId)}`, { origin: null, headers: referer ? { Referer: referer } : {} });
    expect((await asMedia(`${harness.origin}/`)).status).toBe(403);
    expect((await asMedia(`${harness.origin}/tools/video-editor`)).status).toBe(403);
    expect((await asMedia(`${harness.otherOrigin}/`)).status).toBe(403);
    expect((await asMedia()).status).toBe(403);
    expect((await harness.doorRequest('/v1/projects', { origin: null, method: 'POST', headers: { Referer: `${harness.origin}/`, 'Content-Type': 'application/json' }, body: '{"name":"x"}' })).status).toBe(403);

    const preflight = (origin: string, requestHeaders: string) => harness.doorRequest('/v1/projects', {
      method: 'OPTIONS', origin,
      headers: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': requestHeaders, 'Access-Control-Request-Private-Network': 'true' },
    });
    const allowed = await preflight(harness.origin, 'content-type, idempotency-key');
    expect(allowed.status).toBe(204);
    expect(allowed.headers['access-control-allow-private-network']).toBe('true');
    expect(allowed.headers['access-control-allow-origin']).toBe(harness.origin);
    const foreign = await preflight(harness.otherOrigin, 'content-type');
    expect(foreign.status).toBe(403);
    expect(foreign.headers['access-control-allow-private-network']).toBeUndefined();
    expect((await preflight(harness.origin, 'authorization')).status).toBe(403);
    expect((await preflight(harness.origin, 'x-forwarded-for')).status).toBe(403);
  });

  test('from the hosted page, a request carrying an Authorization header cannot be sent', async ({ page, harness }) => {
    await openHostedPage(page, harness);
    const blocked = await page.evaluate(async (base) => {
      try { await fetch(`${base}/v1/projects`, { headers: { Authorization: 'Bearer owner' } }); return 'responded'; } catch { return 'blocked'; }
    }, harness.doorBase);
    expect(blocked).toBe('blocked');
  });
});

// ---------------------------------------------------------------------------------------------
// 6. Pack extensions on the hosted build (design D5a)

/**
 * The second timeline the harness seeds for the pack extensions (made here, after the cases that open the seeded timeline,
 * so none of them sees a second timeline). Opened by URL with canonical project and timeline IDs.
 */
async function openSeededTimelineByUrl(page: Page, harness: DirectHarness, seed: { projectSlug: string; timelineId: string }) {
  const doorRequests: string[] = [];
  page.on('request', (request) => { if (request.url().startsWith(`http://127.0.0.1:${DOOR_PORT}/`)) doorRequests.push(`${request.method()} ${request.url()}`); });
  await page.goto(`${harness.origin}${APP_ENTRY_ROUTE}?project=${encodeURIComponent(harness.seed.projectId)}&timeline=${encodeURIComponent(seed.timelineId)}`);
  await expectConnected(page);
  await expect(firstTrackName(page)).toBeVisible();
  return { seed, doorRequests };
}

async function openExtensionsTimeline(page: Page, harness: DirectHarness) {
  return openSeededTimelineByUrl(page, harness, await harness.seedExtensions());
}

// ---------------------------------------------------------------------------------------------
// Plan 06 PK-14: an installed pack's effect, live in the open editor

/** The fixture pack: `v1/` renders LIVE-EFFECT-V1; `v2-broken/` replaces its files with a manifest that fails validation. */
const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const LIVE_EFFECT_FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/packs/live-effect');
const LIVE_EFFECT_PACK_ID = 'live_effect';
const LIVE_EFFECT_EXTENSION_ID = 'com.astrid.test.live-effect';
const LIVE_EFFECT_EFFECT_ID = 'live-effect';
const LIVE_EFFECT_MARKER = 'LIVE-EFFECT-V1';

interface PacksCli { command: string; prefix: string[]; form: string; env: NodeJS.ProcessEnv }

/**
 * The Agent the journey drives (`ASTRID_PACKS_AGENT`, the Agent environment's `astrid` binary), always against the
 * harness's temporary packs root and a temporary HOME. The verbs are `astrid packs <verb>`; an Agent whose console
 * does not route `packs` falls back to the same verbs as `python -m astrid.core.pack.cli` from that environment
 * (Plan 06 PK-9 step 3), and the case records which form ran.
 */
function packsCli(harness: DirectHarness): PacksCli {
  const agent = process.env.ASTRID_PACKS_AGENT;
  if (!agent) throw new Error('Set ASTRID_PACKS_AGENT to the Agent environment\'s astrid binary (Plan 06 PK-14 AGENT_BIN)');
  mkdirSync(harness.agentHome, { recursive: true });
  // An exact environment: no ASTRID_PACKS_PATH, no real HOME, nothing from the runner beyond PATH, locale and TMPDIR.
  const env: NodeJS.ProcessEnv = { HOME: harness.agentHome, PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: process.env.LANG ?? 'C.UTF-8', TMPDIR: process.env.TMPDIR ?? '/tmp', NO_COLOR: '1' };
  const probe = spawnSync(agent, ['packs', '--help'], { cwd: harness.tmp, env, encoding: 'utf8', timeout: 120_000 });
  if (probe.status === 0 && /\badd\b/.test(probe.stdout) && /\bremove\b/.test(probe.stdout)) return { command: agent, prefix: ['packs'], form: `${agent} packs`, env };
  const python = path.join(path.dirname(agent), 'python');
  return { command: python, prefix: ['-m', 'astrid.core.pack.cli'], form: `${python} -m astrid.core.pack.cli`, env };
}

function runPacks(harness: DirectHarness, cli: PacksCli, args: string[], input = '') {
  const result = spawnSync(cli.command, [...cli.prefix, ...args], { cwd: harness.tmp, env: cli.env, input, encoding: 'utf8', timeout: 300_000 });
  const transcript = `$ ${cli.form} ${args.join(' ')}\nexit ${result.status}\n--- stdout\n${result.stdout}\n--- stderr\n${result.stderr}`;
  test.info().annotations.push({ type: 'packs-cli', description: transcript.slice(0, 4000) });
  return { status: result.status, transcript };
}

/**
 * The pinned browser build toolchain the Agent builds the pack's editor effect with (`packs add/update --toolchain`, Agent
 * S28 lock format, exactly these keys): this Node, the App's own esbuild 0.27.7 (`node_modules/esbuild/bin/esbuild`, whose
 * `lib/main.js` is the builder's pinned API) and the App build's shared-module lock. Written into the test's temporary dir.
 */
function liveEffectToolchain(harness: DirectHarness): string {
  const sha256File = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
  const esbuild = path.join(APP_ROOT, 'node_modules', 'esbuild', 'bin', 'esbuild');
  const esbuildVersion = JSON.parse(readFileSync(path.join(APP_ROOT, 'node_modules', 'esbuild', 'package.json'), 'utf8')).version as string;
  const sharedModulesLock = path.join(DIST_DIR, 'extension-shared-modules.json');
  if (!existsSync(sharedModulesLock)) throw new Error(`no App shared-module lock at ${sharedModulesLock}: build the App first`);
  const lock = {
    version: 1,
    node_path: process.execPath,
    node_version: process.version.replace(/^v/, ''),
    node_sha256: sha256File(process.execPath),
    esbuild_path: esbuild,
    esbuild_version: esbuildVersion,
    esbuild_sha256: sha256File(esbuild),
    shared_modules_lock: sharedModulesLock,
  };
  const file = path.join(harness.tmp, 'pk14-toolchain.json');
  writeFileSync(file, `${JSON.stringify(lock, null, 2)}\n`);
  test.info().annotations.push({ type: 'packs-toolchain', description: JSON.stringify(lock) });
  return file;
}

/** A temporary Git source with two commits: the fixture's v1, then v1 with the v2-broken files laid over it. */
function liveEffectSource(harness: DirectHarness): { source: string; v1: string; v2: string } {
  const source = path.join(harness.tmp, 'live-effect-source');
  mkdirSync(source, { recursive: true });
  const git = (...args: string[]) => {
    const result = spawnSync('git', ['-c', 'user.name=PK-14 journey', '-c', 'user.email=pk14@astrid.test', '-c', 'commit.gpgsign=false', ...args], { cwd: source, encoding: 'utf8', env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: harness.agentHome, GIT_CONFIG_NOSYSTEM: '1' } });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  git('init', '-q', '-b', 'main');
  cpSync(path.join(LIVE_EFFECT_FIXTURE, 'v1'), source, { recursive: true });
  git('add', '-A');
  git('commit', '-q', '-m', 'live-effect v1');
  const v1 = git('rev-parse', 'HEAD');
  cpSync(path.join(LIVE_EFFECT_FIXTURE, 'v2-broken'), source, { recursive: true });
  git('add', '-A');
  git('commit', '-q', '-m', 'live-effect v2-broken');
  return { source, v1, v2: git('rev-parse', 'HEAD') };
}

/**
 * Open the Extension Manager dialog: it is behind the right dock's Extensions tab (`Manage extensions` renders only on that
 * tab), and the dock may start closed on a narrow viewport (the pattern of tests/e2e/extension-accessibility.spec.ts).
 */
async function openExtensionManager(page: Page) {
  const dock = page.getByTestId('video-editor-right-panel-dock');
  if ((await dock.getAttribute('data-open')) === 'false') {
    await page.getByRole('button', { name: 'Panel display' }).click();
    await page.getByRole('menuitemradio', { name: 'Full-height' }).click();
    await expect(dock).toHaveAttribute('data-open', 'true');
  }
  const extensionsTab = page.getByRole('tab', { name: 'Extensions' });
  await extensionsTab.click();
  await expect(extensionsTab).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Manage extensions' }).click();
  const manager = page.getByRole('dialog', { name: 'Extensions' });
  await expect(manager).toBeVisible();
  return manager;
}

/** The installed pack's Runtime admission, as the Agent's transaction writes it (what the Runtime's inventory serves). */
function admissionState(harness: DirectHarness): string {
  const build = path.join(harness.packsRoot, LIVE_EFFECT_PACK_ID, '.build');
  if (!existsSync(path.join(harness.packsRoot, LIVE_EFFECT_PACK_ID))) return 'pack folder absent';
  if (!existsSync(build)) return 'no .build/ (the transaction built nothing, so the Runtime has nothing to admit)';
  return `.build/: ${readdirSync(build).sort().join(', ')}`;
}

test.describe('pack extensions (App)', () => {
  test('extensions: the transcript lane renders its words from the door', async ({ page, harness }) => {
    const { seed } = await openExtensionsTimeline(page, harness);
    // The lane is the bundled transcript extension's: one chip per segment of the bundle read from the Runtime.
    const lane = page.locator('[data-lane-kind="astrid.transcript"]');
    await expect(lane).toBeVisible();
    const chips = lane.getByTestId('transcript-lane-occurrence');
    await expect(chips).toHaveCount(seed.transcriptTexts.length);
    for (const text of seed.transcriptTexts) {
      await expect(lane.getByLabel(`Transcript segment: ${text}`, { exact: false })).toHaveCount(1);
    }
    // The words came through the door with the hosted Origin: the timeline's composition read is in its audit.
    const reads = await waitForAudit(harness, (entry) => entry.method === 'GET' && entry.path.includes(`/timelines/${seed.timelineId}/composition-revisions`) && entry.status === 200 && entry.origin === harness.origin);
    expect(reads.length, 'the composition (with its transcript bundle) was read through the door with the hosted Origin').toBeGreaterThan(0);
  });

  test('extensions: a live scene previews from a Runtime object in its sandboxed iframe', async ({ page, harness }) => {
    const { seed } = await openExtensionsTimeline(page, harness);
    // The clip's package is a Runtime project object: the Runtime holds those exact bytes under the object id the clip names.
    const stored = await harness.runtimeFetch(`/v1/objects/${encodeURIComponent(seed.scenePackage.objectId)}`);
    expect(stored.status).toBe(200);
    expect(sha256Hex(new Uint8Array(await stored.arrayBuffer()))).toBe(seed.scenePackage.digest);

    const entry = page.getByTestId('astrid-live-scene-entry');
    await expect(entry).toHaveAttribute('data-phase', 'ready', { timeout: 30_000 });
    await expect(entry).toHaveAttribute('data-revision', seed.scenePackage.digest);
    const iframe = page.locator('iframe[title^="Live scene"][data-scene-role="displayed"]');
    await expect(iframe).toHaveCount(1);
    // Scripts run, but in an opaque origin: allow-scripts alone, never allow-same-origin.
    await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts');
    // contentFrame() is null while the displayed iframe is not attached yet (seen once in 9 runs), so poll for it.
    let frame = null as Frame | null; // assigned in the poll below
    await expect.poll(async () => {
      frame = await (await iframe.elementHandle())?.contentFrame() ?? null;
      return frame !== null;
    }, { message: 'the scene frame is reachable', timeout: 10_000 }).toBe(true);
    await expect(frame!.locator('#scene')).toContainText(seed.sceneMarker);
    // From inside the frame: no network (the document's CSP is connect-src 'none') and no reach into the hosting page.
    const inside = await frame!.evaluate(async (doorBase) => {
      const network = await fetch(`${doorBase}/v1/health`).then(() => 'reached', () => 'blocked');
      let parentAccess = 'blocked';
      try { void (window.parent.document.title); parentAccess = 'reached'; } catch { /* cross-origin */ }
      let storage = 'blocked';
      try { void window.localStorage.length; storage = 'reached'; } catch { /* opaque origin */ }
      return { network, parentAccess, storage };
    }, harness.doorBase);
    expect(inside).toEqual({ network: 'blocked', parentAccess: 'blocked', storage: 'blocked' });
    expect(harness.audit().filter((entry) => entry.origin === 'null'), 'the scene frame sent nothing to the door').toEqual([]);
  });

  test('extensions: an installed pack effect renders live, disable disposes it, a failed update keeps the old effect', async ({ page, harness }) => {
    const cli = packsCli(harness);
    test.info().annotations.push({ type: 'packs-agent', description: cli.form });
    const toolchain = liveEffectToolchain(harness);
    const { source, v1, v2 } = liveEffectSource(harness);
    // The project names the pack's effect before any pack provides it.
    await harness.seedExtensions();
    await harness.addPackEffectClip(LIVE_EFFECT_EFFECT_ID);
    const auditBeforeOpen = harness.audit().length;
    await openExtensionsTimeline(page, harness);
    await expect(page.locator('[data-lane-kind="astrid.transcript"]')).toBeVisible();
    // A marker that only survives while the page is never reloaded.
    await page.evaluate(() => { (window as any).__pk14SamePage = true; });
    const samePage = () => page.evaluate(() => (window as any).__pk14SamePage === true);

    // (4) Passive open: opening the project installed, fetched and ran nothing.
    const openAudit = harness.audit().slice(auditBeforeOpen);
    const packWrites = openAudit.filter((entry) => /\/packs\//.test(entry.path) && !['GET', 'HEAD'].includes(entry.method.toUpperCase()));
    expect(packWrites, 'opening the project sent no pack lease, install or mutation through the door').toEqual([]);
    expect(openAudit.filter((entry) => /install/i.test(entry.path)), 'no install request from opening the project').toEqual([]);
    expect(openAudit.filter((entry) => /\/packs\/assets\//.test(entry.path)), 'no pack asset fetched on open').toEqual([]);
    expect(existsSync(path.join(harness.packsRoot, '.group.json')), 'the temporary packs root has no committed group after the open').toBe(false);
    await expect(page.getByTestId('live-effect-marker')).toHaveCount(0);

    // (1) Install while the editor is open: the effect is listed and renders in the preview, without a reload.
    const added = runPacks(harness, cli, ['add', source, '--pack-id', LIVE_EFFECT_PACK_ID, '--revision', v1, '--toolchain', toolchain, '--yes']);
    expect(added.status, added.transcript).toBe(0);
    expect.soft(admissionState(harness), 'the install committed a Runtime admission for the pack\'s editor effect').toMatch(/admission\.json/);
    const inventory = await harness.runtimeJson('GET', '/api/runtime/packs/inventory');
    test.info().annotations.push({ type: 'runtime-inventory', description: JSON.stringify(inventory.body).slice(0, 2000) });
    const manager = await openExtensionManager(page);
    const listed = manager.getByRole('button', { name: `Disable ${LIVE_EFFECT_EXTENSION_ID}`, exact: true });
    await expect(listed, 'the installed effect is listed in the open editor').toBeVisible({ timeout: 30_000 });
    await page.keyboard.press('Escape');
    await expect(manager).toBeHidden();
    const marker = page.getByTestId('live-effect-marker');
    await expect(marker, 'LIVE-EFFECT-V1 renders in the preview').toHaveText(LIVE_EFFECT_MARKER, { timeout: 30_000 });
    expect(await samePage(), 'no reload').toBe(true);

    // (2) Update to the broken revision: it fails, and the old effect still renders.
    const updated = runPacks(harness, cli, ['update', '--source', source, '--revision', v2, '--pack', `${LIVE_EFFECT_PACK_ID}=.`, '--toolchain', toolchain], 'y\n');
    expect(updated.status, `the broken revision is refused\n${updated.transcript}`).not.toBe(0);
    await page.waitForTimeout(3_000); // more than one inventory refresh (2 s)
    await expect(marker, 'the old effect still renders after the failed update').toHaveText(LIVE_EFFECT_MARKER);
    expect(await samePage(), 'no reload').toBe(true);

    // (3) Remove: the effect leaves the picker and the preview without a reload.
    const removed = runPacks(harness, cli, ['remove', LIVE_EFFECT_PACK_ID, '--yes']);
    expect(removed.status, removed.transcript).toBe(0);
    await expect(marker, 'the removed effect is disposed from the preview').toHaveCount(0, { timeout: 30_000 });
    const managerAfterRemove = await openExtensionManager(page);
    await expect(managerAfterRemove.getByRole('button', { name: `Disable ${LIVE_EFFECT_EXTENSION_ID}`, exact: true }), 'the removed effect is no longer listed').toHaveCount(0, { timeout: 30_000 });
    expect(await samePage(), 'no reload').toBe(true);
  });

  test('extensions ship without fetching a deployment config', async ({ page, harness }) => {
    const configRequests: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/runtime-config/v1/extensions.json') configRequests.push(request.url());
    });
    await openExtensionsTimeline(page, harness);
    await expect(page.locator('[data-lane-kind="astrid.transcript"]')).toBeVisible();
    // The preview's scene. The right dock can show the scene too: after the live-effect case opened it on the Extensions tab,
    // this case's page held three entries (preview, dock panel, shot still renderer), so the page-wide test id is ambiguous.
    await expect(page.getByTestId('video-editor-preview-surface').getByTestId('astrid-live-scene-entry')).toHaveAttribute('data-phase', 'ready');
    expect(configRequests).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// 6b. Media on the hosted build (design D4)

// Media elements need crossorigin="anonymous" so the browser sends the hosted Origin (`mediaCrossOrigin`, applied on each element).
// The seeded timeline has no clips, so this case opens the harness's media timeline (an image clip and a video clip, both Runtime objects).
test.describe('media (App)', () => {
  test('App: the seeded image and video thumbnail render from the door', async ({ page, harness }) => {
    skipWhen('direct-journey-ffmpeg');
    const { image, video } = harness.seed;
    const { seed } = await openSeededTimelineByUrl(page, harness, await harness.seedMedia());
    const doorObject = (objectId: string) => `/v1/objects/${encodeURIComponent(objectId)}`;
    // The audit records the decoded path (the id's colon is not escaped).
    const auditPath = (objectId: string) => `/v1/objects/${objectId}`;

    // The image clip's thumbnail is an <img> on the door URL; it decodes only if the door answered the hosted Origin.
    const thumbnail = page.locator(`[data-clip-id="${seed.imageClipId}"] img[src*="${doorObject(image.objectId)}"]`).first();
    await expect(thumbnail).toBeVisible();
    await expect(thumbnail).toHaveAttribute('crossorigin', 'anonymous');
    await expect.poll(() => thumbnail.evaluate((element: HTMLImageElement) => [element.naturalWidth, element.naturalHeight])).toEqual([64, 48]);
    const imageAudit = await waitForAudit(harness, (entry) => entry.path === auditPath(image.objectId) && entry.status === 200 && entry.origin === harness.origin);
    expect(imageAudit.length, 'the browser sent the hosted Origin for the image').toBeGreaterThan(0);

    // The video clip is drawn too (it has no thumbnail of its own), and its bytes come from the door with the hosted Origin.
    await expect(page.locator(`[data-clip-id="${seed.videoClipId}"]`).first()).toBeVisible();
    const videoAudit = await waitForAudit(harness, (entry) => entry.path === auditPath(video.objectId) && [200, 206].includes(entry.status) && entry.origin === harness.origin);
    expect(videoAudit.length, 'the browser sent the hosted Origin for the video').toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------------------------
// 7. Speed table (reported, never judged)

test('speed table: each step through the door against the Runtime directly', async ({ harness }, testInfo) => {
  test.setTimeout(300_000);
  const { projectId, timelineId, image, video, big } = harness.seed;
  const idem = () => randomBytes(8).toString('hex');
  const viaDoor = (pathUnderBase: string, init: { method?: string; headers?: Record<string, string>; body?: Buffer | string } = {}) => harness.doorRequest(pathUnderBase, init);
  const viaRuntime = (pathUnderBase: string, init: { method?: string; headers?: Record<string, string>; body?: Buffer | string } = {}) =>
    rawRequest({ port: harness.runtimePort, path: pathUnderBase, method: init.method, headers: { Authorization: `Bearer ${harness.productToken}`, ...init.headers }, body: init.body });
  const sides = { runtime: viaRuntime, door: viaDoor } as const;
  const SMALL = 9;
  const jsonHeaders = { 'Content-Type': 'application/json' };

  for (const via of ['runtime', 'door'] as const) {
    const call = sides[via];
    await speed.time('handshake (POST)', via, SMALL, async () => {
      const response = await call('/v1/handshake', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ protocol: 'workspace.v1', client_name: 'journey', client_version: '1', requested_scopes: ['handshake'] }) });
      expect(response.status).toBe(200);
    });
    await speed.time('list projects', via, SMALL, async () => { expect((await call('/v1/projects?limit=100')).status).toBe(200); });
    await speed.time('read timeline (inspect)', via, SMALL, async () => {
      expect((await call(`/v1/projects/${projectId}/timelines/${timelineId}/inspect`, { method: 'POST', headers: jsonHeaders, body: '{}' })).status).toBe(200);
    });
    await speed.time('save timeline (publish revision)', via, SMALL, async () => {
      const pin = json(await call(`/v1/projects/${projectId}/timelines/${timelineId}/commits?limit=1`)).head;
      const response = await call(`/v1/projects/${projectId}/timelines/${timelineId}/commit`, { method: 'POST', headers: { ...jsonHeaders, 'Idempotency-Key': idem() }, body: JSON.stringify({ api_version: 1, project_id: projectId, timeline_id: timelineId, base_revision_id: pin.revision_id, base_publication_id: pin.publication_id, commands: [{ schema_version: 1, op: 'track.set', version: '1', select: 'parent/track:V1', args: { values: { label: `speed ${via}` }, clear: [] } }] }) });
      expect(response.status, response.text).toBe(200);
    });
    await speed.time('image GET (small)', via, SMALL, async () => {
      const response = await call(`/v1/objects/${encodeURIComponent(image.objectId)}`);
      expect(response.status).toBe(200);
    });
    await speed.time('video Range read (64 KiB)', via, SMALL, async () => {
      const response = await call(`/v1/objects/${encodeURIComponent(video.objectId)}`, { headers: { Range: 'bytes=0-65535' } });
      expect(response.status).toBe(206);
    });
    await speed.time(`video full GET (${(video.size / 1048576).toFixed(1)} MB)`, via, SMALL, async () => {
      const response = await call(`/v1/objects/${encodeURIComponent(video.objectId)}`);
      expect(response.status).toBe(200);
    }, video.size);
    // Big transfers: three downloads and two uploads per side. With fewer than 20 samples p95 is the slowest sample.
    let digestOk = true;
    await speed.time('60 MB download', via, 3, async () => {
      const response = await call(`/v1/objects/${encodeURIComponent(big.objectId)}`);
      expect(response.status).toBe(200);
      digestOk &&= response.body.length === BIG_DOWNLOAD_BYTES;
      lastDownload = response.body;
    }, BIG_DOWNLOAD_BYTES);
    expect(digestOk).toBe(true);
    expect(sha256Hex(lastDownload!)).toBe(big.digest);
    lastDownload = undefined;
  }

  // Uploads: a fresh 200 MB body per repetition (the store is content-addressed, so a repeat would dedupe).
  const payload = randomBytes(BIG_UPLOAD_BYTES);
  for (const via of ['runtime', 'door'] as const) {
    const call = sides[via];
    const bodies: Array<{ body: Buffer; digest: string }> = [];
    for (let rep = 0; rep < 2; rep++) {
      randomBytes(64).copy(payload, 0);
      bodies.push({ body: Buffer.from(payload), digest: sha256Hex(payload) });
    }
    await speed.time('200 MB upload', via, 2, async (rep) => {
      const response = await call(`/v1/projects/${projectId}/objects`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'Idempotency-Key': idem(), 'X-Original-Name': `speed-${via}-${rep}.bin` }, body: bodies[rep].body });
      expect(response.status, response.text.slice(0, 300)).toBe(201);
      expect(response.json().data.digest).toBe(bodies[rep].digest);
    }, BIG_UPLOAD_BYTES);
  }

  const table = speed.render();
  const outDir = testInfo.project.outputDir;
  mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, 'direct-measurements.json');
  writeFileSync(file, JSON.stringify(speed.toJSON(), null, 2));
  await testInfo.attach('direct-measurements.json', { path: file, contentType: 'application/json' });
  await testInfo.attach('direct-measurements.txt', { body: table, contentType: 'text/plain' });
});

// Capture for review (UX pass): the autostart-off update card in Settings > Astrid updates, from the connected Runtime.
// Only the installer status route is answered here (reason autostart-off); the Runtime itself is unchanged. The step fails
// unless the card and its agent action are on screen, so the PNG always shows the card.
test.describe('autostart-off card capture', () => {
  test.use({ deviceScaleFactor: 2 });
  test('the autostart-off update card is shown in Settings and captured', async ({ page, harness }, testInfo) => {
    await page.route(`http://127.0.0.1:${DOOR_PORT}/api/runtime/v1/update/status`, (route) => route.fulfill({
      status: 200, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' },
      body: JSON.stringify({ available: true, state: 'none', self_update: true, reason: 'autostart-off' }),
    }));
    await openApp(page, harness);
    await expectConnected(page);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const updates = page.locator('#settings-updates');
    await expect(updates).toBeVisible();
    await expect(updates.getByText('Start at sign-in is off, so update from a terminal. This command updates Astrid and starts it; your choice stays off.')).toHaveCount(1);
    await expect(updates.getByRole('button', { name: 'Copy instructions for your agent' })).toBeVisible();
    const png = await updates.screenshot();
    mkdirSync(testInfo.outputDir, { recursive: true });
    writeFileSync(path.join(testInfo.outputDir, 'autostart-off-card.png'), png);
    await testInfo.attach('autostart-off-card', { body: png, contentType: 'image/png' });
  });
});

// QJ-4. This case has no DirectHarness fixtures. An explicit supervisor GO,
// independently pinned plan, and live checkpoint handoff are all required.
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const publication = (request: Request) => ({
  key: request.headers()['idempotency-key'], body: request.postData()!, at: Date.now(),
});

async function reopen(session: InstalledSession, expected: any) {
  const { page, build } = session;
  const url = new URL(APP_ENTRY_ROUTE, build.origin);
  url.searchParams.set('project', expected.project_id);
  url.searchParams.set('timeline', expected.timeline_id);
  const start = session.resources.length;
  const health = page.waitForResponse(r => r.url() === build.door + '/api/runtime/v1/health' && r.status() === 200);
  await page.goto(url.href);
  await expectConnected(page);
  expect((await (await health).json()).runtime_instance_id).toBe(session.live.runtime_instance_id);
  await expect(firstTrackName(page)).toHaveValue(expected.canonical_document.parent_revision.payload.config.tracks[0].label);
  await expect(page.locator('[data-preview-revision]')).toHaveAttribute('data-preview-revision', expected.head.revision_id);
  await expect(page.locator(UI.panel)).toHaveCount(0);
  const actual = new URL(page.url());
  expect(actual.origin).toBe(build.origin);
  expect(actual.searchParams.get('project')).toBe(expected.project_id);
  expect(actual.searchParams.get('timeline')).toBe(expected.timeline_id);
  const entries = await page.locator('script[type=module][src]').evaluateAll(nodes => nodes.map(node => (node as HTMLScriptElement).src));
  expect(entries).toEqual([build.origin + build.entry]);
  await session.drain();
  expect(session.resources.slice(start).some(row => row.type === 'document')).toBe(true);
  return session.verify(expected);
}

async function publishChain(session: InstalledSession, original: any) {
  const { page, build, plan } = session;
  const url = build.door + '/api/runtime' + session.timeline + '/commit';
  const isCommit = (r: Request) => r.url() === url && r.method() === 'POST';
  const posts: any[] = [];
  const initialLabel = plan.initial.canonical_document.parent_revision.payload.config.tracks[0].label;
  const edit = 'Saved ' + randomUUID().slice(0, 8);
  let saved = plan.initial;
  for (const [action, label] of [['Save', edit], ['Undo', initialLabel], ['Redo', edit], ['Uncertain', 'Final ' + randomUUID().slice(0, 8)]]) {
    const reply = page.waitForResponse(r => isCommit(r.request()));
    if (action === 'Uncertain') {
      // Let the real server publish, then lose just the acknowledgement.
      // Never manufacture a response or submit the retry on the editor's behalf.
      const failure = page.waitForEvent('requestfailed', isCommit);
      let discarded: any;
      await page.route(url, async route => {
        const request = route.request();
        expect(isCommit(request)).toBe(true);
        const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 });
        expect(response.status()).toBe(200);
        discarded = { ...publication(request), response: await response.json() };
        await route.abort('connectionreset');
      }, { times: 1 });
      await editFirstTrackName(page, label);
      const failed = await failure;
      expect(failed.failure()).toBeTruthy();
      expect(failed.postData()).toBe(discarded.body);
      const pending = async () => (await commandOutboxes(page, saved.timeline_id))
        .find(owner => owner.pending?.request.key === discarded.key)?.pending;
      await expect.poll(async () => (await pending())?.outcome?.kind, { intervals: [10, 25, 50] }).toBe('retry');
      const uncertain = await pending();
      expect(uncertain?.request.body).toEqual(discarded.body);
      posts.push({ ...discarded, failed: true, outcome: uncertain!.outcome!.kind });
    } else if (action === 'Save') await editFirstTrackName(page, label);
    else await button(page, action).click();
    const response = await reply;
    const post = { ...publication(response.request()), response: await response.json(), status: response.status(), action, label };
    expect(post.status).toBe(200);
    posts.push(post);
    const history = await session.history();
    const entry = history.items.find(item => item.publication_id === post.response.receipt.receipt_id);
    saved = checkPublication(saved, post, entry, action, label);
    expect(post.response.data.publisher).not.toEqual(plan.agent.publisher);
    if (action === 'Uncertain') checkReconciliation(posts.slice(-2), history.items);
    await expect(firstTrackName(page)).toHaveValue(label);
    await expect(page.locator('[data-preview-revision]')).toHaveAttribute('data-preview-revision', saved.head.revision_id);
    await expect.poll(async () => (await commandOutboxes(page, saved.timeline_id)).some(owner => !!owner.pending)).toBe(false);
    await session.verify(saved);
  }
  const route = session.timeline + '/composition-revisions/' + encodeURIComponent(saved.head.revision_id);
  const before = await session.get(route);
  const history = await reopen(session, saved);
  const after = await session.get(route);
  expect(JSON.stringify(after)).toBe(JSON.stringify(before));
  expect(after.payload).toEqual(saved.canonical_document.parent_revision.payload);
  expect(history.items).toHaveLength(original.items.length + 4);
  return { saved, publications: posts, revisionBody: JSON.stringify(after) };
}

async function previewRetry(session: InstalledSession, saved: any, reference: Map<string, string>) {
  const { plan, page, build } = session;
  const target = plan.preview;
  const { object_id, clip, time, sourceTime, otherTime } = target;
  const fps = saved.canonical_document.parent_revision.payload.config.output.fps;
  const requested = Math.round(time * fps);
  expect(target.license).toBe('CC0');
  expect(requested).toBeGreaterThan(0);
  const urls = ['runtime', 'astrid'].map(prefix => build.door + '/api/' + prefix + '/v1/objects/' + encodeURIComponent(object_id));
  const object = (request: Request) => request.method() === 'GET' && urls.includes(request.url());
  expect(session.mediaReads.filter(object)).toHaveLength(0);
  const surface = page.getByTestId('video-editor-preview-surface');
  const ruler = page.getByTestId('timeline-ruler');
  const labels = await ruler.locator('span').evaluateAll(nodes => nodes.flatMap(node => {
    const m = node.textContent?.trim().match(/^(\d+):(\d{2})\.(\d{2})$/);
    return m ? [{ t: Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 100,
      x: node.parentElement!.getBoundingClientRect().left - 6 }] : [];
  }));
  const a = labels[0], b = labels.find(tick => tick.t > a.t)!;
  const box = (await ruler.boundingBox())!;
  const x = a.x + (time - a.t) * (b.x - a.x) / (b.t - a.t);
  expect(x).toBeGreaterThan(box.x);
  expect(x).toBeLessThan(box.x + box.width);
  const starts = new Map<Request, number>();
  const failures: any[] = [];
  let navigations = 0;
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++; });
  page.on('request', request => { if (object(request)) starts.set(request, Date.now()); });
  const interrupt = async (route: Route) => {
    if (!object(route.request())) return route.continue();
    await route.abort('connectionreset');
  };
  const matches = (url: URL) => urls.includes(url.href);
  await page.route(matches, interrupt);
  page.on('requestfailed', request => {
    if (object(request)) failures.push({ src: request.url(), start: starts.get(request), end: Date.now(), failure: request.failure() });
  });
  const seek = Date.now();
  await page.mouse.click(x, box.y + box.height / 2);
  const alert = surface.getByTestId('preview-media-error');
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('Video failed to load');
  const src = await alert.getAttribute('data-media-src');
  expect(urls).toContain(src);
  const error = { src, clip: await alert.getAttribute('data-clip-id'), visible: await alert.isVisible(), at: Date.now() };
  expect(error.clip).toBe(clip);
  expect(failures.length).toBeGreaterThan(0);
  const retry = alert.getByRole('button', { name: 'Retry video', exact: true });
  await expect(retry).toBeVisible();
  await page.unroute(matches, interrupt);
  const replacement = page.waitForEvent('requestfinished', request => request.url() === src && object(request));
  const click = Date.now();
  await retry.click();
  const request = await replacement;
  const read = { src: request.url(), start: starts.get(request), end: Date.now(),
    status: (await request.response())!.status(), bytes: (await request.sizes()).responseBodySize };
  await expect(alert).toHaveCount(0);
  const presented = surface.locator('[data-preview-presented-frame="' + requested + '"][data-preview-decoded-frame=true]');
  await expect(presented).toHaveAttribute('data-preview-media-src', src!);
  await expect.poll(async () => Math.round(Number(await surface.getAttribute('data-current-time')) * fps)).toBe(requested);
  const png = await surface.locator('.__remotion-player').screenshot({ animations: 'disabled',
    style: '.astrid-preview-transport { visibility: hidden !important; }' });
  const other = plan.frames.find((sample: any) => sample.object_id !== object_id);
  const comparison = compareFrame(frame(png, 0), frame(reference.get(object_id), sourceTime),
    frame(reference.get(other.object_id), other.sourceTime), frame(reference.get(object_id), otherTime));
  const revision = saved.head.revision_id;
  const observed = { comparison, at: Date.now(), src: await presented.getAttribute('data-preview-media-src'),
    presented: Number(await presented.getAttribute('data-preview-presented-frame')), cleared: await alert.count() === 0,
    revision: await page.locator('[data-preview-revision]').getAttribute('data-preview-revision') };
  const record = { src, clip, revision, seek, requested, failures, error, click, read, frame: observed, navigations };
  checkRetry(record);
  await button(page, 'Play').click();
  await expect.poll(async () => Number(await surface.getAttribute('data-current-time'))).toBeGreaterThan(time + 0.1);
  await button(page, 'Pause').click();
  await expect(button(page, 'Play')).toBeVisible();
  return { ...record, paused: await surface.getAttribute('data-current-time') };
}

async function renderExport(session: InstalledSession, saved: any, reference: Map<string, string>, info: TestInfo) {
  const { page, plan, build, live } = session;
  const admitted = page.waitForResponse(response => response.request().method() === 'POST' &&
    ['runtime', 'astrid'].some(prefix => response.url() === build.door + '/api/' + prefix + '/v1/tasks'));
  const start = Date.now();
  await button(page, 'Render').click();
  const response = await admitted;
  expect(response.ok()).toBe(true);
  const request = response.request().postDataJSON();
  expect(request.capability_id).toBe('rendering.render');
  expect(request.spec.params.timeline_ref).toBe(saved.timeline_id);
  expect(request.spec.output_policy.destination).toBe('download');
  const body = await response.json();
  const admission = body.data ?? body;
  const task_id = admission.task_id ?? admission.task.id;
  expect(task_id).toBeTruthy();
  const film = page.getByRole('dialog', { name: 'Rendered film' });
  await expect(film).toBeVisible({ timeout: 300_000 });
  const expected = { ...plan.render, task_id, project_id: saved.project_id, capability_id: 'rendering.render',
    runtime_epoch: live.runtime_epoch, timeline_id: saved.timeline_id, revision_id: saved.head.revision_id };
  const { task, association, bytes } = await session.output(expected);
  expect(task.idempotency_key).toBe(response.request().headers()['idempotency-key']);
  expect(admission.run_id).toBe(task.run_id);
  expect(admission.project_id).toBe(saved.project_id);
  expect(admission.spec.spec.inputs.timeline_authority.parent_revision_id).toBe(saved.head.revision_id);
  expect(task.input_object_ids).toContain(plan.generation.association.object_id);
  const src = await film.getByTestId('timeline-render-player').getAttribute('src');
  expect(['runtime', 'astrid'].map(prefix => build.door + '/api/' + prefix + '/v1/objects/' + encodeURIComponent(association.object_id))).toContain(src);
  const download = page.waitForEvent('download');
  await film.getByRole('button', { name: 'Download', exact: true }).click();
  const file = info.outputPath('export.mp4');
  await (await download).saveAs(file);
  const exported = readFileSync(file);
  checkBytes(association, exported);
  expect(sha(exported)).toBe(sha(bytes));
  const frames = plan.frames.map((sample: any) => {
    const other = plan.frames.find((candidate: any) => candidate.object_id !== sample.object_id);
    const input = reference.get(sample.object_id);
    return { ...sample, comparison: compareFrame(frame(file, sample.time), frame(input, sample.sourceTime),
      frame(reference.get(other.object_id), other.sourceTime), frame(input, sample.otherTime)) };
  });
  const sound = plan.audio;
  const chime = compareAudio(audio(file, sound.time), audio(reference.get(sound.object_id), sound.sourceTime),
    audio(file, sound.otherTime));
  return { start, end: Date.now(), head: saved.head, expected, request, admission, task, association, src, frames, chime, digest: sha(exported) };
}

async function witnessEditor(session: InstalledSession, info: TestInfo) {
  const { plan, prior, page } = session;
  const writes: Request[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && /\/(commit|composition-revisions|tasks)$/.test(new URL(request.url()).pathname)) writes.push(request);
  });
  await session.generation();
  const history = await reopen(session, prior?.saved ?? plan.initial);
  const agent = history.items.filter(entry => entry.publication_id === plan.initial.head.publication_id);
  expect(agent).toHaveLength(1);
  expect(agent[0].receipt).toEqual(plan.agent.receipt);
  expect(agent[0].receipt.command_kind).toBe('timeline.commit');
  expect(agent[0].receipt.result.status).toBe('accepted');
  expect(agent[0].revision_id).toBe(plan.initial.head.revision_id);
  expect(agent[0].receipt.idempotency_key).toBeTruthy();
  expect(agent[0].publisher).toBeTruthy();
  expect(agent[0].publisher).toBe(plan.agent.publisher);
  expect(agent[0].receipt.result.canonical_document).toEqual(plan.initial.canonical_document);
  expect(agent[0].intent).toBe('recorded');
  expect(agent[0].receipt.result.commands.length).toBeGreaterThan(0);
  expect(agent[0].previous).toEqual(plan.agent.base);
  expect(agent[0].previous.revision_id).not.toBe(agent[0].revision_id);
  if (prior) {
    expect(writes).toHaveLength(0);
    expect(prior.agent).toEqual(plan.agent);
    expect(prior.publications.map((post: any) => post.action ?? 'lost')).toEqual(['Save', 'Undo', 'Redo', 'lost', 'Uncertain']);
    checkReconciliation(prior.publications.slice(-2), history.items);
    checkRetry(prior.preview);
    expect(prior.preview.revision).toBe(prior.saved.head.revision_id);
    let next = plan.initial;
    for (const post of prior.publications) {
      if (post.action) {
        const entry = history.items.find(item => item.publication_id === post.response.receipt.receipt_id);
        next = checkPublication(next, post, entry, post.action, post.label);
      }
      expect(history.items.filter(entry => entry.receipt.idempotency_key === post.key).map(entry => entry.receipt))
        .toEqual([post.response.receipt]);
    }
    expect(next).toEqual(prior.saved);
    const revision = await session.get(session.timeline + '/composition-revisions/' + encodeURIComponent(next.head.revision_id));
    expect(JSON.stringify(revision)).toBe(prior.revisionBody);
    expect(prior.render.expected.revision_id).toBe(next.head.revision_id);
    expect(prior.render.expected.timeline_id).toBe(next.timeline_id);
    expect(prior.render.expected.project_id).toBe(next.project_id);
    const { task, association } = await session.output(prior.render.expected);
    expect(task).toEqual(prior.render.task);
    expect(association).toEqual(prior.render.association);
    return prior;
  }
  const { saved, publications, revisionBody } = await publishChain(session, history);
  const reference = new Map<string, string>();
  expect(new Set(plan.frames.map((sample: any) => sample.object_id)).size).toBeGreaterThanOrEqual(2);
  for (const sample of [plan.preview, ...plan.frames, plan.audio]) {
    if (reference.has(sample.object_id)) continue;
    expect(saved.pins.some((pin: any) => pin.object_id === sample.object_id)).toBe(true);
    const source = await session.bytes('/v1/objects/' + encodeURIComponent(sample.object_id));
    expect('sha256:' + sha(source)).toBe(sample.object_id);
    const file = info.outputPath('source-' + sha(source));
    writeFileSync(file, source, { flag: 'wx' });
    reference.set(sample.object_id, regular(file));
  }
  const preview = await previewRetry(session, saved, reference);
  await session.verify(saved);
  const render = await renderExport(session, saved, reference, info);
  await session.verify(saved);
  expect(writes.filter(r => r.url().endsWith('/commit'))).toHaveLength(5);
  expect(writes.filter(r => r.url().endsWith('/tasks'))).toHaveLength(1);
  expect(writes).toHaveLength(6);
  return { run_id: plan.run_id, realm_id: plan.realm_id, generation: plan.generation, agent: plan.agent,
    saved, revisionBody, publications, preview, render };
}
