import { toast } from '@/shared/components/ui/runtime/sonner.tsx';
import { createElement } from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { AstridElementParams } from '../components/PropertiesPanel/AstridElementParams.tsx';
import { useClipEditing } from './useClipEditing.ts';
import type { AgentChatEditorContext } from '@/shared/contexts/AgentChatContext.tsx';
import { AstridElementOperationAdapter, type ElementTimelineRoutes } from '../runtime/element-adapter.ts';
import { saveElementParameterEdit } from './useTimelineSave.ts';
import { useTimelineCommit } from './useTimelineCommit.ts';
import { TimelineEventBus } from './useTimelineEventBus.ts';
import { applyTimelineOperation } from '../runtime/element-adapter.ts';
import { buildAstridAgentElementContext } from '../runtime/element-contract.ts';
import { ASTRID_EFFECT_CATALOG } from '../runtime/astrid-element-catalog.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeIndexedDB } from 'fake-indexeddb';
import { acceptedCommit, fixtureDigest } from '@/integrations/runtime/__tests__/timelineCommitFixture.ts';
import { WorkspaceClient, type Transport } from '@/integrations/runtime/generated.ts';
import type { CommandRecord, EditCommand, HistoryEntry } from '@/integrations/runtime/timeline-commit-types.ts';
import { createCommitOutbox, toOutboxJson } from '../commands/commitOutbox.ts';
import { createLocalSaveSession } from '../commands/localSaveSession.ts';
import { applyPreparedMediaCommand } from '../commands/media.ts';
import { createDefaultTimelineConfig, withDefaultTimelineOutput } from '../lib/defaults.ts';
import { buildTimelineData } from '../lib/timeline-data.ts';
import { emitTimelineSaveDiagnostic } from '../lib/timeline-diagnostics.ts';
import { TimelineSaveError, TimelineVersionConflictError } from '../data/DataProvider.ts';
import type { AssetRegistry, TimelineConfig } from '../types/index.ts';
import { createTimelineLocalSaveHandoff, type TimelineSaveSource } from './timelineLocalSaveHandoff.ts';
import fixture from '../data/shotComposition.fixture.json';
import { createShotCompositionAdapter } from '../data/shotCompositionAdapter.ts';
import { projectCanonicalComposition } from '../data/shotCompositionProjection.ts';
import { getClipTimelineDuration } from '../lib/config-utils.ts';
import type { ResolvedTimelineConfig } from '../types/index.ts';

vi.mock('@/shared/components/ui/runtime/sonner.tsx', () => ({ toast: { error: vi.fn() } }));

const propertyOwner = vi.hoisted(() => ({ context: null as AgentChatEditorContext | null, descriptors: [] as unknown[] }));
vi.mock('@/shared/contexts/AgentChatContext.tsx', () => ({ useOptionalAgentChatBridge: () => ({ editorContext: propertyOwner.context }) }));
vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', async importOriginal => ({
  ...await importOriginal<typeof import('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx')>(),
  useVideoEditorRuntime: () => ({ astridElementHost: { descriptors: propertyOwner.descriptors } }),
}));

const contractFixture = vi.hoisted(() => ({ digest: 'sha256:unsupported-test-fixture' }));
const CURRENT_V2_DIGEST = 'sha256:3b29649468d8f7efb220b45bf43798e0cfe39caa1f6eacd458a20fda3981a5f2';

vi.mock('@/integrations/runtime/generated-contract-metadata.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/integrations/runtime/generated-contract-metadata.ts')>(),
  get SCHEMA_DIGEST() { return contractFixture.digest; },
}));

afterEach(() => { propertyOwner.context = null; vi.mocked(toast.error).mockClear(); contractFixture.digest = 'sha256:unsupported-test-fixture'; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function environment(children = false, raw: boolean | 'property' = false, rawIds = ['authored'], rawApp?: Record<string, unknown>, asset?: { key: string; registry: AssetRegistry; mirror?: boolean | Record<string, unknown>; rawRegistry?: Record<string, unknown> }, topLevel = false, transitions: boolean | 'null' = false, pinned = false, trackMarker = false) {
  const head = { projectId: 'project-commit', timelineId: 'timeline-commit', headRevisionId: 'r0', headPublicationId: 'p0' };
  let source: TimelineSaveSource = { config: createDefaultTimelineConfig(), registry: asset?.registry ?? { assets: {} }, head };
  const document = acceptedCommit({ revision_id: 'r0', publication_id: 'p0' }, { revision_id: 'r0', publication_id: 'p0' }, { children }).data.canonical_document;
  const { output: _derived, ...config } = source.config;
  document.parent_revision.payload = { ...document.parent_revision.payload, config, clips: [], registry: source.registry };
  if (raw) {
    const authored = { ...config, output: raw === 'property' ? _derived : { resolution: null, file: null, opaque: { keep: null } },
      ...(raw === 'property' ? {} : { pinnedShotGroups: pinned ? [{ shotId: 'shot-1', trackId: 'V1', clipIds: ['authored'] }] : null }),
      ...(raw === 'property' ? {} : Object.fromEntries([['__proto__', { keep: null }], ['constructor', null]])),
      opaque: { keep: [null, false] }, clips: rawIds.map((id, index) => ({ id, track: 'V1', at: index * 2, hold: 2, clipType: raw === 'property' ? 'hold' : null,
        opaque: { keep: null }, ...(transitions && index < 2 ? { transition: transitions === 'null' ? null : { type: 'crossfade', duration: 0.5, opaque: null } } : {}), ...(rawApp ? { app: rawApp } : {}), ...(asset ? { asset: asset.key } : {}) })) };
    if (rawApp?.cropRegressionFixture) {
      authored.tracks = authored.tracks.map(track => ({ ...track, app: { scaleAppliesToPositionedClips: true } }));
      authored.clips[0].clipType = 'image';
      if (rawApp.canvaslessRegressionFixture) delete (authored as Partial<typeof authored>).output;
      if (rawApp.positionedRegressionFixture) {
        authored.tracks[0].scale = 2;
        authored.tracks[0].app = {};
        Object.assign(authored.clips[0], { x: 0, y: 0, width: 960, height: 540 });
        authored.clips.push({ ...authored.clips[0], id: 'second', at: 2 });
      }
    }
    document.parent_revision.payload.config = authored;
    if (asset?.mirror) document.parent_revision.payload.config.registry = structuredClone(asset.mirror === true ? source.registry : asset.mirror);
    document.parent_revision.payload.clips = structuredClone(authored.clips);
    const data = await buildTimelineData({ ...authored,
      ...withDefaultTimelineOutput(authored as unknown as TimelineConfig) } as unknown as TimelineConfig, source.registry);
    source = { config: data.config, registry: data.registry, head };
    if (asset?.rawRegistry) {
      document.parent_revision.payload.registry = asset.rawRegistry;
      if (asset.mirror) document.parent_revision.payload.config.registry = structuredClone(asset.rawRegistry);
    }
  }
  if (trackMarker) {
    source.config.tracks = source.config.tracks.map(track => ({ ...track, app: { scaleAppliesToPositionedClips: true, clipPlacementVersion: 1 } }));
    (document.parent_revision.payload.config as Record<string, unknown>).tracks = structuredClone(source.config.tracks);
  }
  if (topLevel) delete document.parent_revision.payload.config.clips;
  document.parent_revision.content_digest = fixtureDigest(document.parent_revision.payload);
  const initial = { head: { revisionId: 'r0', publicationId: 'p0' }, canonicalDocument: document };
  const scope = { realmId: 'realm', actorId: 'actor', projectId: head.projectId, timelineId: head.timelineId };
  const outboxes = createCommitOutbox({ indexedDB: createFakeIndexedDB(), exclusiveLock: async (_key, work) => work() });
  const send = vi.fn();
  const prepareDisplay = vi.fn<Parameters<typeof createLocalSaveSession>[0]['prepareDisplay']>(async () => { throw new Error('No canonical acceptance expected'); });
  const session = await createLocalSaveSession({ scope, initial, document: toOutboxJson(document), outboxes, send,
    loadLatest: vi.fn(async () => initial), changed: vi.fn(),
    prepareDisplay });
  const receipt = vi.fn();
  const handoff = createTimelineLocalSaveHandoff({ initial, source, session, adopted: receipt });
  return { source, initial, scope, outboxes, send, session, receipt, handoff, prepareDisplay };
}

function preparedImageCommand(removeClipId?: string) {
  return { type: 'place-prepared-media' as const, payload: { at: 0, trackId: 'V1',
    ...(removeClipId !== undefined ? { removeClipId } : {}), asset: {
      assetKey: 'import-image', mediaType: 'image' as const, durationSeconds: null, source: 'registered' as const,
      entry: { file: 'import.png', type: 'image/png' }, mediaSelection: { asset: 'import-image',
        generation_id: 'generation', variant_id: 'variant', object_id: `sha256:${'a'.repeat(64)}`, catalog_digest: `sha256:${'b'.repeat(64)}` },
    } } };
}

describe('upstream local document handoff', () => {
  it('retains the upstream video preview whose row lacks the hold required by Python media add', async () => {
    const env = await environment();
    const current = await buildTimelineData(env.source.config, env.source.registry);
    const command = { type: 'place-prepared-media' as const, payload: { at: 0, trackId: 'V1', asset: {
      assetKey: 'import-video', mediaType: 'video' as const, durationSeconds: 3, source: 'registered' as const,
      entry: { file: 'import.mp4', type: 'video/mp4', duration: 3 }, mediaSelection: { asset: 'import-video',
        generation_id: 'generation', variant_id: 'variant', object_id: `sha256:${'a'.repeat(64)}`, catalog_digest: `sha256:${'b'.repeat(64)}` },
    } } };
    const preview = applyPreparedMediaCommand(current, command)!;
    const row = preview.nextData.config.clips[0];
    expect(row).toMatchObject({ from: 0, to: 3, asset: 'import-video' });
    expect(row.hold).toBeUndefined();
    await expect(env.handoff.capture({ ...env.source, config: preview.nextData.config, registry: preview.nextData.registry },
      { kind: 'prepared-media', config: env.source.config, registry: env.source.registry, clipId: row.id, command }))
      .rejects.toThrow('Only an image can be added');
    await expect(env.handoff.capture({ ...env.source, config: preview.nextData.config, registry: preview.nextData.registry }))
      .rejects.toThrow("was not picked from the project's media");
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    expect((await env.outboxes.list(env.scope))[0].intents).toEqual([]);
    expect(env.send).not.toHaveBeenCalled();
    await env.session.dispose();
  });

  it('allows a valid edit after a refused media gesture has been discarded', async () => {
    const env = await environment();
    const prepared = preparedImageCommand();
    const { mediaSelection: _selection, ...asset } = prepared.payload.asset;
    const command = { ...prepared, payload: { ...prepared.payload, asset } };
    const refused = structuredClone(env.source);
    refused.config.clips.push({ id: 'refused', track: 'V1', at: 0, hold: 2, clipType: 'hold', asset: 'import-image' });
    refused.registry.assets['import-image'] = command.payload.asset.entry;
    await expect(env.handoff.capture(refused, { kind: 'prepared-media', config: env.source.config,
      registry: env.source.registry, clipId: 'refused', command })).rejects.toThrow("was not picked from the project's media");
    // Discard the refused preview and author a fresh ordinary edit from the
    // unchanged canonical source, using the same mounted handoff.
    const valid = structuredClone(env.source);
    valid.config.tracks[0].label = 'After discard';
    await expect(env.handoff.capture(valid)).resolves.toBeUndefined();
    expect((await env.outboxes.list(env.scope))[0].intents).toHaveLength(1);
    await env.session.dispose();
  });

  it('persists an image file drop after removing its transient uploading skeleton', async () => {
    const env = await environment(false, false, ['authored'], undefined, undefined, false, false, false, true);
    const current = await buildTimelineData(env.source.config, env.source.registry);
    const skeletonId = 'uploading-test-drop';
    current.rows[0].actions.push({ id: skeletonId, start: 0, end: 2, effectId: `effect-${skeletonId}` });
    current.meta[skeletonId] = { asset: 'uploading:drop.png', track: 'V1', clipType: 'hold', hold: 2 };
    const command = { type: 'place-prepared-media' as const, payload: { at: 0, trackId: 'V1', removeClipId: skeletonId, asset: {
      assetKey: 'import-image', mediaType: 'image' as const, durationSeconds: null, source: 'registered' as const,
      entry: { file: 'import.png', type: 'image/png' }, mediaSelection: { asset: 'import-image',
        generation_id: 'generation', variant_id: 'variant', object_id: `sha256:${'a'.repeat(64)}`, catalog_digest: `sha256:${'b'.repeat(64)}` },
    } } };
    const preview = applyPreparedMediaCommand(current, command)!;
    const row = preview.nextData.config.clips[0];
    await env.handoff.capture({ ...env.source, config: preview.nextData.config, registry: preview.nextData.registry },
      { kind: 'prepared-media', config: env.source.config, registry: env.source.registry, clipId: row.id, command });
    const [stored] = await env.outboxes.list(env.scope);
    expect(stored.intents[0].payload).toMatchObject({ commands: [
      { op: 'clip.add-media', args: { row: { id: row.id, asset: 'import-image' } } },
    ] });
    expect(env.session.getDocument()).toMatchObject({ parent_revision: { payload: { config: { clips: [
      { id: row.id, asset: 'import-image' },
    ] } } } });
    await env.session.dispose();
  });

  it('proves the mounted command caller rejects an unknown uploading id before handoff', async () => {
    const env = await environment(false, false, ['authored'], undefined, undefined, false, false, false, true);
    const current = await buildTimelineData(env.source.config, env.source.registry, undefined, 1, undefined, env.source.head);
    const skeletonId = 'uploading-1729800000000-test';
    current.rows[0].actions.push({ id: skeletonId, start: 0, end: 2, effectId: `effect-${skeletonId}` });
    current.meta[skeletonId] = { asset: 'uploading:drop.png', track: 'V1', clipType: 'hold', hold: 2 };
    const eventBus = new TimelineEventBus();
    let capture: Promise<void> | undefined;
    const offSave = eventBus.on('scheduleSave', (next, options) => {
      capture = env.handoff.capture({ config: next.config, registry: next.registry, head: next.head }, options?.gestureBasis);
    });
    const lostEdit = vi.fn();
    const offLost = eventBus.on('lostEdit', lostEdit);
    const mounted = renderHook(() => useTimelineCommit({ eventBus, initialData: current,
      lastSavedSignatureRef: { current: current.stableSignature } }));
    try {
      act(() => mounted.result.current.applyEdit({ type: 'prepared-media', command: preparedImageCommand(skeletonId) }, { semantic: true }));
      await expect(capture).resolves.toBeUndefined();

      const beforeUnknown = mounted.result.current.dataRef.current;
      act(() => mounted.result.current.applyEdit({ type: 'prepared-media', command: preparedImageCommand('uploading-not-present') }, { semantic: true }));
      expect(mounted.result.current.dataRef.current).toBe(beforeUnknown);
      expect(lostEdit).toHaveBeenCalledOnce();
    } finally {
      offLost(); offSave(); mounted.unmount(); await env.session.dispose();
    }
  });

  it.each([
    ['an authored parent id with the transient prefix', false, ['uploading-authored'], 'uploading-authored'],
    ['a child-owned visual track id with the transient prefix', true, ['authored'], 'uploading-child-title'],
  ])('refuses prepared media cleanup of %s', async (_label, children, rawIds, removeClipId) => {
    const env = await environment(children, true, rawIds, undefined, undefined, false, false, false, true);
    const command = preparedImageCommand(removeClipId);
    command.payload.at = 3;
    const next = structuredClone(env.source);
    next.config.clips = next.config.clips.filter(clip => clip.id !== removeClipId);
    next.config.clips.push({ id: 'imported-image', track: 'V1', at: 3, hold: 5, clipType: 'hold', asset: 'import-image' });
    next.registry.assets['import-image'] = { file: 'import.png', type: 'image/png' };
    await expect(env.handoff.capture(next,
      { kind: 'prepared-media', config: env.source.config, registry: env.source.registry, clipId: 'imported-image', command }))
      .rejects.toThrow();
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    expect((await env.outboxes.list(env.scope))[0].intents).toEqual([]);
    await env.session.dispose();
  });

  it('refuses a restored media draft without its semantic selection instead of encoding doc.patch', async () => {
    contractFixture.digest = CURRENT_V2_DIGEST;
    const env = await environment();
    const next = structuredClone(env.source);
    next.config.clips = [{ id: 'restored', track: 'V1', at: 0, hold: 2, clipType: 'media', asset: 'new-media' }];
    next.registry.assets['new-media'] = { file: 'import.png', type: 'image/png' };
    await expect(env.handoff.capture(next)).rejects.toThrow("was not picked from the project's media");
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    expect((await env.outboxes.list(env.scope))[0].intents).toEqual([]);
    expect(env.send).not.toHaveBeenCalled();
    await env.session.dispose();
  });

  it.each([
    ['head', 'capture-input-head-unavailable', 'original verified authoring head is unavailable'],
    ['source', 'source-parent-mismatch', 'upstream source differs from the verified authored parent'],
    ['children', 'child-ownership-unavailable', "Can't change a clip on, or move one onto, a track that holds shots yet. Use another track."],
    ['gesture', 'gesture-basis-mismatch', 'The timeline changed while you were editing. Try the change again.'],
    ['selected clip', 'gesture-clip-ambiguous', 'gesture selected clip has no unique authored binding'],
    ['trim', 'trim-operands-unavailable', 'This trim is missing the clip or its neighbours. Try trimming again.'],
    ['mirror', 'parent-mirror-mismatch', 'contradictory parent clips mirror'],
    ['nonfinite', 'operation-rejected', 'Outbox values must be finite JSON'],
  ])('observes the existing %s capture guard with identical enabled/disabled rejection behavior', async (kind, code, message) => {
    const outcomes: Array<{ message: string; document: unknown; intents: unknown }> = [];
    for (const enabled of [false, true]) {
      vi.stubGlobal('__timelineSaveDiagnosticsEnabled', enabled);
      const env = await environment(kind === 'children', true);
      let handoff = env.handoff;
      const next = structuredClone(env.source);
      const gesture = structuredClone({ kind: 'trim' as const, clipId: 'authored', patch: { hold: 3 },
        config: env.source.config, registry: env.source.registry });
      if (kind === 'head') next.head!.headRevisionId = 'other';
      if (kind === 'source') {
        const source = structuredClone(env.source);
        source.config.clips[0].at = 9;
        handoff = createTimelineLocalSaveHandoff({ initial: env.initial, source, session: env.session, adopted: env.receipt });
      }
      if (kind === 'gesture') gesture.config.clips[0].at = 9;
      if (kind === 'selected clip') gesture.clipId = 'missing';
      if (kind === 'trim') gesture.patch = {} as typeof gesture.patch;
      if (kind === 'nonfinite') next.config.clips[0].hold = NaN;
      if (kind === 'children') next.config.clips[0].hold = 3;
      if (kind === 'mirror') {
        env.initial.canonicalDocument.parent_revision.payload.clips = [];
        const document = toOutboxJson(env.initial.canonicalDocument);
        vi.spyOn(env.session, 'getDocument').mockReturnValue(document);
        handoff = createTimelineLocalSaveHandoff({ initial: env.initial, source: env.source, session: env.session, adopted: env.receipt });
      }
      const reject = vi.spyOn(Promise, 'reject');
      // A trim or split on a timeline with shots is proven by its expected diff; an edit that names no gesture must stay off shot tracks.
      const error = await handoff.capture(next, kind === 'children' ? undefined : gesture).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(kind === 'head' ? TimelineVersionConflictError : TimelineSaveError);
      expect(error).toHaveProperty('message', `Local document save retained: ${message}`);
      // This is the exact error passed to the existing Promise.reject boundary.
      expect(reject.mock.calls.some(([original]) => original === error)).toBe(true);
      reject.mockRestore();
      const descriptors = Object.getOwnPropertyDescriptors(error);
      const dispatch = vi.spyOn(window, 'dispatchEvent').mockReturnValue(true);
      emitTimelineSaveDiagnostic('capture-rejected', () => ({ error }));
      if (enabled) expect((dispatch.mock.lastCall![0] as CustomEvent).detail).toMatchObject({
        errorCode: code, errorClass: kind === 'nonfinite' ? 'UNKNOWN' : kind === 'head' ? 'TimelineVersionConflictError' : 'TimelineSaveError' });
      else expect(dispatch).not.toHaveBeenCalled();
      expect(Object.getOwnPropertyDescriptors(error)).toEqual(descriptors);
      dispatch.mockRestore();
      expect(env.send).not.toHaveBeenCalled();
      const [stored] = await env.outboxes.list(env.scope);
      expect(stored.intents).toHaveLength(0);
      expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
      outcomes.push({ message: (error as Error).message, document: env.session.getDocument(), intents: stored.intents });
      await env.session.dispose();
    }
    expect(outcomes[1]).toEqual(outcomes[0]);
  });

  it.each([false, true])('clears only selected parent transitions with full child closure (topLevel=%s)', async (topLevel) => {
    contractFixture.digest = CURRENT_V2_DIGEST;
    const env = await environment(true, true, ['authored', 'sibling', 'untouched'], undefined, undefined, topLevel, true);
    const before = structuredClone(env.initial.canonicalDocument);
    const next = structuredClone(env.source);
    next.config.clips = next.config.clips.map(clip => clip.id === 'untouched' ? clip : { ...clip, transition: undefined });
    await env.handoff.capture(next, { kind: 'transition-clear', clipId: 'authored', clipIds: ['authored', 'sibling'],
      config: env.source.config, registry: env.source.registry });
    const [stored] = await env.outboxes.list(env.scope);
    expect(stored.intents).toHaveLength(1);
    const intent = stored.intents[0].payload.documentIntent as { reads: unknown[]; step: { reads: unknown[] } };
    expect(intent).toMatchObject({ merge: 'fields', roots: [{ ref: 'parent' }] });
    const after = structuredClone(before);
    for (const key of ['authored', 'sibling']) {
      for (const list of [after.parent_revision.payload.clips, after.parent_revision.payload.config.clips]) {
        if (Array.isArray(list)) delete (list.find(row => row.id === key) as Record<string, unknown>).transition;
      }
    }
    expect(env.session.getDocument()).toEqual(after);
    expect(intent.reads).toContainEqual({ kind: 'field', ref: 'parent',
      path: [...(topLevel ? [] : ['config']), 'clips', 'id:authored', 'transition'],
      state: { state: 'present', value: { type: 'crossfade', duration: 0.5, opaque: null } } });
    expect(intent.step.reads).toEqual(intent.reads);
    await env.session.dispose();
  });

  it('removes selected raw null transitions and keeps absent transitions absent across dependent clears', async () => {
    const env = await environment(true, true, ['authored', 'sibling', 'untouched'], undefined, undefined, true, 'null');
    const next = structuredClone(env.source);
    delete next.config.clips[0].transition;
    await env.handoff.capture(next, { kind: 'transition-clear', clipId: 'authored', clipIds: ['authored'],
      config: env.source.config, registry: env.source.registry });
    const expected = structuredClone(env.initial.canonicalDocument);
    delete (expected.parent_revision.payload.clips as Array<Record<string, unknown>>)[0].transition;
    expect(env.session.getDocument()).toEqual(expected);
    const absent = structuredClone(next);
    await env.handoff.capture(absent, { kind: 'transition-clear', clipId: 'untouched', clipIds: ['untouched'],
      config: next.config, registry: next.registry });
    expect(env.session.getDocument()).toEqual(expected);
    expect((await env.outboxes.list(env.scope))[0].intents).toHaveLength(1);
    await env.session.dispose();
  });

  for (const kind of ['move', 'transition-clear'] as const) {
    it.each(['sibling', 'track', 'registry', 'bundle', 'output', 'opaque', 'child', 'stale', 'pinned'] as const)(
      `refuses ${kind} carrying an unrelated %s change or selection`, async changed => {
        const env = await environment(true, true, ['authored', 'sibling'], undefined, undefined, false, true, changed === 'pinned');
        const next = structuredClone(env.source);
        const basis = structuredClone({ kind, clipId: 'authored', clipIds: ['authored'], trackId: 'V1',
          config: env.source.config, registry: env.source.registry });
        if (kind === 'move') next.config.clips[0].at = 5;
        else next.config.clips[0].transition = undefined;
        if (changed === 'sibling') next.config.clips[1].at = 7;
        if (changed === 'track') next.config.tracks![0].label = 'unexpected';
        if (changed === 'registry') next.registry.assets.unrelated = { file: 'unexpected.png' };
        if (changed === 'bundle') next.bundle = { schema_version: 1, itemsBySchemaRef: {} };
        if (changed === 'output') next.config.output.fps = 60;
        if (changed === 'opaque') Object.assign(next.config.clips[0], { opaque: { keep: false } });
        if (changed === 'child') { basis.clipId = 'child-title'; basis.clipIds = ['child-title']; }
        if (changed === 'stale') basis.config.clips[0].at = 12;
        await expect(env.handoff.capture(next, basis)).rejects.toBeInstanceOf(TimelineSaveError);
        expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
        expect((await env.outboxes.list(env.scope))[0].intents).toEqual([]);
        expect(env.send).not.toHaveBeenCalled();
        await env.session.dispose();
      });
  }

  it.each([[], ['authored', 'authored'], ['sibling'], ['authored', 'child-title']].map(clipIds => ({ clipIds })))('refuses an ambiguous transition clear selection $clipIds', async ({ clipIds }) => {
    const env = await environment(true, true, ['authored', 'sibling'], undefined, undefined, false, true);
    const next = structuredClone(env.source);
    next.config.clips[0].transition = undefined;
    await expect(env.handoff.capture(next, { kind: 'transition-clear', clipId: 'authored', clipIds,
      config: env.source.config, registry: env.source.registry })).rejects.toThrow('authored parent binding');
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    expect((await env.outboxes.list(env.scope))[0].intents).toEqual([]);
    await env.session.dispose();
  });

  // The reads a dependent intent carries are compared by the Runtime with the document its predecessor produced,
  // where it may hold a registry entry in a thinner form than this optimistic copy (media-bound add, 18 Nov clip-2).
  type DeclaredRead = { kind: string; path: string[]; state?: { state: string; value?: unknown } };
  const serverState = (payload: Record<string, unknown>, path: string[]) => {
    // Runtime resolves config/registry to the top-level raw registry when there is no mirror.
    let node: unknown = path[0] === 'config' && path[1] === 'registry' ? payload.registry : payload.config;
    for (const key of path.slice(path[1] === 'registry' ? 2 : 1)) {
      if (Array.isArray(node) && key.startsWith('id:')) node = node.find((item) => (item as { id?: string }).id === key.slice(3));
      else node = node !== null && typeof node === 'object' && Object.prototype.hasOwnProperty.call(node, key) ? (node as Record<string, unknown>)[key] : undefined;
      if (node === undefined) return { state: 'absent' };
    }
    return { state: 'present', value: node };
  };
  const mismatches = (reads: DeclaredRead[], payload: Record<string, unknown>) =>
    reads.filter((read) => read.kind === 'field' && JSON.stringify(serverState(payload, read.path)) !== JSON.stringify(read.state))
      .map((read) => read.path.join('/')).filter((path, index, all) => all.indexOf(path) === index);

  it.each([
    ['the server stores the entry thinner than the optimistic copy', { generationId: 'g', media_id: 'm', type: 'image', variantId: 'v' }, []],
    ['a changed duration still conflicts', { generationId: 'g', media_id: 'm', type: 'image', variantId: 'v', duration: 4 }, ['config/registry/assets/gen-asset/duration']],
  ] as const)('a dependent move declares only the registry duration, so %s', async (_name, serverEntry, expected) => {
    contractFixture.digest = CURRENT_V2_DIGEST;
    const optimistic = { file: '/api/runtime/v1/objects/sha256%3A1da7', media_id: 'm', content_sha256: 'sha256:1da7', type: 'image/png',
      generationId: 'g', variantId: 'v', metadata: { provenance: { tool: 'generate' } },
      ...(expected.length ? { duration: 8 } : {}) };
    const env = await environment(false, true, ['authored', 'sibling'], undefined,
      { key: 'gen-asset', registry: { assets: { 'gen-asset': optimistic } } });
    const move = (source: TimelineSaveSource) => structuredClone({ kind: 'move' as const, clipId: 'authored', trackId: 'V1',
      config: source.config, registry: source.registry });
    const a = structuredClone(env.source);
    a.config.clips[0].at = 5;
    await env.handoff.capture(a, move(env.source));
    const b = structuredClone(a);
    b.config.clips[0].at = 7;
    await env.handoff.capture(b, move(a));
    const [authored] = await env.outboxes.list(env.scope);
    const reads = (authored.intents[1].payload.documentIntent as { reads: DeclaredRead[] }).reads;
    const registryReads = reads.filter((read) => read.path.includes('registry'));
    expect(registryReads.length).toBeGreaterThan(0);
    for (const read of registryReads) expect(read.path).toEqual(['config', 'registry', 'assets', 'gen-asset', 'duration']);
    for (const field of ['file', 'content_sha256', 'metadata', 'type', 'media_id', 'generationId']) {
      expect(JSON.stringify(reads)).not.toContain(field === 'file' ? '/api/runtime' : field === 'type' ? 'image/png' : `"${field}"`);
    }
    // The server document after the predecessor: its payload with the registry entry in the server's form.
    const server = structuredClone((authored.intents[0].payload.after as unknown as typeof env.initial.canonicalDocument).parent_revision.payload) as Record<string, unknown>;
    (server.registry as { assets: Record<string, unknown> }).assets['gen-asset'] = serverEntry;
    expect(mismatches(reads, server)).toEqual(expected);
    await env.session.dispose();
  });

  it('a single-row clip removal with declared dependencies is one list.remove at the clips collection (Runtime 4c18af59 shape)', async () => {
    const env = await environment(false, true, ['authored', 'sibling'], { astrid: { group: 'pair' } });
    const next = structuredClone(env.source);
    next.config.clips = next.config.clips.filter((clip) => clip.id !== 'sibling');
    await env.handoff.capture(next);
    const [stored] = await env.outboxes.list(env.scope);
    const patch = (stored.intents[0].payload.documentIntent as { patch?: { changes: { op: string; path: string[]; id?: string }[] } }).patch
      ?? (stored.intents[0].payload.documentIntent as { changes?: { op: string; path: string[]; id?: string }[] });
    const changes = ('changes' in patch ? patch.changes : []) ?? [];
    expect(changes.filter((change) => change.op === 'list.remove')).toMatchObject([{ op: 'list.remove', path: ['clips'], id: 'sibling' }]);
    await env.session.dispose();
  });

  it('persists original parent move reads and sends the exact dependent request after lost ACK and restart', async () => {
    contractFixture.digest = CURRENT_V2_DIGEST;
    const env = await environment(false, true, ['authored', 'sibling']);
    const move = (source: TimelineSaveSource) => structuredClone({ kind: 'move' as const, clipId: 'authored', trackId: 'V1',
      config: source.config, registry: source.registry });
    const a = structuredClone(env.source);
    a.config.clips[0].at = 5;
    await env.handoff.capture(a, move(env.source));
    const b = structuredClone(a);
    b.config.clips[0].at = 7;
    await env.handoff.capture(b, move(a));
    const [authored] = await env.outboxes.list(env.scope);
    const originalB = structuredClone(authored.intents[1].payload);
    const intent = originalB.documentIntent as { reads: { kind: string; path: string[] }[] };
    expect(intent.merge).toBe('fields');
    expect(authored.intents[1].basis).toEqual({ after: authored.intents[0].id });
    expect(intent.reads).toContainEqual({ kind: 'field', ref: 'parent', path: ['config', 'clips', 'id:authored', 'at'],
      state: { state: 'present', value: 5 } });
    expect(intent.reads).toContainEqual({ kind: 'field', ref: 'parent', path: ['config', 'clips', 'id:sibling', 'hold'],
      state: { state: 'present', value: 2 } });
    expect(intent.reads).toContainEqual({ kind: 'collection', ref: 'parent', path: ['config', 'clips'],
      members: ['authored', 'sibling'], order: ['authored', 'sibling'] });
    expect(intent.reads).toContainEqual({ kind: 'field', ref: 'parent', path: ['config', 'tracks', 'id:V1', 'kind'],
      state: { state: 'present', value: 'visual' } });
    expect(intent.reads).toContainEqual({ kind: 'field', ref: 'parent', path: ['config', 'pinnedShotGroups'],
      state: { state: 'present', value: null } });
    expect(intent.reads.some((read) => read.kind === 'scope' || read.path.at(-1) === 'label'
      || read.path.join('/') === 'config/tracks')).toBe(false);
    env.prepareDisplay.mockImplementation(async (basis) => ({ document: toOutboxJson(basis.canonicalDocument), adopt() {} }));
    const sent: Parameters<Transport>[] = [];
    const client = new WorkspaceClient('http://runtime.test', 'token', async (...args) => {
      sent.push(args);
      throw new Error('Lost acknowledgement');
    });
    env.send.mockImplementationOnce(async () => {
      const response = acceptedCommit({ revision_id: 'r1', publication_id: 'p1' }, { revision_id: 'r0', publication_id: 'p0' });
      response.data.canonical_document = structuredClone(authored.intents[0].payload.after) as unknown as typeof env.initial.canonicalDocument;
      response.data.canonical_document.parent_revision.revision_id = 'r1';
      return { response, accepted: { revisionId: 'r1', publicationId: 'p1' }, canonicalDocument: response.data.canonical_document,
        receipt: response.receipt, graph: {} };
    }).mockImplementationOnce((request, key) => client.commitTimeline(env.scope.projectId, env.scope.timelineId, request, key));
    await expect(env.session.flush()).rejects.toThrow('unacknowledged');
    const [uncertain] = await env.outboxes.list(env.scope);
    const exact = uncertain.pending!.request;
    const request = JSON.parse(exact.body);
    expect(sent[0].slice(0, 2)).toEqual(['POST', exact.path]);
    expect(sent[0][2]['Idempotency-Key']).toBe(exact.key);
    expect(new TextDecoder().decode(sent[0][3])).toBe(exact.body);
    expect(request).toMatchObject({ api_version: 1, project_id: env.scope.projectId, timeline_id: env.scope.timelineId,
      base_revision_id: 'r1', base_publication_id: 'p1', label: 'Edit timeline', merge: 'fields', reads: intent.reads, dry_run: false,
      commands: [{ schema_version: 1, op: 'doc.patch', version: '1', select: null, created: [], args: { changes: [
        { op: 'set', ref: 'parent', path: ['clips', 'id:authored', 'at'], before: { state: 'present', value: 5 }, value: 7 },
      ] } }], steps: [{ intent: 'Move authored on V1', command_ordinals: [0] }] });
    expect(request.steps[0].patch).toEqual(request.commands[0].args.changes);
    expect(uncertain.intents[0].payload).toEqual(originalB);
    await env.session.dispose();
    const latest = structuredClone(env.initial);
    latest.head = { revisionId: 'agent-r', publicationId: 'agent-p' };
    latest.canonicalDocument.parent_revision.revision_id = 'agent-r';
    const config = latest.canonicalDocument.parent_revision.payload.config as unknown as TimelineConfig;
    config.tracks!.push({ id: 'independent-C', kind: 'visual' });
    config.tracks![0].label = 'Agent label';
    env.send.mockImplementationOnce(async (retry, key) => {
      expect(JSON.stringify(retry)).toBe(exact.body);
      expect(key).toBe(exact.key);
      return client.commitTimeline(env.scope.projectId, env.scope.timelineId, retry, key);
    });
    const recovered = await createLocalSaveSession({ scope: env.scope, initial: latest, document: toOutboxJson(latest.canonicalDocument),
      outboxes: env.outboxes, send: env.send, loadLatest: async () => latest, changed() {}, prepareDisplay: env.prepareDisplay });
    await recovered.recover(uncertain.ownerId);
    expect(recovered.getState().status).toBe('retry');
    expect(sent[1]).toEqual(sent[0]);
    expect((await env.outboxes.list(env.scope))[0].intents[0].payload).toEqual(originalB);
    expect(env.send).toHaveBeenCalledTimes(3);
    await recovered.dispose();
  });

  it('binds declared timing reads to the original input, preserves raw nulls, and refuses a stale gesture basis', async () => {
    const env = await environment(false, true);
    const original = structuredClone({ kind: 'trim' as const, clipId: 'authored', patch: { hold: 3 }, config: env.source.config, registry: env.source.registry });
    const next = structuredClone(env.source);
    next.config.clips[0].hold = 3;
    await env.handoff.capture(next, original);
    const [stored] = await env.outboxes.list(env.scope);
    const intent = stored.intents[0].payload.documentIntent as Record<string, unknown>;
    expect(intent.merge).toBe('fields');
    expect(intent.step).toMatchObject({ intent: 'Trim authored: {"hold":3}' });
    expect(intent.reads).toContainEqual({ kind: 'field', ref: 'parent', path: ['config', 'output', 'fps'],
      state: { state: 'absent' } });
    expect(intent.reads).toContainEqual({ kind: 'field', ref: 'parent', path: ['config', 'clips', 'id:authored', 'clipType'],
      state: { state: 'present', value: null } });
    expect(intent.reads).toContainEqual({ kind: 'field', ref: 'parent', path: ['config', 'clips', 'id:authored', 'asset'],
      state: { state: 'absent' } });
    expect(intent.reads).not.toContainEqual(expect.objectContaining({ kind: 'scope' }));
    expect(intent.reads).not.toContainEqual(expect.objectContaining({ path: ['config', 'pinnedShotGroups'] }));
    const stale = structuredClone(next);
    stale.config.clips[0].hold = 4;
    const document = env.session.getDocument();
    await expect(env.handoff.capture(stale, original)).rejects.toThrow('The timeline changed while you were editing');
    expect(env.session.getDocument()).toEqual(document);
    expect((await env.outboxes.list(env.scope))[0].intents).toHaveLength(1);
    await env.session.dispose();
  });

  it.each(['absent', 'null'] as const)('guards the raw %s assets ancestor instead of inventing a selected entry', async (layout) => {
    const rawRegistry = layout === 'null' ? { assets: null } : {};
    const env = await environment(false, true, ['authored'], undefined,
      { key: 'missing', registry: { assets: {} }, rawRegistry });
    const original = structuredClone({ kind: 'trim' as const, clipId: 'authored', patch: { hold: 1 },
      config: env.source.config, registry: env.source.registry });
    const next = structuredClone(env.source);
    next.config.clips[0].hold = 1;
    await env.handoff.capture(next, original);
    const [stored] = await env.outboxes.list(env.scope);
    expect(stored.intents[0].payload).toMatchObject({ documentIntent: { reads: expect.arrayContaining([
      { kind: 'field', ref: 'parent', path: ['config', 'registry', 'assets'],
        state: layout === 'null' ? { state: 'present', value: null } : { state: 'absent' } },
    ]) } });
    expect(env.session.getDocument()).toMatchObject({ parent_revision: { payload: { registry: rawRegistry } } });
    await env.session.dispose();
  });

  it('refuses a contradictory registry mirror before claiming normalized asset reads', async () => {
    const env = await environment(false, true, ['authored'], undefined,
      { key: 'media', registry: { assets: { media: { file: 'media.mp4' } } }, mirror: { assets: {} } });
    const next = structuredClone(env.source);
    next.config.clips[0].hold = 1;
    await expect(env.handoff.capture(next, { kind: 'trim', clipId: 'authored', patch: { hold: 1 },
      config: env.source.config, registry: env.source.registry })).rejects.toThrow('contradictory parent registry mirror');
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    expect(env.send).not.toHaveBeenCalled();
    await env.session.dispose();
  });

  it.each(['top-level', 'mirror', 'absent'] as const)('guards the exact selected registry entry at the normalized path: %s', async (layout) => {
    const media = { file: 'media.mp4', type: 'video/mp4', duration: 8, opaque: { keep: [null, false] }, optional: null };
    const registry = { assets: { ...(layout === 'absent' ? {} : { media }),
      unused: { file: 'other.mp4', type: 'video/mp4' } } };
    const env = await environment(false, true, ['authored', 'OTHERCLIP'], undefined,
      { key: 'media', registry, mirror: layout === 'mirror' });
    const original = structuredClone({ kind: 'trim' as const, clipId: 'authored', patch: { hold: 1 },
      config: env.source.config, registry: env.source.registry });
    const next = structuredClone(env.source);
    next.config.clips[0].hold = 1;
    await env.handoff.capture(next, original);
    const [stored] = await env.outboxes.list(env.scope);
    const intent = stored.intents[0].payload.documentIntent as { reads: { kind: string; path: string[] }[] };
    // Only what the edit consults: the entry's existence and its duration, never the rest of the entry.
    expect(intent.reads).toContainEqual(layout === 'absent'
      ? { kind: 'field', ref: 'parent', path: ['config', 'registry', 'assets', 'media'], state: { state: 'absent' } }
      : { kind: 'field', ref: 'parent', path: ['config', 'registry', 'assets', 'media', 'duration'], state: { state: 'present', value: 8 } });
    expect(intent.reads.some((read) => read.path.join('/') === 'config/registry/assets/media')).toBe(layout === 'absent');
    // A trim reads its same-track siblings like a move does, so a concurrent sibling move conflicts.
    expect(intent.reads).toContainEqual(expect.objectContaining({ kind: 'collection', path: ['config', 'clips'] }));
    expect(intent.reads).toContainEqual(expect.objectContaining({ kind: 'field', path: ['config', 'clips', 'id:OTHERCLIP', 'track'] }));
    expect(intent.reads.some((read) => read.path.includes('unused') || read.path.includes('tracks'))).toBe(false);
    expect(env.session.getDocument()).toMatchObject({ parent_revision: { payload: {
      config: { output: { resolution: null, file: null, opaque: { keep: null } }, pinnedShotGroups: null }, registry,
    } } });
    expect(intent.reads).toContainEqual({ kind: 'field', ref: 'parent', path: ['config', 'clips', 'id:authored', 'speed'],
      state: { state: 'absent' } });
    await env.session.dispose();
  });

  it('chains exact trim intent removals without clearing omitted opaque fields or restoring them on a partial edit', async () => {
    const env = await environment(false, true, ['authored'], {
      astrid: { for: 19, until: null, opaque: [null, false] }, 'org.example': { clear: null },
    });
    const moved = structuredClone(env.source);
    moved.config.clips[0].at = 1;
    await env.handoff.capture(moved);
    const trimmed = structuredClone(moved);
    trimmed.config.clips[0].hold = 1;
    trimmed.config.clips[0].app = { astrid: {} };
    await env.handoff.capture(trimmed);
    const expected = structuredClone(env.initial.canonicalDocument);
    for (const clips of [expected.parent_revision.payload.clips,
      (expected.parent_revision.payload.config as Record<string, unknown>).clips] as Record<string, unknown>[][]) {
      clips[0].at = 1;
      clips[0].hold = 1;
      clips[0].app = { astrid: { opaque: [null, false] }, 'org.example': { clear: null } };
    }
    expect(env.session.getDocument()).toEqual(expected);
    await env.handoff.capture(structuredClone(trimmed));
    const partial = structuredClone(trimmed);
    delete partial.config.clips[0].app;
    partial.config.clips[0].at = 2;
    await env.handoff.capture(partial);
    const [owner] = await env.outboxes.list(env.scope);
    expect(owner.intents).toHaveLength(3);
    expect(owner.intents[1].basis).toEqual({ after: owner.intents[0].id });
    expect(owner.intents[1].payload).toMatchObject({ documentIntent: { changes: [
      { op: 'set', ref: 'parent', path: ['clips', 'id:authored', 'hold'], before: { state: 'present', value: 2 }, value: 1 },
      { op: 'remove', ref: 'parent', path: ['clips', 'id:authored', 'app', 'astrid', 'for'], before: { state: 'present', value: 19 } },
      { op: 'remove', ref: 'parent', path: ['clips', 'id:authored', 'app', 'astrid', 'until'], before: { state: 'present', value: null } },
    ] } });
    expect(owner.intents[2].basis).toEqual({ after: owner.intents[1].id });
    expect(owner.intents[2].payload).toMatchObject({ documentIntent: { changes: [
      { op: 'set', ref: 'parent', path: ['clips', 'id:authored', 'at'], before: { state: 'present', value: 1 }, value: 2 },
    ] } });
    expect(env.session.getDocument()).toMatchObject({ parent_revision: { payload: {
      clips: [{ app: { astrid: { opaque: [null, false] }, 'org.example': { clear: null } } }],
    } } });
    await env.session.dispose();
  });

  it.each(['app', 'namespace'] as const)('preserves trim intent when a partial view omits the %s container', async (kind) => {
    const app = { astrid: { for: 19, until: null, opaque: [null, false] }, 'org.example': { clear: null } };
    const env = await environment(false, true, ['authored'], app);
    const next = structuredClone(env.source);
    if (kind === 'app') delete next.config.clips[0].app;
    else next.config.clips[0].app = { 'org.example': { clear: null } };
    next.config.clips[0].hold = 1;
    await env.handoff.capture(next);
    const [owner] = await env.outboxes.list(env.scope);
    expect(owner.intents[0].payload).toMatchObject({ documentIntent: { changes: [
      { op: 'set', ref: 'parent', path: ['clips', 'id:authored', 'hold'], before: { state: 'present', value: 2 }, value: 1 },
    ] } });
    expect(env.session.getDocument()).toMatchObject({ parent_revision: { payload: { clips: [{ app }] } } });
    await env.session.dispose();
  });

  it('keeps raw nulls, absence and opaque own keys through a real upstream projection and dependent edits', async () => {
    const env = await environment(false, true);
    const raw = structuredClone(env.initial.canonicalDocument);
    expect(env.source.config.output.resolution).toBe('1280x720');
    expect(env.source.config.pinnedShotGroups).toBeUndefined();
    expect(env.source.config.clips[0].clipType).toBe('hold');
    await env.handoff.capture(structuredClone(env.source));
    expect(env.session.getDocument()).toEqual(raw);
    expect((await env.outboxes.list(env.scope))[0].intents).toHaveLength(0);
    const moved = structuredClone(env.source);
    moved.config.clips[0].at = 1;
    await env.handoff.capture(moved);
    const trimmed = structuredClone(moved);
    trimmed.config.clips = [{ id: 'authored', track: 'V1', at: 1, hold: 1 }];
    await env.handoff.capture(trimmed);
    const expected = structuredClone(raw);
    for (const clips of [expected.parent_revision.payload.clips,
      (expected.parent_revision.payload.config as Record<string, unknown>).clips] as Record<string, unknown>[][]) {
      clips[0].at = 1;
      clips[0].hold = 1;
    }
    expect(env.session.getDocument()).toEqual(expected);
    const [owner] = await env.outboxes.list(env.scope);
    expect(owner.intents).toHaveLength(2);
    expect(owner.intents[1].basis).toEqual({ after: owner.intents[0].id });
    expect(owner.intents[1].payload).toMatchObject({ documentIntent: { changes: [
      { op: 'set', ref: 'parent', path: ['clips', 'id:authored', 'hold'], before: { state: 'present', value: 2 }, value: 1 },
    ] } });
    expect(owner.intents[1].payload).not.toHaveProperty('documentIntent.reads');
    const rebuilt = structuredClone(env.source);
    rebuilt.config.clips[0].at = 1;
    rebuilt.config.clips[0].hold = 1;
    await env.handoff.capture(rebuilt);
    expect(env.session.getDocument()).toEqual(expected);
    expect((await env.outboxes.list(env.scope))[0].intents).toHaveLength(2);
    await env.session.dispose();
  });

  it('refuses an ambiguous display container clear without changing the raw document or its dependent chain', async () => {
    const env = await environment(false, true);
    const next = structuredClone(env.source);
    next.config.output.resolution = undefined as unknown as string;
    await expect(env.handoff.capture(next)).rejects.toThrow('Clearing this value cannot be saved yet');
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    expect((await env.outboxes.list(env.scope))[0].intents).toHaveLength(0);
    const valid = structuredClone(env.source);
    valid.config.clips[0].hold = 3;
    await env.handoff.capture(valid);
    expect((await env.outboxes.list(env.scope))[0].intents).toHaveLength(1);
    await env.session.dispose();
  });

  it('refuses repaired display identities rather than using them to identify authored clips', async () => {
    const env = await environment(false, true, ['authored-dup-1', 'authored-dup-2']);
    expect(env.source.config.clips[0].id).toBe('authored');
    await expect(env.handoff.capture(env.source)).rejects.toThrow('authored clips identity changed in projection');
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    expect((await env.outboxes.list(env.scope))[0].intents).toHaveLength(0);
    await env.session.dispose();
  });

  it('maps authored source items and registry while preserving opaque parent data and omitting derived output', async () => {
    const env = await environment();
    const next: TimelineSaveSource = structuredClone(env.source);
    next.bundle = { schema_version: 1, itemsBySchemaRef: {} };
    next.registry = { assets: { media: { file: 'media.mp4', type: 'video/mp4' } } };
    await env.handoff.capture(next);
    const candidate = env.session.getDocument();
    expect(candidate).toMatchObject({ parent_revision: { payload: {
      unknown: { nested: ['value', null] }, config: { bundle: next.bundle }, registry: next.registry,
    } } });
    expect(candidate).not.toHaveProperty('parent_revision.payload.config.output');
    next.bundle.itemsBySchemaRef.changed = [];
    expect(env.session.getDocument()).toEqual(candidate);
    await expect(env.handoff.flush()).rejects.toThrow('generated v2 doc.patch contract');
    expect(env.receipt).not.toHaveBeenCalled();
    expect(env.send).not.toHaveBeenCalled();
    await env.session.dispose();
  });

  it('dispatches the original guarded doc.patch through the session when current v2 is supported', async () => {
    contractFixture.digest = CURRENT_V2_DIGEST;
    const env = await environment(false, true);
    const next = structuredClone(env.source);
    next.config.clips[0].at = 1;
    await env.handoff.capture(next);
    env.send.mockRejectedValueOnce(new Error('stop after request inspection'));

    await expect(env.handoff.flush()).rejects.toThrow('draft retained');
    expect(env.send).toHaveBeenCalledTimes(1);
    const [request] = env.send.mock.calls[0];
    expect(request).toMatchObject({
      base_revision_id: 'r0',
      base_publication_id: 'p0',
      label: 'Edit timeline',
      merge: 'atomic',
      dry_run: false,
      commands: [{ op: 'doc.patch', args: { changes: [{
        op: 'set', ref: 'parent', path: ['clips', 'id:authored', 'at'],
        before: { state: 'present', value: 0 }, value: 1,
      }] } }],
      steps: [{ intent: 'Save local editor changes', command_ordinals: [0] }],
    });
    expect(request.steps?.[0].patch).toEqual(request.commands[0].args.changes);
    expect(request).not.toHaveProperty('reads');
    expect(env.receipt).not.toHaveBeenCalled();
    await env.session.dispose();
  });

  it('refuses doc.patch before dispatch under the retired 0.2.14 digest', async () => {
    contractFixture.digest = 'sha256:9c9e746eb5138f5e92baf5bcd87e8598c6aa92597c92083956b24517c4071923';
    const env = await environment(false, true);
    const next = structuredClone(env.source);
    next.config.clips[0].at = 1;
    await env.handoff.capture(next);

    await expect(env.handoff.flush()).rejects.toThrow('generated v2 doc.patch contract');
    expect(env.send).not.toHaveBeenCalled();
    expect(env.receipt).not.toHaveBeenCalled();
    await env.session.dispose();
  });

  it.each(['missing publication', 'refreshed head', 'foreign timeline'] as const)('refuses %s instead of refreshing the authoring basis', async (kind) => {
    const env = await environment();
    const next = structuredClone(env.source);
    if (kind === 'missing publication') delete next.head!.headPublicationId;
    if (kind === 'refreshed head') next.head!.headRevisionId = 'newer-polled-r';
    if (kind === 'foreign timeline') next.head!.timelineId = 'other';
    await expect(env.handoff.capture(next)).rejects.toThrow('original verified authoring head');
    expect((await env.outboxes.list(env.scope))[0].intents).toHaveLength(0);
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    await env.session.dispose();
  });

  it('refuses flattened child/occurrence saves without reconstructing or changing the verified closure', async () => {
    const env = await environment(true);
    const next = structuredClone(env.source);
    next.config.clips = [{ id: 'display-child-title', track: 'V1', at: 0, hold: 2 }];
    await expect(env.handoff.capture(next)).rejects.toThrow("Can't change a clip on, or move one onto, a track that holds shots yet. Use another track.");
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    expect((await env.outboxes.list(env.scope))[0].intents).toHaveLength(0);
    await env.session.dispose();
  });

  it('retains source mismatches and invalid values without silently defaulting or laundering them', async () => {
    const env = await environment();
    const mismatch = createTimelineLocalSaveHandoff({ initial: env.initial, source: {
      ...env.source, config: { ...env.source.config, clips: [{ id: 'not-authored', track: 'V1', at: 0, hold: 1 }] },
    }, session: env.session, adopted: env.receipt });
    await expect(mismatch.capture(env.source)).rejects.toThrow('differs from the verified authored parent');
    const bad = structuredClone(env.source);
    bad.config.clips = [{ id: 'bad', track: 'V1', at: 0, hold: NaN }];
    await expect(env.handoff.capture(bad)).rejects.toThrow('finite JSON');
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    await env.session.dispose();
  });

  it('encodes explicit transition clearing as guarded removal and retains no-op captures without another intent', async () => {
    const env = await environment();
    const next = structuredClone(env.source);
    next.config.clips = [{ id: 'new', track: 'V1', at: 0, hold: 1, transition: { type: 'fade', duration: 0.1 },
      ...{ opaque: { keep: [null, false] } } }];
    await env.handoff.capture(next);
    await env.handoff.capture(structuredClone(next));
    const cleared = structuredClone(next);
    cleared.config.clips = [{ id: 'new', track: 'V1', at: 0, hold: 1, transition: undefined }];
    await env.handoff.capture(cleared);
    const [stored] = await env.outboxes.list(env.scope);
    expect(stored.intents).toHaveLength(2);
    expect(stored.intents[1].payload).toMatchObject({ documentIntent: {
      changes: [{ op: 'remove', ref: 'parent', path: ['clips', 'id:new', 'transition'],
        before: { state: 'present', value: next.config.clips[0].transition } }],
    } });
    expect(env.session.getDocument()).toMatchObject({ parent_revision: { payload: {
      clips: [{ id: 'new', opaque: { keep: [null, false] } }],
    } } });
    await env.session.dispose();
  });

  it('persists a parent track-label rename beside child shots and changes only that track label', async () => {
    const env = await environment(true, true, ['authored', 'sibling'], undefined, undefined, false, true);
    const trackId = env.source.config.tracks![0].id;
    const next = structuredClone(env.source);
    next.config.tracks![0].label = 'Renamed track';
    await env.handoff.capture(next, structuredClone({ kind: 'track-label' as const, trackId, label: 'Renamed track',
      config: env.source.config, registry: env.source.registry }));
    const [stored] = await env.outboxes.list(env.scope);
    expect(stored.intents).toHaveLength(1);
    expect(env.session.getDocument()).toMatchObject({ parent_revision: { payload: {
      config: { tracks: expect.arrayContaining([expect.objectContaining({ id: trackId, label: 'Renamed track' })]) },
    } } });
    // The children are the authored ones, untouched by the rename.
    expect(env.session.getDocument().shot_revisions).toEqual(env.initial.canonicalDocument.shot_revisions);
    expect(env.session.getDocument().internal_timeline_revisions).toEqual(env.initial.canonicalDocument.internal_timeline_revisions);
    await env.session.dispose();
  });

  it('refuses a track-label gesture that also changes another field, even beside child shots', async () => {
    const env = await environment(true, true, ['authored', 'sibling'], undefined, undefined, false, true);
    const next = structuredClone(env.source);
    next.config.tracks![0].label = 'Renamed track';
    next.config.output.fps = 60;
    await expect(env.handoff.capture(next, structuredClone({ kind: 'track-label' as const,
      trackId: env.source.config.tracks![0].id, label: 'Renamed track', config: env.source.config, registry: env.source.registry })))
      .rejects.toThrow('Renaming this track would change more than its name');
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    expect((await env.outboxes.list(env.scope))[0].intents).toEqual([]);
    expect(env.send).not.toHaveBeenCalled();
    await env.session.dispose();
  });

  it('refuses a track-label gesture that names no unique authored track', async () => {
    const env = await environment(true, true, ['authored', 'sibling'], undefined, undefined, false, true);
    const next = structuredClone(env.source);
    next.config.tracks![0].label = 'Renamed track';
    await expect(env.handoff.capture(next, structuredClone({ kind: 'track-label' as const, trackId: 'no-such-track',
      label: 'Renamed track', config: env.source.config, registry: env.source.registry })))
      .rejects.toThrow('track label binds no unique authored track');
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    await env.session.dispose();
  });

  it('saves a track-label change without its own gesture beside child shots, leaving the shot closure as it was', async () => {
    const env = await environment(true, true, ['authored', 'sibling'], undefined, undefined, false, true);
    const next = structuredClone(env.source);
    next.config.tracks![0].label = 'Renamed track';
    await env.handoff.capture(next);
    const document = env.session.getDocument() as unknown as typeof env.initial.canonicalDocument;
    expect(document.parent_revision.payload.config.tracks[0].label).toBe('Renamed track');
    expect(document.shot_revisions).toEqual(env.initial.canonicalDocument.shot_revisions);
    expect(document.internal_timeline_revisions).toEqual(env.initial.canonicalDocument.internal_timeline_revisions);
    await env.session.dispose();
  });
});


it('captures verified parent element apply/remove while retaining raw children and sibling bytes', async () => {
  contractFixture.digest = CURRENT_V2_DIGEST;
  const env = await environment(true, true, ['authored', 'sibling']);
  const context = buildAstridAgentElementContext({ astridEffects: ASTRID_EFFECT_CATALOG });
  const entry = context.catalog.find(item => item.id === 'text-card' && item.packId === 'rendering')!;
  const operation = { name: 'timeline.apply_element' as const, project: 'project-commit', timeline: 'timeline-commit', expected_version: 1,
    clip_id: 'authored', placement: 'clip' as const, element: { id: entry.id, kind: entry.kind, revision: entry.revision, packId: entry.packId }, params: { color: 'red' } };
  const next = { ...env.source, config: applyTimelineOperation(context, env.source.config, operation) };
  await env.handoff.capture(next, { kind: 'element', config: env.source.config, registry: env.source.registry, clipId: 'authored', operation, context });
  const document = env.session.getDocument() as unknown as typeof env.initial.canonicalDocument;
  expect(document.shot_revisions).toEqual(env.initial.canonicalDocument.shot_revisions);
  expect(document.internal_timeline_revisions).toEqual(env.initial.canonicalDocument.internal_timeline_revisions);
  expect(document.parent_revision.payload.occurrences).toEqual(env.initial.canonicalDocument.parent_revision.payload.occurrences);
  expect(document.parent_revision.payload.config.clips[1]).toEqual(env.initial.canonicalDocument.parent_revision.payload.config.clips[1]);
  expect(document.parent_revision.payload.config.clips[0]).toMatchObject({ elementRef: operation.element, opaque: { keep: null }, clipType: null });
  const remove = { name: 'timeline.remove_element' as const, project: operation.project, timeline: operation.timeline, expected_version: 1, clip_id: 'authored' };
  const removed = { ...next, config: applyTimelineOperation(context, next.config, remove) };
  await env.handoff.capture(removed, { kind: 'element', config: next.config, registry: next.registry, clipId: 'authored', operation: remove, context });
  const final = env.session.getDocument() as unknown as typeof env.initial.canonicalDocument;
  expect(final.parent_revision.payload.config.clips[0]).not.toHaveProperty('elementRef');
  expect(final.shot_revisions).toEqual(document.shot_revisions);
  const [stored] = await env.outboxes.list(env.scope);
  expect(stored.intents).toHaveLength(2);
  expect(stored.intents[1].basis).toEqual({ after: stored.intents[0].id });
  expect(stored.intents[0].payload.documentIntent).toMatchObject({ merge: 'atomic', reads: expect.any(Array), step: { reads: expect.any(Array) } });
  await env.session.dispose();
});

it.each(['registry', 'bundle', 'flattened child'] as const)('refuses an element capture with changed %s provenance', async changed => {
  const env = await environment(true, true);
  const context = buildAstridAgentElementContext({});
  const operation = { name: 'timeline.set_clip_fade' as const, project: 'project-commit', timeline: 'timeline-commit', expected_version: 1, clip_id: 'authored', fade_in: 0.25 };
  const source = structuredClone(env.source);
  if (changed === 'flattened child') source.config.clips.push({ id: 'child-title', track: 'V1', at: 0, hold: 1 });
  const next = { ...source, config: applyTimelineOperation(context, source.config, operation) };
  if (changed === 'registry') next.registry = { assets: { injected: { file: 'new.png' } } };
  if (changed === 'bundle') next.bundle = { schema_version: 1, itemsBySchemaRef: {} };
  await expect(env.handoff.capture(next, { kind: 'element', config: source.config, registry: source.registry, clipId: 'authored', operation, context })).rejects.toThrow();
  expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
  expect((await env.outboxes.list(env.scope))[0].intents).toEqual([]);
  expect(env.send).not.toHaveBeenCalled();
  await env.session.dispose();
});


it.each([false, true])('binds top-level parent element clips and refuses an incomplete mounted view: %s', async missing => {
  const env = await environment(true, true, ['authored', 'sibling'], undefined, undefined, true);
  const source = structuredClone(env.source);
  if (missing) source.config.clips = [];
  const handoff = createTimelineLocalSaveHandoff({ initial: env.initial, source, session: env.session, adopted: env.receipt });
  const context = buildAstridAgentElementContext({});
  const operation = { name: 'timeline.set_clip_fade' as const, project: 'project-commit', timeline: 'timeline-commit', expected_version: 1, clip_id: 'authored', fade_in: 0.25 };
  const next = { ...source, config: missing ? env.source.config : applyTimelineOperation(context, source.config, operation) };
  const capture = handoff.capture(next, { kind: 'element', config: source.config, registry: source.registry, clipId: 'authored', operation, context });
  if (missing) {
    await expect(capture).rejects.toThrow('not present in the mounted source');
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
  } else {
    await capture;
    const document = env.session.getDocument() as unknown as typeof env.initial.canonicalDocument;
    expect(document.parent_revision.payload.config).not.toHaveProperty('clips');
    expect(document.parent_revision.payload.clips[0]).toMatchObject({ id: 'authored', entrance: { type: 'fade', duration: 0.25 } });
    expect(document.parent_revision.payload.clips[1]).toEqual(env.initial.canonicalDocument.parent_revision.payload.clips[1]);
    expect(document.shot_revisions).toEqual(env.initial.canonicalDocument.shot_revisions);
  }
  await env.session.dispose();
});


it.each(['valid', 'missing owner', 'wrong owner', 'stale selection', 'child selection', 'missing head', 'stale head'] as const)(
  'saves or refuses the real element parameter callback on an occurrence-bearing local chain: %s', async control => {
  contractFixture.digest = CURRENT_V2_DIGEST;
  const env = await environment(true, 'property', ['authored', 'sibling']);
  const context = buildAstridAgentElementContext({ astridEffects: ASTRID_EFFECT_CATALOG });
  const entry = context.catalog.find(item => item.id === 'text-card' && item.packId === 'rendering')!;
  const element = { id: entry.id, kind: entry.kind, revision: entry.revision, packId: entry.packId };
  const apply = { name: 'timeline.apply_element' as const, project: 'project-commit', timeline: 'timeline-commit', expected_version: 1,
    clip_id: 'authored', placement: 'clip' as const, element, params: { selectedSegmentIndex: 2, future: 'keep' } };
  let original = { ...env.source, config: applyTimelineOperation(context, env.source.config, apply), config_version: 1 };
  await env.handoff.capture(original, { kind: 'element', config: env.source.config, registry: env.source.registry, clipId: 'authored', operation: apply, context });
  const routes: ElementTimelineRoutes = { get: async () => original, save: vi.fn(async (_id, input) => {
    await env.handoff.capture({ ...original, config: input.config as TimelineConfig, registry: input.registry as AssetRegistry }, {
      kind: 'element', config: original.config, registry: original.registry, clipId: 'authored', operation: input.operation!, context: input.context!,
    });
    original = { ...original, config: input.config as TimelineConfig };
    return original;
  }) };
  const adapter = new AstridElementOperationAdapter(context, routes, 'project-commit', {
    timelineId: 'timeline-commit', assertAuthority: () => {}, getHead: () => original.head,
  });
  propertyOwner.context = { tool: 'video-editor', projectId: 'project-commit', projectSlug: 'project-commit', timelineId: 'timeline-commit', timelineName: null,
    timelineSummary: { configVersion: 1, trackCount: 1, clipCount: 2, assetCount: 0, duration: 4 },
    elementContext: { ...context, selectedClips: [{ id: 'authored', trackId: 'V1', at: 0, duration: 2, elementRef: element,
      params: original.config.clips[0].params, scope: 'parent-timeline' }] }, elementOperationAdapter: adapter };
  propertyOwner.descriptors = [{ ...element, componentPath: 'packs/text-card', schema: { properties: { selectedSegmentIndex: { type: 'number', title: 'Selected Segment Index' } } } }];
  const data = await buildTimelineData(original.config, original.registry);
  data.head = original.head;
  data.configVersion = 1;
  if (control === 'missing owner') propertyOwner.context = null;
  if (control === 'wrong owner') propertyOwner.context!.projectId = 'another-project';
  if (control === 'stale selection') propertyOwner.context!.elementContext!.selectedClips = [{ ...propertyOwner.context!.elementContext!.selectedClips[0], elementRef: { ...element, revision: 'stale' } }];
  if (control === 'child selection') propertyOwner.context!.elementContext!.selectedClips = [{ ...propertyOwner.context!.elementContext!.selectedClips[0], scope: 'child-shot' }];
  if (control === 'missing head') data.head = undefined;
  if (control === 'stale head') data.head = { ...original.head!, headPublicationId: 'another-publication' };
  const beforeGesture = structuredClone(env.session.getDocument());
  const eventBus = new TimelineEventBus();
  let captured: Promise<void> | undefined;
  eventBus.on('scheduleSave', (next, options) => {
    captured = env.handoff.capture({ config: next.config, registry: next.registry, head: next.head }, options?.gestureBasis);
    void captured.catch(() => {});
  });
  const hook = renderHook(() => {
    const commit = useTimelineCommit({ initialData: data, eventBus, lastSavedSignatureRef: { current: data.signature } });
    return useClipEditing({ dataRef: commit.dataRef, resolvedConfig: commit.data?.resolvedConfig ?? null, selectedClipId: 'authored',
      selectedTrack: null, currentTime: 0, selectClip: vi.fn(), setSelectedTrackId: commit.setSelectedTrackId, applyEdit: (mutation, options) => {
        if (options?.gestureBasis?.kind === 'element') {
          adapter.updateContext(options.gestureBasis.context);
          captured = saveElementParameterEdit(commit.dataRef.current!, mutation, options.gestureBasis, routes, 'timeline-commit', adapter.captureForTurn()).then(() => {});
          void captured.catch(() => {});
        } else commit.applyEdit(mutation, options);
      } });
  });
  const form = render(createElement(AstridElementParams, { clip: data.resolvedConfig.clips[0], registry: data.resolvedConfig.registry,
    onChange: patch => hook.result.current.handleSelectedClipChange(patch, propertyOwner.context) }));
  act(() => { fireEvent.change(screen.getByLabelText('Selected Segment Index'), { target: { value: '1' } }); fireEvent.click(screen.getByTestId('astrid-element-accept')); });
  if (control === 'stale head') {
    expect(captured).toBeDefined();
    await expect(captured).rejects.toThrow('Element parameter owner changed');
    expect(env.session.getDocument()).toEqual(beforeGesture);
    expect((await env.outboxes.list(env.scope))[0].intents).toHaveLength(1);
    form.unmount(); hook.unmount();
    await env.session.dispose();
    return;
  }
  if (control !== 'valid') {
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(routes.save).not.toHaveBeenCalled();
    expect(captured).toBeUndefined();
    expect(env.session.getDocument()).toEqual(beforeGesture);
    expect((await env.outboxes.list(env.scope))[0].intents).toHaveLength(1);
    expect(env.send).not.toHaveBeenCalled();
    form.unmount(); hook.unmount();
    await env.session.dispose();
    return;
  }
  expect(captured).toBeDefined();
  await captured;
  expect(routes.save).toHaveBeenCalledTimes(1);
  const final = env.session.getDocument() as unknown as typeof env.initial.canonicalDocument;
  expect(final.parent_revision.payload.config.clips[0].params).toEqual({ selectedSegmentIndex: 1, future: 'keep' });
  expect(final.parent_revision.payload.config.clips[1]).toEqual(env.initial.canonicalDocument.parent_revision.payload.config.clips[1]);
  expect(final.shot_revisions).toEqual(env.initial.canonicalDocument.shot_revisions);
  expect(final.internal_timeline_revisions).toEqual(env.initial.canonicalDocument.internal_timeline_revisions);
  expect(final.parent_revision.payload.occurrences).toEqual(env.initial.canonicalDocument.parent_revision.payload.occurrences);
  const [stored] = await env.outboxes.list(env.scope);
  expect(stored.intents[1].basis).toEqual({ after: stored.intents[0].id });
  expect(stored.intents[1].payload.documentIntent).toMatchObject({ merge: 'atomic', reads: expect.arrayContaining([
    expect.objectContaining({ kind: 'field', path: ['config', 'clips', 'id:authored', 'params'], state: { state: 'present', value: { selectedSegmentIndex: 2, future: 'keep' } } }),
  ]) });
  const intent = stored.intents[1].payload.documentIntent as { reads: unknown[]; step: { id: string; reads: unknown[] }; changes: unknown[] };
  expect(intent.changes).toEqual([{ op: 'set', ref: 'parent', path: ['clips', 'id:authored', 'params', 'selectedSegmentIndex'],
    before: { state: 'present', value: 2 }, value: 1 }]);
  expect(intent.step.reads).toEqual(intent.reads);
  env.prepareDisplay.mockImplementation(async basis => ({ document: toOutboxJson(basis.canonicalDocument), adopt() {} }));
  const sent: Parameters<Transport>[] = [];
  const client = new WorkspaceClient('http://runtime.test', 'token', async (...args) => {
    sent.push(args);
    throw new Error('Lost acknowledgement');
  });
  env.send.mockImplementationOnce(async () => {
    const response = acceptedCommit({ revision_id: 'r1', publication_id: 'p1' }, { revision_id: 'r0', publication_id: 'p0' });
    response.data.canonical_document = structuredClone(stored.intents[0].payload.after) as unknown as typeof env.initial.canonicalDocument;
    response.data.canonical_document.parent_revision.revision_id = 'r1';
    return { response, accepted: { revisionId: 'r1', publicationId: 'p1' }, canonicalDocument: response.data.canonical_document,
      receipt: response.receipt, graph: {} };
  }).mockImplementation((request, key) => client.commitTimeline(env.scope.projectId, env.scope.timelineId, request, key));
  await expect(env.session.flush()).rejects.toThrow('unacknowledged');
  const [uncertain] = await env.outboxes.list(env.scope);
  const exact = uncertain.pending!.request;
  const request = JSON.parse(exact.body);
  expect(sent[0].slice(0, 2)).toEqual(['POST', exact.path]);
  expect(sent[0][2]['Idempotency-Key']).toBe(exact.key);
  expect(new TextDecoder().decode(sent[0][3])).toBe(exact.body);
  expect(request).toMatchObject({ api_version: 1, project_id: env.scope.projectId, timeline_id: env.scope.timelineId,
    base_revision_id: 'r1', base_publication_id: 'p1', label: 'Edit timeline', merge: 'atomic', reads: intent.reads,
    source: { via: 'app' }, dry_run: false,
    commands: [{ schema_version: 1, op: 'doc.patch', version: '1', select: null, created: [], args: { changes: intent.changes } }],
    steps: [{ id: intent.step.id, label: 'Edit timeline', intent: 'timeline.update_element', tags: [], command_ordinals: [0], patch: intent.changes, reads: intent.reads }] });
  const latest = { head: { revisionId: 'r1', publicationId: 'p1' }, canonicalDocument: structuredClone(stored.intents[0].payload.after) as unknown as typeof env.initial.canonicalDocument };
  latest.canonicalDocument.parent_revision.revision_id = 'r1';
  const recovered = await createLocalSaveSession({ scope: env.scope, initial: latest, document: toOutboxJson(latest.canonicalDocument),
    outboxes: env.outboxes, send: env.send, loadLatest: async () => latest, changed() {}, prepareDisplay: env.prepareDisplay });
  await recovered.recover(uncertain.ownerId);
  expect(recovered.getState().status).toBe('retry');
  expect(sent[1]).toEqual(sent[0]);
  expect((await env.outboxes.list(env.scope))[0].intents[0].payload).toEqual(stored.intents[1].payload);
  expect(env.handoff.canUndo()).toBe(false);
  await recovered.dispose();
  form.unmount(); hook.unmount(); propertyOwner.context = null;
  await env.session.dispose();
});

// PG-2a: two instances of the same `py_fixture` producer (a test fixture,
// never an installed example). B's panel Accept drives the real PG-1 commit
// path (handleSelectedClipChange -> saveElementParameterEdit -> handoff ->
// outbox intent); the fake transport sits only at the network boundary.
it.each(['accept', 'cancel', 'outdated'] as const)(
  'edits one of two py_fixture instances through the real commit path: %s', async control => {
  contractFixture.digest = CURRENT_V2_DIGEST;
  const env = await environment(true, 'property', ['A', 'B']);
  const textCard = buildAstridAgentElementContext({ astridEffects: ASTRID_EFFECT_CATALOG }).catalog
    .find(item => item.id === 'text-card' && item.packId === 'rendering')!;
  const pySchema = { title: 'Python square', properties: { size: { type: 'integer', title: 'Size' },
    color: { type: 'array', items: { type: 'number' }, title: 'Color' } } };
  const pyEntry = { ...textCard, id: 'py-square', label: 'Python square', kind: 'effect' as const, packId: 'py_fixture',
    revision: `sha256:${'0'.repeat(64)}`, schema: pySchema };
  delete (pyEntry as { defaults?: unknown }).defaults;
  const context = buildAstridAgentElementContext({ admittedElements: [pyEntry] });
  const element = { id: pyEntry.id, kind: pyEntry.kind, revision: pyEntry.revision, packId: pyEntry.packId };
  const paramsA = { size: 20, color: [0, 0, 255, 128] };
  const paramsB = { size: 30, color: [1, 2, 3, 4] };
  let original = { ...env.source, config_version: 1 };
  for (const [clipId, params] of [['A', paramsA], ['B', paramsB]] as const) {
    const apply = { name: 'timeline.apply_element' as const, project: 'project-commit', timeline: 'timeline-commit', expected_version: 1,
      clip_id: clipId, placement: 'clip' as const, element, params };
    const next = { ...original, config: applyTimelineOperation(context, original.config, apply) };
    await env.handoff.capture(next, { kind: 'element', config: original.config, registry: original.registry, clipId, operation: apply, context });
    original = next;
  }
  const routes: ElementTimelineRoutes = { get: async () => original, save: vi.fn(async (_id, input) => {
    await env.handoff.capture({ ...original, config: input.config as TimelineConfig, registry: input.registry as AssetRegistry }, {
      kind: 'element', config: original.config, registry: original.registry, clipId: input.operation!.clip_id!, operation: input.operation!, context: input.context!,
    });
    original = { ...original, config: input.config as TimelineConfig };
    return original;
  }) };
  const adapter = new AstridElementOperationAdapter(context, routes, 'project-commit', {
    timelineId: 'timeline-commit', assertAuthority: () => {}, getHead: () => original.head,
  });
  const clipB = original.config.clips.find(clip => clip.id === 'B')!;
  propertyOwner.context = { tool: 'video-editor', projectId: 'project-commit', projectSlug: 'project-commit', timelineId: 'timeline-commit', timelineName: null,
    timelineSummary: { configVersion: 1, trackCount: 1, clipCount: 2, assetCount: 0, duration: 4 },
    elementContext: { ...context, selectedClips: [{ id: 'B', trackId: 'V1', at: clipB.at, duration: 2, elementRef: element,
      params: clipB.params, scope: 'parent-timeline' }] }, elementOperationAdapter: adapter };
  propertyOwner.descriptors = [{ ...element, componentPath: 'rendering/python/square.py', schema: pySchema }];
  const data = await buildTimelineData(original.config, original.registry);
  data.head = original.head;
  data.configVersion = 1;
  const clipOf = (document: typeof env.initial.canonicalDocument, id: string) => JSON.stringify([
    document.parent_revision.payload.config.clips.find((clip: { id: string }) => clip.id === id),
    document.parent_revision.payload.clips.find((clip: { id: string }) => clip.id === id)]);
  const beforeGesture = structuredClone(env.session.getDocument()) as unknown as typeof env.initial.canonicalDocument;
  const serializedA = clipOf(beforeGesture, 'A');
  expect(JSON.parse(serializedA)[0]).toMatchObject({ id: 'A', elementRef: element, params: paramsA });
  expect(beforeGesture.parent_revision.payload.config.clips.find((clip: { id: string }) => clip.id === 'B')).toMatchObject({ elementRef: element, params: paramsB });
  const intentsBefore = (await env.outboxes.list(env.scope))[0].intents.length;
  expect(intentsBefore).toBe(2);
  const eventBus = new TimelineEventBus();
  let captured: Promise<void> | undefined;
  eventBus.on('scheduleSave', () => { throw new Error('An element parameter edit must not take the generic save path'); });
  const hook = renderHook(() => {
    const commit = useTimelineCommit({ initialData: data, eventBus, lastSavedSignatureRef: { current: data.signature } });
    return useClipEditing({ dataRef: commit.dataRef, resolvedConfig: commit.data?.resolvedConfig ?? null, selectedClipId: 'B',
      selectedTrack: null, currentTime: 0, selectClip: vi.fn(), setSelectedTrackId: commit.setSelectedTrackId, applyEdit: (mutation, options) => {
        if (options?.gestureBasis?.kind === 'element') {
          adapter.updateContext(options.gestureBasis.context);
          captured = saveElementParameterEdit(commit.dataRef.current!, mutation, options.gestureBasis, routes, 'timeline-commit', adapter.captureForTurn()).then(() => {});
          void captured.catch(() => {});
        } else commit.applyEdit(mutation, options);
      } });
  });
  const panelFor = (clip: (typeof data.resolvedConfig.clips)[number]) => createElement(AstridElementParams, { clip, registry: data.resolvedConfig.registry,
    onChange: patch => hook.result.current.handleSelectedClipChange(patch, propertyOwner.context) });
  const resolvedB = data.resolvedConfig.clips.find(clip => clip.id === 'B')!;
  const form = render(panelFor(resolvedB));
  // Inspecting and staging invoke nothing and commit nothing.
  act(() => { fireEvent.change(screen.getByLabelText('Size'), { target: { value: '42' } }); });
  expect(captured).toBeUndefined();
  if (control === 'outdated') form.rerender(panelFor({ ...resolvedB, params: { ...resolvedB.params, size: 77 } }));
  act(() => { fireEvent.click(screen.getByTestId(control === 'cancel' ? 'astrid-element-cancel' : 'astrid-element-accept')); });
  if (control !== 'accept') {
    expect(captured).toBeUndefined();
    expect(routes.save).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(env.session.getDocument()).toEqual(beforeGesture);
    expect((await env.outboxes.list(env.scope))[0].intents).toHaveLength(intentsBefore);
    expect(clipOf(env.session.getDocument() as unknown as typeof beforeGesture, 'A')).toBe(serializedA);
    // Cancel discards the draft; a refused Accept rebases it to the current values and says so.
    expect((screen.getByLabelText('Size') as HTMLInputElement).value).toBe(control === 'cancel' ? '30' : '77');
    if (control === 'outdated') expect(screen.getByTestId('astrid-element-refused').textContent).toBe('The graphic changed; your edit was not applied.');
    else expect(screen.queryByTestId('astrid-element-refused')).toBeNull();
    expect(env.send).not.toHaveBeenCalled();
    form.unmount(); hook.unmount();
    await env.session.dispose();
    return;
  }
  expect(captured).toBeDefined();
  await captured;
  expect(routes.save).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('astrid-element-refused')).toBeNull();
  const [stored] = await env.outboxes.list(env.scope);
  // Exactly one new intent, addressing B only.
  expect(stored.intents).toHaveLength(intentsBefore + 1);
  const intent = stored.intents[intentsBefore].payload.documentIntent as { changes: Array<{ op: string; ref: string; path: string[]; before: { state: string; value?: unknown }; value: unknown }> };
  expect(intent.changes).toEqual([{ op: 'set', ref: 'parent', path: ['clips', 'id:B', 'params', 'size'],
    before: { state: 'present', value: 30 }, value: 42 }]);
  expect(JSON.stringify(intent.changes)).not.toContain('id:A');
  const after = env.session.getDocument() as unknown as typeof beforeGesture;
  expect(after.parent_revision.payload.config.clips.find((clip: { id: string }) => clip.id === 'B').params).toEqual({ ...paramsB, size: 42 });
  // A's params, pinned revision and row are byte-identical.
  expect(clipOf(after, 'A')).toBe(serializedA);
  // The inverse (each change's `before`) restores B, and only B, exactly.
  const inverted = structuredClone(after);
  for (const change of intent.changes) {
    expect(change.op).toBe('set');
    const [collection, selector, ...rest] = change.path;
    const target = (inverted.parent_revision.payload.config[collection] as Array<Record<string, unknown>>).find(clip => `id:${String(clip.id)}` === selector)!;
    const leaf = rest.pop()!;
    const owner = rest.reduce<Record<string, unknown>>((node, key) => node[key] as Record<string, unknown>, target);
    if (change.before.state === 'present') owner[leaf] = change.before.value; else delete owner[leaf];
  }
  expect(JSON.stringify(inverted.parent_revision.payload.config.clips)).toBe(JSON.stringify(beforeGesture.parent_revision.payload.config.clips));
  // The body the provider would receive for B's edit carries exactly that
  // one patch: the two earlier apply intents are acknowledged first, then the
  // fake transport at the network boundary records B's request.
  env.prepareDisplay.mockImplementation(async basis => ({ document: toOutboxJson(basis.canonicalDocument), adopt() {} }));
  const sent: Parameters<Transport>[] = [];
  const client = new WorkspaceClient('http://runtime.test', 'token', async (...args) => {
    sent.push(args);
    throw new Error('Lost acknowledgement');
  });
  for (let index = 0; index < intentsBefore; index += 1) {
    env.send.mockImplementationOnce(async () => {
      const response = acceptedCommit({ revision_id: `r${index + 1}`, publication_id: `p${index + 1}` }, { revision_id: `r${index}`, publication_id: `p${index}` });
      response.data.canonical_document = structuredClone(stored.intents[index].payload.after) as unknown as typeof env.initial.canonicalDocument;
      response.data.canonical_document.parent_revision.revision_id = `r${index + 1}`;
      return { response, accepted: { revisionId: `r${index + 1}`, publicationId: `p${index + 1}` }, canonicalDocument: response.data.canonical_document,
        receipt: response.receipt, graph: {} };
    });
  }
  env.send.mockImplementation((request, key) => client.commitTimeline(env.scope.projectId, env.scope.timelineId, request, key));
  await expect(env.session.flush()).rejects.toThrow('unacknowledged');
  expect(sent).toHaveLength(1);
  const body = JSON.parse(new TextDecoder().decode(sent[0][3])) as { base_revision_id: string; commands: unknown[]; steps: Array<{ patch: unknown }> };
  expect(body.base_revision_id).toBe(`r${intentsBefore}`);
  expect(body.commands).toEqual([{ schema_version: 1, op: 'doc.patch', version: '1', select: null, created: [], args: { changes: intent.changes } }]);
  expect(body.steps.map(step => step.patch)).toEqual([intent.changes]);
  form.unmount(); hook.unmount(); propertyOwner.context = null;
  await env.session.dispose();
});

describe('prepared image media on a newly created track', () => {
  it.each([['at the bottom', false], ['at the top', true]])('captures one atomic intent for an image drop %s', async (_label, insertAtTop) => {
    contractFixture.digest = CURRENT_V2_DIGEST;
    const env = await environment(false, false, ['authored'], undefined, undefined, false, false, false, true);
    const current = await buildTimelineData(env.source.config, env.source.registry);
    const command = preparedImageCommand();
    command.payload.forceNewTrack = true;
    command.payload.insertAtTop = insertAtTop;
    const preview = applyPreparedMediaCommand(current, command)!;
    const row = preview.nextData.config.clips.find(clip => clip.id === preview.commandResult.detail?.clipId)!;
    await env.handoff.capture({ ...env.source, config: preview.nextData.config, registry: preview.nextData.registry },
      { kind: 'prepared-media', config: env.source.config, registry: env.source.registry, clipId: row.id, command });

    const [stored] = await env.outboxes.list(env.scope);
    expect(stored.intents).toHaveLength(1);
    expect(stored.intents[0].payload.commands).toEqual(expect.arrayContaining([
      expect.objectContaining({ op: 'track.create', args: { row: expect.objectContaining({ id: row.track, kind: 'visual' }) } }),
      expect.objectContaining({ op: 'clip.add-media', args: { row: expect.objectContaining({ id: row.id, track: row.track, asset: 'import-image' }),
        media: command.payload.asset.mediaSelection } }),
    ]));
    const after = stored.intents[0].payload.after as typeof env.initial.canonicalDocument;
    const tracks = (after.parent_revision.payload.config as Record<string, Array<{ id: string }>>).tracks;
    expect(tracks.map(track => track.id)).toEqual(insertAtTop ? [row.track, ...env.source.config.tracks.map(track => track.id)]
      : [...env.source.config.tracks.map(track => track.id), row.track]);
    expect((after.parent_revision.payload.config as Record<string, Array<Record<string, unknown>>>).clips)
      .toEqual(expect.arrayContaining([expect.objectContaining({ id: row.id, track: row.track, asset: 'import-image' })]));
    if (insertAtTop) expect(stored.intents[0].payload.commands.map(command => command.op)).toEqual(['track.create', 'doc.patch', 'clip.add-media']);
    await env.session.dispose();
  });

  it('refuses a prepared-media gesture basis with an unrelated original track edit', async () => {
    contractFixture.digest = CURRENT_V2_DIGEST;
    const env = await environment(false, false, ['authored'], undefined, undefined, false, false, false, true);
    const current = await buildTimelineData(env.source.config, env.source.registry);
    const command = preparedImageCommand();
    command.payload.forceNewTrack = true;
    const preview = applyPreparedMediaCommand(current, command)!;
    const row = preview.nextData.config.clips.find(clip => clip.id === preview.commandResult.detail?.clipId)!;
    const changedTracks = structuredClone(env.source.config.tracks);
    changedTracks[0] = { ...changedTracks[0], label: 'Unrelated edit' };
    await expect(env.handoff.capture({ ...env.source, config: preview.nextData.config, registry: preview.nextData.registry },
      { kind: 'prepared-media', config: { ...env.source.config, tracks: changedTracks }, registry: env.source.registry,
        clipId: row.id, command })).rejects.toBeInstanceOf(TimelineSaveError);
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    expect((await env.outboxes.list(env.scope))[0].intents).toHaveLength(0);
    expect(env.send).not.toHaveBeenCalled();
    await env.session.dispose();
  });
});

describe('Undo/Redo target only this actor\'s own publications', () => {
  it('distinguishes unloaded history from a complete empty history', async () => {
    const env = await environment();
    const history = { items: [], next_cursor: null, head: { revision_id: 'r0', publication_id: 'p0' } };
    const loadHistory = vi.fn(async () => ({ ...env.initial, history }));
    const handoff = createTimelineLocalSaveHandoff({ initial: env.initial, source: env.source,
      session: env.session, adopted: env.receipt, loadHistory });
    expect(handoff.remoteHistoryAvailable()).toBe(false);
    expect(handoff.canRequestHistory!()).toBe(true);
    expect(handoff.canRequestHistory!({ ...env.source.head!, headPublicationId: 'other' })).toBe(false);
    expect(handoff.canRequestHistory!({ ...env.source.head!, projectId: 'other' })).toBe(false);
    expect(loadHistory).not.toHaveBeenCalled();
    await expect(handoff.undo()).rejects.toThrow('history is not settled');
    await handoff.refreshHistory!();
    expect(handoff.remoteHistoryAvailable()).toBe(true);
    expect(handoff.canRequestHistory!()).toBe(false);
    expect(handoff.canUndo()).toBe(false);
    await env.session.dispose();
  });

  it.each(['head', 'draft', 'capture'] as const)('discards history arriving after a %s change', async change => {
    const env = await environment();
    let release!: (value: typeof env.initial & { history: { items: never[]; next_cursor: null; head: { revision_id: string; publication_id: string } } }) => void;
    const loadHistory = () => new Promise<Parameters<typeof release>[0]>(resolve => { release = resolve; });
    const handoff = createTimelineLocalSaveHandoff({ initial: env.initial, source: env.source,
      session: env.session, adopted: env.receipt, loadHistory });
    const pending = handoff.refreshHistory!();
    if (change === 'head') vi.spyOn(env.session, 'getBasis').mockReturnValue({ ...env.initial, head: { revisionId: 'r0', publicationId: 'new' } });
    else if (change === 'draft') vi.spyOn(env.session, 'getDocument').mockReturnValue({ ...env.initial.canonicalDocument, changed: true } as never);
    else await handoff.capture(env.source);
    release({ ...env.initial, history: { items: [], next_cursor: null, head: { revision_id: 'r0', publication_id: 'p0' } } });
    await pending;
    expect(handoff.remoteHistoryAvailable()).toBe(false);
    await env.session.dispose();
  });

  const entry = (id: string, previous: string | null, publisher: string, undoOf: string[] = []) => ({
    publication_id: id, revision_id: id === 'p0' ? 'r0' : `r-${id}`, previous: previous ? { publication_id: previous } : null,
    publisher, intent: 'recorded',
    records: { schema_version: 1, commands: [], steps: [], undo_of: undoOf, undo_steps: null, restored_from: null },
  });
  async function withHistory(items: Array<ReturnType<typeof entry> | HistoryEntry>) {
    const env = await environment();
    const top = items.at(-1)!;
    const head = { revisionId: top.revision_id, publicationId: top.publication_id };
    const canonicalDocument = structuredClone(env.initial.canonicalDocument);
    canonicalDocument.parent_revision.revision_id = head.revisionId;
    const source = { ...env.source, head: {
      ...env.source.head!, headRevisionId: head.revisionId, headPublicationId: head.publicationId,
    } };
    const initial = { ...env.initial, canonicalDocument, head, history: { items, next_cursor: null,
      head: { revision_id: head.revisionId, publication_id: head.publicationId } } } as unknown as typeof env.initial;
    const append = vi.spyOn(env.session, 'append').mockResolvedValue(undefined as never);
    const handoff = createTimelineLocalSaveHandoff({ initial, source, session: env.session, adopted: env.receipt });
    vi.spyOn(handoff, 'flush').mockResolvedValue(undefined as never);
    return { env, handoff, append };
  }
  const inverse = (append: { mock: { calls: unknown[][] } }) =>
    (append.mock.calls[0][0] as { commands: { args: { publications: string[] } }[] }).commands[0].args.publications;

  it('undoes the own edit beneath a newer Agent publication', async () => {
    const { env, handoff, append } = await withHistory([entry('own', null, 'actor'), entry('p0', 'own', 'agent')]);
    expect(handoff.canUndo()).toBe(true);
    await handoff.undo();
    expect(inverse(append)).toEqual(['own']);
    await env.session.dispose();
  });

  it('queues a second undo pressed while the first inverse save is in flight', async () => {
    const items = [entry('edit-a', null, 'actor'), entry('edit-b', 'edit-a', 'actor')];
    const { env, handoff, append } = await withHistory(items);
    // Let the first save's flush recompute targets from the history that now
    // includes the inverse of edit-b, so the queued press must re-read them.
    vi.mocked(handoff.flush).mockRestore();
    const undoB = { publication_id: 'undo-b', revision_id: 'r-edit-a',
      previous: { publication_id: 'edit-b', revision_id: 'r-edit-b' }, publisher: 'actor', intent: 'recorded',
      records: { schema_version: 1, steps: [], undo_of: ['edit-b'], undo_steps: null, restored_from: null,
        commands: [{ ordinal: 0, writes: [], reads: [], selections: [], bindings: [], created: [], dependencies: [], derived_writes: [],
          command: { schema_version: 1, op: 'timeline.inverse', version: '1', select: null, args: { publications: ['edit-b'] } } }] } } as unknown as ReturnType<typeof entry>;
    const flushedHead = { revisionId: 'r-edit-a', publicationId: 'undo-b' };
    const flushedHistory = { items: [...items, undoB], next_cursor: null,
      head: { revision_id: flushedHead.revisionId, publication_id: flushedHead.publicationId } };
    const flushedDocument = structuredClone(env.initial.canonicalDocument);
    flushedDocument.parent_revision.revision_id = flushedHead.revisionId;
    const flushedBasis = { ...env.initial, canonicalDocument: flushedDocument, head: flushedHead, history: flushedHistory };
    vi.spyOn(env.session, 'flush').mockResolvedValue(flushedBasis as never);
    const flushedSourceHead = { projectId: 'project-commit', timelineId: 'timeline-commit',
      headRevisionId: flushedHead.revisionId, headPublicationId: flushedHead.publicationId };
    env.receipt.mockReturnValue({ receipt: { configVersion: 1, head: flushedSourceHead },
      source: { config: env.source.config, registry: env.source.registry, head: flushedSourceHead } });
    let releaseAppend!: () => void;
    append.mockImplementationOnce(() => new Promise<void>((resolve) => { releaseAppend = resolve; }));
    const first = handoff.undo();
    const second = handoff.undo();
    await Promise.resolve();
    expect(handoff.canUndo()).toBe(true);
    expect(append).toHaveBeenCalledTimes(1);
    releaseAppend();
    await first;
    await second;
    expect(append).toHaveBeenCalledTimes(2);
    const publications = (call: number) => (append.mock.calls[call][0] as { commands: { args: { publications: string[] } }[] }).commands[0].args.publications;
    expect(publications(0)).toEqual(['edit-b']);
    // Recomputed after the first flush: edit-a's target, not edit-b again.
    expect(publications(1)).toEqual(['edit-a']);
    await env.session.dispose();
  });

  it('queues at most one press behind the in-flight inverse save', async () => {
    const { env, handoff, append } = await withHistory([entry('edit-a', null, 'actor'), entry('edit-b', 'edit-a', 'actor')]);
    let releaseAppend!: () => void;
    append.mockImplementationOnce(() => new Promise<void>((resolve) => { releaseAppend = resolve; }));
    const first = handoff.undo();
    const second = handoff.undo();
    const third = handoff.undo();
    await Promise.resolve();
    expect(append).toHaveBeenCalledTimes(1);
    releaseAppend();
    await first;
    await second;
    await third;
    expect(append).toHaveBeenCalledTimes(2);
    await env.session.dispose();
  });

  it.each(['append', 'flush'] as const)('clears the queued press when the in-flight inverse %s fails', async stage => {
    const { env, handoff, append } = await withHistory([entry('edit-a', null, 'actor'), entry('edit-b', 'edit-a', 'actor')]);
    if (stage === 'append') append.mockRejectedValueOnce(new Error('Later write to target'));
    else vi.mocked(handoff.flush).mockRejectedValueOnce(new Error('Later write to target'));
    const errors: unknown[] = [];
    const first = handoff.undo().catch((error: unknown) => { errors.push(error); });
    const second = handoff.undo().catch((error: unknown) => { errors.push(error); });
    await first;
    await second;
    expect(errors).toHaveLength(1);
    expect(append).toHaveBeenCalledTimes(1);
    await env.session.dispose();
  });

  it('queues a redo pressed while an undo is in flight and reads its target after the flush', async () => {
    const items = [entry('edit-a', null, 'actor'), entry('edit-b', 'edit-a', 'actor')];
    const { env, handoff, append } = await withHistory(items);
    vi.mocked(handoff.flush).mockRestore();
    const undoB = { publication_id: 'undo-b', revision_id: 'r-edit-a',
      previous: { publication_id: 'edit-b', revision_id: 'r-edit-b' }, publisher: 'actor', intent: 'recorded',
      records: { schema_version: 1, steps: [], undo_of: ['edit-b'], undo_steps: null, restored_from: null,
        commands: [{ ordinal: 0, writes: [], reads: [], selections: [], bindings: [], created: [], dependencies: [], derived_writes: [],
          command: { schema_version: 1, op: 'timeline.inverse', version: '1', select: null, args: { publications: ['edit-b'] } } }] } } as unknown as ReturnType<typeof entry>;
    const flushedHead = { revisionId: 'r-edit-a', publicationId: 'undo-b' };
    const flushedDocument = structuredClone(env.initial.canonicalDocument);
    flushedDocument.parent_revision.revision_id = flushedHead.revisionId;
    const flushedBasis = { ...env.initial, canonicalDocument: flushedDocument, head: flushedHead,
      history: { items: [...items, undoB], next_cursor: null, head: { revision_id: flushedHead.revisionId, publication_id: flushedHead.publicationId } } };
    vi.spyOn(env.session, 'flush').mockResolvedValue(flushedBasis as never);
    const flushedSourceHead = { projectId: 'project-commit', timelineId: 'timeline-commit',
      headRevisionId: flushedHead.revisionId, headPublicationId: flushedHead.publicationId };
    env.receipt.mockReturnValue({ receipt: { configVersion: 1, head: flushedSourceHead },
      source: { config: env.source.config, registry: env.source.registry, head: flushedSourceHead } });
    expect(handoff.canRedo()).toBe(false);
    let releaseAppend!: () => void;
    append.mockImplementationOnce(() => new Promise<void>((resolve) => { releaseAppend = resolve; }));
    const first = handoff.undo();
    await Promise.resolve();
    // No redo target existed before the undo, but a redo pressed now queues
    // behind it and reads the target the undo's flush creates.
    expect(handoff.canRedo()).toBe(true);
    const second = handoff.redo();
    releaseAppend();
    await first;
    await second;
    expect(append).toHaveBeenCalledTimes(2);
    const publications = (call: number) => (append.mock.calls[call][0] as { commands: { args: { publications: string[] } }[] }).commands[0].args.publications;
    expect(publications(1)).toEqual(['undo-b']);
    await env.session.dispose();
  });

  it('drops a queued press when history changes while the first inverse save is in flight', async () => {
    const { env, handoff, append } = await withHistory([entry('edit-a', null, 'actor'), entry('edit-b', 'edit-a', 'actor')]);
    let releaseAppend!: () => void;
    append.mockImplementationOnce(() => new Promise<void>((resolve) => { releaseAppend = resolve; }));
    const first = handoff.undo();
    const second = handoff.undo();
    await Promise.resolve();
    expect(append).toHaveBeenCalledTimes(1);
    // A capture advances the history epoch; the queued press must not append
    // or reject (toast) after that change.
    await handoff.capture(env.source).catch(() => undefined);
    releaseAppend();
    await first;
    await expect(second).resolves.toBeUndefined();
    expect(append).toHaveBeenCalledTimes(1);
    await env.session.dispose();
  });

  it('drops a queued press after teardown while the first inverse save is in flight', async () => {
    const env = await environment();
    const items = [entry('edit-a', null, 'actor'), entry('edit-b', 'edit-a', 'actor')];
    const top = items.at(-1)!;
    const head = { revisionId: top.revision_id, publicationId: top.publication_id };
    const canonicalDocument = structuredClone(env.initial.canonicalDocument);
    canonicalDocument.parent_revision.revision_id = head.revisionId;
    const source = { ...env.source, head: { ...env.source.head!, headRevisionId: head.revisionId, headPublicationId: head.publicationId } };
    const initial = { ...env.initial, canonicalDocument, head,
      history: { items, next_cursor: null, head: { revision_id: head.revisionId, publication_id: head.publicationId } } } as unknown as typeof env.initial;
    const append = vi.spyOn(env.session, 'append').mockResolvedValue(undefined as never);
    let current = true;
    const handoff = createTimelineLocalSaveHandoff({ initial, source, session: env.session, adopted: env.receipt,
      stillCurrent: () => current });
    vi.spyOn(handoff, 'flush').mockResolvedValue(undefined as never);
    let releaseAppend!: () => void;
    append.mockImplementationOnce(() => new Promise<void>((resolve) => { releaseAppend = resolve; }));
    const first = handoff.undo();
    const second = handoff.undo();
    await Promise.resolve();
    expect(append).toHaveBeenCalledTimes(1);
    current = false;
    releaseAppend();
    await first;
    await expect(second).resolves.toBeUndefined();
    expect(append).toHaveBeenCalledTimes(1);
    await env.session.dispose();
  });

  it('has nothing to undo when only Agent publications exist', async () => {
    const { env, handoff, append } = await withHistory([entry('a1', null, 'agent'), entry('p0', 'a1', 'agent')]);
    expect(handoff.canUndo()).toBe(false);
    await expect(handoff.undo()).rejects.toThrow('no persisted undo target');
    expect(append).not.toHaveBeenCalled();
    await env.session.dispose();
  });

  it('redoes the own undo beneath a newer Agent publication, not the Agent edit', async () => {
    const { env, handoff, append } = await withHistory([entry('own', null, 'actor'),
      entry('undo', 'own', 'actor', ['own']), entry('p0', 'undo', 'agent')]);
    expect(handoff.canUndo()).toBe(false);
    expect(handoff.canRedo()).toBe(true);
    await handoff.redo();
    expect(inverse(append)).toEqual(['undo']);
    await env.session.dispose();
  });

  it('has nothing to redo when only Agent publications exist', async () => {
    const { env, handoff } = await withHistory([entry('a1', null, 'agent'), entry('p0', 'a1', 'agent', ['a1'])]);
    expect(handoff.canRedo()).toBe(false);
    await env.session.dispose();
  });

  const move: EditCommand = { schema_version: 1, op: 'clip.move', version: '1',
    select: 'parent/clip:authored', args: { on: 2 } };
  const acceptedEntry = (id: string, revision: string, previous: HistoryEntry | null,
    undoOf?: [string, ...string[]], publisher = 'actor'): HistoryEntry => {
    const pin = { publication_id: id, revision_id: revision };
    const previousPin = previous && { publication_id: previous.publication_id, revision_id: previous.revision_id };
    const command: EditCommand = undoOf
      ? { schema_version: 1, op: 'timeline.inverse', version: '1', select: null, args: { publications: undoOf } }
      : move;
    const record: CommandRecord = { ordinal: 0, command, writes: [], reads: [], selections: [], bindings: [],
      created: [], dependencies: [], derived_writes: [] };
    return { ...pin, previous: previousPin, publisher, intent: previous ? 'recorded' : 'bootstrap',
      receipt: acceptedCommit(pin, previousPin ?? pin).receipt, provider_version: null, compiler_version: null,
      records: previous ? { schema_version: 1, commands: [record], undo_of: undoOf ?? [], undo_steps: null,
        restored_from: null } : null };
  };

  it('sends two consecutive undos and redos across exactly reversed publications', async () => {
    const bootstrap = acceptedEntry('bootstrap', 'r0', null);
    const a = acceptedEntry('edit-a', 'r1', bootstrap);
    const b = acceptedEntry('edit-b', 'r2', a);
    const undoB = acceptedEntry('undo-b', 'r1', b, ['edit-b']);
    const undoA = acceptedEntry('undo-a', 'r0', undoB, ['edit-a', 'edit-b', 'undo-b']);
    const redoA = acceptedEntry('redo-a', 'r1', undoA, ['undo-a']);
    const redoB = acceptedEntry('redo-b', 'r2', redoA, ['undo-b', 'undo-a', 'redo-a']);
    const history = [bootstrap, a, b, undoB, undoA, redoA, redoB];
    const operations = [
      { kind: 'undo', targets: ['edit-b'] },
      { kind: 'undo', targets: ['edit-a', 'edit-b', 'undo-b'] },
      { kind: 'redo', targets: ['undo-a'] },
      { kind: 'redo', targets: ['undo-b', 'undo-a', 'redo-a'] },
      { kind: 'undo', targets: ['redo-b'] },
    ] as const;
    for (const [index, operation] of operations.entries()) {
      const { env, handoff, append } = await withHistory(history.slice(0, index + 3));
      try {
        await handoff[operation.kind]();
        expect(inverse(append)).toEqual(operation.targets);
      } finally {
        await env.session.dispose();
      }
    }
  });

  it('includes a complete nested inverse interval in a third undo', async () => {
    const bootstrap = acceptedEntry('bootstrap', 'r0', null);
    const a = acceptedEntry('edit-a', 'r1', bootstrap);
    const b = acceptedEntry('edit-b', 'r2', a);
    const c = acceptedEntry('edit-c', 'r3', b);
    const undoC = acceptedEntry('undo-c', 'r2', c, ['edit-c']);
    const undoB = acceptedEntry('undo-b', 'r1', undoC, ['edit-b', 'edit-c', 'undo-c']);
    const { env, handoff, append } = await withHistory([bootstrap, a, b, c, undoC, undoB]);
    try {
      await handoff.undo();
      expect(inverse(append)).toEqual(['edit-a', 'edit-b', 'edit-c', 'undo-c', 'undo-b']);
    } finally {
      await env.session.dispose();
    }
  });

  it.each(['foreign write', 'same-revision write', 'mixed inverse', 'different restored revision'] as const)(
    'leaves a %s outside the requested inverse', async obstacle => {
      const bootstrap = acceptedEntry('bootstrap', 'r0', null);
      const a = acceptedEntry('edit-a', 'r1', bootstrap);
      const b = acceptedEntry('edit-b', 'r2', a);
      const undoB = acceptedEntry('undo-b', obstacle === 'different restored revision' ? 'r3' : 'r1', b, ['edit-b']);
      if (obstacle === 'mixed inverse') {
        undoB.records!.commands.push({ ...undoB.records!.commands[0], ordinal: 1, command: move });
      }
      const history = [bootstrap, a, b, undoB];
      if (obstacle === 'foreign write' || obstacle === 'same-revision write') {
        history.push(acceptedEntry('later', obstacle === 'same-revision write' ? 'r1' : 'r3', undoB, undefined, 'agent'));
      }
      const { env, handoff, append } = await withHistory(history);
      try {
        await handoff.undo();
        expect(inverse(append)).toEqual(['edit-a']);
      } finally {
        await env.session.dispose();
      }
    },
  );
});


it('retains inherited fit when a crop edit saves legacy placement normalization', async () => {
  const env = await environment(false, 'property', ['authored'], { cropRegressionFixture: true }, {
    key: 'media', registry: { assets: { media: { file: 'a.png', type: 'image/png', resolution: '1920x1080' } } },
  });
  const { normalizeClipPlacementWithFindings, resolveClipPlacement } = await import('@banodoco/timeline-composition');
  const fit = (config: TimelineConfig) => resolveClipPlacement({ clip: config.clips[0], track: config.tracks[0],
    canvas: { width: 1920, height: 1080 }, intrinsic: { width: 1920, height: 1080 } }).fit;
  expect(fit(env.source.config)).toBe('contain');
  const next = structuredClone(env.source);
  next.config.clips[0].cropLeft = 0.1;
  await env.handoff.capture(next);
  const saved = env.session.getDocument().parent_revision.payload.config as unknown as TimelineConfig;
  expect(saved.output).toEqual(env.initial.canonicalDocument.parent_revision.payload.config.output);
  expect(saved.clips[0]).toMatchObject({ cropLeft: 0.1 });
  expect(saved.clips[0].fit).toBeUndefined();
  expect(saved.tracks[0].app).toMatchObject({ scaleAppliesToPositionedClips: true, clipPlacementVersion: 1 });
  expect(fit(normalizeClipPlacementWithFindings(saved).config as unknown as TimelineConfig)).toBe('contain');
  await env.session.dispose();
});


it('atomically preserves legacy positioned clips when editing another crop', async () => {
  const env = await environment(false, 'property', ['authored'], { cropRegressionFixture: true, positionedRegressionFixture: true }, {
    key: 'media', registry: { assets: { media: { file: 'a.png', type: 'image/png', resolution: '1920x1080' } } },
  });
  const next = structuredClone(env.source);
  next.config.clips[1].cropLeft = 0.1;
  await env.handoff.capture(next);
  const saved = env.session.getDocument().parent_revision.payload.config as unknown as TimelineConfig;
  expect(saved.output).toEqual(env.initial.canonicalDocument.parent_revision.payload.config.output);
  expect(saved.tracks[0]).toMatchObject({ fit: 'contain', scale: 2, app: { scaleAppliesToPositionedClips: true, clipPlacementVersion: 1 } });
  expect(saved.clips[0]).toMatchObject({ ...Object.fromEntries(['x','y','width','height','fit'].map(k => [k, env.source.config.clips[0][k as keyof typeof env.source.config.clips[0]]])) });
  expect(saved.clips[1]).toMatchObject({ cropLeft: 0.1, fit: 'cover' });
  const [stored] = await env.outboxes.list(env.scope);
  expect(stored.intents).toHaveLength(1);
  await env.session.dispose();
});


it('preserves absent output when canvasless migration needs no scale bake', async () => {
  const env = await environment(false, 'property', ['authored'], { cropRegressionFixture: true, canvaslessRegressionFixture: true }, {
    key: 'media', registry: { assets: { media: { file: 'a.png', type: 'image/png', resolution: '1920x1080' } } },
  });
  const next = structuredClone(env.source);
  next.config.clips[0].cropLeft = 0.1;
  await env.handoff.capture(next);
  const saved = env.session.getDocument().parent_revision.payload.config as unknown as TimelineConfig;
  expect(saved.output).toBeUndefined();
  expect(saved.tracks[0].app).toMatchObject({ clipPlacementVersion: 1 });
  await env.session.dispose();
});

it('refuses scale migration based only on an unstated canvas', async () => {
  const env = await environment(false, 'property', ['authored'], { cropRegressionFixture: true, canvaslessRegressionFixture: true, positionedRegressionFixture: true }, {
    key: 'media', registry: { assets: { media: { file: 'a.png', type: 'image/png', resolution: '1920x1080' } } },
  });
  const next = structuredClone(env.source);
  next.config.clips[0].cropLeft = 0.1;
  await expect(env.handoff.capture(next)).rejects.toThrow('legacy scale migration needs an authored timeline canvas');
  expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
  await env.session.dispose();
});

it('migrates the physical top-level parent clip without inventing a config clip mirror', async () => {
  const env = await environment(false, 'property', ['authored'], { cropRegressionFixture: true }, {
    key: 'media', registry: { assets: { media: { file: 'a.png', type: 'image/png', resolution: '1920x1080' } } },
  }, true);
  const next = structuredClone(env.source);
  next.config.clips[0].cropLeft = 0.1;
  await env.handoff.capture(next);
  const parent = env.session.getDocument().parent_revision.payload;
  expect(parent.config).not.toHaveProperty('clips');
  expect(parent.clips).toMatchObject([{ id: 'authored', cropLeft: 0.1 }]);
  expect((parent.config as unknown as TimelineConfig).tracks[0].app).toMatchObject({ clipPlacementVersion: 1 });
  await env.session.dispose();
});

it('does not write placement migrations for a no-op', async () => {
  const env = await environment(false, 'property', ['authored'], { cropRegressionFixture: true }, {
    key: 'media', registry: { assets: { media: { file: 'a.png', type: 'image/png', resolution: '1920x1080' } } },
  });
  await env.handoff.capture(structuredClone(env.source));
  expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
  await env.session.dispose();
});

it.each(['fit', 'x', 'y', 'width', 'height', 'track.fit', 'track.scale'])('treats omitted %s as a partial view on no-op and unrelated edit', async omitted => {
    const env = await environment(false, 'property', ['authored'], { cropRegressionFixture: true, positionedRegressionFixture: true }, {
      key: 'media', registry: { assets: { media: { file: 'a.png', type: 'image/png', resolution: '1920x1080' } } },
    });
    const next = structuredClone(env.source);
    if (omitted.startsWith('track.')) delete (next.config.tracks![0] as unknown as Record<string, unknown>)[omitted.slice(6)];
    else delete (next.config.clips[0] as unknown as Record<string, unknown>)[omitted];
    const original = structuredClone(env.initial.canonicalDocument);
    await env.handoff.capture(next);
    expect(env.session.getDocument()).toEqual(original);
    next.config.tracks![0].label = 'Renamed';
    await env.handoff.capture(next);
    const actual = env.session.getDocument();
    const expected = structuredClone(original);
    (expected.parent_revision.payload.config as unknown as TimelineConfig).tracks![0].label = 'Renamed';
    expect(actual).toEqual(expected);
    const [stored] = await env.outboxes.list(env.scope);
    expect(stored.intents).toHaveLength(1);
    expect(stored.intents[0].payload.commands).toBeUndefined();
    expect(stored.intents[0].payload.documentIntent).not.toHaveProperty('merge');
    await env.session.dispose();
  });

describe('occurrence-window gesture', () => {
  const displayHeadOf = (basis: { head: { revisionId: string; publicationId: string } }) => ({
    projectId: 'project-commit', timelineId: 'timeline-commit',
    headRevisionId: basis.head.revisionId, headPublicationId: basis.head.publicationId,
  });

  async function occurrenceEnvironment(options: { projected?: boolean; accepting?: boolean } = {}) {
    const head = { projectId: 'project-commit', timelineId: 'timeline-commit', headRevisionId: 'r0', headPublicationId: 'p0' };
    const document = acceptedCommit({ revision_id: 'r0', publication_id: 'p0' }, { revision_id: 'r0', publication_id: 'p0' }, { children: false }).data.canonical_document;
    const occurrenceRow = (id: string, revisionId: string, atMs: number, ordinal: number) => ({
      occurrence_id: id, shot_id: `shot-${revisionId}`, shot_revision_id: revisionId, revision_id: revisionId,
      placement: { start_ms: atMs, track: 'v1' }, track: 'v1', at_ms: atMs, duration_ms: 3000, ordinal,
      source_offset: 0, speed: 1,
    });
    const occurrences = [occurrenceRow('u1', 'rev-u1', 0, 0), occurrenceRow('u2', 'rev-u2', 3000, 1)];
    const projectedClip = (id: string) => ({
      id: `${id}:alpha-video`, track: 'v1', at: id === 'u1' ? 0 : 3, hold: 3, clipType: 'media', asset: 'asset-video',
      from: 0, to: 3, speed: 1,
      app: { canonical: { occurrenceId: id, rawClipId: 'alpha-video', clipRef: `occurrence:${id}/clip:alpha-video` } },
    });
    const config = {
      output: { resolution: '1920x1080', fps: 24, file: 'u.mp4' },
      tracks: [{ id: 'v1', kind: 'visual', label: 'Video' }, { id: 'v2', kind: 'visual', label: 'Spare' }],
      clips: [
        ...(options.projected ? [projectedClip('u1'), projectedClip('u2')] : []),
        { id: 'parent-clip', track: 'v2', at: 0, hold: 2, clipType: 'hold' },
      ],
    };
    const registry = { assets: { 'asset-video': { file: 'alpha.mp4', type: 'video/mp4', duration: 3 } } };
    document.parent_revision.payload = { config: structuredClone(config), registry: structuredClone(registry), occurrences } as never;
    for (const occurrence of occurrences) {
      const shotPayload = { name: 'Shot', internal_timeline_revision_id: `internal-${occurrence.occurrence_id}`, timing: { duration_ms: 3000 }, assets: [] };
      const internalPayload = {
        tracks: [{ id: 'video', kind: 'visual', label: 'Video' }, { id: 'audio', kind: 'audio', label: 'Audio' }],
        clips: [
          { id: 'alpha-video', track: 'video', at: 0, hold: 3, clipType: 'media', asset: 'asset-video', from: 0, to: 3, speed: 1 },
          { id: 'alpha-audio', track: 'audio', at: 0, hold: 3, clipType: 'media', asset: 'asset-audio', from: 0, to: 3, speed: 1 },
        ],
      };
      const shot = { shot_id: occurrence.shot_id, revision_id: occurrence.shot_revision_id, internal_timeline_revision_id: `internal-${occurrence.occurrence_id}`,
        content_digest: fixtureDigest(shotPayload), payload: shotPayload };
      const internal = { timeline_id: `internal-timeline-${occurrence.occurrence_id}`, revision_id: `internal-${occurrence.occurrence_id}`,
        content_digest: fixtureDigest(internalPayload), payload: internalPayload };
      document.shot_revisions.push(shot as never);
      document.internal_timeline_revisions.push(internal as never);
      document.dependency_manifest.shots.push({ shot_id: shot.shot_id, revision_id: shot.revision_id, internal_timeline_revision_id: shot.internal_timeline_revision_id, content_digest: shot.content_digest });
      document.dependency_manifest.internal_timelines.push({ timeline_id: internal.timeline_id, revision_id: internal.revision_id, content_digest: internal.content_digest });
    }
    document.parent_revision.content_digest = fixtureDigest(document.parent_revision.payload);
    const built = await buildTimelineData({ ...structuredClone(config), ...withDefaultTimelineOutput(structuredClone(config) as never) } as unknown as TimelineConfig, structuredClone(registry));
    const source: TimelineSaveSource = { config: built.config, registry: built.registry, head };
    const historyEntry = (publication: string, revision: string, previous: { publication_id: string; revision_id: string } | null, intent: string) => ({
      publication_id: publication, revision_id: revision, previous, publisher: 'actor', intent,
      records: { schema_version: 1, commands: [], steps: [], undo_of: [], undo_steps: null, restored_from: null },
    });
    type Basis = { head: { revisionId: string; publicationId: string }; canonicalDocument: typeof document; history?: unknown };
    let durable: Basis = { head: { revisionId: 'r0', publicationId: 'p0' }, canonicalDocument: document,
      ...(options.accepting ? { history: { items: [], next_cursor: null, head: { revision_id: 'r0', publication_id: 'p0' } } } : {}) };
    let acceptedSource: TimelineSaveSource | undefined;
    let counter = 0;
    const send = vi.fn(async (request: import('@/integrations/runtime/timeline-commit-types.ts').CommitRequest, key: string) => {
      if (!options.accepting) throw new Error('no send expected');
      counter++;
      const next = structuredClone(durable.canonicalDocument);
      const payload = next.parent_revision.payload as unknown as { occurrences: Array<Record<string, unknown>> };
      for (const command of request.commands) {
        if (command.op === 'doc.patch') {
          for (const change of (command.args as { changes: Array<Record<string, unknown>> }).changes) {
            const path = change.path as string[];
            if (change.op === 'set' && path[0] === 'occurrences') {
              payload.occurrences.find(row => row.occurrence_id === path[1].slice('occurrence_id:'.length))!.duration_ms = change.value;
            }
          }
        } else if (command.op === 'timeline.inverse') {
          payload.occurrences.find(row => row.occurrence_id === 'u2')!.duration_ms = 3000;
        }
      }
      const headPin = { revisionId: `r${counter}`, publicationId: `p${counter}` };
      next.parent_revision.revision_id = headPin.revisionId;
      next.parent_revision.content_digest = fixtureDigest(next.parent_revision.payload);
      const previousItems = ((durable.history as { items: unknown[] } | undefined)?.items ?? []) as Array<Record<string, unknown>>;
      const previousHead = previousItems.length
        ? { publication_id: previousItems.at(-1)!.publication_id as string, revision_id: previousItems.at(-1)!.revision_id as string }
        : { publication_id: 'p0', revision_id: 'r0' };
      const items = previousItems.length ? previousItems : [historyEntry('p0', 'r0', null, 'bootstrap')];
      const history = { items: [...items, historyEntry(headPin.publicationId, headPin.revisionId, previousHead, 'recorded')],
        next_cursor: null, head: { revision_id: headPin.revisionId, publication_id: headPin.publicationId } };
      durable = { head: headPin, canonicalDocument: next, history };
      const acceptedConfig = (next.parent_revision.payload as unknown as { config: TimelineConfig }).config;
      const acceptedBuilt = await buildTimelineData(
        { ...structuredClone(acceptedConfig), ...withDefaultTimelineOutput(structuredClone(acceptedConfig) as never) } as unknown as TimelineConfig,
        structuredClone((next.parent_revision.payload as unknown as { registry: AssetRegistry }).registry));
      acceptedSource = { config: acceptedBuilt.config, registry: acceptedBuilt.registry, head: displayHeadOf(durable) };
      const response = acceptedCommit({ revision_id: headPin.revisionId, publication_id: headPin.publicationId },
        { revision_id: 'r0', publication_id: 'p0' }, { commands: request.commands });
      response.data.canonical_document = next;
      response.data.document_digest = fixtureDigest(next);
      response.receipt.idempotency_key = key;
      response.receipt.result = response.data;
      return { response, accepted: headPin, canonicalDocument: next, graph: {}, receipt: response.receipt };
    });
    const initial = structuredClone(durable) as typeof durable & { history?: unknown };
    const scope = { realmId: 'realm', actorId: 'actor', projectId: head.projectId, timelineId: head.timelineId };
    const outboxes = createCommitOutbox({ indexedDB: createFakeIndexedDB(), exclusiveLock: async (_key, work) => work() });
    const session = await createLocalSaveSession({ scope, initial: initial as never, document: toOutboxJson(document), outboxes, send,
      loadLatest: async () => structuredClone(durable) as never, changed: vi.fn(),
      prepareDisplay: async basis => ({ document: toOutboxJson(basis.canonicalDocument), adopt() {} }) } as never);
    const receipt = vi.fn((basis: Basis) => ({ source: acceptedSource ?? source, receipt: { configVersion: 2, head: displayHeadOf(basis) } }));
    const handoff = createTimelineLocalSaveHandoff({ initial: initial as never, source, session,
      adopted: receipt as never, ...(options.accepting ? { loadHistory: async () => structuredClone(durable) as never } : {}) });
    const changesOf = (payload: { documentIntent?: Record<string, unknown> }) => {
      const intent = payload.documentIntent as { changes?: unknown; patch?: { changes: unknown } } | undefined;
      return intent?.changes ?? intent?.patch?.changes;
    };
    return { source, initial, scope, outboxes, send, session, receipt, handoff, durable: () => structuredClone(durable),
      acceptedSource: () => structuredClone(acceptedSource!), changesOf };
  }
  type OccurrenceEnv = Awaited<ReturnType<typeof occurrenceEnvironment>>;
  const windowBasis = (env: OccurrenceEnv, occurrenceId: string, durationMs: number, clipId?: string) => ({
    kind: 'occurrence-window' as const, occurrenceId, durationMs, ...(clipId ? { clipId } : {}),
    config: env.source.config, registry: env.source.registry,
  });

  it('emits one set on the selected occurrence window', async () => {
    const env = await occurrenceEnvironment();
    await env.handoff.capture(structuredClone(env.source), windowBasis(env, 'u2', 2500));
    const [stored] = await env.outboxes.list(env.scope);
    expect(stored.intents).toHaveLength(1);
    expect(env.changesOf(stored.intents[0].payload)).toEqual([
      { op: 'set', ref: 'parent', path: ['occurrences', 'occurrence_id:u2', 'duration_ms'], before: { state: 'present', value: 3000 }, value: 2500 },
    ]);
    const payload = env.session.getDocument().parent_revision.payload as unknown as { occurrences: Array<Record<string, unknown>>; config: TimelineConfig };
    expect(payload.occurrences.find(row => row.occurrence_id === 'u2')!.duration_ms).toBe(2500);
    expect(payload.occurrences.find(row => row.occurrence_id === 'u1')!.duration_ms).toBe(3000);
    expect(payload.config.clips).toEqual((env.initial.canonicalDocument.parent_revision.payload as unknown as { config: TimelineConfig }).config.clips);
    await env.session.dispose();
  });

  it('a cancelled window (unchanged duration) sends nothing', async () => {
    const env = await occurrenceEnvironment();
    await env.handoff.capture(structuredClone(env.source), windowBasis(env, 'u2', 3000));
    expect((await env.outboxes.list(env.scope))[0].intents).toEqual([]);
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    expect(env.send).not.toHaveBeenCalled();
    await env.session.dispose();
  });

  it('refuses a stale basis before writing', async () => {
    const env = await occurrenceEnvironment();
    const stale = windowBasis(env, 'u2', 2500);
    stale.config = structuredClone(stale.config);
    stale.config.clips.find(clip => clip.id === 'parent-clip')!.at = 9;
    await expect(env.handoff.capture(structuredClone(env.source), stale)).rejects.toThrow('The timeline changed while you were editing');
    expect((await env.outboxes.list(env.scope))[0].intents).toEqual([]);
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    await env.session.dispose();
  });

  it('refuses selecting u1 against u2\'s basis, and accepts the matching selection', async () => {
    const env = await occurrenceEnvironment({ projected: true });
    await expect(env.handoff.capture(structuredClone(env.source),
      windowBasis(env, 'u2', 2500, 'u1:alpha-video'))).rejects.toThrow('different shot than the one selected');
    expect((await env.outboxes.list(env.scope))[0].intents).toEqual([]);
    await env.handoff.capture(structuredClone(env.source), windowBasis(env, 'u2', 2500, 'u2:alpha-video'));
    const [stored] = await env.outboxes.list(env.scope);
    expect(env.changesOf(stored.intents[0].payload)).toEqual([
      { op: 'set', ref: 'parent', path: ['occurrences', 'occurrence_id:u2', 'duration_ms'], before: { state: 'present', value: 3000 }, value: 2500 },
    ]);
    await env.session.dispose();
  });

  it.each([2500.5, 0, -500])('refuses a non-integer or non-positive window %s before writing', async durationMs => {
    const env = await occurrenceEnvironment();
    await expect(env.handoff.capture(structuredClone(env.source),
      windowBasis(env, 'u2', durationMs))).rejects.toThrow('whole number of milliseconds');
    expect((await env.outboxes.list(env.scope))[0].intents).toEqual([]);
    expect(env.session.getDocument()).toEqual(env.initial.canonicalDocument);
    expect(env.send).not.toHaveBeenCalled();
    await env.session.dispose();
  });

  it('keeps ordinary parent trim output unchanged beside the occurrence branch', async () => {
    const env = await occurrenceEnvironment();
    const next = structuredClone(env.source);
    next.config.clips.find(clip => clip.id === 'parent-clip')!.hold = 3;
    await env.handoff.capture(next, { kind: 'trim', clipId: 'parent-clip', patch: { hold: 3 },
      config: env.source.config, registry: env.source.registry });
    const [stored] = await env.outboxes.list(env.scope);
    expect(env.changesOf(stored.intents[0].payload)).toEqual([
      { op: 'set', ref: 'parent', path: ['config', 'clips', 'id:parent-clip', 'hold'], before: { state: 'present', value: 2 }, value: 3 },
    ]);
    await env.session.dispose();
  });

  it('round trip: acceptance becomes the head, a later track label leaves u2 alone, and projection shows [72,132)', async () => {
    contractFixture.digest = CURRENT_V2_DIGEST;
    const env = await occurrenceEnvironment({ accepting: true });
    await env.handoff.capture(structuredClone(env.source), windowBasis(env, 'u2', 2500));
    await expect(env.handoff.flush()).resolves.toMatchObject({ head: { headRevisionId: 'r1', headPublicationId: 'p1' } });
    const acceptedDocument = env.durable().canonicalDocument;
    const acceptedSource = env.acceptedSource();
    const labelled = structuredClone(acceptedSource);
    labelled.config.tracks!.find(track => track.id === 'v2')!.label = 'Renamed';
    await env.handoff.capture(labelled, { kind: 'track-label', trackId: 'v2', label: 'Renamed',
      config: acceptedSource.config, registry: acceptedSource.registry });
    const [stored] = await env.outboxes.list(env.scope);
    const changes = env.changesOf(stored.intents.at(-1)!.payload) as Array<Record<string, unknown>>;
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ op: 'set', path: ['config', 'tracks', 'id:v2', 'label'], value: 'Renamed' });
    expect(JSON.stringify(changes)).not.toContain('occurrences');
    const payload = env.session.getDocument().parent_revision.payload as unknown as { occurrences: Array<Record<string, unknown>> };
    expect(payload.occurrences.find(row => row.occurrence_id === 'u2')!.duration_ms).toBe(2500);

    const graph = structuredClone(fixture);
    const baseRevision = graph.shot_revisions.find(item => item.shot_id === 'shot-alpha' && item.revision_id === 'rev-a')!;
    const makeRevision = (shotId: string, revisionId: string) => {
      const revision = structuredClone(baseRevision);
      revision.shot_id = shotId;
      revision.revision_id = revisionId;
      revision.dependencies = [];
      revision.timing = { duration_ms: 3000 };
      const timeline = revision.internal_timeline_revision.timeline as { clips: Array<Record<string, unknown>> };
      timeline.clips = timeline.clips.map(clip => ({ ...clip, duration_ms: 3000 }));
      return revision;
    };
    const acceptedOccurrences = (acceptedDocument.parent_revision.payload as unknown as { occurrences: Array<Record<string, unknown>> }).occurrences;
    graph.shot_revisions = [makeRevision('shot-rev-u1', 'rev-u1'), makeRevision('shot-rev-u2', 'rev-u2')];
    graph.occurrences = acceptedOccurrences.map((row, ordinal) => ({
      occurrence_id: row.occurrence_id as string, parent_document_id: 'document-primary',
      shot_id: row.shot_id as string, revision_id: row.revision_id as string, ordinal,
      at_ms: row.at_ms as number, duration_ms: row.duration_ms as number,
      stable_deep_link: `project/project-001/document/document-primary/shot/${row.shot_id as string}/revision/${row.revision_id as string}/occurrence/${row.occurrence_id as string}`,
      output_identity: `project/project-001/document/document-primary/occurrence/${row.occurrence_id as string}/output/final-video`,
    }));
    const composition = createShotCompositionAdapter({ load: async () => graph }).prepare(graph);
    const base = { output: { resolution: '1920x1080', fps: 24, file: 'u.mp4' },
      tracks: [{ id: 'video', kind: 'visual', label: 'Video' }], clips: [], registry: {} } as unknown as ResolvedTimelineConfig;
    const projection = projectCanonicalComposition(composition, base);
    const framesOf = (id: string) => {
      const clip = projection.config.clips.find(candidate => candidate.id === id)!;
      return [Math.round(clip.at * 24), Math.round((clip.at + getClipTimelineDuration(clip)) * 24)];
    };
    expect(framesOf('u1:alpha-video')).toEqual([0, 72]);
    expect(framesOf('u2:alpha-video')).toEqual([72, 132]);
    expect(framesOf('u2:alpha-audio')).toEqual([72, 132]);
    await env.session.dispose();
  });

  it('undo after acceptance sends one timeline.inverse naming the occurrence publication', async () => {
    contractFixture.digest = CURRENT_V2_DIGEST;
    const env = await occurrenceEnvironment({ accepting: true });
    await env.handoff.capture(structuredClone(env.source), windowBasis(env, 'u2', 2500));
    await env.handoff.flush();
    expect(env.handoff.canUndo()).toBe(true);
    const sendsBefore = env.send.mock.calls.length;
    await env.handoff.undo();
    const undoRequests = env.send.mock.calls.slice(sendsBefore).map(([request]) => request)
      .filter(request => request.commands.some(command => command.op === 'timeline.inverse'));
    expect(undoRequests).toHaveLength(1);
    expect(undoRequests[0].commands).toEqual([
      expect.objectContaining({ op: 'timeline.inverse', args: { publications: ['p1'] } }),
    ]);
    await env.session.dispose();
  });
});
