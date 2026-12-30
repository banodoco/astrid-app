import { useLayoutEffect, type RefObject } from 'react';
import { parallaxWeight } from '../publicAstridMotion';
import { EDIT, EXTEND, GENERATE } from './JourneyContext';
import type { Director } from './useJourneyDirector';

export const layerTargets = [
  '.j-runtime',
  '.j-agent',
  '.astrid-timeline-surface',
  '.astrid-inspector-surface',
  '.astrid-player-surface',
];

// Only the connected plate has a cable. Move its socket from the last
// measured position without forcing layout on every pointer frame.
type LayerShift = { x: number; y: number; route?: () => void };
const shifts = new WeakMap<HTMLElement, LayerShift>();

export function layerShift(plate: HTMLElement) {
  let shift = shifts.get(plate);
  if (!shift) {
    shift = { x: 0, y: 0 };
    shifts.set(plate, shift);
  }
  return shift;
}

function stackMotion(showcase: HTMLElement) {
  const planes = layerTargets.map((selector, index) => {
    const plate = showcase.querySelector<HTMLElement>(selector);
    const label = showcase.querySelector<HTMLElement>('#example-' + index);
    const backing = index === 1 ? showcase.querySelector<HTMLElement>('.astrid-chat-surface') : null;
    if (!plate) return;
    const offset = layerShift(plate);
    return (x: number, y: number) => {
      const dx = x * (3 + 2.25 * index);
      const dy = y * (2 + 1.25 * index);
      const shift = dx || dy ? `translate(${dx}px,${dy}px)` : '';
      const translation = shift ? `${dx}px ${dy}px` : '';
      // The two lower cards already use translate for their entrance.
      if (index < 2) plate.style.setProperty('--j-drift', shift);
      else plate.style.translate = translation;
      if (backing) backing.style.translate = translation;
      if (label) label.style.transform = shift;
      offset.x = dx;
      offset.y = dy;
      offset.route?.();
    };
  });
  return (x: number, y: number) => planes.forEach((paint) => paint?.(x, y));
}

function camera(stage: HTMLElement, section: Director['section']) {
  const showcase = stage.closest<HTMLElement>('.astrid-showcase');
  if (!showcase) return;
  if (section === 5) {
    const star = showcase.closest('.astrid-public-site')?.querySelector<HTMLElement>('.j-star-light');
    if (!star) return;
    return (x: number, y: number) => {
      star.style.transform = x || y ? `translate(${x * 10}px,${y * 7}px) rotate(${x * 9}deg)` : '';
    };
  }
  if (section === EXTEND) return stackMotion(showcase);

  // The cut cursor, beat flags, caption and film share a single plane.
  // Leave their horizontal scale untouched so live clip measurements
  // remain valid. The gallery can lean further over the strip.
  const gallery = stage.querySelector<HTMLElement>('.j-lakes');
  const score = stage.querySelector<HTMLElement>('.j-rhythm');
  return (x: number, y: number) => {
    const moving = !!(x || y);
    showcase.style.transform = moving ? `translate3d(${x * 7}px,${y * 5}px,0)` : '';
    if (section === GENERATE && gallery) {
      gallery.style.transform = moving
        ? `perspective(1800px) rotateX(${-y * 3}deg) rotateY(${x * 3.5}deg)`
        : '';
    }
    if (section === EDIT && score) {
      score.style.transform = moving ? `perspective(2000px) rotateX(${-y * 3}deg)` : '';
    }
  };
}

export function useJourneyParallax(
  stage: RefObject<HTMLElement | null>,
  { active, section, settled, reduced, paused, take }: Pick<
    Director, 'active' | 'section' | 'settled' | 'reduced' | 'paused' | 'take'
  >,
) {
  useLayoutEffect(() => {
    if (!active || paused || reduced || section === 1 || (section !== 5 && !settled)) return;
    const host = stage.current;
    const page = host?.closest<HTMLElement>('.astrid-public-site');
    if (!host || !page) return;
    const media = window.matchMedia('(min-width: 1100px) and (hover: hover) and (pointer: fine)');
    const paint = camera(host, section);
    if (!paint) return;
    let frame = 0;
    let last: number | undefined;
    let x = 0;
    let y = 0;
    let targetX = 0;
    let targetY = 0;
    function draw(time: number) {
      const weight = parallaxWeight(0.1, time, last);
      x += (targetX - x) * weight;
      y += (targetY - y) * weight;
      const done = Math.max(Math.abs(x - targetX), Math.abs(y - targetY)) < 0.001;
      if (done) {
        x = targetX;
        y = targetY;
      }
      paint?.(x, y);
      frame = done ? 0 : requestAnimationFrame(draw);
      last = done ? undefined : time;
    }
    function aim(dx: number, dy: number) {
      targetX = dx;
      targetY = dy;
      if (!frame && (x !== targetX || y !== targetY)) frame = requestAnimationFrame(draw);
    }
    function move(event: PointerEvent) {
      if (!media.matches || event.pointerType !== 'mouse' || event.buttons) return;
      // Use the fixed viewport as the reference. The sticky illustration
      // itself moves and deliberately lets pointer events pass through.
      aim(2 * event.clientX / window.innerWidth - 1, 2 * event.clientY / window.innerHeight - 1);
    }
    const leave = () => aim(0, 0);
    function reset() {
      cancelAnimationFrame(frame);
      if (x || y) paint?.(0, 0);
      x = y = targetX = targetY = frame = 0;
      last = undefined;
    }
    page.addEventListener('pointermove', move, { passive: true });
    page.addEventListener('pointerleave', leave);
    window.addEventListener('blur', leave);
    window.addEventListener('scroll', leave, { passive: true });
    media.addEventListener('change', reset);
    return () => {
      page.removeEventListener('pointermove', move);
      page.removeEventListener('pointerleave', leave);
      window.removeEventListener('blur', leave);
      window.removeEventListener('scroll', leave);
      media.removeEventListener('change', reset);
      reset();
    };
  }, [stage, active, section, settled, reduced, paused, take]);
}
