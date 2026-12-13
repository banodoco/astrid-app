import { useCallback, useEffect, useRef, type RefObject } from 'react';

// A sought frame whose pictures never report (an image-only frame next to a premounted
// video, a stalled fetch) must not keep a stale picture up: past this, the stage shows.
const MAX_HOLD_MS = 2000;

interface ActiveHold {
  canvas: HTMLCanvasElement;
  targetFrame: number;
  observer: MutationObserver;
  timeout: ReturnType<typeof setTimeout>;
  raf: number | null;
}

const isVisible = (element: Element) => {
  const check = (element as Element & { checkVisibility?: (options?: object) => boolean }).checkVisibility;
  return typeof check === 'function' ? check.call(element, { opacityProperty: true, visibilityProperty: true }) : true;
};

/**
 * Holds the last picture of ONE preview player across a paused seek (banodoco/astrid-dev#1262).
 * A cold or distant seek mounts clips whose decoder canvas is still empty, so the
 * composition's black ground would show until the sought frame decodes. When a paused seek
 * starts, the stage's pictures are copied once into a canvas over the stage; it is removed
 * (and its bitmap freed) as soon as a video presents the sought frame, a picture fails, the
 * frame turns out to have no video, playback starts, a time limit passes, or the player
 * unmounts. Nothing is copied during playback, and each player owns its own hold.
 */
export function usePausedSeekHold(stageRef: RefObject<HTMLElement | null>, holdHostRef: RefObject<HTMLElement | null>) {
  const holdRef = useRef<ActiveHold | null>(null);

  const releaseHold = useCallback(() => {
    const hold = holdRef.current;
    if (!hold) return;
    holdRef.current = null;
    hold.observer.disconnect();
    clearTimeout(hold.timeout);
    if (hold.raf !== null) cancelAnimationFrame(hold.raf);
    hold.canvas.remove();
    hold.canvas.width = 0;
    hold.canvas.height = 0;
  }, []);

  const inspect = useCallback(() => {
    const hold = holdRef.current;
    const stage = stageRef.current;
    if (!hold || !stage) return;
    const markers = [...stage.querySelectorAll('[data-preview-decoded-frame]')];
    const presented = markers.some(marker => marker.getAttribute('data-preview-decoded-frame') === 'true'
      && marker.getAttribute('data-preview-presented-frame') === String(hold.targetFrame));
    const failed = stage.querySelector('[data-media-state="error"]') !== null;
    if (presented || failed || markers.length === 0) releaseHold();
  }, [releaseHold, stageRef]);

  /** Call before Player.seekTo for a paused seek. A seek during a hold keeps the first picture. */
  const holdForPausedSeek = useCallback((targetFrame: number) => {
    const existing = holdRef.current;
    if (existing) {
      existing.targetFrame = targetFrame;
      return;
    }
    const stage = stageRef.current;
    const host = holdHostRef.current;
    if (!stage || !host) return;
    const hostRect = host.getBoundingClientRect();
    if (hostRect.width <= 0 || hostRect.height <= 0) return;
    const canvas = document.createElement('canvas');
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(hostRect.width * scale);
    canvas.height = Math.round(hostRect.height * scale);
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(scale, 0, 0, scale, 0, 0);
    let drew = false;
    // Document order approximates paint order for the stage's stacked clip layers.
    for (const picture of stage.querySelectorAll<HTMLCanvasElement | HTMLImageElement | HTMLVideoElement>('canvas, img, video')) {
      if (picture instanceof HTMLImageElement && !picture.complete) continue;
      if (picture instanceof HTMLVideoElement && picture.readyState < 2) continue;
      if (picture instanceof HTMLCanvasElement && (picture.width === 0 || picture.height === 0)) continue;
      const rect = picture.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || !isVisible(picture)) continue;
      try {
        context.drawImage(picture, rect.left - hostRect.left, rect.top - hostRect.top, rect.width, rect.height);
        drew = true;
      } catch {
        // An undecodable picture is skipped; the rest still hold.
      }
    }
    if (!drew) {
      canvas.width = 0;
      canvas.height = 0;
      return;
    }
    canvas.setAttribute('data-preview-seek-hold', 'true');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
    host.appendChild(canvas);
    const observer = new MutationObserver(inspect);
    observer.observe(stage, { childList: true, subtree: true, attributes: true,
      attributeFilter: ['data-preview-decoded-frame', 'data-preview-presented-frame', 'data-media-state'] });
    const hold: ActiveHold = { canvas, targetFrame, observer, timeout: setTimeout(releaseHold, MAX_HOLD_MS), raf: null };
    holdRef.current = hold;
    // The seek's clips mount on the next commit; check then whether the frame owes a video at all.
    hold.raf = requestAnimationFrame(() => {
      hold.raf = null;
      inspect();
    });
  }, [holdHostRef, inspect, releaseHold, stageRef]);

  useEffect(() => releaseHold, [releaseHold]);

  return { holdForPausedSeek, releaseHold };
}
