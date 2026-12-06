/**
 * CC-13 preparation: mounted parent delete -> authored handoff -> durable wire
 * capture. This is the first gesture/target tranche, not acceptance proof.
 * The manager's exact proof-only tuple supplies CC-7's unmodified corpus.
 * No generated contract, published pin, or production handler is changed.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { act, renderHook } from '@testing-library/react';
import { createFakeIndexedDB } from 'fake-indexeddb';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { CanonicalDocument, CommitRequest, HistoryPage } from '@/integrations/runtime/timeline-commit-types.ts';
import { supportsFullV2Commit } from '@/integrations/runtime/contract-metadata.ts';
import { buildTimelineData } from '../lib/timeline-data.ts';
import type { AssetRegistry, TimelineConfig } from '../types/index.ts';
import { useClipEditing } from '../hooks/useClipEditing.ts';
import { useTimelineCommit } from '../hooks/useTimelineCommit.ts';
import { TimelineEventBus } from '../hooks/useTimelineEventBus.ts';
import { createTimelineLocalSaveHandoff } from '../hooks/timelineLocalSaveHandoff.ts';
import { createCommitOutbox, toOutboxJson } from './commitOutbox.ts';
import { createLocalSaveSession } from './localSaveSession.ts';

const corpus = [
  { id: 'film-300', count: 300, sha256: '0f3693f6f69ad6226d2bbad65625b24a7f287dac7fd73072eb5e7c45048ac720' },
  { id: 'large-shots-616', count: 616, sha256: '25c2065848ae49130ae44f9d16d24da5bacd7ad49e509bce2e11febc0c660f94' },
] as const;
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
type CapturedRow = {
  id: string;
  corpus_sha256: string;
  parent_clip_count: number;
  capture_basis_kind: 'synthetic-cc7-not-persisted' | 'runtime-persisted';
  before: CanonicalDocument;
  after: unknown;
  request_body: string;
  idempotency_key: string;
};
const captured: CapturedRow[] = [];
type PersistedSeed = {
  id: string;
  corpus_sha256: string;
  realm_id: string;
  actor_id: string;
  before: CanonicalDocument;
  head: { revision_id: string; publication_id: string };
  history: HistoryPage;
};
function persistedSeed(id: string): PersistedSeed | undefined {
  const input = process.env.CC13_PERSISTED_INPUT;
  if (!input) return undefined;
  const envelope = JSON.parse(readFileSync(input, 'utf8')) as {
    schema_version: number; seeds: PersistedSeed[];
  };
  expect(envelope.schema_version).toBe(1);
  expect(envelope.seeds.map(row => row.id)).toEqual(corpus.map(row => row.id));
  const seed = envelope.seeds.find(row => row.id === id);
  expect(seed).toBeDefined();
  expect(seed!.head.revision_id).toBe(seed!.before.parent_revision.revision_id);
  expect(seed!.history.head).toEqual(seed!.head);
  expect(seed!.history.next_cursor).toBeNull();
  const entry = seed!.history.items.find(row => row.publication_id === seed!.head.publication_id);
  expect(entry).toBeDefined();
  expect(entry!.revision_id).toBe(seed!.head.revision_id);
  expect(entry!.intent).toBe('recorded');
  expect(seed!.realm_id).toBeTruthy();
  expect(entry!.publisher).toBe(seed!.actor_id);
  expect(entry!.receipt?.receipt_id).toBe(seed!.head.publication_id);
  expect(entry!.receipt?.result).toMatchObject({ canonical_document: seed!.before });
  expect(seed!.history.items.length).toBeGreaterThan(1);
  return seed;
}

describe('CC-13 parent deletion through the actual editor save route (capture tranche)', () => {
  it.each(corpus)('$id: captures the real mounted deletion, including exact sibling bytes', async (seed) => {
    const directory = process.env.CC13_CORPUS_DIR;
    if (!directory) throw new Error('CC-13 needs CC13_CORPUS_DIR from the exact Agent checkout');
    const bytes = readFileSync(join(directory, seed.id + '.json'));
    expect(digest(bytes)).toBe(seed.sha256);
    const persisted = persistedSeed(seed.id);
    if (persisted) expect(persisted.corpus_sha256).toBe(seed.sha256);
    const before = persisted?.before ?? JSON.parse(bytes.toString('utf8')) as CanonicalDocument;
    const raw = before.parent_revision.payload;
    const config = raw.config as unknown as TimelineConfig;
    const registry = raw.registry as unknown as AssetRegistry;
    expect(raw.clips).toEqual(config.clips);
    expect(config.clips).toHaveLength(seed.count);
    expect(before.shot_revisions.length).toBeGreaterThan(0);
    expect(before.internal_timeline_revisions.length).toBeGreaterThan(0);
    const selected = config.clips[1];
    expect(selected.id).toBe('parent-001');

    // In the joined proof the Runtime creates and reads the actual persisted
    // head and history first. The diagnostic mode remains explicitly synthetic.
    const head = { projectId: before.project_id, timelineId: before.timeline_id,
      headRevisionId: before.parent_revision.revision_id,
      headPublicationId: persisted?.head.publication_id ?? 'cc13-capture-' + seed.id };
    const initial = { head: { revisionId: head.headRevisionId, publicationId: head.headPublicationId },
      canonicalDocument: before, ...(persisted ? { history: persisted.history } : {}) };
    const scope = { realmId: persisted?.realm_id ?? 'cc13-capture', actorId: persisted?.actor_id ?? 'cc13-capture',
      projectId: head.projectId, timelineId: head.timelineId };
    expect(supportsFullV2Commit()).toBe(true);
    // Display-only URLs: no media fetch or Runtime acceptance is claimed here.
    const data = await buildTimelineData(config, registry,
      async (file, _entry, assetId) => '/cc13-display/' + encodeURIComponent(assetId ?? file ?? ''),
      1, undefined, head);
    const source = { config: data.config, registry: data.registry, head };
    const outboxes = createCommitOutbox({ indexedDB: createFakeIndexedDB(),
      exclusiveLock: async (_key, work) => work() });
    let count = 0;
    const uuid = vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(() =>
      ('00000000-0000-4000-8000-' + String(++count).padStart(12, '0')) as ReturnType<Crypto['randomUUID']>);
    let entered!: (call: { request: CommitRequest; key: string }) => void;
    const sent = new Promise<{ request: CommitRequest; key: string }>(resolve => { entered = resolve; });
    let releaseTransport: (() => void) | undefined;
    const send = vi.fn((request: CommitRequest, key: string) => new Promise<never>((_resolve, reject) => {
      releaseTransport = () => reject(new Error('CC-13 capture transport intentionally has no acceptance'));
      entered({ request: structuredClone(request), key });
    }));
    const adopted = vi.fn((): never => { throw new Error('No acceptance may be manufactured'); });
    const session = await createLocalSaveSession({ scope, initial, document: toOutboxJson(before), outboxes,
      send, loadLatest: async () => initial, changed: vi.fn(),
      prepareDisplay: async () => { throw new Error('No accepted display exists in capture-only mode'); } });
    const handoff = createTimelineLocalSaveHandoff({ initial, source, session, adopted });
    const eventBus = new TimelineEventBus();
    let pendingCapture: Promise<void> | undefined;
    const off = eventBus.on('scheduleSave', (next, options) => {
      pendingCapture = handoff.capture({ config: next.config, registry: next.registry, head: next.head },
        options?.gestureBasis);
      void pendingCapture.catch(() => {});
    });
    const mounted = renderHook(() => {
      const commit = useTimelineCommit({ initialData: data, eventBus,
        lastSavedSignatureRef: { current: data.stableSignature } });
      const editing = useClipEditing({ dataRef: commit.dataRef,
        resolvedConfig: commit.data?.resolvedConfig ?? null, selectedClipId: selected.id,
        selectedTrack: null, currentTime: 0, selectClip: vi.fn(),
        setSelectedTrackId: commit.setSelectedTrackId, applyEdit: commit.applyEdit });
      return { commit, editing };
    });
    let flush: Promise<unknown> | undefined;
    try {
      expect(session.getDocument()).toEqual(before);
      act(() => mounted.result.current.editing.handleDeleteClip(selected.id));
      expect(pendingCapture).toBeDefined();
      await pendingCapture;

      // Independent whole-document oracle: only the selected member disappears;
      // both physical mirrors and the complete child/asset closure are checked.
      const expected = structuredClone(before);
      const payload = expected.parent_revision.payload;
      payload.clips = (payload.clips as unknown as TimelineConfig['clips']).filter(row => row.id !== selected.id);
      (payload.config as unknown as TimelineConfig).clips =
        (payload.config as unknown as TimelineConfig).clips.filter(row => row.id !== selected.id);
      const after = session.getDocument();
      expect(after).toEqual(expected);
      expect(mounted.result.current.commit.dataRef.current?.config.clips.map(row => row.id))
        .toEqual(config.clips.filter(row => row.id !== selected.id).map(row => row.id));

      // Actual persisted dispatch, not a hand-encoded command or a stubbed
      // append. Hold the transport at the outbound boundary and inspect the
      // exact stored request while it is still pending.
      flush = handoff.flush();
      void flush.catch(() => {});
      const call = await Promise.race([sent, flush.then(() => {
        throw new Error('CC-13 flush resolved before the real send');
      })]);
      const [owner] = await outboxes.list(scope);
      expect(owner.pending).toBeDefined();
      const request = owner.pending!.request;
      expect(request.key).toBe(call.key);
      expect(request.method).toBe('POST');
      expect(request.path).toBe('/v1/projects/' + encodeURIComponent(head.projectId) +
        '/timelines/' + encodeURIComponent(head.timelineId) + '/commit');
      expect(JSON.parse(request.body)).toEqual(call.request);
      expect(call.request.source).toEqual({ via: 'app' });
      expect(call.request.base_revision_id).toBe(head.headRevisionId);
      expect(call.request.base_publication_id).toBe(head.headPublicationId);
      expect(call.request.dry_run).toBe(false);
      expect(call.request.commands).toHaveLength(1);
      expect(call.request.commands[0].op).toBe('doc.patch');
      expect(call.request.commands[0].args.changes).toContainEqual({
        op: 'list.remove', ref: 'parent', path: ['clips'], id: selected.id,
        before: { state: 'present', value: raw.clips instanceof Array ? raw.clips[1] : selected },
        order_before: config.clips.map(row => row.id),
      });
      expect(call.request.steps).toHaveLength(1);
      expect(call.request.steps![0].patch).toEqual(call.request.commands[0].args.changes);
      expect(call.request.steps![0].command_ordinals).toEqual([0]);
      expect(send).toHaveBeenCalledTimes(1);

      releaseTransport!();
      await expect(flush).rejects.toThrow();
      expect(adopted).not.toHaveBeenCalled();
      expect(session.getState().status).not.toBe('saved');
      captured.push({ id: seed.id + ':parent-delete', corpus_sha256: seed.sha256,
        parent_clip_count: seed.count, capture_basis_kind: persisted ? 'runtime-persisted' : 'synthetic-cc7-not-persisted',
        before, after, request_body: request.body, idempotency_key: request.key });
    } finally {
      releaseTransport?.();
      await flush?.catch(() => {});
      off();
      mounted.unmount();
      await session.dispose();
      uuid.mockRestore();
    }
  }, 30_000);
});

afterAll(() => {
  // A preparation run may emit actual captured bytes, but never claims they
  // were accepted. Once replay has a reviewed fixture, comparison is exact.
  expect(captured.map(row => row.id)).toEqual(corpus.map(row => row.id + ':parent-delete'));
  const bytes = Buffer.from(JSON.stringify({ schema_version: 1, rows: captured }) + '\n');
  const output = process.env.CC13_CAPTURE_OUTPUT;
  const fixture = process.env.CC13_REQUEST_FIXTURE;
  if (output && fixture) throw new Error('Use either capture preparation or fixture comparison, not both');
  if (process.env.CC13_PERSISTED_INPUT && !output) throw new Error('Persisted capture must emit the exact requests for Runtime replay');
  if (output) {
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, bytes);
    console.info('CC-13 ' + (process.env.CC13_PERSISTED_INPUT ? 'PERSISTED-INPUT CAPTURE (replay required)' : 'CAPTURE ONLY') + ' sha256=' + digest(bytes));
  } else {
    if (!fixture) throw new Error('CC-13 needs the reviewed request fixture or explicit capture-only output');
    expect(bytes.equals(readFileSync(fixture))).toBe(true);
    console.info('CC-13 exact request fixture sha256=' + digest(bytes));
  }
});
