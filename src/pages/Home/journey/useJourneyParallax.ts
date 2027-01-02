import { useLayoutEffect, type RefObject } from 'react';
import { editorTilt, parallaxWeight } from '../publicAstridMotion';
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
type Point = { x: number; y: number };
type Project = (x: number, y: number) => Point;
type LayerShift = Point & { project?: Project; route?: () => void };
const shifts = new WeakMap<HTMLElement, LayerShift>();

export function layerShift(plate: HTMLElement) {
  let shift = shifts.get(plate);
  if (!shift) {
    shift = { x: 0, y: 0 };
    shifts.set(plate, shift);
  }
  return shift;
}

// The editor's real clips and sockets are measured in the plane they
// inhabit. Reading a projected bounding box would feed the tilt back into
// the next cut or cable. Only refits and cue changes need these reads.
const cameras = new WeakMap<HTMLElement, HTMLElement[]>();
export function measureJourneyLayout(host: HTMLElement, measure: () => void) {
  const showcase = host.closest<HTMLElement>('.astrid-showcase');
  const planes = showcase && cameras.get(showcase);
  if (!planes) return measure();
  const poses = planes.map((plane) => plane.style.transform);
  for (const plane of planes) plane.style.transform = '';
  try {
    measure();
  } finally {
    planes.forEach((plane, i) => { plane.style.transform = poses[i]; });
  }
}

// Match the lens on the opening editor stage.
const lens = 1400;

function stackMotion(showcase: HTMLElement, pivot: Point) {
  const planes = layerTargets.map((selector, index) => {
    const plate = showcase.querySelector<HTMLElement>(selector);
    const label = showcase.querySelector<HTMLElement>('#example-' + index);
    const backing = index === 1 ? showcase.querySelector<HTMLElement>('.astrid-chat-surface') : null;
    if (!plate) return;
    const offset = layerShift(plate);
    // Rotate around the timeline. The monitor leans toward the pointer
    // while the two plates behind the timeline travel in the other direction.
    const depth = (index - 2) * 70;
    return (side: number, rise: number, project?: Project) => {
      const dx = side * depth;
      const dy = rise * depth;
      const shift = dx || dy ? `translate(${dx}px,${dy}px)` : '';
      const translation = shift ? `${dx}px ${dy}px` : '';
      // The two lower cards already use translate for their entrance.
      if (index < 2) plate.style.setProperty('--j-drift', shift);
      else plate.style.translate = translation;
      if (backing) backing.style.translate = translation;
      if (label) label.style.transform = shift;
      offset.x = dx;
      offset.y = dy;
      offset.project = project;
      offset.route?.();
    };
  });
  return (pitch: number, yaw: number) => {
    // Project the cached socket with the same CSS rotateX · rotateY
    // transform as the plates. No layout reads as the camera moves.
    const a = pitch * Math.PI / 180;
    const b = yaw * Math.PI / 180;
    const sx = Math.sin(a), cx = Math.cos(a);
    const sy = Math.sin(b), cy = Math.cos(b);
    const project = (x: number, y: number) => {
      const dx = x - pivot.x;
      const dy = y - pivot.y;
      const scale = lens / (lens - (dy * sx - dx * sy * cx));
      return {
        x: pivot.x + dx * cy * scale,
        y: pivot.y + (dy * cx + dx * sy * sx) * scale,
      };
    };
    planes.forEach((paint) => paint?.(sy, -sx * cy, pitch || yaw ? project : undefined));
  };
}

function camera(stage: HTMLElement, section: Director['section']) {
  const showcase = stage.closest<HTMLElement>('.astrid-showcase');
  const editor = showcase?.querySelector<HTMLElement>('.astrid-editor-stage');
  if (!showcase || !editor) return;
  const bounds = stage.getBoundingClientRect();
  const centerX = bounds.left + bounds.width / 2;
  const centerY = bounds.top + bounds.height / 2;
  const planes: HTMLElement[] = [];
  // The live editor and the illustration are siblings with different
  // layout boxes. Give them one vanishing point in stage coordinates.
  function plane(element: HTMLElement | null, depth: number) {
    if (!element) return;
    const box = element.getBoundingClientRect();
    const origin = `${centerX - box.left}px ${centerY - box.top}px`;
    planes.push(element);
    // Counter the lens magnification at rest so entering and leaving
    // a tilted layer never changes the original layout or the panel gap.
    const position = depth ? ` translateZ(${depth}px) scale(${1 - depth / lens})` : '';
    return (rotation: string) => {
      element.style.transformOrigin = rotation ? origin : '';
      element.style.transform = rotation ? rotation + position : '';
    };
  }
  const spread = section === EXTEND ? 0 : bounds.height * 0.08;
  const film = plane(editor, -spread);
  const actors = section === EDIT ? plane(stage.querySelector('.j-edit-actors'), -spread) : undefined;
  const front = plane(stage.querySelector(
    section === EXTEND ? '.j-stack-plates' : section === GENERATE ? '.j-lakes' : '.j-rhythm',
  ), spread);
  const stack = section === EXTEND
    ? stackMotion(showcase, { x: bounds.width / 2, y: bounds.height / 2 })
    : undefined;
  const paint = (x: number, y: number) => {
    const pitch = -y * editorTilt.pitch;
    const yaw = x * editorTilt.yaw;
    const rotation = x || y ? `perspective(${lens}px) rotateX(${pitch}deg) rotateY(${yaw}deg)` : '';
    // The opening showcase has an additional perspective property. Use
    // just the shared lens above while its two children turn independently.
    showcase.style.perspective = rotation ? 'none' : '';
    if (rotation) cameras.set(showcase, planes);
    else cameras.delete(showcase);
    film?.(rotation);
    actors?.(rotation);
    front?.(rotation);
    stack?.(pitch, yaw);
  };
  return { bounds, paint };
}

export function useJourneyParallax(
  stage: RefObject<HTMLElement | null>,
  { active, section, settled, reduced, paused, take }: Pick<
    Director, 'active' | 'section' | 'settled' | 'reduced' | 'paused' | 'take'
  >,
) {
  useLayoutEffect(() => {
    if (!active || paused || reduced || section === 1 || section === 5 || !settled) return;
    const host = stage.current;
    const page = host?.closest<HTMLElement>('.astrid-public-site');
    if (!host || !page) return;
    const media = window.matchMedia('(min-width: 1100px) and (hover: hover) and (pointer: fine)');
    let view = media.matches ? camera(host, section) : undefined;
    let moved = false;
    let frame = 0;
    let last: number | undefined;
    let x = 0;
    let y = 0;
    let targetX = 0;
    let targetY = 0;
    function draw(time: number) {
      const weight = parallaxWeight(editorTilt.ease, time, last);
      x += (targetX - x) * weight;
      y += (targetY - y) * weight;
      const done = Math.max(Math.abs(x - targetX), Math.abs(y - targetY)) < 0.001;
      if (done) {
        x = targetX;
        y = targetY;
      }
      view?.paint(x, y);
      frame = done ? 0 : requestAnimationFrame(draw);
      last = done ? undefined : time;
    }
    function aim(dx: number, dy: number) {
      targetX = dx;
      targetY = dy;
      if (!frame && (x !== targetX || y !== targetY)) frame = requestAnimationFrame(draw);
    }
    const move = (event: PointerEvent) => {
      if (!media.matches || event.pointerType !== 'mouse' || event.buttons) return;
      if (!view) return;
      // The stage itself stays flat. Only a scroll or a conversation
      // fold can move its centre without changing the layout dimensions.
      if (moved) {
        view.bounds = host.getBoundingClientRect();
        moved = false;
      }
      const { left, top, width, height } = view.bounds;
      if (!width || !height) return;
      const clamp = (value: number) => Math.max(-1, Math.min(1, value));
      aim(clamp(2 * (event.clientX - left) / width - 1), clamp(2 * (event.clientY - top) / height - 1));
    };
    const leave = () => {
      moved = true;
      aim(0, 0);
    };
    const fold = (event: TransitionEvent) => {
      if (event.target === host.parentElement && event.propertyName === 'translate') moved = true;
    };
    function reset() {
      cancelAnimationFrame(frame);
      if (x || y) view?.paint(0, 0);
      x = y = targetX = targetY = frame = 0;
      last = undefined;
    }
    const refit = () => {
      reset();
      view = media.matches ? camera(host, section) : undefined;
    };
    page.addEventListener('pointermove', move, { passive: true });
    page.addEventListener('pointerleave', leave);
    window.addEventListener('blur', leave);
    window.addEventListener('scroll', leave, { passive: true });
    page.addEventListener('transitionend', fold);
    window.addEventListener('resize', refit);
    media.addEventListener('change', refit);
    return () => {
      page.removeEventListener('pointermove', move);
      page.removeEventListener('pointerleave', leave);
      window.removeEventListener('blur', leave);
      window.removeEventListener('scroll', leave);
      page.removeEventListener('transitionend', fold);
      window.removeEventListener('resize', refit);
      media.removeEventListener('change', refit);
      reset();
    };
  }, [stage, active, section, settled, reduced, paused, take]);
}
