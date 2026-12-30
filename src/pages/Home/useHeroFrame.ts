import { useLayoutEffect, type RefObject } from 'react';

// The player can premount the next shot at frame zero. Only the marker
// beside the visible decoder describes the picture we're actually seeing.
function currentPicture(host: HTMLElement) {
  for (const marker of host.querySelectorAll<HTMLElement>('[data-preview-presented-frame]')) {
    const picture = marker.parentElement?.querySelector<HTMLCanvasElement | HTMLVideoElement>('canvas, video');
    if (!picture || picture.checkVisibility?.({ opacityProperty: true }) === false) continue;
    if (picture instanceof HTMLVideoElement && picture.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) continue;
    return { picture, frame: marker.dataset.previewPresentedFrame };
  }
}

// A hidden iOS video can discard its backing surface. Take one copy when
// leaving after playback, never per frame. The opening shot needs no copy.
function holdPicture(host: HTMLElement) {
  const shown = currentPicture(host);
  if (!shown) return false;
  const { picture, frame } = shown;
  const video = picture instanceof HTMLVideoElement;
  const width = video ? picture.videoWidth : picture.width;
  const height = video ? picture.videoHeight : picture.height;
  if (!width || !height) return false;
  const hold = document.createElement('canvas');
  hold.width = Math.min(960, width);
  hold.height = Math.round(height * hold.width / width);
  const context = hold.getContext('2d');
  if (!context) return false;
  try {
    context.drawImage(picture, 0, 0, hold.width, hold.height);
  } catch {
    // The decoder was detached during a seek. Keep the bundled poster.
    return false;
  }
  hold.className = 'astrid-frame-hold';
  hold.setAttribute('aria-hidden', 'true');
  hold.dataset.frame = frame;
  host.append(hold);
  return true;
}

export function useHeroFrame(container: RefObject<HTMLDivElement>, atHero: boolean, mounted: boolean) {
  useLayoutEffect(() => {
    const host = container.current;
    if (!host || !mounted) return;
    const hold = host.querySelector<HTMLCanvasElement>(':scope > .astrid-frame-hold');
    if (!atHero) {
      if (!hold && host.hasAttribute('data-astrid-advanced') && !holdPicture(host)) {
        host.removeAttribute('data-astrid-advanced');
      }
      return;
    }

    // Pausing can finish one more decode offscreen. Its marker predates
    // the return and says nothing about the restored backing surface.
    // Only a presentation after re-entry should retire a captured still.
    const onReturn = hold ? currentPicture(host)?.frame ?? hold.dataset.frame : '0';
    let paint = 0;
    let release: Animation | undefined;
    const inspect = () => {
      const shown = currentPicture(host);
      if (!shown || shown.frame === onReturn) return;
      observer.disconnect();
      paint = requestAnimationFrame(() => {
        host.setAttribute('data-astrid-advanced', '');
        if (!hold) return;
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) hold.remove();
        else {
          release = hold.animate({ opacity: [1, 0] }, 110);
          release.onfinish = () => hold.remove();
        }
      });
    };
    const observer = new MutationObserver(inspect);
    observer.observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-preview-presented-frame'] });
    if (!hold) inspect();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(paint);
      // Another departure can interrupt the blend. Capture the new frame
      // instead of letting the old animation uncover an offscreen player.
      if (release) {
        release.cancel();
        hold?.remove();
      }
    };
  }, [container, atHero, mounted]);
}
