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
 * The venue runs TWO real Runtimes at once, each in its own throwaway support root: the Runtime under test on the
 * build's compiled door (`ASTRID_APP_DIRECT_DOOR_PORT`, 17341 in the flagged build) and a second, simultaneous
 * "laptop" Runtime on the other well-known door (17340). Both serve the same hosted origin, so only the port and
 * each Runtime's own realm/instance identity tell them apart — and every case below proves the App reached only
 * the door it selected.
 *
 * Run with:  npx playwright test --config playwright.direct.config.ts tests/e2e/local/pc2-door-security.spec.ts
 * It needs the direct-journey harness (Runtime + Agent authoring venvs, a production `dist/`, openssl), so it is
 * declared under the `direct-journey-harness` skip condition and is required in the `direct-journey` CI job.
 */
import { expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  DIRECT_DOOR_PORT_MAX,
  DIRECT_DOOR_PORT_MIN,
  isAllowedDirectDoorPort,
  parseDirectDoorQueryPort,
  resolveHostedDirectDoorQueryEnabled,
  resolveHostedRuntimeOrigin,
} from '../../../scripts/hosted-build-origin.mjs';
import {
  DOOR_PORT,
  PRODUCT_ACTOR,
  REPO_ROOT,
  RUNTIME_CHECKOUT,
  type DirectHarness,
  type Managed,
  type RawResponse,
  rawRequest,
  runtimePython,
  spawnGroup,
  stopGroup,
} from './support/harness.ts';
import { APP_ENTRY_ROUTE, UI, editFirstTrackName, expectConnected, holdTimelineSaves, openApp, openSeededTimeline, test } from './support/app.ts';
import { skipWhen } from '../support/declaredSkip.ts';

/** The laptop's own door: the Runtime the machine runs for itself. */
const LAPTOP_DOOR_PORT = 17340;
/** The forwarded door: the Runtime an SSH tunnel makes reachable on this machine. */
const FORWARDED_DOOR_PORT = 17341;
/** The door the shipped build was compiled to dial (`ASTRID_APP_DIRECT_DOOR_PORT`; 17341 in the flagged venue build). */
const COMPILED_DOOR_PORT = DOOR_PORT;
/**
 * The other well-known door on this machine — the Runtime the compiled build must never dial. The venue compiles the
 * App for the forwarded door, so this is the laptop's own Runtime on 17340; an unflagged build (compiled to 17340)
 * keeps the same two doors with the roles swapped.
 */
const OTHER_DOOR_PORT = COMPILED_DOOR_PORT === LAPTOP_DOOR_PORT ? FORWARDED_DOOR_PORT : LAPTOP_DOOR_PORT;
/** The role the second Runtime plays on this machine, named so a failure reads as the venue it ran in. */
const OTHER_DOOR_ROLE = COMPILED_DOOR_PORT === FORWARDED_DOOR_PORT ? 'laptop' : 'forwarded';

/** The door's own base path under a loopback port. */
const DOOR_PREFIX = '/api/runtime';

/** Every request the page makes, so a case can prove what it *never* dialled. */
function recordRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => urls.push(request.url()));
  return urls;
}

/** The loopback door ports the page actually dialled (its own hosted origin is HTTPS and is never counted). */
function dialledDoorPorts(urls: string[]): number[] {
  const ports: number[] = [];
  for (const url of urls) {
    const match = /^http:\/\/127\.0\.0\.1:(\d+)\//.exec(url);
    if (match) ports.push(Number(match[1]));
  }
  return ports;
}

/** The Runtime's frozen four-field read authority, read through the door exactly as `client.ts` binds it. */
interface ReadAuthority { actor_id: string; realm_id: string; runtime_instance_id: string; runtime_session_id: string }

async function workspaceAuthority(harness: DirectHarness): Promise<ReadAuthority> {
  const health = await harness.doorRequest('/v1/health');
  const handshake = await harness.doorRequest('/v1/handshake', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ protocol: 'workspace.v1', client_name: 'pc2', client_version: '1', requested_scopes: ['handshake'] }),
  });
  const realm = await harness.doorRequest('/v1/realm');
  return {
    actor_id: handshake.json().actor_id,
    realm_id: realm.json().realm_id,
    runtime_instance_id: health.json().runtime_instance_id,
    runtime_session_id: health.json().runtime_session_id,
  };
}

/** `path` with the Runtime's required `expected_authority` field appended, URL-encoded JSON exactly as the client sends it. */
function withAuthority(pathAndQuery: string, authority: ReadAuthority): string {
  return `${pathAndQuery}${pathAndQuery.includes('?') ? '&' : '?'}expected_authority=${encodeURIComponent(JSON.stringify(authority))}`;
}

/**
 * The selected Runtime's own project count, read on the direct path with its freshly bound authority, so a refused
 * door write cannot hide behind the door and a Runtime restart cannot leave a stale authority behind.
 */
async function projectCount(harness: DirectHarness): Promise<number> {
  const authority = await workspaceAuthority(harness);
  const response = await harness.runtimeJson<{ items: unknown[] }>('GET', withAuthority('/v1/projects?limit=200', authority));
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body.items.length;
}

// ---------------------------------------------------------------------------------------------
// A second, simultaneous Runtime on the other well-known door

function waitForEndpointLine(managed: Managed, what: string): Promise<string> {
  return (async () => {
    const deadline = Date.now() + 60_000;
    for (;;) {
      const line = managed.stdout.split('\n').find((candidate) => candidate.trim().startsWith('{') && candidate.includes('"endpoint"'));
      if (line) return String(JSON.parse(line).endpoint);
      if (managed.child.exitCode !== null) throw new Error(`${what} exited (${managed.child.exitCode}) before its endpoint was ready:\n${managed.stderr.slice(-2000)}`);
      if (Date.now() > deadline) throw new Error(`${what} did not publish its endpoint within 60 s:\n${managed.stderr.slice(-2000)}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  })();
}

interface AuditEntry { method: string; path: string; origin: string | null; status: number; response_bytes: number }

/**
 * A real Runtime daemon with its browser door on `doorPort`, in its own throwaway support root, serving `origin`
 * (the same hosted origin the App is served from). It is the machine's *other* Runtime: the App must never dial it
 * unless `?door=` names it, and the Runtime under test must not share a realm, an instance, a support root or a
 * credential with it.
 */
class LaptopRuntime {
  readonly doorPort: number;
  readonly origin: string;
  readonly label: string;
  tmp = '';
  runtimeUrl = '';
  runtimeInstanceId = '';
  realmId = '';
  productToken = '';
  private supportDir = '';
  private realmDir = '';
  private agentHome = '';
  private managed?: Managed;

  constructor(doorPort: number, origin: string, label: string) {
    this.doorPort = doorPort;
    this.origin = origin;
    this.label = label;
  }

  get credentialPath() { return path.join(this.tmp, 'product-credential.json'); }
  get auditPath() { return path.join(this.tmp, 'door-audit.jsonl'); }
  get doorBase() { return `http://127.0.0.1:${this.doorPort}${DOOR_PREFIX}`; }

  private env(): NodeJS.ProcessEnv {
    const agent = process.env.ASTRID_CHECKOUT ?? path.join(REPO_ROOT, '..', 'astrid-agent');
    return {
      PYTHONDONTWRITEBYTECODE: '1',
      PYTHONUNBUFFERED: '1',
      TMPDIR: this.tmp,
      HOME: this.agentHome,
      PYTHONPATH: [RUNTIME_CHECKOUT, agent].join(path.delimiter),
    };
  }

  async start(): Promise<this> {
    const python = runtimePython();
    if (!python) throw new Error('the PC-2 second Runtime needs an interpreter (set ASTRID_RUNTIME_PYTHON or checkout astrid-runtime/.venv)');
    this.tmp = realpathSync(mkdtempSync(path.join(tmpdir(), 'astrid-pc2-second-')));
    this.agentHome = path.join(this.tmp, 'agent-home');
    mkdirSync(this.agentHome, { recursive: true, mode: 0o700 });
    this.supportDir = path.join(this.tmp, 'support');
    this.realmDir = path.join(this.tmp, 'realm');
    mkdirSync(this.supportDir, { recursive: true, mode: 0o700 });
    execFileSync(python, ['-m', 'runtime_protocol.cli', 'create', '--root', this.realmDir, '--display-name', this.label], {
      cwd: this.tmp, env: this.env(), encoding: 'utf8',
    });
    this.managed = spawnGroup(python, [
      '-m', 'runtime_protocol.cli', 'start', '--root', this.realmDir, '--support-root', this.supportDir,
      '--port', '0', '--display-name', this.label,
      '--door-origin', this.origin, '--door-port', String(this.doorPort),
      '--door-credential-file', this.credentialPath, '--door-audit-log', this.auditPath,
    ], { cwd: this.tmp, env: this.env() });
    this.runtimeUrl = await waitForEndpointLine(this.managed, `the ${this.label} Runtime`);
    const discovery = JSON.parse(readFileSync(path.join(this.supportDir, 'discovery.json'), 'utf8')) as { active_realm: string; runtime_instance_id: string };
    this.realmId = discovery.active_realm;
    this.runtimeInstanceId = discovery.runtime_instance_id;
    // The door listens from the start and answers `runtime_unavailable` until the product credential exists.
    this.productToken = await this.provisionCredential(PRODUCT_ACTOR, path.basename(this.credentialPath));
    return this;
  }

  /** A version 1 scoped credential for `actorId`, minted in *this* Runtime's support root and written mode 0600. */
  async provisionCredential(actorId: string, file: string): Promise<string> {
    const owner = readFileSync(path.join(this.supportDir, 'credentials', 'owner.token'), 'utf8').trim();
    const token = `${actorId.slice(0, 8)}-${randomBytes(24).toString('base64url')}`;
    const response = await fetch(`${this.runtimeUrl}/v1/credentials`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor_id: actorId, credential: token, scope: 'astrid' }),
    });
    if (response.status !== 201) throw new Error(`credential provisioning for ${actorId} failed on ${this.label}: ${response.status} ${await response.text()}`);
    writeFileSync(path.join(this.tmp, file), JSON.stringify({ version: 1, scope: 'astrid', token, actor_id: actorId }), { mode: 0o600 });
    return token;
  }

  async runtimeFetch(pathAndQuery: string, init: RequestInit = {}): Promise<Response> {
    return fetch(`${this.runtimeUrl}${pathAndQuery}`, { ...init, headers: { Authorization: `Bearer ${this.productToken}`, ...init.headers } });
  }

  /** A request to this Runtime's door as the hosted page would send it (its Origin, Host 127.0.0.1:<port>). */
  doorRequest(pathUnderBase: string, init: { method?: string; headers?: Record<string, string>; body?: Buffer | string; host?: string; origin?: string | null } = {}): Promise<RawResponse> {
    const headers: Record<string, string> = { ...init.headers };
    if (init.origin !== null) headers.Origin = init.origin ?? this.origin;
    return rawRequest({ port: this.doorPort, path: `${DOOR_PREFIX}${pathUnderBase}`, method: init.method, headers, body: init.body, host: init.host });
  }

  /** What this Runtime's door judged and served, from its own audit log. */
  audit(): AuditEntry[] {
    try {
      return readFileSync(this.auditPath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as AuditEntry);
    } catch { return []; }
  }

  async stop(): Promise<void> {
    const managed = this.managed;
    this.managed = undefined;
    await stopGroup(managed);
    if (this.tmp) rmSync(this.tmp, { recursive: true, force: true });
  }
}

/**
 * One second Runtime per worker, started on first use and torn down in its own `finally` — a real daemon keeps
 * running for every case that proves the App left it alone.
 */
const machineTest = test.extend<object, { laptop: LaptopRuntime }>({
  laptop: [async ({ harness }, use) => {
    const laptop = new LaptopRuntime(OTHER_DOOR_PORT, harness.origin, `PC-2 ${OTHER_DOOR_ROLE} Runtime`);
    try {
      await laptop.start();
      await use(laptop);
    } finally {
      await laptop.stop();
    }
  }, { scope: 'worker', timeout: 240_000 }],
});

machineTest.describe.configure({ mode: 'serial' });
machineTest.beforeEach(() => {
  skipWhen('direct-journey-harness');
});

// ---------------------------------------------------------------------------------------------
// 1. The build flag and the loopback port whitelist

machineTest.describe('?door= build gate', () => {
  machineTest('the laptop door (17340) and the forwarded door (17341) are distinct, whitelisted origins', () => {
    expect([DIRECT_DOOR_PORT_MIN, DIRECT_DOOR_PORT_MAX]).toEqual([17340, 17349]);
    expect([LAPTOP_DOOR_PORT, FORWARDED_DOOR_PORT].every(isAllowedDirectDoorPort)).toBe(true);
    expect(resolveHostedRuntimeOrigin({})).toBe(`http://127.0.0.1:${LAPTOP_DOOR_PORT}`);
    expect(resolveHostedRuntimeOrigin({ ASTRID_APP_DIRECT_DOOR_PORT: String(FORWARDED_DOOR_PORT) }))
      .toBe(`http://127.0.0.1:${FORWARDED_DOOR_PORT}`);
    // Both doors are loopback origins on the same host, so only the port can tell them apart.
    expect(new URL(resolveHostedRuntimeOrigin({})).hostname).toBe(new URL(resolveHostedRuntimeOrigin({ ASTRID_APP_DIRECT_DOOR_PORT: '17341' })).hostname);
  });

  machineTest('only an explicitly flagged build enables ?door=, and only inside the whitelist', () => {
    expect(resolveHostedDirectDoorQueryEnabled({})).toBe('');
    expect(resolveHostedDirectDoorQueryEnabled({ ASTRID_APP_DIRECT_DOOR_PORT: '17341' })).toBe('true');

    expect(parseDirectDoorQueryPort(`?door=${FORWARDED_DOOR_PORT}`)).toEqual({ present: true, port: FORWARDED_DOOR_PORT });
    expect(parseDirectDoorQueryPort(`?door=${LAPTOP_DOOR_PORT}`)).toEqual({ present: true, port: LAPTOP_DOOR_PORT });
    for (const port of [17339, 17350, 8080]) {
      expect(isAllowedDirectDoorPort(port), String(port)).toBe(false);
      expect(() => parseDirectDoorQueryPort(`?door=${port}`), String(port)).toThrow(/\?door=/);
    }
    for (const search of ['?door=abc', '?door=', '?door=17341&door=17342']) {
      expect(() => parseDirectDoorQueryPort(search), search).toThrow(/\?door=/);
    }
  });

  machineTest('the door the build dials and the other door are two live Runtimes with different realms', async ({ harness, laptop }) => {
    const dialled = await harness.doorRequest('/v1/health');
    expect(dialled.status).toBe(200);
    expect(dialled.json().runtime_instance_id).toBe(harness.runtimeInstanceId);

    const other = await laptop.doorRequest('/v1/health');
    expect(other.status).toBe(200);
    expect(other.json().runtime_instance_id).toBe(laptop.runtimeInstanceId);

    // One machine, two live Runtimes: only the port and their own identity tell them apart.
    expect(harness.doorPort).toBe(COMPILED_DOOR_PORT);
    expect(laptop.doorPort).toBe(OTHER_DOOR_PORT);
    expect(laptop.runtimeInstanceId).not.toBe(harness.runtimeInstanceId);
    expect(laptop.realmId).not.toBe(harness.realmId);
    expect(laptop.doorBase).not.toBe(harness.doorBase);
  });

  machineTest('the shipped App dials its compiled door and never the other door', async ({ page, harness, laptop }) => {
    const dialled = recordRequests(page);
    const otherBefore = laptop.audit().length;
    await openApp(page, harness);
    await expectConnected(page);

    const ports = dialledDoorPorts(dialled);
    expect(ports.length).toBeGreaterThan(0);
    expect([...new Set(ports)], 'every Runtime request went to the build’s compiled door').toEqual([COMPILED_DOOR_PORT]);
    // Nothing of this page reached the other Runtime: not a probe, and not a write.
    expect(laptop.audit().length).toBe(otherBefore);
  });

  machineTest('a disallowed ?door= is refused before a single request', async ({ page, harness, laptop }) => {
    const dialled = recordRequests(page);
    const otherBefore = laptop.audit().length;
    for (const search of ['door=17339', 'door=17350', 'door=8080', 'door=abc']) {
      await page.goto(`${harness.origin}${APP_ENTRY_ROUTE}?${search}`);
      // The App may render its connection panel or refuse to boot; either way nothing left for a foreign door.
      await expect(page.locator('body')).toBeVisible();
    }
    const ports = dialledDoorPorts(dialled);
    expect(ports).not.toContain(17339);
    expect(ports).not.toContain(17350);
    expect(ports).not.toContain(8080);
    expect(ports).not.toContain(OTHER_DOOR_PORT);
    expect(laptop.audit().length).toBe(otherBefore);
  });

  machineTest('a ?door= selection dials only the door it names', async ({ page, harness, laptop }) => {
    const dialled = recordRequests(page);
    const otherBefore = laptop.audit().length;
    await page.goto(`${harness.origin}${APP_ENTRY_ROUTE}?door=${OTHER_DOOR_PORT}`);
    await expect.poll(() => dialledDoorPorts(dialled).includes(OTHER_DOOR_PORT), { timeout: 30_000 }).toBe(true);
    // The selection replaces the compiled door: nothing went to the door this build dials by default.
    expect(dialledDoorPorts(dialled)).not.toContain(COMPILED_DOOR_PORT);
    // And the named Runtime really answered the page.
    await expect.poll(() => laptop.audit().length, { timeout: 20_000 }).toBeGreaterThan(otherBefore);
    expect(laptop.audit().some((entry) => entry.origin === harness.origin && entry.status === 200)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// 2. The door refuses everything the page's origin does not authorise

machineTest.describe('door authority', () => {
  machineTest('the door refuses a wrong Origin, a rebinding Host and a missing Origin with 403', async ({ harness }) => {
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

  machineTest('a cross-site write is refused and leaves the realm untouched', async ({ harness }) => {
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

  machineTest('a write carrying a cross-site simple content type is refused 415 before dispatch', async ({ harness }) => {
    const before = await projectCount(harness);
    // The hosted Origin admits the request; the payload's own media type is what a form or `fetch` string would use.
    for (const mediaType of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=pc2']) {
      const refused = await harness.doorRequest('/v1/projects', {
        method: 'POST',
        headers: { 'Content-Type': mediaType, 'Idempotency-Key': `pc2-415-${mediaType}` },
        body: JSON.stringify({ name: 'simple payload' }),
      });
      expect(refused.status, mediaType).toBe(415);
      expect(refused.json().error).toBe('unsupported_content_type');
    }
    expect(await projectCount(harness)).toBe(before);
  });

  machineTest('a wrong-first-target write answers from another realm and never touches the selected Runtime', async ({ harness, laptop }) => {
    const before = await projectCount(harness);
    const otherBefore = laptop.audit().length;

    // The classic wrong-first-target: the page was steered at the other door, where the Runtime the App selected
    // does not answer. The door that answers names a different realm and instance, which is exactly what the App's
    // pre-write target guard binds before it permits any edit.
    const other = await laptop.doorRequest('/v1/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'pc2-wrong-target' },
      body: JSON.stringify({ name: 'wrong first target' }),
    });
    expect(other.status).toBe(201);
    expect(other.json().data.realm_id).toBe(laptop.realmId);
    expect(other.json().data.realm_id).not.toBe(harness.realmId);
    expect(laptop.audit().length).toBeGreaterThan(otherBefore);

    // And the selected Runtime is unchanged: no edit of this case reached it.
    expect(await projectCount(harness)).toBe(before);
    const health = await harness.doorRequest('/v1/health');
    expect(health.json().runtime_instance_id).toBe(harness.runtimeInstanceId);
    expect(health.json().runtime_instance_id).not.toBe(laptop.runtimeInstanceId);
  });

  machineTest('a door credential that names another actor is refused with 503 runtime_identity_mismatch', async ({ harness }) => {
    const credential = harness.credentialPath;
    const backup = readFileSync(credential);
    try {
      // A different actor's token, in a file that claims to be the product connector: the door binds the credential
      // file to the actor it names and refuses the mismatch before it reads anything of the realm.
      const foreign = await harness.provisionCredential('astrid-pc2-foreign', 'pc2-foreign-credential.json');
      expect(foreign).not.toBe(harness.productToken);
      writeFileSync(credential, JSON.stringify({ version: 1, scope: 'astrid', token: foreign, actor_id: PRODUCT_ACTOR }), { mode: 0o600 });

      const refused = await harness.doorRequest('/v1/health');
      expect(refused.status).toBe(503);
      expect(refused.json().error).toBe('runtime_identity_mismatch');
      expect(refused.text).not.toContain(harness.productToken);
      expect(refused.text).not.toContain(foreign);
    } finally {
      writeFileSync(credential, backup, { mode: 0o600 });
      await harness.resetToHealthy();
    }
    expect((await harness.doorRequest('/v1/health')).status).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------
// 3. Fresh actors

machineTest.describe('fresh actor provisioning', () => {
  machineTest('a clean profile gets its own actor credential, stored owner-only, in each Runtime’s own support root', async ({ harness, laptop }) => {
    const actorId = `astrid-pc2-fresh-${Date.now().toString(36)}`;
    const file = 'pc2-fresh-credential.json';

    const token = await harness.provisionCredential(actorId, file);
    const otherToken = await laptop.provisionCredential(actorId, file);
    expect(token).not.toBe(harness.productToken);
    expect(otherToken).not.toBe(laptop.productToken);
    // Separate support roots: the same actor name is a different credential on each Runtime, never a copied bearer.
    expect(otherToken).not.toBe(token);

    for (const stored of [path.join(harness.tmp, file), path.join(laptop.tmp, file)]) {
      expect(JSON.parse(readFileSync(stored, 'utf8'))).toMatchObject({ version: 1, scope: 'astrid', actor_id: actorId });
      expect(statSync(stored).mode & 0o777).toBe(0o600);
    }

    // Each Runtime authenticates its own fresh actor as itself, not as the product connector.
    for (const [runtimeUrl, bearer] of [[harness.runtimeUrl, token], [laptop.runtimeUrl, otherToken]] as const) {
      const response = await fetch(`${runtimeUrl}/v1/handshake`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ protocol: 'workspace.v1', client_name: 'pc2-fresh', client_version: '1', requested_scopes: ['handshake'] }),
      });
      const handshake = await response.json() as { actor_id?: unknown };
      expect(response.status).toBe(200);
      expect(handshake.actor_id).toBe(actorId);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// 4. Media seeking

machineTest.describe('Range seeking', () => {
  machineTest('a byte range is served 206 with the exact bytes, and an unsatisfiable one is refused 416', async ({ harness }) => {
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

machineTest.describe('runtime restart and tunnel recovery', () => {
  machineTest('a transient tunnel drop recovers by itself on the original Runtime, and the other Runtime stays live', async ({ page, harness, laptop }) => {
    const replacedInstance = harness.runtimeInstanceId;
    const otherInstance = laptop.runtimeInstanceId;
    await openApp(page, harness);
    await expectConnected(page);
    // A mark on this page: a reload would clear it, a reconnect would not.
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
    const health = await harness.doorRequest('/v1/health');
    expect(health.status).toBe(200);
    expect(health.json().runtime_instance_id).toBe(replacedInstance);
    await expect(page.locator(UI.status)).toHaveAttribute('data-state', 'connected');

    // The other Runtime was never part of this recovery, and is still live on its own door.
    const other = await laptop.doorRequest('/v1/health');
    expect(other.status).toBe(200);
    expect(other.json().runtime_instance_id).toBe(otherInstance);
  });

  machineTest('a replaced Runtime instance is caught by the App identity fence', async ({ page, harness }) => {
    await openApp(page, harness);
    await expectConnected(page);
    await openSeededTimeline(page, harness);

    // An unsaved draft is what keeps the App's own reload waiting, so the card is a state a reader can see rather
    // than the few milliseconds between the replacement answering and `window.location.reload()`
    // (`RuntimeConnectionPill.tsx` reloads at once when nothing is dirty; `draftSafeReload.ts` holds the page while a
    // draft is flushed). Held exactly as `direct-journey.spec.ts` holds it for the same restart.
    const hold = await holdTimelineSaves(page);
    await editFirstTrackName(page, 'Draft kept across the restart');
    await expect.poll(() => hold.requests.length, { timeout: 20_000 }).toBeGreaterThan(0);
    // A mark on this page: the App's own reload replaces the document and clears it; a silent rebind would keep it.
    await page.evaluate(() => { (window as unknown as { __pc2RestartMark: boolean }).__pc2RestartMark = true; });

    const instanceBefore = harness.runtimeInstanceId;
    await harness.restartRuntime();
    expect(harness.runtimeInstanceId).not.toBe(instanceBefore);

    // The App never silently rebinds to the replacement: it says so and waits for a reload.
    await expect(page.getByRole('heading', { name: 'Astrid restarted' })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(UI.status).getByRole('button', { name: 'Reload' })).toBeVisible();
    // Waits, rather than carrying the old document on against the replacement: nothing here was replaced under it.
    expect(await page.evaluate(() => (window as unknown as { __pc2RestartMark?: boolean }).__pc2RestartMark)).toBe(true);

    // The draft settles into durable storage, and the App reloads its own page onto the replacement Runtime; the
    // fresh document is the one that binds to it, and the card is gone.
    await hold.abortHeld();
    await page.waitForFunction(() => !(window as unknown as { __pc2RestartMark?: boolean }).__pc2RestartMark, undefined, { timeout: 60_000 });
    await expectConnected(page);
    await expect(page.getByRole('heading', { name: 'Astrid restarted' })).toHaveCount(0);
  });

  machineTest('a transient tunnel drop recovers on the replaced Runtime, and the other Runtime stays live', async ({ page, harness, laptop }) => {
    const otherInstance = laptop.runtimeInstanceId;
    await openApp(page, harness);
    await expectConnected(page);
    await page.evaluate(() => { (window as unknown as { __pc2Tunnel: boolean }).__pc2Tunnel = true; });

    harness.withdrawProductCredential();
    await expect.poll(async () => (await harness.doorRequest('/v1/health').catch(() => undefined))?.status, { timeout: 20_000 })
      .not.toBe(200);
    harness.restoreProductCredential();
    await harness.resetToHealthy();

    await expectConnected(page);
    expect(await page.evaluate(() => (window as unknown as { __pc2Tunnel?: boolean }).__pc2Tunnel)).toBe(true);
    expect((await harness.doorRequest('/v1/health')).status).toBe(200);

    // Port and actor isolation: the other Runtime is untouched by the replacement and still serves its own instance.
    const other = await laptop.doorRequest('/v1/health');
    expect(other.status).toBe(200);
    expect(other.json().runtime_instance_id).toBe(otherInstance);
  });
});
