import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { preloadPlanet, PublicAstridPlanet } from './planet/PublicAstridPlanet';
import { PublicAstridShell } from './PublicAstridShell.tsx';
import { PublicAstridVision } from './PublicAstridVision.tsx';
import { VISION_PATH } from './publicAstridLinks';
import { PUBLIC_ASTRID_SHARE_PAGES } from './publicAstridShare';
import { usePublicAstridEnvironment } from './publicAstridLifecycle';
import { readPublicAstridExperience, usePublicAstridNavigation, writePublicAstridExperience } from './publicAstridNavigation';
import type { PublicAstridExperience } from './publicAstridMotion';
import { usePublicAstridSkySession } from './usePublicAstridSkySession';
import { PublicAstridSkyPreview } from './PublicAstridSkyPreview.tsx';
import { parsePublicAstridSkyPreview } from './publicAstridSkyPreviewParam';
import './PublicAstridSite.css';

type PublicAstridPage = 'home' | 'vision';

// CSS owns which layouts fit one screen. Never carry a toolbar/overscroll
// offset into those layouts, including after an orientation change in Vision.
// Larger or short stacked layouts still restore their meaningful Home scroll.
function homeScrollTarget(saved: number): number {
  const home = document.querySelector<HTMLElement>('.astrid-public-site');
  return home && getComputedStyle(home).getPropertyValue('--astrid-home-single-screen').trim() === '1'
    ? 0 : saved;
}

function pageAtLocation(): PublicAstridPage {
  return window.location.pathname === VISION_PATH ? 'vision' : 'home';
}

/**
 * Capture Home and Vision as complete scenes so the sky, planet and header
 * keep their stacking order throughout navigation in either direction.
 * Home stays mounted while Vision is open, so coming back keeps App/Agent, the editor and the scroll
 * position exactly as they were.
 */
export function PublicAstridSite() {
  const [page, setPage] = useState<PublicAstridPage>(pageAtLocation);
  const [homeMounted, setHomeMounted] = useState(page === 'home');
  // Keep the WebGL surface and its last presented frame with the visit.
  // Only Vision's hero borrows it. Home never mounts a second page or scene.
  const [planetHost] = useState(() => {
    const host = document.createElement('div');
    host.style.display = 'contents';
    return host;
  });
  const [visionMounted, setVisionMounted] = useState(page === 'vision');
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
  const homeScrollRef = useRef(0);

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

  const show = useCallback((next: PublicAstridPage) => {
    const nextExperience = next === 'home' ? readPublicAstridExperience() : null;
    const outgoingScroll = window.scrollY;
    const incomingScroll = next === 'vision' ? 0 : homeScrollTarget(homeScrollRef.current);
    // A scrolled Vision header is still a visible brand anchor. On desktop,
    // glide that mink home while the off-screen document content crossfades.
    // Do not restore off-screen hero/label morphs or change scroll ownership.
    const scrolled = outgoingScroll > 72 || incomingScroll > 72;
    const presentation = scrolled && next === 'home' && incomingScroll <= 72 && !environment.phone ? 'brand' : 'crossfade';
    const commit = () => {
      const previous = pageRef.current;
      if (previous === 'home' && next === 'vision') homeScrollRef.current = homeScrollTarget(outgoingScroll);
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
  }, [run, environment.phone]);
  const pendingFocusRef = useRef<PublicAstridPage | null>(null);

  // run() flushes React inside the update callback. Settle focus and scroll
  // in the layout phase, before paint and before the incoming snapshot.
  useLayoutEffect(() => {
    document.title = PUBLIC_ASTRID_SHARE_PAGES[page].title;
    if (!environment.visible || pendingFocusRef.current !== page) return;
    pendingFocusRef.current = null;
    const target = document.querySelector<HTMLElement>(page === 'vision' ? '.astrid-vision' : '.astrid-public-site');
    target?.focus({ preventScroll: true });
    window.scrollTo({ left: 0, top: page === 'vision' ? 0 : homeScrollTarget(homeScrollRef.current), behavior: 'instant' });
  }, [page, environment.visible]);

  useEffect(() => {
    const onPopState = () => {
      pendingBackRef.current = false;
      lastHistoryChangeRef.current = 0;
      show(pageAtLocation());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [show]);

  const prepareVision = (event: React.SyntheticEvent) => {
    if (visionMounted || !environment.visible || environment.reducedMotion) return;
    if (event.target instanceof Element && event.target.closest('a.astrid-beta')) preloadPlanet(skySession);
  };

  const openVision = useCallback(() => {
    if (pageAtLocation() === 'vision' || pendingBackRef.current) return;
    homeUrlRef.current = window.location.href;
    window.history.pushState({ astridPage: 'vision' }, '', VISION_PATH);
    show('vision');
  }, [show]);

  const goHome = useCallback(() => {
    if (pendingBackRef.current) return;
    // Opened from home: step back through history, as the browser's Back button would.
    if ((window.history.state as { astridPage?: string } | null)?.astridPage === 'vision') {
      // Invalidate even if the deferred Vision commit has not changed the rendered page yet.
      invalidate();
      pendingBackRef.current = true;
      window.history.back();
      return;
    }
    window.history.pushState(null, '', homeUrlRef.current);
    show('home');
  }, [invalidate, show]);

  const changeExperience = useCallback((next: PublicAstridExperience) => {
    if (pageAtLocation() !== 'home' || pendingBackRef.current) return;
    const current = readPublicAstridExperience();
    if (current.audience !== next.audience) {
      const now = Date.now();
      writePublicAstridExperience(next, now - lastHistoryChangeRef.current < 350);
      lastHistoryChangeRef.current = now;
    }
    run(() => setExperience(next));
  }, [run]);

  return (
    <>
      {homeMounted && (
        // Set aside rather than display: none, which would restart the editor's entrance animations when
        // the page comes back (see [data-astrid-page-away] in PublicAstridSite.css). Inert while away.
        <div onPointerOver={prepareVision} onFocus={prepareVision} onPointerDown={prepareVision}
          data-astrid-page-away={page !== 'home' || undefined} aria-hidden={page !== 'home' || undefined} {...(page !== 'home' ? { inert: '' } : {})}>
          <PublicAstridShell
            onOpenVision={openVision}
            lifecycle={page === 'home' ? 'active' : 'retained'}
            environment={environment}
            navigation={{ experience, onExperienceChange: changeExperience }}
            skySession={skySession}
          />
        </div>
      )}
      {page === 'vision' && <PublicAstridVision onGoHome={goHome} environment={environment} skySession={skySession}
        planetHost={planetHost} onPlanetObscured={setPlanetObscured} />}
      {visionMounted && createPortal(
        <PublicAstridPlanet session={skySession} live={!environment.reducedMotion}
          active={page === 'vision' && environment.visible && !planetObscured} />, planetHost,
      )}
      {skyPreview && <PublicAstridSkyPreview session={skySession} request={skyPreview} />}
    </>
  );
}
