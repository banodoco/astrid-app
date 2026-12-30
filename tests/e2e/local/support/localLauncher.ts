/**
 * Machinery for the local workspace launcher journey (Plan 155, card LE-5).
 *
 * Unlike the hosted "direct journey" harness, nothing here builds or serves a hosted bundle and nothing opens the
 * Runtime's browser door as a page: the person's own launcher (`scripts/dev-local-workspace.mjs`) starts their editor on
 * loopback, and the Runtime it points at is a real `astrid_runtime run` daemon over its own throwaway SQLite realm.
 *
 * Isolation rules every helper follows:
 *   - one `mkdtemp` root per workspace, realpath'd (macOS `/var` and `TMPDIR` are symlinks, and the Runtime refuses a
 *     source manifest with a symlink component), used as the data root, the Runtime home and the realm root;
 *   - free loopback ports only, never the developer's 5180 or the standard door port;
 *   - every child is spawned in its own process group and killed by group, so no Runtime, Vite or npm process survives;
 *   - Vite writes its optimizer cache into a private `ASTRID_VITE_CACHE_DIR` (see `config/vite/vite.config.ts`): the
 *     worktree's `node_modules` is a symlink, so Vite's default cache dir would be the developer's own `node_modules/.vite`
 *     and this journey's different root hash would invalidate the cache their running editor is using;
 *   - a start that fails part way through removes everything it created before it rethrows, and teardown attempts every
 *     step even when an earlier one fails: no run leaves a process, a worktree or a temp root for the next one;
 *   - nothing outside the temp root is written (`~/Astrid/r19-data` and the running editor are never touched).
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer, createConnection } from 'node:net';
import http from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The astrid-app checkout this journey runs (the spec and its support live under `<app>/tests/e2e/local`). */
export const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
/** The release checkout that holds `astrid-agent`, `astrid-runtime` and the shared `.venv` beside the app. */
export const RELEASE_ROOT = path.dirname(APP_ROOT);

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A private checkout of this repo to launch from.
 *
 * The launcher is the machine's only local update coordinator and keeps its receipt (`astrid-local-update.json`) in the
 * Git metadata of the tree it runs in, refusing to start while that receipt's owner is alive. So a second launcher — this
 * journey's — needs its own Git metadata, and a linked worktree is exactly that (the launcher's own comment calls it
 * "this worktree's private Git metadata"). `node_modules` is shared by symlink so nothing is installed twice.
 */
export function createAppWorktree(): string {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), 'astrid-launcher-app-')));
  const appRoot = path.join(scratch, 'app');
  try {
    // Git reports its progress on stderr; the journey's own output stays readable without it.
    execFileSync('git', ['-C', APP_ROOT, 'worktree', 'add', '--detach', appRoot, 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] });
    symlinkSync(path.join(APP_ROOT, 'node_modules'), path.join(appRoot, 'node_modules'), 'dir');
  } catch (error) {
    // A worktree that could not be finished is still this call's own mess: no scratch root, no metadata entry.
    removeAppWorktree(appRoot);
    throw error;
  }
  return appRoot;
}

/** Remove a worktree made by `createAppWorktree`, its metadata entry included. The real `node_modules` is never touched. */
export function removeAppWorktree(appRoot: string): void {
  try {
    unlinkSync(path.join(appRoot, 'node_modules'));
  } catch { /* Already gone. */ }
  try {
    execFileSync('git', ['-C', APP_ROOT, 'worktree', 'remove', '--force', appRoot], { stdio: 'ignore' });
  } catch { /* Removed below regardless. */ }
  rmSync(path.dirname(appRoot), { recursive: true, force: true });
  try {
    execFileSync('git', ['-C', APP_ROOT, 'worktree', 'prune'], { stdio: 'ignore' });
  } catch { /* Pruning is housekeeping. */ }
}

export interface LauncherEnvironment {
  readonly python: string;
  readonly runtimeCheckout: string;
  readonly sourceCheckout: string | null;
}

function existingFile(candidate: string | undefined): string | null {
  if (!candidate) return null;
  try {
    return statSync(candidate).isFile() ? candidate : null;
  } catch {
    return null;
  }
}

/** Whether a loopback port accepts connections: the check that a stopped server really stopped. */
export function portIsOpen(port: number): Promise<boolean> {
  return portAnswers(port);
}

/**
 * The Runtime's interpreter and checkouts, resolved the way the developer's machine actually has them: an explicit
 * `ASTRID_RUNTIME_PYTHON`/`ASTRID_RUNTIME_CHECKOUT`/`ASTRID_CHECKOUT` wins, then the release checkout's shared venv and
 * sibling checkouts. A missing interpreter is a hard failure with the paths it looked at, never a silent skip.
 */
export function resolveLauncherEnvironment(): LauncherEnvironment {
  const runtimeCheckoutCandidate = realpathSafely(process.env.ASTRID_RUNTIME_CHECKOUT ?? path.join(RELEASE_ROOT, 'astrid-runtime'));
  if (!runtimeCheckoutCandidate || !existsSync(path.join(runtimeCheckoutCandidate, 'runtime_protocol', 'cli.py'))) {
    throw new Error(`No astrid-runtime checkout: looked for ${runtimeCheckoutCandidate ?? process.env.ASTRID_RUNTIME_CHECKOUT} (set ASTRID_RUNTIME_CHECKOUT)`);
  }
  const pythonCandidates = [
    process.env.ASTRID_RUNTIME_PYTHON,
    path.join(RELEASE_ROOT, '.venv', 'bin', 'python'),
    path.join(APP_ROOT, '.venv', 'bin', 'python'),
    path.join(runtimeCheckoutCandidate, '.venv', 'bin', 'python'),
  ].map((candidate) => (candidate ? path.resolve(candidate) : undefined));
  const python = pythonCandidates.map(existingFile).find((candidate) => candidate !== null) ?? null;
  if (!python) {
    throw new Error(`No Runtime Python: set ASTRID_RUNTIME_PYTHON or create one of ${pythonCandidates.filter(Boolean).join(', ')}`);
  }
  const sourceCheckoutCandidate = process.env.ASTRID_CHECKOUT ?? path.join(RELEASE_ROOT, 'astrid-agent');
  const sourceCheckout = realpathSafely(sourceCheckoutCandidate);
  return {
    python,
    runtimeCheckout: runtimeCheckoutCandidate,
    sourceCheckout: sourceCheckout && existsSync(path.join(sourceCheckout, 'astrid')) ? sourceCheckout : null,
  };
}

function realpathSafely(candidate: string): string | null {
  try {
    return realpathSync(candidate);
  } catch {
    return null;
  }
}

/** A free loopback port, released before the caller uses it (Vite and the Runtime are told `--strictPort`-style ports). */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error('Could not allocate a loopback port'))));
    });
  });
}

function portAnswers(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const settle = (answer: boolean) => {
      socket.destroy();
      resolve(answer);
    };
    socket.once('connect', () => settle(true));
    socket.once('error', () => settle(false));
  });
}

async function waitForPortState(port: number, listening: boolean, timeoutMs: number, describeFailure: () => string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if ((await portAnswers(port)) === listening) return;
    if (Date.now() >= deadline) throw new Error(describeFailure());
    await delay(100);
  }
}

/**
 * The failure a child could not be started with: `spawn` reports a missing executable, a missing working directory or a
 * bad shebang as an `'error'` event and never an `'exit'`, and the child it could not start has no `pid`. Every wait for
 * a child to stop has to see it, or a start that failed looks like one that is still coming.
 */
const spawnFailures = new WeakMap<ChildProcess, Error>();

/**
 * Attach the spawn-failure listener every child in this module needs. Without it an `'error'` event has no listener, which
 * is an uncaught exception that takes the whole process down instead of rolling the failed start back; with it, the
 * caller's readiness wait and this module's exit waits both see a child that never ran.
 */
function watchForSpawnFailure(child: ChildProcess, onFailure: (error: Error) => void): void {
  child.once('error', (error: Error) => {
    if (!spawnFailures.has(child)) spawnFailures.set(child, error);
    onFailure(error);
  });
}

/**
 * Signal the child's whole process group. The group outlives the direct child, so the group is signalled even when that
 * child has already exited: a Vite or Runtime that was left behind is in the group, not the direct child.
 */
function terminateGroup(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): void {
  if (child.pid === undefined) return;
  if (child.exitCode !== null || child.signalCode !== null) {
    try {
      process.kill(-child.pid, signal);
    } catch { /* The group is already empty: nothing was left behind. */ }
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    child.kill(signal);
  }
}

/**
 * Wait for `child` to exit, forcing the whole group with SIGKILL once `timeoutMs` has passed. The losing timer is always
 * cleared, so a wait never keeps the caller's event loop alive, and a process that survives the forced kill is reported
 * as `false` rather than being passed off as stopped.
 */
async function awaitExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  // A child that could not be spawned is not running: it has no `pid` and will never exit. Its `'error'` event is its end,
  // whether that already happened (the WeakMap) or happens while this wait is outstanding (the listener below).
  if (child.exitCode !== null || child.signalCode !== null || spawnFailures.has(child)) return true;
  const exited = new Promise<true>((resolve) => {
    child.once('exit', () => resolve(true));
    child.once('error', () => resolve(true));
  });
  let patient: NodeJS.Timeout | undefined;
  let forced: NodeJS.Timeout | undefined;
  try {
    const timedOut = new Promise<false>((resolve) => { patient = setTimeout(() => resolve(false), timeoutMs); });
    if (await Promise.race([exited, timedOut])) return true;
    terminateGroup(child, 'SIGKILL');
    const forceTimedOut = new Promise<false>((resolve) => { forced = setTimeout(() => resolve(false), 5_000); });
    return await Promise.race([exited, forceTimedOut]);
  } finally {
    clearTimeout(patient);
    clearTimeout(forced);
  }
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** Report everything collected while cleaning up, so a caller never mistakes a failed cleanup for a clean one. */
function throwFailures(context: string, failures: readonly Error[]): void {
  if (failures.length === 0) return;
  if (failures.length === 1) throw failures[0];
  throw new AggregateError(failures, context);
}

/** Processes whose command line mentions `needle`: the orphan check the journey runs after its teardown. */
export function processesMentioning(needle: string): string[] {
  const output = execFileSync('ps', ['-Ao', 'pid=,args='], { encoding: 'utf8' });
  return output.split('\n')
    .map((line) => line.trim())
    .filter((line) => line.includes(needle) && !line.includes('ps -Ao'));
}

/** Wait (bounded) for every process naming `needle` to be gone, then report whatever is left. */
export async function waitForNoProcesses(needle: string, timeoutMs = 20_000): Promise<string[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const remaining = processesMentioning(needle);
    if (remaining.length === 0 || Date.now() >= deadline) return remaining;
    await delay(200);
  }
}

export interface SeedProject {
  readonly name: string;
  readonly slug: string;
  readonly timelineId: string;
  readonly timelineName: string;
}

export interface TempRuntimeOptions {
  /** The hosted page the Runtime's door answers, or `off` for no door (`--hosted-origin`). */
  readonly hostedOrigin: 'https://astrid.haus' | 'off';
  readonly projects?: readonly SeedProject[];
  /** The project the authenticated workspace actor's Runtime selection is set to, after seeding. */
  readonly selectName?: string;
}

interface DiscoveryRecord {
  readonly endpoint: string;
  readonly credential_file: string;
  readonly runtime_instance_id: string;
  readonly active_realm: string;
  readonly realm_root: string;
  readonly pid: number;
  readonly door_endpoint?: string;
  readonly door_origin?: string;
}

interface ReadAuthority {
  readonly actor_id: string;
  readonly realm_id: string;
  readonly runtime_instance_id: string;
  readonly runtime_session_id: string;
}

/**
 * One isolated Runtime: its own data root, realm, credentials, log directory and daemon process. It is started with
 * `astrid_runtime run` in the foreground (the way the developer's own `start-r19.sh` does), so this process owns it and
 * can stop and restart it on the same realm exactly as a person stopping and starting Astrid would.
 */
export class TempRuntime {
  readonly root: string;
  readonly dataRoot: string;
  readonly realmRoot: string;
  readonly manifestPath: string;
  readonly launchEnvironment: LauncherEnvironment;

  private readonly hostedOrigin: 'https://astrid.haus' | 'off';
  private child: ChildProcess | null = null;
  /** The failure `spawn` reported for the current child, or null: a Runtime whose process never started. */
  private spawnError: Error | null = null;
  private logPath: string;
  private discovery: DiscoveryRecord | null = null;
  private idempotencyOrdinal = 0;
  private readonly seededProjectIds = new Map<string, string>();

  private constructor(root: string, environment: LauncherEnvironment, hostedOrigin: 'https://astrid.haus' | 'off') {
    this.root = root;
    this.dataRoot = path.join(root, 'data-root');
    this.realmRoot = path.join(root, 'realm');
    this.manifestPath = path.join(root, 'source-manifest.json');
    this.launchEnvironment = environment;
    this.hostedOrigin = hostedOrigin;
    this.logPath = path.join(root, 'runtime.log');
  }

  /** Provision a fresh (or seeded) workspace on a brand-new temp root and start its Runtime. */
  static async start(options: TempRuntimeOptions): Promise<TempRuntime> {
    const environment = resolveLauncherEnvironment();
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'astrid-launcher-entry-')));
    const runtime = new TempRuntime(root, environment, options.hostedOrigin);
    try {
      // The Runtime refuses a manifest with a symlinked component, so the temp root is realpath'd above.
      writeFileSync(runtime.manifestPath, `${JSON.stringify({
        profile: 'astrid',
        runtime_checkout: environment.runtimeCheckout,
        source_checkout: environment.sourceCheckout ?? environment.runtimeCheckout,
      }, null, 2)}\n`);
      mkdirSync(path.join(root, 'home'), { recursive: true });
      runtime.cli(['workspace', 'create', '--profile', 'astrid', '--data-root', runtime.dataRoot, '--realm-root', runtime.realmRoot, '--source-manifest', runtime.manifestPath, '--json']);
      await runtime.start();
      if (options.projects?.length) await runtime.seed(options.projects, options.selectName);
    } catch (error) {
      // From the temp root onwards this workspace is this class's own: a start that fails removes all of it before it
      // rethrows, so a seed or startup failure can never leave the daemon running or the root behind.
      try {
        await runtime.dispose();
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], `The Runtime at ${root} did not start and its cleanup failed too`);
      }
      throw error;
    }
    return runtime;
  }

  get endpoint(): string {
    const record = this.requireDiscovery();
    return record.endpoint;
  }

  get doorEndpoint(): string {
    const record = this.requireDiscovery();
    if (!record.door_endpoint) throw new Error('The Runtime did not open its browser door');
    return record.door_endpoint;
  }

  get instanceId(): string {
    return this.requireDiscovery().runtime_instance_id;
  }

  get realmId(): string {
    return this.requireDiscovery().active_realm;
  }

  get log(): string {
    try {
      return readFileSync(this.logPath, 'utf8');
    } catch {
      return '';
    }
  }

  /** Start (or restart) the daemon on this data root. A restart reuses the realm and gets a new runtime instance id. */
  async start(): Promise<void> {
    if (this.child && this.child.exitCode === null) return;
    // A stopped Runtime removes discovery.json; remove it first so a stale record can never be read as this start's.
    rmSync(path.join(this.dataRoot, 'runtime', 'discovery.json'), { force: true });
    this.discovery = null;
    this.logPath = path.join(this.root, `runtime.run-${Date.now()}.log`);
    const args = [
      '-m', 'astrid_runtime', 'run', '--profile', 'astrid', '--data-root', this.dataRoot,
      '--source-manifest', this.manifestPath, '--hosted-origin', this.hostedOrigin, '--door-port', '0',
    ];
    this.spawnError = null;
    const child = spawn(this.launchEnvironment.python, args, {
      cwd: this.launchEnvironment.runtimeCheckout,
      env: this.childEnvironment(),
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;
    // An interpreter that cannot be run is an `'error'` event, never an `'exit'`: the readiness wait has to reject on it
    // and the teardown has to kill nothing, instead of hanging on a process that will never start.
    watchForSpawnFailure(child, (error) => { this.spawnError = error; });
    let output = '';
    const collect = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      writeFileSync(this.logPath, output);
    };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    child.once('exit', (code, signal) => {
      output += `\n[runtime exited code=${code} signal=${signal}]\n`;
      writeFileSync(this.logPath, output);
    });
    await this.waitUntilHealthy();
  }

  /** Stop the daemon and wait for its endpoint to stop answering, leaving the realm on disk for a later restart. */
  async stop(): Promise<void> {
    const child = this.child;
    if (!child) return;
    const port = this.discovery ? Number(new URL(this.discovery.endpoint).port) : null;
    this.child = null;
    this.discovery = null;
    const failures: Error[] = [];
    terminateGroup(child);
    try {
      if (!(await awaitExit(child, 20_000))) failures.push(new Error(`The Runtime process ${child.pid} was still running after SIGKILL`));
    } catch (error) {
      failures.push(asError(error));
    }
    if (port) {
      try {
        await waitForPortState(port, false, 20_000, () => `Runtime endpoint 127.0.0.1:${port} still answers after SIGTERM`);
      } catch (error) {
        failures.push(asError(error));
      }
    }
    throwFailures(`Stopping the Runtime at ${this.dataRoot}`, failures);
  }

  /** Remove every trace of this workspace once nothing is running on it. */
  async dispose(): Promise<void> {
    const failures: Error[] = [];
    // A stop that could not confirm the exit must not stop the root from being removed: both are attempted, both reported.
    try {
      await this.stop();
    } catch (error) {
      failures.push(asError(error));
    }
    try {
      rmSync(this.root, { recursive: true, force: true });
    } catch (error) {
      failures.push(asError(error));
    }
    throwFailures(`Disposing the Runtime at ${this.root}`, failures);
  }

  private childEnvironment(): NodeJS.ProcessEnv {
    const { python, runtimeCheckout, sourceCheckout } = this.launchEnvironment;
    return {
      ...process.env,
      ASTRID_RUNTIME_PYTHON: python,
      ASTRID_RUNTIME_CHECKOUT: runtimeCheckout,
      ASTRID_RUNTIME_HOME: path.join(this.root, 'home'),
      ...(sourceCheckout ? { ASTRID_CHECKOUT: sourceCheckout, PYTHONPATH: [sourceCheckout, runtimeCheckout].join(path.delimiter) } : {}),
    };
  }

  /** One `astrid_runtime` CLI call against this workspace, JSON out. */
  private cli(args: readonly string[]): void {
    execFileSync(this.launchEnvironment.python, ['-m', 'astrid_runtime', ...args], {
      cwd: this.launchEnvironment.runtimeCheckout,
      env: { ...this.childEnvironment(), ASTRID_RUNTIME_PYTHON: this.launchEnvironment.python },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  private requireDiscovery(): DiscoveryRecord {
    if (!this.discovery) throw new Error(`The Runtime at ${this.dataRoot} is not running`);
    return this.discovery;
  }

  private readDiscovery(): DiscoveryRecord | null {
    try {
      const record = JSON.parse(readFileSync(path.join(this.dataRoot, 'runtime', 'discovery.json'), 'utf8')) as DiscoveryRecord;
      return record && typeof record.endpoint === 'string' && typeof record.credential_file === 'string' ? record : null;
    } catch {
      return null;
    }
  }

  private readToken(record: DiscoveryRecord): string {
    const credential = JSON.parse(readFileSync(record.credential_file, 'utf8')) as { token?: string };
    if (typeof credential.token !== 'string' || !credential.token) throw new Error('The Runtime credential has no token');
    return credential.token;
  }

  private async waitUntilHealthy(timeoutMs = 120_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (this.spawnError) throw new Error(`The Runtime process could not be started: ${this.spawnError.message}`);
      const record = this.readDiscovery();
      if (record) {
        try {
          const health = await this.request('/v1/health', undefined, record) as { status?: string; runtime_instance_id?: string };
          if (health?.status === 'ok' && typeof health.runtime_instance_id === 'string') {
            this.discovery = record;
            return;
          }
        } catch { /* Not ready yet. */ }
      }
      if (this.child?.exitCode !== null && this.child?.exitCode !== undefined) {
        throw new Error(`The Runtime exited with code ${this.child.exitCode} before it was healthy:\n${this.log}`);
      }
      if (Date.now() >= deadline) throw new Error(`The Runtime did not become healthy in ${timeoutMs}ms:\n${this.log}`);
      await delay(250);
    }
  }

  private async request(pathname: string, init: RequestInit = {}, record = this.requireDiscovery()): Promise<unknown> {
    const response = await fetch(`${record.endpoint}${pathname}`, {
      ...init,
      headers: { Authorization: `Bearer ${this.readToken(record)}`, Accept: 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      throw new Error(`${init.method ?? 'GET'} ${pathname} failed: HTTP ${response.status} ${await response.text()}`);
    }
    return response.status === 204 ? undefined : await response.json();
  }

  /** The four-field read authority the App client binds: health names the instance and session, handshake the actor, realm the realm. */
  async authority(): Promise<ReadAuthority> {
    const health = await this.request('/v1/health') as { runtime_instance_id: string; runtime_session_id: string };
    const realm = await this.request('/v1/realm') as { realm_id: string };
    const handshake = await this.request('/v1/handshake', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        protocol: 'workspace.v1',
        client_name: 'astrid-local-launcher',
        client_version: '1',
        requested_scopes: ['handshake', 'projects:read', 'projects:write', 'objects:read', 'objects:write', 'tasks:read', 'tasks:write'],
      }),
    }) as { actor_id: string };
    return {
      actor_id: handshake.actor_id,
      realm_id: realm.realm_id,
      runtime_instance_id: health.runtime_instance_id,
      runtime_session_id: health.runtime_session_id,
    };
  }

  private nextIdempotencyKey(purpose: string): string {
    this.idempotencyOrdinal += 1;
    return `le5-${purpose}-${String(this.idempotencyOrdinal).padStart(3, '0')}`;
  }

  async listProjects(): Promise<Array<{ project_id: string; name: string; slug: string; created_at: string; archived?: boolean; metadata: Record<string, unknown> }>> {
    const authority = await this.authority();
    const items: Array<{ project_id: string; name: string; slug: string; created_at: string; archived?: boolean; metadata: Record<string, unknown> }> = [];
    let cursor: string | null = null;
    do {
      const query = new URLSearchParams({ limit: '200', expected_authority: JSON.stringify(authority) });
      if (cursor) query.set('cursor', cursor);
      const page = await this.request(`/v1/projects?${query}`) as { items: typeof items; next_cursor: string | null };
      items.push(...page.items);
      cursor = page.next_cursor;
    } while (cursor);
    return items;
  }

  async projectCount(): Promise<number> {
    return (await this.listProjects()).length;
  }

  async listTimelines(projectId: string): Promise<Array<{ timeline_id: string; name: string | null; head_revision_id: string | null; archived: boolean | null }>> {
    const authority = await this.authority();
    const query = new URLSearchParams({ limit: '50', expected_authority: JSON.stringify(authority) });
    const page = await this.request(`/v1/projects/${projectId}/timelines?${query}`) as { items: Array<{ timeline_id: string; name: string | null; head_revision_id: string | null; archived: boolean | null }> };
    return page.items;
  }

  /** The authenticated workspace actor's Runtime selection (the only durable resume home the App reads). */
  async workspaceSelection(): Promise<{ actor_id: string; scope: string; project: { project_id: string; name: string } } | null> {
    const record = this.requireDiscovery();
    const response = await fetch(`${record.endpoint}/v1/projects/selection`, {
      headers: { Authorization: `Bearer ${this.readToken(record)}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`GET /v1/projects/selection failed: HTTP ${response.status} ${await response.text()}`);
    return await response.json() as { actor_id: string; scope: string; project: { project_id: string; name: string } };
  }

  async selectWorkspaceProject(projectId: string): Promise<void> {
    await this.request('/v1/projects/selection', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': this.nextIdempotencyKey('select') },
      body: JSON.stringify({ project: projectId, scope: 'workspace' }),
    });
  }

  /** The seeded project's id, once `start` has seeded this workspace. */
  projectId(name: string): string {
    const projectId = this.seededProjectIds.get(name);
    if (!projectId) throw new Error(`No seeded project named ${name}`);
    return projectId;
  }

  /** Seed real projects (each with its own timeline) and the workspace selection, in creation order. */
  async seed(projects: readonly SeedProject[], selectName?: string): Promise<void> {
    for (const project of projects) {
      const created = await this.request('/v1/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': this.nextIdempotencyKey(`project-${project.slug}`) },
        body: JSON.stringify({ name: project.name, slug: project.slug, metadata: { aspect_ratio: '16:9' } }),
      }) as { data: { project_id: string } };
      await this.request(`/v1/projects/${created.data.project_id}/timelines`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': this.nextIdempotencyKey(`timeline-${project.timelineId}`) },
        body: JSON.stringify({ timeline_id: project.timelineId, name: project.timelineName }),
      });
      this.seededProjectIds.set(project.name, created.data.project_id);
    }
    if (selectName) await this.selectWorkspaceProject(this.projectId(selectName));
  }
}

export interface LauncherOptions {
  readonly dataRoot: string;
  readonly mode: 'dev' | 'preview';
  readonly previewDirectory?: string;
  /** `hosted` prints the `Open <url>` block (the Runtime's door must answer the hosted origin); `off` prints `Local App: <url>`. */
  readonly hostedOrigin: 'hosted' | 'off';
  /** A checkout to run from, already built if the mode is `preview`; one is created and removed with this launcher otherwise. */
  readonly appRoot?: string;
  /**
   * How this launcher canonicalizes the scratch directory it makes for Vite (`realpathSync` unless a test says otherwise).
   * A replacement may fail: the directory it is given already exists and is the rollback's business from then on.
   */
  readonly canonicalizePath?: (directory: string) => string;
}

/**
 * The person's own launcher process: `node scripts/dev-local-workspace.mjs` against one temp data root, on its own
 * loopback port, printing the canonical `<origin>/tools/video-editor?connect=1` line this journey parses.
 *
 * Everything this launcher makes is removed by `dispose()`: the process group (what a leaked Vite would otherwise be in),
 * its private Vite cache directory, and — unless the caller supplied one — the checkout worktree it created.
 */
export class LocalLauncher {
  readonly port: number;
  readonly origin: string;
  /** The checkout this launcher runs from: this journey's own tree, never the developer's. */
  readonly appRoot: string;
  /** This launcher's own Vite cache directory, never the shared `node_modules/.vite` a symlinked checkout would write. */
  readonly viteCacheDir: string;
  /** The exact URL the launcher printed (the canonical local handoff, including `?connect=1`). */
  url = '';
  /** Whether this launcher created `appRoot` (a worktree it must remove) or was handed one its caller removes. */
  readonly ownsWorktree: boolean;
  private readonly child: ChildProcess;
  private stdoutOutput = '';
  private stderrOutput = '';
  private exited = false;
  private disposed = false;
  /** The failure `spawn` reported for this launcher's child, or null: a launcher whose process never started. */
  private spawnError: Error | null = null;

  private constructor(child: ChildProcess, port: number, appRoot: string, ownsWorktree: boolean, viteCacheDir: string) {
    this.child = child;
    this.port = port;
    this.origin = `http://127.0.0.1:${port}`;
    this.appRoot = appRoot;
    this.ownsWorktree = ownsWorktree;
    this.viteCacheDir = viteCacheDir;
  }

  static async start(options: LauncherOptions): Promise<LocalLauncher> {
    // The options are checked before anything exists, so a launch that cannot honour them never creates a worktree, a
    // cache directory or a process it would only have to remove again.
    const previewArgs: string[] = [];
    if (options.mode === 'preview') {
      if (!options.previewDirectory) throw new Error('A preview launch needs its emitted output directory');
      previewArgs.push('--preview', '--preview-dir', options.previewDirectory);
    }
    const environment = resolveLauncherEnvironment();
    const canonicalizePath = options.canonicalizePath ?? realpathSync;
    const port = await freePort();
    // Every allocation this start makes — the worktree, the Vite cache directory, the process group — is inside this one
    // rollback, so a failure at any point (a git that refuses the worktree, a cache directory that cannot be made, a
    // process that cannot be spawned) removes all of them before it rethrows.
    const ownsWorktree = options.appRoot === undefined;
    let appRoot: string | null = null;
    let viteCacheDir: string | null = null;
    let launcher: LocalLauncher | undefined;
    try {
      appRoot = options.appRoot ?? createAppWorktree();
      // Made first, canonicalized second: a canonicalization that fails must not be able to leave the directory it was
      // handed — a directory nothing recorded — outside the rollback below.
      viteCacheDir = mkdtempSync(path.join(tmpdir(), 'astrid-launcher-vite-cache-'));
      viteCacheDir = canonicalizePath(viteCacheDir);
      const args = [path.join(appRoot, 'scripts', 'dev-local-workspace.mjs'), '--data-root', options.dataRoot, ...previewArgs];
      const child = spawn(process.execPath, args, {
        cwd: appRoot,
        env: {
          ...process.env,
          PORT: String(port),
          ASTRID_RUNTIME_PYTHON: environment.python,
          ASTRID_RUNTIME_CHECKOUT: environment.runtimeCheckout,
          ASTRID_RUNTIME_DATA_ROOT: options.dataRoot,
          ASTRID_SUPPORT_ROOT: options.dataRoot,
          ASTRID_WORKSPACE_DISCOVERY: path.join(options.dataRoot, 'runtime', 'discovery.json'),
          // Vite's optimizer cache is this launcher's own (see the module comment): never the developer's `.vite`.
          ASTRID_VITE_CACHE_DIR: viteCacheDir,
          ...(environment.sourceCheckout ? { ASTRID_CHECKOUT: environment.sourceCheckout } : {}),
          // The hosted page's door is the Runtime's own listener; `off` launches without one, as a from-source install does.
          ASTRID_APP_LOOPBACK_ORIGIN: options.hostedOrigin === 'off' ? 'off' : 'https://astrid.haus',
        },
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      launcher = new LocalLauncher(child, port, appRoot, ownsWorktree, viteCacheDir);
      const instance = launcher;
      child.stdout?.on('data', (chunk: Buffer) => { instance.stdoutOutput += chunk.toString('utf8'); });
      child.stderr?.on('data', (chunk: Buffer) => { instance.stderrOutput += chunk.toString('utf8'); });
      child.once('exit', () => { instance.exited = true; });
      // An executable that cannot be run is an `'error'` event, never an `'exit'`: readiness has to reject on it, and the
      // rollback below has to know no process was ever started, instead of crashing on an event nothing listened for.
      watchForSpawnFailure(child, (error) => { instance.spawnError = error; });
      instance.url = await instance.waitForPrintedUrl();
      return instance;
    } catch (error) {
      // Nothing this start made may outlive it: not the Vite process group, not the worktree, not the cache directory —
      // including a worktree and a cache directory that exist only because the spawn itself failed.
      const failures: Error[] = [];
      if (launcher) {
        try {
          await launcher.dispose();
        } catch (cleanupError) {
          failures.push(asError(cleanupError));
        }
      } else {
        if (appRoot !== null && ownsWorktree) {
          try {
            removeAppWorktree(appRoot);
          } catch (cleanupError) {
            failures.push(asError(cleanupError));
          }
        }
        if (viteCacheDir !== null) {
          try {
            rmSync(viteCacheDir, { recursive: true, force: true });
          } catch (cleanupError) {
            failures.push(asError(cleanupError));
          }
        }
      }
      if (failures.length) throw new AggregateError([error, ...failures], `The launcher for ${options.dataRoot} was not ready and its cleanup failed too`);
      throw error;
    }
  }

  /** Everything the launcher announced on stdout: the line this journey parses, and nothing stderr contributed. */
  get stdout(): string {
    return this.stdoutOutput;
  }

  /** Everything the launcher (and the Vite child that inherits its stderr) wrote there. */
  get stderr(): string {
    return this.stderrOutput;
  }

  /** Both streams, for a failure message only: the URL is never parsed from a mixture of the two. */
  get log(): string {
    return `${this.stdoutOutput}${this.stderrOutput}`;
  }

  private async waitForPrintedUrl(timeoutMs = 240_000): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    const pattern = /^\s*(?:Open|Local App:) (http:\/\/127\.0\.0\.1:\d+\/tools\/video-editor\?connect=1)\s*$/m;
    for (;;) {
      const match = pattern.exec(this.stdoutOutput);
      if (match) return match[1];
      if (this.spawnError) throw new Error(`The launcher process could not be started: ${this.spawnError.message}`);
      if (this.exited) throw new Error(`The launcher exited before printing its URL (code ${this.child.exitCode} signal ${this.child.signalCode}):\n${this.log.slice(-4000)}`);
      if (Date.now() >= deadline) throw new Error(`The launcher did not print its URL in ${timeoutMs}ms:\n${this.log.slice(-4000)}`);
      await delay(200);
    }
  }

  /**
   * Stop the launcher and remove everything it owns. Every step runs even when an earlier one fails, and every failure is
   * reported: a leaked worktree may never be hidden by a leaked process, or the other way round.
   */
  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    const failures: Error[] = [];
    terminateGroup(this.child);
    try {
      if (!(await awaitExit(this.child, 30_000))) failures.push(new Error(`The launcher process ${this.child.pid} was still running after SIGKILL`));
    } catch (error) {
      failures.push(asError(error));
    }
    try {
      await waitForPortState(this.port, false, 20_000, () => `The launcher's editor still answers on 127.0.0.1:${this.port} after SIGTERM`);
    } catch (error) {
      failures.push(asError(error));
    }
    if (this.ownsWorktree) {
      try {
        removeAppWorktree(this.appRoot);
      } catch (error) {
        failures.push(asError(error));
      }
    }
    try {
      rmSync(this.viteCacheDir, { recursive: true, force: true });
    } catch (error) {
      failures.push(asError(error));
    }
    throwFailures(`Disposing the launcher at ${this.appRoot}`, failures);
  }
}

/**
 * One document exactly as it came off the wire: `fetch` would decompress and normalise the encoding headers, and the
 * preview's promise is about the bytes it sends.
 */
export function fetchRawDocument(port: number, pathname: string, headers: Record<string, string> = {}): Promise<{
  status: number; headers: http.IncomingHttpHeaders; body: Buffer;
}> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: '127.0.0.1', port, path: pathname, method: 'GET', headers: { accept: 'text/html', 'accept-encoding': 'gzip', ...headers } },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) }));
      },
    );
    request.once('error', reject);
    request.end();
  });
}
