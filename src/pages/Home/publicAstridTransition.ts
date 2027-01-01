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

// A touch device must keep real controls live throughout navigation.
// Move only the incoming artwork. The planet's transparent 1800 × 1600
// frame includes the balloon above the land (see PublicAstridPlanet.css).
function worldBox(planet: boolean) {
  const subject = document.querySelector<HTMLElement>(planet ? '.planet-stage' : '.astrid-sky-disc');
  const box = subject?.getBoundingClientRect();
  if (!subject || !box?.width || !box.height) return;
  const cx = planet ? (353 + 1468) / 2 / 1800 : 0.5;
  const cy = planet ? (426 + 1397) / 2 / 1600 : 0.5;
  return {
    subject,
    x: box.left + box.width * cx,
    y: box.top + box.height * cy,
    size: box.width * (planet ? (1468 - 353) / 1800 : 1),
    origin: `${cx * 100}% ${cy * 100}%`,
  };
}

export function prepareLiveWorld(entering: boolean) {
  const from = worldBox(!entering);
  return () => {
    const to = worldBox(entering);
    if (!from || !to?.subject.animate) return;
    const move = `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.size / to.size})`;
    // Add to the live sky's subtle parallax, preserving its final pixel.
    return to.subject.animate([
      { transformOrigin: to.origin, transform: move, opacity: 0.45 },
      { transformOrigin: to.origin, transform: 'none', opacity: 1 },
    ], { duration: 620, easing: 'cubic-bezier(.36,.03,.2,1)' });
  };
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
