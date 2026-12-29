/** Keep the same chapter sheet through tablet rotation. Mirrors the layout
 * media queries in the shell and journey styles. */
export const STACKED_QUERY = '(width < 1400px) and ((width < 1100px) or (pointer: coarse))';

let coarse: MediaQueryList | undefined;

// The director also measures the previous width when restoring a chapter.
// Reuse the live pointer query instead of allocating one per scroll frame.
export function isStackedLayout(width = window.innerWidth) {
  if (width < 1100) return true;
  if (width >= 1400) return false;
  coarse ??= window.matchMedia?.('(pointer: coarse)');
  return coarse?.matches ?? false;
}
