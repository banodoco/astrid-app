import { useCallback, useEffect, useRef } from 'react';
import { isStackedLayout } from './publicAstridLayout';
import { flushSync } from 'react-dom';
import { finishPublicTransition, needsLiveControls, prepareLiveWorld, type roomTransition } from './publicAstridTransition';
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

/** Skipping a transition that already settled throws on some engines. A refused
 * skip must never abort the navigation replacing it, and must never leave the
 * page marker behind: the caller's own cleanup still has to run. */
function skipQuietly(transition: PublicViewTransition | undefined) {
  try {
    transition?.skipTransition?.();
  } catch {
    // Already finished or aborted; the marker's own cleanup still runs.
  }
}

/** The badge has no counterpart in the scrolled header. Map its destination
 * offset through the wordmark's captured box so both travel as one lockup,
 * without inserting a duplicate badge or changing either page's layout. */
function prepareBrandBeta(origin: DOMRect, minkOrigin: DOMRect) {
  const home = document.querySelector('.astrid-public-site[data-astrid-lifecycle="active"]');
  const pinned = home?.hasAttribute('data-brand-pinned') && !isStackedLayout();
  const word = home?.querySelector(pinned ? '.j-home-word' : '.astrid-brand-name')?.getBoundingClientRect();
  const beta = home?.querySelector('.astrid-beta')?.getBoundingClientRect();
  const mink = home?.querySelector<HTMLElement>('.astrid-brand-mink:not(.astrid-brand-mink-glint)');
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
  const world = useRef<Animation>();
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
    world.current?.cancel();
    world.current = undefined;
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending) {
      clearMarker(pending.id);
      skipQuietly(pending.transition);
    }
  }, [clearMarker]);

  const run = useCallback((commit: () => void, page?: 'home' | 'vision', presentation: ReturnType<typeof roomTransition> = 'shared') => {
    invalidate();
    if (!mountedRef.current) return;
    const doc = document as TransitionDocument;
    const inputs = environmentRef.current;
    // Keep the entire destination live on touch. A snapshot receives the
    // press on <html>, then can disappear before release. The portal, sky
    // and real links can all stay in place during the CSS entrance.
    if (!page || !inputs.visible || inputs.reducedMotion) {
      flushSync(commit);
      return;
    }
    if (!doc.startViewTransition || needsLiveControls()) {
      const travel = presentation === 'finale' ? prepareLiveWorld(page === 'vision') : undefined;
      flushSync(commit);
      world.current = travel?.();
      return;
    }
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
    markerOwnerRef.current = id;
    document.documentElement.dataset.astridPageTransition = page;
    document.documentElement.dataset.astridPageTransitionStyle = presentation;
    if (page === 'home' && presentation === 'brand' && !inputs.phone) {
      // The marker gives the hidden wordmark its nonzero capture box.
      wordmarkOrigin = document.querySelector('.astrid-vision-brand-name')?.getBoundingClientRect() ?? null;
      minkOrigin = document.querySelector('.astrid-vision-brand img')?.getBoundingClientRect() ?? null;
    }
    let settled = false;
    const finish = () => {
      // A rejected, skipped or starved transition must still apply the current
      // navigation exactly once, and must never leave the page marker behind:
      // retire the marker before the commit below can hold the main thread for
      // longer than the animation the marker names.
      if (settled) return;
      settled = true;
      clearMarker(id);
      apply();
      if (pendingRef.current?.id === id) pendingRef.current = null;
    };
    // Bound from the moment the marker is set rather than from the return of
    // `startViewTransition`: that call holds the main thread through the
    // old-state capture, so its time belongs to the marker's lifetime too.
    // A starved host can still be setting the transition up when the bound
    // elapses, which is why the skip below cannot be the only way out.
    const bound = window.setTimeout(() => {
      skipQuietly(pending.transition);
      finish();
    }, PUBLIC_PAGE_TRANSITION_BOUND_MS);
    try {
      const transition = doc.startViewTransition(apply);
      pending.transition = transition;
      finishPublicTransition(transition, () => {
        window.clearTimeout(bound);
        finish();
      });
    } catch {
      window.clearTimeout(bound);
      finish();
    }
  }, [clearMarker, invalidate]);

  useEffect(() => {
    if (environment.visible && !environment.reducedMotion) return;
    world.current?.cancel();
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
