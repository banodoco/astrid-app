import type { MouseEvent as ReactMouseEvent } from 'react';

export const GITHUB_URL = 'https://github.com/banodoco/astrid-dev';
export const DISCORD_URL = 'https://discord.gg/D5K2c6kfhy';
export const X_URL = 'https://x.com/astrid_ivi';

/** Vision & Issues, shown in place over the home page (see PublicAstridSite.tsx). */
export const VISION_PATH = '/vision';

// Both the link and the scroll controller must agree on when a tap
// becomes a drag, even if the pressed link moves out from under a finger.
type Finger = Pick<Touch, 'identifier' | 'clientX' | 'clientY'>;

export function tapOrigin(finger: Finger) {
  return { id: finger.identifier, x: finger.clientX, y: finger.clientY };
}

export function withinTap(start: ReturnType<typeof tapOrigin> | undefined, finger: Finger | undefined, radius = 10) {
  return !!start && !!finger && finger.identifier === start.id
    && Math.hypot(finger.clientX - start.x, finger.clientY - start.y) <= radius;
}

/** Follows a link in place for a plain click; modified clicks (new tab, new window) keep the browser's own handling. */
export function followInPage(event: ReactMouseEvent<HTMLAnchorElement>, go?: () => void) {
  if (!go || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  go();
}
