import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { VideoEditorShotsHost, CanonicalShotTimelineDraft, CanonicalShotTimelinePublication, CanonicalShotTimelineScope } from '@/tools/video-editor/runtime/ports.ts';
import {
  createShotCompositionAdapter,
  ShotCompositionUnavailableError,
  canonicalSourceFrameRequest,
  type ShotCompositionPort,
  type ShotPlacement,
} from '@/tools/video-editor/data/shotCompositionAdapter.ts';
import { isProviderUnavailableError } from '@/tools/video-editor/data/DataProvider.ts';
import { selectCanonicalShotViewModels } from '@/tools/video-editor/data/canonicalShotViewModel.ts';
import type { TimelineCommitCapability } from '../../data/DataProvider.ts';
import { bindReferenceInspector } from './referenceInspector.ts';

const EMPTY_PENDING_OCCURRENCES: readonly ShotPlacement[] = [];

export function useAstridShotsHost(
  projectId: string | null,
  parentDocumentId: string,
  shotCompositionPort?: ShotCompositionPort,
  history?: TimelineCommitCapability,
): VideoEditorShotsHost & { pendingOccurrences: readonly ShotPlacement[] } {
  const referenceInspector = useMemo(() => {
    if (!projectId || !parentDocumentId || !history || !shotCompositionPort?.referenceInspector) return null;
    const port = shotCompositionPort.referenceInspector(projectId, parentDocumentId);
    return port ? bindReferenceInspector(projectId, parentDocumentId, port, history) : null;
  }, [projectId, parentDocumentId, shotCompositionPort, history]);
  const shotComposition = useMemo(
    () => shotCompositionPort ? createShotCompositionAdapter(shotCompositionPort) : null,
    [shotCompositionPort],
  );
  const [canonicalCompositionError, setCanonicalCompositionError] = useState<Error | null>(null);
  const [preparedComposition, setPreparedComposition] = useState<Awaited<ReturnType<NonNullable<typeof shotComposition>['load']>> | null>(null);
  const [pendingOccurrences, setPendingOccurrences] = useState<{
    projectId: string;
    parentDocumentId: string;
    placements: readonly ShotPlacement[];
  } | null>(null);
  const preparedCompositionRef = useRef(preparedComposition);
  const [canonicalLoading, setCanonicalLoading] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [canonicalDraftState, setCanonicalDraftState] = useState<CanonicalShotTimelineDraft | null>(null);
  const [canonicalThumbnailUrls, setCanonicalThumbnailUrls] = useState<ReadonlyMap<string, string>>(() => new Map());
  const refreshInFlightGenerationRef = useRef<number | null>(null);
  const runtimePollingPausedRef = useRef(false);
  const hasPreparedCompositionRef = useRef(false);
  const mountedRef = useRef(false);
  const loadGenerationRef = useRef(0);
  const canonicalDraftRef = useRef<CanonicalShotTimelineDraft | null>(null);
  const activeDraftSessionsRef = useRef(new Map<string, string>());
  const ignoredStaleHeadsRef = useRef(new Set<string>());
  const draftScopeMatchesHost = useCallback((scope: CanonicalShotTimelineScope) => (
    scope.projectId === projectId && scope.parentDocumentId === parentDocumentId
  ), [parentDocumentId, projectId]);
  const clearDraftState = useCallback(() => {
    canonicalDraftRef.current = null;
    setCanonicalDraftState(null);
  }, []);
  const beginCanonicalDraftSession = useCallback((scope: CanonicalShotTimelineScope) => {
    if (!draftScopeMatchesHost(scope)) return;
    const current = canonicalDraftRef.current;
    activeDraftSessionsRef.current.set(scope.occurrenceId, scope.editorSessionId);
    // Keep an unacknowledged projection for this same shot through close/reopen.
    // The recovered draft from the new editor session will replace it when ready.
    if (current && current.scope.occurrenceId !== scope.occurrenceId) {
      clearDraftState();
    }
  }, [clearDraftState, draftScopeMatchesHost]);
  const endCanonicalDraftSession = useCallback((scope: CanonicalShotTimelineScope) => {
    if (!draftScopeMatchesHost(scope)
      || activeDraftSessionsRef.current.get(scope.occurrenceId) !== scope.editorSessionId) return;
    activeDraftSessionsRef.current.delete(scope.occurrenceId);
    // Closing the popup is not a discard. The draft remains visible and
    // recoverable until a matching acknowledgement or explicit clean state.
  }, [draftScopeMatchesHost]);
  const setCanonicalDraftProjection = useCallback((draft: CanonicalShotTimelineDraft) => {
    if (!draftScopeMatchesHost(draft.scope)
      || activeDraftSessionsRef.current.get(draft.scope.occurrenceId) !== draft.scope.editorSessionId
      || draft.composition.projectId !== projectId
      || draft.composition.parentDocumentId !== parentDocumentId
      || !draft.composition.occurrences.some((occurrence) => occurrence.occurrenceId === draft.scope.occurrenceId)) return;
    const current = canonicalDraftRef.current;
    if (
      current
      && sameCanonicalDraftScope(current.scope, draft.scope)
      && current.generation >= draft.generation
    ) {
      return;
    }
    canonicalDraftRef.current = draft;
    setCanonicalDraftState(draft);
  }, [draftScopeMatchesHost, parentDocumentId, projectId]);
  const clearCanonicalDraftProjection = useCallback((
    scope: CanonicalShotTimelineScope,
    generation: number,
  ) => {
    const current = canonicalDraftRef.current;
    if (!draftScopeMatchesHost(scope) || !current || !sameCanonicalDraftScope(current.scope, scope)
      || current.generation > generation) {
      return;
    }
    clearDraftState();
  }, [clearDraftState, draftScopeMatchesHost]);
  const adoptCanonicalComposition = useCallback((
    composition: NonNullable<typeof preparedComposition>,
    publication?: CanonicalShotTimelinePublication,
  ) => {
    if (
      composition.projectId !== projectId
      || composition.parentDocumentId !== parentDocumentId
    ) {
      return;
    }
    if (publication && (!draftScopeMatchesHost(publication.scope)
      || publication.scope.projectId !== composition.projectId
      || publication.scope.parentDocumentId !== composition.parentDocumentId
      || !composition.occurrences.some((occurrence) => occurrence.occurrenceId === publication.scope.occurrenceId))) {
      return;
    }
    const expectedHead = publication?.expectedHeadRevisionId
      ?? composition.publicationReceipt?.expectedHead
      ?? null;
    const currentHead = preparedCompositionRef.current?.headRevisionId ?? null;
    // A slow acknowledgement may arrive after a later canonical head has
    // already been installed. Never roll the main timeline back to that ack.
    if (expectedHead && currentHead
      && currentHead !== expectedHead
      && currentHead !== composition.headRevisionId) {
      return;
    }
    if (expectedHead && expectedHead !== composition.headRevisionId) {
      rememberIgnoredHead(ignoredStaleHeadsRef.current, expectedHead);
    }
    const previousHead = preparedCompositionRef.current?.headRevisionId;
    if (previousHead && previousHead !== composition.headRevisionId) {
      rememberIgnoredHead(ignoredStaleHeadsRef.current, previousHead);
    }
    hasPreparedCompositionRef.current = true;
    preparedCompositionRef.current = composition;
    setPreparedComposition(composition);
    setPendingOccurrences(null);
    setCanonicalCompositionError(null);
    setCanonicalLoading(false);
    if (publication) {
      clearCanonicalDraftProjection(publication.scope, publication.generation);
    }
  }, [clearCanonicalDraftProjection, draftScopeMatchesHost, parentDocumentId, projectId]);

  const loadSourceFrameThumbnails = useCallback(async (
    composition: NonNullable<typeof preparedComposition>,
    generation: number,
  ) => {
    const lookup = shotComposition?.getSourceFrameThumbnailUrl;
    if (!lookup) {
      setCanonicalThumbnailUrls((current) => current.size === 0 ? current : new Map());
      return;
    }
    const requests = composition.occurrences
      .map((occurrence) => {
        const request = canonicalSourceFrameRequest(occurrence);
        return request ? { occurrenceId: occurrence.occurrenceId, request } : null;
      })
      .filter((value): value is NonNullable<typeof value> => value !== null);
    const resolved = await Promise.all(requests.map(async ({ occurrenceId, request }) => {
      try {
        const url = await lookup(request);
        return url ? [occurrenceId, url] as const : null;
      } catch {
        // A missing backfill must leave the authored-image fallback intact.
        return null;
      }
    }));
    if (generation !== loadGenerationRef.current) return;
    const next = new Map(resolved.filter((value): value is readonly [string, string] => value !== null));
    setCanonicalThumbnailUrls((current) => preserveThumbnailMapIdentity(current, next));
  }, [shotComposition]);

  const loadCanonicalComposition = useCallback(async (showLoading: boolean, generation: number) => {
    if (generation !== loadGenerationRef.current) return;
    if (!projectId || !parentDocumentId || !shotComposition) {
      hasPreparedCompositionRef.current = false;
      preparedCompositionRef.current = null;
      setPreparedComposition(null);
      setPendingOccurrences(null);
      setCanonicalLoading(false);
      setCanonicalCompositionError(new ShotCompositionUnavailableError(
        'The canonical shot-composition provider is unavailable for this editor.',
      ));
      return;
    }
    if (refreshInFlightGenerationRef.current === generation) return;
    refreshInFlightGenerationRef.current = generation;
    if (showLoading) setCanonicalLoading(true);
    let awaitingComposition = true;
    try {
      if (shotCompositionPort?.loadPlacements && !hasPreparedCompositionRef.current) {
        void shotCompositionPort.loadPlacements({ projectId, parentDocumentId, poll: true })
          .then((placements) => {
            if (!awaitingComposition || !mountedRef.current || generation !== loadGenerationRef.current || hasPreparedCompositionRef.current) return;
            setPendingOccurrences({ projectId, parentDocumentId, placements });
          })
          .catch(() => {
            // The authoritative load reports errors; placeholders are optional.
          });
      }
      const composition = await shotComposition.load({ projectId, parentDocumentId, poll: true });
      if (!mountedRef.current || generation !== loadGenerationRef.current) return;
      const currentHead = preparedCompositionRef.current?.headRevisionId;
      if (currentHead && composition.headRevisionId !== currentHead
        && ignoredStaleHeadsRef.current.has(composition.headRevisionId)) {
        setCanonicalCompositionError(null);
        setCanonicalLoading(false);
        return;
      }
      hasPreparedCompositionRef.current = true;
      setPendingOccurrences(null);
      // Advance the pinned server snapshot independently of the draft
      // projection. `canonicalOccurrences` continues to prefer the draft,
      // while retry now reports the exact current Runtime head underneath it.
      if (preparedCompositionRef.current?.headRevisionId !== composition.headRevisionId) {
        preparedCompositionRef.current = composition;
        setPreparedComposition(composition);
      }
      // A read that succeeds means the outage is over: the ordinary graph poll resumes.
      runtimePollingPausedRef.current = false;
      setCanonicalCompositionError(null);
      setCanonicalLoading(false);
      void loadSourceFrameThumbnails(composition, generation);
    } catch (loadError: unknown) {
      if (!mountedRef.current || generation !== loadGenerationRef.current) return;
      if (isProviderUnavailableError(loadError)) {
        // A Runtime-wide outage is surfaced by the page banner. Stop the
        // ordinary graph poll until the user explicitly checks again; an
        // outage must not turn into a read storm while the draft is preserved.
        runtimePollingPausedRef.current = true;
      }
      // Keep the last coherent pinned head (and any local draft) visible, but
      // expose that it is stale so the editor cannot call it current.
      setCanonicalCompositionError(loadError instanceof Error ? loadError : new Error(String(loadError)));
      setCanonicalLoading(false);
      setPendingOccurrences(null);
    } finally {
      awaitingComposition = false;
      if (refreshInFlightGenerationRef.current === generation) refreshInFlightGenerationRef.current = null;
    }
  }, [loadSourceFrameThumbnails, parentDocumentId, projectId, shotComposition, shotCompositionPort]);

  useEffect(() => {
    runtimePollingPausedRef.current = false;
    canonicalDraftRef.current = null;
    setCanonicalDraftState(null);
    activeDraftSessionsRef.current.clear();
    ignoredStaleHeadsRef.current.clear();
    preparedCompositionRef.current = null;
    hasPreparedCompositionRef.current = false;
    setPendingOccurrences(null);
    setCanonicalThumbnailUrls(new Map());
  }, [parentDocumentId, projectId, shotComposition]);

  useEffect(() => {
    mountedRef.current = true;
    const generation = ++loadGenerationRef.current;
    void loadCanonicalComposition(true, generation);
    if (!projectId || !parentDocumentId || !shotComposition) {
      return () => { mountedRef.current = false; };
    }
    const interval = globalThis.setInterval(() => {
      if (!runtimePollingPausedRef.current) {
        void loadCanonicalComposition(false, generation);
      }
    }, 6_000);
    return () => {
      mountedRef.current = false;
      globalThis.clearInterval(interval);
    };
  }, [loadCanonicalComposition, parentDocumentId, projectId, reloadToken, shotComposition]);

  // A previous document's prepared graph may remain in React state for one
  // render while the next Runtime read is in flight. Scope the exposed graph
  // before it reaches preview/export so a new document can never borrow the
  // old document's child timelines.
  const scopedComposition = preparedComposition
    && preparedComposition.projectId === projectId
    && preparedComposition.parentDocumentId === parentDocumentId
    ? preparedComposition
    : null;
  const activeCanonicalOccurrences = useMemo(() => canonicalDraftState
    && draftScopeMatchesHost(canonicalDraftState.scope)
    ? canonicalDraftState.composition.occurrences
    : scopedComposition?.occurrences ?? [], [canonicalDraftState, draftScopeMatchesHost, scopedComposition]);
  const scopedPendingOccurrences = pendingOccurrences
    && pendingOccurrences.projectId === projectId
    && pendingOccurrences.parentDocumentId === parentDocumentId
    ? pendingOccurrences.placements : EMPTY_PENDING_OCCURRENCES;
  const shots = useMemo(() => selectCanonicalShotViewModels(scopedComposition), [scopedComposition]);
  const refetchShots = useCallback(() => setReloadToken((value) => value + 1), []);

  return useMemo(() => ({
    shots,
    isLoading: canonicalLoading,
    error: canonicalCompositionError,
    refetchShots,
    allImagesCount: shots.reduce((total, shot) => total + (shot.images?.length ?? 0), 0),
    noShotImagesCount: 0,
    referenceInspector,
    shotComposition,
    canonicalOccurrences: activeCanonicalOccurrences,
    pendingOccurrences: scopedPendingOccurrences,
    canonicalThumbnailUrls,
    canonicalComposition: scopedComposition,
    canonicalCompositionError,
    canonicalDraft: canonicalDraftState,
    beginCanonicalDraftSession,
    endCanonicalDraftSession,
    setCanonicalDraftProjection,
    clearCanonicalDraftProjection,
    adoptCanonicalComposition,
  }), [
    canonicalLoading,
    refetchShots,
    shots,
    referenceInspector,
    shotComposition,
    scopedComposition,
    canonicalCompositionError,
    canonicalDraftState,
    activeCanonicalOccurrences,
    scopedPendingOccurrences,
    canonicalThumbnailUrls,
    beginCanonicalDraftSession,
    endCanonicalDraftSession,
    setCanonicalDraftProjection,
    clearCanonicalDraftProjection,
    adoptCanonicalComposition,
  ]);
}

function sameCanonicalDraftScope(left: CanonicalShotTimelineScope, right: CanonicalShotTimelineScope): boolean {
  return left.projectId === right.projectId
    && left.parentDocumentId === right.parentDocumentId
    && left.occurrenceId === right.occurrenceId
    && left.editorSessionId === right.editorSessionId;
}

function rememberIgnoredHead(heads: Set<string>, headRevisionId: string): void {
  heads.add(headRevisionId);
  while (heads.size > 64) {
    const oldest = heads.values().next().value;
    if (oldest === undefined) return;
    heads.delete(oldest);
  }
}

export function preserveThumbnailMapIdentity(
  current: ReadonlyMap<string, string>,
  next: Map<string, string>,
): ReadonlyMap<string, string> {
  if (current.size !== next.size) return next;
  for (const [key, value] of current) {
    if (next.get(key) !== value) return next;
  }
  return current;
}
