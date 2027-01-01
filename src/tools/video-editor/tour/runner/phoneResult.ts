import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { EDITOR_TOUR_REST_ATTRIBUTE, editorTourSelector } from '../anchors';
import type { CardSize } from './useCardMove';
import type { SpotlightRect } from './useSpotlightRects';

export const PHONE_GAP = 8;

/**
 * A folded card needs room below the bottom row. An open one needs it above the picture.
 * Move only as far as necessary, keeping both ends of the result in the viewport.
 */
export function phoneResultOffset(rects: readonly SpotlightRect[], height: number, viewport: number, open: boolean): number {
  if (!rects.length) return 0;
  const first = Math.min(...rects.map((rect) => rect.y));
  const last = Math.max(...rects.map((rect) => rect.y + rect.height));
  if (open) return Math.max(0, Math.min(height + 2 * PHONE_GAP - first, viewport - PHONE_GAP - last));
  return Math.min(0, Math.max(PHONE_GAP - first, viewport - height - 2 * PHONE_GAP - last));
}

/** The shift is relative to the editor's untransformed layout, the same coordinate system as the spotlight. */
export function usePhoneResultOffset(
  host: RefObject<HTMLElement | null>, step: string, size: CardSize | null, rects: readonly SpotlightRect[], gallery: boolean,
): number {
  const [offset, setOffset] = useState({ step: '', y: 0 });
  const y = step && offset.step === step ? offset.y : 0;
  useLayoutEffect(() => {
    if (!step || size?.key !== step) return;
    const details = host.current?.querySelector<HTMLElement>('[data-editor-tour-details]');
    if (!details) return;
    const open = details.dataset.editorTourDetails === 'open';
    // During the fold the host reports intermediate heights. Use the destination throughout the move.
    const extra = open ? details.firstElementChild?.scrollHeight ?? 0 : 0;
    const height = size.height - details.offsetHeight + extra;
    const measure = () => {
      const next = phoneResultOffset(rects, height, window.innerHeight, open);
      if (y !== next) setOffset({ step, y: next });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [host, step, size, rects, y]);

  const editor = useRef<HTMLElement | null>(null);
  // The editor's moving surface declares its resting frame just as the tour's sliding chat does.
  // This keeps useSpotlightMeasurement from following its own adjustment back and forth.
  useLayoutEffect(() => {
    if (!step || gallery) return;
    const surface = document.querySelector(editorTourSelector('preview'))?.closest<HTMLElement>('[data-shell-layout="touch"]');
    if (!surface) return;
    editor.current = surface;
    surface.setAttribute(EDITOR_TOUR_REST_ATTRIBUTE, 'in');
    return () => {
      editor.current = null;
      surface.removeAttribute(EDITOR_TOUR_REST_ATTRIBUTE);
      surface.style.removeProperty('--tour-result-offset');
    };
  }, [step, gallery]);
  // Keep the transition on the surface for the whole visit, including the trip back to zero.
  useLayoutEffect(() => {
    editor.current?.style.setProperty('--tour-result-offset', `${y}px`);
  }, [step, gallery, y]);
  return y;
}
