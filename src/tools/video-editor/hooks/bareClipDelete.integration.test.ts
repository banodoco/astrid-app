// @vitest-environment node
/**
 * The App's own delete, sent by its own save session to a real Runtime with the real Agent provider.
 * Needs the checkout lane's environment (.github/workflows/lanes.yml): an Agent checkout, a Runtime checkout, and an
 * interpreter with the two products' ordinary dependencies.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFakeIndexedDB } from 'fake-indexeddb';
import { AstridRuntimeClient, TIMELINE_BODY_BYTES, oversizedTimelineBody } from '@/integrations/runtime/client.ts';
import { RuntimeDataProvider } from '@/integrations/runtime/dataProvider.ts';
import type { CommitRequest, EditCommand } from '@/integrations/runtime/timeline-commit-types.ts';
import { createCommitOutbox, toOutboxJson } from '../commands/commitOutbox.ts';
import { CHANGED_CLIP_COPY, createLocalSaveSession } from '../commands/localSaveSession.ts';
import type { TimelineCommandBasis } from '../data/DataProvider.ts';
import { withDefaultTimelineOutput } from '../lib/defaults.ts';
import { buildTimelineData } from '../lib/timeline-data.ts';
import type { AssetRegistry, TimelineConfig } from '../types/index.ts';
import { createTimelineLocalSaveHandoff, type TimelineSaveSource } from './timelineLocalSaveHandoff.ts';

/** The first of these variables that is set. */
const required = (...names: string[]) => {
  const value = names.map(name => process.env[name]?.trim()).find(Boolean);
  if (!value) throw new Error(`The real-Runtime delete test requires ${names.join(' or ')}`);
  return path.resolve(value);
};
/** A 943 KB world, like the scene whose delete was refused as too large. */
const SCENE_HTML = `<html>é<b>"scene"</b>\n${'x'.repeat(943_000)}</html>`;

let child: ChildProcess;
let root: string;
let served: { endpoint: string; token: string; project: string; timelines: string[] };
// A deleted ID stays reserved, so each case edits its own timeline.
let timeline: string;
let provider: RuntimeDataProvider;
const bodies: string[] = [];
const realFetch = globalThis.fetch;

beforeAll(async () => {
  const agent = required('M4_TEST_AGENT_ROOT', 'ASTRID_CHECKOUT');
  const runtime = required('ASTRID_RUNTIME_CHECKOUT', 'M4_TEST_RUNTIME_ROOT');
  const python = required('M4_TEST_PYTHON', 'ASTRID_PYTHON');
  root = await mkdtemp(path.join(tmpdir(), 'bare-delete-'));
  child = spawn(python, [path.resolve('src/tools/video-editor/hooks/__fixtures__/real_runtime_timeline.py'), root, '8', agent, runtime], {
    cwd: agent, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
  let diagnostics = '';
  child.stderr!.on('data', data => { diagnostics += String(data); });
  const first = await createInterface({ input: child.stdout! })[Symbol.asyncIterator]().next();
  if (first.done) throw new Error(`The Runtime did not start:\n${diagnostics}`);
  served = JSON.parse(first.value);
  // Record what actually reaches the wire.
  globalThis.fetch = (input, init) => {
    if (String(input).endsWith('/commit')) bodies.push(new TextDecoder().decode(init!.body as Uint8Array));
    return realFetch(input, init);
  };
  provider = new RuntimeDataProvider({ projectId: served.project,
    runtimeClient: new AstridRuntimeClient({ baseUrl: served.endpoint, token: served.token }) });
}, 120_000);

afterAll(async () => {
  globalThis.fetch = realFetch;
  if (child && child.exitCode === null) {
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.stdin!.end();
    await exited;
  }
  if (root) await rm(root, { recursive: true, force: true });
});

const request = (basis: TimelineCommandBasis, commands: EditCommand[]): CommitRequest => ({
  api_version: 1, project_id: served.project, timeline_id: timeline, base_revision_id: basis.head.revisionId,
  base_publication_id: basis.head.publicationId, commands: commands as CommitRequest['commands'], source: { via: 'app' } });
const load = () => provider.loadTimelineCommandBasis(timeline);
async function commit(commands: EditCommand[]) {
  return provider.commitTimeline(request(await load(), commands), crypto.randomUUID());
}
const setAt = (id: string, before: number, value: number): EditCommand => ({ schema_version: 1, op: 'doc.patch', version: '1', select: null,
  args: { changes: [{ op: 'set', ref: 'parent', path: ['config', 'clips', `id:${id}`, 'at'], before: { state: 'present', value: before }, value }] } });
const clipsOf = (basis: { canonicalDocument: TimelineCommandBasis['canonicalDocument'] }) =>
  (basis.canonicalDocument.parent_revision.payload.config as { clips: Array<Record<string, unknown>> }).clips;

/** One open editor: the production handoff and save session over the production provider. A reload passes the same `database`. */
async function openEditor(database = createFakeIndexedDB()) {
  const initial = await load();
  const view = async (basis: TimelineCommandBasis): Promise<TimelineSaveSource> => {
    const { config, registry } = structuredClone(basis.canonicalDocument.parent_revision.payload) as unknown as { config: TimelineConfig; registry: AssetRegistry };
    const built = await buildTimelineData({ ...config, ...withDefaultTimelineOutput(config) } as TimelineConfig, registry);
    return { config: built.config, registry: built.registry, head: { projectId: served.project, timelineId: timeline,
      headRevisionId: basis.head.revisionId, headPublicationId: basis.head.publicationId } };
  };
  // What the screen shows: the adopted head, then every local edit made on it.
  let source = await view(initial);
  const sent: Array<[string, string | null]> = [];
  const session = await createLocalSaveSession({
    scope: { realmId: 'realm', actorId: 'app-integration', projectId: served.project, timelineId: timeline },
    initial, document: toOutboxJson(initial.canonicalDocument),
    outboxes: createCommitOutbox({ indexedDB: database, exclusiveLock: async (_name, work) => work() }),
    send: (body, key) => {
      sent.push(...body.commands.map((command): [string, string | null] => [command.op, command.select]));
      return provider.commitTimeline(body, key);
    },
    loadLatest: load, changed: () => {},
    prepareDisplay: async (basis, draft) => {
      const next = await view(basis);
      return { document: draft ?? toOutboxJson(basis.canonicalDocument), adopt() { source = next; } };
    },
  });
  const handoff = createTimelineLocalSaveHandoff({ initial, source, session,
    loadHistory: () => provider.loadTimelineCommandHistory(timeline),
    adopted: () => ({ receipt: { configVersion: 0, head: source.head! }, source }) });
  const edit = async (change: (clips: TimelineConfig['clips']) => TimelineConfig['clips']) => {
    const next = { ...source, config: { ...source.config, clips: change(source.config.clips) } };
    await handoff.capture(next);
    source = next;
  };
  return { initial, session, handoff, sent, database, edit,
    move: (id: string, at: number) => edit(clips => clips.map(clip => clip.id === id ? { ...clip, at } : clip)),
    remove: (...ids: string[]) => edit(clips => clips.filter(clip => !ids.includes(clip.id))) };
}

describe('a delete saved by the App against the real Runtime and Agent', () => {
  beforeEach(async () => {
    timeline = served.timelines.shift()!;
    for (const row of [
      { id: 'world', track: 'V1', at: 0, hold: 4, clipType: 'haus.astrid.liveScene', app: { liveScene: { html: SCENE_HTML } } },
      { id: 'sibling', track: 'V1', at: 5, hold: 2, clipType: 'text', text: { content: 'Hi' } },
    ]) await commit([{ schema_version: 1, op: 'clip.add', version: '1', select: 'parent',
      args: { row }, created: [`parent/clip:${row.id}`] }]);
    bodies.length = 0;
  }, 60_000);

  it('sends a few hundred bytes for a 943 KB clip, and undo and redo are exact', async () => {
    const editor = await openEditor();
    expect(JSON.stringify(clipsOf(editor.initial).find(clip => clip.id === 'world')).length).toBeGreaterThan(943_000);
    await editor.remove('world');
    await editor.handoff.flush();

    expect(bodies).toHaveLength(1);
    const body = JSON.parse(bodies[0]);
    expect(new TextEncoder().encode(bodies[0]).byteLength).toBeLessThan(1024);
    expect(body.commands).toEqual([{ schema_version: 1, op: 'clip.delete', version: '1', select: 'parent/clip:world', args: {} }]);
    expect(body).toMatchObject({ base_revision_id: editor.initial.head.revisionId, base_publication_id: editor.initial.head.publicationId,
      steps: [{ id: expect.any(String), command_ordinals: [0], patch: [] }] });
    const deleted = await load();
    expect(clipsOf(deleted)).toEqual(clipsOf(editor.initial).filter(clip => clip.id !== 'world'));

    await editor.handoff.refreshHistory!();
    await editor.handoff.undo();
    expect((await load()).canonicalDocument.parent_revision.payload).toEqual(editor.initial.canonicalDocument.parent_revision.payload);
    await editor.handoff.refreshHistory!();
    await editor.handoff.redo();
    expect((await load()).canonicalDocument.parent_revision.payload).toEqual(deleted.canonicalDocument.parent_revision.payload);
    for (const sent of bodies) expect(sent.length).toBeLessThan(1024);
    await editor.session.dispose();
  }, 120_000);

  it('conflicts when another editor changed the clip, and Keep never deletes the version its author did not see', async () => {
    const editor = await openEditor();
    await commit([setAt('world', 0, 1)]);
    await editor.remove('world');
    await expect(editor.handoff.flush()).rejects.toThrow();
    expect(editor.session.getState()).toMatchObject({ status: 'conflict', error: { kind: 'conflict' } });
    const sent = bodies.length;
    await expect(editor.handoff.discharge!('keep')).rejects.toThrow();
    expect(bodies).toHaveLength(sent);
    expect(clipsOf(await load()).find(clip => clip.id === 'world')).toMatchObject({ at: 1, app: { liveScene: { html: SCENE_HTML } } });
    await editor.session.discharge('latest');
    await editor.session.dispose();
  }, 120_000);

  it('merges with another editor’s change to a different clip', async () => {
    const editor = await openEditor();
    await commit([setAt('sibling', 5, 6)]);
    await editor.remove('world');
    await editor.handoff.flush();
    expect(clipsOf(await load())).toEqual([expect.objectContaining({ id: 'sibling', at: 6 })]);
    await editor.session.dispose();
  }, 120_000);

  const add = (id: string, at: number) => commit([{ schema_version: 1, op: 'clip.add', version: '1', select: 'parent', created: [`parent/clip:${id}`],
    args: { row: { id, track: 'V1', at, hold: 1, clipType: 'text', text: { content: id } } } }]);

  it('never deletes a version merged in by an earlier queued save: the conflict and its suffix survive reload and Keep', async () => {
    const editor = await openEditor();
    await editor.remove('sibling');
    await editor.remove('world');
    await editor.edit(clips => [...clips, { id: 'mine', track: 'V1', at: 30, hold: 1, clipType: 'text', text: { content: 'Mine' } }]);
    // Another editor changes the second deleted clip before the first queued save lands, so that save's accepted head holds it.
    await commit([setAt('world', 0, 1)]);
    await expect(editor.handoff.flush()).rejects.toThrow(CHANGED_CLIP_COPY);
    expect(editor.sent).toEqual([['clip.delete', 'parent/clip:sibling']]);
    const theirs = [expect.objectContaining({ id: 'world', at: 1, app: { liveScene: { html: SCENE_HTML } } })];
    expect(clipsOf(await load())).toEqual(theirs);
    await expect(editor.handoff.discharge!('keep')).rejects.toThrow(CHANGED_CLIP_COPY);
    expect(editor.sent).toHaveLength(1);
    await editor.session.dispose();

    const reloaded = await openEditor(editor.database);
    await reloaded.session.recover(reloaded.session.getState().recoverableOwners[0]);
    expect(reloaded.session.getState()).toMatchObject({ status: 'conflict', error: { message: CHANGED_CLIP_COPY } });
    await expect(reloaded.handoff.discharge!('keep')).rejects.toThrow(CHANGED_CLIP_COPY);
    expect(reloaded.sent).toEqual([]);
    expect(clipsOf(await load())).toEqual(theirs);

    // The other editor puts the clip back as it was deleted: Keep finishes the delete and the edit queued behind it.
    await commit([setAt('world', 1, 0)]);
    await reloaded.handoff.discharge!('keep');
    expect(reloaded.sent).toEqual([['clip.delete', 'parent/clip:world'], ['doc.patch', null]]);
    expect(clipsOf(await load()).map(clip => clip.id)).toEqual(['mine']);
    await reloaded.session.dispose();
  }, 120_000);

  it('deletes behind an earlier queued save when the other editor changed only a clip nobody deleted', async () => {
    await add('spare', 20);
    const editor = await openEditor();
    await editor.remove('sibling');
    await editor.remove('world');
    await commit([setAt('spare', 20, 21)]);
    await editor.handoff.flush();
    expect(editor.sent).toEqual([['clip.delete', 'parent/clip:sibling'], ['clip.delete', 'parent/clip:world']]);
    expect(clipsOf(await load()).map(clip => [clip.id, clip.at])).toEqual([['spare', 21]]);
    await editor.session.dispose();
  }, 120_000);

  it('deletes a clip this person edited or added first, exactly as the Runtime stored their own version', async () => {
    const editor = await openEditor();
    await editor.move('world', 2.5);
    await editor.remove('world');
    await editor.edit(clips => [...clips, { id: 'mine', track: 'V1', at: 30, hold: 1.5, clipType: 'text', text: { content: 'Mine' } }]);
    await editor.move('sibling', 7);
    await editor.remove('mine');
    await editor.handoff.flush();
    expect(editor.sent.map(([op]) => op)).toEqual(['doc.patch', 'clip.delete', 'doc.patch', 'doc.patch', 'clip.delete']);
    expect(clipsOf(await load()).map(clip => [clip.id, clip.at])).toEqual([['sibling', 7]]);
    await editor.session.dispose();
  }, 120_000);

  it('deletes several clips in one small commit', async () => {
    const editor = await openEditor();
    await editor.remove('world', 'sibling');
    await editor.handoff.flush();
    expect(bodies).toHaveLength(1);
    expect(bodies[0].length).toBeLessThan(1024);
    expect(clipsOf(await load())).toEqual([]);
    await editor.session.dispose();
  }, 120_000);

  it('agrees with the Runtime about the last byte that fits', async () => {
    const base = { ...request(await load(), [setAt('sibling', 5, 5.5)]), dry_run: true, rationale: '' };
    const room = TIMELINE_BODY_BYTES - new TextEncoder().encode(JSON.stringify(base)).byteLength;
    const fits = JSON.stringify({ ...base, rationale: 'é'.repeat(Math.floor(room / 2)) + 'x'.repeat(room % 2) });
    const over = JSON.stringify({ ...base, rationale: 'é'.repeat(Math.floor(room / 2)) + 'x'.repeat((room % 2) + 1) });
    const post = async (body: string) => realFetch(`${served.endpoint}/v1/projects/${served.project}/timelines/${timeline}/commit`, {
      method: 'POST', headers: { Authorization: `Bearer ${served.token}`, 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: new TextEncoder().encode(body) });
    expect([oversizedTimelineBody(fits), (await post(fits)).status]).toEqual([undefined, 200]);
    const refused = await post(over);
    expect(refused.status).toBe(413);
    expect(oversizedTimelineBody(over)).toMatchObject({ status: 413, code: 'payload_too_large',
      details: { limit_bytes: TIMELINE_BODY_BYTES, size_bytes: TIMELINE_BODY_BYTES + 1 } });
  }, 60_000);
});
