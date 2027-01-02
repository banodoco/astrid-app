// @vitest-environment jsdom
import { toast as sonnerToast } from '@/shared/components/ui/runtime/sonner.tsx';
import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeIndexedDB, resetFakeIndexedDB } from 'fake-indexeddb';
import { ApiError, type CanonicalDocument, type CommitRequest } from '@/integrations/runtime/generated.ts';
import { acceptedCommit, fixtureDigest } from '@/integrations/runtime/__tests__/timelineCommitFixture.ts';
import { TimelineStoreProvider, createTimelineStore } from './timelineStore';
import { useTimelineSave } from './useTimelineSave';
import { VideoEditorRuntimeProvider, type VideoEditorRuntimeContextValue } from '../contexts/VideoEditorRuntimeContext';
import { createInteractionState } from '../lib/interaction-state';
import { buildTimelineData, type TimelineData } from '../lib/timeline-data';
import { createDefaultTimelineConfig } from '../lib/defaults';
import { loadTimelineDraft, replaceTimelineDraftIfUnchanged, saveTimelineDraft, type TimelineDraftRecord } from '../data/timelineDraftIndexedDb';
import { HEAD_BUSY_COPY } from '../commands/localSaveSession';
import { BOOTSTRAP_HEAD_BUSY_COPY, BOOTSTRAP_MISSING_PIN_COPY, BOOTSTRAP_PUBLICATION_MOVED_COPY,
  BOOTSTRAP_TIMED_OUT_COPY, RECOVERY_PIN_MISSING_COPY, RECOVERY_PUBLICATION_MOVED_COPY } from './saveBar';
import type { DataProvider } from '../data/DataProvider';
import type { TimelineBundleEnvelope } from '../data/typed/timelineBundle';
import type { TimelineConfig } from '../types/index.ts';

vi.stubGlobal('indexedDB', createFakeIndexedDB());
vi.mock('@/tools/video-editor/compositions/TimelineRenderer.tsx', () => ({
  invalidateReferencedTimelineCache: vi.fn(),
}));
vi.mock('@/shared/lib/media/videoMetadata.ts', () => ({
  extractVideoMetadata: vi.fn(async () => ({ duration_seconds: 8 })),
}));

const persistenceOverride = vi.hoisted(() => ({ status: null as null | 'retrying' }));
// The write that publishes a recovery retry is asynchronous; a test can act just before it reaches storage or just
// after it committed, which is exactly where another tab, a Discard or an edit can land.
const draftWrites = vi.hoisted(() => ({ before: null as null | (() => Promise<void>), after: null as null | (() => Promise<void>) }));
vi.mock('../data/timelineDraftIndexedDb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../data/timelineDraftIndexedDb')>();
  const around = <Args extends unknown[], Result>(write: (...args: Args) => Promise<Result>) => async (...args: Args) => {
    const { before, after } = draftWrites;
    draftWrites.before = null;
    draftWrites.after = null;
    await before?.();
    const result = await write(...args);
    await after?.();
    return result;
  };
  return { ...actual, saveTimelineDraft: around(actual.saveTimelineDraft),
    replaceTimelineDraftIfUnchanged: around(actual.replaceTimelineDraftIfUnchanged),
    clearTimelineDraftIfSnapshotMatches: around(actual.clearTimelineDraftIfSnapshotMatches) };
});
vi.mock('./useTimelinePersistence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./useTimelinePersistence')>();
  return { ...actual, useTimelinePersistence: (...args: Parameters<typeof actual.useTimelinePersistence>) => {
    const result = actual.useTimelinePersistence(...args);
    return persistenceOverride.status ? { ...result, saveStatus: persistenceOverride.status } : result;
  } };
});

/** A bundle a newer writer stored: the envelope schema is loose on purpose, so unknown top-level fields survive. */
type ForwardCompatibleBundle = TimelineBundleEnvelope & { writerNote: string };

const TIMELINE = 'timeline-1';
const head = { projectId: 'project-commit', timelineId: TIMELINE, headRevisionId: 'r0', headPublicationId: 'p0' };

type Json = Record<string, unknown>;
// Applies the request's `doc.patch` set and insert changes to a payload copy (only the paths this file edits).
function applyChanges(payload: Json, changes: Array<{ op: string; path: string[]; value: unknown }>): Json {
  const next = structuredClone(payload) as Json;
  for (const change of changes) {
    let node: unknown = next;
    change.path.slice(0, -1).forEach((segment) => {
      node = Array.isArray(node) && segment.startsWith('id:')
        ? node.find((item: { id: string }) => item.id === segment.slice(3))
        : (node as Json)[segment];
    });
    if (change.op === 'list.insert') ((node as Json)[change.path.at(-1)!] as unknown[]).push(change.value);
    else (node as Json)[change.path.at(-1)!] = change.value;
  }
  const config = next.config as Json;
  if (Array.isArray(next.clips) && Array.isArray(config.clips)) {
    // The parent mirrors its clips; keep the mirror equal to whichever side was patched.
    if (changes.some((change) => change.path[0] === 'clips')) config.clips = next.clips;
    else next.clips = config.clips;
  }
  return next;
}

async function mount(options: { /** Reopen the timeline as this earlier editor's Runtime left it. */ reopen?: { server(): { document: CanonicalDocument; publicationId: string } };
  rejectFirstSend?: boolean; gate?: Promise<void>; failSends?: boolean; gates?: Array<Promise<void>>; waitForOwner?: boolean; canonicalReload?: boolean; basisGate?: Promise<void>; failFirstBasis?: boolean; basisFailure?: unknown; headBusyFirstSend?: boolean;
  /** The head the Runtime's verified basis reports; a missing publication is a basis with no pin. */
  basisHead?: { revisionId: string; publicationId?: string };
  /** The head the mounted editor displays; a missing publication is a displayed head with no pin. */
  displayedHead?: { revisionId: string; publicationId?: string };
  /** The data bundle the reopened timeline was stored with; its source items mount, exactly as a canonical reload does. */
  storedBundle?: TimelineBundleEnvelope } = {}) {
  const config = createDefaultTimelineConfig();
  const reopened = options.reopen?.server();
  const document = reopened?.document ?? acceptedCommit({ revision_id: 'r0', publication_id: 'p0' }, { revision_id: 'r0', publication_id: 'p0' },
    { timelineId: TIMELINE, projectId: 'project-commit' }).data.canonical_document;
  if (options.storedBundle !== undefined) {
    (document.parent_revision.payload.config as Record<string, unknown>).bundle = options.storedBundle;
  }
  const stored = { revisionId: document.parent_revision.revision_id, publicationId: reopened?.publicationId ?? 'p0' };
  const displayed = options.displayedHead === undefined
    ? { ...head, headRevisionId: stored.revisionId, headPublicationId: stored.publicationId } : { projectId: head.projectId, timelineId: TIMELINE,
    headRevisionId: options.displayedHead.revisionId,
    ...(options.displayedHead.publicationId === undefined ? {} : { headPublicationId: options.displayedHead.publicationId }) };
  // A stored timeline keeps its data bundle beside the config and mounts it as source items, as the reload does.
  const storedTimeline = structuredClone(document.parent_revision.payload.config) as unknown as TimelineConfig & { bundle?: TimelineBundleEnvelope };
  const { bundle: mountedBundle, ...storedConfig } = storedTimeline;
  const data = await buildTimelineData(reopened ? storedConfig
    : { ...config, clips: [{ id: 'clip-a', at: 0, track: 'V1', clipType: 'hold', hold: 1 }] },
    { assets: {} }, undefined, 1, mountedBundle?.itemsBySchemaRef, displayed, mountedBundle?.transcriptReferences);
  if (!reopened) {
    const payloadConfig = mountedBundle === undefined ? data.config : { ...data.config, bundle: mountedBundle };
    document.parent_revision.payload = JSON.parse(JSON.stringify({ config: payloadConfig, clips: payloadConfig.clips, registry: data.registry, occurrences: [] }));
    document.parent_revision.content_digest = fixtureDigest(document.parent_revision.payload);
  }
  let current = document;
  let counter = Number(stored.revisionId.slice(1));
  const requests: Array<{ changes: Array<{ op: string; path: string[]; value: unknown }> }> = [];
  // The exact request objects the Runtime would receive, including their base pins.
  const sent: CommitRequest[] = [];
  let rejectNext = options.rejectFirstSend;
  let headBusyNext = options.headBusyFirstSend;
  const send = vi.fn<NonNullable<DataProvider['commitTimeline']>>(async (request) => {
    if (options.gate) await options.gate;
    if (options.failSends) throw new TypeError('Failed to fetch');
    const gateForThisSend = options.gates?.[requests.length];
    // Recorded at dispatch: this is exactly what the Runtime receives, whether
    // or not its acknowledgement is still being withheld.
    sent.push(request);
    if (gateForThisSend) await gateForThisSend;
    const changes = (request.commands as Array<{ args: { changes: never[] } }>).flatMap((command) => command.args.changes);
    requests.push({ changes });
    if (headBusyNext) {
      headBusyNext = false;
      // Nothing was accepted: the Runtime moved its own inputs while this request verified them.
      throw new ApiError(409, 'conflict', "rows of 'parent_revision' moved while this request verified them", '',
        { status: 'refused', reason: 'head_busy', base: null, current: null, conflicts: [] });
    }
    if (rejectNext) {
      rejectNext = false;
      throw new ApiError(409, 'conflict', 'Retain original intent', '', { status: 'conflict', path: ['output'], hint: 'Read latest' });
    }
    const revisionId = `r${++counter}`;
    const response = acceptedCommit({ revision_id: revisionId, publication_id: `p${counter}` }, { revision_id: current.parent_revision.revision_id, publication_id: `p${counter - 1}` },
      { timelineId: TIMELINE });
    const next = structuredClone(current);
    next.parent_revision.revision_id = revisionId;
    next.parent_revision.payload = applyChanges(current.parent_revision.payload as Json, changes) as never;
    next.parent_revision.content_digest = fixtureDigest(next.parent_revision.payload);
    response.data.canonical_document = next;
    current = next;
    return { response, accepted: { revisionId, publicationId: `p${counter}` }, canonicalDocument: next, graph: {}, receipt: response.receipt };
  });
  let failBasis = options.failFirstBasis;
  const provider = {
    persistenceEnabled: true,
    loadTimeline: vi.fn(async () => options.canonicalReload
      ? ({ config: structuredClone(current.parent_revision.payload.config) as unknown as TimelineConfig, configVersion: 1,
        head: { ...displayed, headRevisionId: current.parent_revision.revision_id, headPublicationId: `p${counter}` } })
      : ({ config: createDefaultTimelineConfig(), configVersion: 1 })),
    loadAssetRegistry: vi.fn(async () => ({ assets: {} })),
    saveTimeline: vi.fn(async () => { throw new Error('Legacy save must not be called'); }),
    resolveAssetUrl: vi.fn(async (file: string) => file),
    loadTimelineCommandBasis: vi.fn(async () => {
      if (failBasis) { failBasis = false; throw options.basisFailure ?? new Error('bootstrap failed'); }
      await options.basisGate;
      return { head: options.basisHead ?? { revisionId: current.parent_revision.revision_id, publicationId: `p${counter}` },
        canonicalDocument: current };
    }),
    commitTimeline: send,
    getRecoverableIdentity: vi.fn(async () => ({ actorId: 'actor', realmId: 'realm' })),
  } as unknown as DataProvider;
  const store = createTimelineStore();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const runtime = { provider, project: { projectId: 'project-commit' }, toast: { error: vi.fn(), success: vi.fn() }, timelineId: TIMELINE,
    assetResolver: { resolveAssetUrl: vi.fn(async (file: string) => file) },
    shots: { shots: undefined, isLoading: false, error: null, refetchShots: vi.fn() } } as unknown as VideoEditorRuntimeContextValue;
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <VideoEditorRuntimeProvider value={runtime}><TimelineStoreProvider store={store}>{children}</TimelineStoreProvider></VideoEditorRuntimeProvider>
    </QueryClientProvider>
  );
  const hook = renderHook(() => useTimelineSave({ timelineQuery: { data: undefined, isLoading: false }, assetRegistryQuery: { data: undefined } },
    provider, { current: createInteractionState() }, store, data), { wrapper });
  if (options.waitForOwner !== false) await vi.waitFor(() => expect(hook.result.current.localSaveState?.ownerId).toBeTruthy());
  return { hook, send, sent, requests, data, provider, server: () => ({ document: current, publicationId: `p${counter}` }) };
}

type Harness = Awaited<ReturnType<typeof mount>>;

/** Seed a retryable draft under this tab's own owner and mount an editor that offers it. */
async function mountOfferedDraft(options: Parameters<typeof mount>[0] = {}) {
  const seed = await mount();
  const base = seed.hook.result.current.dataRef.current!;
  seed.hook.unmount();
  await saveTimelineDraft(TIMELINE, { config: { ...base.config, output: { ...base.config.output, file: 'recovered.mp4' } },
    registry: base.registry, bundle: null }, 1, { ownerId: 'this-tab', draftIdentity: 'this-identity',
    baseHeadRevisionId: 'r0', baseHeadProjectId: 'project-commit', baseHeadTimelineId: TIMELINE,
    baseHeadPublicationId: 'p0' });
  const harness = await mount(options);
  await vi.waitFor(() => expect(harness.hook.result.current.recoveryDraft).not.toBeNull());
  return harness;
}

/** Hold the retry's publishing write open just before it reaches storage, or just after it committed. */
function holdRecoveryWrite(when: 'before' | 'after') {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const reached = new Promise<void>((resolve) => {
    draftWrites[when] = () => { resolve(); return gate; };
  });
  return { reached, release };
}

async function author(harness: Harness, edit: (config: TimelineConfig) => TimelineConfig, gestureBasis?: NonNullable<Parameters<Harness['hook']['result']['current']['commitData']>[1]>['gestureBasis']) {
  const current = harness.hook.result.current.dataRef.current!;
  const next = await buildTimelineData(edit(structuredClone(current.config)), current.registry, undefined, 1, undefined, current.head);
  await act(async () => { harness.hook.result.current.commitData(next, { save: true, ...(gestureBasis ? { gestureBasis } : {}) }); });
}

describe('useTimelineSave refused authoring edits', () => {
  const locks = new Set<string>();
  let descriptor: PropertyDescriptor | undefined;
  beforeEach(() => {
    resetFakeIndexedDB();
    vi.stubGlobal('indexedDB', createFakeIndexedDB());
    draftWrites.before = null;
    draftWrites.after = null;
    descriptor = Object.getOwnPropertyDescriptor(navigator, 'locks');
    Object.defineProperty(navigator, 'locks', { configurable: true, value: {
      request: async (name: string, _options: unknown, work: (lock: object | null) => Promise<unknown>) => {
        if (locks.has(name)) return work(null);
        locks.add(name);
        try { return await work({}); } finally { locks.delete(name); }
      },
    } });
  });
  afterEach(() => {
    persistenceOverride.status = null;
    vi.restoreAllMocks();
    if (descriptor) Object.defineProperty(navigator, 'locks', descriptor);
    else Reflect.deleteProperty(navigator, 'locks');
  });

  it('keeps loading during deferred recovery and shows saved over persistence retrying when ready', async () => {
    let release!: () => void;
    const basisGate = new Promise<void>((resolve) => { release = resolve; });
    persistenceOverride.status = 'retrying';
    const harness = await mount({ waitForOwner: false, basisGate });
    try {
      expect(harness.hook.result.current.saveStatus).toBe('loading');
      await act(async () => { release(); });
      await vi.waitFor(() => expect(harness.hook.result.current.localSaveState?.status).toBe('saved'));
      await vi.waitFor(() => expect(harness.hook.result.current.saveStatus).toBe('saved'));
    } finally { harness.hook.unmount(); }
  });

  it('shows error, loading, then ready when bootstrap is restarted', async () => {
    let release!: () => void;
    const basisGate = new Promise<void>((resolve) => { release = resolve; });
    const harness = await mount({ waitForOwner: false, failFirstBasis: true, basisGate });
    try {
      await vi.waitFor(() => expect(harness.hook.result.current.saveBar?.action).toBe('restart'));
      expect(harness.hook.result.current.saveStatus).toBe('error');
      await act(async () => { await harness.hook.result.current.tryAgain(); });
      expect(harness.hook.result.current.saveStatus).toBe('loading');
      await act(async () => { release(); });
      await vi.waitFor(() => expect(harness.hook.result.current.saveStatus).toBe('saved'));
    } finally { harness.hook.unmount(); }
  });

  it('reverts only the refused edit between two good edits and keeps the refused change out of the recovery slot', async () => {
    const toastError = vi.spyOn(sonnerToast, 'error');
    const harness = await mount();
    try {
      const original = harness.hook.result.current.dataRef.current!;
      await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'edit-a.mp4' } }));
      // The gesture's read basis differs from the original input, so the handoff refuses this edit alone.
      const badBasis = { kind: 'trim' as const, clipId: 'clip-a', patch: { hold: 7 },
        config: { ...original.config, output: { ...original.config.output, file: 'someone-else.mp4' } }, registry: original.registry };
      await author(harness, (config) => ({ ...config, clips: config.clips.map((clip) => ({ ...clip, hold: 7 })) }), badBasis);
      await vi.waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
      expect(toastError.mock.calls[0][0]).toMatch(/The timeline changed while you were editing.*That change was undone; your other edits are kept\./s);
      // The refused edit is gone from the screen at once; A is still there.
      await vi.waitFor(() => expect(harness.hook.result.current.dataRef.current?.config.clips[0].hold).toBe(1));
      expect(harness.hook.result.current.dataRef.current?.config.output.file).toBe('edit-a.mp4');
      // B is authored after the revert, on a different field than A and the refused edit.
      await author(harness, (config) => ({ ...config, output: { ...config.output, fps: 24 } }));
      // The first flush reports the undone edit once, so a caller never believes it saved; the next one is clean.
      await act(async () => { await expect(harness.hook.result.current.flushPendingSave()).rejects.toThrow('The timeline changed while you were editing'); });
      await act(async () => { await harness.hook.result.current.flushPendingSave(); });

      const changes = harness.requests.flatMap((request) => request.changes);
      const touched = changes.map((change) => change.path.join('/'));
      expect(changes).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: ['config', 'output', 'file'], value: 'edit-a.mp4' }),
        expect.objectContaining({ path: ['config', 'output', 'fps'], value: 24 }),
      ]));
      expect(touched.some((path) => /hold/.test(path))).toBe(false);
      const final = harness.hook.result.current.dataRef.current!;
      expect(final.config.output).toMatchObject({ file: 'edit-a.mp4', fps: 24 });
      expect(final.config.clips[0].hold).toBe(1);
      // No sticky captureFailure: the session still saves and flushing resolves.
      expect(harness.hook.result.current.localSaveState?.status).not.toBe('error');
      await expect(harness.hook.result.current.flushPendingSave()).resolves.not.toThrow();
      expect(toastError).toHaveBeenCalledTimes(1);
      expect(harness.provider.saveTimeline).not.toHaveBeenCalled();

      // Recovery storage: the one slot never holds the refused change, and there is no second slot.
      const main = await loadTimelineDraft(TIMELINE);
      if (main) expect(JSON.stringify(main.draft)).not.toContain('"hold":7');
      expect(await loadTimelineDraft(`${TIMELINE}#refused`)).toBeNull();
    } finally { harness.hook.unmount(); }

    // Reload: the refused edit is not offered back and the editor shows the canonical clip.
    const reopened = await mount();
    try {
      expect(reopened.hook.result.current.recoveryDraft).toBeNull();
      expect(reopened.hook.result.current.dataRef.current?.config.clips[0].hold).toBe(1);
    } finally { reopened.hook.unmount(); }
  });

  it('surfaces a refusal whose revert is declined (canonical reload in progress) as one refusal toast', async () => {
    const toastError = vi.spyOn(sonnerToast, 'error');
    const harness = await mount();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    vi.mocked(harness.provider.loadTimeline).mockImplementation(async () => { await gate; return { config: createDefaultTimelineConfig(), configVersion: 1 }; });
    try {
      const original = harness.hook.result.current.dataRef.current!;
      const badBasis = { kind: 'trim' as const, clipId: 'clip-a', patch: { hold: 7 },
        config: { ...original.config, output: { ...original.config.output, file: 'someone-else.mp4' } }, registry: original.registry };
      const next = await buildTimelineData({ ...structuredClone(original.config), clips: original.config.clips.map((clip) => ({ ...clip, hold: 7 })) },
        original.registry, undefined, 1, undefined, original.head);
      let reload: Promise<unknown> = Promise.resolve();
      await act(async () => {
        harness.hook.result.current.commitData(next, { save: true, gestureBasis: badBasis });
        // Synchronously after the edit is captured, before the refusal settles: the revert is declined.
        reload = harness.hook.result.current.reloadFromServer({ preserveDraft: true });
      });
      // The reload is still running: the refusal has not been shown or lost yet.
      expect(toastError).not.toHaveBeenCalled();
      release();
      await act(async () => { await reload; });
      // The declined revert is never silent: one plain refusal toast, not the 'undone' text.
      expect(toastError).toHaveBeenCalledTimes(1);
      expect(String(toastError.mock.calls[0][0])).toMatch(/The timeline changed while you were editing/);
      expect(String(toastError.mock.calls[0][0])).not.toContain('That change was undone');
      // The canonical reload replaced the refused edit, so the badge reflects canonical (saved), not a stuck error.
      expect(harness.hook.result.current.dataRef.current?.config.clips[0]?.hold).not.toBe(7);
      await act(async () => { await harness.hook.result.current.flushPendingSave(); });
      expect(toastError).toHaveBeenCalledTimes(1);
      expect(harness.requests.flatMap((request) => request.changes).some((change) => /hold/.test(change.path.join('/')))).toBe(false);
    } finally { harness.hook.unmount(); }
  });

  it('Discard clears a retained non-refusal draft, and a reload offers neither it nor a refused edit', async () => {
    const harness = await mount({ rejectFirstSend: true });
    try {
      await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'conflicted.mp4' } }));
      await act(async () => { await expect(harness.hook.result.current.flushPendingSave()).rejects.toThrow(); });
      // A conflict is not an authoring refusal: the edit stays as a retained draft.
      await vi.waitFor(() => expect(harness.hook.result.current.localSaveState?.status).toBe('conflict'));
      expect(await loadTimelineDraft(TIMELINE)).not.toBeNull();
    } finally { harness.hook.unmount(); }

    const reloaded = await mount();
    try {
      await vi.waitFor(() => expect(reloaded.hook.result.current.recoveryDraft).not.toBeNull());
      await act(async () => { await reloaded.hook.result.current.discardRecoveredDraft(); });
      expect(reloaded.hook.result.current.recoveryDraft).toBeNull();
      expect(await loadTimelineDraft(TIMELINE)).toBeNull();
      expect(reloaded.hook.result.current.dataRef.current?.config.output.file).toBe(reloaded.data.config.output.file);
    } finally { reloaded.hook.unmount(); }

    const again = await mount();
    try {
      expect(again.hook.result.current.recoveryDraft).toBeNull();
      expect(await loadTimelineDraft(TIMELINE)).toBeNull();
      expect(again.hook.result.current.dataRef.current?.config.output.file).toBe(again.data.config.output.file);
    } finally { again.hook.unmount(); }
  });

  function refusedBasis(original: TimelineData) {
    // The gesture's read basis differs from the original input, so the handoff refuses this edit alone.
    return { kind: 'trim' as const, clipId: 'clip-a', patch: { hold: 7 },
      config: { ...original.config, output: { ...original.config.output, file: 'someone-else.mp4' } }, registry: original.registry };
  }
  const sentPaths = (harness: Harness) => harness.requests.flatMap((request) => request.changes);

  it('keeps a good edit A when a refused edit B follows in the same tick, and sends nothing of B', async () => {
    const toastError = vi.spyOn(sonnerToast, 'error');
    const harness = await mount();
    try {
      const original = harness.hook.result.current.dataRef.current!;
      const a = await buildTimelineData({ ...original.config, output: { ...original.config.output, file: 'edit-a.mp4' } },
        original.registry, undefined, 1, undefined, original.head);
      const b = await buildTimelineData({ ...a.config, clips: a.config.clips.map((clip) => ({ ...clip, hold: 7 })) },
        a.registry, undefined, 1, undefined, a.head);
      await act(async () => {
        harness.hook.result.current.commitData(a, { save: true });
        harness.hook.result.current.commitData(b, { save: true, gestureBasis: refusedBasis(original) });
      });
      await vi.waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
      expect(String(toastError.mock.calls[0][0])).toMatch(/^Not saved: .*That change was undone; your other edits are kept\.$/s);
      expect(String(toastError.mock.calls[0][0])).not.toContain('Local document save retained');
      await vi.waitFor(() => expect(harness.hook.result.current.dataRef.current?.config.clips[0].hold).toBe(1));
      expect(harness.hook.result.current.dataRef.current?.config.output.file).toBe('edit-a.mp4');
      await act(async () => { await expect(harness.hook.result.current.flushPendingSave()).rejects.toThrow('The timeline changed while you were editing'); });
      await act(async () => { await harness.hook.result.current.flushPendingSave(); });
      const changes = sentPaths(harness);
      expect(changes).toEqual(expect.arrayContaining([expect.objectContaining({ path: ['config', 'output', 'file'], value: 'edit-a.mp4' })]));
      // A was never published and then reverted: no request puts the original file back.
      expect(changes.some((change) => change.value === original.config.output.file)).toBe(false);
      expect(changes.some((change) => /hold/.test(change.path.join('/')))).toBe(false);
      expect(harness.hook.result.current.dataRef.current?.config.output.file).toBe('edit-a.mp4');
    } finally { harness.hook.unmount(); }
  });

  it('takes the terminal path when a later edit C follows the refused edit B in the same tick', async () => {
    const harness = await mount();
    try {
      const original = harness.hook.result.current.dataRef.current!;
      const b = await buildTimelineData({ ...original.config, clips: original.config.clips.map((clip) => ({ ...clip, hold: 7 })) },
        original.registry, undefined, 1, undefined, original.head);
      const c = await buildTimelineData({ ...b.config, output: { ...b.config.output, fps: 24 } }, b.registry, undefined, 1, undefined, b.head);
      await act(async () => {
        harness.hook.result.current.commitData(b, { save: true, gestureBasis: refusedBasis(original) });
        harness.hook.result.current.commitData(c, { save: true });
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      await act(async () => { await expect(harness.hook.result.current.flushPendingSave()).rejects.toThrow('The timeline changed while you were editing'); });
      // Not reverted: C (authored on B) is not lost, and the draft keeps B and C for Save as copy.
      const screen = harness.hook.result.current.dataRef.current!;
      expect(screen.config.clips[0].hold).toBe(7);
      expect(screen.config.output.fps).toBe(24);
      const draft = await loadTimelineDraft(TIMELINE);
      expect(JSON.stringify(draft?.draft)).toContain('"hold":7');
      // The refused change is never published, not even inside C's unnamed capture.
      expect(sentPaths(harness).some((change) => /hold/.test(change.path.join('/')))).toBe(false);
    } finally { harness.hook.unmount(); }
  });

  it('tells the user once when a refused edit is kept because a later edit follows it', async () => {
    const toastError = vi.spyOn(sonnerToast, 'error');
    const harness = await mount();
    try {
      const original = harness.hook.result.current.dataRef.current!;
      const b = await buildTimelineData({ ...original.config, clips: original.config.clips.map((clip) => ({ ...clip, hold: 7 })) },
        original.registry, undefined, 1, undefined, original.head);
      const c = await buildTimelineData({ ...b.config, output: { ...b.config.output, fps: 24 } }, b.registry, undefined, 1, undefined, b.head);
      await act(async () => {
        harness.hook.result.current.commitData(b, { save: true, gestureBasis: refusedBasis(original) });
        harness.hook.result.current.commitData(c, { save: true });
      });
      await vi.waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));
      expect(String(toastError.mock.calls[0][0])).toMatch(/The timeline changed while you were editing/);
      expect(String(toastError.mock.calls[0][0])).not.toContain('That change was undone');
      const screen = harness.hook.result.current.dataRef.current!;
      expect(screen.config.clips[0].hold).toBe(7);
      expect(screen.config.output.fps).toBe(24);
    } finally { harness.hook.unmount(); }
  });

  it('keeps an edit made after a 409 conflict in the draft instead of undoing it', async () => {
    const toastError = vi.spyOn(sonnerToast, 'error');
    const harness = await mount({ rejectFirstSend: true });
    try {
      await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'conflicted.mp4' } }));
      await act(async () => { await harness.hook.result.current.flushPendingSave().catch(() => {}); });
      await vi.waitFor(() => expect(harness.hook.result.current.localSaveState?.status).toBe('conflict'));
      const original = harness.hook.result.current.dataRef.current!;
      await author(harness, (config) => ({ ...config, output: { ...config.output, fps: 24 } }), refusedBasis(original));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(harness.hook.result.current.dataRef.current?.config.output.fps).toBe(24);
      const draft = await loadTimelineDraft(TIMELINE);
      expect((draft?.draft as { config: TimelineConfig }).config.output.fps).toBe(24);
      expect(toastError.mock.calls.map((call) => String(call[0])).join('\n')).not.toContain('That change was undone');
    } finally { harness.hook.unmount(); }
  });

  it('keeps the recovered draft and banner when Save them is refused because its publication moved', async () => {
    const seed = await mount();
    const base = seed.hook.result.current.dataRef.current!;
    seed.hook.unmount();
    // The draft was authored on the same revision under a different acceptance:
    // the refusal must come from that moved publication, not from a pin the
    // fixture forgot to record.
    await saveTimelineDraft(TIMELINE, { config: { ...base.config, output: { ...base.config.output, file: 'recovered.mp4' } },
      registry: base.registry, bundle: null }, 1, { ownerId: 'old-owner', draftIdentity: 'old-identity',
      baseHeadRevisionId: 'r0', baseHeadProjectId: 'project-commit', baseHeadTimelineId: TIMELINE,
      baseHeadPublicationId: 'p9' });
    const harness = await mount();
    try {
      await vi.waitFor(() => expect(harness.hook.result.current.recoveryDraft).not.toBeNull());
      expect(harness.hook.result.current.recoveryDraft).toMatchObject({
        baseGone: false, retryAllowed: false, publicationMoved: true });
      expect(harness.hook.result.current.saveBar).toMatchObject({
        kind: 'refused', headline: RECOVERY_PUBLICATION_MOVED_COPY, action: 'none' });
      await act(async () => { await harness.hook.result.current.retryRecoveredDraft(); });
      await new Promise((resolve) => setTimeout(resolve, 300));
      // The base revision still exists exactly as recorded: nothing was posted,
      // and the work is still there for the person to copy out.
      expect(harness.send).not.toHaveBeenCalled();
      const draft = await loadTimelineDraft(TIMELINE);
      expect(draft?.draft).toMatchObject({ config: { output: { file: 'recovered.mp4' } } });
      expect(draft).toMatchObject({ baseHeadRevisionId: 'r0', baseHeadPublicationId: 'p9', ownerId: 'old-owner' });
      expect(harness.hook.result.current.recoveryDraft).not.toBeNull();
      expect(harness.hook.result.current.recoveryRestoreAllowed).toBe(false);
    } finally { harness.hook.unmount(); }
  });

  it('restores a draft with its exact original pair, sends one commit carrying both pins, and clears the slot only after the acknowledgement', async () => {
    const seed = await mount();
    const base = seed.hook.result.current.dataRef.current!;
    seed.hook.unmount();
    await saveTimelineDraft(TIMELINE, { config: { ...base.config, output: { ...base.config.output, file: 'recovered.mp4' } },
      registry: base.registry, bundle: null }, 1, { recoveryKey: TIMELINE, ownerId: 'crashed-owner', draftIdentity: 'crashed-identity',
      baseHeadProjectId: 'project-commit', baseHeadTimelineId: TIMELINE, baseHeadRevisionId: 'r0', baseHeadPublicationId: 'p0' });

    let release!: () => void;
    const acknowledgement = new Promise<void>((resolve) => { release = resolve; });
    const harness = await mount({ gates: [acknowledgement] });
    try {
      await vi.waitFor(() => expect(harness.hook.result.current.recoveryDraft).not.toBeNull());
      expect(harness.hook.result.current.recoveryDraft).toMatchObject({ baseGone: false, retryAllowed: true });
      expect(harness.hook.result.current.recoveryRestoreAllowed).toBe(true);
      await act(async () => { await harness.hook.result.current.retryRecoveredDraft(); });
      await vi.waitFor(() => expect(harness.send).toHaveBeenCalledTimes(1));
      expect(harness.sent[0]).toMatchObject({ base_revision_id: 'r0', base_publication_id: 'p0' });
      // The slot still holds the recovered work: only a durable ACK may clear it.
      expect((await loadTimelineDraft(TIMELINE))?.draft).toMatchObject({
        config: { output: { file: 'recovered.mp4' } }, registry: base.registry });
      release();
      await vi.waitFor(async () => expect(await loadTimelineDraft(TIMELINE)).toBeNull());
      expect(harness.send).toHaveBeenCalledTimes(1);
      expect(harness.hook.result.current.recoveryDraft).toBeNull();
      expect(harness.hook.result.current.saveBar).toBeNull();
    } finally { harness.hook.unmount(); }
  });

  it('never forges a missing publication pin: the draft is kept, nothing is posted, and the bar names the pin', async () => {
    const seed = await mount();
    const base = seed.hook.result.current.dataRef.current!;
    seed.hook.unmount();
    // An older build wrote the scope and revision but never the acceptance pin.
    await saveTimelineDraft(TIMELINE, { config: { ...base.config, output: { ...base.config.output, file: 'legacy.mp4' } },
      registry: base.registry, bundle: null }, 1, { recoveryKey: TIMELINE, ownerId: 'legacy-owner', draftIdentity: 'legacy-identity',
      baseHeadProjectId: 'project-commit', baseHeadTimelineId: TIMELINE, baseHeadRevisionId: 'r0' });
    const harness = await mount();
    try {
      await vi.waitFor(() => expect(harness.hook.result.current.recoveryDraft).not.toBeNull());
      expect(harness.hook.result.current.recoveryDraft).toMatchObject({
        baseGone: false, retryAllowed: false, pinMissing: true });
      expect(harness.hook.result.current.recoveryRestoreAllowed).toBe(false);
      expect(harness.hook.result.current.saveBar).toMatchObject({
        kind: 'refused', headline: RECOVERY_PIN_MISSING_COPY, action: 'none' });
      await act(async () => { await harness.hook.result.current.retryRecoveredDraft(); });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(harness.send).not.toHaveBeenCalled();
      const kept = await loadTimelineDraft(TIMELINE);
      // The revision matches the head exactly: the missing pin is what is missing,
      // never the current head's publication put in its place.
      expect(kept).toMatchObject({ baseHeadRevisionId: 'r0', ownerId: 'legacy-owner' });
      expect(kept?.baseHeadPublicationId).toBeUndefined();
      expect(kept?.draft).toMatchObject({ config: { output: { file: 'legacy.mp4' } } });
      expect(harness.hook.result.current.recoveryDraft).not.toBeNull();
    } finally { harness.hook.unmount(); }
  });

  it('keeps a draft from another project, posting nothing and leaving the slot untouched', async () => {
    const seed = await mount();
    const base = seed.hook.result.current.dataRef.current!;
    seed.hook.unmount();
    await saveTimelineDraft(TIMELINE, { config: { ...base.config, output: { ...base.config.output, file: 'foreign.mp4' } },
      registry: base.registry, bundle: null }, 1, { recoveryKey: TIMELINE, ownerId: 'foreign-owner', draftIdentity: 'foreign-identity',
      baseHeadProjectId: 'another-project', baseHeadTimelineId: TIMELINE, baseHeadRevisionId: 'r0', baseHeadPublicationId: 'p0' });
    const harness = await mount();
    try {
      await vi.waitFor(() => expect(harness.hook.result.current.recoveryDraft).not.toBeNull());
      expect(harness.hook.result.current.recoveryDraft).toMatchObject({ retryAllowed: false });
      await act(async () => { await harness.hook.result.current.retryRecoveredDraft(); });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(harness.send).not.toHaveBeenCalled();
      expect(await loadTimelineDraft(TIMELINE)).toMatchObject({
        baseHeadProjectId: 'another-project', baseHeadPublicationId: 'p0', ownerId: 'foreign-owner' });
    } finally { harness.hook.unmount(); }
  });

  it('says plainly when the Runtime answers 409 head_busy and resends the identical request under the same key', async () => {
    const harness = await mount({ headBusyFirstSend: true });
    try {
      await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'busy.mp4' } }));
      await vi.waitFor(() => expect(harness.hook.result.current.localSaveState?.status).toBe('retry'));
      // Retryable, and named in the person's terms rather than the Runtime's site name.
      expect(harness.hook.result.current.saveBar).toMatchObject({ kind: 'waiting', headline: HEAD_BUSY_COPY, action: 'local' });
      expect(harness.hook.result.current.saveBar?.headline).not.toContain('parent_revision');
      expect(await loadTimelineDraft(TIMELINE)).not.toBeNull();
      await act(async () => { await harness.hook.result.current.tryAgain(); });
      await vi.waitFor(() => expect(harness.send).toHaveBeenCalledTimes(2));
      expect(harness.send.mock.calls[1][1]).toBe(harness.send.mock.calls[0][1]);
      expect(JSON.stringify(harness.send.mock.calls[1][0])).toBe(JSON.stringify(harness.send.mock.calls[0][0]));
      await vi.waitFor(() => expect(harness.hook.result.current.localSaveState?.status).toBe('saved'));
      expect(harness.hook.result.current.saveBar).toBeNull();
      expect(harness.sent).toHaveLength(2);
    } finally { harness.hook.unmount(); }
  });

  it('names a bootstrap that timed out and keeps one restart action', async () => {
    const harness = await mount({ waitForOwner: false, failFirstBasis: true,
      basisFailure: new DOMException('Verified timeline head read timed out', 'TimeoutError') });
    try {
      await vi.waitFor(() => expect(harness.hook.result.current.saveBar?.action).toBe('restart'));
      expect(harness.hook.result.current.saveBar).toMatchObject({
        kind: 'refused', headline: BOOTSTRAP_TIMED_OUT_COPY, action: 'restart' });
      expect(harness.hook.result.current.saveStatus).toBe('error');
      expect(harness.send).not.toHaveBeenCalled();
    } finally { harness.hook.unmount(); }
  });

  it('never sends a draft another tab put in the shared slot after this view offered its own', async () => {
    const seed = await mount();
    const base = seed.hook.result.current.dataRef.current!;
    seed.hook.unmount();
    const pinned = { baseHeadRevisionId: 'r0', baseHeadProjectId: 'project-commit', baseHeadTimelineId: TIMELINE,
      baseHeadPublicationId: 'p0' };
    const payload = (file: string) => ({ config: { ...base.config, output: { ...base.config.output, file } },
      registry: base.registry, bundle: null });
    await saveTimelineDraft(TIMELINE, payload('mine.mp4'), 1,
      { ownerId: 'this-tab', draftIdentity: 'this-identity', ...pinned });
    const harness = await mount();
    try {
      await vi.waitFor(() => expect(harness.hook.result.current.recoveryDraft).not.toBeNull());
      // The slot is one row for the whole timeline. Another tab replaces it after this
      // view read it, and its unsaved work is not this view's to publish.
      await saveTimelineDraft(TIMELINE, payload('theirs.mp4'), 1,
        { ownerId: 'other-tab', draftIdentity: 'other-identity', ...pinned });
      await act(async () => { await harness.hook.result.current.retryRecoveredDraft(); });
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(harness.send).not.toHaveBeenCalled();
      const draft = await loadTimelineDraft(TIMELINE);
      expect(draft).toMatchObject({ ownerId: 'other-tab', baseHeadPublicationId: 'p0' });
      expect(draft?.draft).toMatchObject({ config: { output: { file: 'theirs.mp4' } } });
    } finally { harness.hook.unmount(); }
  });

  it('does not publish the draft it read when the slot is replaced while the recovered build is running', async () => {
    const seed = await mount();
    const base = seed.hook.result.current.dataRef.current!;
    seed.hook.unmount();
    const pinned = { baseHeadRevisionId: 'r0', baseHeadProjectId: 'project-commit', baseHeadTimelineId: TIMELINE,
      baseHeadPublicationId: 'p0' };
    const payload = (file: string) => ({ config: { ...base.config, output: { ...base.config.output, file } },
      registry: base.registry, bundle: null });
    await saveTimelineDraft(TIMELINE, payload('mine.mp4'), 1,
      { ownerId: 'this-tab', draftIdentity: 'this-identity', ...pinned });
    const harness = await mount();
    try {
      await vi.waitFor(() => expect(harness.hook.result.current.recoveryDraft).not.toBeNull());
      // The replacement lands between the read the retry starts from and the commit it
      // ends at: the record it built is no longer the record in the slot.
      const retry = harness.hook.result.current.retryRecoveredDraft();
      await saveTimelineDraft(TIMELINE, payload('theirs-again.mp4'), 1,
        { ownerId: 'other-tab', draftIdentity: 'other-identity', ...pinned });
      await act(async () => { await retry; });
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(harness.send).not.toHaveBeenCalled();
      const draft = await loadTimelineDraft(TIMELINE);
      expect(draft).toMatchObject({ ownerId: 'other-tab' });
      expect(draft?.draft).toMatchObject({ config: { output: { file: 'theirs-again.mp4' } } });
      expect(harness.hook.result.current.recoveryRestoreAllowed).toBe(false);
    } finally { harness.hook.unmount(); }
  });

  it('names a displayed head that carries no acceptance pin, with nothing posted', async () => {
    // The basis is valid and current; the head the editor is showing is the one with no pin.
    const harness = await mount({ waitForOwner: false, displayedHead: { revisionId: 'r0' } });
    try {
      await vi.waitFor(() => expect(harness.hook.result.current.saveBar?.action).toBe('restart'));
      expect(harness.hook.result.current.saveBar).toMatchObject({
        kind: 'refused', headline: BOOTSTRAP_MISSING_PIN_COPY, action: 'restart' });
      expect(harness.hook.result.current.saveBar?.headline).not.toBe(BOOTSTRAP_PUBLICATION_MOVED_COPY);
      expect(harness.hook.result.current.saveStatus).toBe('error');
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(harness.send).not.toHaveBeenCalled();
      expect(await loadTimelineDraft(TIMELINE)).toBeNull();
    } finally { harness.hook.unmount(); }
  });

  it.each(['before', 'after'] as const)('starts no recovery after an edit that lands %s the write that publishes it', async (when) => {
    const harness = await mountOfferedDraft();
    try {
      const { reached, release } = holdRecoveryWrite(when);
      const retry = harness.hook.result.current.retryRecoveredDraft();
      await reached;
      // A newer edit, made after the retry read its draft: it must not be overtaken.
      await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'edited.mp4', fps: 24 } }));
      release();
      await act(async () => { await retry; });
      await act(async () => { await harness.hook.result.current.flushPendingSave().catch(() => {}); });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(harness.hook.result.current.dataRef.current?.config.output.file).toBe('edited.mp4');
      expect(JSON.stringify(harness.sent)).not.toContain('recovered.mp4');
      // The newer draft is the one in the slot: the abandoned recovery never replaced it.
      expect((await loadTimelineDraft(TIMELINE))?.draft).toMatchObject({ config: { output: { file: 'edited.mp4' } } });
    } finally { harness.hook.unmount(); }
  });

  it.each(['before', 'after'] as const)('starts no recovery after a Discard that lands %s the write that publishes it', async (when) => {
    const harness = await mountOfferedDraft({ canonicalReload: true });
    try {
      const { reached, release } = holdRecoveryWrite(when);
      const retry = harness.hook.result.current.retryRecoveredDraft();
      await reached;
      const discarding = harness.hook.result.current.discardRecoveredDraft();
      release();
      await act(async () => { await Promise.all([retry, discarding.catch(() => {})]); });
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(harness.send).not.toHaveBeenCalled();
      // The discarded payload is not adopted back over the reloaded timeline.
      expect(harness.hook.result.current.dataRef.current?.config.output.file).not.toBe('recovered.mp4');
      await vi.waitFor(async () => expect(await loadTimelineDraft(TIMELINE)).toBeNull());
    } finally { harness.hook.unmount(); }
  });

  it.each([
    ['another tab', () => ({ ownerId: 'other-tab', draftIdentity: 'other-identity', outboxOwnerId: 'other-outbox' })],
    ['a newer claim of the same outbox', (outboxOwnerId: string) => ({ ownerId: 'newer-claim', draftIdentity: 'newer-identity', outboxOwnerId })],
  ])('neither overwrites nor sends anything when %s replaces the slot after the retry last read it', async (_name, writer) => {
    const harness = await mountOfferedDraft();
    try {
      const offered = (await loadTimelineDraft(TIMELINE))!;
      const theirs = { ...writer(harness.hook.result.current.localSaveState!.ownerId!),
        baseHeadRevisionId: 'r0', baseHeadProjectId: 'project-commit', baseHeadTimelineId: TIMELINE, baseHeadPublicationId: 'p0' };
      const config = { ...offered.draft.config as TimelineConfig, output: { ...(offered.draft.config as TimelineConfig).output, file: 'theirs.mp4' } };
      // The retry has read, built and checked everything; only its own write is left.
      draftWrites.before = () => saveTimelineDraft(TIMELINE, { ...offered.draft, config }, 1, theirs);
      await act(async () => { await harness.hook.result.current.retryRecoveredDraft(); });
      const kept = await loadTimelineDraft(TIMELINE);
      expect(kept).toMatchObject({ ...theirs, draft: { config: { output: { file: 'theirs.mp4' } } } });
      // Asking again does not adopt it either: sharing the outbox does not make it this view's draft.
      await act(async () => { await harness.hook.result.current.retryRecoveredDraft(); });
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(harness.send).not.toHaveBeenCalled();
      expect(await loadTimelineDraft(TIMELINE)).toEqual(kept);
      expect(harness.hook.result.current.dataRef.current?.config.output.file).toBe(harness.data.config.output.file);
      expect(harness.hook.result.current.recoveryDraft).not.toBeNull();
      expect(harness.hook.result.current.recoveryRestoreAllowed).toBe(false);
    } finally { harness.hook.unmount(); }
  });

  it('names a verified base that carries no acceptance pin, and does not blame a version that moved', async () => {
    // The Runtime's basis has a revision but no acceptance of it: there is no version
    // to author against, and no reload turns that into one.
    const harness = await mount({ waitForOwner: false, basisHead: { revisionId: 'r0' } });
    try {
      await vi.waitFor(() => expect(harness.hook.result.current.saveBar?.action).toBe('restart'));
      expect(harness.hook.result.current.saveBar).toMatchObject({
        kind: 'refused', headline: BOOTSTRAP_MISSING_PIN_COPY, action: 'restart' });
      expect(harness.hook.result.current.saveBar?.headline).not.toBe(RECOVERY_PUBLICATION_MOVED_COPY);
      expect(harness.hook.result.current.saveStatus).toBe('error');
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(harness.send).not.toHaveBeenCalled();
      expect(await loadTimelineDraft(TIMELINE)).toBeNull();
    } finally { harness.hook.unmount(); }
  });

  it('names a timeline that moved on since this editor read it, and offers only the restart that re-reads it', async () => {
    const harness = await mount({ waitForOwner: false, basisHead: { revisionId: 'r1', publicationId: 'p1' } });
    try {
      await vi.waitFor(() => expect(harness.hook.result.current.saveBar?.action).toBe('restart'));
      expect(harness.hook.result.current.saveBar).toMatchObject({
        kind: 'refused', headline: BOOTSTRAP_PUBLICATION_MOVED_COPY, action: 'restart' });
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(harness.send).not.toHaveBeenCalled();
    } finally { harness.hook.unmount(); }
  });

  it('names a verified head the Runtime refused as busy, then starts on the next Try again', async () => {
    const harness = await mount({ waitForOwner: false, failFirstBasis: true,
      basisFailure: new ApiError(409, 'conflict', "rows of 'parent_revision' moved while this request verified them", '',
        { status: 'refused', reason: 'head_busy', base: null, current: null, conflicts: [] }) });
    try {
      await vi.waitFor(() => expect(harness.hook.result.current.saveBar?.action).toBe('restart'));
      expect(harness.hook.result.current.saveBar).toMatchObject({
        kind: 'refused', headline: BOOTSTRAP_HEAD_BUSY_COPY, action: 'restart' });
      expect(harness.hook.result.current.saveBar?.headline).not.toContain('parent_revision');
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(harness.send).not.toHaveBeenCalled();
      // Busy is transient: the same restart action starts the session once the Runtime is free.
      await act(async () => { await harness.hook.result.current.tryAgain(); });
      await vi.waitFor(() => expect(harness.hook.result.current.saveBar).toBeNull());
      expect(harness.hook.result.current.saveStatus).toBe('saved');
    } finally { harness.hook.unmount(); }
  });

  it('does not report an undone edit to a flush whose target does not cover it', async () => {
    const harness = await mount();
    try {
      const original = harness.hook.result.current.dataRef.current!;
      const a = await buildTimelineData({ ...original.config, output: { ...original.config.output, file: 'edit-a.mp4' } },
        original.registry, undefined, 1, undefined, original.head);
      const b = await buildTimelineData({ ...a.config, clips: a.config.clips.map((clip) => ({ ...clip, hold: 7 })) },
        a.registry, undefined, 1, undefined, a.head);
      let earlier!: Promise<number>;
      await act(async () => {
        harness.hook.result.current.commitData(a, { save: true });
        // This barrier targets A only; B is authored after it was requested.
        earlier = harness.hook.result.current.flushPendingSave();
        harness.hook.result.current.commitData(b, { save: true, gestureBasis: refusedBasis(original) });
        await earlier;
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      await act(async () => { await expect(harness.hook.result.current.flushPendingSave()).rejects.toThrow('The timeline changed while you were editing'); });
      await act(async () => { await harness.hook.result.current.flushPendingSave(); });
    } finally { harness.hook.unmount(); }
  });

  it('undoes an unnamed refused edit, and a later ordinary edit still reaches the Runtime', async () => {
    const toastError = vi.spyOn(sonnerToast, 'error');
    const harness = await mount();
    try {
      const original = harness.hook.result.current.dataRef.current!;
      // A new clip whose asset was registered without its Runtime media selection: refused by an edit-specific guard.
      const ghost = await buildTimelineData({ ...original.config, clips: [...original.config.clips,
        { id: 'clip-ghost', at: 2, track: 'V1', clipType: 'hold', hold: 1, asset: 'ghost-asset' }] },
        { ...original.registry, assets: { ...original.registry.assets, 'ghost-asset': { file: 'ghost.png', type: 'image/png' } } },
        undefined, 1, undefined, original.head);
      await act(async () => { harness.hook.result.current.commitData(ghost, { save: true }); });
      await vi.waitFor(() => expect(toastError).toHaveBeenCalled());
      await vi.waitFor(() => expect(harness.hook.result.current.dataRef.current!.config.clips.map((clip) => clip.id)).toEqual(['clip-a']));
      await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'edit-a.mp4' } }));
      // The refusal is reported once to the flush that covers it; the next flush is clean.
      await act(async () => { await harness.hook.result.current.flushPendingSave().catch(() => undefined); });
      await act(async () => { await harness.hook.result.current.flushPendingSave(); });
      const screen = harness.hook.result.current.dataRef.current!;
      expect(screen.config.clips.map((clip) => clip.id)).toEqual(['clip-a']);
      expect(screen.config.output.file).toBe('edit-a.mp4');
      expect(harness.requests.flatMap((request) => request.changes).map((change) => [change.path.join('/'), change.value]))
        .toEqual([['config/output/file', 'edit-a.mp4']]);
      expect(harness.hook.result.current.saveStatus).not.toBe('error');
      expect(String(toastError.mock.calls[0][0])).toMatch(/^Not saved: .*That change was undone; your other edits are kept\.$/s);
      expect(String(toastError.mock.calls[0][0])).not.toMatch(/Draft retained|reload the timeline|not saved.*not saved/is);
    } finally { harness.hook.unmount(); }
  });

  it('leaves no uploading placeholder on screen when a refused drop is undone', async () => {
    const toastError = vi.spyOn(sonnerToast, 'error');
    const harness = await mount();
    try {
      const original = harness.hook.result.current.dataRef.current!;
      const row = original.rows[0];
      const skeleton = { ...original,
        rows: original.rows.map((item) => item.id === row.id
          ? { ...item, actions: [...item.actions, { id: 'uploading-x', start: 5, end: 6, effectId: 'effect-uploading-x' }] } : item),
        meta: { ...original.meta, 'uploading-x': { ...original.meta['clip-a'], track: row.id } } } as TimelineData;
      await act(async () => { harness.hook.result.current.commitData(skeleton, { save: false }); });
      const placed = await buildTimelineData({ ...original.config, clips: original.config.clips.map((clip) => ({ ...clip, hold: 7 })) },
        original.registry, undefined, 1, undefined, original.head);
      const badBasis = { kind: 'trim' as const, clipId: 'clip-a', patch: { hold: 7 },
        config: { ...original.config, output: { ...original.config.output, file: 'someone-else.mp4' } }, registry: original.registry };
      await act(async () => { harness.hook.result.current.commitData(placed, { save: true, gestureBasis: badBasis }); });
      await vi.waitFor(() => expect(toastError).toHaveBeenCalled());
      const screen = harness.hook.result.current.dataRef.current!;
      expect(screen.config.clips[0].hold).toBe(1);
      expect(screen.rows.some((item) => item.actions.some((action) => action.id.startsWith('uploading-')))).toBe(false);
      expect(Object.keys(screen.meta).some((id) => id.startsWith('uploading-'))).toBe(false);
    } finally { harness.hook.unmount(); }
  });

  it('undoes a refused edit made while an earlier edit is being sent, and a later edit still reaches the Runtime', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const harness = await mount({ gate });
    try {
      const original = harness.hook.result.current.dataRef.current!;
      await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'edit-a.mp4' } }));
      let firstFlush: Promise<unknown> | undefined;
      await act(async () => { firstFlush = harness.hook.result.current.flushPendingSave().catch((error: unknown) => error); });
      await vi.waitFor(() => expect(harness.send).toHaveBeenCalledTimes(1));
      expect(harness.hook.result.current.localSaveState?.status).toBe('saving');
      const badBasis = { kind: 'trim' as const, clipId: 'clip-a', patch: { hold: 7 },
        config: { ...original.config, output: { ...original.config.output, file: 'someone-else.mp4' } }, registry: original.registry };
      await author(harness, (config) => ({ ...config, clips: config.clips.map((clip) => ({ ...clip, hold: 7 })) }), badBasis);
      await vi.waitFor(() => expect(harness.hook.result.current.dataRef.current!.config.clips[0].hold).toBe(1));
      release();
      await act(async () => { await firstFlush; });
      await author(harness, (config) => ({ ...config, output: { ...config.output, fps: 24 } }));
      await act(async () => { await harness.hook.result.current.flushPendingSave().catch(() => {}); });
      await act(async () => { await harness.hook.result.current.flushPendingSave().catch(() => {}); });
      const sent = harness.requests.flatMap((request) => request.changes).map((change) => [change.path.join('/'), change.value]);
      expect(sent).toEqual([['config/output/file', 'edit-a.mp4'], ['config/output/fps', 24]]);
      expect(harness.hook.result.current.dataRef.current!.config.clips[0].hold).toBe(1);
      expect(harness.hook.result.current.localSaveState?.status).toBe('saved');
    } finally { harness.hook.unmount(); }
  });
  it('a save session that cannot recover an owner held by another tab still offers Discard, and the next edit saves', async () => {
    // Tab A holds an unsaved, retried save; its owner stays claimed.
    const tabA = await mount({ failSends: true });
    try {
      await author(tabA, (config) => ({ ...config, output: { ...config.output, file: 'held.mp4' } }));
      await vi.waitFor(() => expect(tabA.hook.result.current.localSaveState?.status).toBe('retry'));
      // Tab B lists A's owner, cannot claim it, and used to end with a dead bar and a rejected `ready`.
      const tabB = await mount({ waitForOwner: false, canonicalReload: true });
      try {
        await vi.waitFor(() => expect(tabB.hook.result.current.saveBar?.headline)
          .toBe('This timeline has unsaved changes open in another tab.'));
        await act(async () => { await tabB.hook.result.current.discardUnsaved(); });
        await vi.waitFor(() => expect(tabB.hook.result.current.saveBar).toBeNull());
        expect(tabB.hook.result.current.localSaveState?.status).toBe('saved');
        await author(tabB, (config) => ({ ...config, output: { ...config.output, file: 'after-discard.mp4' } }));
        await act(async () => { await tabB.hook.result.current.flushPendingSave(); });
        expect(tabB.requests.flatMap((request) => request.changes)).toEqual(expect.arrayContaining([
          expect.objectContaining({ path: ['config', 'output', 'file'], value: 'after-discard.mp4' })]));
        expect(tabB.hook.result.current.saveBar).toBeNull();
      } finally { tabB.hook.unmount(); }
    } finally { tabA.hook.unmount(); }
  });

  it('two drops, the second made while the first saves, are both saved, and the bar is clear afterwards', async () => {
    let release1!: () => void;
    const gate1 = new Promise<void>((resolve) => { release1 = resolve; });
    const harness = await mount({ gates: [gate1] });
    try {
      await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'drop-1.mp4' } }));
      await vi.waitFor(() => expect(harness.send).toHaveBeenCalledTimes(1));
      await author(harness, (config) => ({ ...config, output: { ...config.output, fps: 24 } }));
      act(() => release1());
      await vi.waitFor(() => expect(harness.hook.result.current.localSaveState?.status).toBe('saved'));
      await act(async () => { await harness.hook.result.current.flushPendingSave(); });
      await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'drop-3.mp4' } }));
      await act(async () => { await harness.hook.result.current.flushPendingSave(); });
      expect(harness.requests.flatMap((request) => request.changes)).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: ['config', 'output', 'file'], value: 'drop-1.mp4' }),
        expect.objectContaining({ path: ['config', 'output', 'fps'], value: 24 }),
        expect.objectContaining({ path: ['config', 'output', 'file'], value: 'drop-3.mp4' }),
      ]));
      expect(harness.hook.result.current.saveBar).toBeNull();
    } finally { harness.hook.unmount(); }
  });

  describe.each([
    ['an automatic retry', async () => {}],
    ['Try again', async (harness: Harness) => { await act(async () => { await harness.hook.result.current.tryAgain(); }); }],
  ])('a save finished by %s', (_name, finish) => {
    async function expectSettled(harness: Harness) {
      await vi.waitFor(() => expect(harness.hook.result.current.isTimelineSavePending()).toBe(false), { timeout: 4000 });
      await vi.waitFor(async () => expect(await loadTimelineDraft(TIMELINE)).toBeNull());
      // `saveStatus` and the bar are rendered values, and the acknowledgement that
      // settles the refs and the recovery slot above is delivered from a promise (a
      // session retry or a debounced save). Its React update can therefore still be
      // uncommitted here: flush it, or an earlier render is read as the settled one.
      await act(async () => {});
      const save = harness.hook.result.current;
      expect(save).toMatchObject({ saveStatus: 'saved', saveBar: null, recoveryDraft: null, isConflictExhausted: false });
      expect(save.savedSeqRef.current).toBe(save.editSeqRef.current);
    }

    it('acknowledges its edit: the next edit saves on the accepted head, the slot is clear, and a reload offers nothing', async () => {
      const options = { failSends: true };
      const toastError = vi.spyOn(sonnerToast, 'error');
      const harness = await mount(options);
      try {
        await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'retried.mp4' } }));
        await vi.waitFor(() => expect(harness.hook.result.current.localSaveState?.status).toBe('retry'));
        expect(await loadTimelineDraft(TIMELINE)).not.toBeNull();
        options.failSends = false;
        await finish(harness);
        await expectSettled(harness);

        await author(harness, (config) => ({ ...config, output: { ...config.output, fps: 24 } }));
        await act(async () => { await harness.hook.result.current.flushPendingSave(); });
        expect(harness.sent.map((request) => [request.base_revision_id, request.base_publication_id])).toEqual([['r0', 'p0'], ['r1', 'p1']]);
        expect(toastError).not.toHaveBeenCalled();
        await expectSettled(harness);
      } finally { harness.hook.unmount(); }

      const reopened = await mount({ reopen: harness });
      try {
        await new Promise((resolve) => setTimeout(resolve, 50));
        await expectSettled(reopened);
        expect(reopened.hook.result.current.dataRef.current?.config.output).toMatchObject({ file: 'retried.mp4', fps: 24 });
        expect(reopened.send).not.toHaveBeenCalled();
      } finally { reopened.hook.unmount(); }
    });

    it('moves the next edit onto the accepted head when the save was recovered after a reload', async () => {
      const crashed = await mount({ failSends: true });
      await author(crashed, (config) => ({ ...config, output: { ...config.output, file: 'recovered.mp4' } }));
      await vi.waitFor(() => expect(crashed.hook.result.current.localSaveState?.status).toBe('retry'));
      crashed.hook.unmount();

      const options = { failSends: true };
      const harness = await mount(options);
      try {
        await vi.waitFor(() => expect(harness.hook.result.current).toMatchObject({ timelineEditingReady: true, localSaveState: { status: 'retry' } }));
        options.failSends = false;
        await finish(harness);
        await vi.waitFor(() => expect(harness.hook.result.current).toMatchObject({ localSaveState: { status: 'saved' }, recoveryDraft: null }), { timeout: 4000 });
        await author(harness, (config) => ({ ...config, output: { ...config.output, fps: 24 } }));
        await act(async () => { await harness.hook.result.current.flushPendingSave(); });
        expect(harness.sent.map((request) => request.base_revision_id)).toEqual(['r0', 'r1']);
        await expectSettled(harness);
      } finally { harness.hook.unmount(); }
    });

    it('acknowledges only what it covers while a newer edit waits, and that edit then settles too', async () => {
      const options = { failSends: true };
      const harness = await mount(options);
      try {
        await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'first.mp4' } }));
        await vi.waitFor(() => expect(harness.hook.result.current.localSaveState?.status).toBe('retry'));
        await author(harness, (config) => ({ ...config, output: { ...config.output, fps: 24 } }));
        options.failSends = false;
        await finish(harness);
        await expectSettled(harness);
        expect(harness.requests.flatMap((request) => request.changes).map((change) => change.value)).toEqual(['first.mp4', 24]);
      } finally { harness.hook.unmount(); }
    });
  });

  it('clears the draft of a conflicted save that Keep finished, so a reload does not offer it again', async () => {
    const harness = await mount({ rejectFirstSend: true, canonicalReload: true });
    try {
      await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'kept.mp4' } }));
      await vi.waitFor(() => expect(harness.hook.result.current.localSaveState?.status).toBe('conflict'));
      expect(await loadTimelineDraft(TIMELINE)).not.toBeNull();
      await act(async () => { await harness.hook.result.current.tryAgain(); });
      await vi.waitFor(async () => expect(await loadTimelineDraft(TIMELINE)).toBeNull());
      expect(harness.requests.map((request) => request.changes[0].value)).toEqual(['kept.mp4', 'kept.mp4']);
      // The status this reads is rendered state, set from the acknowledgement above.
      await act(async () => {});
      expect(harness.hook.result.current).toMatchObject({ saveStatus: 'saved', saveBar: null, isConflictExhausted: false });
      expect(harness.hook.result.current.isTimelineSavePending()).toBe(false);
    } finally { harness.hook.unmount(); }
  });

  /** Everything about the timeline is saved, and neither this editor nor the next one has anything to offer. */
  async function expectNothingLeft(harness: Harness, output: Record<string, unknown>) {
    await vi.waitFor(async () => expect(await loadTimelineDraft(TIMELINE)).toBeNull());
    await vi.waitFor(() => expect(harness.hook.result.current.isTimelineSavePending()).toBe(false));
    // As in `expectSettled`: the status and bar are rendered values whose commit follows the promise that set them.
    await act(async () => {});
    expect(harness.hook.result.current).toMatchObject({ saveStatus: 'saved', saveBar: null, recoveryDraft: null, isConflictExhausted: false });
    expect(harness.hook.result.current.dataRef.current?.config.output).toMatchObject(output);
    harness.hook.unmount();
    const reopened = await mount({ reopen: harness });
    try {
      await vi.waitFor(() => expect(reopened.hook.result.current.isTimelineSavePending()).toBe(false));
      await act(async () => {});
      expect(reopened.hook.result.current).toMatchObject({ saveStatus: 'saved', saveBar: null, recoveryDraft: null });
      expect(reopened.hook.result.current.dataRef.current?.config.output).toMatchObject(output);
      expect(reopened.send).not.toHaveBeenCalled();
    } finally { reopened.hook.unmount(); }
  }

  describe('Keep after a conflict that an edit was waiting behind', () => {
    async function conflictWithEditWaiting(edit: (harness: Harness) => Promise<void>) {
      let reject!: () => void;
      const gate = new Promise<void>((resolve) => { reject = resolve; });
      const harness = await mount({ rejectFirstSend: true, canonicalReload: true, gates: [gate] });
      await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'a.mp4' } }));
      await vi.waitFor(() => expect(harness.send).toHaveBeenCalledTimes(1));
      await edit(harness);
      await act(async () => { reject(); });
      await vi.waitFor(() => expect(harness.hook.result.current).toMatchObject({ localSaveState: { status: 'conflict' }, isConflictExhausted: true }));
      return harness;
    }
    const keep = (harness: Harness) => act(async () => { await harness.hook.result.current.tryAgain(); });
    const editB = (harness: Harness) => author(harness, (config) => ({ ...config, output: { ...config.output, fps: 24 } }));

    it('acknowledges the waiting edit too: both landed, the slot is empty, and a reload offers nothing', async () => {
      const harness = await conflictWithEditWaiting(editB);
      try {
        const { editSeqRef, savedSeqRef } = harness.hook.result.current;
        expect([savedSeqRef.current, editSeqRef.current]).toEqual([0, 2]);
        await keep(harness);
        expect(harness.requests.flatMap((request) => request.changes).map((change) => change.value)).toEqual(['a.mp4', 'a.mp4', 24]);
        expect([savedSeqRef.current, editSeqRef.current]).toEqual([2, 2]);
        await expectNothingLeft(harness, { file: 'a.mp4', fps: 24 });
      } finally { harness.hook.unmount(); }
    });

    it('acknowledges the state a refused waiting edit was undone to', async () => {
      const harness = await conflictWithEditWaiting(async (editor) => {
        const original = editor.data;
        await author(editor, (config) => ({ ...config, clips: config.clips.map((clip) => ({ ...clip, hold: 7 })) }), refusedBasis(original));
        await vi.waitFor(() => expect(editor.hook.result.current.dataRef.current?.config.clips[0].hold).toBe(1));
      });
      try {
        await keep(harness);
        expect(harness.requests.flatMap((request) => request.changes).map((change) => change.value)).toEqual(['a.mp4', 'a.mp4']);
        await expectNothingLeft(harness, { file: 'a.mp4' });
      } finally { harness.hook.unmount(); }
    });

    it('never acknowledges an edit the outbox did not keep: its draft stays and is offered again', async () => {
      const harness = await conflictWithEditWaiting(editB);
      try {
        // Declined while the conflict is open, so only the draft holds it.
        await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'not-captured.mp4' } }));
        await vi.waitFor(async () => expect(JSON.stringify(await loadTimelineDraft(TIMELINE))).toContain('not-captured.mp4'));
        const { savedSeqRef } = harness.hook.result.current;
        const kept = await loadTimelineDraft(TIMELINE);
        await keep(harness);
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(savedSeqRef.current).toBe(2);
        expect(await loadTimelineDraft(TIMELINE)).toEqual(kept);
      } finally { harness.hook.unmount(); }
      const reopened = await mount({ reopen: harness });
      try { await vi.waitFor(() => expect(reopened.hook.result.current.recoveryDraft).not.toBeNull()); }
      finally { reopened.hook.unmount(); }
    });
  });

  describe('a save recovered after a crash, with no further edit', () => {
    /** Leave an unconfirmed edit behind in both browser stores, after one that was accepted. */
    async function crash(mountOptions: Parameters<typeof mount>[0] = {}) {
      const options = { failSends: false, ...mountOptions };
      const harness = await mount(options);
      await author(harness, (config) => ({ ...config, output: { ...config.output, fps: 24 } }));
      await act(async () => { await harness.hook.result.current.flushPendingSave(); });
      options.failSends = true;
      await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'crashed.mp4' },
        clips: [...config.clips, { id: 'clip-0', at: 3, track: 'V1', clipType: 'hold', hold: 1 }] }));
      await vi.waitFor(() => expect(harness.hook.result.current.localSaveState?.status).toBe('retry'));
      const draft = (await loadTimelineDraft(TIMELINE))!;
      expect(draft.outboxOwnerId).toBe(harness.hook.result.current.localSaveState?.ownerId);
      harness.hook.unmount();
      return { harness, draft };
    }
    const accepted = { file: 'crashed.mp4', fps: 24 };
    const settled = (harness: Harness) => vi.waitFor(() => expect(harness.hook.result.current)
      .toMatchObject({ localSaveState: { status: 'saved' }, recoveryDraft: null, timelineEditingReady: true }), { timeout: 4000 });

    it.each([
      ['as the editor opens', false, async () => {}],
      ['by an automatic retry', true, async () => {}],
      ['by Try again', true, async (harness: Harness) => { await act(async () => { await harness.hook.result.current.tryAgain(); }); }],
    ])('deletes its draft when it is accepted %s, and the next reload offers nothing', async (_name, failSends, finish) => {
      const crashed = await crash();
      const options = { failSends, reopen: crashed.harness };
      const harness = await mount(options);
      try {
        if (failSends) {
          await vi.waitFor(() => expect(harness.hook.result.current).toMatchObject({ timelineEditingReady: true, localSaveState: { status: 'retry' } }));
          expect(await loadTimelineDraft(TIMELINE)).toEqual(crashed.draft);
          options.failSends = false;
        }
        await finish(harness);
        await settled(harness);
        expect(harness.requests).toHaveLength(1);
        await expectNothingLeft(harness, accepted);
      } finally { harness.hook.unmount(); }
    });

    it.each([
      ['an edit of the same outbox that it never kept', async (draft: TimelineDraftRecord) => {
        const config = draft.draft.config as TimelineConfig;
        await replaceTimelineDraftIfUnchanged(draft, { ...draft,
          draft: { ...draft.draft, config: { ...config, output: { ...config.output, file: 'never-captured.mp4' } } } });
      }],
      ['the same content written by another tab', async (draft: TimelineDraftRecord) => {
        await replaceTimelineDraftIfUnchanged(draft, { ...draft, ownerId: 'other-tab', outboxOwnerId: 'other-outbox' });
      }],
    ])('keeps a draft that is %s', async (_name, replace) => {
      const crashed = await crash();
      await replace(crashed.draft);
      const kept = await loadTimelineDraft(TIMELINE);
      expect(kept).not.toEqual(crashed.draft);
      const harness = await mount({ reopen: crashed.harness });
      try {
        await settled(harness);
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(harness.requests).toHaveLength(1);
        expect(await loadTimelineDraft(TIMELINE)).toEqual(kept);
      } finally { harness.hook.unmount(); }
      const reopened = await mount({ reopen: harness });
      try { await vi.waitFor(() => expect(reopened.hook.result.current.recoveryDraft).not.toBeNull()); }
      finally { reopened.hook.unmount(); }
    });

    it('keeps a draft whose bundle carries forward-compatible metadata the saved document never had', async () => {
      const storedBundle: TimelineBundleEnvelope = { schema_version: 1, itemsBySchemaRef: {} };
      const crashed = await crash({ storedBundle });
      // One outbox, one set of items and one set of transcripts: only a field a newer writer added to the
      // bundle separates this draft from the document the outbox kept, and it is not this save's to drop.
      const bundle: ForwardCompatibleBundle = { ...storedBundle, writerNote: 'newer-writer' };
      await replaceTimelineDraftIfUnchanged(crashed.draft, { ...crashed.draft,
        draft: { ...crashed.draft.draft, bundle } });
      const kept = (await loadTimelineDraft(TIMELINE))!;
      expect(kept.draft.bundle).toEqual(bundle);
      const harness = await mount({ reopen: crashed.harness, storedBundle });
      try {
        await vi.waitFor(() => expect(harness.hook.result.current)
          .toMatchObject({ localSaveState: { status: 'saved' }, timelineEditingReady: true }), { timeout: 4000 });
        await vi.waitFor(async () => expect(await loadTimelineDraft(TIMELINE)).toEqual(kept));
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(harness.requests).toHaveLength(1);
      } finally { harness.hook.unmount(); }
      const reopened = await mount({ reopen: harness });
      try { await vi.waitFor(() => expect(reopened.hook.result.current.recoveryDraft).not.toBeNull()); }
      finally { reopened.hook.unmount(); }
    });

    it('keeps a draft another tab writes after this one was read and before it is deleted', async () => {
      const crashed = await crash();
      // Even its owners are the same: only the stored record itself tells the two apart.
      const theirs = { ...crashed.draft, updatedAt: '2030-01-01T00:00:00.000Z' };
      const replaced = vi.fn();
      draftWrites.before = async () => { replaced(await replaceTimelineDraftIfUnchanged(crashed.draft, theirs)); };
      const harness = await mount({ reopen: crashed.harness });
      try {
        await settled(harness);
        await vi.waitFor(() => expect(replaced).toHaveBeenCalledWith(true));
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(await loadTimelineDraft(TIMELINE)).toEqual(theirs);
      } finally { harness.hook.unmount(); }
    });
  });

  it.each([
    ['commits an edit of its own before it', 'beforeCommit', (harness: Harness, other: TimelineData) =>
      harness.hook.result.current.commitData(other, { save: true, skipHistory: true })],
    ['schedules another save under its sequence', 'localCommit', (harness: Harness, other: TimelineData) =>
      harness.hook.result.current.eventBus.emit('scheduleSave', other)],
  ] as const)('gives a published recovery only to its own edit when a listener %s', async (_name, event, reenter) => {
    const harness = await mountOfferedDraft();
    try {
      const current = harness.data;
      const other = await buildTimelineData({ ...current.config, output: { ...current.config.output, fps: 24 } },
        current.registry, undefined, 1, undefined, current.head);
      const off = harness.hook.result.current.eventBus.on(event, () => { off(); reenter(harness, other); });
      await act(async () => { await harness.hook.result.current.retryRecoveredDraft(); });
      await act(async () => { await harness.hook.result.current.flushPendingSave(); });
      // The listener's edit was captured as itself, not as the recovered draft, which then replaced it.
      expect(harness.requests[0].changes.map((change) => [change.path.join('/'), change.value])).toEqual([['config/output/fps', 24]]);
      expect(harness.server().document.parent_revision.payload.config).toMatchObject({
        output: { file: 'recovered.mp4', fps: current.config.output.fps } });
      await vi.waitFor(async () => expect(await loadTimelineDraft(TIMELINE)).toBeNull());
      expect(harness.hook.result.current.recoveryDraft).toBeNull();
    } finally { harness.hook.unmount(); }
  });

  const outputOf = (harness: Harness) => harness.hook.result.current.dataRef.current!.config.output as Record<string, unknown>;

  it('an edit made while a later save is sending is kept and saved, and the screen never loses an edit', async () => {
    let release1!: () => void;
    let release2!: () => void;
    const gate1 = new Promise<void>((resolve) => { release1 = resolve; });
    const gate2 = new Promise<void>((resolve) => { release2 = resolve; });
    const harness = await mount({ gates: [gate1, gate2] });
    const toastError = vi.spyOn(sonnerToast, 'error');
    try {
      await author(harness, (config) => ({ ...config, output: { ...config.output, file: 'drop-1.mp4' } }));
      await vi.waitFor(() => expect(harness.send).toHaveBeenCalledTimes(1));
      await author(harness, (config) => ({ ...config, output: { ...config.output, fps: 24 } }));
      act(() => release1());
      // Save 1 is accepted while save 2 is queued, then sends: the screen still shows both edits.
      await vi.waitFor(() => expect(harness.send).toHaveBeenCalledTimes(2));
      expect(outputOf(harness)).toMatchObject({ file: 'drop-1.mp4', fps: 24 });
      await author(harness, (config) => ({ ...config, output: { ...config.output, width: 640 } }));
      expect(outputOf(harness)).toMatchObject({ file: 'drop-1.mp4', fps: 24, width: 640 });
      expect(harness.hook.result.current.saveBar).toBeNull();
      act(() => release2());
      await vi.waitFor(() => expect(harness.send).toHaveBeenCalledTimes(3));
      await vi.waitFor(() => expect(harness.hook.result.current.localSaveState?.status).toBe('saved'));
      await act(async () => { await harness.hook.result.current.flushPendingSave(); });
      const changes = harness.requests.flatMap((request) => request.changes);
      expect(changes.map((change) => `${change.path.join('/')}=${String(change.value)}`)).toEqual(expect.arrayContaining([
        'config/output/file=drop-1.mp4', 'config/output/fps=24', 'config/output/width=640']));
      expect(harness.hook.result.current.saveBar).toBeNull();
      expect(toastError).not.toHaveBeenCalled();
      // After the drain the screen is the server's head, with all three edits in it.
      expect(outputOf(harness)).toMatchObject({ file: 'drop-1.mp4', fps: 24, width: 640 });
      expect(harness.hook.result.current.dataRef.current?.head?.headRevisionId).toBe('r3');
    } finally { harness.hook.unmount(); }
  });

  it('a burst of ten quick edits across two accepts is saved in order, with nothing undone', async () => {
    let release1!: () => void;
    let release2!: () => void;
    const gate1 = new Promise<void>((resolve) => { release1 = resolve; });
    const gate2 = new Promise<void>((resolve) => { release2 = resolve; });
    const harness = await mount({ gates: [gate1, gate2] });
    const toastError = vi.spyOn(sonnerToast, 'error');
    const edit = (value: number) => author(harness, (config) => ({ ...config, output: { ...config.output, fps: value } }));
    try {
      await edit(21);
      await vi.waitFor(() => expect(harness.send).toHaveBeenCalledTimes(1));
      for (const value of [22, 23, 24, 25]) await edit(value);
      act(() => release1());
      await vi.waitFor(() => expect(harness.send).toHaveBeenCalledTimes(2));
      expect(outputOf(harness).fps).toBe(25);
      for (const value of [26, 27, 28]) await edit(value);
      act(() => release2());
      await vi.waitFor(() => expect(harness.send.mock.calls.length).toBeGreaterThanOrEqual(3));
      for (const value of [29, 30]) await edit(value);
      expect(outputOf(harness).fps).toBe(30);
      await vi.waitFor(() => expect(harness.hook.result.current.localSaveState?.status).toBe('saved'));
      await act(async () => { await harness.hook.result.current.flushPendingSave(); });
      const fps = harness.requests.flatMap((request) => request.changes)
        .filter((change) => change.path.join('/') === 'config/output/fps').map((change) => change.value);
      expect(fps).toEqual([21, 22, 23, 24, 25, 26, 27, 28, 29, 30]);
      expect(harness.hook.result.current.saveBar).toBeNull();
      expect(toastError).not.toHaveBeenCalled();
      expect(outputOf(harness).fps).toBe(30);
      expect(harness.hook.result.current.dataRef.current?.head?.headRevisionId).toBe('r10');
    } finally { harness.hook.unmount(); }
  });

  describe('the save watchdog measures time without progress', () => {
    afterEach(() => { vi.useRealTimers(); });
    const deferredGate = () => { let open!: () => void; const gate = new Promise<void>((resolve) => { open = resolve; }); return { gate, open }; };
    const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

    it('does not show "not confirmed" for twelve edits accepted three seconds apart (36 s in all)', async () => {
      const gates = Array.from({ length: 12 }, deferredGate);
      const harness = await mount({ gates: gates.map((entry) => entry.gate) });
      vi.useFakeTimers();
      try {
        for (let value = 21; value <= 32; value += 1) {
          await author(harness, (config) => ({ ...config, output: { ...config.output, fps: value } }));
        }
        await tick(500);
        for (const entry of gates) {
          await tick(3000);
          expect(harness.hook.result.current.watchdogTripped).toBe(false);
          await act(async () => { entry.open(); await vi.advanceTimersByTimeAsync(0); });
        }
        await tick(100);
        expect(harness.send.mock.calls.length).toBe(12);
        expect(harness.hook.result.current.watchdogTripped).toBe(false);
        expect(harness.hook.result.current.saveBar).toBeNull();
      } finally { harness.hook.unmount(); }
    });

    it('still shows it when a save is not accepted for longer than the grace period', async () => {
      const stuck = deferredGate();
      const harness = await mount({ gates: [stuck.gate] });
      vi.useFakeTimers();
      try {
        await author(harness, (config) => ({ ...config, output: { ...config.output, fps: 21 } }));
        await tick(500);
        await tick(30_000);
        expect(harness.hook.result.current.watchdogTripped).toBe(false);
        await tick(120_000 - 30_000 - 500 + 1);
        expect(harness.hook.result.current.watchdogTripped).toBe(true);
        expect(harness.hook.result.current.saveBar).toMatchObject({ kind: 'waiting', action: 'watchdog' });
        stuck.open();
      } finally { harness.hook.unmount(); }
    });
  });

  it('says plainly that a recovered draft whose base no longer exists cannot be re-applied, offers only Discard, and Discard clears it', async () => {
    const seed = await mount();
    const base = seed.hook.result.current.dataRef.current!;
    seed.hook.unmount();
    await saveTimelineDraft(TIMELINE, { config: { ...base.config, output: { ...base.config.output, file: 'recovered.mp4' } },
      registry: base.registry, bundle: null }, 1, { ownerId: 'old-owner', draftIdentity: 'old-identity',
      baseHeadRevisionId: 'gone-revision', baseHeadProjectId: 'project-commit', baseHeadTimelineId: TIMELINE });
    const harness = await mount({ canonicalReload: true });
    try {
      await vi.waitFor(() => expect(harness.hook.result.current.saveBar).not.toBeNull());
      expect(harness.hook.result.current.saveBar).toMatchObject({ kind: 'refused', action: 'none',
        headline: 'These changes were made on a version that no longer exists.' });
      // Nothing is sent, and nothing re-applies the draft behind the person's back.
      await act(async () => { await harness.hook.result.current.tryAgain(); });
      expect(harness.send).not.toHaveBeenCalled();
      expect(harness.hook.result.current.saveStatus).not.toBe('error');
      await act(async () => { await harness.hook.result.current.discardUnsaved(); });
      await vi.waitFor(() => expect(harness.hook.result.current.saveBar).toBeNull());
      expect(await loadTimelineDraft(TIMELINE)).toBeNull();
    } finally { harness.hook.unmount(); }
  });

});
