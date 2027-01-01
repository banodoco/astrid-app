import type { ReactNode } from 'react';
import { TimeRuler } from '@/tools/video-editor/components/TimelineEditor/TimeRuler.tsx';
import type {
  TimelineGestureOwner,
  TimelineInputModality,
} from '@/tools/video-editor/lib/mobile-interaction-model.ts';

interface TimelineRulerAndGridProps {
  scale: number;
  scaleWidth: number;
  scaleSplitCount: number;
  startLeft: number;
  scrollLeft: number;
  totalWidth: number;
  gestureOwner: TimelineGestureOwner;
  onClickTimeArea: (time: number) => void;
  onCursorDrag: (time: number) => void;
  setGestureOwner: (owner: TimelineGestureOwner) => void;
  setInputModalityFromPointerType: (pointerType: string | null | undefined) => TimelineInputModality;
  unusedTrackCount?: number;
  onClearUnusedTracks?: () => void;
  /** See `TimeRulerProps.compactLabels`. */
  compactLabels?: boolean;
  renderAllTicks?: boolean;
  gutterAction?: ReactNode;
}

export const buildGridBackground = (
  startLeft: number,
  scaleWidth: number,
  scaleSplitCount: number,
): string => {
  const splitWidth = scaleWidth / Math.max(scaleSplitCount, 1);
  // Vertical grid lines only — horizontal lines come from row borders
  return [
    `repeating-linear-gradient(to right, hsl(var(--border)) 0, hsl(var(--border)) 1px, transparent 1px, transparent ${scaleWidth}px)`,
    `repeating-linear-gradient(to right, hsl(var(--border) / 0.55) 0, hsl(var(--border) / 0.55) 1px, transparent 1px, transparent ${splitWidth}px)`,
  ].join(',');
};

export function TimelineRulerAndGrid({
  scale,
  scaleWidth,
  scaleSplitCount,
  startLeft,
  scrollLeft,
  totalWidth,
  gestureOwner,
  onClickTimeArea,
  onCursorDrag,
  setGestureOwner,
  setInputModalityFromPointerType,
  unusedTrackCount,
  onClearUnusedTracks,
  compactLabels,
  renderAllTicks,
  gutterAction,
}: TimelineRulerAndGridProps) {
  const canClearUnused = (unusedTrackCount ?? 0) > 0 && onClearUnusedTracks;
  return (
    <TimeRuler
      scale={scale}
      scaleWidth={scaleWidth}
      scaleSplitCount={scaleSplitCount}
      startLeft={startLeft}
      scrollLeft={scrollLeft}
      totalWidth={totalWidth}
      gestureOwner={gestureOwner}
      onClickTimeArea={onClickTimeArea}
      onCursorDrag={onCursorDrag}
      setGestureOwner={setGestureOwner}
      setInputModalityFromPointerType={setInputModalityFromPointerType}
      compactLabels={compactLabels}
      renderAllTicks={renderAllTicks}
      gutterActions={gutterAction || canClearUnused ? (
        <>
          {gutterAction}
          {canClearUnused && (
            <button
              type="button"
              className="pointer-events-auto h-full min-w-0 flex-1 truncate border-r border-border bg-card/90 text-[9px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              onClick={onClearUnusedTracks}
            >
              Clear {unusedTrackCount} unused
            </button>
          )}
        </>
      ) : undefined}
    />
  );
}
