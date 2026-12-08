import type { DataLaneView } from '@/tools/video-editor/data/typed/envelope.ts';
import type { TimelineGestureReadBasis } from './timelineLocalSaveHandoff.ts';
import { reorderTimelineRows } from '@/tools/video-editor/lib/timeline-row-layout.ts';
import { buildTimelineStatusRegistry, type TimelineStatusRecord } from '@/tools/video-editor/data/timelineStatusRegistry.ts';
import type { ResolvedTimelineConfig, TimelineStatus } from '@/tools/video-editor/types/index.ts';
import { trackStatus } from '@/tools/video-editor/data/timelineOutputProjection.ts';
import { useCallback, useMemo } from 'react';
import { arrayMove } from '@dnd-kit/sortable';
import { addTrack, getTrackIndex } from '@/tools/video-editor/lib/editor-utils.ts';
import { DEFAULT_VIDEO_TRACKS } from '@/tools/video-editor/lib/defaults.ts';
import type { PinnedShotGroup, TrackDefinition, TrackKind } from '@/tools/video-editor/types/index.ts';
import { findNearestFreeTrack, moveClipBetweenTracks, trySnapToEdge } from '@/tools/video-editor/lib/coordinate-utils.ts';
import type { ClipMeta, TimelineData } from '@/tools/video-editor/lib/timeline-data.ts';
import {
  categorizeSelection,
  findEnclosingPinnedGroup,
  findGroupForTrack,
  orderClipIdsByAt,
  resolveGroupTrackId,
  type PinnedGroupKey,
} from '@/tools/video-editor/lib/pinned-group-projection.ts';
import type { TimelineApplyEdit } from '@/tools/video-editor/hooks/timeline-state-types.ts';
import type { TimelineEventBus } from '@/tools/video-editor/hooks/useTimelineEventBus.ts';
import type { TimelineRow } from '@/tools/video-editor/types/timeline-canvas.ts';
import { allowTimelineEdits, type TimelineEditability } from '@/tools/video-editor/lib/timeline-editability.ts';
import { toast } from '@/shared/components/ui/toast.tsx';

const NO_PROTECTED_TRACKS: ReadonlySet<string> = new Set();

/** A declaration and the row selecting it are authored in the same config edit. */
export function withTimelineStatusDeclaration(
  meta: ResolvedTimelineConfig['meta'],
  declaration: TimelineStatusRecord,
): NonNullable<ResolvedTimelineConfig['meta']> {
  const registry = buildTimelineStatusRegistry(meta);
  if (registry.has(declaration.id)) throw new Error('Status ID already exists');
  const astrid = (meta?.astrid ?? {}) as Record<string, unknown>;
  const statuses = (astrid.statuses ?? []) as TimelineStatusRecord[];
  const next = { ...meta, astrid: { ...astrid, statuses: [...statuses, declaration] } };
  buildTimelineStatusRegistry(next);
  return next;
}

export function withTimelineRowStatus(
  config: ResolvedTimelineConfig,
  kind: 'track' | 'clip',
  id: string,
  status: TimelineStatus,
  declaration?: TimelineStatusRecord,
): ResolvedTimelineConfig {
  if (declaration && declaration.id !== status) throw new Error('Status declaration does not match the selection');
  const meta = declaration ? withTimelineStatusDeclaration(config.meta, declaration) : config.meta;
  if (!buildTimelineStatusRegistry(meta).has(status)) throw new Error('Undeclared timeline status');
  const rows = kind === 'track' ? config.tracks : config.clips;
  if (!rows.some(row => row.id === id)) throw new Error('Timeline item is no longer available');
  const next = declaration ? { ...config, meta } : config;
  return kind === 'track'
    ? { ...next, tracks: config.tracks.map(row => row.id === id ? { ...row, status } : row) }
    : { ...next, clips: config.clips.map(row => row.id === id ? { ...row, status } : row) };
}

export interface UseTimelineTrackManagementArgs {
  dataRef: React.MutableRefObject<TimelineData | null>;
  resolvedConfig: TimelineData['resolvedConfig'] | null;
  selectedClipId: string | null;
  setSelectedTrackId: React.Dispatch<React.SetStateAction<string | null>>;
  applyEdit: TimelineApplyEdit;
  /**
   * Optional event bus for surfacing dropped edits (the null-data
   * moveClipToRow early return). Optional so tests and embed hosts that
   * don't construct a bus keep working.
   */
  eventBus?: TimelineEventBus;
  editability?: TimelineEditability;
  /** Tracks referenced by canonical shot placements, even when they have no parent clips. */
  protectedTrackIds?: ReadonlySet<string>;
}

export interface UseTimelineTrackManagementResult {
  handleAddTrack: (kind: TrackKind) => void;
  handleTrackPopoverChange: (trackId: string, patch: Partial<TrackDefinition>) => void;
  handleMoveTrack: (activeId: string, overId: string, lanes?: readonly DataLaneView[]) => void;
  handleRemoveTrack: (trackId: string) => void;
  handleClearUnusedTracks: () => void;
  unusedTrackCount: number;
  applyResolvedClipMove: (
    clipId: string,
    targetRowId: string,
    targetTrackId: string | null,
    start: number,
    needsNewTrack: boolean,
    transactionId?: string,
    gestureBasis?: TimelineGestureReadBasis,
  ) => void;
  moveClipToRow: (clipId: string, targetRowId: string, newStartTime?: number, transactionId?: string) => void;
  createTrackAndMoveClip: (clipId: string, kind: TrackKind, newStartTime?: number, insertAtTop?: boolean) => void;
  moveSelectedClipToTrack: (direction: 'up' | 'down') => void;
  moveSelectedClipsToTrack: (direction: 'up' | 'down', selectedClipIds: ReadonlySet<string>) => void;
}

export function reorderTracksByDirection(
  tracks: TrackDefinition[],
  trackId: string,
  direction: -1 | 1,
): TrackDefinition[] {
  const index = tracks.findIndex((track) => track.id === trackId);
  if (index < 0) {
    return tracks;
  }

  const trackKind = tracks[index]?.kind;
  let targetIndex = index + direction;
  while (
    targetIndex >= 0 &&
    targetIndex < tracks.length &&
    tracks[targetIndex]?.kind !== trackKind
  ) {
    targetIndex += direction;
  }

  if (targetIndex < 0 || targetIndex >= tracks.length) {
    return tracks;
  }

  const nextTracks = [...tracks];
  [nextTracks[index], nextTracks[targetIndex]] = [nextTracks[targetIndex], nextTracks[index]];
  return nextTracks;
}

export function moveTrackWithinKind(
  tracks: TrackDefinition[],
  activeId: string,
  overId: string,
): TrackDefinition[] {
  const activeIndex = tracks.findIndex((track) => track.id === activeId);
  const overIndex = tracks.findIndex((track) => track.id === overId);
  if (activeIndex < 0 || overIndex < 0 || activeIndex === overIndex) {
    return tracks;
  }

  return arrayMove(tracks, activeIndex, overIndex);
}

/**
 * Compute the effect of translating every member of a pinned shot group by
 * (deltaTime, targetRowId). Returns next rows + per-clip metaUpdates (including
 * track patches) + clipOrderOverride + a soft-tag override for the dragged
 * group. Shared by moveClipToRow, createTrackAndMoveClip, and the batch move
 * path in moveSelectedClipsToTrack. Pure; does not touch dataRef.
 */
function translateGroupMembers({
  current,
  group,
  targetRowId,
  deltaTime,
}: {
  current: TimelineData;
  group: PinnedShotGroup;
  targetRowId: string;
  deltaTime: number;
}): {
  nextRows: TimelineRow[];
  metaUpdates: Record<string, Partial<TimelineData['meta'][string]>>;
  nextClipOrder: TimelineData['clipOrder'];
  pinnedShotGroupsOverride: PinnedShotGroup[];
} {
  const memberSet = new Set(group.clipIds);
  const sourceTrackId = group.trackId;
  const storedGroup = findGroupForTrack(
    current.config.pinnedShotGroups ?? [],
    group.shotId,
    sourceTrackId,
    current.rows,
  );
  const storedTrackId = storedGroup?.trackId ?? sourceTrackId;

  // Capture each member's current action so we can translate it.
  const memberActions = new Map<string, { start: number; end: number; effectId: string }>();
  for (const row of current.rows) {
    for (const action of row.actions) {
      if (memberSet.has(action.id)) {
        memberActions.set(action.id, { start: action.start, end: action.end, effectId: action.effectId });
      }
    }
  }

  // Remove members from their current rows, then add them (translated) to the target row.
  let nextRows = current.rows.map((row) => ({
    ...row,
    actions: row.actions.filter((a) => !memberSet.has(a.id)),
  }));
  const translatedActions = group.clipIds
    .map((clipId) => {
      const original = memberActions.get(clipId);
      if (!original) return null;
      return {
        id: clipId,
        start: original.start + deltaTime,
        end: original.end + deltaTime,
        effectId: original.effectId,
      };
    })
    .filter((a): a is NonNullable<typeof a> => a !== null);

  nextRows = nextRows.map((row) => (
    row.id === targetRowId
      ? { ...row, actions: [...row.actions, ...translatedActions] }
      : row
  ));

  // Cross-track move: update each member's `track` meta patch and clip order.
  const metaUpdates: Record<string, Partial<TimelineData['meta'][string]>> = {};
  let nextClipOrder = current.clipOrder;
  if (sourceTrackId !== targetRowId) {
    for (const clipId of group.clipIds) {
      metaUpdates[clipId] = { track: targetRowId };
      nextClipOrder = moveClipBetweenTracks(nextClipOrder, clipId, sourceTrackId, targetRowId);
    }
  }

  // Soft-tag override: trackId updated, clipIds re-derived from the translated
  // positions (order preserved for the trivial same-delta case, but reads from
  // nextRows so any future resolveOverlaps shuffles are honored).
  const orderedClipIds = orderClipIdsByAt(group.clipIds, { rows: nextRows });
  const pinnedShotGroupsOverride = (current.config.pinnedShotGroups ?? []).map((g) => (
    g.shotId === group.shotId && g.trackId === storedTrackId
      ? { ...g, trackId: targetRowId, clipIds: orderedClipIds }
      : g
  ));

  return { nextRows, metaUpdates, nextClipOrder, pinnedShotGroupsOverride };
}

function getLiveGroupStart(current: Pick<TimelineData, 'rows'>, group: PinnedShotGroup): number | null {
  const actionStarts = current.rows
    .flatMap((row) => row.actions)
    .filter((action) => group.clipIds.includes(action.id))
    .map((action) => action.start);

  if (actionStarts.length === 0) {
    return null;
  }

  return Math.min(...actionStarts);
}

function getLiveGroupEnd(current: Pick<TimelineData, 'rows'>, group: PinnedShotGroup): number | null {
  const actionEnds = current.rows
    .flatMap((row) => row.actions)
    .filter((action) => group.clipIds.includes(action.id))
    .map((action) => action.end);

  if (actionEnds.length === 0) {
    return null;
  }

  return Math.max(...actionEnds);
}

function appendTrackForResolvedMove(current: TimelineData, sourceTrack: TrackDefinition): { nextState: TimelineData; trackId: string } {
  const kind = sourceTrack.kind;
  const prefix = kind === 'audio' ? 'A' : 'V';
  const trackId = `${prefix}${getTrackIndex(current.tracks, prefix) + 1}`;
  const track: TrackDefinition = { id: trackId, kind, label: trackId, status: trackStatus(sourceTrack) };
  return {
    nextState: {
      ...current,
      tracks: [...current.tracks, track],
      rows: [...current.rows, { id: trackId, actions: [] }],
    },
    trackId,
  };
}

export function useTimelineTrackManagement({
  dataRef,
  resolvedConfig,
  selectedClipId,
  setSelectedTrackId,
  applyEdit,
  eventBus,
  editability = allowTimelineEdits,
  protectedTrackIds = NO_PROTECTED_TRACKS,
}: UseTimelineTrackManagementArgs): UseTimelineTrackManagementResult {
  const applyResolvedClipMove = useCallback((
    clipId: string,
    targetRowId: string,
    targetTrackId: string | null,
    start: number,
    needsNewTrack: boolean,
    transactionId?: string,
    gestureBasis?: TimelineGestureReadBasis,
  ) => {
    let current = dataRef.current;
    if (!current) return;
    const enclosingGroup = findEnclosingPinnedGroup(current.config, clipId);
    const sourceTrackId = enclosingGroup
      ? resolveGroupTrackId(enclosingGroup.group, current.rows)
      : current.rows.find((row) => row.actions.some((action) => action.id === clipId))?.id ?? null;
    const editabilityResult = editability.check({ clipId, sourceTrackId, targetTrackId: targetTrackId ?? targetRowId });
    if (!editabilityResult.allowed) return;
    if (enclosingGroup) {
      const sourceTrackId = resolveGroupTrackId(enclosingGroup.group, current.rows);
      const sourceTrack = current.tracks.find((track) => track.id === sourceTrackId);
      const groupStart = getLiveGroupStart(current, { ...enclosingGroup.group, trackId: sourceTrackId });
      const groupEnd = getLiveGroupEnd(current, { ...enclosingGroup.group, trackId: sourceTrackId });
      const destinationId = targetTrackId ?? targetRowId;
      const targetTrack = current.tracks.find((track) => track.id === destinationId);
      if (!sourceTrack || groupStart == null || groupEnd == null || (!needsNewTrack && !targetTrack) || (targetTrack && targetTrack.kind !== sourceTrack.kind)) return;
      if (editability.checkMove && !editability.checkMove({
        clipId,
        sourceTrackId,
        targetTrackId: destinationId,
        start,
        duration: groupEnd - groupStart,
      }).allowed) return;
      let finalTrackId = targetTrackId;
      if (needsNewTrack || !finalTrackId) {
        const appended = appendTrackForResolvedMove(current, sourceTrack);
        current = appended.nextState;
        finalTrackId = appended.trackId;
        dataRef.current = current;
      }
      const translated = translateGroupMembers({
        current,
        group: { ...enclosingGroup.group, trackId: sourceTrackId },
        targetRowId: finalTrackId,
        deltaTime: start - groupStart,
      });
      applyEdit({
        type: 'rows',
        rows: translated.nextRows,
        metaUpdates: Object.keys(translated.metaUpdates).length ? translated.metaUpdates : undefined,
        clipOrderOverride: translated.nextClipOrder,
        pinnedShotGroupsOverride: translated.pinnedShotGroupsOverride,
      }, { transactionId });
      return;
    }
    const sourceRow = current.rows.find((row) => row.actions.some((action) => action.id === clipId));
    const action = sourceRow?.actions.find((candidate) => candidate.id === clipId);
    const sourceTrack = sourceRow ? current.tracks.find((track) => track.id === sourceRow.id) : null;
    const destinationId = targetTrackId ?? targetRowId;
    const targetTrack = current.tracks.find((track) => track.id === destinationId);
    if (!sourceRow || !action || !sourceTrack || (!needsNewTrack && !targetTrack) || (targetTrack && targetTrack.kind !== sourceTrack.kind)) return;
    if (editability.checkMove && !editability.checkMove({
      clipId,
      sourceTrackId: sourceRow.id,
      targetTrackId: destinationId,
      start,
      duration: action.end - action.start,
    }).allowed) return;
    let finalTrackId = targetTrackId;
    if (needsNewTrack || !finalTrackId) {
      const appended = appendTrackForResolvedMove(current, sourceTrack);
      current = appended.nextState;
      finalTrackId = appended.trackId;
      dataRef.current = current;
    }
    const nextAction = { ...action, start, end: start + (action.end - action.start) };
    const nextRows = current.rows.map((row) => {
      if (row.id === sourceRow.id && row.id === finalTrackId) return { ...row, actions: row.actions.map((candidate) => candidate.id === clipId ? nextAction : candidate) };
      if (row.id === sourceRow.id) return { ...row, actions: row.actions.filter((candidate) => candidate.id !== clipId) };
      if (row.id === finalTrackId) return { ...row, actions: [...row.actions, nextAction] };
      return row;
    });
    applyEdit({
      type: 'rows',
      rows: nextRows,
      metaUpdates: { [clipId]: { track: finalTrackId } },
      clipOrderOverride: moveClipBetweenTracks(current.clipOrder, clipId, sourceRow.id, finalTrackId),
    }, { transactionId, gestureBasis });
  }, [applyEdit, dataRef, editability]);
  /**
   * Move a clip to `targetRowId`, optionally landing it at `newStartTime`.
   *
   * **Also the time-set primitive.** Passing the clip's *current* row with a new
   * `newStartTime` moves it in time only — the same-row call in
   * `commitDraggingSession` is intentional, not a no-op to be optimized away.
   * The signature reads "move to row" but the row is the destination, not the
   * change: there is no separate `setClipStartTime`.
   *
   * Pinned shot groups move as a unit: if the clip is inside one, the whole
   * group's bounding box is relocated (and edge-snapped) instead of the clip.
   * `transactionId` coalesces the resulting edits into one undo step.
   */
  const moveClipToRow = useCallback((
    clipId: string,
    targetRowId: string,
    newStartTime?: number,
    transactionId?: string,
  ) => {
    let current = dataRef.current;
    if (!current) {
      // Timeline not loaded: emit a lost-edit event so the write-ack watchdog
      // can make the dropped edit visible.
      eventBus?.emit('lostEdit');
      return;
    }

    const enclosingGroup = findEnclosingPinnedGroup(current.config, clipId);
    const sourceTrackForEditability = enclosingGroup
      ? resolveGroupTrackId(enclosingGroup.group, current.rows)
      : current.rows.find((row) => row.actions.some((action) => action.id === clipId))?.id ?? null;
    if (!editability.check({
      clipId,
      sourceTrackId: sourceTrackForEditability,
      targetTrackId: targetRowId,
    }).allowed) {
      return;
    }
    if (enclosingGroup) {
      const resolvedTrackId = resolveGroupTrackId(enclosingGroup.group, current.rows);
      const resolvedGroup = resolvedTrackId === enclosingGroup.group.trackId
        ? enclosingGroup.group
        : { ...enclosingGroup.group, trackId: resolvedTrackId };
      const sourceTrack = current.tracks.find((track) => track.id === resolvedTrackId);
      const targetTrack = current.tracks.find((track) => track.id === targetRowId);
      if (!sourceTrack || !targetTrack || sourceTrack.kind !== targetTrack.kind) {
        return;
      }

      const groupStart = getLiveGroupStart(current, resolvedGroup);
      const groupEnd = getLiveGroupEnd(current, resolvedGroup);
      if (groupStart == null || groupEnd == null) {
        return;
      }
      const nextStart = typeof newStartTime === 'number' ? Math.max(0, newStartTime) : groupStart;
      const groupDuration = groupEnd - groupStart;

      // Find a free track for the group's bounding box, excluding the group's own clips
      const memberSet = new Set(resolvedGroup.clipIds);
      const rowsWithoutGroup = current.rows.map((row) => ({
        ...row,
        actions: row.actions.filter((a) => !memberSet.has(a.id)),
      }));
      const snapResult = trySnapToEdge(
        rowsWithoutGroup,
        targetRowId,
        nextStart,
        groupDuration,
      );
      const effectiveGroupStart = snapResult.snapped ? snapResult.time : nextStart;
      if (editability.checkMove && !editability.checkMove({
        clipId,
        sourceTrackId: resolvedTrackId,
        targetTrackId: targetRowId,
        start: effectiveGroupStart,
        duration: groupDuration,
      }).allowed) return;
      let finalTargetId = snapResult.snapped
        ? targetRowId
        : findNearestFreeTrack(
            current.tracks,
            rowsWithoutGroup,
            targetRowId,
            sourceTrack.kind,
            effectiveGroupStart,
            groupDuration,
          );

      if (!finalTargetId) {
        const prefix = sourceTrack.kind === 'audio' ? 'A' : 'V';
        const nextNumber = getTrackIndex(current.tracks, prefix) + 1;
        finalTargetId = `${prefix}${nextNumber}`;
        current = {
          ...current,
          tracks: [...current.tracks, { id: finalTargetId, kind: sourceTrack.kind, label: finalTargetId }],
          rows: [...current.rows, { id: finalTargetId, actions: [] }],
        };
        dataRef.current = current;
      }

      const translatedGroup = translateGroupMembers({
        current,
        group: resolvedGroup,
        targetRowId: finalTargetId,
        deltaTime: effectiveGroupStart - groupStart,
      });
      applyEdit({
        type: 'rows',
        rows: translatedGroup.nextRows,
        metaUpdates: Object.keys(translatedGroup.metaUpdates).length > 0 ? translatedGroup.metaUpdates : undefined,
        clipOrderOverride: translatedGroup.nextClipOrder,
        pinnedShotGroupsOverride: translatedGroup.pinnedShotGroupsOverride,
      }, { transactionId });
      return;
    }

    const sourceRow = current.rows.find((row) => row.actions.some((action) => action.id === clipId));
    const targetRow = current.rows.find((row) => row.id === targetRowId);
    if (!sourceRow || !targetRow) {
      return;
    }

    const sourceTrack = current.tracks.find((track) => track.id === sourceRow.id);
    const targetTrack = current.tracks.find((track) => track.id === targetRow.id);
    const action = sourceRow.actions.find((candidate) => candidate.id === clipId);
    if (!sourceTrack || !targetTrack || !action || sourceTrack.kind !== targetTrack.kind) {
      return;
    }

    const duration = action.end - action.start;
    const gestureBasis = structuredClone({ kind: 'move' as const, clipId, trackId: sourceRow.id,
      config: current.config, registry: current.registry });
    const nextStart = typeof newStartTime === 'number' ? Math.max(0, newStartTime) : action.start;

    // Find a free track (target first, then nearest above/below), or create one
    const snapResult = trySnapToEdge(
      current.rows,
      targetRow.id,
      nextStart,
      duration,
      clipId,
    );
    const effectiveStart = snapResult.snapped ? snapResult.time : nextStart;
    if (editability.checkMove && !editability.checkMove({
      clipId,
      sourceTrackId: sourceRow.id,
      targetTrackId: targetRow.id,
      start: effectiveStart,
      duration,
    }).allowed) return;
    let finalTrackId = snapResult.snapped
      ? targetRow.id
      : findNearestFreeTrack(
          current.tracks,
          current.rows,
          targetRow.id,
          sourceTrack.kind,
          effectiveStart,
          duration,
          clipId,
        );

    if (!finalTrackId) {
      const prefix = sourceTrack.kind === 'audio' ? 'A' : 'V';
      const nextNumber = getTrackIndex(current.tracks, prefix) + 1;
      finalTrackId = `${prefix}${nextNumber}`;
      current = {
        ...current,
        tracks: [...current.tracks, { id: finalTrackId, kind: sourceTrack.kind, label: finalTrackId }],
        rows: [...current.rows, { id: finalTrackId, actions: [] }],
      };
      dataRef.current = current;
    }

    const nextAction = { ...action, start: effectiveStart, end: effectiveStart + duration };
    const nextRows = current.rows.map((row) => {
      if (row.id === sourceRow.id && row.id === finalTrackId) {
        return {
          ...row,
          actions: row.actions.map((candidate) => (candidate.id === clipId ? nextAction : candidate)),
        };
      }

      if (row.id === sourceRow.id) {
        return { ...row, actions: row.actions.filter((candidate) => candidate.id !== clipId) };
      }

      if (row.id === finalTrackId) {
        return { ...row, actions: [...row.actions, nextAction] };
      }

      return row;
    });

    const nextClipOrder = moveClipBetweenTracks(current.clipOrder, clipId, sourceRow.id, finalTrackId);
    applyEdit({
      type: 'rows',
      rows: nextRows,
      metaUpdates: {
        [clipId]: { track: finalTrackId },
      },
      clipOrderOverride: nextClipOrder,
    }, { transactionId, ...(targetRowId === sourceRow.id && finalTrackId === sourceRow.id ? { gestureBasis } : {}) });
  }, [applyEdit, dataRef, editability, eventBus]);

  const createTrackAndMoveClip = useCallback((clipId: string, kind: TrackKind, newStartTime?: number, insertAtTop = false) => {
    const current = dataRef.current;
    if (!current) {
      return;
    }
    const sourceTrackIdForEditability = current.rows.find((row) => row.actions.some((action) => action.id === clipId))?.id ?? null;
    if (!editability.check({ clipId, sourceTrackId: sourceTrackIdForEditability, targetTrackId: null }).allowed) return;

    const enclosingGroup = findEnclosingPinnedGroup(current.config, clipId);
    const sourceClip = current.resolvedConfig.clips.find((clip) => clip.id === clipId);
    const sourceTrackId = enclosingGroup
      ? resolveGroupTrackId(enclosingGroup.group, current.rows)
      : sourceClip?.track;
    const sourceTrack = sourceTrackId
      ? current.resolvedConfig.tracks.find((track) => track.id === sourceTrackId)
      : null;
    if ((!sourceClip && !enclosingGroup) || !sourceTrack || sourceTrack.kind !== kind) {
      return;
    }

    const nextResolvedConfigBase = addTrack(current.resolvedConfig, kind, insertAtTop ? 0 : undefined);
    const newTrack = nextResolvedConfigBase.tracks.find((track) => {
      return !current.resolvedConfig.tracks.some((existingTrack) => existingTrack.id === track.id);
    }) ?? nextResolvedConfigBase.tracks[nextResolvedConfigBase.tracks.length - 1];
    if (!newTrack) {
      return;
    }

    // A new lane created by moving existing material keeps its eligibility.
    // Explicit Add track still uses the ordinary legacy/output default.
    newTrack.status = trackStatus(sourceTrack);

    if (enclosingGroup) {
      if (!sourceTrackId) {
        return;
      }
      const previewCurrent: TimelineData = {
        ...current,
        tracks: nextResolvedConfigBase.tracks.map((track) => ({ ...track })),
        rows: nextResolvedConfigBase.tracks.map((track) => (
          current.rows.find((row) => row.id === track.id) ?? { id: track.id, actions: [] }
        )),
        config: {
          ...current.config,
          tracks: nextResolvedConfigBase.tracks.map((track) => ({ ...track })),
        },
      };
      const resolvedGroup = sourceTrackId === enclosingGroup.group.trackId
        ? enclosingGroup.group
        : { ...enclosingGroup.group, trackId: sourceTrackId };
      const groupStart = getLiveGroupStart(current, resolvedGroup);
      if (groupStart == null) {
        return;
      }
      const nextStart = typeof newStartTime === 'number' ? Math.max(0, newStartTime) : groupStart;
      const deltaTime = nextStart - groupStart;
      const translatedGroup = translateGroupMembers({
        current: previewCurrent,
        group: resolvedGroup,
        targetRowId: newTrack.id,
        deltaTime,
      });
      const nextResolvedConfig = {
        ...nextResolvedConfigBase,
        clips: nextResolvedConfigBase.clips.map((clip) => (
          enclosingGroup.group.clipIds.includes(clip.id)
            ? {
                ...clip,
                at: clip.at + deltaTime,
                track: newTrack.id,
              }
            : clip
        )),
      };

      applyEdit({
        type: 'config',
        resolvedConfig: nextResolvedConfig,
        pinnedShotGroupsOverride: translatedGroup.pinnedShotGroupsOverride,
      }, {
        selectedClipId: clipId,
        selectedTrackId: newTrack.id,
      });
      return;
    }

    const nextResolvedConfig = {
      ...nextResolvedConfigBase,
      clips: nextResolvedConfigBase.clips.map((clip) => {
        if (clip.id !== clipId) {
          return clip;
        }

        return {
          ...clip,
          at: typeof newStartTime === 'number' ? Math.max(0, newStartTime) : clip.at,
          track: newTrack.id,
        };
      }),
    };

    applyEdit({
      type: 'config',
      resolvedConfig: nextResolvedConfig,
    }, {
      selectedClipId: clipId,
      selectedTrackId: newTrack.id,
    });
  }, [applyEdit, dataRef, editability]);

  const moveSelectedClipToTrack = useCallback((direction: 'up' | 'down') => {
    const current = dataRef.current;
    if (!current || !selectedClipId) {
      return;
    }

    const currentRowIndex = current.rows.findIndex((row) => row.actions.some((action) => action.id === selectedClipId));
    if (currentRowIndex < 0) {
      return;
    }

    const sourceTrack = current.tracks.find((track) => track.id === current.rows[currentRowIndex]?.id);
    if (!sourceTrack) {
      return;
    }

    let targetRowIndex = currentRowIndex;
    while (true) {
      targetRowIndex += direction === 'up' ? -1 : 1;
      if (targetRowIndex < 0 || targetRowIndex >= current.rows.length) {
        return;
      }

      const targetTrack = current.tracks.find((track) => track.id === current.rows[targetRowIndex]?.id);
      if (targetTrack?.kind === sourceTrack.kind) {
        moveClipToRow(selectedClipId, targetTrack.id);
        setSelectedTrackId(targetTrack.id);
        return;
      }
    }
  }, [dataRef, moveClipToRow, selectedClipId, setSelectedTrackId]);

  const moveSelectedClipsToTrack = useCallback((
    direction: 'up' | 'down',
    selectedClipIds: ReadonlySet<string>,
  ) => {
    const current = dataRef.current;
    if (!current || selectedClipIds.size === 0) {
      return;
    }

    const trackById = new Map(current.tracks.map((track) => [track.id, track]));
    const selection = categorizeSelection([...selectedClipIds], current.config);
    const freeClipIdSet = new Set(selection.freeClipIds);
    const groupsByRow = new Map<string, { clipIds: string[]; rowIndex: number; kind: TrackKind }>();
    const groupedUnits = selection.groups.flatMap((groupEntry) => {
      const group = findGroupForTrack(
        current.config.pinnedShotGroups ?? [],
        groupEntry.groupKey.shotId,
        groupEntry.groupKey.trackId,
        current.rows,
      );
      if (!group) {
        return [];
      }

      const resolvedTrackId = resolveGroupTrackId(group, current.rows);
      const rowIndex = current.rows.findIndex((row) => row.id === resolvedTrackId);
      const track = trackById.get(resolvedTrackId);
      if (rowIndex < 0 || !track) {
        return [];
      }

      return [{
        kind: 'group' as const,
        groupKey: groupEntry.groupKey,
        rowIndex,
        rowId: resolvedTrackId,
        trackKind: track.kind,
      }];
    });

    current.rows.forEach((row, rowIndex) => {
      const sourceTrack = trackById.get(row.id);
      if (!sourceTrack) {
        return;
      }

      const rowClipIds = row.actions
        .map((action) => action.id)
        .filter((clipId) => freeClipIdSet.has(clipId));
      if (rowClipIds.length === 0) {
        return;
      }

      groupsByRow.set(row.id, {
        clipIds: rowClipIds,
        rowIndex,
        kind: sourceTrack.kind,
      });
    });

    if (groupsByRow.size === 0 && groupedUnits.length === 0) {
      return;
    }

    const freeUnits = [...groupsByRow.entries()].map(([rowId, group]) => ({
      kind: 'free' as const,
      rowId,
      rowIndex: group.rowIndex,
      trackKind: group.kind,
      clipIds: group.clipIds,
    }));
    const plannedClipMoves: Array<{ clipId: string; targetRowId: string }> = [];
    const plannedGroupMoves: Array<{ groupKey: PinnedGroupKey; targetRowId: string }> = [];

    for (const kind of ['visual', 'audio'] as const) {
      const kindUnits = [
        ...freeUnits.filter((unit) => unit.trackKind === kind),
        ...groupedUnits.filter((unit) => unit.trackKind === kind),
      ];
      if (kindUnits.length === 0) {
        continue;
      }

      const kindClipMoves: Array<{ clipId: string; targetRowId: string }> = [];
      const kindGroupMoves: Array<{ groupKey: PinnedGroupKey; targetRowId: string }> = [];
      let isBlocked = false;

      for (const unit of kindUnits) {
        let targetRowIndex = unit.rowIndex;
        let targetRowId: string | null = null;

        while (true) {
          targetRowIndex += direction === 'up' ? -1 : 1;
          if (targetRowIndex < 0 || targetRowIndex >= current.rows.length) {
            isBlocked = true;
            break;
          }

          const targetTrack = trackById.get(current.rows[targetRowIndex]?.id ?? '');
          if (targetTrack?.kind === kind) {
            targetRowId = targetTrack.id;
            break;
          }
        }

        if (isBlocked || !targetRowId) {
          isBlocked = true;
          break;
        }

        if (unit.kind === 'group') {
          kindGroupMoves.push({ groupKey: unit.groupKey, targetRowId });
          continue;
        }

        for (const clipId of unit.clipIds) {
          kindClipMoves.push({ clipId, targetRowId });
        }
      }

      if (!isBlocked) {
        plannedClipMoves.push(...kindClipMoves);
        plannedGroupMoves.push(...kindGroupMoves);
      }
    }

    if (plannedClipMoves.length === 0 && plannedGroupMoves.length === 0) {
      return;
    }

    const transactionId = crypto.randomUUID();
    if (plannedGroupMoves.length > 0) {
      let workingState: TimelineData = current;
      const accumulatedMetaUpdates: Record<string, Partial<TimelineData['meta'][string]>> = {};
      let appliedGroupMove = false;

      for (const move of plannedGroupMoves) {
        const existingGroup = findGroupForTrack(
          workingState.config.pinnedShotGroups ?? [],
          move.groupKey.shotId,
          move.groupKey.trackId,
          workingState.rows,
        );
        if (!existingGroup) {
          continue;
        }

        const resolvedTrackId = resolveGroupTrackId(existingGroup, workingState.rows);
        const resolvedGroup = resolvedTrackId === existingGroup.trackId
          ? existingGroup
          : { ...existingGroup, trackId: resolvedTrackId };

        const translatedGroup = translateGroupMembers({
          current: workingState,
          group: resolvedGroup,
          targetRowId: move.targetRowId,
          deltaTime: 0,
        });
        Object.assign(accumulatedMetaUpdates, translatedGroup.metaUpdates);
        const nextMeta: Record<string, ClipMeta> = {
          ...workingState.meta,
          ...translatedGroup.metaUpdates,
        } as Record<string, ClipMeta>;
        workingState = {
          ...workingState,
          rows: translatedGroup.nextRows,
          meta: nextMeta,
          clipOrder: translatedGroup.nextClipOrder,
          config: {
            ...workingState.config,
            pinnedShotGroups: translatedGroup.pinnedShotGroupsOverride,
          },
        };
        appliedGroupMove = true;
      }

      if (appliedGroupMove) {
        applyEdit({
          type: 'rows',
          rows: workingState.rows,
          metaUpdates: Object.keys(accumulatedMetaUpdates).length > 0 ? accumulatedMetaUpdates : undefined,
          clipOrderOverride: workingState.clipOrder,
          pinnedShotGroupsOverride: workingState.config.pinnedShotGroups,
        }, { transactionId });
      }
    }

    for (const move of plannedClipMoves) {
      moveClipToRow(move.clipId, move.targetRowId, undefined, transactionId);
    }

    const primaryGroupMove = selectedClipId
      ? findEnclosingPinnedGroup(current.config, selectedClipId)
      : null;
    const primaryMove = primaryGroupMove
      ? plannedGroupMoves.find((move) => (
          move.groupKey.shotId === primaryGroupMove.groupKey.shotId
          && move.groupKey.trackId === primaryGroupMove.groupKey.trackId
        ))
      : (selectedClipId
          ? plannedClipMoves.find((move) => move.clipId === selectedClipId)
          : undefined)
        ?? plannedGroupMoves[0]
        ?? plannedClipMoves[0];
    if (primaryMove) {
      setSelectedTrackId(primaryMove.targetRowId);
    }
  }, [applyEdit, dataRef, moveClipToRow, selectedClipId, setSelectedTrackId]);

  const handleAddTrack = useCallback((kind: TrackKind) => {
    if (!resolvedConfig) {
      return;
    }

    const nextResolvedConfig = addTrack(resolvedConfig, kind);
    const nextTrack = nextResolvedConfig.tracks[nextResolvedConfig.tracks.length - 1] ?? null;
    applyEdit({ type: 'config', resolvedConfig: nextResolvedConfig }, { selectedTrackId: nextTrack?.id ?? null });
  }, [applyEdit, resolvedConfig]);

  const handleTrackPopoverChange = useCallback((trackId: string, patch: Partial<TrackDefinition>) => {
    if (!resolvedConfig) {
      return;
    }

    if (patch.status !== undefined) {
      if (editability.checkTimeline?.().allowed === false
        || !editability.check({ clipId: '__track-status__', sourceTrackId: trackId, targetTrackId: trackId }).allowed) return;
      if (!buildTimelineStatusRegistry((dataRef.current?.resolvedConfig ?? resolvedConfig).meta).has(patch.status)) return;
    }
    const baseConfig = patch.status !== undefined ? dataRef.current?.resolvedConfig ?? resolvedConfig : resolvedConfig;
    const nextConfig = {
      ...baseConfig,
      tracks: baseConfig.tracks.map((track) => (track.id === trackId ? { ...track, ...patch } : track)),
    };
    // A label-only rename is a causal parent gesture: it binds this one authored track, so a timeline with child shots can
    // commit it (timelineLocalSaveHandoff.ts 'track-label'). Any other field still needs its own gesture.
    const current = dataRef.current;
    const labelOnly = typeof patch.label === 'string' && Object.keys(patch).length === 1;
    const gestureBasis = labelOnly && current
      ? structuredClone({ kind: 'track-label' as const, trackId, label: patch.label!, config: current.config, registry: current.registry })
      : undefined;
    applyEdit({ type: 'config', resolvedConfig: nextConfig }, { selectedTrackId: trackId, ...(gestureBasis ? { gestureBasis } : {}) });
  }, [applyEdit, dataRef, editability, resolvedConfig]);

  const handleMoveTrack = useCallback((activeId: string, overId: string, lanes?: readonly DataLaneView[]) => {
    if (editability?.checkTimeline?.().allowed === false || editability?.check({ clipId: '__row-reorder__', sourceTrackId: null, targetTrackId: null }).allowed === false) return;
    if (!resolvedConfig) {
      return;
    }

    if (lanes) {
      const next = reorderTimelineRows({ tracks: resolvedConfig.tracks, lanes,
        placement: resolvedConfig.app?.timelineDataLanePlacement, activeId, overId });
      if (!next) return;
      const app = next.placement.lanes.length > 0 || resolvedConfig.app?.timelineDataLanePlacement
        ? { ...resolvedConfig.app, timelineDataLanePlacement: next.placement } : resolvedConfig.app;
      applyEdit({ type: 'config', resolvedConfig: { ...resolvedConfig, tracks: next.tracks, ...(app ? { app } : {}) } });
      return;
    }
    const nextTracks = moveTrackWithinKind(resolvedConfig.tracks, activeId, overId);
    if (nextTracks === resolvedConfig.tracks) {
      return;
    }

    applyEdit({ type: 'config', resolvedConfig: { ...resolvedConfig, tracks: nextTracks } }, { selectedTrackId: activeId });
  }, [applyEdit, editability, resolvedConfig]);

  const handleRemoveTrack = useCallback((trackId: string) => {
    if (!resolvedConfig) {
      return;
    }

    const track = resolvedConfig.tracks.find((entry) => entry.id === trackId);
    if (!track) {
      return;
    }

    if (protectedTrackIds.has(trackId)) {
      toast.warning('Track is used by canonical shot placements', {
        description: 'Remove or move its shot placements before removing this track.',
      });
      return;
    }

    const sameKind = resolvedConfig.tracks.filter((entry) => entry.kind === track.kind);
    if (sameKind.length <= 1) {
      return;
    }

    const nextConfig = {
      ...resolvedConfig,
      tracks: resolvedConfig.tracks.filter((entry) => entry.id !== trackId),
      clips: resolvedConfig.clips.filter((clip) => clip.track !== trackId),
    };
    applyEdit({ type: 'config', resolvedConfig: nextConfig }, { selectedTrackId: null, semantic: true });
  }, [applyEdit, protectedTrackIds, resolvedConfig]);

  const unusedTrackCount = useMemo(() => {
    if (!resolvedConfig) {
      return 0;
    }

    const tracksWithClips = new Set(resolvedConfig.clips.map((clip) => clip.track));
    for (const trackId of protectedTrackIds) tracksWithClips.add(trackId);
    const defaultTrackIds = new Set(DEFAULT_VIDEO_TRACKS.map((track) => track.id));

    // Count how many tracks would actually be removed (matching handleClearUnusedTracks logic).
    // We always keep at least one track per kind, even if it's empty.
    let keptEmptyVisual = false;
    let keptEmptyAudio = false;
    let removable = 0;

    for (const track of resolvedConfig.tracks) {
      if (defaultTrackIds.has(track.id) || tracksWithClips.has(track.id)) {
        continue;
      }

      if (track.kind === 'visual' && !keptEmptyVisual) {
        const hasVisualWithClips = resolvedConfig.tracks.some((t) => t.kind === 'visual' && tracksWithClips.has(t.id));
        if (!hasVisualWithClips) {
          keptEmptyVisual = true;
          continue;
        }
      }

      if (track.kind === 'audio' && !keptEmptyAudio) {
        const hasAudioWithClips = resolvedConfig.tracks.some((t) => t.kind === 'audio' && tracksWithClips.has(t.id));
        if (!hasAudioWithClips) {
          keptEmptyAudio = true;
          continue;
        }
      }

      removable++;
    }

    return removable;
  }, [protectedTrackIds, resolvedConfig]);

  const handleClearUnusedTracks = useCallback(() => {
    if (!resolvedConfig || unusedTrackCount === 0) {
      return;
    }

    const tracksWithClips = new Set(resolvedConfig.clips.map((clip) => clip.track));
    for (const trackId of protectedTrackIds) tracksWithClips.add(trackId);
    const defaultTrackIds = new Set(DEFAULT_VIDEO_TRACKS.map((track) => track.id));
    const visualWithClips = resolvedConfig.tracks.filter((track) => track.kind === 'visual' && tracksWithClips.has(track.id));
    const audioWithClips = resolvedConfig.tracks.filter((track) => track.kind === 'audio' && tracksWithClips.has(track.id));

    const nextTracks = resolvedConfig.tracks.filter((track) => {
      if (defaultTrackIds.has(track.id)) {
        return true;
      }

      if (tracksWithClips.has(track.id)) {
        return true;
      }

      if (track.kind === 'visual' && visualWithClips.length === 0) {
        visualWithClips.push(track);
        return true;
      }

      if (track.kind === 'audio' && audioWithClips.length === 0) {
        audioWithClips.push(track);
        return true;
      }

      return false;
    });

    applyEdit({ type: 'config', resolvedConfig: { ...resolvedConfig, tracks: nextTracks } }, { selectedTrackId: null, semantic: true });
  }, [applyEdit, protectedTrackIds, resolvedConfig, unusedTrackCount]);

  return {
    handleAddTrack,
    handleTrackPopoverChange,
    handleMoveTrack,
    handleRemoveTrack,
    handleClearUnusedTracks,
    unusedTrackCount,
    applyResolvedClipMove,
    moveClipToRow,
    createTrackAndMoveClip,
    moveSelectedClipToTrack,
    moveSelectedClipsToTrack,
  };
}
