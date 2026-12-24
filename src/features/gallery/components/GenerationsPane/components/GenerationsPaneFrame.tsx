import React from 'react';
import { cn } from '@/shared/components/ui/contracts/cn';
import { UI_Z_LAYERS } from '@/shared/lib/uiLayers';

interface GenerationsPaneFrameProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'style'> {
  /** Pane height in px. */
  height: number;
  /** Left inset in px: the Shots pane's width when it is locked. */
  left: number;
  /** Right inset in px: the Tasks pane's width when it is locked. */
  right: number;
  /** The sliding pane's transform class (`translate-y-0` open, `translate-y-full` closed). */
  transformClass: string;
  zIndex?: number;
  /**
   * Hosted as a panel of a workspace that assigns this surface its own box (the
   * video editor shell, Plan 24 `LW-4`). The pane then fills that box: it is not
   * fixed to the viewport, it ignores the global pane height and the
   * locked-side-pane insets, and it draws no z-layer of its own — its box owns
   * both size and stacking. The app shell's floating placement and the first-run
   * tour leave this off and keep their existing geometry.
   */
  hosted?: boolean;
}

/**
 * The Generations pane's outer box: fixed to the bottom edge between the locked side panes — or, hosted, filling the
 * panel box its workspace assigned it — with the pane's own surface, border, shadow and slide transition. Props only,
 * so the first-run tour draws the same frame.
 */
export const GenerationsPaneFrame = React.forwardRef<HTMLDivElement, GenerationsPaneFrameProps>(
  ({ height, left, right, transformClass, zIndex = UI_Z_LAYERS.GENERATIONS_PANE, hosted = false, className, ...rest }, ref) => (
    <div
      {...rest}
      ref={ref}
      style={hosted ? undefined : {
        height: `${height}px`,
        left: `${left}px`,
        right: `${right}px`,
        zIndex,
      }}
      className={cn(
        'bg-zinc-900/95 border-t border-zinc-700 shadow-xl transform transition-[transform,left,right] duration-300 ease-smooth flex flex-col pointer-events-auto',
        hosted ? 'absolute inset-0' : 'fixed bottom-0',
        transformClass,
        className,
      )}
    />
  ),
);
GenerationsPaneFrame.displayName = 'GenerationsPaneFrame';
