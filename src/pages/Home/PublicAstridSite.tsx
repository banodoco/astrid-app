import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PublicAstridPlanet } from './planet/PublicAstridPlanet';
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
import { chapterIds, sectionAt } from './journey/journeyMotion';
import type { Section } from './journey/JourneyContext';
import './PublicAstridSite.css';

type PublicAstridPage = 'home' | 'vision';

function chapterTops() {
  return chapterIds.map(id => (document.getElementById(id)?.getBoundingClientRect().top ?? 0) + window.scrollY);
}

// The URL fragment may be several chapters behind the visitor. Remember the
// visible chapter and its position in the viewport before Home is set aside.
function saveHomeScroll(y: number) {
  const section = Number(document.querySelector<HTMLElement>('.astrid-public-site')?.dataset.journey ?? 1) as Section;
  const top = section === 1 ? 0 : chapterTops()[section - 2];
  return { y, section, offset: (y - top) / window.innerHeight };
}

function homeScrollTarget(saved: ReturnType<typeof saveHomeScroll> | null) {
  if (!saved) return 0;
  if (saved.section === 1) return saved.y;
  const tops = chapterTops();
  const top = tops[saved.section - 2];
  const y = top + saved.offset * window.innerHeight;
  // A narrower layout can change the chapter's height and activation line.
  return sectionAt(tops, y, window.innerHeight, window.innerWidth < 1100, saved.section) === saved.section
    ? y : top;
}

function pageAtLocation(): PublicAstridPage {
  return window.location.pathname === VISION_PATH ? 'vision' : 'home';
}

/**
 * Home and Vision & Issues are two rooms of one page rather than two page loads, so moving between them is
 * a single View Transition: the brand glides between the hero and Vision's header, the BETA stamp opens
 * out into Vision's "Vision & Issues" label (and folds back into the stamp on the way home), and the rest
 * crossfades with the home page receding behind Vision. The sky is the same on both, so it holds still.
 * Home stays mounted while Vision is open, so coming back keeps App/Agent, the editor and the scroll
 * position exactly as they were.
 */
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

  const show = useCallback((next: PublicAstridPage) => {
    const nextExperience = next === 'home' ? readPublicAstridExperience() : null;
    const outgoingScroll = window.scrollY;
    const incomingScroll = next === 'vision' ? 0 : homeScrollRef.current?.y ?? 0;
    // A scrolled Vision header is still a visible brand anchor. On desktop,
    // glide that mink home while the off-screen document content crossfades.
    // Do not restore off-screen hero/label morphs or change scroll ownership.
    const scrolled = outgoingScroll > 72 || incomingScroll > 72;
    const presentation = !scrolled ? 'shared'
      : next === 'home' && incomingScroll <= 72 && !environment.phone ? 'brand' : 'crossfade';
    const commit = () => {
      const previous = pageRef.current;
      if (previous === 'home' && next === 'vision') homeScrollRef.current = saveHomeScroll(outgoingScroll);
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
    // Keep keyboard navigation in the finale after returning from its link.
    // Focusing the root here would send the next Tab back through all four chapters.
    const landing = page === 'home' && homeScrollRef.current?.section === 5
      ? document.querySelector<HTMLElement>('#vision a')
      : null;
    const target = landing ?? document.querySelector<HTMLElement>(page === 'vision' ? '.astrid-vision' : '.astrid-public-site');
    target?.focus({ preventScroll: true });
    window.scrollTo({ left: 0, top: page === 'vision' ? 0 : homeScrollTarget(homeScrollRef.current), behavior: 'instant' });
  }, [page, environment.visible]);

  useEffect(() => {
    const onPopState = () => {
      pendingBackRef.current = false;
      lastHistoryChangeRef.current = 0;
      const previous = locationRef.current;
      const next = new URL(window.location.href);
      locationRef.current = next;
      // The journey director handles fragment changes without a room transition.
      if (previous.pathname === next.pathname && previous.search === next.search && previous.hash !== next.hash) return;
      show(pageAtLocation());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [show]);

  const openVision = useCallback(() => {
    if (pageAtLocation() === 'vision' || pendingBackRef.current) return;
    homeUrlRef.current = window.location.href;
    window.history.pushState({ astridPage: 'vision' }, '', VISION_PATH);
    locationRef.current = new URL(window.location.href);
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

  return (
    <>
      {homeMounted && (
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
      {visionMounted && <PublicAstridVision onGoHome={goHome} skySession={skySession}
        environment={environment}
        parked={page !== 'vision'} planetHostRef={setPlanetHost} onPlanetObscured={setPlanetObscured} />}
      {planetHost && createPortal(
        <PublicAstridPlanet session={skySession} live={!environment.reducedMotion}
          active={page === 'vision' && environment.visible && !planetObscured} />, planetHost,
      )}
      {skyPreview && <PublicAstridSkyPreview session={skySession} request={skyPreview} />}
    </>
  );
}
