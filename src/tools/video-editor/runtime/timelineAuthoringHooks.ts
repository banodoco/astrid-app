import { useCallback, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { timelineQueryKey } from '../hooks/useTimeline';
import { useVideoEditorRuntime } from '../contexts/VideoEditorRuntimeContext';
import type { useAssetOperations } from '../hooks/useAssetOperations';
import type { useClipEditing } from '../hooks/useClipEditing';
import type { useClipResize } from '../hooks/useClipResize';
import type { useExternalDrop } from '../hooks/useExternalDrop';
import type { useTimelineTrackManagement } from '../hooks/useTimelineTrackManagement';
import { useUnusedTrackCount } from '../hooks/useUnusedTrackCount';
import { usePollSync } from '../hooks/usePollSync';
import type { useProjectTranscriptHost } from '../hooks/useProjectTranscriptHost';
import type { useRenderState } from '../hooks/useRenderState';
import { useTimelineCommit } from '../hooks/useTimelineCommit';
import { TimelineEventBus } from '../hooks/useTimelineEventBus';
import type { useTimelineSave } from '../hooks/useTimelineSave';

type Save = ReturnType<typeof useTimelineSave>;
type Render = ReturnType<typeof useRenderState>;

/** Chosen by the runtime root for its entire lifetime, independently of
 * media upload services. An installed demo can edit without uploading. */
export interface TimelineAuthoringHooks {
  useAssetOperations: typeof useAssetOperations;
  useClipEditing: typeof useClipEditing;
  useClipResize: typeof useClipResize;
  useExternalDrop: typeof useExternalDrop;
  useTimelineTrackManagement: typeof useTimelineTrackManagement;
  useTimelineSave: (...args: Parameters<typeof useTimelineSave>) =>
    Omit<Save, 'registrationOwner' | 'elementTimelineRoutes'> &
    Partial<Pick<Save, 'registrationOwner' | 'elementTimelineRoutes'>>;
  useRenderState: (...args: Parameters<typeof useRenderState>) => Pick<Render,
    'renderStatus' | 'renderLog' | 'renderDirty' | 'renderProgress' | 'renderResultUrl' |
    'renderResultFilename' | 'renderResultInfo' | 'activeRenderTaskId' | 'renderDestination' |
    'setRenderDestination' | 'cancelRender' | 'visualSeamReport' | 'canDeclareSeamsAsHardCuts' |
    'declareSeamsAsHardCuts' | 'canAcknowledgeVisualCues' | 'acknowledgeVisualCuesAsSynchronized' |
    'setRenderDirty' | 'startRender'>;
  useProjectTranscriptHost: (...args: Parameters<typeof useProjectTranscriptHost>) =>
    ReturnType<typeof useProjectTranscriptHost> | undefined;
}

const noop = () => {};
const noopAsync = async () => {};
const ready = () => true;
const inactive = () => false;
const flushReadOnly = async () => 0;
const unavailable = async (): Promise<never> => {
  throw new Error('This read-only editor does not provide authoring services.');
};

/**
 * The public host has no writable document or durable outbox. Keep the same
 * commit, selection, query and polling path as the installed editor so a
 * chapter change still adopts the real provider snapshot and version.
 */
const useReadOnlyTimeline: TimelineAuthoringHooks['useTimelineSave'] = (
  queries, provider, interactionStateRef, store, initialData,
) => {
  const { assetResolver, timelineEditability, timelineId } = useVideoEditorRuntime();
  const client = useQueryClient();
  const reloadFromServer = useCallback(
    () => client.refetchQueries({ queryKey: timelineQueryKey(timelineId) }, { throwOnError: true }),
    [client, timelineId],
  );
  const resolveAssetUrl = useCallback(async (file: string) =>
    (assetResolver ?? provider).resolveAssetUrl(file), [assetResolver, provider]);
  const eventBus = useMemo(() => new TimelineEventBus(), []);
  const lastSavedSignatureRef = useRef(initialData?.stableSignature ?? '');
  const savedSeqRef = useRef(0);
  const commit = useTimelineCommit({
    eventBus, lastSavedSignatureRef, editability: timelineEditability, initialData, resolveAssetUrl,
  });
  const configVersionRef = useRef(initialData?.configVersion ?? 0);
  const headRevisionRef = useRef(initialData?.head);
  const isSavingRef = useRef(false);
  usePollSync({
    store, queries, provider, resolveAssetUrl, interactionStateRef, savedSeqRef,
    configVersionRef, headRevisionRef, lastSavedSignatureRef, isSavingRef,
    commitData: commit.commitData,
    dataRef: commit.dataRef,
    selectedClipIdRef: commit.selectedClipIdRef,
    selectedTrackIdRef: commit.selectedTrackIdRef,
    editSeqRef: commit.editSeqRef,
    pendingOpsRef: commit.pendingOpsRef,
  });
  return {
    ...commit,
    eventBus,
    savedSeqRef,
    isLoading: queries.timelineQuery.isLoading && !commit.data,
    timelineEditingReady: true,
    isTimelineEditingReady: ready,
    localDocumentSave: undefined,
    localSaveState: null,
    originalLocalSaveBasis: null,
    saveStatus: 'saved',
    saveNotice: null,
    saveBar: null,
    schemaIncompatible: null,
    isConflictExhausted: false,
    permanentSaveRejection: false,
    isTimelineSavePending: inactive,
    isTimelineDraftDurableForReload: inactive,
    flushPendingSave: flushReadOnly,
    preserveTimelineDraftForReload: unavailable,
    reloadFromServer,
    retrySaveAfterConflict: noopAsync,
    copyRejectedSave: unavailable,
    cancelRejectedSaveCopy: noop,
    watchdogTripped: false,
    watchdogReason: null,
    retryWatchdog: noop,
    retryPendingSave: noop,
    recoveryDraft: null,
    recoveryRestoreAllowed: false,
    retryRecoveredDraft: noopAsync,
    discardRecoveredDraft: noopAsync,
    tryAgain: noopAsync,
    discardUnsaved: noopAsync,
  };
};

// The public timeline still displays track state, but never mounts editing
// controls or accepts drops. Keep callback identities stable across frames.
export const PUBLIC_TIMELINE_AUTHORING: TimelineAuthoringHooks = {
  useAssetOperations: () => ({
    uploadAsset: unavailable,
    prepareAssetUpload: unavailable,
    registerAsset: unavailable,
    invalidateAssetRegistry: noopAsync,
  }),
  useClipEditing: () => ({
    onOverlayChange: noop,
    handleUpdateClips: noop,
    handleUpdateClipsDeep: noop,
    handleDeleteClips: noop,
    handleDeleteClip: noop,
    handleSelectedClipChange: noop,
    handleResetClipPosition: noop,
    handleResetClipsPosition: noop,
    handleSplitSelectedClip: noop,
    handleSplitClipAtTime: noop,
    handleSplitClipsAtPlayhead: noop,
    handleToggleMuteClips: noop,
    handleToggleMute: noop,
    handleDetachAudioClip: noop,
  }),
  useClipResize: () => ({
    onActionResizeStart: noop,
    onClipEdgeResizeEnd: noop,
  }),
  useExternalDrop: () => useMemo(() => ({
    onTimelineDragOver: noop,
    onTimelineDragLeave: noop,
    onTimelineDrop: noopAsync,
    parkedDrops: [],
  }), []),
  useTimelineTrackManagement: ({ resolvedConfig, protectedTrackIds }) => ({
    unusedTrackCount: useUnusedTrackCount(resolvedConfig, protectedTrackIds),
    handleAddTrack: noop,
    handleTrackPopoverChange: noop,
    handleMoveTrack: noop,
    handleRemoveTrack: noop,
    handleClearUnusedTracks: noop,
    applyResolvedClipMove: noop,
    moveClipToRow: noop,
    createTrackAndMoveClip: noop,
    moveSelectedClipToTrack: noop,
    moveSelectedClipsToTrack: noop,
  }),
  useTimelineSave: useReadOnlyTimeline,
  useProjectTranscriptHost: () => undefined,
  // This is the export queue. The preview still renders through the player.
  useRenderState: () => ({
    renderStatus: 'idle',
    renderLog: '',
    renderDirty: false,
    renderProgress: null,
    renderResultUrl: null,
    renderResultFilename: null,
    renderResultInfo: null,
    activeRenderTaskId: null,
    renderDestination: 'download',
    setRenderDestination: noop,
    cancelRender: noopAsync,
    visualSeamReport: null,
    canDeclareSeamsAsHardCuts: false,
    declareSeamsAsHardCuts: unavailable,
    canAcknowledgeVisualCues: false,
    acknowledgeVisualCuesAsSynchronized: unavailable,
    setRenderDirty: noop,
    startRender: unavailable,
  }),
};
