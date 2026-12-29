import { useCallback, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { finishPublicTransition, type roomTransition } from './publicAstridTransition';
import type { PublicAstridEnvironment } from './publicAstridLifecycle';
import type { PublicAstridExperience } from './publicAstridMotion';

export function readPublicAstridExperience(): PublicAstridExperience {
  // App is the public landing experience; explicit Agent links survive reloads.
  return { audience: new URLSearchParams(window.location.search).get('experience') === 'agent' ? 'agent' : 'app' };
}

export function writePublicAstridExperience(next: PublicAstridExperience, replace: boolean) {
  const url = new URL(window.location.href);
  if (next.audience === 'agent') url.searchParams.set('experience', 'agent');
  else url.searchParams.delete('experience');
  url.searchParams.delete('view');
  const entry = window.history.state && typeof window.history.state === 'object' ? window.history.state : {};
  window.history[replace ? 'replaceState' : 'pushState']({ ...entry, astridExperience: next }, '', url);
}

interface PublicViewTransition {
  ready?: Promise<void>;
  finished: Promise<void>;
  skipTransition?: () => void;
}
type TransitionDocument = Document & { startViewTransition?: (update: () => void) => PublicViewTransition };

/** The badge has no counterpart in the scrolled header. Map its destination
 * offset through the wordmark's captured box so both travel as one lockup,
 * without inserting a duplicate badge or changing either page's layout. */
function prepareBrandBeta(origin: DOMRect, minkOrigin: DOMRect) {
  const home = document.querySelector('.astrid-public-site[data-astrid-lifecycle="active"]');
  const pinned = home?.hasAttribute('data-brand-pinned') && window.innerWidth >= 1100;
  const word = home?.querySelector(pinned ? '.j-home-word' : '.astrid-brand-name')?.getBoundingClientRect();
  const beta = home?.querySelector('.astrid-beta')?.getBoundingClientRect();
  const mink = home?.querySelector<HTMLElement>(pinned ? '.j-home-brand img' : '.astrid-brand-mink:not(.astrid-brand-mink-glint)');
  const minkBox = mink?.getBoundingClientRect();
  const minkStyle = mink ? getComputedStyle(mink) : null;
  const minkWidth = Number.parseFloat(minkStyle?.width ?? '');
  const minkHeight = Number.parseFloat(minkStyle?.height ?? '');
  if (!word || !beta || !minkBox || !origin.width || !origin.height || !word.width || !word.height ||
      !beta.width || !beta.height || !minkOrigin.width || !minkOrigin.height ||
      !Number.isFinite(minkWidth) || minkWidth <= 0 || !Number.isFinite(minkHeight) || minkHeight <= 0) return;
  const sx = origin.width / word.width;
  const sy = origin.height / word.height;
  const x = origin.x + (beta.x - word.x) * sx;
  const y = origin.y + (beta.y - word.y) * sy;
  const root = document.documentElement;
  root.style.setProperty('--astrid-brand-beta-from', `translate(${x}px, ${y}px) scale(${sx}, ${sy})`);
  root.style.setProperty('--astrid-brand-beta-to', `translate(${beta.x}px, ${beta.y}px) scale(1, 1)`);
  // Use the same authored geometry path for both captures. Mixing a
  // size-changing morph with a transform-only badge can drift between frames.
  root.style.setProperty('--astrid-brand-word-from', `translate(${origin.x}px, ${origin.y}px) scale(${sx}, ${sy})`);
  root.style.setProperty('--astrid-brand-word-to', `translate(${word.x}px, ${word.y}px) scale(1, 1)`);
  root.style.setProperty('--astrid-brand-word-to-width', `${word.width}px`);
  root.style.setProperty('--astrid-brand-word-to-height', `${word.height}px`);
  // The mink's native group morph can advance on a different WebKit clock.
  // Keep its capture at the destination's untransformed size and map its
  // visible bounds with the same transform-only mechanism as the text.
  root.style.setProperty('--astrid-brand-mink-from', `translate(${minkOrigin.x}px, ${minkOrigin.y}px) scale(${minkOrigin.width / minkWidth}, ${minkOrigin.height / minkHeight})`);
  root.style.setProperty('--astrid-brand-mink-to', `translate(${minkBox.x}px, ${minkBox.y}px) scale(${minkBox.width / minkWidth}, ${minkBox.height / minkHeight})`);
  root.style.setProperty('--astrid-brand-mink-width', `${minkWidth}px`);
  root.style.setProperty('--astrid-brand-mink-height', `${minkHeight}px`);
  root.dataset.astridBrandBetaFollow = '';
}

/** Longest page animation is `astrid-page-rise`/`-return`: a 280ms delay plus a 640ms run. */
const PUBLIC_PAGE_TRANSITION_BOUND_MS = 2000;

/** Page and audience callbacks share this owner at Site; standalone Home has its own adapter. */
export function usePublicAstridNavigation(environment: PublicAstridEnvironment) {
  const environmentRef = useRef(environment);
  environmentRef.current = environment;
  const operationRef = useRef(0);
  const mountedRef = useRef(true);
  const pendingRef = useRef<{ id: number; commit: () => void; transition?: PublicViewTransition; committed: boolean } | null>(null);
  const markerOwnerRef = useRef<number | null>(null);

  const clearMarker = useCallback((id: number) => {
    if (markerOwnerRef.current !== id) return;
    markerOwnerRef.current = null;
    delete document.documentElement.dataset.astridPageTransition;
    delete document.documentElement.dataset.astridPageTransitionStyle;
    delete document.documentElement.dataset.astridBrandBetaFollow;
    document.documentElement.style.removeProperty('--astrid-brand-beta-from');
    document.documentElement.style.removeProperty('--astrid-brand-beta-to');
    for (const property of ['from', 'to', 'to-width', 'to-height']) {
      document.documentElement.style.removeProperty(`--astrid-brand-word-${property}`);
    }
    for (const property of ['from', 'to', 'width', 'height']) {
      document.documentElement.style.removeProperty(`--astrid-brand-mink-${property}`);
    }
  }, []);

  const invalidate = useCallback(() => {
    operationRef.current += 1;
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending) {
      clearMarker(pending.id);
      pending.transition?.skipTransition?.();
    }
  }, [clearMarker]);

  const run = useCallback((commit: () => void, page?: 'home' | 'vision', presentation: ReturnType<typeof roomTransition> = 'shared') => {
    invalidate();
    const id = operationRef.current;
    let wordmarkOrigin: DOMRect | null = null;
    let minkOrigin: DOMRect | null = null;
    const pending = { id, commit, committed: false, transition: undefined as PublicViewTransition | undefined };
    pendingRef.current = pending;
    const apply = () => {
      if (!mountedRef.current || operationRef.current !== id || pending.committed) return;
      pending.committed = true;
      flushSync(commit);
      if (markerOwnerRef.current === id && wordmarkOrigin && minkOrigin) prepareBrandBeta(wordmarkOrigin, minkOrigin);
    };
    const doc = document as TransitionDocument;
    const inputs = environmentRef.current;
    // The sky already supplies the same palette to App and Agent. A
    // document capture for this switch freezes the controls until it
    // ends. Keep the two views of the editor live, including on desktop.
    if (!page || !inputs.visible || inputs.reducedMotion || !doc.startViewTransition) {
      apply();
      pendingRef.current = null;
      return;
    }
    markerOwnerRef.current = id;
    document.documentElement.dataset.astridPageTransition = page;
    document.documentElement.dataset.astridPageTransitionStyle = presentation;
    if (page === 'home' && presentation === 'brand' && !inputs.phone) {
      // The marker gives the hidden wordmark its nonzero capture box.
      wordmarkOrigin = document.querySelector('.astrid-vision-brand-name')?.getBoundingClientRect() ?? null;
      minkOrigin = document.querySelector('.astrid-vision-brand img')?.getBoundingClientRect() ?? null;
    }
    // The full-document snapshot retargets presses to <html> even when the
    // chapter bar is visible. WebKit sends no click there. Accept a single
    // press and release on the same arrow, leaving drags to the browser.
    let press: Touch | undefined;
    const pressChapter = (event: TouchEvent) => {
      press = event.touches.length === 1 && event.target === document.documentElement ? event.touches[0] : undefined;
    };
    const activateChapter = (event: TouchEvent) => {
      const end = event.changedTouches[0];
      const start = press;
      press = undefined;
      if (!start || !end || event.touches.length || event.defaultPrevented || !pending.committed ||
          pendingRef.current !== pending || start.identifier !== end.identifier ||
          Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) > 10) return;
      for (const link of document.querySelectorAll<HTMLAnchorElement>('.j-page-links a[href]')) {
        const box = link.getBoundingClientRect();
        const inside = ({ clientX: x, clientY: y }: Touch) => x >= box.left && x < box.right && y >= box.top && y < box.bottom;
        if (!inside(start) || !inside(end)) continue;
        // Skipping the snapshot can retarget a later click to the live bar.
        event.preventDefault();
        pending.transition?.skipTransition?.();
        link.click();
        break;
      }
    };
    const finish = () => {
      document.removeEventListener('touchstart', pressChapter);
      document.removeEventListener('touchend', activateChapter);
      // A rejected/skipped transition must still apply the current navigation exactly once.
      apply();
      clearMarker(id);
      if (pendingRef.current?.id === id) pendingRef.current = null;
    };
    try {
      const transition = doc.startViewTransition(apply);
      pending.transition = transition;
      if (page === 'home' && window.innerWidth < 1100) {
        document.addEventListener('touchstart', pressChapter, { passive: true });
        document.addEventListener('touchend', activateChapter, { passive: false });
      }
      // A starved main thread can leave `finished` pending past the animation it
      // guards, stranding the navigation marker the view-transition CSS keys off
      // and leaving the page uncommitted. Settle on a bound just past the longest
      // page animation so the marker never outlives the transition it belongs to.
      const bound = window.setTimeout(() => {
        transition.skipTransition?.();
        finish();
      }, PUBLIC_PAGE_TRANSITION_BOUND_MS);
      const settle = () => {
        window.clearTimeout(bound);
        finish();
      };
      finishPublicTransition(transition, settle);
    } catch {
      finish();
    }
  }, [clearMarker, invalidate]);

  useEffect(() => {
    if (environment.visible && !environment.reducedMotion) return;
    const pending = pendingRef.current;
    if (!pending) return;
    invalidate();
    if (!pending.committed && mountedRef.current) {
      pending.committed = true;
      pending.commit();
    }
  }, [environment.visible, environment.reducedMotion, invalidate]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      invalidate();
    };
  }, [invalidate]);
  return { run, invalidate };
}
