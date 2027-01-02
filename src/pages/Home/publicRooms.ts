import { startVisionResponse } from './publicVisionRequest';
import { VISION_PATH } from './publicAstridLinks';
import { conservePublicData } from './publicAstridNetwork';
import { MOBILE_PLANET_QUERY } from './planet/planetLayout';

export type PublicAstridPage = 'home' | 'vision';

export function pageAtLocation(): PublicAstridPage {
  return window.location.pathname === VISION_PATH ? 'vision' : 'home';
}

// Keep each room synchronous once loaded. A room transition takes its
// incoming snapshot immediately after React commits, including focus and
// scroll restoration. It must never capture a Suspense placeholder.
export const rooms: {
  home?: typeof import('./PublicAstridShell');
  vision?: typeof import('./PublicAstridVision');
} = {};

const pending: Partial<Record<PublicAstridPage, Promise<void>>> = {};

export function loadPublicRoom(page: PublicAstridPage) {
  return pending[page] ??= (async () => {
    if (page === 'home') rooms.home = await import('./PublicAstridShell');
    else rooms.vision = await import('./PublicAstridVision');
    if (!rooms[page]) throw new Error('Public page unavailable');
  })();
}

// Start the above-the-fold payload alongside its room. Don't evaluate the
// editor or WebGL here. The mounted surface still owns setup and recovery.
export function preloadVisibleContent() {
  if (document.hidden || !navigator.onLine || conservePublicData()) return;
  const link = document.createElement('link');
  link.crossOrigin = 'anonymous';
  if (pageAtLocation() === 'home') {
    const file = document.querySelector<HTMLMetaElement>('meta[name="astrid-editor"]')?.content.split(' ')[0];
    if (!file || !/^\/assets\/preview-editor-[a-f0-9]{16}\.js$/.test(file)) return;
    link.fetchPriority = 'low';
    link.rel = 'modulepreload';
    link.as = 'script';
    link.href = file;
    document.head.append(link);
    return;
  }
  startVisionResponse();
  if (location.hash || typeof WebGL2RenderingContext === 'undefined'
    || typeof DecompressionStream !== 'function' || !window.matchMedia?.(MOBILE_PLANET_QUERY).matches) return;
  try {
    // Older implementations expose the constructor without gzip support.
    new DecompressionStream('gzip');
  } catch { return; }
  link.rel = 'preload';
  link.as = 'fetch';
  link.href = new URL('./planet/mobile-planet-packed.bin', import.meta.url).href;
  document.head.append(link);
}
