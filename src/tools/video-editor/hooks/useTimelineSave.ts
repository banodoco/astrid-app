import { saveBarInput } from './saveBar.ts';
import { withTimelineBasisDiagnostics } from '../lib/timeline-basis-diagnostics.ts';
import { invalidateDraftReload, recordDraftReloadFailure, registerDraftSafeReloadGuard } from '@/shared/lib/updates/draftSafeReload.ts';
import { type AstridElementOperationAdapter, type ElementTimelineRoutes, type ElementTimelineDocument } from '../runtime/element-adapter.ts';
import type { AstridAgentElementContext } from '../runtime/element-contract.ts';
import { persistedTranscriptItems } from '../data/typed/projectTranscript.ts';
import type { RegistrationSaveOwner } from './timeline-state-types.ts';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { InteractionStateRef } from '@/tools/video-editor/lib/interaction-state.ts';
import { useTimelineCommit, type OwnedRegistryMutation, type TimelineEditMutation } from '@/tools/video-editor/hooks/useTimelineCommit.ts';
import { TimelineEventBus } from '@/tools/video-editor/hooks/useTimelineEventBus.ts';
import { useTimelinePersistence, type RejectedSaveCopy } from '@/tools/video-editor/hooks/useTimelinePersistence.ts';
import { clearTimelineDraftIfSnapshotMatches, loadTimelineDraft } from '@/tools/video-editor/data/timelineDraftIndexedDb.ts';
import { buildTimelineData } from '@/tools/video-editor/lib/timeline-data.ts';
import { getStableConfigSignature } from '@/tools/video-editor/lib/config-utils.ts';
import type { AssetRegistry, TimelineConfig } from '@/tools/video-editor/types/index.ts';
import { usePollSync, type UsePollSyncQueries } from '@/tools/video-editor/hooks/usePollSync.ts';
import type { TimelineStoreApi } from '@/tools/video-editor/hooks/timelineStore.ts';
import { useVideoEditorRuntime } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import { isDataProviderPersistenceEnabled, TimelineSaveError, type DataProvider, type TimelineCommandBasis, type TimelineHeadRevision } from '@/tools/video-editor/data/DataProvider.ts';
import type { TimelineDraftRecord } from '@/tools/video-editor/data/timelineDraftIndexedDb.ts';
import { canonicalJsonStringify, parseTimelineBundle, type TimelineBundleEnvelope } from '@/tools/video-editor/data/typed/timelineBundle.ts';
import type { TimelineData } from '@/tools/video-editor/lib/timeline-data.ts';
import { createTimelineLocalSaveHandoff, isDraftOfDocument, readTimelineOriginalSaveBasis, resolveTimelinePersistenceHandoff, TimelinePersistenceHandoffContext, type TimelineLocalSaveHandoff, type TimelineOriginalSaveBasis, type TimelineSaveSource, type TimelineGestureReadBasis } from './timelineLocalSaveHandoff.ts';
import { createLocalSaveSession, isPermanentLocalSaveRejection, saveFailureOf, type LocalSaveSession, type LocalSaveState } from '../commands/localSaveSession.ts';
import { downloadBlobAsFile } from '@/shared/runtime/browserDownloadRuntime.ts';
import { toOutboxJson } from '../commands/commitOutbox.ts';
import { emitTimelineSaveDiagnostic, markTimelineSaveRejection } from '../lib/timeline-diagnostics.ts';
export { shouldAcceptPolledData } from '@/tools/video-editor/lib/timeline-save-utils.ts';
export type { SaveStatus } from '@/tools/video-editor/hooks/useTimelinePersistence.ts';

type UseTimelineSaveQueries = UsePollSyncQueries;

export type { InteractionStateRef } from '@/tools/video-editor/lib/interaction-state.ts';

interface PendingOriginalSaveRead {
  provider: DataProvider;
  timelineId: string;
  headKey: string;
  original: TimelineData;
  editSeq: number;
  readOrdinal: number;
  promise: Promise<TimelineOriginalSaveBasis>;
  settled: boolean;
}

/**
 * The config with its embedded canonical-head stamp removed, for payload
 * equality: a draft authored on the previous head carries that head's stamp,
 * while the loaded snapshot carries its successor's.
 */
function configWithoutCanonicalHeadStamp(config: TimelineConfig): TimelineConfig {
  const app = config.app && typeof config.app === 'object' && !Array.isArray(config.app)
    ? config.app : null;
  const canonical = app?.canonicalComposition && typeof app.canonicalComposition === 'object'
    && !Array.isArray(app.canonicalComposition)
    ? { ...(app.canonicalComposition as Record<string, unknown>) } : null;
  if (!app || !canonical || !('headRevisionId' in canonical)) return config;
  delete canonical.headRevisionId;
  return { ...config, app: { ...app, canonicalComposition: canonical } };
}

/** Two reads of one stored draft record are equal; a replaced slot is a different record. */
function sameDraftRecord(a: TimelineDraftRecord | null | undefined, b: TimelineDraftRecord | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return canonicalJsonStringify(a) === canonicalJsonStringify(b);
}

/**
 * Whether `record` is still the draft `offered`, after its provider corrected the head marker inside it to the base the
 * draft itself records (`reconcileTimelineDraftHeadMarker`). A shot popup does that while it loads, which can be after
 * the draft was offered. Any other difference is a different draft.
 */
function isOfferedDraftWithHeadMarkerCorrected(record: TimelineDraftRecord, offered: TimelineDraftRecord): boolean {
  const config = record.draft.config as TimelineConfig | undefined;
  const offeredConfig = offered.draft.config as TimelineConfig | undefined;
  const marker = (config?.app?.canonicalComposition as { headRevisionId?: unknown } | undefined)?.headRevisionId;
  return config !== undefined && offeredConfig !== undefined
    && typeof marker === 'string' && marker === record.baseHeadRevisionId
    && sameDraftRecord({ ...record, draft: { ...record.draft, config: configWithoutCanonicalHeadStamp(config) } },
      { ...offered, draft: { ...offered.draft, config: configWithoutCanonicalHeadStamp(offeredConfig) } });
}

/** The reason to show for a local save that was rejected or removed from the queue, or null. */
function localSaveNotice(state: LocalSaveState | null): string | null {
  if (!state) return null;
  if (state.notice) return state.notice;
  const error = state.error;
  if (isPermanentLocalSaveRejection(state) && error && typeof error === 'object' && !Array.isArray(error)
    && typeof error.message === 'string') return error.message;
  return null;
}

const elementParameterOwners = new WeakMap<ElementTimelineRoutes, { context: AstridAgentElementContext; adapter: AstridElementOperationAdapter }>();

/** Share the mounted adapter's authority with its exact Inspector source. */
export function bindElementParameterOwner(routes: ElementTimelineRoutes, context: AstridAgentElementContext, adapter: AstridElementOperationAdapter) {
  const binding = { context, adapter };
  elementParameterOwners.set(routes, binding);
  return () => { if (elementParameterOwners.get(routes) === binding) elementParameterOwners.delete(routes); };
}

/** Keep parameter gestures on the scoped element route, before generic serialization. */
export async function saveElementParameterEdit(current: TimelineData, mutation: TimelineEditMutation,
  basis: TimelineGestureReadBasis, routes: ElementTimelineRoutes, timelineId: string, adapter: AstridElementOperationAdapter) {
  if (basis.kind !== 'element') throw new TimelineSaveError('Element parameter basis is unavailable; draft retained');
  const op = basis.operation;
  if (!op || op.name !== 'timeline.update_element' || !op.params || op.element || op.duration !== undefined
    || op.clip_id !== basis.clipId || op.timeline !== timelineId || op.expected_version !== current.configVersion
    || mutation.type !== 'config' || mutation.pinnedShotGroupsOverride !== undefined || !current.head
    || canonicalJsonStringify(basis.config) !== canonicalJsonStringify(current.config)
    || canonicalJsonStringify(basis.registry) !== canonicalJsonStringify(current.registry)
    || canonicalJsonStringify(mutation.resolvedConfig) !== canonicalJsonStringify({ ...current.resolvedConfig,
      clips: current.resolvedConfig.clips.map(clip => clip.id === op.clip_id
        ? { ...clip, params: { ...clip.params, ...op.params } } : clip) })) {
    throw new TimelineSaveError('Element parameter source changed; draft retained');
  }
  const original = await routes.get(timelineId);
  if (canonicalJsonStringify(original.config) !== canonicalJsonStringify(basis.config)
    || canonicalJsonStringify(original.registry) !== canonicalJsonStringify(basis.registry)
    || canonicalJsonStringify(original.head ?? null) !== canonicalJsonStringify(current.head)
    || original.config_version !== current.configVersion) {
    throw new TimelineSaveError('Element parameter owner changed; draft retained');
  }
  return adapter.execute(op);
}

export function useTimelineSave(
  queries: UseTimelineSaveQueries,
  provider: DataProvider,
  interactionStateRef: InteractionStateRef,
  store: TimelineStoreApi,
  initialData?: TimelineData,
) {
  const { timelineId, assetResolver, timelineEditability, shots, toast } = useVideoEditorRuntime();
  const resolveAssetUrl = useCallback(async (file: string) => {
    if (assetResolver) {
      return await assetResolver.resolveAssetUrl(file);
    }

    return await provider.resolveAssetUrl(file);
  }, [assetResolver, provider]);
  const lastSavedSignatureRef = useRef(initialData?.stableSignature ?? '');
  const savedSeqRef = useRef(0);
  // Start at 0 so a fresh bridge timeline (config_version 0) is not rejected
  // as "stale" by the poll gate (polled < current). The bridge CAS is strict
  // equality, so the first save POSTs expected_version 0 and succeeds.
  const configVersionRef = useRef(initialData?.configVersion ?? 0);
  const headRevisionRef = useRef(initialData?.head);
  const recoveryPendingRef = useRef(false);
  // Includes the asynchronous initial draft check and Retry awaiting an ACK.
  const recoveryActiveRef = useRef(isDataProviderPersistenceEnabled(provider));
  const eventBusRef = useRef(new TimelineEventBus());
  // Recovery Retry performs async read/build work before entering persistence.
  // Canonical reloads must invalidate that work at their shared boundary.
  const recoveryActionGenerationRef = useRef(0);
  const invalidateRecoveryAction = useCallback(() => {
    recoveryActionGenerationRef.current += 1;
  }, []);
  const commit = useTimelineCommit({
    eventBus: eventBusRef.current,
    lastSavedSignatureRef,
    editability: timelineEditability,
    initialData,
    resolveAssetUrl,
  });
  const [originalLocalSaveBasis, setOriginalLocalSaveBasis] = useState<
    { status: 'ready'; value: TimelineOriginalSaveBasis } | { status: 'unavailable'; reason: string } | { status: 'loading' } | null
  >(null);
  const [localSaveState, setLocalSaveState] = useState<LocalSaveState | null>(null);
  // Set once persistence exists; accepted intents reset its progress watchdog.
  const saveProgressRef = useRef<() => void>(() => {});
  const scopedBinding = useContext(TimelinePersistenceHandoffContext);
  const scopedSave = resolveTimelinePersistenceHandoff(scopedBinding, provider, timelineId);
  const localOwner = useMemo(() => ({ provider, timelineId, closed: false, started: false, generation: 0,
    initialization: 'pending' as 'pending' | 'ready' | 'error', operations: 0, operationError: false, failedOutbox: false,
    headKey: '', recovered: false, skipRetainedOwners: false,
    retirement: undefined as Promise<void> | undefined,
    ready: undefined as Promise<TimelineLocalSaveHandoff> | undefined,
    handoff: undefined as TimelineLocalSaveHandoff | undefined,
    session: undefined as LocalSaveSession | undefined }), [provider, timelineId]);
  const usesLocalDocumentSave = Boolean(provider.loadTimelineCommandBasis && provider.commitTimeline && provider.getRecoverableIdentity);
  // A provider that resolves a save against its exact recorded base — the
  // Runtime's local document save, or an at-head publish — can only be handed
  // a draft whose whole pin (project, timeline, revision, publication) is
  // proven, so its recovery controls are gated on that pin.
  const resolvesAgainstRecordedBase = Boolean(provider.saveTimelineAtHead || usesLocalDocumentSave);
  // The original read and a session's initial Saved notification both precede
  // the handoff. UI gestures must wait for the owner that can actually save them.
  const isTimelineEditingReady = useCallback(() => !usesLocalDocumentSave || (
    !localOwner.closed && localOwner.initialization === 'ready' && Boolean(localOwner.handoff)
  ), [localOwner, usesLocalDocumentSave]);
  const timelineEditingReady = isTimelineEditingReady();
  // Bumped to run the save-session bootstrap again after it failed.
  const [bootstrapEpoch, setBootstrapEpoch] = useState(0);
  const restartLocalSession = useCallback(() => {
    const old = localOwner.session;
    // Clear a prior bootstrap failure immediately while this owner is being
    // replaced. The status bar must describe the pending replacement, not the
    // failed session being retired.
    localOwner.initialization = 'pending';
    if (old) {
      // A session that started but could not settle its owners is retired; the next bootstrap recovers them again.
      localOwner.generation++;
      localOwner.session = undefined;
      localOwner.handoff = undefined;
      localOwner.ready = undefined;
      localOwner.started = false;
      localOwner.retirement = old.dispose().catch(() => {});
    }
    setLocalSaveState(null);
    setBootstrapEpoch((epoch) => epoch + 1);
  }, [localOwner]);
  const localOperationBoundaryRef = useRef(invalidateDraftReload);
  // Stable from the first render: a gesture during assembly cannot fall through
  // to the old snapshot writer while the verified original is being loaded.
  const localDocumentSave = useMemo<TimelineLocalSaveHandoff | undefined>(() => usesLocalDocumentSave ? {
    async capture(source, gestureBasis) {
      emitTimelineSaveDiagnostic('capture-called', () => ({ owner: localOwner, timelineId: localOwner.timelineId,
        source, gesture: gestureBasis,
        clipId: gestureBasis && 'clipId' in gestureBasis ? gestureBasis.clipId : undefined,
        generation: localOwner.generation, closed: localOwner.closed, sessionPresent: Boolean(localOwner.session) }));
      try {
        const original = structuredClone(source);
        const originalReads = gestureBasis ? structuredClone(gestureBasis) : undefined;
        if (localOwner.closed || !localOwner.ready) throw markTimelineSaveRejection(new TimelineSaveError('Original local save session is unavailable; draft retained'), 'capture-owner-unavailable', 'TimelineSaveError');
        const handoff = await localOwner.ready;
        if (localOwner.closed) throw markTimelineSaveRejection(new TimelineSaveError('Local save session was replaced; draft retained'), 'capture-owner-replaced', 'TimelineSaveError');
        await handoff.capture(original, originalReads);
        emitTimelineSaveDiagnostic('capture-resolved', () => ({ owner: localOwner, timelineId: localOwner.timelineId,
          source: original, gesture: originalReads,
          generation: localOwner.generation, closed: localOwner.closed, sessionPresent: Boolean(localOwner.session) }));
      } catch (error) {
        emitTimelineSaveDiagnostic('capture-rejected', () => ({ error, owner: localOwner, timelineId: localOwner.timelineId,
          gesture: gestureBasis,
          generation: localOwner.generation, closed: localOwner.closed, sessionPresent: Boolean(localOwner.session) }));
        throw error;
      }
    },
    async flush() {
      if (localOwner.closed || !localOwner.ready) throw new TimelineSaveError('Original local save session is unavailable; draft retained');
      const handoff = await localOwner.ready;
      if (localOwner.closed) throw new TimelineSaveError('Local save session was replaced; draft retained');
      try { return await handoff.flush(); }
      catch (error) { recordDraftReloadFailure(); throw error; }
    },
    status: () => localOwner.session?.getState().status,
    ownerId: () => localOwner.session?.getState().ownerId,
    writeRecoveryDraft: (write) => localOwner.session?.writeRecoveryDraft(write) ?? write(),
    async discharge(mode, exported, stillCurrent) {
      // A failed bootstrap has no session and nothing queued to leave.
      const handoff = await localOwner.ready?.catch(() => undefined);
      if (localOwner.closed) return;
      if (!handoff) {
        if (mode === 'latest' && localOwner.initialization === 'error') {
          // The failed bootstrap may have discovered a foreign owner that this
          // tab cannot claim. Leave that row untouched and start an independent
          // owner for subsequent edits.
          localOwner.skipRetainedOwners = true;
          restartLocalSession();
        }
        return;
      }
      if (mode === 'latest' && !localOwner.session?.getState().ownerId) {
        // This tab could not claim the retained owner (typically because
        // another tab holds it). Discarding its offer starts a new owner;
        // session cleanup must leave the foreign row untouched.
        localOwner.skipRetainedOwners = true;
        restartLocalSession();
        return;
      }
      const receipt = await handoff.discharge?.(mode, exported, stillCurrent);
      if (localOwner.session?.getState().status === 'saved') localOwner.operationError = false;
      return receipt;
    },
    remoteHistoryAvailable: () => localOwner.handoff?.remoteHistoryAvailable() ?? false,
    canRequestHistory: (head) => localOwner.handoff?.canRequestHistory?.(head) ?? false,
    refreshHistory: async () => {
      const handoff = await localOwner.ready;
      if (localOwner.closed || !handoff) return;
      await handoff.refreshHistory?.();
      if (!localOwner.closed) setLocalSaveState((current) => current ? { ...current } : current);
    },
    canUndo: () => localOwner.handoff?.canUndo() ?? false,
    canRedo: () => localOwner.handoff?.canRedo() ?? false,
    undo: async () => {
      localOperationBoundaryRef.current();
      localOwner.operations++;
      try {
        const handoff = await localOwner.ready;
        if (localOwner.closed || !handoff) throw new TimelineSaveError('Original local save session is unavailable; draft retained');
        await handoff.undo();
        localOwner.operationError = false;
      } catch (error) { localOwner.operationError = true; recordDraftReloadFailure(); throw error; }
      finally { localOwner.operations--; if (!localOwner.closed) setLocalSaveState((current) => current ? { ...current } : current); }
    },
    redo: async () => {
      localOperationBoundaryRef.current();
      localOwner.operations++;
      try {
        const handoff = await localOwner.ready;
        if (localOwner.closed || !handoff) throw new TimelineSaveError('Original local save session is unavailable; draft retained');
        await handoff.redo();
        localOwner.operationError = false;
      } catch (error) { localOwner.operationError = true; recordDraftReloadFailure(); throw error; }
      finally { localOwner.operations--; if (!localOwner.closed) setLocalSaveState((current) => current ? { ...current } : current); }
    },
  } : undefined, [localOwner, usesLocalDocumentSave, restartLocalSession, provider, timelineId]);
  useEffect(() => {
    localOwner.closed = false;
    emitTimelineSaveDiagnostic('owner-init', () => ({ owner: localOwner, timelineId: localOwner.timelineId, closed: localOwner.closed,
      generation: localOwner.generation, sessionPresent: Boolean(localOwner.session) }));
    setLocalSaveState(null);
    return () => {
      localOwner.closed = true;
      localOwner.generation++;
      localOwner.started = false;
      localOwner.ready = undefined;
      localOwner.handoff = undefined;
      emitTimelineSaveDiagnostic('owner-closed', () => ({ owner: localOwner, timelineId: localOwner.timelineId, closed: localOwner.closed,
        generation: localOwner.generation, sessionPresent: Boolean(localOwner.session) }));
      void localOwner.session?.dispose().catch(() => {});
    };
  }, [localOwner]);
  useEffect(() => scopedSave?.subscribeState?.(setLocalSaveState), [scopedSave]);
  const { dataRef: localDataRef, editSeqRef: localEditSeqRef, commitData: adoptCanonicalData } = commit;
  const originalHeadKey = canonicalJsonStringify(commit.data?.head ?? null);
  // Updated only after commit. A suspended/aborted render cannot supply a
  // dependency-change claim. Cleanup alone cannot distinguish unmount from
  // replacement; the next committed effect supplies that observation.
  const committedBasisDependencies = useRef<readonly unknown[] | null>(null);
  const basisReadOrdinal = useRef(0);
  const pendingOriginalSaveReadRef = useRef<PendingOriginalSaveRead | null>(null);
  useEffect(() => {
    const dependencies = [provider, timelineId, originalHeadKey, localDataRef, localEditSeqRef, adoptCanonicalData, localOwner, resolveAssetUrl, usesLocalDocumentSave];
    const previous = committedBasisDependencies.current;
    committedBasisDependencies.current = dependencies;
    emitTimelineSaveDiagnostic('basis-dependencies-committed', () => ({ owner: localOwner,
      generation: localOwner.generation, dependencyBaselinePresent: previous !== null,
      providerChanged: previous ? !Object.is(previous[0], provider) : undefined,
      timelineChanged: previous ? !Object.is(previous[1], timelineId) : undefined,
      headChanged: previous ? !Object.is(previous[2], originalHeadKey) : undefined,
      dataRefChanged: previous ? !Object.is(previous[3], localDataRef) : undefined,
      editSeqRefChanged: previous ? !Object.is(previous[4], localEditSeqRef) : undefined,
      adoptionChanged: previous ? !Object.is(previous[5], adoptCanonicalData) : undefined,
      ownerChanged: previous ? !Object.is(previous[6], localOwner) : undefined,
      resolverChanged: previous ? !Object.is(previous[7], resolveAssetUrl) : undefined,
      localSaveChanged: previous ? !Object.is(previous[8], usesLocalDocumentSave) : undefined }));
    let previousDisposal = localOwner.retirement;
    let sessionCreation: Promise<LocalSaveSession> | undefined;
    if (localOwner.started) {
      if (localOwner.headKey === originalHeadKey || localOwner.session?.getState().status !== 'saved'
        || localEditSeqRef.current !== savedSeqRef.current) return;
      // A clean poll/reload establishes a new original, after retiring the old
      // display owner. Dirty chains retain their original physical bindings.
      localOwner.generation++;
      localOwner.initialization = 'pending';
      invalidateDraftReload();
      previousDisposal = localOwner.session.dispose();
      localOwner.session = undefined;
      localOwner.handoff = undefined;
      localOwner.started = false;
      emitTimelineSaveDiagnostic('owner-retired', () => ({ owner: localOwner, timelineId,
        generation: localOwner.generation, sessionPresent: Boolean(localOwner.session) }));
    }
    const original = localDataRef.current;
    if (!provider.loadTimelineCommandBasis || !original?.head) {
      emitTimelineSaveDiagnostic('basis-unavailable', () => ({ owner: localOwner, timelineId,
        mounted: original, basisStatus: 'unavailable' }));
      setOriginalLocalSaveBasis(null);
      return;
    }
    let cancelled = false;
    const editSeq = localEditSeqRef.current;
    if (editSeq !== savedSeqRef.current || original.editProjection?.kind === 'local') {
      emitTimelineSaveDiagnostic('basis-unavailable', () => ({ owner: localOwner, timelineId,
        mounted: original, basisStatus: 'unavailable' }));
      setOriginalLocalSaveBasis({ status: 'unavailable', reason: 'Original verified read must precede local edits' });
      return;
    }
    setOriginalLocalSaveBasis({ status: 'loading' });
    const readGeneration = localOwner.generation;
    const pending = pendingOriginalSaveReadRef.current;
    const samePendingRead = pending && !pending.settled
      && pending.provider === provider && pending.timelineId === timelineId
      && pending.headKey === originalHeadKey && pending.original === original
      && pending.editSeq === editSeq;
    let readOrdinal: number;
    let originalRead: Promise<TimelineOriginalSaveBasis>;
    if (samePendingRead) {
      readOrdinal = pending.readOrdinal;
      originalRead = pending.promise;
    } else {
      readOrdinal = ++basisReadOrdinal.current;
      emitTimelineSaveDiagnostic('basis-read', () => ({ owner: localOwner, timelineId,
        basisReadOrdinal: readOrdinal, mounted: original, basisStatus: 'loading', generation: readGeneration }));
      originalRead = withTimelineBasisDiagnostics(provider, observation => {
        emitTimelineSaveDiagnostic('basis-operation', () => ({ ...observation, owner: localOwner,
          generation: readGeneration, basisReadOrdinal: readOrdinal,
          current: !cancelled && !localOwner.closed && readGeneration === localOwner.generation }));
      }, () => readTimelineOriginalSaveBasis(provider, timelineId, {
        config: original.config, registry: original.registry, head: original.head,
        ...(original.sourceItemsBySchemaRef !== undefined ? { bundle: {
          schema_version: 1, itemsBySchemaRef: persistedTranscriptItems(original.sourceItemsBySchemaRef),
          ...(original.transcriptReferences ? { transcriptReferences: original.transcriptReferences } : {}),
        } } : {}),
      }));
      const record: PendingOriginalSaveRead = { provider, timelineId, headKey: originalHeadKey, original, editSeq,
        readOrdinal, promise: originalRead, settled: false };
      pendingOriginalSaveReadRef.current = record;
      void originalRead.then(() => {
        record.settled = true;
        if (pendingOriginalSaveReadRef.current === record) pendingOriginalSaveReadRef.current = null;
      }, () => {
        record.settled = true;
        if (pendingOriginalSaveReadRef.current === record) pendingOriginalSaveReadRef.current = null;
      });
    }
    void originalRead.then((value) => {
      if (cancelled) return;
      emitTimelineSaveDiagnostic(() => localEditSeqRef.current === editSeq ? 'basis-ready' : 'basis-unavailable', () => ({
        owner: localOwner, timelineId, mounted: localDataRef.current, basis: value,
        basisStatus: localEditSeqRef.current === editSeq ? 'ready' : 'unavailable', generation: readGeneration, basisReadOrdinal: readOrdinal }));
      setOriginalLocalSaveBasis(localEditSeqRef.current === editSeq
        ? { status: 'ready', value }
        : { status: 'unavailable', reason: 'Local edits preceded completion of the original verified read' });
    }).catch((error: unknown) => {
      emitTimelineSaveDiagnostic('basis-error', () => ({ error, owner: localOwner, timelineId,
        mounted: localDataRef.current, basisStatus: 'error', generation: readGeneration, basisReadOrdinal: readOrdinal, closed: localOwner.closed, current: !cancelled }));
      if (!cancelled) setOriginalLocalSaveBasis({ status: 'unavailable', reason: error instanceof Error ? error.message : String(error) });
    });
    if (usesLocalDocumentSave) {
      localOwner.started = true;
      localOwner.headKey = originalHeadKey;
      const generation = localOwner.generation;
      const isCurrent = () => !localOwner.closed && generation === localOwner.generation;
      localOwner.ready = (async () => {
        const verified = await originalRead;
        if (cancelled || !isCurrent() || localEditSeqRef.current !== editSeq) {
          throw markTimelineSaveRejection(new TimelineSaveError('Local edits preceded the original verified read; draft retained'), 'owner-original-read-invalidated', 'TimelineSaveError');
        }
        const identity = await provider.getRecoverableIdentity!();
        emitTimelineSaveDiagnostic('identity-read', () => ({ owner: localOwner, timelineId,
          identityPresent: identity != null, closed: localOwner.closed, current: isCurrent(), generation }));
        if (cancelled || !isCurrent()) throw markTimelineSaveRejection(new Error('Local save session replaced during identity read'), 'owner-identity-invalidated', 'Error');
        await previousDisposal;
        if (!isCurrent()) throw markTimelineSaveRejection(new Error('Local save session replaced during owner retirement'), 'owner-retirement-invalidated', 'Error');
        let adoptedSource = structuredClone(verified.source);
        const skipRetainedOwners = localOwner.skipRetainedOwners;
        sessionCreation = createLocalSaveSession({
          scope: { ...identity, projectId: verified.initial.canonicalDocument.project_id, timelineId },
          // A foreign retained owner is not ours to discard. The next hook
          // bootstrap after explicit Discard claims a fresh independent owner.
          skipRetainedOwners,
          initial: verified.initial, document: toOutboxJson(verified.initial.canonicalDocument),
          send: (request, key) => provider.commitTimeline!(request, key),
          loadLatest: () => provider.loadTimelineCommandBasis!(timelineId),
          progress: () => { if (isCurrent()) saveProgressRef.current(); },
          // The draft of a recovered edit was written by an editor that is gone, so no save of this one clears it. The
          // slot is shared and one outbox can leave drafts of edits it never kept: only a draft of the accepted
          // document goes, and only if the slot still holds that same record when it is deleted.
          recoverySettled: (ownerId, document) => {
            const key = provider.getTimelineDraftRecoveryMetadata?.().recoveryKey ?? timelineId;
            void loadTimelineDraft(key).then(async (record) => {
              if (record?.outboxOwnerId === ownerId
                && isDraftOfDocument(record.draft, document as unknown as TimelineCommandBasis['canonicalDocument'])) {
                await clearTimelineDraftIfSnapshotMatches(key, record);
              }
            }).catch(() => {});
          },
          // Through the handoff, so the next edit is authored on the head this retry lands on. The edit itself is
          // acknowledged by the effect on the session's saved state, as for a retry the person asks for.
          retry: async () => {
            if (!isCurrent()) return;
            await (localOwner.handoff ?? localOwner.session)?.flush();
            if (!isCurrent()) return;
            localOwner.operationError = false;
            localOwner.failedOutbox = false;
            setLocalSaveState((current) => current ? { ...current } : current);
          },
          changed: (state) => {
            if (isCurrent() && ['retry', 'blocked', 'conflict', 'error'].includes(state.status)) recordDraftReloadFailure();
            emitTimelineSaveDiagnostic('session-changed', () => ({ owner: localOwner, timelineId,
              state, current: isCurrent(), closed: localOwner.closed, generation,
              sessionPresent: Boolean(localOwner.session) }));
            if (isCurrent()) setLocalSaveState(state);
          },
          prepareDisplay: async (basis, draft) => {
            const document = (draft ?? basis.canonicalDocument) as unknown as typeof basis.canonicalDocument;
            const parent = document.parent_revision.payload;
            const { bundle, ...config } = parent.config as unknown as TimelineConfig & { bundle?: TimelineBundleEnvelope };
            const registry = parent.registry as unknown as AssetRegistry;
            if (bundle) parseTimelineBundle(bundle);
            const head: TimelineHeadRevision = { projectId: document.project_id, timelineId: document.timeline_id,
              headRevisionId: basis.head.revisionId, headPublicationId: basis.head.publicationId };
            // The numeric UI counter is local; it is never used as a physical pin.
            const next = await buildTimelineData(config, registry, resolveAssetUrl,
              configVersionRef.current, bundle?.itemsBySchemaRef, head, bundle?.transcriptReferences);
            const source: TimelineSaveSource = { config: next.config, registry: next.registry, head,
              ...(bundle === undefined ? {} : { bundle }) };
            return { document: toOutboxJson(document), adopt() {
              emitTimelineSaveDiagnostic('adoption-start', () => ({ owner: localOwner, timelineId,
                mounted: localDataRef.current, source, current: isCurrent(), generation,
                scopeMatched: head.timelineId === timelineId && head.projectId === verified.initial.canonicalDocument.project_id }));
              if (!isCurrent()) return;
              adoptedSource = source;
              localOwner.headKey = canonicalJsonStringify(head);
              headRevisionRef.current = head;
              adoptCanonicalData(next, { save: false, skipHistory: true, updateLastSavedSignature: true });
              emitTimelineSaveDiagnostic('adoption-complete', () => ({ owner: localOwner, timelineId,
                mounted: localDataRef.current, source, current: isCurrent(), generation }));
            } };
          },
        });
        const session = await sessionCreation;
        if (!isCurrent()) { await session.dispose(); throw markTimelineSaveRejection(new Error('Local save session replaced during outbox claim'), 'owner-claim-invalidated', 'Error'); }
        localOwner.session = session;
        emitTimelineSaveDiagnostic('session-created', () => ({ owner: localOwner, timelineId,
          sessionPresent: true, current: isCurrent(), generation, basis: verified, mounted: localDataRef.current }));
        const owners = skipRetainedOwners ? [] : session.getState().recoverableOwners;
        // Each owner is a separate editor session's retained work; recover them in turn. One that does
        // not settle stops the rest, which stay retained until the next load.
        for (const owner of owners) {
          localOwner.recovered = true;
          // A recover that throws (an owner held by another tab, a row that cannot be verified) must not fail the
          // whole bootstrap: the handoff is still built, and Discard (or Try again) reaches the session.
          try { await session.recover(owner); } catch { break; }
          emitTimelineSaveDiagnostic('session-recovered', () => ({ owner: localOwner, timelineId,
            current: isCurrent(), generation, sessionPresent: true }));
          if (session.getState().status !== 'saved') break;
        }
        let initial = verified.initial;
        if (owners.length && session.hasRejectedDisplay()) {
          // The source and the handoff's authored document both start at the
          // recovered suffix, on the original verified head.
          initial = { ...session.getDisplayBasis(),
            canonicalDocument: session.getDocument() as unknown as TimelineCommandBasis['canonicalDocument'] };
        }
        if (owners.length && session.getState().status === 'saved') {
          initial = await session.flush();
          const latest = await provider.loadTimelineCommandBasis!(timelineId);
          if (canonicalJsonStringify(latest.head) === canonicalJsonStringify(initial.head)) {
            initial = { ...initial, history: latest.history };
          }
        }
        if (!isCurrent()) throw markTimelineSaveRejection(new Error('Local save session replaced during history read'), 'owner-history-invalidated', 'Error');
        const handoff = createTimelineLocalSaveHandoff({ initial, source: adoptedSource, session,
          stillCurrent: () => !localOwner.closed,
          loadHistory: () => (provider.loadTimelineCommandHistory ?? provider.loadTimelineCommandBasis)!.call(provider, timelineId),
          adopted: () => {
            emitTimelineSaveDiagnostic('adopted-read', () => ({ owner: localOwner, timelineId,
              mounted: localDataRef.current, source: adoptedSource, basis: verified,
              current: isCurrent(), generation, sessionPresent: Boolean(localOwner.session) }));
            return { source: adoptedSource,
              receipt: { configVersion: configVersionRef.current, head: adoptedSource.head! } };
          } });
        localOwner.handoff = handoff;
        localOwner.initialization = 'ready';
        localOwner.skipRetainedOwners = false;
        emitTimelineSaveDiagnostic('handoff-ready', () => ({ owner: localOwner, timelineId,
          basis: verified, basisStatus: 'ready', current: isCurrent(), generation, sessionPresent: Boolean(localOwner.session),
          mounted: localDataRef.current }));
        setLocalSaveState((current) => current ? { ...current } : current);
        return handoff;
      })();
      void localOwner.ready.catch((error: unknown) => {
        if (isCurrent()) { localOwner.initialization = 'error'; recordDraftReloadFailure(); }
        emitTimelineSaveDiagnostic('owner-error', () => ({ error, owner: localOwner, timelineId,
          closed: localOwner.closed, current: isCurrent(), generation, sessionPresent: Boolean(localOwner.session) }));
        if (isCurrent()) {
          // The reason is kept typed alongside the Runtime's own words: the bar names
          // each one in the person's terms instead of echoing a protocol sentence.
          const failure = saveFailureOf(error);
          setLocalSaveState({ status: 'error', recoverableOwners: [],
            error: { message: error instanceof Error ? error.message : String(error), ...(failure ? { failure } : {}) } });
        }
      });
    }
    return () => { cancelled = true;
      if (!localOwner.session) {
        // A cancelled bootstrap has no live session to retain. Let the same
        // owner restart, and retire any claim already in flight before reuse.
        localOwner.generation++;
        localOwner.started = false;
        localOwner.ready = undefined;
        localOwner.retirement = sessionCreation?.then(session => session.dispose(), () => {}) ?? previousDisposal;
      }
      emitTimelineSaveDiagnostic('lifecycle-cancel', () => ({ owner: localOwner, timelineId,
        closed: localOwner.closed, generation: readGeneration, basisReadOrdinal: readOrdinal, sessionPresent: Boolean(localOwner.session) }));
    };
  }, [provider, timelineId, originalHeadKey, localDataRef, localEditSeqRef, adoptCanonicalData, localOwner, resolveAssetUrl, usesLocalDocumentSave, bootstrapEpoch]);
  const persistence = useTimelinePersistence({
    store,
    provider,
    timelineId,
    resolveAssetUrl,
    assetResolver,
    eventBus: eventBusRef.current,
    dataRef: commit.dataRef,
    commitData: commit.commitData,
    selectedClipIdRef: commit.selectedClipIdRef,
    selectedTrackIdRef: commit.selectedTrackIdRef,
    editSeqRef: commit.editSeqRef,
    savedSeqRef,
    configVersionRef,
    headRevisionRef,
    recoveryPendingRef,
    recoveryActiveRef,
    lastSavedSignatureRef,
    interactionStateRef,
    onCanonicalReloadStart: invalidateRecoveryAction,
    localDocumentSave,
    diagnosticOwner: localOwner,
  });
  const { clearDeferredRecoverySave, resumeDeferredRecoverySave } = persistence;
  localOperationBoundaryRef.current = persistence.invalidateTimelineRecovery;
  const isTimelineSavePending = useCallback(() => isDataProviderPersistenceEnabled(provider) && (persistence.isTimelineSavePending()
    || Boolean(localDocumentSave && (localOwner.initialization !== 'ready'
      || localOwner.session?.getState().status !== 'saved'))
    || localOwner.operations > 0 || localOwner.operationError),
  [persistence.isTimelineSavePending, localDocumentSave, localOwner, provider]);
  const guardOwner = useMemo(() => ({
    read: isTimelineSavePending,
    flush: async () => {},
    reload: async () => {},
    durable: (): boolean => false,
  }), [localOwner]);
  guardOwner.read = isTimelineSavePending;
  guardOwner.flush = async () => {
    if (localOwner.closed) throw new Error('Timeline owner closed with unresolved work. Reopen and recover the draft.');
    if (localOwner.operations) throw new Error('Timeline operation is still pending.');
    if (localDocumentSave && !localOwner.ready) throw new Error('Timeline identity is not ready.');
    const handoff = localDocumentSave ? await localOwner.ready : undefined;
    // Captures must settle before a clean-session flush can adopt canonical data.
    await persistence.flushTimelineSaveForUpdate();
    if (handoff) {
      if (localOwner.session?.getState().status !== 'saved') await handoff.flush();
      if (localOwner.failedOutbox && localOwner.session?.getState().status === 'saved') {
        localOwner.operationError = false;
        localOwner.failedOutbox = false;
      }
    }
    if (isTimelineSavePending()) throw new Error('Timeline owner has unresolved work.');
  };
  guardOwner.reload = async () => {
    try { await guardOwner.flush(); }
    catch {
      if (localOwner.closed || localOwner.operations || localOwner.operationError) throw new Error('Timeline owner has unresolved work.');
      await persistence.preserveTimelineDraftForReload();
    }
  };
  guardOwner.durable = () => !isTimelineSavePending() || (!localOwner.operations
    && !localOwner.operationError && persistence.isTimelineDraftDurableForReload());
  useLayoutEffect(() => isDataProviderPersistenceEnabled(provider) ? registerDraftSafeReloadGuard({
    label: 'Timeline owner', retainUnresolved: true,
    flush: () => guardOwner.flush(), isDirty: () => guardOwner.read(),
    flushForReload: () => guardOwner.reload(), isDirtyForReload: () => !guardOwner.durable(),
  }) : undefined, [guardOwner, provider]);
  const resumeDeferredRecoverySaveRef = useRef(resumeDeferredRecoverySave);
  resumeDeferredRecoverySaveRef.current = resumeDeferredRecoverySave;

  useEffect(() => {
    return eventBusRef.current.on('scheduleSave', persistence.scheduleSave);
  }, [persistence.scheduleSave]);

  usePollSync({
    store,
    queries,
    provider,
    resolveAssetUrl,
    commitData: commit.commitData,
    dataRef: commit.dataRef,
    selectedClipIdRef: commit.selectedClipIdRef,
    selectedTrackIdRef: commit.selectedTrackIdRef,
    editSeqRef: commit.editSeqRef,
    pendingOpsRef: commit.pendingOpsRef,
    savedSeqRef,
    configVersionRef,
    headRevisionRef,
    recoveryActiveRef,
    canonicalReloadInProgressRef: persistence.canonicalReloadInProgressRef,
    lastSavedSignatureRef,
    isSavingRef: persistence.isSavingRef,
    isConflictExhaustedRef: persistence.isConflictExhaustedRef,
    interactionStateRef,
    canonicalShotDraftActive: Boolean(shots.canonicalDraft),
  });

  // One-slot recovery draft (plan-v5 B9): after the timeline data loads, offer
  // any draft left by a crash / offline edit / save-as-copy. Offered once per
  // mount; the shell renders Retry / Discard.
  const [recoveryOffer, setRecoveryDraft] = useState<{
    updatedAt: string;
    baseVersion: number;
    retryAllowed: boolean;
    /** The draft was made on a head that is not the one the editor now has; it cannot be re-applied. */
    baseGone: boolean;
    /** The draft never recorded the publication it was authored on; its exact base is unprovable. */
    pinMissing?: true;
    /** The draft recorded a publication this timeline no longer has at that revision. */
    publicationMoved?: true;
  } | null>(null);
  const [recoveryActionRefused, setRecoveryActionRefused] = useState(false);
  const recoveryRestoreInFlightRef = useRef(false);
  const offeredRecoverySnapshotRef = useRef<Awaited<ReturnType<typeof loadTimelineDraft>>>(null);
  const recoveryRetrySeqRef = useRef<number | null>(null);
  const [recoveredAsDirty, setRecoveredAsDirty] = useState(false);
  const recoveryCheckedScopeRef = useRef<string | null>(null);
  const recoveryKey = provider.getTimelineDraftRecoveryMetadata?.().recoveryKey ?? timelineId;
  const recoveryScope = `${timelineId}\u0000${recoveryKey}`;
  const fallbackCanonicalReloadInProgressRef = useRef(false);
  const canonicalReloadInProgressRef = persistence.canonicalReloadInProgressRef
    ?? fallbackCanonicalReloadInProgressRef;

  const hasTimelineData = commit.data !== null;
  useEffect(() => {
    if (!localOwner.recovered || localSaveState?.status !== 'saved') return;
    // The outbox has replayed the durable request; the older recovery slot
    // cannot become a second submission of the same gesture.
    invalidateRecoveryAction();
    setRecoveryDraft(null);
    setRecoveredAsDirty(false);
    recoveryPendingRef.current = false;
    recoveryActiveRef.current = false;
    resumeDeferredRecoverySave();
  }, [invalidateRecoveryAction, localOwner, localSaveState?.status, resumeDeferredRecoverySave]);
  /**
   * How a recovery draft's recorded base stands against the head this editor
   * adopted. The publication is part of the pin: a draft that never recorded
   * one is never handed the current head's publication, however exactly its
   * revision matches, because nothing then proves which acceptance of that
   * revision the draft was authored on.
   */
  const recoveryBase = useCallback((record: TimelineDraftRecord):
  | { kind: 'exact'; head: TimelineHeadRevision }
  | { kind: 'foreign' | 'unprovable' | 'publication-moved' } => {
    const scope = headRevisionRef.current ?? commit.dataRef.current?.head;
    if (!scope || record.timelineId !== timelineId
      || record.baseHeadProjectId !== scope.projectId
      || record.baseHeadTimelineId !== scope.timelineId
      || !(record.baseHeadRevisionId === null || (typeof record.baseHeadRevisionId === 'string' && record.baseHeadRevisionId.length > 0))) {
      return { kind: 'foreign' };
    }
    const publication = record.baseHeadPublicationId;
    const scopePublication = scope.headPublicationId ?? null;
    if (publication === undefined || publication === null) {
      // A provider whose own heads carry no acceptance identity keeps working
      // exactly as before; a scope that has one cannot be projected onto a
      // draft that never recorded its own.
      return scopePublication === null
        ? { kind: 'exact', head: { projectId: scope.projectId, timelineId: scope.timelineId, headRevisionId: record.baseHeadRevisionId } }
        : { kind: 'unprovable' };
    }
    // The draft's own pin is the only authority: restore exactly that pair.
    return publication === scopePublication
      ? { kind: 'exact', head: { projectId: scope.projectId, timelineId: scope.timelineId,
          headRevisionId: record.baseHeadRevisionId, headPublicationId: publication } }
      : { kind: 'publication-moved' };
  }, [commit.dataRef, timelineId]);
  const offerRecovery = useCallback((record: TimelineDraftRecord) => {
    setRecoveryActionRefused(false);
    recoveryRetrySeqRef.current = null;
    offeredRecoverySnapshotRef.current = record;
    recoveryPendingRef.current = true;
    recoveryActiveRef.current = true;
    // A whole-document draft can only be sent on the head it was authored on. When that head is gone (a rebuilt
    // Runtime, or the timeline moved on), nothing can re-apply it: say so, and do not offer Try again.
    const current = headRevisionRef.current ?? commit.dataRef.current?.head;
    // (The local document save path refuses any other base at its head check; head-addressed providers send it as is.)
    const baseGone = Boolean(usesLocalDocumentSave && typeof record.baseHeadRevisionId === 'string'
      && current && record.baseHeadRevisionId !== current.headRevisionId);
    const base = recoveryBase(record);
    setRecoveryDraft({ updatedAt: record.updatedAt, baseVersion: record.baseVersion, baseGone,
      ...(base.kind === 'unprovable' ? { pinMissing: true as const } : {}),
      ...(base.kind === 'publication-moved' ? { publicationMoved: true as const } : {}),
      retryAllowed: !baseGone && (!resolvesAgainstRecordedBase || base.kind === 'exact') });
  }, [commit.dataRef, headRevisionRef, recoveryBase, resolvesAgainstRecordedBase, usesLocalDocumentSave]);
  useEffect(() => {
    // No durable persistence (a read-only example, the editor tour) means no draft was ever written to offer.
    if (!isDataProviderPersistenceEnabled(provider)) return;
    if (!hasTimelineData || recoveryCheckedScopeRef.current === recoveryScope) {
      return;
    }
    recoveryCheckedScopeRef.current = recoveryScope;
    const loadedData = commit.dataRef.current;
    if (!loadedData) return;
    const checkStartedAt = Date.now();
    const editSeqAtCheck = commit.editSeqRef.current;
    const actionGenerationAtCheck = recoveryActionGenerationRef.current;
    let cancelled = false;
    let completed = false;
    let discoveryFailed = false;
    void Promise.resolve().then(() => {
      if (typeof indexedDB === 'undefined') throw new Error('Timeline recovery storage is unavailable.');
      return loadTimelineDraft(recoveryKey);
    })
      .then((record) => {
        if (cancelled || !record
          || recoveryCheckedScopeRef.current !== recoveryScope
          || recoveryActionGenerationRef.current !== actionGenerationAtCheck) {
          return;
        }
        // Do not call a draft written after this editor session began a
        // recovery check "recovered". A normal edit can create that durable
        // draft before this IndexedDB read finishes.
        const updatedAt = Date.parse(record.updatedAt);
        if (commit.editSeqRef.current !== editSeqAtCheck
          && Number.isFinite(updatedAt)
          && updatedAt >= checkStartedAt) return;
        const draft = record.draft as { config?: TimelineConfig; registry?: AssetRegistry; bundle?: TimelineBundleEnvelope | null };
        // Content equality cannot lend provenance to a legacy Runtime draft.
        if (resolvesAgainstRecordedBase && recoveryBase(record).kind !== 'exact') {
          // An unprovable base is never silently discarded as "already saved":
          // the draft is offered, with the reason it cannot be sent back.
          offerRecovery(record);
          return;
        }
        // A save ACK clears the slot asynchronously. Another tab can load the
        // record in that window (or a late draft write can race the clear), so
        // the mere presence of a slot is not proof of unsaved work. If the
        // draft is already the server snapshot, discard it silently instead
        // of showing a false recovery banner.
        const loadedBundle = loadedData.sourceItemsBySchemaRef
          ? {
              schema_version: 1,
              itemsBySchemaRef: persistedTranscriptItems(loadedData.sourceItemsBySchemaRef),
              ...(loadedData.transcriptReferences ? {transcriptReferences:loadedData.transcriptReferences}:{}),
            }
          : null;
        const draftBundle = draft.bundle ?? null;
        if (
          draft.config
          && getStableConfigSignature(configWithoutCanonicalHeadStamp(draft.config), draft.registry ?? { assets: {} })
            === getStableConfigSignature(configWithoutCanonicalHeadStamp(loadedData.config), loadedData.registry)
          && canonicalJsonStringify(draftBundle) === canonicalJsonStringify(loadedBundle)
        ) {
          // A slot based on a superseded head whose payload is exactly the
          // current snapshot was accepted by that successor head: discard it
          // as already saved instead of offering it as base-gone recovery.
          const currentHeadRevisionId = headRevisionRef.current?.headRevisionId
            ?? loadedData.head?.headRevisionId;
          const alreadySaved = recoveryKey === timelineId
            || (typeof record.baseHeadRevisionId === 'string' && Boolean(currentHeadRevisionId)
              && record.baseHeadRevisionId !== currentHeadRevisionId);
          if (alreadySaved) {
            void clearTimelineDraftIfSnapshotMatches(recoveryKey, record).catch(() => {});
            return;
          }
          // Some providers hydrate this stable occurrence slot directly into
          // the visible editor. It is still an unacknowledged draft and must
          // remain retryable even though its signature matches the loaded data.
          setRecoveredAsDirty(true);
          offerRecovery(record);
          return;
        }
        setRecoveredAsDirty(recoveryKey !== timelineId);
        offerRecovery(record);
      })
      .catch(() => {
        discoveryFailed = true;
        recordDraftReloadFailure();
      }).finally(() => {
        completed = true;
        if (!cancelled && recoveryActionGenerationRef.current === actionGenerationAtCheck) {
          recoveryActiveRef.current = discoveryFailed || recoveryPendingRef.current;
          if (!recoveryActiveRef.current) resumeDeferredRecoverySaveRef.current();
        }
      });
    return () => {
      cancelled = true;
      // StrictMode can retire the first check before it resolves. Its
      // replacement must perform the read that releases the recovery gate.
      if (!completed && recoveryCheckedScopeRef.current === recoveryScope) recoveryCheckedScopeRef.current = null;
    };
  }, [commit.dataRef, commit.editSeqRef, hasTimelineData, recoveryKey, recoveryScope, recoveryBase, resolvesAgainstRecordedBase, timelineId, offerRecovery, provider]);
  useEffect(() => {
    return eventBusRef.current.on('saveSuccess', () => {
      const recoveryRetrySeq = recoveryRetrySeqRef.current;
      const restoredRecoveryDraft = recoveryRetrySeq !== null && savedSeqRef.current >= recoveryRetrySeq;
      invalidateRecoveryAction();
      // Retry stays visible until the durable acknowledgement, not merely
      // until the save request is queued.
      setRecoveryDraft(null);
      setRecoveredAsDirty(false);
      if (restoredRecoveryDraft) toast?.success?.('Restored your unsaved edit.');
      recoveryRetrySeqRef.current = null;
      recoveryPendingRef.current = false;
      recoveryActiveRef.current = false;
      resumeDeferredRecoverySave();
    });
  }, [invalidateRecoveryAction, resumeDeferredRecoverySave, savedSeqRef, toast]);

  const retryRecoveredDraft = useCallback(async () => {
    // A synchronous ref closes the double-click window before React commits
    // the disabled state for the Restore action.
    const retrySeq = recoveryRetrySeqRef.current;
    if (recoveryRestoreInFlightRef.current
      || (retrySeq !== null && savedSeqRef.current < retrySeq && !persistence.saveError)) return;
    recoveryRestoreInFlightRef.current = true;
    try {
      // A Retry started during Reload would get a newer generation than the
      // reload's invalidation and could commit after canonical adoption.
      if (canonicalReloadInProgressRef.current || persistence.isConflictExhaustedRef?.current) {
        setRecoveryActionRefused(true);
        return;
      }
      const actionGeneration = ++recoveryActionGenerationRef.current;
      const editSeqAtStart = commit.editSeqRef.current;
      const isCurrentAction = () => recoveryActionGenerationRef.current === actionGeneration;
      let record: Awaited<ReturnType<typeof loadTimelineDraft>>;
      try {
        record = await loadTimelineDraft(recoveryKey);
      } catch {
        // A temporary read failure is not a discard. Keep the recovery controls
        // and write freeze so the original slot remains safe and resolvable.
        setRecoveryActionRefused(true);
        return;
      }
      if (!isCurrentAction() || commit.editSeqRef.current !== editSeqAtStart) return;
      if (!record) {
        setRecoveryDraft(null);
        setRecoveredAsDirty(false);
        recoveryPendingRef.current = false;
        recoveryActiveRef.current = false;
        persistence.resumeDeferredRecoverySave();
        return;
      }
      // The slot is shared and this read is not the read that produced the offer:
      // another tab (or a reload) can have replaced it in between, and that
      // replacement is somebody else's unsaved work. Only the draft this view
      // offered — or the one this view itself wrote last — may be
      // sent; anything else is refused with both drafts left untouched. Sharing
      // this session's outbox owner is not proof: a later claim can record it too.
      const offered = offeredRecoverySnapshotRef.current;
      if (offered && !sameDraftRecord(record, offered)) {
        if (!persistence.wroteRecoveryDraft(record) && !isOfferedDraftWithHeadMarkerCorrected(record, offered)) {
          setRecoveryActionRefused(true);
          return;
        }
        offeredRecoverySnapshotRef.current = record;
      }
      const recoveredBase = recoveryBase(record);
      const recoveredSave = localOwner.recovered ? localOwner.session?.getState() : undefined;
      if (localDocumentSave && recoveredSave?.status === 'conflict') {
        // Reopen only the refusal that owns the offered snapshot. A different
        // tab may have replaced the recovery slot since it was displayed. This
        // path sends the owner's own retained request under its own basis, so it
        // is judged by that owner's refusal — never by the pin this view holds.
        setRecoveryActionRefused(true);
        if (recoveredSave.ownerId && record.outboxOwnerId === recoveredSave.ownerId
          && !isPermanentLocalSaveRejection(recoveredSave)
          && sameDraftRecord(record, offeredRecoverySnapshotRef.current)) {
          persistence.restoreRetainedConflict();
        }
        return;
      }
      if (resolvesAgainstRecordedBase && recoveredBase.kind !== 'exact') {
        // The draft cannot prove its base: keep it, say why, and never forge
        // the missing pin out of the current head.
        offerRecovery(record);
        setRecoveryActionRefused(true);
        return;
      }
      const recoveredHead = recoveredBase.kind === 'exact' ? recoveredBase.head : undefined;
      const draft = record.draft as { config?: TimelineConfig; registry?: AssetRegistry; bundle?: TimelineBundleEnvelope | null };
      if (!draft.config || !commit.data) {
        setRecoveryActionRefused(true);
        return;
      }
      let recovered: TimelineData;
      try {
        if (draft.bundle) parseTimelineBundle(draft.bundle);
        recovered = await buildTimelineData(
          draft.config,
          draft.registry ?? { assets: {} },
          resolveAssetUrl ?? ((file) => provider.resolveAssetUrl(file)),
          record.baseVersion,
          draft.bundle?.itemsBySchemaRef,
          recoveredHead,
          draft.bundle?.transcriptReferences,
        );
      } catch (error) {
        setRecoveryActionRefused(true);
        throw error;
      }
      // A Discard, a reload or a new edit during the build above or the write
      // below supersedes this candidate, and it must never reach commitData.
      // Retry is a whole-timeline replacement, so permission is asked again too:
      // a canonical-head transition must not publish the old head's draft.
      const isPublishable = () => isCurrentAction() && commit.editSeqRef.current === editSeqAtStart
        && !canonicalReloadInProgressRef.current && !persistence.isConflictExhaustedRef?.current
        && timelineEditability?.checkTimeline?.().allowed !== false;
      // Retry against the version captured with the draft. Using a newer
      // polled version here would turn a stale recovery into an unconditional
      // overwrite instead of an honest CAS conflict.
      const base = { version: record.baseVersion, head: recoveredHead,
        bundle: draft.bundle === undefined ? persistence.loadedBundleRef.current : draft.bundle };
      // The slot can have been replaced since it was read. One transaction checks that it still holds the record this
      // candidate was built from and makes this view its owner; a replacement stays with the tab that wrote it, unsent.
      const published = isPublishable()
        ? await persistence.publishRecoveredDraft(record, recovered, base, isPublishable).catch(() => null) : null;
      if (published) offeredRecoverySnapshotRef.current = published.record;
      if (!published || !isPublishable()) {
        if (isCurrentAction() && commit.editSeqRef.current === editSeqAtStart) setRecoveryActionRefused(true);
        return;
      }
      configVersionRef.current = base.version;
      headRevisionRef.current = base.head;
      persistence.loadedBundleRef.current = base.bundle;
      // The recovered record is the previous session's payload. A new-session
      // edit made while recovery was pending is held separately by persistence
      // and will resume after this recovery save is acknowledged.
      recoveryPendingRef.current = false;
      recoveryActiveRef.current = false;
      // Keep the slot and visible recovery controls until a durable ACK. A 409
      // or transport failure must leave the recovered work retryable.
      setRecoveredAsDirty(true);
      persistence.commitRecoveredDraft(published, () => commit.commitData(recovered, { save: true }));
      recoveryRetrySeqRef.current = commit.editSeqRef.current;
    } finally {
      recoveryRestoreInFlightRef.current = false;
    }
  }, [canonicalReloadInProgressRef, commit, configVersionRef, persistence, provider, recoveryBase, recoveryKey, resolveAssetUrl, timelineEditability, offerRecovery, recoveryActiveRef, localDocumentSave, localOwner, resolvesAgainstRecordedBase, savedSeqRef]);

  const rejectedSaveCopy = useRef<RejectedSaveCopy | undefined>(undefined);
  const cancelRejectedSaveCopy = useCallback(() => { rejectedSaveCopy.current = undefined; }, []);
  const reloadCanonicalFromServer = persistence.reloadFromServer;
  const reloadFromServer = useCallback(async (options?: { clearDraft?: boolean; preserveDraft?: boolean; discardRefusedSave?: boolean; recoverySnapshot?: Awaited<ReturnType<typeof loadTimelineDraft>>; recoveryRetrySeq?: number }) => {
    const exportedSave = options?.discardRefusedSave ? rejectedSaveCopy.current : undefined;
    try {
      await reloadCanonicalFromServer(exportedSave ? { ...options, exportedSave } : options);
      if (exportedSave) cancelRejectedSaveCopy();
    } catch (error) {
      if (exportedSave) toast.error(error instanceof Error ? error.message : String(error));
      throw error;
    }
    const shouldClearRecovery = options?.clearDraft ?? !options?.preserveDraft;
    if (shouldClearRecovery) {
      setRecoveryDraft(null);
      offeredRecoverySnapshotRef.current = null;
      recoveryRetrySeqRef.current = null;
      setRecoveredAsDirty(false);
      recoveryPendingRef.current = false;
      recoveryActiveRef.current = false;
      clearDeferredRecoverySave();
      resumeDeferredRecoverySave();
    }
  }, [cancelRejectedSaveCopy, clearDeferredRecoverySave, reloadCanonicalFromServer, resumeDeferredRecoverySave, toast]);
  const discardRecoveredDraft = useCallback(async () => {
    if (isPermanentLocalSaveRejection(localSaveState)) return;
    const offeredSnapshot = offeredRecoverySnapshotRef.current;
    if (!offeredSnapshot) return;
    try {
      // Reload first. The persistence path clears the slot only after it has
      // built and committed fresh canonical data, so discarded content cannot
      // remain visible while the editor reports saved.
      await reloadFromServer({ clearDraft: true, discardRefusedSave: true, recoverySnapshot: offeredSnapshot,
        ...(recoveryRetrySeqRef.current === null ? {} : { recoveryRetrySeq: recoveryRetrySeqRef.current }) });
    } catch {
      return;
    }
    setRecoveryDraft(null);
    setRecoveredAsDirty(false);
  }, [isPermanentLocalSaveRejection, localSaveState, reloadFromServer]);

  // The native owner holds the original intent and its guards even if the
  // current view has moved to a later head. Opening that refusal needs no replay.
  const retainedConflict = Boolean(recoveryOffer && localOwner.recovered
    && localSaveState?.status === 'conflict' && localSaveState.ownerId
    && offeredRecoverySnapshotRef.current?.outboxOwnerId === localSaveState.ownerId
    && !isPermanentLocalSaveRejection(localSaveState));
  const recoveryDraft = recoveryOffer && retainedConflict
    ? { ...recoveryOffer, baseGone: false, retryAllowed: true }
    : recoveryOffer;

  // The bar offers actions for the current save or the exact recovered draft shown to the person.
  const saveBar = saveBarInput({
    local: localSaveState,
    bootstrapFailed: localOwner.initialization === 'error',
    recoveryDraft: persistence.isConflictExhausted || !recoveryDraft ? null : { ...recoveryDraft, retainedConflict },
    conflictExhausted: persistence.isConflictExhausted,
    schemaIncompatible: persistence.schemaIncompatible != null,
    watchdogTripped: persistence.watchdogTripped,
    saveError: persistence.saveError,
  });
  saveProgressRef.current = persistence.noteSaveProgress;
  const acknowledgeRetainedSave = persistence.acknowledgeRetainedSave;
  useEffect(() => {
    if (localSaveState?.status === 'saved') void acknowledgeRetainedSave();
  }, [acknowledgeRetainedSave, localSaveState]);
  const retrySaveAfterConflict = persistence.retrySaveAfterConflict;
  const retryWatchdog = persistence.retryWatchdog;
  const retryPendingSave = persistence.retryPendingSave;
  const clearSaveFailure = persistence.clearSaveFailure;
  const saveBarAction = saveBar?.action;
  const tryAgain = useCallback(async () => {
    // A declined edit leaves a failure that would refuse every later save; resending starts from a clean slate.
    clearSaveFailure();
    try {
      switch (saveBarAction) {
        case 'conflict': await retrySaveAfterConflict(); break;
        case 'watchdog': retryWatchdog(); break;
        case 'local': await localDocumentSave?.discharge?.('keep'); break;
        case 'restart': restartLocalSession(); break;
        case 'draft': await retryRecoveredDraft(); break;
        case 'pending': retryPendingSave(); break;
        default: break;
      }
    } catch {
      // Still unsaved: the bar stays and names the reason.
    }
  }, [clearSaveFailure, localDocumentSave, restartLocalSession, retryPendingSave, retryRecoveredDraft,
    retrySaveAfterConflict, retryWatchdog, saveBarAction]);
  const discardUnsaved = useCallback(async () => {
    if (saveBarAction === 'draft' || saveBarAction === 'none') {
      await discardRecoveredDraft();
      return;
    }
    // A waiting automatic retry must not race the Discard.
    localOwner.session?.cancelRetry();
    try { await reloadFromServer({ clearDraft: true, discardRefusedSave: true }); }
    catch { /* the bar stays; the reload failure is its own error */ }
  }, [discardRecoveredDraft, localOwner, reloadFromServer, saveBarAction]);

  const registrationTargetsRef = useRef(new WeakMap<OwnedRegistryMutation, { session: object; generation: number }>());
  // commit and persistence are fresh object literals on every render; their
  // members are useCallback-stable. Depend on those members, not the objects.
  const {
    captureSaveTarget,
    flushSaveTarget,
    discardUncommittedSaveTarget,
  } = persistence;
  const {
    patchRegistryOwned,
    ownsRegistryMutation,
    canRollbackRegistryMutation,
    rollbackRegistryMutation,
  } = commit;
  const registrationOwner = useMemo<RegistrationSaveOwner>(() => ({
    captureSaveTarget,
    patchRegistryOwned: (assetId, entry, src) => {
      const target = captureSaveTarget();
      const receipt = patchRegistryOwned(assetId, entry, src);
      registrationTargetsRef.current.set(receipt, { session: target.session, generation: target.generation });
      return receipt;
    },
    ownsRegistryMutation: (receipt) => {
      const binding = registrationTargetsRef.current.get(receipt);
      try {
        const current = captureSaveTarget();
        return binding?.session === current.session && binding.generation === current.generation
          && ownsRegistryMutation(receipt);
      } catch { return false; }
    },
    flushSaveTarget,
    rollbackRegistration: (receipt, target, error) => {
      const binding = registrationTargetsRef.current.get(receipt);
      if (target.targetSeq !== receipt.editSeq || binding?.session !== target.session
        || binding.generation !== target.generation) return false;
      if (!canRollbackRegistryMutation(receipt)) return false;
      if (!discardUncommittedSaveTarget(target, error)) return false;
      return rollbackRegistryMutation(receipt);
    },
  }), [captureSaveTarget, flushSaveTarget, discardUncommittedSaveTarget, patchRegistryOwned,
    ownsRegistryMutation, canRollbackRegistryMutation, rollbackRegistryMutation]);

  const { dataRef: elementDataRef, commitData: commitElementData } = commit;
  const runElementSave = useCallback(async <T,>(operation: () => Promise<T>): Promise<T> => {
    persistence.invalidateTimelineRecovery();
    localOwner.operations++;
    try {
      const result = await operation();
      localOwner.operationError = false;
      return result;
    } catch (error) {
      localOwner.operationError = true;
      localOwner.failedOutbox = Boolean(localOwner.session && localOwner.session.getState().status !== 'saved');
      recordDraftReloadFailure();
      throw error;
    } finally {
      localOwner.operations--;
      if (!localOwner.closed) setLocalSaveState((current) => current ? { ...current } : current);
    }
  }, [localOwner, persistence.invalidateTimelineRecovery]);
  const { canonicalReloadInProgressRef: elementReloadRef, isConflictExhaustedRef: elementConflictRef,
    flushPendingSave: flushElementSave } = persistence;
  const elementTimelineRoutes = useMemo<ElementTimelineRoutes>(() => {
    const currentDocument = (): ElementTimelineDocument => {
      const current = elementDataRef.current;
      if (!current) throw new TimelineSaveError('Timeline is not loaded');
      return structuredClone({ config: current.config, registry: current.registry,
        config_version: configVersionRef.current, head: current.head,
        ...(current.sourceItemsBySchemaRef === undefined ? {} : { bundle: { schema_version: 1,
          itemsBySchemaRef: persistedTranscriptItems(current.sourceItemsBySchemaRef),
          ...(current.transcriptReferences ? { transcriptReferences: current.transcriptReferences } : {}) } }) });
    };
    return {
      getGeneration: () => canonicalJsonStringify(currentDocument()),
      async get(id) {
        if (id !== timelineId) throw new TimelineSaveError('Element timeline scope changed');
        return currentDocument();
      },
      save: (id, input) => runElementSave(async () => {
        const original = structuredClone(input.original);
        const checkCurrent = () => {
          input.assertAuthority?.();
          const permission = timelineEditability?.checkTimeline?.();
          if (id !== timelineId || permission?.allowed === false || elementReloadRef.current
            || elementConflictRef.current || !original
            || canonicalJsonStringify(currentDocument()) !== canonicalJsonStringify(original)
            || input.expectedVersion !== original.config_version
            || canonicalJsonStringify(input.expectedHead ?? null) !== canonicalJsonStringify(original.head ?? null)) {
            throw new TimelineSaveError('Element original local document changed; draft retained');
          }
        };
        checkCurrent();
        if (!input.operation || !input.context) throw new TimelineSaveError('Element causal input is unavailable');
        const config = input.config as TimelineConfig;
        const registry = input.registry as AssetRegistry;
        if (localDocumentSave) {
          const handoff = await localOwner.ready;
          if (!handoff || localOwner.closed) throw new TimelineSaveError('Element local save owner was replaced');
          checkCurrent();
          await handoff.capture({ config, registry, head: input.expectedHead, bundle: input.bundle }, {
            kind: 'element', config: original!.config as TimelineConfig, registry: original!.registry as AssetRegistry,
            clipId: 'clip_id' in input.operation ? input.operation.clip_id ?? '' : '', operation: input.operation, context: input.context,
          });
          checkCurrent();
          // The element operation is intentionally not projected into the live
          // editor before Runtime acceptance. The local save session retains
          // the exact draft and its outbox identity while the editor remains
          // on the durable document; its acceptance adoption below is the
          // single point at which the element becomes applied.
          await handoff.flush();
        } else {
          const next = await buildTimelineData(config, registry, resolveAssetUrl, input.expectedVersion,
            input.bundle?.itemsBySchemaRef, input.expectedHead, input.bundle?.transcriptReferences);
          checkCurrent();
          commitElementData(next, { save: true });
          await flushElementSave();
        }
        return currentDocument();
      }),
    };
  }, [elementDataRef, commitElementData, timelineId, timelineEditability, localDocumentSave,
    localOwner, elementReloadRef,
    elementConflictRef, flushElementSave, resolveAssetUrl, runElementSave]);

  const commitApplyEdit = commit.applyEdit;
  const applyEdit = useCallback<ReturnType<typeof useTimelineCommit>['applyEdit']>((mutation, options) => {
    if (options?.gestureBasis?.kind !== 'element') { commitApplyEdit(mutation, options); return; }
    const current = elementDataRef.current;
    if (!current) { toast.error('Element parameter source is unavailable; draft retained'); return; }
    const owner = elementParameterOwners.get(elementTimelineRoutes);
    if (!owner || owner.context !== options.gestureBasis.context) {
      toast.error('Element parameter editor owner changed or is unavailable; draft retained'); return;
    }
    void runElementSave(() => saveElementParameterEdit(current, mutation, options.gestureBasis!, elementTimelineRoutes, timelineId, owner.adapter.captureForTurn()))
      .catch(error => toast.error(error instanceof Error ? error.message : String(error)));
  }, [commitApplyEdit, elementDataRef, elementTimelineRoutes, timelineId, toast, runElementSave]);

  const { readOwnedRecoverySnapshot } = persistence;
  const copyRejectedSave = useCallback(async () => {
    cancelRejectedSaveCopy();
    try {
      const target = captureSaveTarget();
      const session = localOwner.closed ? undefined : localOwner.session;
      const exportData = scopedSave?.exportRejectedChange
        ? await scopedSave.exportRejectedChange() : await session?.exportRejectedChange();
      if (!exportData) throw new Error('The original unsaved change is unavailable. Reopen the timeline to recover it.');
      const snapshot = await readOwnedRecoverySnapshot();
      // Recovery edits are deferred from the local outbox. Their only
      // exportable representation is the exact recovery snapshot. If another
      // tab replaced the shared slot, do not issue a receipt that could later
      // authorize discarding that sequence.
      if ((recoveryPendingRef.current || recoveryActiveRef.current) && !snapshot) {
        throw new Error('The recovery draft changed in another tab. Your current edits are still in this editor.');
      }
      const current = captureSaveTarget();
      if (current.session !== target.session || current.generation !== target.generation || current.targetSeq !== target.targetSeq) {
        throw new Error('Your unsaved edits changed while copying. Copy them again.');
      }
      // The snapshot also preserves changes that could not be captured as
      // commands. Include the exact owned snapshot before allowing its removal.
      const contents = JSON.stringify({ ...exportData, ...(snapshot ? { recovery_snapshot: snapshot } : {}) }, null, 2) + '\n';
      downloadBlobAsFile(new Blob([contents], { type: 'application/json;charset=utf-8' }),
        `astrid-unsaved-change-${timelineId.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
      rejectedSaveCopy.current = { target, snapshot, outbox: {
        requestKey: exportData.rejected_request.key,
        intentIds: exportData.edits.map((edit) => edit.id),
      } };
      return true;
    } catch (error) {
      toast.error(`Could not copy your change out: ${error instanceof Error ? error.message : String(error)}. Your changes are still retained.`);
      return false;
    }
  }, [cancelRejectedSaveCopy, captureSaveTarget, localOwner, readOwnedRecoverySnapshot, recoveryActiveRef, recoveryPendingRef, scopedSave, timelineId, toast]);

  const retryPendingSaveAfterReconnect = useCallback(() => {
    if (isPermanentLocalSaveRejection(localSaveState)) return;
    persistence.retryPendingSave();
  }, [localSaveState, persistence.retryPendingSave]);

  const saveStatus = localSaveState && (['blocked', 'conflict', 'error', 'recovery', 'retry'].includes(localSaveState.status) || localSaveState.notice)
    ? 'error' as const : !timelineEditingReady ? 'loading' as const : localSaveState?.status === 'saving' ? 'saving' as const : localSaveState?.status === 'dirty' ? 'dirty' as const : recoveredAsDirty && persistence.saveStatus === 'saved' ? 'dirty' as const
      : localSaveState?.status === 'saved' && persistence.saveStatus === 'retrying' ? 'saved' as const : persistence.saveStatus;
  const recoveryRestoreAllowed = Boolean(recoveryDraft && !recoveryActionRefused
    && recoveryDraft.retryAllowed !== false
    && saveStatus !== 'loading' && saveStatus !== 'saving' && saveStatus !== 'error'
    && persistence.saveStatus === 'saved' && !persistence.isConflictExhausted
    && !persistence.schemaIncompatible && !persistence.watchdogTripped
    && !canonicalReloadInProgressRef.current
    && savedSeqRef.current >= commit.editSeqRef.current
    && commit.pendingOpsRef.current === 0 && !persistence.isSavingRef.current
    && !persistence.saveError
    && (!localDocumentSave || localOwner.session?.getState().status === 'saved')
    && localOwner.operations === 0 && !localOwner.operationError && !localOwner.failedOutbox);
  return {
    elementTimelineRoutes,
    localDocumentSave,
    localSaveState,
    permanentSaveRejection: isPermanentLocalSaveRejection(localSaveState),
    copyRejectedSave,
    cancelRejectedSaveCopy,
    originalLocalSaveBasis,
    timelineEditingReady,
    isTimelineEditingReady,
    data: commit.data,
    dataRef: commit.dataRef,
    isConflictExhausted: persistence.isConflictExhausted,
    saveNotice: localSaveNotice(localSaveState)
      ?? (persistence.saveError ? `This change was not saved. ${persistence.saveError}` : null),
    selectedClipId: commit.selectedClipId,
    selectedTrackId: commit.selectedTrackId,
    saveStatus,
    schemaIncompatible: persistence.schemaIncompatible,
    flushPendingSave: persistence.flushPendingSave,
    preserveTimelineDraftForReload: persistence.preserveTimelineDraftForReload,
    isTimelineDraftDurableForReload: persistence.isTimelineDraftDurableForReload,
    isTimelineSavePending,
    registrationOwner,
    setSelectedTrackId: commit.setSelectedTrackId,
    applyEdit,
    patchRegistry: commit.patchRegistry,
    unpatchRegistry: commit.unpatchRegistry,
    commitData: commit.commitData,
    eventBus: eventBusRef.current,
    reloadFromServer,
    retrySaveAfterConflict: persistence.retrySaveAfterConflict,
    editSeqRef: commit.editSeqRef,
    pendingOpsRef: commit.pendingOpsRef,
    savedSeqRef,
    selectedClipIdRef: commit.selectedClipIdRef,
    selectedTrackIdRef: commit.selectedTrackIdRef,
    isLoading: queries.timelineQuery.isLoading && !commit.data,
    watchdogTripped: persistence.watchdogTripped,
    watchdogReason: persistence.watchdogReason,
    retryWatchdog: persistence.retryWatchdog,
    retryPendingSave: retryPendingSaveAfterReconnect,
    // The conflict dialog owns resolution after a rejected Retry. Retain the
    // durable slot and recovery state, but never expose both surfaces at once.
    recoveryDraft: persistence.isConflictExhausted ? null : recoveryDraft,
    recoveryRestoreAllowed: recoveryDraft ? recoveryRestoreAllowed : false,
    retryRecoveredDraft,
    discardRecoveredDraft,
    saveBar,
    tryAgain,
    discardUnsaved,
  };
}
