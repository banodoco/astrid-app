import { useLayoutEffect, useRef, useState } from 'react';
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
      : d.section === 2 && d.step === 0 && !d.settled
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
