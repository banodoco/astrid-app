import { getSelectedTimelineDataItems } from '@/shared/state/selectionStore.ts';
import { useOptionalVideoEditorRuntime } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import { useCallback, useRef } from 'react';
import { buildRowTrackPatches } from '@/tools/video-editor/lib/coordinate-utils.ts';
import type {
  ClipEdgeResizeContext,
  ClipEdgeResizeUpdate,
  ResizeDir,
} from '@/tools/video-editor/lib/resize-math.ts';
import { getSourceTime, type ClipMeta, type TimelineData } from '@/tools/video-editor/lib/timeline-data.ts';
import { resolveOverlaps } from '@/tools/video-editor/lib/resolve-overlaps.ts';
import { snapToFrameGrid } from '@/tools/video-editor/lib/time-grid.ts';
import { ensureGroupContiguity } from '@/tools/video-editor/lib/shot-group-contiguity.ts';
import type { TimelineApplyEdit } from '@/tools/video-editor/hooks/timeline-state-types.ts';
import type { TrackKind } from '@/tools/video-editor/types/index.ts';
import type { TimelineAction, TimelineRow } from '@/tools/video-editor/types/timeline-canvas.ts';
import { allowTimelineEdits, type TimelineEditability } from '@/tools/video-editor/lib/timeline-editability.ts';
import { getSourceClipTiming, sourceResizePatch, type ClipRetimeMode, type SourceClipTiming } from '@/tools/video-editor/lib/source-clip-resize.ts';

interface ResizeStartTarget {
  action: TimelineAction;
  row: TimelineRow;
  dir: ResizeDir;
}

/**
 * The outer end edge of one canonical occurrence group (`ShotGroupOverlay`). It
 * resizes the occurrence's picture window, never a clip: `clipId` is the member
 * clip the handle names, sent as the selection the local save checks against
 * the occurrence.
 */
export interface OccurrenceWindowResizeContext {
  kind: 'occurrence';
  occurrenceId: string;
  trackId: string;
  clipId: string;
  initialStart: number;
  initialEnd: number;
  initialDurationMs: number;
  fps?: number;
}

export type ClipEdgeResizeSessionContext = ClipEdgeResizeContext | OccurrenceWindowResizeContext;

export interface ClipEdgeResizeSession {
  pointerId: number;
  rowId: string;
  clipId: string;
  edge: ResizeDir;
  cursorOffsetPx: number;
  initialBoundaryTime: number;
  context: ClipEdgeResizeSessionContext;
  siblingTimes: number[];
  retimeMode?: ClipRetimeMode;
}

export interface ClipEdgeResizeEndTarget {
  session: ClipEdgeResizeSession;
  updates: ClipEdgeResizeUpdate[];
  cancelled: boolean;
}

interface ResizeStartState {
  start: number;
  from: number;
  to: number;
  speed: number;
  trackKind: TrackKind;
  assetDuration?: number;
  source?: SourceClipTiming;
}

export interface UseClipResizeArgs {
  dataRef: React.MutableRefObject<TimelineData | null>;
  applyEdit: TimelineApplyEdit;
  editability?: TimelineEditability;
}

export interface UseClipResizeResult {
  onActionResizeStart: (params: ResizeStartTarget) => void;
  onClipEdgeResizeEnd: (params: ClipEdgeResizeEndTarget) => void;
}

const getTrackKind = (
  current: TimelineData,
  rowId: string,
  fallbackTrackId?: string,
): TrackKind => {
  return current.tracks.find((track) => track.id === rowId)?.kind
    ?? current.tracks.find((track) => track.id === fallbackTrackId)?.kind
    ?? 'visual';
};

const getAssetDuration = (
  current: TimelineData,
  clipMeta: ClipMeta,
): number | undefined => {
  if (!clipMeta.asset) return undefined;
  return current.resolvedConfig.registry[clipMeta.asset]?.duration
    ?? current.registry.assets[clipMeta.asset]?.duration;
};

const getResolvedAction = (
  rows: TimelineRow[],
  rowId: string,
  actionId: string,
): TimelineAction | undefined => {
  return rows
    .find((candidate) => candidate.id === rowId)
    ?.actions.find((candidate) => candidate.id === actionId);
};

const getResizeStartState = (
  current: TimelineData,
  action: TimelineAction,
  rowId: string,
  clipMeta: ClipMeta,
): ResizeStartState => {
  const from = clipMeta.from ?? 0;
  const speed = clipMeta.speed ?? 1;
  return {
    start: action.start,
    from,
    to: getSourceTime({ from, start: action.start, speed }, action.end),
    speed,
    trackKind: getTrackKind(current, rowId, clipMeta.track),
    assetDuration: getAssetDuration(current, clipMeta),
    source: getSourceClipTiming(current, action),
  };
};

const mergeMetaUpdates = (
  ...patchSets: Array<Record<string, Partial<ClipMeta>>>
): Record<string, Partial<ClipMeta>> => {
  const merged: Record<string, Partial<ClipMeta>> = {};
  for (const patchSet of patchSets) {
    for (const [clipId, patch] of Object.entries(patchSet)) {
      merged[clipId] = { ...merged[clipId], ...patch };
    }
  }
  return merged;
};

function computeClipResizeMetaPatch(
  clipMeta: ClipMeta,
  origin: ResizeStartState,
  newStart: number,
  newEnd: number,
  dir: ResizeDir,
): Partial<ClipMeta> {
  const resolvedDuration = newEnd - newStart;
  if (resolvedDuration <= 0) return {};

  if (typeof clipMeta.hold === 'number') {
    return { hold: resolvedDuration };
  }

  if (origin.trackKind === 'visual') {
    if (dir === 'left') {
      const from = Math.max(0, origin.from + (newStart - origin.start) * origin.speed);
      return {
        from,
        to: origin.to,
        speed: (origin.to - from) / resolvedDuration,
      };
    }
    return {
      from: origin.from,
      to: origin.to,
      speed: (origin.to - origin.from) / resolvedDuration,
    };
  }

  const from = Math.max(0, origin.from + (newStart - origin.start) * origin.speed);
  const unclampedTo = from + resolvedDuration * origin.speed;
  return {
    from,
    to: typeof origin.assetDuration === 'number'
      ? Math.min(origin.assetDuration, unclampedTo)
      : unclampedTo,
  };
}

const applyActionUpdates = (
  rows: TimelineRow[],
  rowId: string,
  updates: ClipEdgeResizeUpdate[],
): TimelineRow[] => {
  const updatesByClipId = new Map(updates.map((update) => [update.clipId, update]));
  return rows.map((row) => {
    if (row.id !== rowId) return row;
    return {
      ...row,
      actions: row.actions.map((action) => {
        const update = updatesByClipId.get(action.id);
        return update ? { ...action, start: update.start, end: update.end } : action;
      }),
    };
  });
};

const getUpdateByClipId = (
  updates: ClipEdgeResizeUpdate[],
  clipId: string,
): ClipEdgeResizeUpdate | undefined => updates.find((update) => update.clipId === clipId);

const canonicalOccurrenceIdOf = (clip: TimelineData['config']['clips'][number]): unknown => {
  const app = (clip as { app?: unknown }).app;
  const canonical = app && typeof app === 'object' ? (app as { canonical?: unknown }).canonical : undefined;
  return canonical && typeof canonical === 'object' ? (canonical as { occurrenceId?: unknown }).occurrenceId : undefined;
};

/**
 * The occurrence window a finished end-edge drag asks for, in whole frames and
 * whole milliseconds, or null when the drag does not shorten the window to a
 * length above zero (a widen, an unchanged end, or nothing left).
 */
export const occurrenceWindowDurationMs = (
  context: OccurrenceWindowResizeContext,
  end: number,
  fps: number,
): number | null => {
  if (!Number.isFinite(end) || !Number.isFinite(fps) || fps <= 0) return null;
  const frames = Math.round((end - context.initialStart) * fps);
  if (frames < 1) return null;
  const durationMs = Math.round((frames * 1000) / fps);
  return durationMs > 0 && durationMs < context.initialDurationMs ? durationMs : null;
};

const getResizeOrigin = (
  current: TimelineData,
  resizeStartRef: Record<string, ResizeStartState>,
  rowId: string,
  clipId: string,
): { action: TimelineAction; clipMeta: ClipMeta; origin: ResizeStartState } | null => {
  const action = getResolvedAction(current.rows, rowId, clipId);
  const clipMeta = current.meta[clipId];
  if (!action || !clipMeta) {
    return null;
  }

  return {
    action,
    clipMeta,
    origin: resizeStartRef[clipId] ?? getResizeStartState(current, action, rowId, clipMeta),
  };
};

export function useClipResize({
  dataRef,
  applyEdit,
  editability = allowTimelineEdits,
}: UseClipResizeArgs): UseClipResizeResult {
  const selectionOwner = useOptionalVideoEditorRuntime()?.agentSelectionOwner;
  const resizeStartRef = useRef<Record<string, ResizeStartState>>({});
  const resizeTransactionIdRef = useRef<Record<string, string>>({});

  const clearResizeTracking = useCallback((clipId: string) => {
    delete resizeStartRef.current[clipId];
    delete resizeTransactionIdRef.current[clipId];
  }, []);

  const onActionResizeStart = useCallback(({ action, row, dir }: ResizeStartTarget) => {
    if (getSelectedTimelineDataItems(selectionOwner).length) return;
    if (action.id.startsWith('uploading-')) return;
    const current = dataRef.current;
    if (current && !editability.check({ clipId: action.id, sourceTrackId: row.id, targetTrackId: row.id }).allowed) return;
    const clipMeta = current?.meta[action.id];
    if (!current || !clipMeta) return;
    resizeStartRef.current[action.id] = getResizeStartState(current, action, row.id, clipMeta);
    resizeTransactionIdRef.current[action.id] = crypto.randomUUID();
    void dir;
  }, [dataRef, editability, selectionOwner]);

  const onClipEdgeResizeEnd = useCallback(({
    session,
    updates,
    cancelled,
  }: ClipEdgeResizeEndTarget) => {
    if (getSelectedTimelineDataItems(selectionOwner).length) { clearResizeTracking(session.clipId); return; }
    if (session.clipId.startsWith('uploading-')) {
      clearResizeTracking(session.clipId);
      return;
    }
    const current = dataRef.current;
    if (!current) {
      clearResizeTracking(session.clipId);
      return;
    }
    if (!editability.check({ clipId: session.clipId, sourceTrackId: session.rowId, targetTrackId: session.rowId }).allowed) {
      clearResizeTracking(session.clipId);
      return;
    }

    const transactionId = resizeTransactionIdRef.current[session.clipId] ?? crypto.randomUUID();
    if (cancelled) {
      clearResizeTracking(session.clipId);
      return;
    }

    if (session.context.kind === 'occurrence') {
      // The window is the occurrence row's `duration_ms`; no clip changes. Only a
      // shorter window above zero is asked for, and only when the handle's member
      // clip really belongs to that occurrence (the handoff checks it again).
      const { occurrenceId } = session.context;
      const update = getUpdateByClipId(updates, session.clipId);
      const durationMs = update ? occurrenceWindowDurationMs(session.context, update.end, current.output.fps) : null;
      const members = current.config.clips.filter((clip) => clip.id === session.clipId);
      clearResizeTracking(session.clipId);
      if (durationMs === null || members.length !== 1 || canonicalOccurrenceIdOf(members[0]) !== occurrenceId) return;
      applyEdit({
        type: 'pinnedShotGroups',
        pinnedShotGroups: current.config.pinnedShotGroups ?? [],
      }, {
        transactionId,
        gestureBasis: structuredClone({
          kind: 'occurrence-window' as const, occurrenceId, durationMs, clipId: session.clipId,
          config: current.config, registry: current.registry,
        }),
      });
      return;
    }

    // The gesture layer hands over raw pixel-derived times. Snap them to the
    // frame grid *before* deriving `from`/`to`/`speed` below, so the media
    // trim math starts from the same grid instants the commit funnel persists
    // (policy: `lib/time-grid.ts`).
    const fps = current.output.fps;
    const snappedUpdates = updates.map((update) => ({
      ...update,
      start: snapToFrameGrid(update.start, fps),
      end: snapToFrameGrid(update.end, fps),
    }));

    const primaryUpdate = getUpdateByClipId(snappedUpdates, session.clipId);
    const primary = getResizeOrigin(current, resizeStartRef.current, session.rowId, session.clipId);
    if (!primaryUpdate || !primary) {
      clearResizeTracking(session.clipId);
      return;
    }

    if (session.context.kind === 'group') {
      const updatedRows = applyActionUpdates(current.rows, session.rowId, snappedUpdates);
      let nextRows = ensureGroupContiguity(updatedRows, current.config.pinnedShotGroups);

      // Resolve overlaps between group clips and non-group siblings on the same row.
      // The resized group clip may extend into non-group clips; resolveOverlaps trims it to fit.
      const groupClipIds = new Set(session.context.groupClipIds);
      let overlapMetaPatches: Record<string, Partial<ClipMeta>> = {};
      for (const update of snappedUpdates) {
        if (!groupClipIds.has(update.clipId)) continue;
        const { rows: resolved, metaPatches } = resolveOverlaps(
          nextRows,
          session.rowId,
          update.clipId,
          current.meta,
        );
        nextRows = resolved;
        overlapMetaPatches = { ...overlapMetaPatches, ...metaPatches };
      }

      const perClipMetaUpdates: Record<string, Partial<ClipMeta>> = {};
      for (const update of snappedUpdates) {
        const clip = getResizeOrigin(current, resizeStartRef.current, session.rowId, update.clipId);
        if (!clip) {
          continue;
        }
        // Use resolved positions for meta calculation
        const resolvedAction = getResolvedAction(nextRows, session.rowId, update.clipId);
        const effectiveStart = resolvedAction?.start ?? update.start;
        const effectiveEnd = resolvedAction?.end ?? update.end;
        // The dragged clip is actually resized; other clips are just shifted
        const clipEdge = update.clipId === session.clipId ? session.edge : session.edge;
        perClipMetaUpdates[update.clipId] = {
          track: session.rowId,
          ...computeClipResizeMetaPatch(
            clip.clipMeta,
            clip.origin,
            effectiveStart,
            effectiveEnd,
            clipEdge,
          ),
        };
      }

      applyEdit({
        type: 'rows',
        rows: nextRows,
        metaUpdates: mergeMetaUpdates(
          {
            ...buildRowTrackPatches(nextRows),
          },
          overlapMetaPatches,
          perClipMetaUpdates,
        ),
      }, { transactionId });

      clearResizeTracking(session.clipId);
      return;
    }

    if (primary.origin.source) {
      const { source } = primary.origin;
      const { start, end } = primaryUpdate;
      const movedEdge = session.edge === 'left' ? start : end;
      if (movedEdge !== snapToFrameGrid(session.initialBoundaryTime, fps)) {
        const patch = sourceResizePatch(source, primaryUpdate, session.context.initialStart, session.edge, fps, session.retimeMode);
        applyEdit({
          type: 'rows',
          rows: applyActionUpdates(current.rows, session.rowId, [primaryUpdate]),
          metaUpdates: { [session.clipId]: patch },
        }, {
          transactionId,
          gestureBasis: structuredClone({
            kind: 'trim', clipId: session.clipId, patch, preserveSourceTiming: true,
            config: current.config, registry: current.registry,
          }),
        });
      }
      clearResizeTracking(session.clipId);
      return;
    }

    const nextRows = applyActionUpdates(current.rows, session.rowId, [primaryUpdate]);
    const { rows: resolvedRows, metaPatches: overlapPatches } = resolveOverlaps(
      nextRows,
      session.rowId,
      session.clipId,
      current.meta,
    );
    const resolvedAction = getResolvedAction(resolvedRows, session.rowId, session.clipId);
    const effectiveStart = resolvedAction?.start ?? primaryUpdate.start;
    const effectiveEnd = resolvedAction?.end ?? primaryUpdate.end;
    const primaryPatch = computeClipResizeMetaPatch(
      primary.clipMeta,
      primary.origin,
      effectiveStart,
      effectiveEnd,
      session.edge,
    );

    // A single-clip trim names its clip and the timing fields it changes, so the local save can prove that
    // effect by id (also on a timeline with shots) instead of refusing an edit it cannot map.
    const trimmed = Object.keys(primaryPatch).length > 0
      && Object.keys(primaryPatch).every((key) => ['from', 'to', 'hold', 'speed'].includes(key));
    applyEdit({
      type: 'rows',
      rows: resolvedRows,
      metaUpdates: mergeMetaUpdates(
        {
          ...buildRowTrackPatches(resolvedRows),
          [session.clipId]: { track: session.rowId, ...primaryPatch },
        },
        overlapPatches,
      ),
    }, {
      transactionId,
      ...(trimmed ? { gestureBasis: structuredClone({ kind: 'trim' as const, clipId: session.clipId, patch: primaryPatch,
        config: current.config, registry: current.registry }) } : {}),
    });

    clearResizeTracking(session.clipId);
  }, [applyEdit, clearResizeTracking, dataRef, editability, selectionOwner]);

  return {
    onActionResizeStart,
    onClipEdgeResizeEnd,
  };
}
