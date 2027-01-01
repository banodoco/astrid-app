import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import '@/index.css';
import { followIntoInstalledApp } from '@/app/entryClassification.ts';
import { PublicAstridSite } from '@/pages/Home/PublicAstridSite.tsx';
import { VISION_PATH } from '@/pages/Home/publicAstridLinks';
import { loadPublicRoom, pageAtLocation, rooms } from '@/pages/Home/publicRooms';
import { chapterIds } from '@/pages/Home/journey/journeyMotion';

// Keep the initial layout stable when the intro faces are available. An
// optional hosted face must not hold the entire site on a stalled connection.
async function waitForIntroFonts() {
  let deadline: number | undefined;
  try {
    await Promise.race([
      Promise.allSettled([
        document.fonts.load('60px "Bosch Intro"'),
        document.fonts.load('18px "Inter Intro"'),
        document.fonts.load('13px "Departure Mono Cue"'),
      ]),
      new Promise<void>(resolve => { deadline = window.setTimeout(resolve, 600); }),
    ]);
  } finally {
    window.clearTimeout(deadline);
  }
}

export async function renderPublicEntry(rootElement: HTMLElement): Promise<void> {
  followIntoInstalledApp();
  // A chapter link stays in the URL after free scrolling. On reload it
  // would otherwise win over the hero twice (native anchors and React).
  // Apply this once per document, leaving new deep links and Back alone.
  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (navigation?.type === 'reload' && ['/', '/home', '/home.html', '/index.html'].includes(location.pathname)) {
    if (chapterIds.some((id) => location.hash === '#' + id) || location.hash === '#tour-start') {
      const state = { ...history.state };
      delete state.astridJourneyFrom;
      delete state.astridRequest;
      history.replaceState(state, '', location.pathname + location.search);
    }
    if (!location.hash) {
      history.scrollRestoration = 'manual';
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }
  if (location.pathname !== VISION_PATH && typeof document.fonts?.load === 'function') {
    await waitForIntroFonts();
  }
  // Back/Forward may have changed the initial destination during startup.
  while (!rooms[pageAtLocation()]) await loadPublicRoom(pageAtLocation());
  const root = createRoot(rootElement);
  flushSync(() => root.render(<PublicAstridSite />));
}
