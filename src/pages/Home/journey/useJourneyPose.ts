import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Section } from './JourneyContext';

// Express a pose as a centre and footprint in the illustration. The hero owns
// the actual layout boxes (including the different Agent and phone layouts).
type Pose = [x: number, y: number, w: number, h: number, pitch: number];
function targets(section: Section, compact: boolean): Record<string, Pose> {
  const stack = section === 2;
  const timeline: Pose = compact ? [0.5, 0.76, 0.98, 0.46, 0] : [0.5, 0.77, 0.98, 0.4, 0];
  return {
    player: compact ? [0.53, 0.113, 0.58, 0.26, 55] : [0.395, 0.174, 0.465, 0.37, 52],
    inspector: compact ? [0.53, 0.227, 0.64, 0.16, 51] : [0.395, 0.366, 0.52, 0.2, 55],
    timeline: stack
      ? compact
        ? [0.53, 0.33, 0.71, 0.19, 52]
        : [0.395, 0.525, 0.56, 0.26, 54]
      : section === 3
        ? timeline
        : [0.5, compact ? 0.596 : 0.65, 0.99, compact ? 0.66 : 0.53, 0],
    // This plate is the actual Agent chat surface. Its flat legend lives
    // above it so that type remains crisp even from the 52px launcher.
    chat: compact ? [0.535, 0.44, 0.73, 0.08, 0] : [0.4, 0.675, 0.58, 0.104, 0],
  };
}

// Match the editor's row height to its projected width. Otherwise even a
// circular subject becomes an oval in the strip. The host reserves 58px
// for the ruler, borders and space under its three tracks.
function rowHeight(pose: Pose, width: number, height: number, nativeWidth: number) {
  const scale = (width * pose[2]) / nativeWidth;
  return Math.max(52, Math.min(108, Math.round(((height * pose[3]) / scale - 58) / 3)));
}

function relativeOffset(element: HTMLElement, ancestor: HTMLElement) {
  let x = 0,
    y = 0;
  let parent: HTMLElement | null = element;
  while (parent && parent !== ancestor) {
    x += parent.offsetLeft;
    y += parent.offsetTop;
    parent = parent.offsetParent as HTMLElement | null;
  }
  return { x, y };
}

export function useJourneyPose(grid: RefObject<HTMLElement | null>, chapter: Section, active: boolean) {
  // Vision fades the Edit pose in place. Keep the same observer alive so
  // a rotation under the fade is reflected when scrolling back to Edit.
  const section = chapter === 5 ? 4 : chapter;
  const [rows, setRows] = useState({ sources: 66, edit: 94 });
  const activeHeight = section < 3 ? 52 : section === 3 ? rows.sources : rows.edit;
  const fitRows = useRef<() => void>();

  // Update the scale in the same commit that changes the native row height.
  // Waiting for ResizeObserver can expose a frame fitted to the old rows.
  useLayoutEffect(() => {
    fitRows.current?.();
  }, [activeHeight]);

  useLayoutEffect(() => {
    const host = grid.current;
    if (!host || !active || section === 1) return;
    const frame = host.querySelector<HTMLElement>('.j-stage');
    const assembly = host.querySelector<HTMLElement>('.astrid-editor-surfaces');
    if (!frame || !assembly) return;
    const surfaces = Array.from(assembly.querySelectorAll<HTMLElement>('.astrid-surface'));
    let previous: { width: number; height: number; top: number; viewport: number; stripHeight: number } | undefined;
    const sameSize = () =>
      previous &&
      frame.offsetWidth === previous.width &&
      frame.offsetHeight === previous.height &&
      window.innerWidth === previous.viewport;
    let refit = 0;
    function position() {
      if (!host || !frame || !assembly) return;
      const compact = window.innerWidth < 1100;
      const poses = targets(section, compact);
      const origin = relativeOffset(assembly, host);
      const box = relativeOffset(frame, host);
      const width = frame.offsetWidth,
        height = frame.offsetHeight;
      // Measure every surface before touching any styles. Alternating these
      // reads with writes forces layout in the middle of the panel transition.
      const positions: [HTMLElement, string][] = [];
      let inspectorFit: string | undefined;
      let stripFit = 1;
      let stripHeight = 0;
      for (const [name, [x, y, w, h, pitch]] of Object.entries(poses)) {
        const surface = surfaces.find((el) => el.classList.contains('astrid-' + name + '-surface'));
        if (!surface || !surface.offsetWidth || !surface.offsetHeight) continue;
        const dx = box.x - origin.x + width * x - surface.offsetLeft - surface.offsetWidth / 2;
        // A phone keeps the top of the original film row fixed while the
        // other lanes appear below it. Measure the projected half-height
        // from that edge, including the angle of the stack.
        const topAligned = name === 'timeline' && window.innerWidth <= 640;
        const projected = topAligned ? height * h * Math.cos((pitch * Math.PI) / 180) : surface.offsetHeight;
        const dy = box.y - origin.y + height * y - surface.offsetTop - projected / 2;
        const sy = (height * h) / surface.offsetHeight;
        const sx =
          name === 'player' && compact && width > 480
            ? Math.min((width * w) / surface.offsetWidth, sy * 1.65)
            : (width * w) / surface.offsetWidth;
        // The tall hero inspector folds into a short, wide set of tabs.
        // Fit its live contents separately so the labels keep their shape.
        if (name === 'inspector' && window.innerWidth > 640) {
          const panelHeight = compact || window.innerHeight < 500 ? 44 : 84;
          inspectorFit = `${surface.offsetWidth / 500} ${surface.offsetHeight / panelHeight}`;
        }
        if (name === 'timeline' && width && height) {
          stripHeight = surface.offsetHeight;
          // On shallow phones the row height can reach its lower limit.
          // Compensate the film frames for the remaining unequal scales.
          if (section >= 3 && Math.abs(sy / sx - 1) > 0.02) stripFit = sy / sx;
          // Prepare both poses while the panels are still apart. A chapter
          // change then needs only one layout and one transform.
          const sources = rowHeight(targets(3, compact).timeline, width, height, surface.offsetWidth);
          const edit = rowHeight(targets(4, compact).timeline, width, height, surface.offsetWidth);
          setRows((old) => (old.sources === sources && old.edit === edit ? old : { sources, edit }));
        }
        const angle =
          name === 'chat'
            ? compact
              ? 'skewX(-18deg)'
              : 'rotateZ(6deg) skewX(-15deg)'
            : pitch && !compact
              ? `rotateZ(6deg) skewX(-15deg) rotateX(${pitch}deg)`
              : `rotateX(${pitch}deg)`;
        positions.push([surface, `translate3d(${dx}px,${dy}px,0) ${angle} scale(${sx},${sy})`]);
      }
      // React may commit the new row height several frames after a rotation.
      // Fit that second change immediately too. A chapter change gets a new
      // observer, so its first pose still animates.
      const top = frame.offsetTop;
      if (previous && (previous.top !== top || previous.stripHeight !== stripHeight || !sameSize())) {
        host.dataset.journeyRefit = '';
        cancelAnimationFrame(refit);
        refit = requestAnimationFrame(() => {
          refit = requestAnimationFrame(() => host.removeAttribute('data-journey-refit'));
        });
      }
      previous = { width, height, top, viewport: window.innerWidth, stripHeight };
      for (const [surface, transform] of positions) {
        surface.style.setProperty('--j-pose', transform);
        if (inspectorFit && surface.classList.contains('astrid-inspector-surface')) {
          surface.style.setProperty('--j-inspector-fit', inspectorFit);
        }
        if (surface.classList.contains('astrid-timeline-surface')) {
          surface.style.setProperty('--j-strip-fit', String(stripFit));
        }
      }
    }
    const observer = new ResizeObserver(position);
    [host, frame, assembly, ...surfaces].forEach((el) => observer.observe(el));
    // At its minimum height the stage can move inside a tall, pinned grid
    // without changing size. Leave actual resizes to the observer so the
    // timeline can finish fitting its rows before transitions return.
    const checkOrigin = () => {
      if (previous && frame.offsetTop !== previous.top && sameSize()) position();
    };
    window.addEventListener('resize', checkOrigin);
    fitRows.current = position;
    position();
    return () => {
      fitRows.current = undefined;
      window.removeEventListener('resize', checkOrigin);
      observer.disconnect();
      cancelAnimationFrame(refit);
      host.removeAttribute('data-journey-refit');
    };
  }, [grid, active, section]);
  return activeHeight;
}
