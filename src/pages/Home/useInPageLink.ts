import { useRef, type AnchorHTMLAttributes, type Touch } from 'react';
import { followInPage } from './publicAstridLinks';

type Activate = (keyboard: boolean) => void;

function modified(event: { metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }) {
  return event.metaKey || event.ctrlKey || event.altKey || event.shiftKey;
}

/**
 * A moving link can lose its click to a different target. Commit the
 * destination at contact, even if the chapter or header changes under it.
 * Swipes, context menus and modified activations stay with the browser.
 */
export function useInPageLink(activate?: Activate): AnchorHTMLAttributes<HTMLAnchorElement> {
  const press = useRef<{
    id: number;
    x: number;
    y: number;
    go: Activate;
    moved?: boolean;
  }>();
  const release = useRef<{ time: number; go?: Activate }>();

  function withinTap(finger: Touch | undefined, radius: number) {
    const start = press.current;
    return (
      start &&
      finger &&
      finger.identifier === start.id &&
      Math.hypot(finger.clientX - start.x, finger.clientY - start.y) <= radius
    );
  }

  function reset() {
    press.current = undefined;
    release.current = undefined;
  }

  if (!activate) return {};
  return {
    onPointerDown: reset,
    onPointerCancel: reset,
    onContextMenu: reset,
    onTouchCancel: reset,
    onTouchStart(event) {
      reset();
      if (event.defaultPrevented || modified(event) || event.touches.length !== 1) return;
      const { identifier: id, clientX: x, clientY: y } = event.touches[0];
      press.current = { id, x, y, go: activate };
    },
    onTouchMove(event) {
      if (event.touches.length !== 1) reset();
      else if (press.current && !withinTap(event.touches[0], 10)) press.current.moved = true;
    },
    onTouchEnd(event) {
      const start = press.current;
      // The browser can report up to 15px of drift at release without
      // a touchmove. If the toolbar shifted the link, no click follows.
      // Keep the tighter limit for an observed drag and honor pointercancel.
      const tap = !start?.moved && withinTap(event.changedTouches[0], 15);
      reset();
      if (!start || event.touches.length || event.defaultPrevented || modified(event)) return;
      // A small drift inside the link can still earn a native click.
      // Remember the pressed destination for that click only.
      release.current = {
        time: event.timeStamp,
        go: tap ? undefined : start.go,
      };
      if (!tap) return;
      if (event.cancelable) event.preventDefault();
      start.go(false);
    },
    onClick(event) {
      const last = release.current;
      reset();
      followInPage(event, () => {
        if (!event.detail) activate(true);
        // Non-cancelable releases can emit a duplicate click. Limit this
        // guard to this link and this gesture, never the next activation.
        else if (last && event.timeStamp - last.time < 700) last.go?.(false);
        else activate(false);
      });
    },
  };
}
