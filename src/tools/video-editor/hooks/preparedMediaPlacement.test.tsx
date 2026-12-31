// @vitest-environment jsdom
import React, { useEffect } from 'react';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type * as ReactQueryModule from '@tanstack/react-query';
import { createFakeIndexedDB } from 'fake-indexeddb';
import { acceptedCommit, fixtureDigest } from '@/integrations/runtime/__tests__/timelineCommitFixture.ts';
import type { CommitRequest, MediaSelection, MediaSelectionQuery, VerifiedMedia } from '@/integrations/runtime/timeline-commit-types.ts';
import { ApiError } from '@/integrations/runtime/generated.ts';
import type {
  PanelMediaImportResult,
  PanelMediaPlacementRequest,
  PanelMediaPlacementResult,
  PanelRenderProps,
  PanelVideoAdapter,
} from '@astrid/editor-sdk';
import {
  VideoEditorRuntimeProvider,
  type VideoEditorRuntimeContextValue,
} from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import { createInteractionState } from '@/tools/video-editor/lib/interaction-state.ts';
import { createDefaultTimelineConfig } from '@/tools/video-editor/lib/defaults.ts';
import { splitClipAtPlayhead } from '@/tools/video-editor/lib/editor-utils.ts';
import { serializeForDisk } from '@/tools/video-editor/lib/serialize.ts';
import { buildTimelineData } from '@/tools/video-editor/lib/timeline-data.ts';
import { canonicalJsonStringify } from '@/tools/video-editor/data/typed/timelineBundle.ts';
import type { AssetRegistry, TimelineConfig } from '@/tools/video-editor/types/index.ts';
import { createCommitOutbox, toOutboxJson } from '../commands/commitOutbox.ts';
import { createLocalSaveSession } from '../commands/localSaveSession.ts';
import type { TimelineCommandBasis, TimelineCommitResult } from '../data/DataProvider.ts';
import { TimelineEventBus } from './useTimelineEventBus.ts';
import { useTimelineCommit, type UseTimelineCommitResult } from './useTimelineCommit.ts';
import { useTimelineHistory } from './useTimelineHistory.ts';
import { createTimelineLocalSaveHandoff } from './timelineLocalSaveHandoff.ts';
import { VideoEditorAssetPanelSurface } from '../components/PropertiesPanel/VideoEditorAssetPanelSurface.tsx';

const PROJECT = 'project-recorder';
const OTHER_PROJECT = 'project-other';
const VIDEO_OBJECT = `sha256:${'1'.repeat(64)}`;
const OTHER_OBJECT = `sha256:${'2'.repeat(64)}`;
const CATALOG_DIGEST = `sha256:${'3'.repeat(64)}`;
/** What the Recorder pack writes: its own namespace, plain JSON, nothing else. */
const TAKE_APP = { recorder: { take_id: 'take-7', mark_id: 'mark-2' } };
const VIDEO = { mediaId: 'asset-video', generationId: 'generation-video', variantId: 'variant-video' };
const WAV = { mediaId: 'asset-wav', generationId: 'generation-wav', variantId: 'variant-wav' };

interface Take {
  readonly media_type: string;
  readonly duration_seconds?: number;
  readonly object_id?: string;
  readonly width?: number;
  readonly height?: number;
  /** What the project answers the verification with, when it is no longer the stored selection. */
  readonly verified_object_id?: string;
}

/** A project's media, read the way the Runtime provider reads it. */
interface ProjectMediaReader {
  getProjectMediaSelection: Mock<(project: string, query: MediaSelectionQuery) => Promise<MediaSelection>>;
  getProjectVerifiedMedia: Mock<(project: string, selection: MediaSelection) => Promise<VerifiedMedia>>;
}

const state = vi.hoisted(() => ({
  store: null as unknown,
  runtime: null as unknown,
  captured: [] as PanelRenderProps['video'][],
}));

vi.mock('../components/PropertiesPanel/AssetPanel.tsx', () => ({ default: () => null }));
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactQueryModule>()),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx')>()),
  useOptionalVideoEditorRuntime: () => state.runtime,
}));
vi.mock('@/tools/video-editor/hooks/timelineStore.ts', () => ({
  useTimelineEditorData: () => ({ data: null, preferences: {} }),
  useTimelineStoreApiSafe: () => state.store,
  useTimelineEditorOps: () => ({}),
}));
vi.mock('@/tools/video-editor/runtime/useVideoEditorRenderContext.ts', () => {
  const panel = {
    id: 'probe',
    extensionId: 'com.test.panel',
    placement: 'asset-panel',
    render: (props: PanelRenderProps) => {
      state.captured.push(props.video);
      return null;
    },
  };
  return { useVideoEditorPanelRegistry: () => ({ panels: [panel] }), useVideoEditorAssetPanels: () => [panel] };
});

/** The stored media a panel named, as the ids its import returned. */
function keyOf(media: PanelMediaImportResult): string {
  return `${media.mediaId}|${media.generationId}|${media.variantId}`;
}

function mediaProvider(takes: Readonly<Record<string, Take>>): ProjectMediaReader {
  const getProjectMediaSelection = vi.fn(async (_project: string, query: MediaSelectionQuery): Promise<MediaSelection> => {
    const take = takes[keyOf({ mediaId: query.asset, generationId: query.generation_id, variantId: query.variant_id })];
    if (!take) throw new ApiError(404, 'not_found', 'the project stores no such media');
    return { asset: query.asset, generation_id: query.generation_id, variant_id: query.variant_id,
      object_id: take.object_id ?? VIDEO_OBJECT, catalog_digest: CATALOG_DIGEST };
  });
  const getProjectVerifiedMedia = vi.fn(async (_project: string, selection: MediaSelection): Promise<VerifiedMedia> => {
    const take = takes[keyOf({ mediaId: selection.asset, generationId: selection.generation_id, variantId: selection.variant_id })];
    if (!take) throw new ApiError(404, 'not_found', 'the project stores no such media');
    return {
      selection: take.verified_object_id ? { ...selection, object_id: take.verified_object_id } : selection,
      media_type: take.media_type,
      size: 4096,
      ...(take.duration_seconds === undefined ? {} : { duration_seconds: take.duration_seconds }),
      ...(take.width === undefined ? {} : { width: take.width, height: take.height }),
    };
  });
  return { getProjectMediaSelection, getProjectVerifiedMedia };
}

function defaultProvider(): ProjectMediaReader {
  return mediaProvider({
    [keyOf(VIDEO)]: { media_type: 'video/webm', duration_seconds: 4, width: 640, height: 360 },
    [keyOf(WAV)]: { media_type: 'audio/wav', duration_seconds: 3.5 },
  });
}

function configWith(tracks: TimelineConfig['tracks']): TimelineConfig {
  const config = createDefaultTimelineConfig();
  config.tracks = tracks;
  config.clips = [];
  return config;
}

const VISUAL_ONLY: TimelineConfig['tracks'] = [{ id: 'V1', kind: 'visual', label: 'V1' }];

/** The saved document behind a timeline, as the project holds it. */
function sourceOf(basis: TimelineCommandBasis) {
  return {
    head: { projectId: PROJECT, timelineId: 'timeline-recorder',
      headRevisionId: basis.head.revisionId, headPublicationId: basis.head.publicationId },
    config: basis.canonicalDocument.parent_revision.payload.config as TimelineConfig,
    registry: basis.canonicalDocument.parent_revision.payload.registry as AssetRegistry,
  };
}

/**
 * The project's own durable save, modelled the way the mounted drop test models it: the
 * fixture backend applies the transmitted commands, and never copies the editor's document.
 */
async function mountDurableSave(data: Awaited<ReturnType<typeof buildTimelineData>>) {
  const scope = { realmId: 'realm', actorId: 'actor', projectId: PROJECT, timelineId: 'timeline-recorder' };
  const seed = acceptedCommit({ revision_id: 'r0', publication_id: 'p0' }, { revision_id: 'r0', publication_id: 'p0' },
    { projectId: PROJECT, timelineId: 'timeline-recorder' });
  // The saved document is what the editor serializes for disk, not a live editor object.
  const saved = JSON.parse(JSON.stringify({ config: data.config, registry: data.registry })) as {
    config: TimelineConfig;
    registry: AssetRegistry;
  };
  const seedPayload = seed.data.canonical_document.parent_revision.payload as Record<string, unknown>;
  seedPayload.config = saved.config;
  seedPayload.clips = structuredClone(saved.config.clips);
  seedPayload.registry = saved.registry;
  seedPayload.occurrences = [];
  seed.data.canonical_document.parent_revision.content_digest = fixtureDigest(seed.data.canonical_document.parent_revision.payload);
  const initial: TimelineCommandBasis = {
    head: { revisionId: 'r0', publicationId: 'p0' },
    canonicalDocument: seed.data.canonical_document,
  };
  let durable = structuredClone(initial);
  const outboxes = createCommitOutbox({ indexedDB: createFakeIndexedDB(), exclusiveLock: async (_key, work) => work() });
  const send = vi.fn(async (request: CommitRequest, key: string): Promise<TimelineCommitResult> => {
    const next = structuredClone(durable.canonicalDocument);
    const payload = next.parent_revision.payload as Record<string, unknown>;
    const nextConfig = payload.config as TimelineConfig;
    for (const command of request.commands) {
      const args = command.args as { row?: unknown };
      if (command.op === 'track.create') nextConfig.tracks.push(structuredClone(args.row) as TimelineConfig['tracks'][number]);
      else if (command.op === 'clip.add-media') nextConfig.clips.push(structuredClone(args.row) as TimelineConfig['clips'][number]);
    }
    payload.clips = structuredClone(nextConfig.clips);
    (payload.registry as AssetRegistry).assets[WAV.mediaId] = {
      media_id: VIDEO_OBJECT, type: 'audio/wav', duration: 3.5,
      generationId: WAV.generationId, variantId: WAV.variantId,
    } as AssetRegistry['assets'][string];
    next.parent_revision.revision_id = 'r1';
    next.parent_revision.content_digest = fixtureDigest(payload);
    const response = acceptedCommit({ revision_id: 'r1', publication_id: 'p1' },
      { revision_id: 'r0', publication_id: 'p0' }, { commands: request.commands });
    response.data.canonical_document = next;
    response.data.document_digest = fixtureDigest(next);
    response.receipt.idempotency_key = key;
    response.receipt.result = response.data;
    durable = { head: { revisionId: 'r1', publicationId: 'p1' }, canonicalDocument: next };
    return { response, accepted: durable.head, canonicalDocument: next, graph: {}, receipt: response.receipt };
  });
  const session = await createLocalSaveSession({ scope, initial, document: toOutboxJson(initial.canonicalDocument), outboxes, send,
    loadLatest: async () => structuredClone(durable), changed: () => {},
    prepareDisplay: async basis => ({ document: toOutboxJson(basis.canonicalDocument), adopt() {} }) });
  const handoff = createTimelineLocalSaveHandoff({ initial, session,
    source: { config: saved.config, registry: saved.registry, head: data.head },
    adopted: basis => ({ source: sourceOf(basis), receipt: { configVersion: 2, head: sourceOf(basis).head } }) });
  disposers.push(() => session.dispose());
  return { handoff, send, durable: () => durable };
}

/** The editor's own timeline: the real commit funnel, real history, real rows. */
async function mountEditor(
  config: TimelineConfig,
  registry: AssetRegistry,
  provider: ProjectMediaReader,
  options: { durable?: boolean; readOnly?: boolean } = {},
) {
  const readOnly = { allowed: false as const, reason: 'timeline_read_only' as const };
  const data = await buildTimelineData(config, registry, undefined, 1, undefined, {
    projectId: PROJECT, timelineId: 'timeline-recorder', headRevisionId: 'r0', headPublicationId: 'p0',
  });
  const eventBus = new TimelineEventBus();
  const interactionStateRef = { current: createInteractionState() };
  const save = options.durable ? await mountDurableSave(data) : undefined;
  const captures: Array<Promise<void>> = [];
  if (save) {
    disposers.push(eventBus.on('scheduleSave', (next, commitOptions) => {
      captures.push(save.handoff.capture({ config: next.config, registry: next.registry, head: next.head },
        commitOptions?.gestureBasis));
    }));
  }
  const runtime = {
    provider,
    toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() },
    telemetry: { warn: vi.fn() },
    userId: 'user-1',
    timelineId: 'timeline-recorder',
    timelineName: 'Recorder timeline',
    project: { projectId: PROJECT },
  } as unknown as VideoEditorRuntimeContextValue;
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <VideoEditorRuntimeProvider value={runtime}>{children}</VideoEditorRuntimeProvider>
  );
  const hook = renderHook(() => {
    const commit = useTimelineCommit({ initialData: data, eventBus, lastSavedSignatureRef: { current: data.stableSignature },
      ...(options.readOnly ? { editability: { checkTimeline: () => readOnly, check: () => readOnly } } : {}) });
    const history = useTimelineHistory({
      dataRef: commit.dataRef,
      commitData: commit.commitData,
      interactionStateRef,
      pendingOpsRef: commit.pendingOpsRef,
    });
    useEffect(() => eventBus.on('beforeCommit', history.onBeforeCommit), [eventBus, history.onBeforeCommit]);
    return { commit, history };
  }, { wrapper });
  return { data, eventBus, captures, save, ...hook.result.current };
}

/** The panel adapter, on a store that reads that live timeline and playhead. */
function mountPanelAdapter(
  commit: UseTimelineCommitResult,
  options: { playhead?: number; timeline?: boolean; projectId?: string; applyEdit?: UseTimelineCommitResult['applyEdit'] } = {},
) {
  const playhead = options.playhead ?? 0;
  state.runtime = { timelineViewStore: {}, provider: currentProvider, project: { projectId: options.projectId ?? PROJECT } };
  state.store = {
    getState: () => ({
      ops: { applyEdit: options.applyEdit ?? commit.applyEdit, onClickTimeArea: vi.fn(), selectClips: vi.fn() },
      playback: { currentTime: playhead },
      data: {
        data: options.timeline === false ? null : commit.dataRef.current,
        dataRef: commit.dataRef,
        selectedTrackId: null,
      },
    }),
    subscribe: () => () => undefined,
  };
  return render(<VideoEditorAssetPanelSurface includeBuiltIn={false} activePanelKey="com.test.panel:probe" />);
}

function lastVideo(): PanelVideoAdapter {
  const video = state.captured[state.captured.length - 1];
  expect(video).toBeDefined();
  return video as PanelVideoAdapter;
}

async function place(video: PanelVideoAdapter, request: PanelMediaPlacementRequest): Promise<PanelMediaPlacementResult> {
  let result!: PanelMediaPlacementResult;
  await act(async () => { result = await video.placeMedia!(request); });
  return result;
}

/** The clip and track a placement made, for a caller that has already read the result as a placement. */
function placedClip(result: PanelMediaPlacementResult): { clipId: string; trackId: string } {
  if (!result.placed) throw new Error(`the placement was refused: ${result.reason}`);
  return result;
}

function clipsOf(commit: UseTimelineCommitResult): TimelineConfig['clips'] {
  return commit.dataRef.current!.config.clips;
}

let currentProvider: ProjectMediaReader;
const disposers: Array<() => void | Promise<void>> = [];

beforeEach(() => {
  state.captured = [];
  currentProvider = defaultProvider();
});
afterEach(async () => {
  cleanup();
  for (const dispose of disposers.splice(0)) await dispose();
});

describe('panel placeMedia — stored media onto the open timeline', () => {
  it('places a stored video whole, at the playhead, on a free track, as one undoable edit', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    mountPanelAdapter(editor.commit, { playhead: 12.5 });

    const result = await place(lastVideo(), { media: VIDEO, app: TAKE_APP });
    expect(result).toEqual({ placed: true, clipId: expect.any(String), trackId: 'V1' });
    expect(clipsOf(editor.commit)).toEqual([
      expect.objectContaining({ id: placedClip(result).clipId, track: 'V1', at: 12.5,
        clipType: 'media', hold: 4, from: 0, to: 4, speed: 1, app: TAKE_APP }),
    ]);
    // Bound under a key of this placement's own, which names the media: the media's own key may already have been born once.
    const asset = clipsOf(editor.commit)[0].asset!;
    expect(asset).toMatch(new RegExp(`^${VIDEO.mediaId}-placed-`));
    expect(editor.commit.dataRef.current!.registry.assets[asset]).toMatchObject({
      media_id: VIDEO_OBJECT, type: 'video/webm', duration: 4,
      generationId: VIDEO.generationId, variantId: VIDEO.variantId, resolution: '640x360',
    });
    expect(editor.commit.dataRef.current!.config.tracks.map(track => track.id)).toEqual(['V1']);

    act(() => { editor.history.undo(); });
    expect(clipsOf(editor.commit)).toEqual([]);
  });

  it('gives the clip an id no earlier placement was born with, so adding the same media again after an Undo is not refused as a reused identity', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    mountPanelAdapter(editor.commit, { playhead: 1 });

    const first = placedClip(await place(lastVideo(), { media: VIDEO, app: TAKE_APP }));
    const firstAsset = clipsOf(editor.commit)[0].asset;
    act(() => { editor.history.undo(); });
    expect(clipsOf(editor.commit)).toEqual([]);

    const second = placedClip(await place(lastVideo(), { media: VIDEO, app: TAKE_APP }));
    // The Agent never lets an identity that was born once be born again, even when its add was undone.
    expect(second.clipId).not.toBe(first.clipId);
    // Never the next free `clip-N`, which is what the first placement of an emptied timeline would be given.
    expect(second.clipId).not.toMatch(/^clip-\d+$/);
    expect(clipsOf(editor.commit).map(clip => clip.id)).toEqual([second.clipId]);
    // Nor the registry key the first placement bound the media under: an Undo takes the key out and the Agent will not see it born again.
    expect(clipsOf(editor.commit)[0].asset).not.toBe(firstAsset);
  });

  it('binds the same media once while a placement of it is on the timeline', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    mountPanelAdapter(editor.commit, { playhead: 0 });

    await place(lastVideo(), { media: VIDEO, app: TAKE_APP });
    await place(lastVideo(), { media: VIDEO, app: TAKE_APP });
    expect(clipsOf(editor.commit)).toHaveLength(2);
    expect(new Set(clipsOf(editor.commit).map(clip => clip.asset)).size).toBe(1);
    expect(Object.keys(editor.commit.dataRef.current!.registry.assets).filter(key => key.startsWith(VIDEO.mediaId))).toHaveLength(1);
  });

  it('gives a track the placement makes an id no earlier track was born with, so a second placement after an Undo is not refused either', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    mountPanelAdapter(editor.commit, { playhead: 0 });

    const first = placedClip(await place(lastVideo(), { media: WAV, app: TAKE_APP }));
    act(() => { editor.history.undo(); });
    expect(editor.commit.dataRef.current!.config.tracks.map(track => track.id)).toEqual(['V1']);

    const second = placedClip(await place(lastVideo(), { media: WAV, app: TAKE_APP }));
    expect(second.trackId).not.toBe(first.trackId);
    // Same label either time: a person sees an audio track A1, whatever its identity is.
    expect(editor.commit.dataRef.current!.config.tracks.find(track => track.id === second.trackId)).toMatchObject({ kind: 'audio', label: 'A1' });
  });

  it('makes an audio track for a stored WAV, and one undo removes the clip and the track', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    const before = canonicalJsonStringify(editor.commit.dataRef.current!.config);
    mountPanelAdapter(editor.commit, { playhead: 0 });

    const result = await place(lastVideo(), { media: WAV, app: TAKE_APP });
    const { trackId } = placedClip(result);
    const placed = editor.commit.dataRef.current!;
    // The new track is labelled A1 as the editor labels its audio tracks; its id is one no earlier track was born with.
    expect(placed.config.tracks.map(track => track.id)).toEqual(['V1', trackId]);
    expect(trackId).not.toMatch(/^A\d+$/);
    expect(placed.config.tracks[1]).toMatchObject({ kind: 'audio', label: 'A1' });
    expect(placed.config.clips).toEqual([
      expect.objectContaining({ track: trackId, at: 0, clipType: 'media', hold: 3.5, from: 0, to: 3.5, speed: 1, app: TAKE_APP }),
    ]);
    // The new track is part of the same edit, so the editor's own undo takes both back.
    expect(placed.rows.find(row => row.id === trackId)?.actions).toHaveLength(1);

    act(() => { editor.history.undo(); });
    expect(canonicalJsonStringify(editor.commit.dataRef.current!.config)).toBe(before);
  });

  it('saves the placed take the way the editor saves, and the project stores its recorder metadata', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider, { durable: true });
    mountPanelAdapter(editor.commit, { playhead: 0 });

    const result = await place(lastVideo(), { media: WAV, app: TAKE_APP });
    const { trackId } = placedClip(result);
    await Promise.all(editor.captures);
    await expect(editor.save!.handoff.flush()).resolves.toBeDefined();
    expect(editor.save!.send).toHaveBeenCalledTimes(1);
    const [request] = editor.save!.send.mock.calls[0];
    // The track and the take are one transmitted edit, carrying the panel's own sidecar.
    expect(request.commands.map(command => command.op)).toEqual(['track.create', 'clip.add-media']);
    expect(request.commands[1].args).toMatchObject({ row: { track: trackId, asset: expect.stringMatching(new RegExp(`^${WAV.mediaId}-placed-`)),
      clipType: 'media', hold: 3.5, from: 0, to: 3.5, speed: 1, app: TAKE_APP } });

    // Reopen from what the project accepted, never from the editor's own optimistic state.
    const accepted = sourceOf(editor.save!.durable());
    const reopened = await buildTimelineData(accepted.config, accepted.registry, undefined, 2, undefined, accepted.head);
    expect(reopened.config.clips).toEqual([expect.objectContaining({ track: trackId, hold: 3.5, app: TAKE_APP })]);
  });

  it('keeps the recorder metadata through save, reload, trim and split', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    mountPanelAdapter(editor.commit, { playhead: 2 });
    const clipId = placedClip(await place(lastVideo(), { media: VIDEO, app: TAKE_APP })).clipId;

    // Save: the document the editor serializes for disk keeps the sidecar.
    const saved = serializeForDisk(editor.commit.dataRef.current!.resolvedConfig);
    expect(saved.clips[0]).toMatchObject({ id: clipId, app: TAKE_APP });
    // Reload: the editor rebuilds its document from that saved config and registry.
    const reloaded = await buildTimelineData(saved, editor.commit.dataRef.current!.registry, undefined, 2, undefined, {
      projectId: PROJECT, timelineId: 'timeline-recorder', headRevisionId: 'r1', headPublicationId: 'p1',
    });
    expect(reloaded.config.clips[0]).toMatchObject({ id: clipId, at: 2, hold: 4, app: TAKE_APP });

    // Trim, through the mounted editor's own rows funnel.
    const trimmed = editor.commit.dataRef.current!;
    act(() => {
      editor.commit.applyEdit({
        type: 'rows',
        rows: trimmed.rows.map(row => ({ ...row,
          actions: row.actions.map(action => action.id === clipId ? { ...action, end: action.start + 2 } : action) })),
        metaUpdates: { [clipId]: { ...trimmed.meta[clipId], hold: 2, to: 2 } },
      });
    });
    expect(clipsOf(editor.commit)).toEqual([expect.objectContaining({ id: clipId, hold: 2, from: 0, to: 2, app: TAKE_APP })]);

    // Split, through the editor's own split.
    const split = splitClipAtPlayhead(editor.commit.dataRef.current!.resolvedConfig, clipId, 3);
    expect(split.nextSelectedClipId).toEqual(expect.any(String));
    act(() => {
      editor.commit.applyEdit({ type: 'config', resolvedConfig: split.config }, { selectedClipId: split.nextSelectedClipId! });
    });
    expect(clipsOf(editor.commit).map(clip => clip.app)).toEqual([TAKE_APP, TAKE_APP]);
  });

  it('places nothing when the project does not store the media it named', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    const before = canonicalJsonStringify(editor.commit.dataRef.current!.config);
    mountPanelAdapter(editor.commit, { playhead: 5 });

    const result = await place(lastVideo(), { media: { ...VIDEO, mediaId: 'asset-gone' } });
    expect(result).toMatchObject({ placed: false, reason: 'media-missing' });
    expect(canonicalJsonStringify(editor.commit.dataRef.current!.config)).toBe(before);
    expect(editor.history.canUndo).toBe(false);
  });

  it('places nothing when the stored media is neither video nor a WAV', async () => {
    currentProvider = mediaProvider({ [keyOf(VIDEO)]: { media_type: 'image/png', duration_seconds: 4 } });
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    const before = canonicalJsonStringify(editor.commit.dataRef.current!.config);
    mountPanelAdapter(editor.commit, { playhead: 5 });

    const result = await place(lastVideo(), { media: VIDEO });
    expect(result).toMatchObject({ placed: false, reason: 'media-unsupported' });
    expect(canonicalJsonStringify(editor.commit.dataRef.current!.config)).toBe(before);
  });

  it('places nothing when the project answers with media that is not the one the panel named', async () => {
    currentProvider = mediaProvider({
      [keyOf(VIDEO)]: { media_type: 'video/webm', duration_seconds: 4, verified_object_id: OTHER_OBJECT },
    });
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    const before = canonicalJsonStringify(editor.commit.dataRef.current!.config);
    mountPanelAdapter(editor.commit, { playhead: 5 });

    const result = await place(lastVideo(), { media: VIDEO });
    expect(result).toMatchObject({ placed: false, reason: 'media-changed' });
    expect(canonicalJsonStringify(editor.commit.dataRef.current!.config)).toBe(before);
  });

  it('places nothing when this editor backend cannot read the project media', async () => {
    // The field is absent, not a function: the backend has no media reader at all.
    currentProvider = { getProjectMediaSelection: vi.fn() } as unknown as ProjectMediaReader;
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    mountPanelAdapter(editor.commit, { playhead: 5 });

    const result = await place(lastVideo(), { media: VIDEO });
    expect(result).toMatchObject({ placed: false, reason: 'media-unreadable' });
  });

  it('places nothing when no timeline is open', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    mountPanelAdapter(editor.commit, { timeline: false });

    const result = await place(lastVideo(), { media: VIDEO, app: TAKE_APP });
    expect(result).toMatchObject({ placed: false, reason: 'no-timeline' });
  });

  it('places nothing when the editor has left the project the panel was opened for', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    const view = mountPanelAdapter(editor.commit, { playhead: 5 });
    const forThisProject = lastVideo();
    state.runtime = { timelineViewStore: {}, provider: currentProvider, project: { projectId: OTHER_PROJECT } };
    // A prop the shell owns changes, as it would when the editor moves project: the panel gets
    // a fresh adapter, and the one it was holding is now the stale one.
    view.rerender(<VideoEditorAssetPanelSurface includeBuiltIn={false} activePanelKey="com.test.panel:probe"
      settingsByPanelKey={{}} />);
    expect(lastVideo()).not.toBe(forThisProject);

    const result = await place(forThisProject, { media: VIDEO });
    expect(result).toMatchObject({ placed: false, reason: 'project-moved' });
    expect(clipsOf(editor.commit)).toEqual([]);
  });

  it('places nothing when the timeline changed while the media was resolving', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    let releaseVerification!: () => void;
    const gate = new Promise<void>(resolve => { releaseVerification = resolve; });
    currentProvider.getProjectVerifiedMedia.mockImplementation(async () => {
      await gate;
      return { selection: Object.freeze({ asset: VIDEO.mediaId, generation_id: VIDEO.generationId,
        variant_id: VIDEO.variantId, object_id: VIDEO_OBJECT, catalog_digest: CATALOG_DIGEST }),
        media_type: 'video/webm', size: 4096, duration_seconds: 4 };
    });
    mountPanelAdapter(editor.commit, { playhead: 5 });

    let placed: Promise<PanelMediaPlacementResult> | undefined;
    act(() => { placed = lastVideo().placeMedia!({ media: VIDEO }); });
    // Another edit lands on the timeline before the media is resolved.
    act(() => {
      const current = editor.commit.dataRef.current!;
      editor.commit.commitData({ ...current,
        config: { ...current.config, theme: { visual: { canvas: { width: 1080, height: 1920 } } } } });
    });
    await act(async () => { releaseVerification(); });
    await expect(placed!).resolves.toMatchObject({ placed: false, reason: 'timeline-changed' });
    expect(clipsOf(editor.commit)).toEqual([]);
  });

  it.each([
    ['an array', []],
    ['no namespace at all', {}],
    ['two namespaces', { recorder: {}, other: {} }],
    ['a namespace that is not an object', { recorder: 'take-7' }],
    ['a namespace that is an array', { recorder: ['take-7'] }],
  ])('places nothing when the app payload is %s', async (_label, app) => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    mountPanelAdapter(editor.commit, { playhead: 5 });

    const result = await place(lastVideo(), { media: VIDEO, app: app as Record<string, unknown> });
    expect(result).toMatchObject({ placed: false, reason: 'app-invalid' });
    expect(clipsOf(editor.commit)).toEqual([]);
  });

  it('places nothing, and leaves no track behind, when the editor refuses the edit', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider, { readOnly: true });
    const before = canonicalJsonStringify(editor.commit.dataRef.current!.config);
    const ref = editor.commit.dataRef.current;
    mountPanelAdapter(editor.commit, { playhead: 0 });

    const result = await place(lastVideo(), { media: WAV, app: TAKE_APP });
    expect(result).toMatchObject({ placed: false, reason: 'placement' });
    // A read-only editor refuses by doing nothing: no clip, and no track left for a later edit.
    expect(canonicalJsonStringify(editor.commit.dataRef.current!.config)).toBe(before);
    expect(editor.commit.dataRef.current).toBe(ref);
    expect(editor.commit.dataRef.current!.config.tracks.map(track => track.id)).toEqual(['V1']);
  });

  it('leaves the timeline as it was when applying the edit throws', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    const before = canonicalJsonStringify(editor.commit.dataRef.current!.config);
    const ref = editor.commit.dataRef.current;
    mountPanelAdapter(editor.commit, {
      playhead: 0,
      applyEdit: () => { throw new Error('the editor could not apply the edit'); },
    });

    await expect(place(lastVideo(), { media: WAV, app: TAKE_APP }))
      .rejects.toThrow('the editor could not apply the edit');
    // The planned track is this placement's own publication, and goes with it.
    expect(canonicalJsonStringify(editor.commit.dataRef.current!.config)).toBe(before);
    expect(editor.commit.dataRef.current).toBe(ref);
  });

  it('places nothing when the editor moved to another project while the media was resolving', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    let releaseVerification!: () => void;
    const gate = new Promise<void>(resolve => { releaseVerification = resolve; });
    currentProvider.getProjectVerifiedMedia.mockImplementation(async () => {
      await gate;
      return { selection: Object.freeze({ asset: VIDEO.mediaId, generation_id: VIDEO.generationId,
        variant_id: VIDEO.variantId, object_id: VIDEO_OBJECT, catalog_digest: CATALOG_DIGEST }),
        media_type: 'video/webm', size: 4096, duration_seconds: 4 };
    });
    const view = mountPanelAdapter(editor.commit, { playhead: 0 });
    const forThisProject = lastVideo();

    let placed: Promise<PanelMediaPlacementResult> | undefined;
    act(() => { placed = forThisProject.placeMedia!({ media: VIDEO, app: TAKE_APP }); });
    state.runtime = { timelineViewStore: {}, provider: currentProvider, project: { projectId: OTHER_PROJECT } };
    view.rerender(<VideoEditorAssetPanelSurface includeBuiltIn={false} activePanelKey="com.test.panel:probe"
      settingsByPanelKey={{}} />);
    await act(async () => { releaseVerification(); });

    await expect(placed!).resolves.toMatchObject({ placed: false, reason: 'project-moved' });
    expect(clipsOf(editor.commit)).toEqual([]);
  });

  it('places nothing when the project cannot say how long the stored media is', async () => {
    currentProvider = mediaProvider({ [keyOf(VIDEO)]: { media_type: 'video/webm' } });
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    const before = canonicalJsonStringify(editor.commit.dataRef.current!.config);
    mountPanelAdapter(editor.commit, { playhead: 5 });

    const result = await place(lastVideo(), { media: VIDEO });
    expect(result).toMatchObject({ placed: false, reason: 'media-unreadable' });
    expect(canonicalJsonStringify(editor.commit.dataRef.current!.config)).toBe(before);
  });

  it('uses a free compatible track and leaves the clips already on the timeline alone', async () => {
    const config = configWith([{ id: 'V1', kind: 'visual', label: 'V1' }, { id: 'V2', kind: 'visual', label: 'V2' }]);
    config.clips = [{ id: 'settled', track: 'V1', at: 25, clipType: 'hold', hold: 10, asset: 'existing' }];
    const editor = await mountEditor(config, { assets: { existing: { file: 'existing.png', type: 'image/png' } } }, currentProvider);
    const settledBefore = canonicalJsonStringify(clipsOf(editor.commit).find(clip => clip.id === 'settled'));
    mountPanelAdapter(editor.commit, { playhead: 30 });

    const result = await place(lastVideo(), { media: VIDEO, app: TAKE_APP });
    expect(result).toMatchObject({ placed: true, trackId: 'V2' });
    expect(canonicalJsonStringify(clipsOf(editor.commit).find(clip => clip.id === 'settled'))).toBe(settledBefore);
    expect(clipsOf(editor.commit).find(clip => clip.id === placedClip(result).clipId)).toMatchObject({ at: 30, hold: 4 });
  });

  it('reads the media the panel named, by the ids its import returned', async () => {
    const editor = await mountEditor(configWith(VISUAL_ONLY), { assets: {} }, currentProvider);
    mountPanelAdapter(editor.commit, { playhead: 0 });
    const imported: PanelMediaImportResult = { mediaId: VIDEO.mediaId, generationId: VIDEO.generationId, variantId: VIDEO.variantId };

    const result = await place(lastVideo(), { media: imported, app: TAKE_APP });
    expect(result.placed).toBe(true);
    expect(currentProvider.getProjectMediaSelection).toHaveBeenCalledWith(PROJECT,
      { asset: imported.mediaId, generation_id: imported.generationId, variant_id: imported.variantId });
  });
});

