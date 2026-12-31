import { createRoot } from 'react-dom/client';
import { followIntoInstalledApp } from '@/app/entryClassification.ts';
import { PublicAstridSite } from '@/pages/Home/PublicAstridSite.tsx';
import { VISION_PATH } from '@/pages/Home/publicAstridLinks';
import { chapterIds } from '@/pages/Home/journey/journeyMotion';
import '@/index.css';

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
  // Decode just the two faces embedded in the home stylesheet before
  // the first layout. The full editor fonts can finish independently.
  if (location.pathname !== VISION_PATH && document.fonts?.load) {
    await Promise.allSettled([
      document.fonts.load('18px "Inter Intro"'),
      document.fonts.load('13px "Departure Mono Cue"'),
    ]);
  }
  createRoot(rootElement).render(<PublicAstridSite />);
}
