import { isStackedLayout } from './publicAstridLayout';

// Both engines suppress hit testing on captured elements. Even a transparent
// ::view-transition layer leaves the original link unavailable to a thumb.
export function needsLiveControls() {
  // A tablet can report a paired mouse as its primary pointer. The
  // touchscreen must still be able to press a link during the handoff.
  return window.matchMedia('(any-pointer: coarse), (max-width: 1099px)').matches;
}

/** Choose only subjects that are visible at both ends of a room change. */
export function roomTransition(home: { y: number; pinned: boolean; finale: boolean } | null,
  visionY: number, returningHome: boolean) {
  const opening = !home || home.y <= 72;
  const pinned = home?.pinned && !isStackedLayout();
  if (visionY > 72) return returningHome && (opening || pinned) ? 'brand' : 'sheet';
  if (home?.finale) return 'finale';
  if (pinned) return 'pinned';
  return opening ? 'shared' : 'sheet';
}

/** The first frame and completion are separate browser promises. A newer
 * request can cancel the capture before its first frame, even when the
 * update and the eventual cleanup still succeed. Keep other errors visible.
 */
export function finishPublicTransition(
  animation: { ready?: Promise<void>; finished: Promise<void> },
  finish: () => void,
) {
  void animation.ready?.catch((error: unknown) => {
    if (!(error instanceof DOMException && error.name === 'AbortError')) throw error;
  });
  void animation.finished.then(finish, finish);
}
