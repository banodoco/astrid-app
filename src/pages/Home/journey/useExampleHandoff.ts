import { useLayoutEffect, useRef, useState } from 'react';
import { ACTION_ID_ATTR } from '@/tools/video-editor/lib/timeline-dom.ts';
import { EXTEND } from './JourneyContext';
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
  const [shown, show] = useState({ step: d.step, take: d.take });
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
      show({ step, take });
      return;
    }
    if (paused) return;
    pending.current = target;
    // The real tabs respond immediately. One short withdrawal serves all
    // intervening keypresses, then we present just the latest selection.
    return runCountdown(held, 'withdraw', layerTiming.withdraw, () => {
      show({ step, take });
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

// Expose the remaining negatives quickly on an early scroll. Each one
// still gets its own lift, descent and touchdown before Edit settles.
const lead = 160;
const interval = 90;
const flight = 730;
export const spliceDuration = lead + 4 * interval + flight + 110;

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
  const scale = Math.max(width / 320, height / 180);
  const trim = Math.max(0, 90 - height / scale / 2);
  const edge = Math.max(0, 160 - width / scale / 2);
  print.style.setProperty('--drop-x', start.x + swing - anchor.x + 'px');
  print.style.setProperty('--drop-y', start.y + drop - anchor.y + 'px');
  print.style.setProperty('--window', `inset(${trim}px ${edge}px round ${(7 - crop) / scale}px)`);
  print.style.transform = `rotate(${tilt}deg) scale(${scale * (1 + lift * 0.05)})`;
}

// The video row moves underneath the prints on phones. Follow all five
// real actions independently, including a return to a previously cut edit.
export function useSourceHandoff(editing: boolean) {
  const carrier = useRef<HTMLDivElement>(null);
  const playhead = useRef<number>();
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
    let frame = 0;
    let cells: HTMLElement[] = [];
    let anchors: Aperture[] = [];
    const total = lead + (prints.length - 1) * interval + flight;
    // Keep progress across a change of direction, including shots that
    // have already touched down or haven't yet left the contact sheet.
    const from = playhead.current ?? (editing ? 0 : total);
    const mounted = performance.now();
    let firstPaint: number | undefined;
    let rate = 1;
    function release() {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', release);
      host?.removeAttribute('data-ready');
      for (const image of images) image?.removeAttribute('data-departed');
      for (const cell of cells) {
        cell.removeAttribute('data-source-arrival');
        cell.removeAttribute('data-awaiting-print');
      }
    }
    const position = (time?: number) => {
      // The lazy editor can mount a frame after the chapter change and
      // publish its fitted widths one frame later. Never hide a tray
      // picture until the corresponding action really exists.
      frame = requestAnimationFrame(position);
      if (!cells.length || cells.some((cell) => !cell.isConnected)) {
        const timeline = site.querySelector('.astrid-timeline-surface');
        const slots = prints.map((print) =>
          timeline?.querySelector<HTMLElement>(`[${ACTION_ID_ATTR}="lake-0${print.dataset.print}"]`),
        );
        if (!slots.every((slot): slot is HTMLElement => !!slot)) return;
        cells = slots;
        anchors = [];
      }
      const bounds = host.getBoundingClientRect();
      const starts = origins.map((image) => frameIn(image.getBoundingClientRect(), bounds));
      const ends = cells.map((cell) => frameIn(cell.getBoundingClientRect(), bounds));
      if ([...starts, ...ends].some((box) => !box.width || !box.height)) return;
      if (!anchors.length) {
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
        rate = total / Math.max(300, remaining);
      }
      const elapsed = firstPaint === undefined ? 0 : ((time ?? firstPaint) - firstPaint) * rate;
      const at = Math.max(0, Math.min(total, from + (editing ? elapsed : -elapsed)));
      playhead.current = at;
      prints.forEach((print, i) => {
        const progress = Math.max(0, Math.min(1, (at - lead - i * interval) / flight));
        images[i].toggleAttribute('data-departed', progress > 0);
        cells[i].toggleAttribute('data-awaiting-print', progress < 1);
        // On the return the video row is empty, so even the shots still
        // waiting in that row are carried by their own measured prints.
        print.toggleAttribute('data-flying', progress > 0 && (!editing || progress < 1));
        if (!editing || progress < 1) {
          // Spend a frame in each exact aperture. Even on a phone still
          // moving the row, the last frame sits on the receiving action.
          const travel = Math.max(0, Math.min(1, (progress - 0.045) / 0.88));
          project(print, starts[i], ends[i], anchors[i], travel);
        }
      });
      if (editing ? at === total : at === 0) cancelAnimationFrame(frame);
    };
    window.addEventListener('resize', release);
    position();
    return release;
  }, [editing]);
  return carrier;
}
