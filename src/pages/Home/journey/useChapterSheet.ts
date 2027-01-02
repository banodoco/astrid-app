import { useLayoutEffect, useRef, type RefObject } from 'react';
import { isStackedLayout } from '../publicAstridLayout';
import { EXTEND, type Section } from './JourneyContext';

// The opening and the three notes occupy consecutive positions on one strip.
// Vision takes the whole strip with it, leaving the last note in place.
export function useChapterSheet(root: RefObject<HTMLElement | null>, section: Section, animate: boolean) {
  const destination = Math.min(section, EXTEND) - 1;
  const position = useRef(destination);

  useLayoutEffect(() => {
    const page = root.current;
    const from = position.current;
    const distance = destination - from;
    const track = page?.querySelector<HTMLElement>('.j-track');
    const restoring = page?.hasAttribute('data-chapter-deck') && !page.hasAttribute('data-chapter-turn');
    if (!distance || !animate || !track || restoring || !isStackedLayout()) {
      position.current = destination;
      return;
    }

    // WebKit can discard an inherited custom property's keyframes when the
    // opening returns. Write the same position directly to the moving parts,
    // keeping the editor and messenger out of the per-frame style changes.
    const pieces = track.querySelectorAll<HTMLElement>('.j-sheet, .j-note, .j-page-index');
    if (!pieces.length) {
      position.current = destination;
      return;
    }
    const duration = 445 * Math.min(1, Math.sqrt(Math.abs(distance)));
    let last = performance.now();
    let elapsed = 0;
    let frame: number;

    function paint(value: number) {
      position.current = value;
      pieces.forEach(piece => piece.style.setProperty('--j-turn', String(value)));
    }
    function clear() {
      track?.removeAttribute('data-sheet-moving');
      pieces.forEach(piece => piece.style.removeProperty('--j-turn'));
    }
    function advance(now: number) {
      // Restoring the editor can take a full turn on a busy phone. Count
      // at most part of a turn per rendered frame, even after a long stall.
      elapsed += Math.min(90, Math.max(0, now - last));
      last = now;
      if (elapsed >= duration || document.hidden) {
        position.current = destination;
        clear();
        return;
      }
      const t = elapsed / duration;
      paint(from + distance * t * t * (3 - 2 * t));
      frame = requestAnimationFrame(advance);
    }

    track.setAttribute('data-sheet-moving', '');
    paint(from);
    frame = requestAnimationFrame(advance);
    return () => {
      // A reversal continues from the last painted position. Only idle
      // sheets use the ordinary grid, with no residual offset or clipping.
      cancelAnimationFrame(frame);
      clear();
    };
  }, [root, animate, destination]);
}
