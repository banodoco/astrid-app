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
    return runCountdown(held, 'withdraw', 150, () => {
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

export function measureLakePrint(bounds: DOMRect, start: DOMRect, end: DOMRect, slot: Element) {
  // Always project an undistorted 16:9 master. The two masks are
  // center crops, even when the editor has very short, wide rows.
  const width = Math.max(end.width, (end.height * 16) / 9);
  const height = (width * 9) / 16;
  const scale = start.height / height;
  const x = end.left + end.width / 2;
  const y = end.top + end.height / 2;
  const values = {
    x: start.left + start.width / 2 - x,
    y: start.top + start.height / 2 - y,
    left: x - bounds.left - width / 2,
    top: y - bounds.top - height / 2,
    width,
    height,
    crop: Math.max(0, (width - start.width / scale) / 2),
    edge: (width - end.width) / 2,
    trim: (height - end.height) / 2,
  };
  const poster = getComputedStyle(slot);
  const wide = poster.getPropertyValue('--j-shot');
  const preview = poster.getPropertyValue('--j-lake-preview');
  // Read the whole row before positioning a batch of prints.
  return (host: HTMLElement) => {
    host.style.setProperty('--j-shot', wide);
    host.style.setProperty('--j-lake-preview', preview);
    for (const [name, value] of Object.entries(values)) {
      host.style.setProperty('--drop-' + name, value + 'px');
    }
    host.style.setProperty('--drop-scale', String(scale));
    host.style.setProperty('--drop-tilt', Math.sign(values.x) * -2 + 'deg');
  };
}

// The tray closes on entry to Edit. Transfer all five apertures to the
// actual Source cells, including the ones already filled while rendering.
export function useSourceHandoff(landed: number) {
  const carrier = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = carrier.current;
    const timeline = host?.closest('.astrid-public-site')?.querySelector('.astrid-timeline-surface');
    if (!host || !timeline) return;
    // Measure against the paint clock. Reading layout on a busy first
    // visit must not consume the flight before a frame can be displayed.
    const now = () => Number(document.timeline?.currentTime ?? 0);
    const started = now();
    const prints = Array.from(host.querySelectorAll('i'));
    const images = prints
      .map((print) =>
        host.parentElement!.querySelector<HTMLElement>(`[data-shot="${print.dataset.print}"] .j-image`),
      )
      .filter((image): image is HTMLElement => !!image);
    if (!images.length || images.length !== prints.length) return;
    const observer = new MutationObserver(place);
    let frame = 0;
    let cells: HTMLElement[] = [];
    function release() {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', release);
      host?.removeAttribute('data-ready');
      for (const cell of cells) {
        delete cell.dataset.sourceArrival;
        cell.style.removeProperty('--arrival');
      }
    }
    function place() {
      if (!host || !timeline) return;
      const slots = prints.map((print) =>
        timeline.querySelector<HTMLElement>(`[${ACTION_ID_ATTR}="lake-0${print.dataset.print}"]`),
      );
      if (!slots.every((slot): slot is HTMLElement => !!slot)) return;
      observer.disconnect();
      const bounds = host.getBoundingClientRect();
      const ends = slots.map((slot) => slot.getBoundingClientRect());
      const starts = images.map((image) => image.getBoundingClientRect());
      if ([...starts, ...ends].some((box) => !box.width || !box.height)) {
        // The freshly mounted editor can publish the nodes one frame
        // before it fits their widths. Retry until the stage retires.
        frame = requestAnimationFrame(place);
        return;
      }
      const setPrint = prints.map((_, i) => measureLakePrint(bounds, starts[i], ends[i], slots[i]));
      // The editor may publish a few frames after the cue. Leave an
      // extra beat for the last cell to open before the tray unmounts.
      const remaining = Math.max(220, 990 - (now() - started));
      const flight = 640;
      const stagger = 80;
      const rate = Math.min(1, remaining / (flight + stagger * (prints.length - 1)));
      cells = slots;
      host.style.setProperty('--flight', flight * rate + 'ms');
      prints.forEach((print, i) => {
        const launch = i * stagger * rate;
        cells[i].dataset.sourceArrival = i < landed ? 'held' : 'new';
        cells[i].style.setProperty('--arrival', launch + (flight - 20) * rate + 'ms');
        setPrint[i](print);
        print.style.setProperty('--launch', launch + 'ms');
        print.style.setProperty('--drop-span', ends[i].left - ends[0].left + 'px');
      });
      host.dataset.ready = 'true';

      // On phones the row grows upwards. Adjust only the destination
      // keyframe, so pictures waiting to lift stay registered in the tray.
      // The five clips have the same size and share one row transform.
      if (window.innerWidth < 1100) {
        const first = slots[0];
        const origin = ends[0];
        const master = Math.max(origin.width, (origin.height * 16) / 9);
        const follow = () => {
          const row = first.getBoundingClientRect();
          const stage = host.getBoundingClientRect();
          if (!row.width || !row.height) return release();
          const x = row.left - stage.left - (origin.left - bounds.left) + (row.width - origin.width) / 2;
          const y = row.top - stage.top - (origin.top - bounds.top) + (row.height - origin.height) / 2;
          const fit = Math.max(row.width, (row.height * 16) / 9) / master;
          host.style.setProperty('--row-x', x + 'px');
          host.style.setProperty('--row-y', y + 'px');
          host.style.setProperty('--row-spread', String(row.width / origin.width - 1));
          host.style.setProperty('--row-scale', String(fit));
          host.style.setProperty('--row-edge', (master - row.width / fit) / 2 + 'px');
          host.style.setProperty('--row-trim', ((master * 9) / 16 - row.height / fit) / 2 + 'px');
          frame = requestAnimationFrame(follow);
        };
        frame = requestAnimationFrame(follow);
      }
    }
    observer.observe(timeline, { childList: true, subtree: true });
    window.addEventListener('resize', release);
    place();
    return release;
  }, [landed]);
  return carrier;
}
