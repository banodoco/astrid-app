import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { isStackedLayout } from './publicAstridLayout';
import { createPortal } from 'react-dom';
import { withLocalPreloadRecovery } from '@/shared/runtime/preloadRecovery';
import { loadPublicRoom, pageAtLocation, rooms, type PublicAstridPage } from './publicRooms';
import { VISION_PATH } from './publicAstridLinks';
import { preloadPublicVisionContent } from './publicVisionContent';
import { PUBLIC_ASTRID_SHARE_PAGES } from './publicAstridShare';
import { usePublicAstridEnvironment } from './publicAstridLifecycle';
import { readPublicAstridExperience, usePublicAstridNavigation, writePublicAstridExperience } from './publicAstridNavigation';
import { roomTransition } from './publicAstridTransition';
import type { PublicAstridExperience } from './publicAstridMotion';
import { usePublicAstridSkySession } from './usePublicAstridSkySession';
import { PublicAstridSkyPreview } from './PublicAstridSkyPreview.tsx';
import { parsePublicAstridSkyPreview } from './publicAstridSkyPreviewParam';
import { chapterIds, sectionAt } from './journey/journeyMotion';
import type { Section } from './journey/JourneyContext';
import './PublicAstridSite.css';

function chapterTops() {
  return chapterIds.map(id => (document.getElementById(id)?.getBoundingClientRect().top ?? 0) + window.scrollY);
}

// The URL fragment may be several chapters behind the visitor. Remember the
// visible chapter and its position in the viewport before Home is set aside.
function saveHomeScroll(y: number) {
  const home = document.querySelector<HTMLElement>('.astrid-public-site');
  const section = Number(home?.dataset.journey ?? 1) as Section;
  const pinned = !!home?.hasAttribute('data-brand-pinned');
  const finale = section === 5 && !!home?.querySelector('.j-finale[data-peak]');
  const fromBadge = pinned && document.activeElement?.matches('.astrid-beta');
  const top = section === 1 ? 0 : chapterTops()[section - 2];
  return { y, section, pinned, finale, fromBadge, offset: (y - top) / window.innerHeight };
}

function homeScrollTarget(saved: ReturnType<typeof saveHomeScroll> | null) {
  if (!saved) return 0;
  if (saved.section === 1) return saved.y;
  const tops = chapterTops();
  const top = tops[saved.section - 2];
  const y = top + saved.offset * window.innerHeight;
  // A narrower layout can change the chapter's height and activation line.
  return sectionAt(tops, y, window.innerHeight, isStackedLayout(), saved.section) === saved.section
    ? y : top;
}

/** Both pages share one sky. Keep the editor mounted while reading Vision
 * so returning to any chapter preserves its selection and playback state. */
export function PublicAstridSite() {
  const [page, setPage] = useState<PublicAstridPage>(pageAtLocation);
  const [homeMounted, setHomeMounted] = useState(page === 'home');
  // Detaching even a portal's host unloads an iframe. Keep the hero connected
  // after the first visit, and park its renderer while Home is visible.
  const [visionMounted, setVisionMounted] = useState(page === 'vision');
  const [planetHost, setPlanetHost] = useState<HTMLDivElement | null>(null);
  const [planetObscured, setPlanetObscured] = useState(false);
  const [experience, setExperience] = useState(readPublicAstridExperience);
  const environment = usePublicAstridEnvironment();
  const skySession = usePublicAstridSkySession(undefined, environment);
  const [skyPreview] = useState(() => parsePublicAstridSkyPreview(window.location.search));
  const { run, invalidate } = usePublicAstridNavigation(environment);
  const pageRef = useRef(page);
  const pendingBackRef = useRef(false);
  const lastHistoryChangeRef = useRef(0);
  const homeUrlRef = useRef(page === 'home' ? window.location.href : '/');
  const homeScrollRef = useRef<ReturnType<typeof saveHomeScroll> | null>(null);
  const visionScrollRef = useRef(0);
  const locationRef = useRef(new URL(window.location.href));

  // This room switch owns its scroll targets. Native history restoration
  // must not move the outgoing page before its transition snapshot.
  useLayoutEffect(() => {
    if (!('scrollRestoration' in window.history)) return;
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    return () => {
      if (window.history.scrollRestoration === 'manual') window.history.scrollRestoration = previous;
    };
  }, []);

  const switchRoom = useCallback((next: PublicAstridPage, historyTravel = false) => {
    const nextExperience = next === 'home' ? readPublicAstridExperience() : null;
    const outgoingScroll = window.scrollY;
    const leavingHome = pageRef.current === 'home' && next === 'vision';
    const home = leavingHome ? saveHomeScroll(outgoingScroll) : homeScrollRef.current;
    // A fresh link always opens the manifesto. History traversal returns to
    // the reader's place in Vision, including its condensed header.
    const visionY = next === 'home' ? outgoingScroll : historyTravel ? visionScrollRef.current : 0;
    const presentation = roomTransition(home, visionY, next === 'home');
    const commit = () => {
      const previous = pageRef.current;
      if (leavingHome) homeScrollRef.current = home;
      if (previous !== next) visionScrollRef.current = visionY;
      pageRef.current = next;
      document.title = PUBLIC_ASTRID_SHARE_PAGES[next].title;
      setPage(next);
      if (next === 'vision') setVisionMounted(true);
      if (next === 'home') {
        setHomeMounted(true);
        setExperience(nextExperience!);
      }
      if (previous === next) return;
      // Focus the incoming room after React commits it, without changing its scroll target.
      pendingFocusRef.current = next;
    };
    run(commit, pageRef.current !== next ? next : undefined, presentation);
  }, [run]);
  const navigation = useRef(0);
  useLayoutEffect(() => () => { navigation.current++; }, []);
  const show = useCallback((next: PublicAstridPage, historyTravel = false) => {
    const id = ++navigation.current;
    if (rooms[next]) {
      switchRoom(next, historyTravel);
      return;
    }
    // Keep the outgoing page intact while the other room loads. Back and
    // Forward can supersede an in-flight download in either direction.
    invalidate();
    const current = () => id === navigation.current && next === pageAtLocation();
    void withLocalPreloadRecovery(() => loadPublicRoom(next)).then(() => {
      if (current()) switchRoom(next, historyTravel);
    }, () => {
      // The requested URL is already in history. A fresh document can pick
      // up a redeploy or show the normal cold-start recovery card.
      if (!current()) return;
      if (next === 'home' && location.pathname === '/') {
        // A launcher or returning visitor can have the workspace at /.
        window.location.replace('/home' + location.search + location.hash);
      } else {
        window.location.reload();
      }
    });
  }, [invalidate, switchRoom]);
  const pendingFocusRef = useRef<PublicAstridPage | null>(null);

  // run() flushes React inside the update callback. Settle focus and scroll
  // in the layout phase, before paint and before the incoming snapshot.
  useLayoutEffect(() => {
    document.title = PUBLIC_ASTRID_SHARE_PAGES[page].title;
    if (!environment.visible || pendingFocusRef.current !== page) return;
    pendingFocusRef.current = null;
    // Keep keyboard navigation in the finale after returning from its link.
    // Focusing the root here would send the next Tab back through all four chapters.
    let saved = homeScrollRef.current;
    // Returning one entry restores the actual reading position, which may
    // differ from the URL after a swipe. Skipping back across chapter entries
    // explicitly requests a different anchor, not the last page we left.
    if (page === 'home' && saved && new URL(homeUrlRef.current, location.href).hash !== location.hash) {
      const index = chapterIds.findIndex(id => '#' + id === location.hash);
      if (index >= 0 || !location.hash || location.hash === '#tour-start') {
        saved = { ...saved, section: (index + 2) as Section, y: 0, offset: 0, fromBadge: false };
      }
    }
    const returnLink = saved?.fromBadge && !isStackedLayout() ? '.astrid-beta'
      : saved?.section === 5 ? `#vision a[href="${VISION_PATH}"]` : null;
    const landing = page === 'home' && returnLink ? document.querySelector<HTMLElement>(returnLink) : null;
    const target = landing ?? document.querySelector<HTMLElement>(page === 'vision' ? '.astrid-vision' : '.astrid-public-site');
    target?.focus({ preventScroll: true });
    // The phone tour restores a chapter. Its document has no scroll
    // positions, and reading the sliding room here would measure a frame
    // of its entrance rather than a destination.
    if (page === 'home' && document.querySelector('.astrid-public-site[data-chapter-deck]')) return;
    window.scrollTo({ left: 0, top: page === 'vision' ? visionScrollRef.current : homeScrollTarget(saved), behavior: 'instant' });
  }, [page, environment.visible]);

  useLayoutEffect(() => {
    const onPopState = () => {
      pendingBackRef.current = false;
      lastHistoryChangeRef.current = 0;
      const previous = locationRef.current;
      const next = new URL(window.location.href);
      locationRef.current = next;
      // The journey director handles fragment changes without a room transition.
      if (previous.pathname === next.pathname && previous.search === next.search && previous.hash !== next.hash) return;
      show(pageAtLocation(), true);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [show]);

  const openVision = useCallback(() => {
    if (pageAtLocation() === 'vision' || pendingBackRef.current) return;
    preloadPublicVisionContent();
    homeUrlRef.current = window.location.href;
    window.history.pushState({ astridPage: 'vision' }, '', VISION_PATH);
    locationRef.current = new URL(window.location.href);
    show('vision');
  }, [show]);

  const goHome = useCallback(() => {
    if (pageAtLocation() === 'home' || pendingBackRef.current) return;
    // Opened from home: step back through history, as the browser's Back button would.
    if ((window.history.state as { astridPage?: string } | null)?.astridPage === 'vision') {
      // Invalidate even if the deferred Vision commit has not changed the rendered page yet.
      invalidate();
      pendingBackRef.current = true;
      window.history.back();
      return;
    }
    window.history.pushState(null, '', homeUrlRef.current);
    locationRef.current = new URL(window.location.href);
    show('home');
  }, [invalidate, show]);

  const changeExperience = useCallback((next: PublicAstridExperience) => {
    if (pageAtLocation() !== 'home' || pendingBackRef.current) return;
    const current = readPublicAstridExperience();
    if (current.audience !== next.audience) {
      const now = Date.now();
      writePublicAstridExperience(next, now - lastHistoryChangeRef.current < 350);
      locationRef.current = new URL(window.location.href);
      lastHistoryChangeRef.current = now;
    }
    run(() => setExperience(next));
  }, [run]);

  const PublicAstridShell = rooms.home?.PublicAstridShell;
  const PublicAstridVision = rooms.vision?.PublicAstridVision;
  const PublicAstridPlanet = rooms.vision?.PublicAstridPlanet;
  return (
    <>
      {homeMounted && PublicAstridShell && (
        // Set aside rather than display: none, which would restart the editor's entrance animations when
        // the page comes back (see [data-astrid-page-away] in PublicAstridSite.css). Inert while away.
        <div data-astrid-page-away={page !== 'home' || undefined} aria-hidden={page !== 'home' || undefined} {...(page !== 'home' ? { inert: '' } : {})}>
          <PublicAstridShell
            onOpenVision={openVision}
            lifecycle={page === 'home' ? 'active' : 'retained'}
            environment={environment}
            navigation={{ experience, onExperienceChange: changeExperience }}
            skySession={skySession}
          />
        </div>
      )}
      {visionMounted && PublicAstridVision && <PublicAstridVision onGoHome={goHome} skySession={skySession}
        environment={environment}
        parked={page !== 'vision'} planetHostRef={setPlanetHost} onPlanetObscured={setPlanetObscured} />}
      {planetHost && PublicAstridPlanet && createPortal(
        <PublicAstridPlanet session={skySession} live={!environment.reducedMotion}
          active={page === 'vision' && environment.visible && !planetObscured} />, planetHost,
      )}
      {skyPreview && <PublicAstridSkyPreview session={skySession} request={skyPreview}
        showControls={page === 'home' || skyPreview.hours === null} />}
    </>
  );
}
