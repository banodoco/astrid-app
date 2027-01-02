// @vitest-environment node
/**
 * One joined proof across the three owners of a timeline transfer: the Agent's worker-hosted actions, the App's own export
 * and import, and Runtime's canonical render admission.
 *
 *   1. An isolated Runtime saves a genuinely inline-only live-scene head (neither standalone scene object is stored).
 *   2. The App's real `exportTimelineArchive` runs `rendering.timeline_export_plan`, leased and executed by the real
 *      `GenericPackHost` on `daemon.worker_token`, and writes the archive.
 *   3. The App's real `importTimelineArchive` restores it into a fresh project, and again into the same project.
 *   4. Runtime admits `rendering.render` through `create_task` against each restored head.
 *
 * It needs the sibling Agent and Runtime checkouts and an Agent interpreter, so it runs in the checkout lane
 * (`npm run test:checkout`, config/testing/lanes.ts). A missing input fails; it is never a skip.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AstridRuntimeClient, RUNTIME_CLIENT_SCOPES } from '@/integrations/runtime/client.ts';
import { exportTimelineArchive, importTimelineArchive, readTimelineArchive, type TransferToast } from './timeline-transfer.ts';

/** `Promise.withResolvers`, which this Node and the app's TypeScript lib do not have yet. */
function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const downloads = vi.hoisted(() => [] as Array<{ blob: Blob; filename: string }>);
vi.mock('@/shared/runtime/browserDownloadRuntime.ts', () => ({
  downloadBlobAsFile: (blob: Blob, filename: string) => { downloads.push({ blob, filename }); },
}));

const appRoot = process.cwd();
const agentRoot = path.resolve(process.env.ASTRID_CHECKOUT ?? path.join(appRoot, '..', 'astrid-agent'));
const runtimeRoot = path.resolve(process.env.ASTRID_RUNTIME_CHECKOUT ?? path.join(appRoot, '..', 'astrid-runtime'));
const python = path.resolve(process.env.ASTRID_PYTHON ?? path.join(agentRoot, '.venv', 'bin', 'python'));
const bridgePath = path.join(appRoot, 'src/tools/video-editor/lib/__fixtures__/timelineTransferJoinedBridge.py');

type Ready = {
  endpoint: string; appToken: string; workerToken: string; realmId: string; html: string; packageBody: string;
  source: { project: string; timeline: string; sceneDigests: string[]; packageDigest: string; entryDigest: string; musicDigest: string };
  target: { project: string };
};
type Admitted = { tasks: Array<{ inputObjectIds: string[]; sceneObjects: Array<{ package_object_id: string; entry_object_id: string }> }> };

function require(label: string, present: boolean, hint: string) {
  if (!present) throw new Error(`The joined transfer proof needs ${label}; ${hint}`);
}

/** The bridge's protocol: one JSON object per stdout line. */
class Bridge {
  private readonly events: Array<Record<string, unknown>> = [];
  private readonly waiters: Array<() => void> = [];
  private diagnostics = '';
  exited = false;
  /** Settles when the process has exited. */
  readonly exit: Promise<void>;

  constructor(readonly child: ChildProcess) {
    const { promise, resolve } = deferred<void>();
    this.exit = promise;
    createInterface({ input: child.stdout! }).on('line', (line) => {
      try { this.events.push(JSON.parse(line)); } catch { this.diagnostics += `${line}\n`; }
      this.wake();
    });
    child.stderr!.on('data', (data) => { this.diagnostics += String(data); });
    child.once('exit', () => { this.exited = true; this.wake(); resolve(); });
  }

  private wake() { for (const waiter of this.waiters.splice(0)) waiter(); }

  async next<T>(event: string, timeoutMs: number): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const index = this.events.findIndex((row) => row.event === event || row.event === 'fatal');
      if (index >= 0) {
        const [row] = this.events.splice(index, 1);
        if (row!.event === 'fatal') throw new Error(`Bridge failed: ${String(row!.error)}\n${this.diagnostics}`);
        return row as T;
      }
      if (this.exited) throw new Error(`Bridge exited before "${event}":\n${this.diagnostics}`);
      // A real deadline against a real subprocess: no fake clock can say how long a daemon takes to answer.
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error(`Bridge did not report "${event}" in ${timeoutMs} ms:\n${this.diagnostics}`);
      const woken = deferred<void>();
      this.waiters.push(woken.resolve);
      const timer = setTimeout(woken.resolve, remaining);
      await woken.promise;
      clearTimeout(timer);
    }
  }

  hostErrors(): string[] { return this.events.filter((row) => row.event === 'host_error').map((row) => String(row.error)); }

  send(command: Record<string, unknown>) { this.child.stdin!.write(`${JSON.stringify(command)}\n`); }
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; } };

/** Whether the process exited within `ms`; the wait ends the moment it does. */
async function exitedWithin(bridge: Bridge, ms: number): Promise<boolean> {
  const timer = deferred<boolean>();
  const handle = setTimeout(() => timer.resolve(false), ms);
  const won = await Promise.race([bridge.exit.then(() => true), timer.promise]);
  clearTimeout(handle);
  return won;
}

/** Leaves no child behind: ask, then terminate and kill the whole process group, and prove the leader is gone. */
async function stopBridge(bridge: Bridge) {
  const { child } = bridge;
  const pid = child.pid!;
  if (!bridge.exited) {
    if (!child.stdin!.destroyed) { child.stdin!.write('{"cmd":"stop"}\n'); child.stdin!.end(); }
    for (const [signal, waitMs] of [[null, 20_000], ['SIGTERM', 5_000], ['SIGKILL', 5_000]] as const) {
      if (signal) { try { process.kill(-pid, signal); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; } }
      if (await exitedWithin(bridge, waitMs)) break;
    }
  }
  // Anything the daemon or host left in the bridge's process group goes with it.
  try { process.kill(-pid, 'SIGKILL'); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
  await bridge.exit;
  expect(alive(pid), 'the bridge process must be gone').toBe(false);
}

const toast = () => {
  const messages = { errors: [] as string[], successes: [] as string[], warnings: [] as string[] };
  const api: TransferToast = {
    loading: () => 'toast', update: () => undefined, dismiss: () => undefined,
    success: (message) => { messages.successes.push(message); },
    warning: (message, _id, description) => { messages.warnings.push(`${message} ${description ?? ''}`); },
    error: (message, _id, description) => { messages.errors.push(`${message}: ${description ?? ''}`); },
  };
  return { api, messages };
};

describe('timeline transfer, joined: Agent worker -> App export -> App import (fresh project, then repeat) -> Runtime render admission', () => {
  let workDir = '';
  let bridge: Bridge | undefined;

  beforeAll(async () => {
    require('the Agent checkout', existsSync(path.join(agentRoot, 'astrid', 'packs')), `set ASTRID_CHECKOUT (looked at ${agentRoot})`);
    require('the Runtime checkout', existsSync(path.join(runtimeRoot, 'runtime_protocol')), `set ASTRID_RUNTIME_CHECKOUT (looked at ${runtimeRoot})`);
    require('an Agent interpreter', existsSync(python) && statSync(python).isFile(), `set ASTRID_PYTHON to one with the Agent and Runtime installed (looked at ${python})`);
    workDir = await mkdtemp(path.join(tmpdir(), 'joined-transfer-'));
  });

  afterAll(async () => {
    try { if (bridge) await stopBridge(bridge); }
    finally { if (workDir) await rm(workDir, { recursive: true, force: true }); }
    if (workDir) expect(existsSync(workDir), 'the temporary realm must be removed').toBe(false);
  });

  it('exports an inline-only head through the worker, imports it into a fresh project and again, and admits a canonical render', async () => {
    bridge = new Bridge(spawn(python, [bridgePath], {
      cwd: workDir, detached: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env, PYTHONDONTWRITEBYTECODE: '1', BRIDGE_AGENT: agentRoot, BRIDGE_RUNTIME: runtimeRoot, BRIDGE_WORK: path.join(workDir, 'bridge'), BRIDGE_APP_SCOPES: JSON.stringify(RUNTIME_CLIENT_SCOPES),
      },
    }));
    const ready = await bridge!.next<Ready & { event: 'ready' }>('ready', 180_000);
    expect(ready.workerToken).not.toBe(ready.appToken);
    const { source, target } = ready;

    // The App reaches the isolated Runtime exactly as its pages do, through `AstridRuntimeClient`, on the product connector credential.
    const client = new AstridRuntimeClient({ baseUrl: ready.endpoint, token: ready.appToken });
    const authorized = (init?: RequestInit): RequestInit => ({ ...init, headers: { ...(init?.headers as Record<string, string> | undefined), Authorization: `Bearer ${ready.appToken}` } });
    const rewrite = (url: string) => url.replace(/^\/api\/runtime/, ready.endpoint);
    const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => fetch(rewrite(String(input)), authorized(init))) as typeof fetch;
    const xhrFactory = () => {
      const headers: Record<string, string> = {};
      let url = '';
      const xhr = {
        upload: {}, status: 0, onload: null as null | (() => void), onerror: null as null | (() => void), onabort: null as null | (() => void),
        open: (_method: string, target: string) => { url = rewrite(target); },
        setRequestHeader: (name: string, value: string) => { headers[name] = value; },
        send: (blob: Blob) => {
          void fetch(url, authorized({ method: 'POST', headers, body: blob })).then((response) => { xhr.status = response.status; xhr.onload?.(); }, () => xhr.onerror?.());
        },
      };
      return xhr as unknown as XMLHttpRequest;
    };

    // 1. The head is genuinely inline-only: Runtime holds the music, and neither standalone scene object.
    const heldDigests = async (project: string) => {
      const rows = await client.listProjectObjects(project, undefined, 200);
      return new Set(rows.items.map((row) => String(row.digest ?? row.object_id).replace(/^sha256:/, '')));
    };
    const sourceHeld = await heldDigests(source.project);
    expect(sourceHeld.has(source.musicDigest)).toBe(true);
    expect(source.sceneDigests).toEqual(expect.arrayContaining([source.packageDigest, source.entryDigest]));
    for (const digest of [source.packageDigest, source.entryDigest]) {
      expect(sourceHeld.has(digest), `scene object ${digest} must not be stored in the source project`).toBe(false);
      await expect(client.getProjectObjectLocation(source.project, `sha256:${digest}`), `scene object ${digest} must have no managed location`).rejects.toBeDefined();
    }
    expect(await heldDigests(target.project)).toEqual(new Set());

    // 2. The App's export: the plan comes from the worker-hosted action.
    const exporting = toast();
    await exportTimelineArchive(
      { projectId: source.project, timelineId: source.timeline, timelineName: 'Inline only', flushPendingSave: async () => undefined },
      { client, fetchImpl, toast: exporting.api },
    );
    expect(exporting.messages.errors).toEqual([]);
    expect(bridge!.hostErrors()).toEqual([]);
    expect(downloads).toHaveLength(1);
    const exported = downloads[0]!;
    expect(exported.filename).toBe('Inline only.astrid');
    const archive = new File([exported.blob], exported.filename, { type: 'application/zip' });
    const read = await readTimelineArchive(archive);
    expect(read.media.map((item) => String(item.sha256)).sort()).toEqual([source.musicDigest, source.packageDigest, source.entryDigest].sort());
    const entryBytes = async (digest: string) => Buffer.from(await read.entries.find((item) => item.name === `media/${digest}`)!.blob.arrayBuffer());
    // The exact inline bytes travelled, though Runtime stored neither.
    expect((await entryBytes(source.entryDigest)).toString('utf8')).toBe(ready.html);
    expect((await entryBytes(source.packageDigest)).toString('utf8')).toBe(ready.packageBody);
    expect(createHash('sha256').update(await entryBytes(source.entryDigest)).digest('hex')).toBe(source.entryDigest);
    // Exporting stores nothing.
    const afterExport = await heldDigests(source.project);
    expect([source.packageDigest, source.entryDigest].filter((digest) => afterExport.has(digest))).toEqual([]);

    // 3. A fresh project: the first import uploads the music and both scene objects.
    const firstImport = toast();
    const first = await importTimelineArchive(archive, target.project, { client, fetchImpl, xhrFactory, toast: firstImport.api });
    expect(firstImport.messages.errors).toEqual([]);
    expect(first).toMatchObject({ uploaded_media_count: 1, uploaded_scene_object_count: 2 });
    expect(typeof first.timeline_id).toBe('string');
    const targetHeld = await heldDigests(target.project);
    for (const digest of [source.musicDigest, source.packageDigest, source.entryDigest]) expect(targetHeld.has(digest)).toBe(true);
    const types = new Map<string, string>();
    for (const digest of [source.packageDigest, source.entryDigest]) {
      const location = await client.getProjectObjectLocation(target.project, `sha256:${digest}`);
      expect(location).toMatchObject({ verified: true, storage: 'runtime_cas' });
      types.set(digest, String(location.media_type));
    }
    expect(types.get(source.packageDigest)).toBe('application/json');
    expect(types.get(source.entryDigest)).toBe('text/html');

    // ...and the same archive again restores every object from the project, uploading nothing.
    const repeatImport = toast();
    const repeat = await importTimelineArchive(archive, target.project, { client, fetchImpl, xhrFactory, toast: repeatImport.api });
    expect(repeatImport.messages.errors).toEqual([]);
    expect(repeat).toMatchObject({ uploaded_media_count: 0, uploaded_scene_object_count: 0 });
    expect(typeof repeat.timeline_id).toBe('string');
    expect(bridge!.hostErrors()).toEqual([]);

    // 4. Runtime admits a canonical render against each restored head, from exactly those scene objects.
    bridge!.send({ cmd: 'admit', project: target.project, timelines: [first.timeline_id, repeat.timeline_id] });
    const admitted = await bridge!.next<Admitted & { event: 'admitted' }>('admitted', 120_000);
    expect(admitted.tasks).toHaveLength(2);
    const sceneIds = [source.packageDigest, source.entryDigest].map((digest) => `sha256:${digest}`).sort();
    for (const task of admitted.tasks) {
      expect(task.inputObjectIds).toEqual(expect.arrayContaining([...sceneIds, `sha256:${source.musicDigest}`]));
      expect(task.sceneObjects).toHaveLength(1);
      expect([task.sceneObjects[0]!.package_object_id, task.sceneObjects[0]!.entry_object_id].sort()).toEqual(sceneIds);
    }
  }, 480_000);
});
