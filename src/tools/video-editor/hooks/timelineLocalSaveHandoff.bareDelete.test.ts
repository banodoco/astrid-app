// @vitest-environment jsdom
// Deleting clips is sent as the bare semantic clip.delete wherever the Agent's own rules allow it, and as the guarded
// document patch everywhere else. bareClipDelete.integration.test.ts proves the same requests against a real Runtime.
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createFakeIndexedDB } from 'fake-indexeddb';
import { acceptedCommit, fixtureDigest } from '@/integrations/runtime/__tests__/timelineCommitFixture.ts';
import { ApiError } from '@/integrations/runtime/generated.ts';
import { TIMELINE_BODY_BYTES } from '@/integrations/runtime/client.ts';
import type { CanonicalDocument, CommitRequest } from '@/integrations/runtime/timeline-commit-types.ts';
import { createCommitOutbox, toOutboxJson } from '../commands/commitOutbox.ts';
import { CHANGED_CLIP_COPY, createLocalSaveSession } from '../commands/localSaveSession.ts';
import type { TimelineCommandBasis, TimelineCommitResult } from '../data/DataProvider.ts';
import { withDefaultTimelineOutput } from '../lib/defaults.ts';
import { buildTimelineData } from '../lib/timeline-data.ts';
import type { AssetRegistry, TimelineConfig } from '../types/index.ts';
import { useClipDeletion } from './clip-editing/index.ts';
import type { ClipEditingContext } from './clip-editing/types.ts';
import { createTimelineLocalSaveHandoff, isTimelineAuthoringRefusal, type TimelineSaveSource } from './timelineLocalSaveHandoff.ts';
import { useTimelineCommit } from './useTimelineCommit.ts';
import { TimelineEventBus } from './useTimelineEventBus.ts';

type Clip = Record<string, unknown>;
const SCENE = { liveScene: { html: `<html>${'x'.repeat(943_000)}</html>` } };
const world: Clip = { id: 'world', track: 'V1', at: 0, hold: 4, clipType: 'haus.astrid.liveScene', app: SCENE };
const title: Clip = { id: 'title', track: 'V2', at: 1, hold: 2, clipType: 'text', text: { content: 'Hi' } };
const sibling: Clip = { id: 'sibling', track: 'V1', at: 5, hold: 2, clipType: 'text', text: { content: 'Bye' } };
interface Stored { clips?: Clip[]; config?: Record<string, unknown>; child?: Record<string, unknown> }

const h0 = { revisionId: 'r0', publicationId: 'p0' };
const h1 = { revisionId: 'r1', publicationId: 'p1' };
const same = (value: unknown) => JSON.parse(JSON.stringify(value));

function documentOf({ clips = [world, title, sibling], config = {}, child }: Stored): CanonicalDocument {
  const document = acceptedCommit({ revision_id: 'r0', publication_id: 'p0' }, { revision_id: 'r0', publication_id: 'p0' }, { children: false }).data.canonical_document;
  // Stored with the tracks interleaved, unlike the editor, which groups clips by track.
  document.parent_revision.payload = same({ clips, registry: { assets: {} },
    config: { output: { resolution: '1920x1080', fps: 30, file: 'out.mp4' }, clips,
      tracks: ['V1', 'V2', 'S1'].map(id => ({ id, kind: 'visual', label: id })), ...config },
    occurrences: child ? [{ occurrence_id: 'occ', shot_id: 'shot', shot_revision_id: 'shot-r', track: 'S1', at: 20, duration_ms: 1000 }] : [] });
  document.parent_revision.content_digest = fixtureDigest(document.parent_revision.payload);
  if (child) {
    const shot = { name: 'Shot', internal_timeline_revision_id: 'internal-r', timing: { duration_ms: 1000 }, assets: [] };
    document.shot_revisions.push({ shot_id: 'shot', revision_id: 'shot-r', internal_timeline_revision_id: 'internal-r', content_digest: fixtureDigest(shot), payload: shot });
    document.internal_timeline_revisions.push({ timeline_id: 'internal', revision_id: 'internal-r', content_digest: fixtureDigest(child), payload: child });
    document.dependency_manifest.shots.push({ shot_id: 'shot', revision_id: 'shot-r', internal_timeline_revision_id: 'internal-r', content_digest: fixtureDigest(shot) });
    document.dependency_manifest.internal_timelines.push({ timeline_id: 'internal', revision_id: 'internal-r', content_digest: fixtureDigest(child) });
  }
  return document;
}

/** The Runtime's accepted reply carrying `document` as its new head. */
function accepted(document: CanonicalDocument, head = h1): TimelineCommitResult {
  const response = acceptedCommit({ revision_id: head.revisionId, publication_id: head.publicationId }, { revision_id: 'r0', publication_id: 'p0' });
  response.data.canonical_document = structuredClone(document);
  response.data.canonical_document.parent_revision.revision_id = head.revisionId;
  return { response, accepted: head, canonicalDocument: response.data.canonical_document, graph: {}, receipt: response.receipt } as TimelineCommitResult;
}

const scope = { realmId: 'realm', actorId: 'actor', projectId: 'project-commit', timelineId: 'timeline-commit' };
const storage = () => createCommitOutbox({ indexedDB: createFakeIndexedDB(), exclusiveLock: async (_name, work) => work() });

async function mount(stored: Stored = {}, outboxes = storage()) {
  const document = documentOf(stored);
  const initial: TimelineCommandBasis = { head: h0, canonicalDocument: document };
  const { config, registry } = structuredClone(document.parent_revision.payload) as unknown as { config: TimelineConfig; registry: AssetRegistry };
  const built = await buildTimelineData({ ...config, ...withDefaultTimelineOutput(config) } as TimelineConfig, registry);
  const source: TimelineSaveSource = { config: built.config, registry: built.registry,
    head: { projectId: 'project-commit', timelineId: 'timeline-commit', headRevisionId: 'r0', headPublicationId: 'p0' } };
  const send = vi.fn<(request: CommitRequest, key: string) => Promise<TimelineCommitResult>>();
  const loadLatest = vi.fn(async () => initial);
  const session = await createLocalSaveSession({ scope, initial, document: toOutboxJson(document), outboxes, send, loadLatest, changed: () => {},
    prepareDisplay: async (basis, draft) => ({ document: draft ?? toOutboxJson(basis.canonicalDocument), adopt() {} }) });
  const handoff = createTimelineLocalSaveHandoff({ initial, source, session, adopted: (() => {}) as never });
  const without = (...ids: string[]): TimelineSaveSource => ({ ...source, config: { ...source.config,
    clips: source.config.clips.filter(clip => !ids.includes(clip.id)) } });
  const intents = async () => (await outboxes.list(scope)).flatMap(owner => owner.intents);
  /** The one request this session sends. */
  const sent = async () => {
    send.mockImplementationOnce(async () => accepted(session.getDocument() as unknown as CanonicalDocument));
    await session.flush();
    return { request: send.mock.calls.at(-1)![0], bytes: new TextEncoder().encode(JSON.stringify(send.mock.calls.at(-1)![0])).byteLength };
  };
  return { built, source, document, session, handoff, without, intents, sent, send, loadLatest, outboxes };
}
const bareDelete = (id: string) => ({ schema_version: 1, op: 'clip.delete', version: '1', select: `parent/clip:${id}`, args: {} });

describe('an eligible clip delete', () => {
  it('names a 943 KB clip in a few hundred bytes, on its original base, with one stable step and no copy of the clip', async () => {
    const env = await mount();
    await env.handoff.capture(env.without('world'));
    const [intent] = await env.intents();
    const { request, bytes } = await env.sent();
    expect(bytes).toBeLessThan(600);
    expect(request).toEqual({ api_version: 1, project_id: 'project-commit', timeline_id: 'timeline-commit',
      base_revision_id: 'r0', base_publication_id: 'p0', source: { via: 'app' }, label: 'Delete clip', dry_run: false, merge: 'fields',
      commands: [bareDelete('world')],
      steps: [{ id: intent.id, label: 'Delete clip', intent: 'Delete clip', tags: [], command_ordinals: [0], patch: [] }] });
    await env.session.dispose();
  });

  it('keeps the stored order of the clips that stay, in both authored lists', async () => {
    const env = await mount({ clips: [world, title, sibling, { ...title, id: 'end', at: 9 }] });
    await env.handoff.capture(env.without('world'));
    const payload = (env.session.getDocument() as unknown as CanonicalDocument).parent_revision.payload as { clips: Clip[]; config: { clips: Clip[] } };
    expect(payload.config.clips).toEqual(same([title, sibling, { ...title, id: 'end', at: 9 }]));
    expect(payload.clips).toEqual(payload.config.clips);
    await env.session.dispose();
  });

  it('removes several clips in one step', async () => {
    const env = await mount();
    await env.handoff.capture(env.without('world', 'sibling'));
    expect((await env.sent()).request).toMatchObject({ commands: [bareDelete('world'), bareDelete('sibling')],
      steps: [{ command_ordinals: [0, 1], patch: [] }] });
    await env.session.dispose();
  });

  it('is what the editor’s own Delete produces, including on a legacy timeline whose rows gain placement defaults', async () => {
    const env = await mount({ clips: [{ ...world }, { id: 'photo', track: 'V1', at: 5, hold: 2, clipType: 'image' }, title] });
    const { result } = renderHook(() => {
      const commit = useTimelineCommit({ eventBus: new TimelineEventBus(), lastSavedSignatureRef: { current: '' }, initialData: env.built });
      const deletion = useClipDeletion({ dataRef: commit.dataRef, getValidClipIds: (ids: string[]) => ids, isPinnedGroupMember: () => false,
        notifyPinnedGroupEditBlocked: () => {}, applyRowsEdit: (rows, metaUpdates, metaDeletes, clipOrderOverride, options) =>
          commit.applyEdit({ type: 'rows', rows, metaUpdates, metaDeletes, clipOrderOverride }, options) } as ClipEditingContext);
      return { commit, deletion };
    });
    act(() => result.current.deletion.handleDeleteClip('world'));
    const next = result.current.commit.dataRef.current!;
    expect(next.config.clips.map(clip => clip.id)).not.toContain('world');
    await env.handoff.capture({ ...env.source, config: next.config, registry: next.registry });
    expect((await env.sent()).request.commands).toEqual([bareDelete('world')]);
    await env.session.dispose();
  });

  it('is allowed beside a shot whose children declare nothing about it', async () => {
    const env = await mount({ child: { tracks: [{ id: 'v', kind: 'visual' }], clips: [{ id: 'c', track: 'v', at: 0, hold: 1, clipType: 'hold', transition: { type: 'crossfade', duration: 0.5 } }] } });
    await env.handoff.capture(env.without('world'));
    expect((await env.sent()).request.commands).toEqual([bareDelete('world')]);
    await env.session.dispose();
  });

  it('follows an unsent edit of the same clip and is sent on the head that edit lands on', async () => {
    const env = await mount();
    const moved = structuredClone(env.source);
    moved.config.clips.find(clip => clip.id === 'title')!.at = 3;
    await env.handoff.capture(moved);
    await env.handoff.capture({ ...moved, config: { ...moved.config, clips: moved.config.clips.filter(clip => clip.id !== 'title') } });
    env.send.mockImplementationOnce(async () => accepted((await env.intents())[0].payload!['after' as never] as CanonicalDocument))
      .mockImplementationOnce(async () => accepted(env.session.getDocument() as unknown as CanonicalDocument, { revisionId: 'r2', publicationId: 'p2' }));
    await env.session.flush();
    expect(env.send.mock.calls[1][0]).toMatchObject({ base_revision_id: 'r1', base_publication_id: 'p1', commands: [bareDelete('title')] });
    await env.session.dispose();
  });
});

describe('a delete clip.delete is not proven safe for', () => {
  const small = { ...world, app: {} };
  it.each<[string, Stored]>([
    ['the clip has a transition', { clips: [{ ...small, transition: { type: 'crossfade', duration: 1 } }, sibling] }],
    ['a clip that stays has a transition', { clips: [small, { ...sibling, transition: { type: 'crossfade', duration: 1 } }] }],
    ['a clip that stays declares a relation', { clips: [small, { ...sibling, app: { astrid: { until: 'world' } } }] }],
    ['a clip that stays has an extension with no readable relations', { clips: [small, { ...sibling, app: { astrid: 'opaque' } }] }],
    ['the timeline declares sequences', { clips: [small, sibling], config: { app: { astrid: { sequences: [{ id: 's' }] } } } }],
    ['the clip nests others', { clips: [{ ...small, children: [] }, sibling] }],
    ['a shot’s child declares a relation', { clips: [small, sibling], child: { tracks: [], clips: [{ id: 'c', track: 'v', at: 0, hold: 1, app: { on: 'world' } }] } }],
    ['a shot’s child has an unknown transition', { clips: [small, sibling], child: { tracks: [], clips: [{ id: 'c', track: 'v', at: 0, hold: 1, transition: { with: 'world' } }] } }],
  ])('stays a guarded document patch: %s', async (_name, stored) => {
    const env = await mount(stored);
    await env.handoff.capture(env.without('world'));
    const { request } = await env.sent();
    expect(request.commands.map(command => command.op)).toEqual(['doc.patch']);
    expect(request.commands[0].args.changes).toContainEqual(expect.objectContaining({ op: 'list.remove', id: 'world',
      before: { state: 'present', value: same(stored.clips![0]) } }));
    await env.session.dispose();
  });

  it('does not turn a delete that also changes something else into a bare one', async () => {
    const env = await mount({ clips: [small, sibling] });
    const next = env.without('world');
    next.config = structuredClone(next.config);
    next.config.clips[0].at = 0;
    await env.handoff.capture(next);
    expect((await env.sent()).request.commands.map(command => command.op)).toEqual(['doc.patch']);
    await env.session.dispose();
  });

  it('declines the oversized patch before it is queued, and the next edit still saves', async () => {
    const env = await mount({ clips: [world, { ...sibling, app: { astrid: { until: 'world' } } }] });
    const error = await env.handoff.capture(env.without('world')).catch((caught: unknown) => caught);
    expect(isTimelineAuthoringRefusal(error)).toBe(true);
    expect((error as Error).message).toContain(`The limit is ${TIMELINE_BODY_BYTES} bytes`);
    expect(await env.intents()).toEqual([]);
    const moved = structuredClone(env.source);
    moved.config.clips.find(clip => clip.id === 'sibling')!.at = 8;
    await env.handoff.capture(moved);
    expect((await env.sent()).bytes).toBeLessThan(TIMELINE_BODY_BYTES);
    expect(env.session.getState().status).toBe('saved');
    await env.session.dispose();
  });
});

describe('Keep on a delete the Runtime refused', () => {
  const conflict = () => new ApiError(409, 'conflict', 'original authored guard changed', '', { status: 'conflict', reason: 'dependency_changed' });
  const latestWith = (env: Awaited<ReturnType<typeof mount>>, edit: (clips: Clip[]) => Clip[]) => {
    const latest = structuredClone(env.document);
    const payload = latest.parent_revision.payload as { clips: Clip[]; config: { clips: Clip[] } };
    payload.config.clips = edit(payload.config.clips);
    payload.clips = structuredClone(payload.config.clips);
    latest.parent_revision.revision_id = 'r1';
    env.loadLatest.mockResolvedValue({ head: h1, canonicalDocument: latest });
  };

  it.each<[string, (clips: Clip[]) => Clip[]]>([
    ['was edited', clips => clips.map(clip => clip.id === 'world' ? { ...clip, at: 2 } : clip)],
    ['is already gone', clips => clips.filter(clip => clip.id !== 'world')],
  ])('sends nothing when the clip %s in the meantime', async (_name, edit) => {
    const env = await mount();
    await env.handoff.capture(env.without('world'));
    env.send.mockRejectedValueOnce(conflict());
    latestWith(env, edit);
    await expect(env.session.flush()).rejects.toThrow();
    await env.session.discharge('keep');
    expect(env.send).toHaveBeenCalledTimes(1);
    expect(env.session.getState()).toMatchObject({ status: 'conflict' });
    expect(await env.intents()).toHaveLength(1);
    await env.session.dispose();
  });

  it('resends it on the latest head when only another clip changed', async () => {
    const env = await mount();
    await env.handoff.capture(env.without('world'));
    env.send.mockRejectedValueOnce(conflict());
    latestWith(env, clips => [...clips, { ...title, id: 'new', at: 30 }]);
    await expect(env.session.flush()).rejects.toThrow();
    env.send.mockImplementationOnce(async () => accepted(env.document, { revisionId: 'r2', publicationId: 'p2' }));
    await env.session.discharge('keep');
    expect(env.send.mock.calls[1][0]).toMatchObject({ base_revision_id: 'r1', base_publication_id: 'p1', commands: [bareDelete('world')] });
    expect(env.session.getState().status).toBe('saved');
    await env.session.dispose();
  });
});

describe('a delete queued behind an earlier save', () => {
  const h2 = { revisionId: 'r2', publicationId: 'p2' };
  type Env = Awaited<ReturnType<typeof mount>>;
  const withClips = (document: CanonicalDocument, edit: (clips: Clip[]) => Clip[]): CanonicalDocument => {
    const next = structuredClone(document);
    const payload = next.parent_revision.payload as { clips: Clip[]; config: { clips: Clip[] } };
    payload.config.clips = edit(payload.config.clips);
    payload.clips = structuredClone(payload.config.clips);
    return next;
  };
  const set = (id: string, patch: Clip) => (clips: Clip[]) => clips.map(clip => clip.id === id ? { ...clip, ...patch } : clip);
  const documentAfter = async (env: Env, index: number) => (await env.intents())[index].payload!['after' as never] as CanonicalDocument;
  const atHead = (document: CanonicalDocument, head: typeof h1): TimelineCommandBasis => {
    const canonicalDocument = structuredClone(document);
    canonicalDocument.parent_revision.revision_id = head.revisionId;
    return { head, canonicalDocument };
  };
  /** Edit `sibling`, then delete `world`, both authored on H0 and neither sent. */
  async function queued(outboxes?: Env['outboxes']) {
    const env = await mount({}, outboxes);
    const moved = structuredClone(env.source);
    moved.config.clips.find(clip => clip.id === 'sibling')!.at = 8;
    await env.handoff.capture(moved);
    const removed = { ...moved, config: { ...moved.config, clips: moved.config.clips.filter(clip => clip.id !== 'world') } };
    await env.handoff.capture(removed);
    return { env, removed };
  }

  it.each<[string, (clips: Clip[]) => Clip[]]>([
    ['was changed', set('world', { at: 2 })],
    ['is already gone', clips => clips.filter(clip => clip.id !== 'world')],
  ])('is not sent when the accepted head shows its clip %s, and it and its suffix are kept across reload and Keep', async (_name, elsewhere) => {
    const { env, removed } = await queued();
    const retitled = structuredClone(removed);
    retitled.config.clips.find(clip => clip.id === 'title')!.at = 3;
    await env.handoff.capture(retitled);
    const [, , suffix] = await env.intents();
    // The Runtime merges the first save with the other editor's change to the clip the second one deletes.
    const merged = withClips(await documentAfter(env, 0), elsewhere);
    env.send.mockImplementationOnce(async () => accepted(merged));
    env.loadLatest.mockResolvedValue(atHead(merged, h1));
    await expect(env.session.flush()).rejects.toThrow();

    const conflicted = { status: 'conflict', error: { kind: 'conflict', message: CHANGED_CLIP_COPY, details: { clips: ['world'] } } };
    expect(env.send).toHaveBeenCalledTimes(1);
    expect(env.session.getState()).toMatchObject(conflicted);
    expect(env.session.getDocument()).toEqual(toOutboxJson(atHead(merged, h1).canonicalDocument));
    const kept = await env.intents();
    expect(kept.map(intent => intent.payload)).toHaveLength(2);
    expect(kept[1].payload).toEqual(suffix.payload);
    await env.session.discharge('keep');
    expect(env.send).toHaveBeenCalledTimes(1);
    await env.session.dispose();

    const reloaded = await mount({}, env.outboxes);
    reloaded.loadLatest.mockResolvedValue(atHead(merged, h1));
    await reloaded.session.recover(reloaded.session.getState().recoverableOwners[0]);
    expect(reloaded.session.getState()).toMatchObject(conflicted);
    await reloaded.session.discharge('keep');
    expect(reloaded.session.getState()).toMatchObject(conflicted);
    expect(reloaded.send).not.toHaveBeenCalled();
    expect((await reloaded.intents()).map(intent => [intent.id, intent.payload])).toEqual(kept.map(intent => [intent.id, intent.payload]));

    // Once the timeline holds the deleted version again, Keep sends it, and then the suffix.
    const restored = await documentAfter(reloaded, 0).then(document => withClips(document, clips => [world, ...clips]));
    reloaded.loadLatest.mockResolvedValue(atHead(restored, h2));
    const [first, second] = [await documentAfter(reloaded, 0), await documentAfter(reloaded, 1)];
    reloaded.send.mockImplementationOnce(async () => accepted(first, { revisionId: 'r3', publicationId: 'p3' }))
      .mockImplementationOnce(async () => accepted(second, { revisionId: 'r4', publicationId: 'p4' }));
    await reloaded.session.discharge('keep');
    expect(reloaded.send.mock.calls.map(([request]) => [request.base_revision_id, request.commands[0].op])).toEqual([
      ['r2', 'clip.delete'], ['r3', 'doc.patch']]);
    expect(reloaded.session.getState().status).toBe('saved');
    await reloaded.session.dispose();
  });

  it('is sent on the accepted head when only another clip changed there', async () => {
    const { env } = await queued();
    const merged = withClips(await documentAfter(env, 0), set('title', { at: 4 }));
    env.send.mockImplementationOnce(async () => accepted(merged))
      .mockImplementationOnce(async () => accepted(withClips(merged, clips => clips.filter(clip => clip.id !== 'world')), h2));
    await env.session.flush();
    expect(env.send.mock.calls[1][0]).toMatchObject({ base_revision_id: 'r1', base_publication_id: 'p1', commands: [bareDelete('world')] });
    await env.session.dispose();
  });

  it.each([['only by this person', {}, 2], ['and by another editor in a part they did not see', { hold: 9 }, 1]])(
    'compares a clip edited first with the version on the person’s screen: edited %s', async (_name, elsewhere, sends) => {
      const env = await mount();
      const moved = structuredClone(env.source);
      moved.config.clips.find(clip => clip.id === 'title')!.at = 3;
      await env.handoff.capture(moved);
      await env.handoff.capture({ ...moved, config: { ...moved.config, clips: moved.config.clips.filter(clip => clip.id !== 'title') } });
      const merged = withClips(await documentAfter(env, 0), set('title', elsewhere));
      env.loadLatest.mockResolvedValue(atHead(merged, h1));
      env.send.mockImplementationOnce(async () => accepted(merged)).mockImplementationOnce(async () => accepted(merged, h2));
      await env.session.flush().catch(() => {});
      expect(env.send).toHaveBeenCalledTimes(sends);
      expect(env.session.getState().status).toBe(sends === 2 ? 'saved' : 'conflict');
      await env.session.dispose();
    });

  it('is resent exactly as it was when it may already have been accepted, whatever its base holds', async () => {
    const { env } = await queued();
    const merged = withClips(await documentAfter(env, 0), set('world', { at: 2 }));
    await env.session.dispose();
    // An older build advanced the delete to the accepted head and sent it without comparing; no answer came back.
    const [{ ownerId }] = await env.outboxes.list(scope);
    const path = '/v1/projects/project-commit/timelines/timeline-commit/commit';
    const uncertain = await env.outboxes.recover(scope, ownerId, async claimed => {
      await claimed.dispatch(() => ({ method: 'POST', path, body: {} }),
        async () => ({ kind: 'accepted', head: h1, value: toOutboxJson(accepted(merged)) }));
      return (await claimed.dispatch(() => ({ method: 'POST', path, body: { commands: [bareDelete('world')] } }),
        async () => ({ kind: 'retry', error: null }))).pending!.request;
    });
    const reloaded = await mount({}, env.outboxes);
    reloaded.send.mockImplementationOnce(async () => accepted(merged, h2));
    await reloaded.session.recover(ownerId);
    expect(reloaded.send.mock.calls).toEqual([[JSON.parse(uncertain.body), uncertain.key]]);
    expect(reloaded.session.getState().status).toBe('saved');
    await reloaded.session.dispose();
  });
});
