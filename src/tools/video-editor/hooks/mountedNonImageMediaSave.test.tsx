// @vitest-environment jsdom
import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createFakeIndexedDB } from 'fake-indexeddb';
import { acceptedCommit, fixtureDigest } from '@/integrations/runtime/__tests__/timelineCommitFixture.ts';
import type { CommitRequest, MediaSelection } from '@/integrations/runtime/timeline-commit-types.ts';
import { ApiError } from '@/integrations/runtime/generated.ts';
import { captureDraftReloadWitness, flushDraftsBeforeReload } from '@/shared/lib/updates/draftSafeReload';
import { VideoEditorRuntimeProvider, type VideoEditorRuntimeContextValue } from '../contexts/VideoEditorRuntimeContext.tsx';
import { createCommitOutbox, toOutboxJson } from '../commands/commitOutbox.ts';
import { createLocalSaveSession } from '../commands/localSaveSession.ts';
import type { DataProvider, TimelineCommandBasis, TimelineCommitResult } from '../data/DataProvider.ts';
import { createDefaultTimelineConfig } from '../lib/defaults.ts';
import { buildTimelineData } from '../lib/timeline-data.ts';
import type { AssetRegistry, TimelineConfig, TimelineClip } from '../types/index.ts';
import { createTimelineLocalSaveHandoff } from './timelineLocalSaveHandoff.ts';
import { TimelineEventBus } from './useTimelineEventBus.ts';
import { useTimelineCommit } from './useTimelineCommit.ts';
import { useAssetManagement } from './useAssetManagement.ts';
import { useExternalDrop } from './useExternalDrop.ts';
import { useDragCoordinator } from './useDragCoordinator.ts';

vi.mock('@/shared/lib/media/videoMetadata.ts', async original => ({
  ...await original<typeof import('@/shared/lib/media/videoMetadata.ts')>(),
  // The real browser cases, not jsdom, prove decoding of valid media.
  extractVideoMetadata: vi.fn(async (file: File) => ({ duration_seconds: file.name === 'collision.webm' ? 12 : 2.5, file_size: file.size })),
}));

const scope = { realmId: 'realm', actorId: 'actor', projectId: 'project-commit', timelineId: 'timeline-commit' };
const initialHead = { revisionId: 'r0', publicationId: 'p0' };
function displayHead(basis: TimelineCommandBasis) {
  return { projectId: scope.projectId, timelineId: scope.timelineId,
    headRevisionId: basis.head.revisionId, headPublicationId: basis.head.publicationId };
}

async function mountedNonImageSave(kind: 'video' | 'audio', scenario: 'ordinary' | 'verified-refusal' | 'collision' = 'ordinary') {
  const collision = scenario === 'collision';
  const definitiveRefusal = scenario !== 'ordinary';
  const duration = collision ? 12 : 2.5;
  const track = kind === 'video' ? 'V1' : 'A1';
  const mediaType = kind === 'video' ? 'video/webm' : 'audio/wav';
  const file = new File(['mounted fixture bytes'], collision ? 'collision.webm' : kind === 'video' ? 'clip.webm' : 'clip.wav', { type: mediaType });
  const media: MediaSelection = Object.freeze({ asset: 'import-' + kind,
    generation_id: 'generation-' + kind, variant_id: 'variant-' + kind,
    object_id: 'sha256:' + 'a'.repeat(64), catalog_digest: 'sha256:' + 'b'.repeat(64) });
  const entry = { file: media.object_id, media_id: media.object_id, type: mediaType,
    generationId: media.generation_id, variantId: media.variant_id, duration };
  const prepareMediaImport = vi.fn(async () => ({ provider: 'runtime', project: scope.projectId,
    importOperationId: 'operation-' + kind, assetId: media.asset,
    generationId: media.generation_id, variantId: media.variant_id, entry, mediaSelection: media }));
  let refuseSelection = true;
  let releaseVerification: (() => void) | undefined;
  let verificationGate: Promise<void> | undefined;
  const getProjectVerifiedMedia = vi.fn(async (_project: string, _selection: MediaSelection) => {
    if (refuseSelection) {
      if (definitiveRefusal) throw new ApiError(404, 'not_found', 'selected media is not a managed project generation/variant/object');
      throw new Error('selected media is not a managed project generation/variant/object');
    }
    await verificationGate;
    return { selection: media, media_type: mediaType, size: file.size, duration_seconds: duration };
  });
  const config = createDefaultTimelineConfig();
  config.tracks = [{ id: 'V1', kind: 'visual', label: 'V1' }, { id: 'A1', kind: 'audio', label: 'A1' }];
  config.clips = collision
    ? [{ id: 'occupied', track: 'V1', at: 18, clipType: 'hold', hold: 5, asset: 'existing-image' }]
    : [];
  if (collision) config.tracks.push({ id: 'S1', kind: 'visual', label: 'S1' });
  const registry: AssetRegistry = { assets: collision ? { 'existing-image': { file: 'existing.png', type: 'image/png' } } : {} };
  const seed = acceptedCommit({ revision_id: 'r0', publication_id: 'p0' }, { revision_id: 'r0', publication_id: 'p0' });
  seed.data.canonical_document.parent_revision.payload = { config, clips: structuredClone(config.clips), registry, occurrences: [], opaque: { keep: [null, false] } };
  seed.data.canonical_document.parent_revision.content_digest = fixtureDigest(seed.data.canonical_document.parent_revision.payload);
  const initial: TimelineCommandBasis = { head: initialHead, canonicalDocument: seed.data.canonical_document };
  let durable = structuredClone(initial);
  const outboxes = createCommitOutbox({ indexedDB: createFakeIndexedDB(), exclusiveLock: async (_key, work) => work() });
  // Model only the fixture backend: apply the transmitted native ADD, never
  // copy the optimistic editor document. The three-products cases exercise
  // the real Runtime/Agent authority and codec.
  const send = vi.fn(async (request: CommitRequest, key: string): Promise<TimelineCommitResult> => {
    expect(request.commands).toHaveLength(1);
    const command = request.commands[0];
    expect(command).toMatchObject({ op: 'clip.add-media', select: 'parent', args: { media, row: {
      track, asset: media.asset, clipType: 'media', hold: duration, from: 0, to: duration, speed: 1,
    } } });
    expect(request.base_revision_id).toBe('r0');
    expect(request.base_publication_id).toBe('p0');
    expect(key).toEqual(expect.any(String));
    const row = structuredClone(command.args.row) as TimelineClip;
    if (collision) expect(row.at).toBe(23);
    const next = structuredClone(durable.canonicalDocument);
    const payload = next.parent_revision.payload;
    const nextConfig = payload.config as TimelineConfig;
    nextConfig.clips.push(row);
    payload.clips = structuredClone(nextConfig.clips);
    (payload.registry as AssetRegistry).assets[media.asset] = {
      media_id: media.object_id, type: kind, generationId: media.generation_id,
      variantId: media.variant_id, duration,
    };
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
  const sourceOf = (basis: TimelineCommandBasis) => ({ head: displayHead(basis),
    config: basis.canonicalDocument.parent_revision.payload.config as TimelineConfig,
    registry: basis.canonicalDocument.parent_revision.payload.registry as AssetRegistry });
  const data = await buildTimelineData(config, registry, undefined, 1, undefined, displayHead(initial));
  const session = await createLocalSaveSession({ scope, initial, document: toOutboxJson(initial.canonicalDocument),
    outboxes, send, loadLatest: async () => structuredClone(durable), changed: () => {},
    prepareDisplay: async basis => ({ document: toOutboxJson(basis.canonicalDocument), adopt() {} }) });
  const handoff = createTimelineLocalSaveHandoff({ initial, session,
    source: { config: data.config, registry: data.registry, head: data.head },
    adopted: basis => ({ source: sourceOf(basis), receipt: { configVersion: 2, head: displayHead(basis) } }) });
  const runtime = { provider: { supportsDirectAssetUpload: true, prepareMediaImport, getProjectVerifiedMedia,
    resolveAssetUrl: vi.fn(async () => media.object_id) } as unknown as DataProvider,
    toast: { error: vi.fn() }, telemetry: { warn: vi.fn() } } as unknown as VideoEditorRuntimeContextValue;
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    <VideoEditorRuntimeProvider value={runtime}>{children}</VideoEditorRuntimeProvider>;
  const eventBus = new TimelineEventBus();
  const captures: Promise<void>[] = [];
  const off = eventBus.on('scheduleSave', (next, options) => {
    captures.push(handoff.capture({ config: next.config, registry: next.registry, head: next.head }, options?.gestureBasis));
  });
  const timeline = document.createElement('div');
  timeline.className = 'timeline-wrapper';
  const area = document.createElement('div');
  area.className = 'timeline-canvas-edit-area';
  timeline.append(area);
  timeline.getBoundingClientRect = area.getBoundingClientRect = () => ({
    x: 0, y: 18, left: 0, top: 18, right: 1000, bottom: 126, width: 1000, height: 108, toJSON() {},
  });
  document.body.append(timeline);
  const mounted = renderHook(() => {
    const commit = useTimelineCommit({ initialData: data, eventBus, lastSavedSignatureRef: { current: data.stableSignature } });
    const drag = useDragCoordinator({ dataRef: commit.dataRef, scale: 5, scaleWidth: 160, startLeft: 144, rowHeight: 36 });
    const assets = useAssetManagement({ dataRef: commit.dataRef, selectedTrackId: track, selectedProjectId: scope.projectId,
      selectClip: vi.fn(), setSelectedTrackId: commit.setSelectedTrackId, applyEdit: commit.applyEdit,
      patchRegistry: commit.patchRegistry, invalidateAssetRegistry: vi.fn(), resolveAssetUrl: async () => media.object_id });
    const drop = useExternalDrop({ ...assets, dataRef: commit.dataRef, pendingOpsRef: commit.pendingOpsRef,
      selectedTrackId: track, scale: 5, scaleWidth: 160, applyEdit: commit.applyEdit, invalidateAssetRegistry: vi.fn(),
      resolveAssetUrl: async () => media.object_id, coordinator: drag.coordinator, finalVideoMap: new Map() });
    return { commit, drop, coordinator: drag.coordinator };
  }, { wrapper });
  mounted.result.current.coordinator.editAreaRef.current = area;
  try {
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn(), clientX: collision ? 864 : 384, clientY: kind === 'audio' ? 72 : 30,
      currentTarget: { dataset: {} }, dataTransfer: { types: ['Files'], files: [file],
        items: [{ kind: 'file', type: mediaType }], getData: () => '' } } as unknown as React.DragEvent<HTMLDivElement>;
    if (collision) {
      // The browser trace's V1 has an existing 18–23s clip. The generic 5s
      // ghost at 20s would route to S1; native media must keep the pointer lane.
      const ghost = mounted.result.current.coordinator.update({ clientX: 864, clientY: 30, sourceKind: 'visual' });
      expect(ghost).toMatchObject({ pointerTrackId: 'V1', trackId: 'S1', time: 20 });
    }
    await act(async () => { mounted.result.current.drop.onTimelineDragOver(event); await mounted.result.current.drop.onTimelineDrop(event); });
    await waitFor(() => expect(mounted.result.current.drop.parkedDrops).toHaveLength(1));
    expect(prepareMediaImport).toHaveBeenCalledWith(file, { filename: file.name, mediaType, durationSeconds: duration });
    expect(getProjectVerifiedMedia).toHaveBeenCalledWith(scope.projectId, media);
    expect(getProjectVerifiedMedia.mock.calls[0][1]).toBe(media);
    expect(captures).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
    expect(durable).toEqual(initial);
    if (definitiveRefusal) {
      expect(mounted.result.current.commit.dataRef.current!.rows.flatMap(row => row.actions)
        .filter(action => action.id.startsWith('uploading-'))).toHaveLength(0);
      expect(mounted.result.current.commit.pendingOpsRef.current).toBe(0);
      expect(captureDraftReloadWitness('reload')()).toBe(true);
    } else {
      expect(mounted.result.current.commit.dataRef.current!.rows.flatMap(row => row.actions)
        .filter(action => action.id.startsWith('uploading-'))).toHaveLength(1);
    }
    refuseSelection = false;
    if (definitiveRefusal) {
      verificationGate = new Promise<void>(resolve => { releaseVerification = resolve; });
      let retry!: Promise<void>;
      act(() => { retry = mounted.result.current.drop.parkedDrops[0].tryAgain(); });
      try {
        await waitFor(() => expect(getProjectVerifiedMedia).toHaveBeenCalledTimes(2));
        expect(mounted.result.current.commit.pendingOpsRef.current).toBe(1);
        expect(mounted.result.current.commit.dataRef.current!.rows.find(row => row.id === track)?.actions
          .filter(action => action.id.startsWith('uploading-'))).toHaveLength(1);
        expect(captureDraftReloadWitness('reload')()).toBe(false);
        await expect(flushDraftsBeforeReload('reload')).rejects.toThrow('Upload in progress');
      } finally {
        await act(async () => { releaseVerification?.(); await retry; });
      }
    } else {
      await act(async () => { await mounted.result.current.drop.parkedDrops[0].tryAgain(); });
    }
    await Promise.all(captures);
    expect(captures).toHaveLength(1);
    expect(mounted.result.current.drop.parkedDrops).toHaveLength(0);
    expect(getProjectVerifiedMedia.mock.calls[1][1]).toBe(media);
    expect(mounted.result.current.commit.dataRef.current!.rows.flatMap(row => row.actions)
      .some(action => action.id.startsWith('uploading-'))).toBe(false);
    const [stored] = await outboxes.list(scope);
    expect(stored.intents).toHaveLength(1);
    expect(stored.intents[0].payload).toMatchObject({ commands: [{ op: 'clip.add-media', args: { media } }] });
    expect(JSON.stringify(stored.intents[0].payload)).not.toContain('uploading-');
    await expect(handoff.flush()).resolves.toMatchObject({ head: { headRevisionId: 'r1', headPublicationId: 'p1' } });
    expect(send).toHaveBeenCalledOnce();
    expect(durable.canonicalDocument.parent_revision.payload.opaque).toEqual({ keep: [null, false] });
    const row = send.mock.calls[0][0].commands[0].args.row as TimelineClip;
    mounted.unmount();
    await session.dispose();
    // Reopen from the accepted backend image with a new mounted commit hook,
    // rather than inspecting the original optimistic editor state.
    const reopened = await buildTimelineData(sourceOf(durable).config, sourceOf(durable).registry,
      undefined, 2, undefined, displayHead(durable));
    const fresh = renderHook(() => useTimelineCommit({ initialData: reopened, eventBus: new TimelineEventBus(),
      lastSavedSignatureRef: { current: reopened.stableSignature } }));
    try {
      if (collision) {
        expect(fresh.result.current.dataRef.current!.config.clips).toEqual([
          expect.objectContaining({ id: 'occupied', track: 'V1', at: 18, hold: 5 }), expect.objectContaining(row),
        ]);
        expect(fresh.result.current.dataRef.current!.rows.find(item => item.id === 'S1')?.actions).toEqual([]);
        expect(fresh.result.current.dataRef.current!.rows.find(item => item.id === track)?.actions)
          .toEqual([expect.objectContaining({ id: 'occupied' }), expect.objectContaining({ id: row.id })]);
      } else {
        expect(fresh.result.current.dataRef.current!.config.clips).toEqual([expect.objectContaining(row)]);
        expect(fresh.result.current.dataRef.current!.rows.find(item => item.id === track)?.actions)
          .toEqual([expect.objectContaining({ id: row.id })]);
      }
      expect(fresh.result.current.dataRef.current!.registry.assets[media.asset]).toMatchObject({
        media_id: media.object_id, generationId: media.generation_id, variantId: media.variant_id,
      });
    } finally { fresh.unmount(); }
  } finally {
    off();
    mounted.unmount();
    await session.dispose();
    timeline.remove();
  }
}

it.each(['video', 'audio'] as const)('mounts, verifies, saves and reopens a dropped %s through native ADD', async kind => {
  await mountedNonImageSave(kind);
});

it.each(['video', 'audio'] as const)('removes a definitively refused %s row while retaining guarded retry and native save', async kind => {
  await mountedNonImageSave(kind, 'verified-refusal');
});

it('keeps native video on its V1 pointer lane when the generic ghost redirects to S1', async () => {
  await mountedNonImageSave('video', 'collision');
});
