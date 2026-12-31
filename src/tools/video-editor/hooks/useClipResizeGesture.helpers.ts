import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { ShotGroup } from '@/tools/video-editor/hooks/useShotGroups.ts';
import {
  applyClipEdgeMove,
  snapBoundaryToSiblings,
  type ClipEdgeResizeContext,
  type ClipEdgeResizeUpdate,
  type FreeClipEdgeResizeContext,
  type ResizeDir,
} from '@/tools/video-editor/lib/resize-math.ts';
import type { TimelineData } from '@/tools/video-editor/lib/timeline-data.ts';
import { getSourceClipTiming, sourceEdgeLimit, type ClipRetimeMode } from '@/tools/video-editor/lib/source-clip-resize.ts';
import { secondsToFrames, snapToFrameGrid } from '@/tools/video-editor/lib/time-grid.ts';
import type { TimelineAction, TimelineRow } from '@/tools/video-editor/types/timeline-canvas.ts';
import type { ClipEdgeResizeSession, OccurrenceWindowResizeContext } from '@/tools/video-editor/hooks/useClipResize.ts';
import {
  EMPTY_RESIZE_PREVIEW_SNAPSHOT,
  SNAP_THRESHOLD_PX,
  type ResizeOverride,
} from '@/tools/video-editor/components/TimelineEditor/timeline-canvas-constants.ts';

/**
 * Marks a resize edge as the outer end edge of a canonical occurrence group;
 * its value is the occurrence id. The element carries the ordinary resize-edge
 * and row-id attributes, and names one member clip in its own attribute rather
 * than `data-clip-id`, so nothing that looks clips up by id ever finds it.
 */
export const OCCURRENCE_WINDOW_ATTR = 'data-occurrence-window';
export const OCCURRENCE_WINDOW_DATASET_KEY = 'occurrenceWindow';
export const OCCURRENCE_CLIP_ID_ATTR = 'data-occurrence-clip-id';
export const OCCURRENCE_CLIP_ID_DATASET_KEY = 'occurrenceClipId';

export interface ResizePreviewStore {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => Readonly<Record<string, ResizeOverride>>;
  merge: (updates: Record<string, ResizeOverride>) => void;
  clear: (overrideIds: string[]) => void;
}

interface ResizeUpdateDeps {
  rows: TimelineRow[];
  onActionResizing?: (params: {
    action: TimelineAction;
    row: TimelineRow;
    start: number;
    end: number;
    dir: ResizeDir;
  }) => void;
  pixelToTime: (pixel: number) => number;
  pixelsPerSecond: number;
  minDuration: number;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const mountedRange = (action: TimelineAction, fps: number) => {
  const firstFrame = secondsToFrames(action.start, fps);
  const frameCount = Math.max(1, secondsToFrames(action.end - action.start, fps));
  return { start: firstFrame / fps, end: (firstFrame + frameCount) / fps };
};

const getMediaResizeLimits = (
  data: TimelineData | null,
  action: TimelineAction,
  siblings: TimelineAction[],
  dir: ResizeDir,
  hardEnd: number | undefined,
  retimeMode: ClipRetimeMode | undefined,
): Partial<FreeClipEdgeResizeContext> => {
  const source = getSourceClipTiming(data, action);
  if (!source || !data) return {};
  const fps = data.output.fps;
  const { start, end } = mountedRange(action, fps);
  const retime = source.isVideo && retimeMode?.clipId === action.id ? retimeMode : undefined;
  const isLeft = dir === 'left';
  // Neighbors and the shot boundary constrain timeline space. Only a source
  // limit with free space beyond it can offer a slowdown.
  const structuralLimit = siblings.reduce((limit, sibling) => {
    if (sibling.id === action.id) return limit;
    const { start: siblingStart, end: siblingEnd } = mountedRange(sibling, fps);
    if (isLeft && siblingStart < start && siblingEnd > limit) return Math.min(start, siblingEnd);
    if (!isLeft && siblingStart >= start) return Math.min(limit, Math.max(end, siblingStart));
    return limit;
  }, isLeft ? 0 : hardEnd === undefined ? Infinity : Math.floor(hardEnd * fps + 1e-8) / fps);
  const rawSourceLimit = retime ? undefined : sourceEdgeLimit(source, { start, end }, dir);
  const sourceLimit = rawSourceLimit === undefined ? undefined : isLeft
    ? Math.ceil(rawSourceLimit * fps - 1e-8) / fps
    : Math.floor(rawSourceLimit * fps + 1e-8) / fps;
  const limit = isLeft ? Math.max(structuralLimit, sourceLimit ?? -Infinity)
    : Math.min(structuralLimit, sourceLimit ?? Infinity);
  const offerRetimeAt = source.isVideo && sourceLimit !== undefined
    && (isLeft ? sourceLimit > structuralLimit : sourceLimit < structuralLimit)
    ? sourceLimit : undefined;
  const minimumDuration = retime
    ? Math.max(1, secondsToFrames(Math.max(retime.minimumDuration, source.playableDuration / retime.maximumSpeed), fps)) / fps
    : 1 / fps;
  return {
    initialStart: start,
    initialEnd: end,
    ...(isLeft ? { minStart: limit } : { maxEnd: limit }),
    fps,
    minimumDuration,
    offerRetimeAt,
  };
};

const collectSiblingTimes = (
  actions: TimelineAction[],
  excludedClipIds: readonly string[],
): number[] => {
  const excluded = new Set(excludedClipIds);
  const siblingTimes = [0];
  for (const action of actions) {
    if (excluded.has(action.id)) {
      continue;
    }
    siblingTimes.push(action.start, action.end);
  }
  return siblingTimes;
};

const getGroupPreviewKey = (shotId: string, trackId: string): string => `${shotId}:${trackId}`;

const getUpdateForClip = (
  updates: ClipEdgeResizeUpdate[],
  clipId: string,
): ClipEdgeResizeUpdate | null => updates.find((update) => update.clipId === clipId) ?? null;

const getOverrideMapForUpdates = (
  session: ClipEdgeResizeSession,
  updates: ClipEdgeResizeUpdate[],
): Record<string, ResizeOverride> => {
  const overrides: Record<string, ResizeOverride> = Object.fromEntries(
    updates.map((update) => [update.clipId, { start: update.start, end: update.end }]),
  );

  if (session.context.kind === 'occurrence') {
    // Only the occurrence frame previews; its member clips keep their geometry.
    const update = getUpdateForClip(updates, session.clipId);
    return update ? { [getGroupPreviewKey(session.context.occurrenceId, session.context.trackId)]: { start: update.start, end: update.end } } : {};
  }

  if (session.context.kind === 'group' && updates.length > 0) {
    const start = Math.min(...updates.map((update) => update.start));
    const end = Math.max(...updates.map((update) => update.end));
    overrides[getGroupPreviewKey(session.context.shotId, session.context.trackId)] = { start, end };
  }

  return overrides;
};

const clampFreeBoundaryTime = (
  context: FreeClipEdgeResizeContext,
  edge: ResizeDir,
  boundaryTime: number,
  minimumDuration: number,
): { boundaryTime: number; limitClamped: boolean } => {
  if (edge === 'left') {
    let nextBoundaryTime = clamp(boundaryTime, 0, context.initialEnd - minimumDuration);
    let limitClamped = false;
    if (typeof context.minStart === 'number' && nextBoundaryTime < context.minStart) {
      nextBoundaryTime = context.minStart;
      limitClamped = true;
    }
    return { boundaryTime: nextBoundaryTime, limitClamped };
  }

  let nextBoundaryTime = Math.max(context.initialStart + minimumDuration, boundaryTime);
  let limitClamped = false;
  if (typeof context.maxEnd === 'number' && nextBoundaryTime > context.maxEnd) {
    nextBoundaryTime = context.maxEnd;
    limitClamped = true;
  }
  return { boundaryTime: nextBoundaryTime, limitClamped };
};

export const createResizePreviewStore = (): ResizePreviewStore => {
  let snapshot: Readonly<Record<string, ResizeOverride>> = EMPTY_RESIZE_PREVIEW_SNAPSHOT;
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const commit = (next: Record<string, ResizeOverride>) => {
    snapshot = Object.keys(next).length === 0 ? EMPTY_RESIZE_PREVIEW_SNAPSHOT : next;
    emit();
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot() {
      return snapshot;
    },
    merge(updates) {
      let next: Record<string, ResizeOverride> | null = null;
      for (const [key, value] of Object.entries(updates)) {
        const current = snapshot[key];
        if (current?.start === value.start && current?.end === value.end) {
          continue;
        }

        if (!next) {
          next = snapshot === EMPTY_RESIZE_PREVIEW_SNAPSHOT ? {} : { ...snapshot };
        }
        next[key] = value;
      }

      if (next) {
        commit(next);
      }
    },
    clear(overrideIds) {
      let next: Record<string, ResizeOverride> | null = null;
      for (const overrideId of overrideIds) {
        if (!(overrideId in snapshot)) {
          continue;
        }

        if (!next) {
          next = { ...snapshot };
        }
        delete next[overrideId];
      }

      if (next) {
        commit(next);
      }
    },
  };
};

export const clearResizePreview = (
  resizePreviewStore: ResizePreviewStore,
  overrideIds: string[],
): void => {
  resizePreviewStore.clear(overrideIds);
};

export const getResizePreviewIds = (session: ClipEdgeResizeSession): string[] => {
  switch (session.context.kind) {
    case 'free':
      return [session.clipId];
    case 'occurrence':
      return [getGroupPreviewKey(session.context.occurrenceId, session.context.trackId)];
    case 'group':
      return [
        getGroupPreviewKey(session.context.shotId, session.context.trackId),
        ...session.context.groupClipIds,
      ];
  }
};

export const getPreviewUpdatesFromSnapshot = (
  session: ClipEdgeResizeSession,
  snapshot: Readonly<Record<string, ResizeOverride>>,
): ClipEdgeResizeUpdate[] => {
  switch (session.context.kind) {
    case 'free': {
      const override = snapshot[session.clipId];
      return [{
        clipId: session.clipId,
        start: override?.start ?? session.context.initialStart,
        end: override?.end ?? session.context.initialEnd,
      }];
    }
    case 'occurrence': {
      const override = snapshot[getGroupPreviewKey(session.context.occurrenceId, session.context.trackId)];
      return [{
        clipId: session.clipId,
        start: session.context.initialStart,
        end: override?.end ?? session.context.initialEnd,
      }];
    }
    case 'group':
      return session.context.groupChildrenSnapshot.map((child) => {
        const override = snapshot[child.clipId];
        return {
          clipId: child.clipId,
          start: override?.start ?? child.start,
          end: override?.end ?? child.end,
        };
      });
  }
};


export const resolveClipEdgeResizeContext = (
  rows: TimelineRow[],
  shotGroups: ShotGroup[],
  resizePreviewSnapshot: Readonly<Record<string, ResizeOverride>>,
  rowId: string,
  clipId: string,
  edge: ResizeDir,
  dataRef: MutableRefObject<TimelineData | null>,
  hardDurationSeconds?: number,
  retimeMode?: ClipRetimeMode,
): {
  initialBoundaryTime: number;
  context: ClipEdgeResizeContext;
  siblingTimes: number[];
} | null => {
  const row = rows.find((candidate) => candidate.id === rowId);
  const action = row?.actions.find((candidate) => candidate.id === clipId);
  if (!row || !action) {
    return null;
  }

  const groupForAction = shotGroups.find((candidate) => (
    candidate.rowId === rowId && candidate.clipIds.includes(clipId)
  ));
  if (groupForAction) {
    const groupChildrenSnapshot = groupForAction.clipIds
      .map((candidateClipId) => row.actions.find((candidate) => candidate.id === candidateClipId))
      .filter((candidate): candidate is TimelineAction => !!candidate)
      .map((candidate) => ({ clipId: candidate.id, start: candidate.start, end: candidate.end }));

    const draggedIndex = groupChildrenSnapshot.findIndex((child) => child.clipId === clipId);

    if (groupChildrenSnapshot.length > 0 && draggedIndex >= 0) {
      return {
        initialBoundaryTime: edge === 'left' ? action.start : action.end,
        siblingTimes: [
          ...collectSiblingTimes(row.actions, groupForAction.clipIds),
          ...(edge === 'right'
            && typeof hardDurationSeconds === 'number'
            && Number.isFinite(hardDurationSeconds)
            ? [hardDurationSeconds]
            : []),
        ],
        context: {
          kind: 'group',
          shotId: groupForAction.shotId,
          trackId: groupForAction.rowId,
          draggedClipId: action.id,
          draggedIndex,
          groupClipIds: [...groupForAction.clipIds],
          groupChildrenSnapshot,
          ...(typeof hardDurationSeconds === 'number' && Number.isFinite(hardDurationSeconds)
            ? { hardDurationSeconds }
            : {}),
        },
      };
    }
  }

  const hardMaximumEnd = edge === 'right'
    && typeof hardDurationSeconds === 'number'
    && Number.isFinite(hardDurationSeconds)
    ? hardDurationSeconds
    : undefined;
  const mediaLimits = getMediaResizeLimits(dataRef.current, action, row.actions, edge, hardMaximumEnd, retimeMode);

  return {
    initialBoundaryTime: edge === 'left' ? mediaLimits.initialStart ?? action.start : mediaLimits.initialEnd ?? action.end,
    siblingTimes: [
      ...collectSiblingTimes(row.actions, [action.id]),
      ...(edge === 'right'
        && typeof hardDurationSeconds === 'number'
        && Number.isFinite(hardDurationSeconds)
        ? [hardDurationSeconds]
        : []),
    ],
    context: {
      kind: 'free',
      clipId: action.id,
      initialStart: action.start,
      initialEnd: action.end,
      ...(hardMaximumEnd !== undefined ? { maxEnd: hardMaximumEnd } : {}),
      ...mediaLimits,
    },
  };
};

/**
 * The end edge of one canonical occurrence group. The handle names the
 * occurrence, its row and one member clip; geometry comes from the canonical
 * group itself (the committed occurrence interval), never from the clips.
 */
export const resolveOccurrenceWindowResizeContext = (
  shotGroups: ShotGroup[],
  occurrenceId: string,
  rowId: string,
  clipId: string,
  edge: ResizeDir,
  fps: number | undefined,
): { initialBoundaryTime: number; context: OccurrenceWindowResizeContext; siblingTimes: number[] } | null => {
  if (edge !== 'right') return null;
  const group = shotGroups.find((candidate) => (
    candidate.canonicalIdentity?.occurrenceId === occurrenceId && candidate.rowId === rowId
  ));
  const identity = group?.canonicalIdentity;
  if (!group || !identity || group.end === undefined || !group.clipIds.includes(clipId)) return null;
  if (!Number.isInteger(identity.durationMs) || identity.durationMs <= 0 || !(group.end > group.start)) return null;
  return {
    initialBoundaryTime: group.end,
    siblingTimes: [],
    context: {
      kind: 'occurrence',
      occurrenceId,
      trackId: rowId,
      clipId,
      initialStart: group.start,
      initialEnd: group.end,
      initialDurationMs: identity.durationMs,
      ...(typeof fps === 'number' && fps > 0 ? { fps } : {}),
    },
  };
};

const clampOccurrenceEnd = (context: OccurrenceWindowResizeContext, boundaryTime: number): number => {
  const frame = context.fps ? 1 / context.fps : 0;
  const snapped = context.fps ? snapToFrameGrid(boundaryTime, context.fps) : boundaryTime;
  // Only shortens: never past the current end, never below one frame.
  return Math.min(context.initialEnd, Math.max(context.initialStart + frame, snapped));
};

export const getResolvedResizeAction = (
  rows: TimelineRow[],
  rowId: string,
  clipId: string,
  updates: ClipEdgeResizeUpdate[],
): { row: TimelineRow; action: TimelineAction } | null => {
  const row = rows.find((candidate) => candidate.id === rowId);
  const action = row?.actions.find((candidate) => candidate.id === clipId);
  const update = getUpdateForClip(updates, clipId);
  if (!row || !action || !update) {
    return null;
  }

  return {
    row,
    action: { ...action, start: update.start, end: update.end },
  };
};

export const computeResizePreview = (
  session: ClipEdgeResizeSession,
  clientX: number,
  pixelToTime: (pixel: number) => number,
  pixelsPerSecond: number,
  minDuration: number,
): {
  updates: ClipEdgeResizeUpdate[];
  overrides: Record<string, ResizeOverride>;
  clampedHighlight: boolean;
  sourceLimitExceeded: boolean;
} => {
  const rawBoundaryTime = pixelToTime(clientX - session.cursorOffsetPx);
  if (session.context.kind === 'occurrence') {
    const end = clampOccurrenceEnd(session.context, rawBoundaryTime);
    const updates = [{ clipId: session.clipId, start: session.context.initialStart, end }];
    return {
      updates,
      overrides: getOverrideMapForUpdates(session, updates),
      clampedHighlight: false,
      sourceLimitExceeded: false,
    };
  }
  const snapThresholdSeconds = SNAP_THRESHOLD_PX / pixelsPerSecond;
  let boundaryTime = rawBoundaryTime;
  let limitClamped = false;

  if (session.context.kind === 'free') {
    const minimum = session.context.minimumDuration ?? minDuration;
    const initialClamp = clampFreeBoundaryTime(session.context, session.edge, boundaryTime, minimum);
    boundaryTime = initialClamp.boundaryTime;
    limitClamped = initialClamp.limitClamped;
  }

  if (session.siblingTimes.length > 0) {
    boundaryTime = snapBoundaryToSiblings(boundaryTime, session.siblingTimes, snapThresholdSeconds);
  }

  if (session.context.kind === 'free') {
    const { fps, minimumDuration } = session.context;
    if (fps !== undefined) boundaryTime = snapToFrameGrid(boundaryTime, fps);
    const snappedClamp = clampFreeBoundaryTime(session.context, session.edge, boundaryTime, minimumDuration ?? minDuration);
    boundaryTime = snappedClamp.boundaryTime;
    limitClamped = limitClamped || snappedClamp.limitClamped;
  }

  const resizeResult = applyClipEdgeMove(session.context, session.edge, boundaryTime);
  const sourceLimit = session.context.kind === 'free' ? session.context.offerRetimeAt : undefined;
  const sourceLimitExceeded = sourceLimit !== undefined
    && (session.edge === 'left' ? rawBoundaryTime < sourceLimit - 1e-8 : rawBoundaryTime > sourceLimit + 1e-8);
  const clampedHighlight = session.context.kind === 'group'
    ? resizeResult.wasClamped
    : session.context.kind === 'free'
      ? limitClamped
      : false;

  return {
    updates: resizeResult.updates,
    overrides: getOverrideMapForUpdates(session, resizeResult.updates),
    clampedHighlight,
    sourceLimitExceeded,
  };
};

export const updateResize = (
  session: ClipEdgeResizeSession,
  clientX: number,
  deps: ResizeUpdateDeps,
  resizePreviewStore: ResizePreviewStore,
  setResizeClampedActionId: Dispatch<SetStateAction<string | null>>,
): void => {
  const preview = computeResizePreview(
    session,
    clientX,
    deps.pixelToTime,
    deps.pixelsPerSecond,
    deps.minDuration,
  );
  resizePreviewStore.merge(preview.overrides);
  setResizeClampedActionId((current) => (
    preview.clampedHighlight ? session.clipId : current === session.clipId ? null : current
  ));

  if (session.context.kind !== 'free') {
    return;
  }

  const context = getResolvedResizeAction(deps.rows, session.rowId, session.clipId, preview.updates);
  if (!context) {
    return;
  }

  deps.onActionResizing?.({
    action: context.action,
    row: context.row,
    start: context.action.start,
    end: context.action.end,
    dir: session.edge,
  });
};
