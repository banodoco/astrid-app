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

// Remotion premounts upcoming clips hidden (display: none, or opacity 0) and frozen at their first frame; their
// pictures and decoded-frame markers say nothing about the frame on screen.
const isShown = (element: Element, stage: Element) => {
  const check = (element as Element & { checkVisibility?: (options?: object) => boolean }).checkVisibility;
  if (typeof check === 'function') return check.call(element, { opacityProperty: true, visibilityProperty: true });
  for (let node: Element | null = element; node && node !== stage; node = node.parentElement) {
    if (node instanceof HTMLElement && node.hidden) return false;
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
  }
  return true;
};

// A marker span is itself `hidden`; its clip's visibility is its parent's.
const isMarkerShown = (marker: Element, stage: Element) => {
  const parent = marker.parentElement;
  return !parent || parent === stage || isShown(parent, stage);
};

type Picture = HTMLCanvasElement | HTMLImageElement | HTMLVideoElement;

const intrinsicSize = (picture: Picture) => (
  picture instanceof HTMLImageElement ? { width: picture.naturalWidth, height: picture.naturalHeight }
    : picture instanceof HTMLVideoElement ? { width: picture.videoWidth, height: picture.videoHeight }
      : { width: picture.width, height: picture.height }
);

// Draws a picture where it shows inside its element box, honouring object-fit (clips use contain).
const drawFitted = (context: CanvasRenderingContext2D, picture: Picture, box: { x: number; y: number; width: number; height: number }) => {
  const fit = window.getComputedStyle(picture).objectFit;
  const source = intrinsicSize(picture);
  if ((fit !== 'contain' && fit !== 'cover' && fit !== 'scale-down') || source.width <= 0 || source.height <= 0) {
    context.drawImage(picture, box.x, box.y, box.width, box.height);
    return;
  }
  const containScale = Math.min(box.width / source.width, box.height / source.height);
  const scale = fit === 'cover' ? Math.max(box.width / source.width, box.height / source.height)
    : fit === 'scale-down' ? Math.min(1, containScale) : containScale;
  const width = source.width * scale;
  const height = source.height * scale;
  if (fit !== 'cover') {
    context.drawImage(picture, box.x + (box.width - width) / 2, box.y + (box.height - height) / 2, width, height);
    return;
  }
  const cropWidth = box.width / scale;
  const cropHeight = box.height / scale;
  context.drawImage(picture, (source.width - cropWidth) / 2, (source.height - cropHeight) / 2, cropWidth, cropHeight,
    box.x, box.y, box.width, box.height);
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
    const markers = [...stage.querySelectorAll('[data-preview-decoded-frame]')].filter(marker => isMarkerShown(marker, stage));
    const presented = markers.some(marker => marker.getAttribute('data-preview-decoded-frame') === 'true'
      && marker.getAttribute('data-preview-presented-frame') === String(hold.targetFrame));
    const failed = [...stage.querySelectorAll('[data-media-state="error"]')].some(element => isShown(element, stage));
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
    for (const picture of stage.querySelectorAll<Picture>('canvas, img, video')) {
      if (picture instanceof HTMLImageElement && !picture.complete) continue;
      if (picture instanceof HTMLVideoElement && picture.readyState < 2) continue;
      if (picture instanceof HTMLCanvasElement && (picture.width === 0 || picture.height === 0)) continue;
      const rect = picture.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || !isShown(picture, stage)) continue;
      try {
        drawFitted(context, picture, { x: rect.left - hostRect.left, y: rect.top - hostRect.top, width: rect.width, height: rect.height });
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
