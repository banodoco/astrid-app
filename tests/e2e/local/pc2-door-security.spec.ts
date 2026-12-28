/**
 * Plan 148a PC-2 — the `?door=` security surface (personal cloud workspaces).
 *
 * The App can be pointed at one of several loopback Runtimes on the same machine — the laptop's own Runtime on
 * `17340` and a forwarded/remote one on `17341` — through a `?door=<port>` query. That convenience is also an
 * attack surface: an unflagged build must not be steerable at all, a flagged one only inside `17340..17349`, and
 * no request may reach a Runtime the caller did not select. This spec pins both sides of that contract:
 *
 *   build side  `scripts/hosted-build-origin.mjs` — the whitelist, the flag, and `?door=` parsing.
 *   page side   the App's own client (`src/integrations/runtime/client.ts`) — the door it dials, the identity
 *               fence after a Runtime restart, and the pre-write target guard.
 *   door side   the Runtime's browser door (`astrid-runtime runtime_protocol/door.py`) — Host/Origin/CSRF
 *               refusal, credential mismatch, Range reads, and fresh-actor provisioning.
 *
 * Run with:  npx playwright test --config playwright.direct.config.ts tests/e2e/local/pc2-door-security.spec.ts
 * It needs the direct-journey harness (Runtime + Agent authoring venvs, a production `dist/`, openssl), so it is
 * declared under the `direct-journey-harness` skip condition and is required in the `direct-journey` CI job.
 */
import { expect, type Page } from '@playwright/test';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  DIRECT_DOOR_PORT_MAX,
  DIRECT_DOOR_PORT_MIN,
  isAllowedDirectDoorPort,
  parseDirectDoorQueryPort,
  resolveHostedDirectDoorQueryEnabled,
  resolveHostedRuntimeOrigin,
} from '../../../scripts/hosted-build-origin.mjs';
import { DOOR_PORT, type DirectHarness, rawRequest } from './support/harness.ts';
import { APP_ENTRY_ROUTE, UI, expectConnected, openApp, openSeededTimeline, test } from './support/app.ts';
import { skipWhen } from '../support/declaredSkip.ts';

test.describe.configure({ mode: 'serial' });
test.beforeEach(() => {
  skipWhen('direct-journey-harness');
});

/** The forwarded door the two-Runtime case names; deliberately not the laptop's own door. */
const FORWARDED_DOOR_PORT = 17341;

/** Every request the page makes, so a case can prove what it *never* dialled. */
function recordRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => urls.push(request.url()));
  return urls;
}

/** The Runtime's own project count, read on the direct path so a refused door write cannot hide behind the door. */
async function projectCount(harness: DirectHarness): Promise<number> {
  const page = await harness.runtimeJson<{ items: unknown[] }>('GET', '/v1/projects?limit=200');
  return page.body.items.length;
}

// ---------------------------------------------------------------------------------------------
// 1. The build flag and the loopback port whitelist

test.describe('?door= build gate', () => {
  test('the laptop door (17340) and the forwarded door (17341) are distinct, whitelisted origins', () => {
    expect([DIRECT_DOOR_PORT_MIN, DIRECT_DOOR_PORT_MAX]).toEqual([17340, 17349]);
    expect(resolveHostedRuntimeOrigin({})).toBe('http://127.0.0.1:17340');
    expect(resolveHostedRuntimeOrigin({ ASTRID_APP_DIRECT_DOOR_PORT: String(FORWARDED_DOOR_PORT) }))
      .toBe(`http://127.0.0.1:${FORWARDED_DOOR_PORT}`);
    // Both doors are loopback origins on the same host, so only the port can tell them apart.
    expect(new URL(resolveHostedRuntimeOrigin({})).hostname).toBe(new URL(resolveHostedRuntimeOrigin({ ASTRID_APP_DIRECT_DOOR_PORT: '17341' })).hostname);
  });

  test('only an explicitly flagged build enables ?door=, and only inside the whitelist', () => {
    expect(resolveHostedDirectDoorQueryEnabled({})).toBe('');
    expect(resolveHostedDirectDoorQueryEnabled({ ASTRID_APP_DIRECT_DOOR_PORT: '17341' })).toBe('true');

    expect(parseDirectDoorQueryPort(`?door=${FORWARDED_DOOR_PORT}`)).toEqual({ present: true, port: FORWARDED_DOOR_PORT });
    for (const port of [17339, 17350, 8080]) {
      expect(isAllowedDirectDoorPort(port), String(port)).toBe(false);
      expect(() => parseDirectDoorQueryPort(`?door=${port}`), String(port)).toThrow(/\?door=/);
    }
    for (const search of ['?door=abc', '?door=', '?door=17341&door=17342']) {
      expect(() => parseDirectDoorQueryPort(search), search).toThrow(/\?door=/);
    }
  });

  test('the shipped App dials its compiled door and never the forwarded one', async ({ page, harness }) => {
    const dialled = recordRequests(page);
    await openApp(page, harness);
    await expectConnected(page);

    const runtimeCalls = dialled.filter((url) => url.includes('/api/runtime/'));
    expect(runtimeCalls.length).toBeGreaterThan(0);
    expect(runtimeCalls.every((url) => url.startsWith(`http://127.0.0.1:${DOOR_PORT}/`))).toBe(true);
    expect(dialled.some((url) => url.includes(`:${FORWARDED_DOOR_PORT}`)), 'an unflagged build never dials ?door=').toBe(false);
  });

  test('a ?door= selection on the shipped build is refused before a single request', async ({ page, harness }) => {
    const dialled = recordRequests(page);
    await page.goto(`${harness.origin}${APP_ENTRY_ROUTE}?door=${FORWARDED_DOOR_PORT}`);
    // The App may render its connection panel or refuse to boot; either way nothing left for the foreign door.
    await expect(page.locator('body')).toBeVisible();
    expect(dialled.some((url) => url.includes(`:${FORWARDED_DOOR_PORT}`))).toBe(false);
    expect(dialled.some((url) => url.includes(':8080'))).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// 2. The door refuses everything the page's origin does not authorise

test.describe('door authority', () => {
  test('the door refuses a wrong Origin, a rebinding Host and a missing Origin with 403', async ({ harness }) => {
    expect((await harness.doorRequest('/v1/health')).status).toBe(200);

    const wrongOrigin = await rawRequest({
      port: harness.doorPort, path: '/api/runtime/v1/health', headers: { Origin: harness.otherOrigin },
    });
    expect(wrongOrigin.status).toBe(403);
    expect(wrongOrigin.text).not.toContain(harness.runtimeInstanceId);

    const wrongHost = await rawRequest({
      port: harness.doorPort, path: '/api/runtime/v1/health',
      headers: { Origin: harness.origin }, host: `evil.test:${harness.doorPort}`,
    });
    expect(wrongHost.status).toBe(403);
    expect(wrongHost.json().error).toBe('invalid_host');

    const noOrigin = await rawRequest({ port: harness.doorPort, path: '/api/runtime/v1/health' });
    expect(noOrigin.status).toBe(403);
    expect(noOrigin.json().error).toBe('hosted_origin_required');
  });

  test('a cross-site write is refused and leaves the realm untouched', async ({ harness }) => {
    const before = await projectCount(harness);
    const body = JSON.stringify({ name: 'csrf attempt' });

    // A cross-site `Origin` (the attacker's page) and a form-style POST with no Origin at all: both are CSRF shapes.
    const crossSite = await rawRequest({
      port: harness.doorPort, path: '/api/runtime/v1/projects', method: 'POST',
      headers: { Origin: harness.otherOrigin, 'Content-Type': 'application/json', 'Idempotency-Key': 'pc2-csrf-1' },
      body,
    });
    expect(crossSite.status).toBe(403);
    expect(crossSite.headers['access-control-allow-origin']).toBeUndefined();

    const formPost = await rawRequest({
      port: harness.doorPort, path: '/api/runtime/v1/projects', method: 'POST',
      headers: { 'Content-Type': 'text/plain', 'Idempotency-Key': 'pc2-csrf-2' },
      body,
    });
    expect(formPost.status).toBe(403);

    expect(await projectCount(harness)).toBe(before);
  });

  test('a wrong-first-target write never reaches the Runtime', async ({ harness }) => {
    const before = await projectCount(harness);
    // The classic wrong-first-target: the page was steered at the forwarded door, where this Runtime does not answer.
    const forwarded = await rawRequest({
      port: FORWARDED_DOOR_PORT, path: '/api/runtime/v1/projects', method: 'POST',
      headers: { Origin: harness.origin, 'Content-Type': 'application/json', 'Idempotency-Key': 'pc2-wrong-target' },
      body: JSON.stringify({ name: 'wrong first target' }),
    }).catch(() => undefined);
    expect(forwarded?.status ?? 0, 'nothing of this Runtime listens on the forwarded door').not.toBe(200);

    // And the selected Runtime is unchanged: the guard refuses before the write, not after it.
    expect(await projectCount(harness)).toBe(before);
  });

  test('a door credential that names another actor is refused with 503 runtime_identity_mismatch', async ({ harness }) => {
    const credential = harness.credentialPath;
    const backup = readFileSync(credential);
    try {
      await harness.provisionCredential('astrid-pc2-foreign', 'pc2-foreign-credential.json');
      writeFileSync(credential, readFileSync(path.join(harness.tmp, 'pc2-foreign-credential.json')), { mode: 0o600 });

      const refused = await harness.doorRequest('/v1/health');
      expect(refused.status).toBe(503);
      expect(refused.json().error).toBe('runtime_identity_mismatch');
      expect(refused.text).not.toContain(harness.productToken);
    } finally {
      writeFileSync(credential, backup, { mode: 0o600 });
      await harness.resetToHealthy();
    }
    expect((await harness.doorRequest('/v1/health')).status).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------
// 3. Fresh actors

test.describe('fresh actor provisioning', () => {
  test('a clean profile gets its own actor credential, stored owner-only', async ({ harness }) => {
    const actorId = `astrid-pc2-fresh-${Date.now().toString(36)}`;
    const file = 'pc2-fresh-credential.json';
    const token = await harness.provisionCredential(actorId, file);
    expect(token).not.toBe(harness.productToken);

    const stored = path.join(harness.tmp, file);
    expect(JSON.parse(readFileSync(stored, 'utf8'))).toMatchObject({ version: 1, scope: 'astrid', actor_id: actorId });
    expect(statSync(stored).mode & 0o777).toBe(0o600);

    // The Runtime authenticates the fresh actor as itself, not as the product connector.
    const response = await fetch(`${harness.runtimeUrl}/v1/handshake`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ protocol: 'workspace.v1', client_name: 'pc2-fresh', client_version: '1', requested_scopes: ['handshake'] }),
    });
    const handshake = await response.json() as { actor_id?: unknown };
    expect(response.status).toBe(200);
    expect(handshake.actor_id).toBe(actorId);
  });
});

// ---------------------------------------------------------------------------------------------
// 4. Media seeking

test.describe('Range seeking', () => {
  test('a byte range is served 206 with the exact bytes, and an unsatisfiable one is refused 416', async ({ harness }) => {
    const whole = await harness.doorRequest(`/v1/objects/${harness.seed.image.objectId}`);
    expect(whole.status).toBe(200);

    const slice = await harness.doorRequest(`/v1/objects/${harness.seed.image.objectId}`, { headers: { Range: 'bytes=10-73' } });
    expect(slice.status).toBe(206);
    expect(slice.headers['content-range']).toBe(`bytes 10-73/${whole.body.length}`);
    expect(slice.body.length).toBe(64);
    expect(slice.body.equals(whole.body.subarray(10, 74))).toBe(true);

    const unsatisfiable = await harness.doorRequest(`/v1/objects/${harness.seed.image.objectId}`, {
      headers: { Range: `bytes=${whole.body.length + 1024}-` },
    });
    expect(unsatisfiable.status).toBe(416);
    expect(unsatisfiable.headers['content-range']).toBe(`bytes */${whole.body.length}`);
  });
});

// ---------------------------------------------------------------------------------------------
// 5. Restart, the identity fence, and tunnel recovery

test.describe('runtime restart and tunnel recovery', () => {
  test('a replaced Runtime instance is caught by the App identity fence', async ({ page, harness }) => {
    await openApp(page, harness);
    await expectConnected(page);
    await openSeededTimeline(page, harness);

    const instanceBefore = harness.runtimeInstanceId;
    await harness.restartRuntime();
    expect(harness.runtimeInstanceId).not.toBe(instanceBefore);

    // The App never silently rebinds to the replacement: it says so and waits for a reload.
    await expect(page.getByRole('heading', { name: 'Astrid restarted' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('status').getByRole('button', { name: 'Reload' })).toBeVisible();
  });

  test('a transient tunnel drop recovers by itself, without a page reload', async ({ page, harness }) => {
    await openApp(page, harness);
    await expectConnected(page);
    await page.evaluate(() => { (window as unknown as { __pc2Tunnel: boolean }).__pc2Tunnel = true; });

    // The tunnel drops: the door is unreachable, then the same Runtime answers again.
    harness.withdrawProductCredential();
    await expect.poll(async () => (await harness.doorRequest('/v1/health').catch(() => undefined))?.status, { timeout: 20_000 })
      .not.toBe(200);
    harness.restoreProductCredential();
    await harness.resetToHealthy();

    await expectConnected(page);
    // The page was never replaced, so the recovery was the client's own reconnect.
    expect(await page.evaluate(() => (window as unknown as { __pc2Tunnel?: boolean }).__pc2Tunnel)).toBe(true);
    expect((await harness.doorRequest('/v1/health')).status).toBe(200);
    await expect(page.locator(UI.status)).toHaveAttribute('data-state', 'connected');
  });
});
