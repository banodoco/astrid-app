import React from 'react';
import { Ellipsis, Film, Loader2, RefreshCw, Video } from 'lucide-react';
import { cn } from '@/shared/components/ui/contracts/cn.ts';
import {
  ACTION_ID_ATTR,
  SHOT_GROUP_BODY_ACTION_ID,
  RESIZE_EDGE_ATTR,
  ROW_ID_ATTR,
  shotGroupLabelAttrs,
} from '@/tools/video-editor/lib/timeline-dom.ts';
import {
  RESIZE_HANDLE_WIDTH,
  SHOT_GROUP_LABEL_HEIGHT,
  TIME_RULER_HEIGHT,
} from './timeline-canvas-constants.ts';
import type { ClipEdgeResizeEndTarget } from '@/tools/video-editor/hooks/useClipResize.ts';
import { OCCURRENCE_CLIP_ID_ATTR, OCCURRENCE_WINDOW_ATTR } from '@/tools/video-editor/hooks/useClipResizeGesture.helpers.ts';
import type { CanonicalShotOccurrence } from '@/tools/video-editor/data/shotCompositionAdapter.ts';
import { mediaCrossOrigin } from '@/shared/lib/media/mediaCrossOrigin';

export interface PositionedShotGroup {
  key: string;
  shotId: string;
  shotName: string;
  clipIds: string[];
  start: number;
  end: number;
  rowId: string;
  color: string;
  mode?: 'images' | 'video';
  hasFinalVideo: boolean;
  hasManagedOutput?: boolean;
  hasStaleVideo: boolean;
  hasActiveTask: boolean;
  thumbnailSrc?: string;
  left: number;
  top: number;
  width: number;
  height: number;
  canonicalIdentity?: CanonicalShotOccurrence;
  /** A parent placement whose canonical shot has not loaded yet. */
  pending?: boolean;
}

// A pending block already has its final colour (keyed by occurrence id) and shows a
// light version of it; hydration deepens it to the full frame.
function isPendingShotGroup(group: PositionedShotGroup): boolean {
  return group.pending === true && !group.canonicalIdentity;
}

interface ShotGroupLabelsProps {
  positionedShotGroups: PositionedShotGroup[];
  /** Width of the sticky track-name column the labels clip against. */
  labelWidth: number;
  hidden: boolean;
  showTouchActions: boolean;
  scrollLeft: number;
  scrollTop: number;
  openShotGroupMenu: (clientX: number, clientY: number, group: PositionedShotGroup) => void;
  onSelectClips?: (clipIds: string[]) => void;
  onSelectTrack?: (trackId: string) => void;
  onSelectShotGroup?: (group: PositionedShotGroup) => void;
  selectedCanonicalOccurrenceId?: string | null;
  hoveredShotGroupKey?: string | null;
  onShotGroupNavigate?: (shotId: string) => void;
  onShotGroupOpen?: (occurrence: CanonicalShotOccurrence) => void;
}

interface ShotGroupBordersProps {
  positionedShotGroups: PositionedShotGroup[];
  hidden: boolean;
  openShotGroupMenu?: (clientX: number, clientY: number, group: PositionedShotGroup) => void;
  onSelectShotGroup?: (group: PositionedShotGroup) => void;
  onShotGroupOpen?: (occurrence: CanonicalShotOccurrence) => void;
  /**
   * The timeline's clip-edge resize end (`useClipResize`). When present, each
   * canonical occurrence group shows one outer end-edge handle. The handle
   * carries the ordinary resize-edge attributes plus its occurrence id, so the
   * timeline's resize gesture owns the pointer (threshold, gesture owner,
   * interaction lock, Escape and pointercancel) and ends in this callback.
   */
  onClipEdgeResizeEnd?: (params: ClipEdgeResizeEndTarget) => void;
}

/** The member clip an occurrence handle names as the selection, or none. */
function occurrenceHandleClipId(group: PositionedShotGroup): string | undefined {
  return group.canonicalIdentity && !group.pending ? group.clipIds[0] : undefined;
}

export const ShotGroupLabels = React.memo(function ShotGroupLabels({
  positionedShotGroups,
  labelWidth,
  hidden,
  showTouchActions,
  scrollLeft,
  scrollTop,
  openShotGroupMenu,
  onSelectClips,
  onSelectTrack,
  onSelectShotGroup,
  selectedCanonicalOccurrenceId,
  hoveredShotGroupKey,
  onShotGroupNavigate,
  onShotGroupOpen,
}: ShotGroupLabelsProps) {
  if (hidden) {
    return null;
  }

  return (
    <>
      {positionedShotGroups.map((group) => {
        const labelLeft = group.left - scrollLeft;
        const clippedLeft = Math.max(0, labelWidth - labelLeft);
        const isSelectedCanonical = Boolean(
          group.canonicalIdentity
          && selectedCanonicalOccurrenceId === group.canonicalIdentity.occurrenceId,
        );
        const isHovered = hoveredShotGroupKey === group.key;
        if (isPendingShotGroup(group)) {
          return (
            // Same resting geometry as a canonical label (a thin strip, no text): the name
            // is not known yet, and nothing changes size when the real shot arrives.
            <div
              key={`${group.key}:label`}
              data-pending-shot-label="true"
              aria-hidden="true"
              className="pointer-events-none absolute z-[1] h-1 translate-y-[14px] select-none rounded-t-sm opacity-70"
              style={{
                left: labelLeft,
                top: TIME_RULER_HEIGHT + group.top - SHOT_GROUP_LABEL_HEIGHT - scrollTop,
                width: group.width,
                ...(clippedLeft > 0 ? { clipPath: `inset(0 0 0 ${Math.min(clippedLeft, group.width)}px)` } : {}),
                background: `color-mix(in srgb, ${group.color} 35%, transparent)`,
              }}
            />
          );
        }
        return (
          <div
            key={`${group.key}:label`}
            className={cn(
              'group/shot-label absolute overflow-hidden hover:z-30 focus-within:z-30 hover:h-[18px] focus-within:h-[18px] hover:translate-y-0 focus-within:translate-y-0 hover:opacity-100 focus-within:opacity-100 cursor-pointer select-none rounded-t-sm transition-opacity',
              isHovered ? 'z-30 h-[18px] translate-y-0 opacity-100' : 'z-[1] h-1 translate-y-[14px] opacity-70',
            )}
            data-shot-group-key={group.key}
            title={group.shotName}
            aria-pressed={isSelectedCanonical}
            {...shotGroupLabelAttrs(group.clipIds[0] ?? group.canonicalIdentity?.occurrenceId ?? '', group.rowId)}
            onClick={(event) => {
              event.stopPropagation();
              if (onSelectShotGroup) {
                onSelectShotGroup(group);
              } else {
                onSelectTrack?.(group.rowId);
                onSelectClips?.(group.canonicalIdentity
                  ? [group.canonicalIdentity.occurrenceId]
                  : group.clipIds);
              }
            }}
            onDoubleClick={(event) => {
              event.stopPropagation();
              if (group.canonicalIdentity && onShotGroupOpen) {
                if (onSelectShotGroup) onSelectShotGroup(group);
                else {
                  onSelectTrack?.(group.rowId);
                  onSelectClips?.([group.canonicalIdentity.occurrenceId]);
                }
                onShotGroupOpen(group.canonicalIdentity);
                return;
              }
              if (onShotGroupNavigate) {
                onShotGroupNavigate(group.shotId);
                return;
              }
              onSelectClips?.(group.clipIds);
            }}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              openShotGroupMenu(event.clientX, event.clientY, group);
            }}
            style={{
              left: labelLeft,
              top: TIME_RULER_HEIGHT + group.top - SHOT_GROUP_LABEL_HEIGHT - scrollTop,
              width: group.width,
              // Idle labels sit behind clip slots; hover/focus raises them
              // above clips, still below the sticky track-label column.
              // Clip the scrolled portion as well so it cannot intercept the
              // reorder/settings controls at the left edge of the timeline.
              pointerEvents: 'auto',
              ...(clippedLeft > 0 ? { clipPath: `inset(0 0 0 ${Math.min(clippedLeft, group.width)}px)` } : {}),
              background: `color-mix(in srgb, ${group.color} 78%, transparent)`,
            }}
          >
            <span
              className={cn('pointer-events-none absolute inset-x-2 top-1/2 -translate-y-1/2 truncate text-[10px] font-medium group-hover/shot-label:opacity-100 group-focus-within/shot-label:opacity-100', !isHovered && 'opacity-0')}
              style={{ color: `color-mix(in srgb, white 92%, ${group.color})` }}
            >
              {group.shotName}
            </span>
            <div className={cn('pointer-events-none absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-1 group-hover/shot-label:opacity-100 group-focus-within/shot-label:opacity-100', !isHovered && 'opacity-0')}>
              {showTouchActions && (
                <button
                  type="button"
                  className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-card/90 text-foreground shadow-sm transition-colors hover:bg-accent"
                  title="Open shot actions"
                  aria-label={`Open actions for ${group.shotName}`}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    openShotGroupMenu(event.clientX, event.clientY, group);
                  }}
                >
                  <Ellipsis className="h-4 w-4" />
                </button>
              )}
              {group.hasFinalVideo && (
                <button
                  type="button"
                  className="pointer-events-auto flex h-4 w-4 items-center justify-center rounded-full bg-sky-500 text-white shadow-sm transition-transform hover:scale-110 hover:bg-sky-400"
                  title="Final video available"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    openShotGroupMenu(event.clientX, event.clientY, { ...group, hasFinalVideo: true });
                  }}
                >
                  <Video className="h-2.5 w-2.5" />
                </button>
              )}
              {group.hasStaleVideo && !group.hasActiveTask && (
                <button
                  type="button"
                  className="pointer-events-auto flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 text-white shadow-sm transition-transform hover:scale-110 hover:bg-amber-400"
                  title="New video available"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    openShotGroupMenu(event.clientX, event.clientY, group);
                  }}
                >
                  <RefreshCw className="h-2.5 w-2.5" />
                </button>
              )}
              {group.hasActiveTask && (
                <div
                  className="flex h-4 w-4 items-center justify-center rounded-full shadow-sm"
                  title="Task in progress"
                  style={{ backgroundColor: 'rgba(255,255,255,0.9)' }}
                >
                  <Loader2 className="h-2.5 w-2.5 animate-spin" style={{ color: group.color }} />
                </div>
              )}
            </div>
          </div>
        );
      })}
    </>
  );
});

export const ShotGroupBorders = React.memo(function ShotGroupBorders({
  positionedShotGroups,
  hidden,
  openShotGroupMenu,
  onSelectShotGroup,
  onShotGroupOpen,
  onClipEdgeResizeEnd,
}: ShotGroupBordersProps) {
  if (hidden) {
    return null;
  }

  return (
    <>
      {positionedShotGroups.map((group) => (
        <React.Fragment key={group.key}>
          {isPendingShotGroup(group) && (
            <div
              data-pending-shot-group="true"
              className="pointer-events-none absolute overflow-hidden rounded-md border"
              aria-hidden="true"
              style={{
                left: group.left,
                top: group.top,
                width: group.width,
                height: group.height,
                zIndex: 0,
                // A light version of the hydrated frame (60%) and its tint, same hue.
                borderColor: `color-mix(in srgb, ${group.color} 30%, transparent)`,
                backgroundColor: `color-mix(in srgb, ${group.color} 8%, transparent)`,
              }}
            >
              <div
                className="h-full w-full animate-pulse"
                style={{ backgroundImage: `linear-gradient(90deg, color-mix(in srgb, ${group.color} 5%, transparent), color-mix(in srgb, ${group.color} 16%, transparent), color-mix(in srgb, ${group.color} 5%, transparent))` }}
              />
            </div>
          )}
          {group.thumbnailSrc && (
            <div
              className="pointer-events-none absolute overflow-hidden rounded-md"
              aria-hidden="true"
              style={{
                left: group.left,
                top: group.top,
                width: group.width,
                height: group.height,
                zIndex: 0,
                opacity: 0.58,
              }}
            >
              {/* Arrives with one short fade once decoded, never as a half-painted pop. */}
              <img
                src={group.thumbnailSrc}
                crossOrigin={mediaCrossOrigin(group.thumbnailSrc)}
                alt=""
                decoding="async"
                className="h-full w-full object-cover opacity-0 transition-opacity duration-150 ease-out motion-reduce:transition-none data-[loaded]:opacity-100"
                onLoad={(event) => { event.currentTarget.dataset.loaded = ''; }}
                draggable={false}
              />
              <div className="absolute inset-0 bg-black/25" />
            </div>
          )}
          {group.canonicalIdentity && !group.thumbnailSrc && (
            <div
              className="pointer-events-none absolute flex items-center justify-center rounded-md bg-black/20 text-white/50"
              title="No canonical poster available"
              aria-hidden="true"
              style={{
                left: group.left,
                top: group.top,
                width: group.width,
                height: group.height,
                zIndex: 0,
              }}
            >
              <Film className="h-4 w-4" />
            </div>
          )}
          {/* A canonical shot has no clip elements on its row, so its body is the only
              click target: select on click, open on double-click, as the label does.
              Legacy groups keep their real clips as targets. */}
          {group.canonicalIdentity && onSelectShotGroup && (
            <div
              data-shot-group-body="true"
              {...{ [ACTION_ID_ATTR]: SHOT_GROUP_BODY_ACTION_ID }}
              className="absolute cursor-pointer rounded-md"
              style={{ left: group.left, top: group.top, width: group.width, height: group.height, zIndex: 1 }}
              onClick={(event) => {
                event.stopPropagation();
                onSelectShotGroup(group);
              }}
              onDoubleClick={(event) => {
                event.stopPropagation();
                if (!group.canonicalIdentity || !onShotGroupOpen) return;
                onSelectShotGroup(group);
                onShotGroupOpen(group.canonicalIdentity);
              }}
              onContextMenu={(event) => {
                if (!openShotGroupMenu) return;
                event.preventDefault();
                event.stopPropagation();
                openShotGroupMenu(event.clientX, event.clientY, group);
              }}
            />
          )}
          {!isPendingShotGroup(group) && <div
            className="pointer-events-none absolute rounded-md border-2 border-solid transition-colors"
            style={{
              left: group.left - 2,
              top: group.top - 2,
              width: group.width + 4,
              height: group.height + 4,
              zIndex: 1,
              borderColor: `color-mix(in srgb, ${group.color} 60%, transparent)`,
            }}
          />}
          {/*
            One outer end-edge handle per canonical occurrence group: it sets
            the occurrence window (`duration_ms`), never a clip. Group member
            clips keep their clip-level handles hidden (ClipAction), so this
            handle overlaps no clip handle. It names the occurrence and one
            member clip; the resize gesture reads both on pointerdown.
          */}
          {onClipEdgeResizeEnd && group.canonicalIdentity && occurrenceHandleClipId(group) && (
            <div
              data-shot-group-resize-handle="right"
              {...{
                [RESIZE_EDGE_ATTR]: 'right',
                [ROW_ID_ATTR]: group.rowId,
                [OCCURRENCE_WINDOW_ATTR]: group.canonicalIdentity.occurrenceId,
                [OCCURRENCE_CLIP_ID_ATTR]: occurrenceHandleClipId(group),
                [ACTION_ID_ATTR]: SHOT_GROUP_BODY_ACTION_ID,
              }}
              role="separator"
              aria-orientation="vertical"
              aria-label={`Resize end of ${group.shotName}`}
              className="absolute cursor-ew-resize touch-none rounded-r-md"
              style={{
                left: group.left + group.width - RESIZE_HANDLE_WIDTH,
                top: group.top,
                width: RESIZE_HANDLE_WIDTH,
                height: group.height,
                zIndex: 2,
              }}
              onClick={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
            />
          )}
        </React.Fragment>
      ))}
    </>
  );
});
