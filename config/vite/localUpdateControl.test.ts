// @vitest-environment node
// Plan 30 LA-3 ("every editor/Runtime skew has a transition"): the resolver names
// all 17 declared states and their next step, and the launcher's live control
// channel carries it. In `mode: 'skew'` the CLI's `requestLocalUpdate` reaches
// `/update` while `/page-update` stays closed; the App/Runtime halves move through
// the real updater against a temp git repo.
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EDITOR_RUNTIME_SKEW_STATES,
  controlReceiptPath,
  incompatibleRuntimeMessage,
  requestLocalUpdate,
  resolveEditorRuntimeSkew,
  startLocalUpdateControl,
} from '../../scripts/local-update-control.mjs';
import { createLocalUpdater } from '../../scripts/local-update-runner.mjs';
import type { EditorRuntimeSkewInput } from '../../scripts/local-update-control.mjs';

const execFileAsync = promisify(execFile);
const ORIGIN = 'http://127.0.0.1:4173';
const MANIFEST = { release: 5 };
const TARGET_SHA = 'b'.repeat(40);
const OLD_SHA = 'a'.repeat(40);

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

async function tempRepo(): Promise<string> {
  const cwd = await mkdtemp(join(tmpdir(), 'astrid-control-vitest-'));
  await execFileAsync('git', ['init', cwd]);
  cleanups.push(() => rm(cwd, { recursive: true, force: true }));
  return cwd;
}

function track<T extends { close(): Promise<void> }>(control: T): T {
  cleanups.push(() => control.close());
  return control;
}

const post = (url: string, token: string, requestId: string) => fetch(url, {
  method: 'POST',
  headers: { Origin: ORIGIN, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ requestId }),
});

type UpdaterOptions = { cwd: string; calls: string[]; upToDate?: boolean; backendRelease?: number | null; recovered?: { status: string } };

/** The real App-half updater with its git mutations and the Agent transaction stubbed. */
function agentUpdater({ cwd, calls, upToDate = false, backendRelease = 5, recovered = { status: 'clean' } }: UpdaterOptions) {
  return createLocalUpdater({
    cwd,
    backend: { root: join(cwd, 'backend'), python: '/astrid/py/bin/python' },
    editor: { mode: 'local' },
    session: { end: async () => { calls.push('session:end'); } },
    backendRelease: async () => (backendRelease === null ? undefined : backendRelease),
    backendUpdate: async ({ action }) => {
      calls.push(`backend:${action.action}`);
      return action.action === 'recover' ? recovered : { status: 'complete', exitCode: 0, outcome: { kind: 'updated', exit_code: 0 }, lines: ['Astrid updated.'] };
    },
    selectTarget: async () => { calls.push('select'); return { manifest: MANIFEST, oldSha: OLD_SHA, targetSha: TARGET_SHA, release: 5, upToDate }; },
    preflight: async () => { calls.push('preflight'); },
    prepare: async () => { calls.push('prepare'); return { preparationRoot: join(tmpdir(), 'astrid-prepared'), oldSha: OLD_SHA, targetSha: TARGET_SHA, release: 5, manifest: MANIFEST }; },
    move: async () => { calls.push('move'); },
    restore: async () => { calls.push('restore'); },
    release: async () => { calls.push('release'); },
  });
}

// One input per declared state: every state the resolver can name is produced here.
const STATE_INPUTS: Record<string, EditorRuntimeSkewInput> = {
  interrupted: { interrupted: true },
  'runtime-ahead-incompatible': { backendKind: 'installed', compatibility: 'incompatible', editorRelease: 3, runtimeRelease: 5 },
  'editor-ahead-incompatible': { backendKind: 'installed', compatibility: 'incompatible', editorRelease: 5, runtimeRelease: 3 },
  'schema-incompatible': { backendKind: 'installed', compatibility: 'incompatible', editorRelease: 5, runtimeRelease: 5 },
  'runtime-degraded': { backendKind: 'installed', compatibility: 'degraded' },
  'source-backend': {},
  'release-unknown': { backendKind: 'installed' },
  'runtime-release-unknown': { backendKind: 'installed', editorRelease: 5, servedRelease: 5 },
  'both-behind': { backendKind: 'installed', editorRelease: 3, runtimeRelease: 3, servedRelease: 5 },
  'editor-behind': { backendKind: 'installed', editorRelease: 3, runtimeRelease: 5, servedRelease: 5 },
  'runtime-behind': { backendKind: 'installed', editorRelease: 5, runtimeRelease: 3, servedRelease: 5 },
  'editor-ahead-runtime-behind': { backendKind: 'installed', editorRelease: 6, runtimeRelease: 3, servedRelease: 5 },
  'same-release-app-drift': { backendKind: 'installed', editorRelease: 5, runtimeRelease: 5, servedRelease: 5, appContainsTarget: false },
  'both-ahead': { backendKind: 'installed', editorRelease: 6, runtimeRelease: 6, servedRelease: 5 },
  'editor-ahead': { backendKind: 'installed', editorRelease: 6, runtimeRelease: 5, servedRelease: 5 },
  'runtime-ahead': { backendKind: 'installed', editorRelease: 5, runtimeRelease: 6, servedRelease: 5 },
  current: { backendKind: 'installed', editorRelease: 5, runtimeRelease: 5, servedRelease: 5 },
};

describe('resolveEditorRuntimeSkew', () => {
  it('names every declared skew state with a defined transition and flags', () => {
    expect(new Set(EDITOR_RUNTIME_SKEW_STATES).size).toBe(EDITOR_RUNTIME_SKEW_STATES.length);
    const produced = new Set<string>();
    for (const [state, input] of Object.entries(STATE_INPUTS)) {
      const resolved = resolveEditorRuntimeSkew(input);
      produced.add(resolved.state);
      expect(resolved.state).toBe(state);
      expect(typeof resolved.transition).toBe('string');
      for (const flag of ['canStartEditor', 'canUpdate', 'updateApp', 'updateRuntime'] as const) {
        expect(typeof resolved[flag]).toBe('boolean');
      }
    }
    expect([...produced].sort()).toEqual([...EDITOR_RUNTIME_SKEW_STATES].sort());
  });

  it('routes each incompatible backend to its own transition with one plain line', () => {
    expect(resolveEditorRuntimeSkew({ backendKind: 'installed', compatibility: 'incompatible', editorRelease: 7, runtimeRelease: 7 }))
      .toEqual({ state: 'schema-incompatible', transition: 'local-update', canStartEditor: false, canUpdate: true, updateApp: true, updateRuntime: true });
    expect(resolveEditorRuntimeSkew({ backendKind: 'pinokio', compatibility: 'incompatible', editorRelease: 7, runtimeRelease: 7 }))
      .toEqual({ state: 'schema-incompatible', transition: 'pinokio-restart', canStartEditor: false, canUpdate: false, updateApp: false, updateRuntime: false });
    expect(resolveEditorRuntimeSkew({ backendKind: 'source', compatibility: 'incompatible', editorRelease: 7, runtimeRelease: 7 }))
      .toEqual({ state: 'schema-incompatible', transition: 'update-checkouts', canStartEditor: false, canUpdate: false, updateApp: false, updateRuntime: false });

    const pinokio = incompatibleRuntimeMessage({ backendKind: 'pinokio' });
    const installed = incompatibleRuntimeMessage({ backendKind: 'installed' });
    const source = incompatibleRuntimeMessage({ backendKind: 'source', sourceAction: 'update your checkouts', restartCommand: 'npm run dev' });
    expect(pinokio).toBe("Astrid's engine doesn't match this App. Stop and start Astrid in Pinokio.");
    expect(installed).toBe("Astrid's engine doesn't match this App. Run npm run update in this checkout to bring them in sync.");
    expect(source).toBe("Astrid's engine doesn't match this App: update your checkouts, then restart its engine: npm run dev");
    for (const line of [pinokio, installed, source]) expect(line).not.toMatch(/sha256|schema|workspace\.v1/i);
  });

  it('refuses an unknown backendKind or compatibility', () => {
    expect(() => resolveEditorRuntimeSkew({ backendKind: 'docker' as unknown as 'installed' })).toThrow(RangeError);
    expect(() => resolveEditorRuntimeSkew({ compatibility: 'maybe' as unknown as 'compatible' })).toThrow(RangeError);
  });
});

describe('argument validation', () => {
  it('refuses an unknown control mode and any other receipt mode', async () => {
    const cwd = await tempRepo();
    await expect(startLocalUpdateControl({ cwd, origin: ORIGIN, mode: 'skewed' as unknown as 'live', update: async () => ({ status: 'updated' }) })).rejects.toThrow(/live.*skew/);
    await writeFile(await controlReceiptPath(cwd), JSON.stringify({
      format: 'astrid-local-update/v1', cwd, url: 'http://127.0.0.1:1/update', origin: ORIGIN, token: 'a'.repeat(64), mode: 'weird',
    }));
    await expect(requestLocalUpdate({ cwd })).rejects.toMatchObject({ step: 'connect-launcher' });
  });
});

describe('the live control channel', () => {
  it('closes the page route in skew mode but drives an installed incompatibility through /update', async () => {
    const cwd = await tempRepo();
    const calls: string[] = [];
    const resolution = resolveEditorRuntimeSkew({ backendKind: 'installed', compatibility: 'incompatible', editorRelease: 4, runtimeRelease: 4 });
    expect(resolution).toEqual({ state: 'schema-incompatible', transition: 'local-update', canStartEditor: false, canUpdate: true, updateApp: true, updateRuntime: true });

    const control = track(await startLocalUpdateControl({ cwd, origin: ORIGIN, page: true, mode: 'skew', update: agentUpdater({ cwd, calls }) }));
    expect(control.mode).toBe('skew');
    expect(control.receipt.mode).toBe('skew');
    expect(control.receipt.page).toBeUndefined();
    const refused = await post(control.receipt.url.replace('/update', '/page-update'), control.receipt.token, '0'.repeat(32));
    expect(refused.status).toBe(403);

    await expect(requestLocalUpdate({ cwd })).resolves.toMatchObject({ status: 'updated' });
    expect(calls).toContain('backend:update');
  });

  const MOVES: Array<[state: string, input: EditorRuntimeSkewInput, options: { upToDate: boolean; backendRelease?: number | null }]> = [
    ['both-behind', STATE_INPUTS['both-behind'], { upToDate: false }],
    ['editor-behind', STATE_INPUTS['editor-behind'], { upToDate: false }],
    ['runtime-behind', STATE_INPUTS['runtime-behind'], { upToDate: true, backendRelease: 3 }],
    ['editor-ahead-runtime-behind', STATE_INPUTS['editor-ahead-runtime-behind'], { upToDate: true, backendRelease: 3 }],
    ['same-release-app-drift', STATE_INPUTS['same-release-app-drift'], { upToDate: false }],
    ['runtime-release-unknown', STATE_INPUTS['runtime-release-unknown'], { upToDate: true, backendRelease: null }],
  ];
  for (const [state, input, options] of MOVES) {
    it(`drives the ${state} transition through /update`, async () => {
      const cwd = await tempRepo();
      const calls: string[] = [];
      const resolution = resolveEditorRuntimeSkew(input);
      expect(resolution.state).toBe(state);
      expect(resolution.canUpdate).toBe(true);
      expect(resolution.updateApp).toBe(state === 'both-behind' || state === 'editor-behind' || state === 'same-release-app-drift');
      expect(resolution.updateRuntime).toBe(state !== 'editor-behind' && state !== 'same-release-app-drift');

      const control = track(await startLocalUpdateControl({ cwd, origin: ORIGIN, mode: 'skew', update: agentUpdater({ cwd, calls, ...options }) }));
      await expect(requestLocalUpdate({ cwd })).resolves.toMatchObject({ status: 'updated' });
      expect(calls).toContain('backend:update');
    });
  }

  for (const [state, backendRelease] of [['current', 5], ['both-ahead', 6], ['editor-ahead', 5], ['runtime-ahead', 6]] as const) {
    it(`leaves ${state} alone through /update: no prepare and no backend update`, async () => {
      const cwd = await tempRepo();
      const calls: string[] = [];
      const resolution = resolveEditorRuntimeSkew(STATE_INPUTS[state]);
      expect(resolution.state).toBe(state);
      expect(resolution).toMatchObject({ canUpdate: false, updateApp: false, updateRuntime: false, transition: state === 'current' ? 'noop' : 'no-downgrade' });

      const control = track(await startLocalUpdateControl({ cwd, origin: ORIGIN,
        update: agentUpdater({ cwd, calls, upToDate: true, backendRelease }) }));
      await expect(requestLocalUpdate({ cwd })).resolves.toMatchObject({ status: 'up-to-date' });
      expect(calls).toEqual(['backend:recover', 'select']);
    });
  }

  it('recovers an interrupted update first and reports the settled status', async () => {
    const cwd = await tempRepo();
    const calls: string[] = [];
    const resolution = resolveEditorRuntimeSkew({ interrupted: true });
    expect(resolution).toEqual({ state: 'interrupted', transition: 'recover', canStartEditor: false, canUpdate: true, updateApp: false, updateRuntime: false });

    const control = track(await startLocalUpdateControl({ cwd, origin: ORIGIN, mode: 'skew', update: agentUpdater({ cwd, calls, recovered: { status: 'recovered' } }) }));
    await expect(requestLocalUpdate({ cwd })).resolves.toMatchObject({ status: 'recovered' });
    expect(calls).toEqual(['backend:recover']);
  });

  it('reports diverged, overlapping and concurrent updates as control-channel refusals', async () => {
    const cwd = await tempRepo();
    let release!: () => void;
    let enter!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const entered = new Promise<void>((resolve) => { enter = resolve; });
    const failures = [
      Object.assign(new Error('The served release moved under this App.'), { step: 'preflight', code: 'non_fast_forward' }),
      Object.assign(new Error('Your local edits overlap the update.'), { step: 'preflight', code: 'local_edits_conflict' }),
    ];
    let next = 0;
    const control = track(await startLocalUpdateControl({ cwd, origin: ORIGIN, page: true, update: async () => {
      if (next === failures.length) { enter(); await gate; return { status: 'updated' }; }
      throw failures[next++];
    } }));
    const { url, token } = { url: control.receipt.page!.url, token: control.receipt.page!.token };

    const diverged = await post(url, token, 'a'.repeat(32));
    expect([diverged.status, (await diverged.json()).refusal]).toEqual([409, 'non_fast_forward']);
    const dirty = await post(url, token, 'b'.repeat(32));
    expect([dirty.status, (await dirty.json()).refusal]).toEqual([409, 'dirty']);

    const running = post(url, token, 'c'.repeat(32));
    await entered;
    const busy = await post(url, token, 'd'.repeat(32));
    expect([busy.status, (await busy.json()).refusal]).toEqual([409, 'update_busy']);
    release();
    expect((await running).status).toBe(200);
  });
});
