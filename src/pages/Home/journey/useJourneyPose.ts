import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ACTION_ID_ATTR } from '@/tools/video-editor/lib/timeline-dom.ts';
import { isStackedLayout } from '../publicAstridLayout';
import { GENERATE, EDIT, EXTEND, type Section } from './JourneyContext';

// Express a pose as a centre and footprint in the illustration. The hero owns
// the actual layout boxes (including the different Agent and phone layouts).
type Pose = [x: number, y: number, w: number, h: number, pitch: number];

// Keep the outer edge and chat fixed. While the video row is empty the
// gallery borrows the top of the strip. Give it back as the clips arrive.
const panel = 0.29;
const gap = 0.018;
const film = 0.68;
const sourceFilm = 0.51;
export const generationTrackHeights = { V1: 40 } as const;
const pocketFilm = 0.31;
const heroRow = 52;
const chat = 0.47;
const overhang = chat * 0.3;
const group = panel + gap + film + overhang;
const panelTop = (1 - group) / 2;
const filmTop = panelTop + panel + gap;
const desktopTimeline = (depth: number): Pose => [0.5, filmTop + film - depth / 2, 0.98, depth, 0];

export const desktopScene = {
  '--j-panel-top': panelTop,
  '--j-panel-height': panel,
  '--j-panel-gap': gap,
  '--j-gallery-height': panel + film - sourceFilm,
  '--j-pocket-film': pocketFilm,
  '--j-scene-chat': chat,
  '--j-chat-overhang': overhang,
  '--j-group-height': group,
};

function targets(section: Section, compact: boolean, height: number): Record<string, Pose> {
  const player: Pose = compact ? [0.54, 0.15, 0.56, 0.39, 55] : [0.395, 0.174, 0.465, 0.37, 52];
  if (section !== EXTEND) {
    // Fold the real plates behind the film. On the way back, they fan
    // out from inside the very same strip, even after a direction change.
    const sources = section === GENERATE;
    // Keep the lower edge behind the launcher as the film grows upward
    // from Generate to Edit. The stage already clears the bottom sheet.
    const bottom = 0.99;
    const top = height >= 270 ? 0.3 : 0.141;
    const timeline: Pose = !compact
      ? desktopTimeline(sources ? sourceFilm : film)
      : sources
        ? [0.5, bottom - pocketFilm / 2, 0.98, pocketFilm, 0]
        : [0.5, (top + bottom) / 2, 0.99, bottom - top, 0];
    const y = timeline[1];
    const pocket: Pose = [0.5, y, timeline[2] * 0.5, timeline[3] * 0.58, 0];
    return {
      player: pocket,
      inspector: pocket,
      timeline,
      chat: [0.5, y, 0.48, 0.07, 0],
    };
  }
  return {
    player,
    inspector: compact ? [0.54, 0.34, 0.62, 0.24, 51] : [0.395, 0.366, 0.52, 0.2, 55],
    timeline: compact ? [0.54, 0.53, 0.69, 0.29, 52] : [0.395, 0.525, 0.56, 0.26, 54],
    // This plate is the actual Agent chat surface. Its flat legend lives
    // above it so that type remains crisp even from the 52px launcher.
    chat: compact ? [0.545, 0.714, 0.71, 0.135, 0] : [0.4, 0.675, 0.58, 0.104, 0],
  };
}

// A slow editor download can outlive several chapters. The lightweight
// strip and the interactive surfaces must agree on every landing point.
export function journeyScene(frame: HTMLElement, section: Section, compact: boolean) {
  const stageWidth = frame.offsetWidth,
    stageHeight = frame.offsetHeight;
  // Use the same footprint for the hidden preview on the way out and
  // back, including a direct link to a later chapter or a rotation.
  const style = frame.firstElementChild ? getComputedStyle(frame.firstElementChild) : null;
  const stackWidth =
    stageWidth * (parseFloat(style?.getPropertyValue('--j-stack-width') ?? '') / 100 || 1);
  const stackHeight =
    stageHeight * (parseFloat(style?.getPropertyValue('--j-stack-height') ?? '') / 100 || 1);
  const width = section === EXTEND ? stackWidth : stageWidth;
  const height = section === EXTEND ? stackHeight : stageHeight;
  const poses = targets(section, compact, height);
  return { stageWidth, stageHeight, stackWidth, stackHeight, width, height, poses };
}

// Match the editor's row height to its projected width. Otherwise even a
// circular subject becomes an oval in the strip. The host reserves 58px
// for the ruler, borders and space under the video and music tracks.
function rowHeight(pose: Pose, width: number, height: number, nativeWidth: number, sources: boolean) {
  const scale = (width * pose[2]) / nativeWidth;
  const room = (height * pose[3]) / scale - 58;
  // While the first row is an empty drop target, only the music row
  // needs fitting. Splitting evenly would push the last slot under chat.
  const row = sources ? room - generationTrackHeights.V1 : room / 2;
  return Math.max(52, Math.min(108, Math.round(row)));
}

export function relativeOffset(element: HTMLElement, ancestor: HTMLElement) {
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

type StripBox = {
  section: Section;
  surface: HTMLElement;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

// Keep the pivot in stage coordinates. Scrolling the sticky showcase
// through the page must never become part of the strip's next move.
function stripBox(
  surface: HTMLElement,
  section: Section,
  origin: { x: number; y: number },
  box: { x: number; y: number },
): StripBox {
  const { offsetWidth: width, offsetHeight: height } = surface;
  return {
    surface,
    section,
    row: section === 1 ? heroRow : parseFloat(surface.style.getPropertyValue('--j-row-height')),
    x: origin.x - box.x + surface.offsetLeft + width / 2,
    y: origin.y - box.y + surface.offsetTop + (window.innerWidth <= 640 ? 0 : height / 2),
    width,
    height,
  };
}

// The native lanes change height on the FIRST frame of a chapter. Express
// the previous picture in the new box before handing it back to CSS.
// Multiplying on the right keeps the correction in the panel's tilted
// axes. The translation on the left is in unrotated stage coordinates.
function keepStripInPlace(before: StripBox | undefined, after: StripBox) {
  if (
    !before ||
    before.section === after.section ||
    (before.section === 1 && after.section !== GENERATE) ||
    before.surface !== after.surface ||
    !after.width ||
    !after.height ||
    before.height === after.height ||
    typeof DOMMatrix === 'undefined' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
    return;
  const { surface } = after;
  const pose = getComputedStyle(surface).transform;
  if ((!pose || pose === 'none') && before.section !== 1) return;
  const start = new DOMMatrix()
    .translate(before.x - after.x, before.y - after.y)
    .multiply(pose && pose !== 'none' ? new DOMMatrix(pose) : new DOMMatrix())
    .scale(before.width / after.width, before.height / after.height);
  // The ruler and the two tracks have different proportions in Gallery
  // and Edit. Preserve all three inside the resized surface on this same
  // paint. Otherwise the sound jumps when the empty picture lane grows.
  const opening = before.section === 1 && after.section === GENERATE;
  const splice = (before.section === GENERATE && after.section === EDIT) ||
    (before.section === EDIT && after.section === GENERATE);
  const closing = before.section === GENERATE && after.section === 1;
  if (before.row && after.row && (opening || (isStackedLayout() && (closing || splice)))) {
    const fit = after.height / before.height;
    const picture = (box: StripBox) => box.section === GENERATE ? generationTrackHeights.V1 : box.row;
    const oldPicture = picture(before) * fit;
    const ruler = surface.querySelector<HTMLElement>('[data-testid="timeline-ruler"]')?.offsetHeight ?? 0;
    surface.style.setProperty('--j-origin-ruler', String(fit));
    surface.style.setProperty('--j-origin-tracks', (ruler + 2) * (fit - 1) + 'px');
    surface.style.setProperty('--j-origin-picture', String(oldPicture / picture(after)));
    surface.style.setProperty('--j-origin-music', String(before.row * fit / after.row));
    surface.style.setProperty('--j-origin-seam', oldPicture - picture(after) + 'px');
  }
  surface.dataset.journeyOrigin = '';
  // Changing the native rows also changes the poster aspect ratio. Give the
  // five film frames the scale of this starting pose before the style flush.
  if (before.section !== EXTEND && after.section !== EXTEND && start.m11 > 0 && start.m22 > 0) {
    surface.style.setProperty('--j-strip-fit', String(start.m22 / start.m11));
  }
  surface.style.setProperty('--j-pose', start.toString());
  // One style flush at a row change, never a read on every animation frame.
  void getComputedStyle(surface).transform;
  surface.removeAttribute('data-journey-origin');
}

export function useJourneyPose(grid: RefObject<HTMLElement | null>, chapter: Section, active: boolean) {
  // The stack pose scrolls off with its chapter. Keep its observer alive
  // through Vision so a rotation still fits on the way back up.
  const section = chapter === 5 ? EXTEND : chapter;
  const [rows, setRows] = useState({ sources: 66, edit: 94 });
  // Keep the film's native pixels from Edit through Extend. Replacing
  // the tracks here would re-crop every poster before the first tilt.
  const activeHeight = section === GENERATE ? rows.sources : section === 1 ? heroRow : rows.edit;
  const lateMount = useRef(false);
  const lastStrip = useRef<StripBox>();
  const fitRows = useRef<() => void>();

  // Update the scale in the same commit that changes the native row height.
  // Waiting for ResizeObserver can expose a frame fitted to the old rows.
  useLayoutEffect(() => {
    fitRows.current?.();
  }, [activeHeight]);

  useLayoutEffect(() => {
    const host = grid.current;
    if (!host || !active) {
      lateMount.current = true;
      lastStrip.current = undefined;
      return;
    }
    const frame = host.querySelector<HTMLElement>('.j-stage');
    const assembly = host.querySelector<HTMLElement>('.astrid-editor-surfaces');
    if (!frame || !assembly) return;
    const surfaces = Array.from(assembly.querySelectorAll<HTMLElement>('.astrid-surface'));
    function measureRows(width: number, height: number, nativeWidth: number) {
      if (!width || !height || !nativeWidth) return;
      const compact = isStackedLayout();
      const fit = (chapter: typeof GENERATE | typeof EDIT) =>
        rowHeight(targets(chapter, compact, height).timeline, width, height, nativeWidth, chapter === GENERATE);
      const sources = fit(GENERATE);
      const edit = fit(EDIT);
      setRows((old) => (old.sources === sources && old.edit === edit ? old : { sources, edit }));
    }
    if (section === 1) {
      lateMount.current = false;
      // Measure the destination while the hero still owns its 52px rows.
      // A late fit here used to cancel the very first transition as if
      // the visitor had rotated the phone in the middle of the move.
      const strip = assembly.querySelector<HTMLElement>('.astrid-timeline-surface');
      if (!strip) return;
      // The hero restores shorter rows immediately. Keep the whole strip
      // in front of the folded preview until the panels separate.
      if (lastStrip.current && lastStrip.current.section !== EXTEND) {
        keepStripInPlace(
          lastStrip.current,
          stripBox(strip, section, relativeOffset(assembly, host), relativeOffset(frame, host)),
        );
      }
      // Remember the compact film as well. Loading the two taller tracks
      // must not drop its bottom edge on the first frame of Generate.
      const measure = () => {
        lastStrip.current = stripBox(strip, section, relativeOffset(assembly, host), relativeOffset(frame, host));
        measureRows(frame.offsetWidth, frame.offsetHeight, strip.offsetWidth);
      };
      // The first opening has fixed rows and no prior pose to preserve.
      // Let the browser finish that layout before measuring the next stop.
      // Keep synchronous measurements when returning from another chapter.
      if (lastStrip.current) measure();
      const observer = new ResizeObserver(measure);
      observer.observe(frame);
      observer.observe(strip);
      return () => observer.disconnect();
    }
    let previous:
      { width: number; height: number; top: number; viewport: number; stripHeight: number } | undefined;
    const sameSize = () =>
      previous &&
      frame.offsetWidth === previous.width &&
      frame.offsetHeight === previous.height &&
      window.innerWidth === previous.viewport;
    let refit = 0;
    function position() {
      if (!host || !frame || !assembly) return;
      const compact = isStackedLayout();
      const origin = relativeOffset(assembly, host);
      const box = relativeOffset(frame, host);
      const { stageWidth, stageHeight, stackWidth, stackHeight, width, height, poses } =
        journeyScene(frame, section, compact);
      // Measure every surface before touching any styles. Alternating these
      // reads with writes forces layout in the middle of the panel transition.
      const positions: [HTMLElement, string][] = [];
      const rhythm = section === EDIT ? frame.querySelector<HTMLElement>('.j-rhythm') : null;
      let score: { left: number; width: number } | undefined;
      let inspectorFit: string | undefined;
      let inspectorSlide: number | undefined;
      let previewFit: string | undefined;
      let tabFit = 1,
        tabSize = 16;
      let stripFit = 1;
      let stripHeight = 0;
      let strip: StripBox | undefined;
      // Recede as a pair. The larger panel sets a single scale for both
      // axes of both cards, including on phones where the tabs are wider.
      let foldedScale = 0.4;
      if (section !== EXTEND) {
        for (const surface of surfaces) {
          if (!surface.matches('.astrid-player-surface, .astrid-inspector-surface')) continue;
          if (!surface.offsetWidth || !surface.offsetHeight) continue;
          foldedScale = Math.min(
            foldedScale,
            (width * poses.player[2]) / surface.offsetWidth,
            (height * poses.player[3]) / surface.offsetHeight,
          );
        }
      }
      for (const [name, [x, y, w, h, pitch]] of Object.entries(poses)) {
        const surface = surfaces.find((el) => el.classList.contains('astrid-' + name + '-surface'));
        if (!surface || !surface.offsetWidth || !surface.offsetHeight) continue;
        const dx = box.x - origin.x + width * x - surface.offsetLeft - surface.offsetWidth / 2;
        // A phone keeps the top of the original film row fixed while the
        // other lanes appear below it. Measure the projected half-height
        // from that edge, including the angle of the stack.
        const topAligned = name === 'timeline' && window.innerWidth <= 640;
        const projected = topAligned ? height * h * Math.cos((pitch * Math.PI) / 180) : surface.offsetHeight;
        const dy = box.y - origin.y + (stageHeight - height) + height * y - surface.offsetTop - projected / 2;
        const preview = name === 'player';
        const sy = ((preview ? stackHeight : height) * h) / surface.offsetHeight;
        const scale = ((preview ? stackWidth : width) * w) / surface.offsetWidth;
        const projectedScale = sy * Math.cos((pitch * Math.PI) / 180);
        const stowed = (preview || name === 'inspector') && section !== EXTEND;
        const vertical = stowed ? foldedScale : projectedScale;
        const sx = stowed ? vertical : preview && compact && stackWidth > 480 ? Math.min(scale, sy * 1.65) : scale;
        if (sx > 0 && vertical > 0) {
          if (preview) {
            // Resolve the compensation once. Interpolating a scale and
            // its reciprocal separately creates an overshoot mid-flight.
            const fit = Math.min(sx, vertical * 1.35);
            previewFit = `${fit / sx} ${fit / vertical}`;
          }
          if (section === EXTEND && name === 'inspector' && compact) {
            const phone = window.innerWidth <= 640;
            const tx = phone ? sx : (width * w) / 500;
            const ty = phone ? vertical : (vertical * surface.offsetHeight) / 44;
            tabFit = tx / ty;
            tabSize = Math.min(13, Math.max(10, width * w * 0.045)) / tx;
          }
        }
        // The tall hero inspector folds into a short, wide set of tabs.
        // Fit its live contents separately so the labels keep their shape.
        if (name === 'inspector' && window.innerWidth > 640) {
          const panelHeight = compact || window.innerHeight < 500 ? 44 : 84;
          inspectorFit = `${surface.offsetWidth / 500} ${surface.offsetHeight / panelHeight}`;
        }
        if (name === 'timeline' && width && height) {
          strip = stripBox(surface, section, origin, box);
          stripHeight = strip.height;
          // Fit Beat-sync to the destination on its first frame. The live
          // strip can still be tilted or moving in from either chapter.
          if (rhythm) {
            const music = surface.querySelector<HTMLElement>(`[${ACTION_ID_ATTR}="music"]`);
            if (music) {
              const start = relativeOffset(music, surface).x + surface.clientLeft;
              score = {
                left: width * (x - w / 2) + start * sx - rhythm.offsetLeft,
                width: (parseFloat(music.style.width) || music.offsetWidth) * sx,
              };
            }
          }
          // On shallow phones the row height can reach its lower limit.
          // Compensate the film frames for the remaining unequal scales.
          if (Math.abs(vertical / sx - 1) > 0.02) stripFit = vertical / sx;
          // Fit the two row heights before the panels start to move.
          measureRows(stageWidth, stageHeight, surface.offsetWidth);
        }
        // On wide screens the inspector slides left behind the monitor
        // before descending with it. CSS gives the two axes separate clocks.
        if (stowed) {
          if (!preview) inspectorSlide = dx;
          positions.push([surface, `translate3d(${preview ? dx : 0}px,${dy}px,0) scale(${foldedScale})`]);
          continue;
        }
        const angle =
          name === 'chat'
            ? compact
              ? 'skewX(-18deg)'
              : 'rotateZ(6deg) skewX(-15deg)'
            : pitch && !compact
              ? `rotateZ(6deg) skewX(-15deg) rotateX(${pitch}deg)`
              : `rotateX(${pitch}deg)`;
        // In the orthographic stage the player's pitch projects to this
        // height. Interpolate that height directly so the film and its
        // counter-scale follow the same path out of the flat hero.
        const pose =
          name === 'player'
            ? `${compact ? '' : 'rotateZ(6deg) skewX(-15deg) '}scale(${sx},${vertical})`
            : `${angle} scale(${sx},${sy})`;
        positions.push([surface, `translate3d(${dx}px,${dy}px,0) ${pose}`]);
      }
      // React may commit the new row height several frames after a rotation.
      // Fit that second change immediately too. A chapter change gets a new
      // observer, so its first pose still animates.
      // The toolbar moves the illustration and live editor together. Only
      // a change in their relative position needs to interrupt a fold.
      const top = box.y - origin.y;
      // A late download replaces an already positioned strip. Never
      // start that replacement at the opening editor's coordinates.
      if (lateMount.current || (previous && (previous.top !== top || previous.stripHeight !== stripHeight || !sameSize()))) {
        lateMount.current = false;
        host.dataset.journeyRefit = '';
        cancelAnimationFrame(refit);
        refit = requestAnimationFrame(() => {
          refit = requestAnimationFrame(() => host.removeAttribute('data-journey-refit'));
        });
      }
      previous = { width: stageWidth, height: stageHeight, top, viewport: window.innerWidth, stripHeight };
      if (score && rhythm) {
        rhythm.style.setProperty('--edit-zero', score.left + 'px');
        rhythm.style.setProperty('--edit-width', score.width + 'px');
      }
      if (strip) keepStripInPlace(lastStrip.current, strip);
      lastStrip.current = strip;
      // The unscaled Agent and Runtime cards start at the same pivot as
      // the live panels. The stack is bottom-aligned on a portrait screen
      // and takes only the left column in landscape. Measure both poses
      // even in Edit, before the entering cards get their starting style.
      if (section === EDIT || section === EXTEND) {
        const [editX, editY] = targets(EDIT, compact, stageHeight).timeline;
        const [stackX, stackY] = targets(EXTEND, compact, stackHeight).timeline;
        const pivotY = stageHeight - stackHeight + stackY * stackHeight;
        frame.style.setProperty('--j-fan-x', editX * stageWidth - stackX * stackWidth + 'px');
        frame.style.setProperty('--j-fan-y', editY * stageHeight - pivotY + 'px');
        const scoreY = compact ? 0.19 : panelTop + panel / 2;
        frame.style.setProperty('--j-score-drop', pivotY - scoreY * stageHeight + 'px');
      }
      for (const [surface, transform] of positions) {
        surface.style.setProperty('--j-pose', transform);
        if (previewFit && surface.classList.contains('astrid-player-surface')) {
          surface.style.setProperty('--j-preview-fit', previewFit);
        }
        if (compact && surface.classList.contains('astrid-inspector-surface')) {
          surface.style.setProperty('--j-tab-fit', String(tabFit));
          surface.style.setProperty('--j-tab-size', tabSize + 'px');
        }
        if (surface.classList.contains('astrid-inspector-surface')) {
          if (inspectorFit) surface.style.setProperty('--j-inspector-fit', inspectorFit);
          if (inspectorSlide !== undefined) surface.style.setProperty('--j-inspector-slide', inspectorSlide + 'px');
        }
        if (surface.classList.contains('astrid-timeline-surface')) {
          surface.style.setProperty('--j-strip-fit', String(stripFit));
          // In the stack, reclaim the ruler and lower margin inside the
          // original strip. Leave 8 of the usual 58px around the tracks.
          const laneFit = stripHeight / Math.max(1, stripHeight - 50);
          surface.style.setProperty('--j-lane-fit', String(laneFit));
        }
      }
    }
    const observer = new ResizeObserver(position);
    [host, frame, assembly, ...surfaces].forEach((el) => observer.observe(el));
    // At its minimum height the stage can move inside a tall, pinned grid
    // without changing size. Leave actual resizes to the observer so the
    // timeline can finish fitting its rows before transitions return.
    const checkOrigin = () => {
      if (previous && sameSize() && relativeOffset(frame, host).y - relativeOffset(assembly, host).y !== previous.top)
        position();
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
