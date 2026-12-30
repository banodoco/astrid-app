import { useLayoutEffect, useRef, useState } from 'react';
import { ACTION_ID_ATTR } from '@/tools/video-editor/lib/timeline-dom.ts';
import { isStackedLayout } from '../publicAstridLayout';
import { EDIT, EXTEND } from './JourneyContext';
import { journeyScene, relativeOffset } from './useJourneyPose';
import { type Countdown, runCountdown, layerTiming } from './journeyMotion';
import type { Director } from './useJourneyDirector';

// Capture the entry delay once. Settling the editor mustn't restart
// a request, and the next lap through Runtime has no entrance to wait for.
export function useLayerLead(d: Director) {
  const cue = [d.section, d.step, d.take].join('/');
  const previous = useRef<{ cue: string; delay: number }>();
  const delay =
    previous.current?.cue === cue
      ? previous.current.delay
      : d.section === EXTEND && !d.settled && d.playing
        ? layerTiming.entry
        : 0;
  useLayoutEffect(() => {
    previous.current = { cue, delay };
  }, [cue, delay]);
  return delay;
}

export function useExampleHandoff(d: Director, leaving: boolean) {
  const host = useRef<HTMLDivElement>(null);
  const [shown, show] = useState({ step: d.step, take: d.take, replaced: false });
  const held = useRef<Countdown | null>(null);
  const pending = useRef<string>();
  const { step, take, reduced, paused, settled, playing } = d;
  const changing = shown.step !== step || shown.take !== take;

  useLayoutEffect(() => {
    if (!changing || leaving) {
      held.current = null;
      pending.current = undefined;
      return;
    }
    const root = host.current;
    // A tab tapped while paused should appear immediately. Pausing an
    // existing manual switch should hold the sheet where it is.
    const target = [step, take, playing].join('/');
    if (reduced || !settled || (paused && !playing && pending.current !== target) || !root?.animate) {
      show({ step, take, replaced: true });
      return;
    }
    if (paused) return;
    pending.current = target;
    // The real tabs respond immediately. One short withdrawal serves all
    // intervening keypresses, then we present just the latest selection.
    return runCountdown(held, 'withdraw', layerTiming.withdraw, () => {
      show({ step, take, replaced: true });
    });
  }, [changing, step, take, reduced, paused, settled, playing, leaving]);

  // Unfold the actual Runtime plate into the incoming film tray. Both
  // illustrations share stage coordinates. Read layout offsets rather
  // than the tray’s temporarily clipped and scaled entrance bounds.
  useLayoutEffect(() => {
    const stack = host.current;
    if (!leaving || reduced || !stack) return;
    const runtime = stack.querySelector<HTMLElement>('.j-runtime');
    const film = stack.closest('.j-stage')?.querySelector<HTMLElement>('.j-lakes');
    if (!runtime?.animate || !film?.offsetWidth || !runtime.offsetWidth || !runtime.offsetHeight) return;
    const x =
      film.offsetLeft +
      film.offsetWidth / 2 -
      (stack.offsetLeft + runtime.offsetLeft + runtime.offsetWidth / 2);
    const y =
      film.offsetTop +
      film.offsetHeight / 2 -
      (stack.offsetTop + runtime.offsetTop + runtime.offsetHeight / 2);
    const w = film.offsetWidth / runtime.offsetWidth;
    const h = film.offsetHeight / runtime.offsetHeight;
    runtime.dataset.lifting = '';
    const lift = runtime.animate(
      [
        {
          transform: getComputedStyle(runtime).transform,
          borderRadius: getComputedStyle(runtime).borderRadius,
        },
        {
          offset: 0.68,
          borderRadius: `${14 / w}px / 14px`,
          transform: `translate(${x}px, ${y + (film.offsetHeight - runtime.offsetHeight) / 2}px) scale(${w},1)`,
        },
        {
          transform: `translate(${x}px, ${y}px) scale(${w},${h})`,
          borderRadius: `${14 / w}px / ${14 / h}px`,
        },
      ],
      { duration: 645, fill: 'both', easing: 'cubic-bezier(.46,0,.19,1)' },
    );
    return () => {
      lift.cancel();
      delete runtime.dataset.lifting;
    };
  }, [leaving, reduced]);

  return { host, ...shown, withdrawing: changing && !leaving };
}

// Five distinct touches, with the last one down before the first trim.
const lead = 115;
const interval = 170;
const flight = 690;
// Lift five proofs, join their edges, then reveal a clip on each beat.
const proofInterval = 45;
const alignStart = lead + 4 * proofInterval;
const alignEnd = alignStart + 530;
const clipInterval = 130;
const clipArrival = (index: number) => alignEnd + 45 + index * clipInterval;
// Retain the last cell through its entire selection ring (370 ms).
export const spliceDuration = lead + 4 * interval + flight + 380;

function frameIn(box: DOMRect, bounds: DOMRect) {
  return {
    x: box.left + box.width / 2 - bounds.left,
    y: box.top + box.height / 2 - bounds.top,
    width: box.width,
    height: box.height,
  };
}
type Aperture = ReturnType<typeof frameIn>;

function ease(t: number) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

function project(print: HTMLElement, start: Aperture, end: Aperture, anchor: Aperture, t: number) {
  const move = ease((t - 0.15) / 0.85);
  const lift = ease(t / 0.18) * (1 - ease((t - 0.18) / 0.46));
  const drop = move * (end.y - start.y) - lift * Math.min(16, 0.15 * start.height);
  const swing = ease((t - 0.19) / 0.76) * (end.x - start.x);
  const tilt = Math.sign(end.x - start.x) * lift * 1.8;

  // Keep the original framing through takeoff. Open the portrait's
  // banks into the real clip's crop without stretching the reflection.
  const crop = ease((t - 0.34) / 0.66);
  // Two staggered rows of landscapes must narrow before their paths
  // cross. Portraits stay full size until they clear the contact sheet.
  const narrow = start.width > start.height ? ease((t - 0.15) / 0.36) : crop;
  const width = start.width + (end.width - start.width) * narrow;
  const height = start.height + (end.height - start.height) * crop;
  drawPrint(print, { x: start.x + swing, y: start.y + drop, width, height }, anchor, crop, tilt, lift);
}

function drawPrint(
  print: HTMLElement, { x, y, width, height }: Aperture, anchor: Aperture, crop: number, tilt = 0, lift = 0,
) {
  const scale = Math.max(width / 320, height / 180);
  const trim = Math.max(0, 90 - height / scale / 2);
  const edge = Math.max(0, 160 - width / scale / 2);
  print.style.setProperty('--drop-x', x - anchor.x + 'px');
  print.style.setProperty('--drop-y', y - anchor.y + 'px');
  print.style.setProperty('--window', `inset(${trim}px ${edge}px round ${(7 - crop) / scale}px)`);
  print.style.transform = `rotate(${tilt}deg) scale(${scale * (1 + lift * 0.05)})`;
}

// The phone's proofs already sit on the future edit's centreline.
// Express the actual clip in the settled strip, so the travelling ruler
// underneath cannot pull the photo down and then carry it back up.
function stripTarget(stage: HTMLElement): Aperture {
  const { width, height, poses } = journeyScene(stage, EDIT, true);
  const [x, y, w, h] = poses.timeline;
  return { x: x * width, y: y * height, width: w * width, height: h * height };
}

function inSettledStrip(cell: HTMLElement, strip: HTMLElement, target: Aperture): Aperture {
  // Native offsets ignore both the strip's transform and the row's
  // counter-scale. Measure once and let the paper open behind the shots.
  const { x, y } = relativeOffset(cell, strip);
  const sx = target.width / strip.offsetWidth;
  const sy = target.height / strip.offsetHeight;
  const width = cell.offsetWidth * sx;
  const height = cell.offsetHeight * sy;
  return {
    x: target.x - target.width / 2 + (x + strip.clientLeft) * sx + width / 2,
    y: target.y - target.height / 2 + (y + strip.clientTop) * sy + height / 2,
    width, height,
  };
}

function alignPrint(
  print: HTMLElement, start: Aperture, end: Aperture, anchor: Aperture,
  elapsed: number, index: number, twoRows: boolean,
) {
  // One horizontal motion keeps neighbouring edges in shot order. On
  // shorter screens clear both banks before bringing the two rows together.
  const progress = (elapsed - alignStart) / (alignEnd - alignStart);
  const align = ease(progress);
  const travel = twoRows ? ease((progress - 0.3) / 0.7) : align;
  const narrow = twoRows ? ease(progress / 0.45) : align;
  // Only the opening of each crop and its orange landing beat are staggered.
  const open = alignStart + (twoRows ? 160 : 20) + index * 95;
  const crop = ease((elapsed - open) / (alignEnd + index * clipInterval - open));
  drawPrint(print, {
    x: start.x + (end.x - start.x) * align,
    y: start.y + (end.y - start.y) * travel,
    width: start.width + (end.width - start.width) * narrow,
    height: start.height + (end.height - start.height) * crop,
  }, anchor, crop);
}

// Follow the real actions, including a return to a previously cut edit.
export function useSourceHandoff() {
  const carrier = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = carrier.current;
    const site = host?.closest('.astrid-public-site');
    if (!host || !site) return;
    const prints = Array.from(host.querySelectorAll('i'));
    const images = prints.map((print) =>
      host.parentElement?.querySelector<HTMLElement>(`[data-shot="${print.dataset.print}"] .j-image`),
    );
    if (!images.every((image): image is HTMLElement => !!image)) return;
    // On a portrait screen the live shot is enlarged above a fixed row of
    // proofs. Lift from that row so each film departs from its own slot.
    const origins = images.map((image) => {
      const proof = image.closest('.j-shot')?.querySelector<HTMLElement>('.j-proof');
      return proof?.offsetWidth ? proof : image;
    });
    const target = isStackedLayout() && host.parentElement?.offsetWidth ? stripTarget(host.parentElement) : null;
    let timeline: HTMLElement | null = null;
    // A picture stops following its aperture on takeoff. Otherwise
    // the departing gallery pulls the last few flights back up with it.
    const launched: Aperture[] = [];
    let row: Aperture[] | undefined;
    let twoRows = false;
    let frame = 0;
    let cells: HTMLElement[] = [];
    let anchors: Aperture[] = [];
    const total = lead + (prints.length - 1) * interval + flight;
    const mounted = performance.now();
    let firstPaint: number | undefined;
    let rate = 1;
    delete host.dataset.skipped;
    function release() {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', release);
      host?.setAttribute('data-skipped', '');
      host?.removeAttribute('data-ready');
      for (const image of images) image?.removeAttribute('data-departed');
      for (const cell of cells) {
        cell.removeAttribute('data-source-arrival');
        cell.removeAttribute('data-awaiting-print');
      }
    }
    const position = (time?: number) => {
      // Allow the row to finish fitting during the lead-in. Once the
      // first picture should be airborne, let an empty tray close
      // quietly instead of reopening it to catch up with a late row.
      if (!anchors.length && firstPaint === undefined && time !== undefined && time - mounted > lead) {
        release();
        return;
      }
      frame = requestAnimationFrame(position);
      if (!cells.length || cells.some((cell) => !cell.isConnected)) {
        // The lightweight strip owns the landing until the mounted
        // editor takes over. Rebind in place, keeping the flight clock.
        timeline = site.querySelector<HTMLElement>('.j-pending-timeline') ??
          site.querySelector<HTMLElement>('.astrid-timeline-surface');
        const slots = prints.map((print) =>
          timeline?.querySelector<HTMLElement>(`[${ACTION_ID_ATTR}="lake-0${print.dataset.print}"]`),
        );
        if (!slots.every((slot): slot is HTMLElement => !!slot)) return;
        cells = slots;
        anchors = [];
        row = undefined;
      }
      const elapsed = firstPaint === undefined ? 0 : ((time ?? firstPaint) - firstPaint) * rate;
      // The mounted editor can replace its lightweight stand-in. Bind
      // the destination once its tracks have their native sizes, then
      // finish on the actual rendered cells.
      if (target && timeline && !row && elapsed >= lead && timeline.offsetWidth && timeline.offsetHeight) {
        const surface = timeline;
        row = cells.map((cell) => inSettledStrip(cell, surface, target));
      }
      let bounds: DOMRect | undefined;
      const measure = (el: HTMLElement) => frameIn(el.getBoundingClientRect(), bounds ??= host.getBoundingClientRect());
      const starts = origins.map((origin, i) => launched[i] ?? measure(origin));
      // On a slow paint, the CSS ruler can still be in transit at
      // alignEnd. Never chase it down and back up. Keep aiming at the
      // final slots and exchange the prints only once the lane arrives.
      const ends = row ?? cells.map(measure);
      const aligned = !row || elapsed < alignEnd || Math.abs(measure(cells[0]).y - row[0].y) <= 2;
      if ([...starts, ...ends].some((box) => !box.width || !box.height)) {
        row = undefined;
        return;
      }
      if (!anchors.length) {
        if (target) {
          twoRows = starts.some((box) => Math.abs(box.y - starts[0].y) > 2);
        }
        const posters = cells.map((cell) => {
          const poster = getComputedStyle(cell);
          return [poster.getPropertyValue('--j-shot'), poster.getPropertyValue('--j-lake-preview')];
        });
        anchors = ends;
        prints.forEach((print, i) => {
          print.style.left = anchors[i].x + 'px';
          print.style.top = anchors[i].y + 'px';
          print.style.setProperty('--j-shot', posters[i][0]);
          print.style.setProperty('--j-lake-preview', posters[i][1]);
          cells[i].dataset.sourceArrival =
            images[i].closest('.j-shot')?.getAttribute('data-landed') === 'true' ? 'held' : 'new';
        });
        host.dataset.ready = 'true';
      }
      // The document clock still points at the previous paint during
      // a heavy chapter change. Start on our first real frame and fit
      // the full sequence into whatever time remains before retirement.
      if (time !== undefined && firstPaint === undefined) {
        firstPaint = time;
        const remaining = total - Math.max(0, time - mounted);
        if (!target) rate = total / Math.max(300, remaining);
      }
      prints.forEach((print, i) => {
        const depart = lead + i * (target ? proofInterval : interval);
        const arrive = target ? clipArrival(i) : depart + flight;
        // Even when WebKit coalesces the first several frames, give
        // every print a visible takeoff before handing over its image.
        const landed = elapsed >= arrive && !!launched[i] && (aligned || elapsed >= total);
        images[i].toggleAttribute('data-departed', elapsed > depart);
        cells[i].toggleAttribute('data-awaiting-print', !landed);
        print.toggleAttribute('data-flying', elapsed > depart && !landed);
        if (landed) return;
        if (elapsed > depart) launched[i] = starts[i];
        if (target) {
          alignPrint(print, starts[i], ends[i], anchors[i], elapsed, i, twoRows);
        } else {
          const progress = (elapsed - depart) / flight;
          // Spend a frame in each exact aperture. Even on a phone still
          // moving the row, the last frame sits on the receiving action.
          const travel = Math.max(0, Math.min(1, (progress - 0.045) / 0.88));
          project(print, starts[i], ends[i], anchors[i], travel);
        }
      });
      if (elapsed >= total && !prints.some(print => print.hasAttribute('data-flying'))) cancelAnimationFrame(frame);
    };
    window.addEventListener('resize', release);
    position();
    return release;
  }, []);
  return carrier;
}
