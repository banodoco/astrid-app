import { useLayoutEffect, useRef, useState } from 'react';
import { type Countdown, runCountdown } from './journeyMotion';
import type { Director } from './useJourneyDirector';

// The result's paper, the mink and the Runtime controls survive the change.
// Capture the paper just before replacing its contents, never on a frame loop.
function measure(root: HTMLElement) {
  const panel = root.querySelector<HTMLElement>('.j-window')!;
  const mink = root.querySelector<HTMLElement>('.j-worker')!;
  const title = root.querySelector<HTMLElement>('.j-extension-title')!;
  const view = root.querySelector('.j-view:not([hidden])');
  const trace = (view ?? root.querySelector('.j-wave'))?.getBoundingClientRect();
  const controls = Array.from(root.querySelectorAll<HTMLElement>('.j-runtime > :not(.j-model-slot, svg)'));
  return {
    panel: panel.getBoundingClientRect(),
    title: title.getBoundingClientRect(),
    // Midpoint of the projected score, then the flat SVG's centre line.
    score: trace && { x: trace.x + trace.width / 2, y: trace.y + trace.height * (view ? 0.63 : 0.5) },
    mink: mink.getBoundingClientRect(),
    controls: controls.filter((item) => item.offsetWidth).map((item) => [item, item.offsetLeft] as const),
  };
}

function move(root: HTMLElement, from: ReturnType<typeof measure>) {
  const to = measure(root);
  const panel = root.querySelector<HTMLElement>('.j-window')!;
  const mink = root.querySelector<HTMLElement>('.j-worker')!;
  const ease = { duration: 300, easing: 'cubic-bezier(0.5, 0, 0.15, 1)' };
  const moves: Animation[] = [];
  if (to.panel.width && to.panel.height && from.panel.width && from.panel.height) {
    const x = from.panel.left - to.panel.left;
    const y = from.panel.top - to.panel.top;
    const w = from.panel.width / to.panel.width;
    const h = from.panel.height / to.panel.height;
    if (x || y || w !== 1 || h !== 1) {
      moves.push(
        panel.animate(
          [{ transform: `translate(${x}px, ${y}px) scale(${w}, ${h})` }, { transform: 'none' }],
          ease,
        ),
      );
    }
    // Invert the sheet's first frame. Keep the tool name readable and
    // let the score unfold from its last position, even on a quick return.
    const pin = (a: { x: number; y: number }, b: typeof a) => {
      const dx = (a.x - from.panel.x) / w - (b.x - to.panel.x);
      const dy = (a.y - from.panel.y) / h - (b.y - to.panel.y);
      return `translate(${dx}px, ${dy}px)`;
    };
    const title = root.querySelector('.j-extension-title')!;
    const start = `${pin(from.title, to.title)} scale(${1 / w}, ${1 / h})`;
    moves.push(title.animate([{ transform: start }, { transform: 'none' }], ease));

    const score = root.querySelector('.j-view:not([hidden]), .j-wave');
    if (score && to.score) {
      const offset = from.score ? pin(from.score, to.score) : 'translate(0, 0)';
      const opening = score.matches('.j-wave')
        ? { transform: `${offset} rotate(6deg) scale(0.8, 0.34)` }
        : { transform: offset, clipPath: 'inset(50% 0 24% round 8px)' };
      moves.push(score.animate([opening, { transform: 'none', clipPath: 'inset(0 round 8px)' }], ease));
    }
  }
  // A pinned example has all its results already.
  const pinned = !!root.closest('[data-live="false"]');
  const content = pinned ? '.j-window > code, .j-stamp, .j-code' : '.j-code';
  for (const item of root.querySelectorAll(content)) {
    moves.push(
      item.animate(
        [
          { clipPath: 'inset(0 100% 0 0 round 5px)', translate: '8px 0' },
          { clipPath: 'inset(-2px round 5px)', translate: '0px 0' },
        ],
        { delay: 160, duration: 210, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' },
      ),
    );
  }
  if (to.mink.width && from.mink.width) {
    const x = from.mink.left - to.mink.left;
    const y = from.mink.top - to.mink.top;
    moves.push(
      mink.animate(
        [
          { transform: `translate(${x}px, ${y}px)` },
          { transform: `translate(${x / 2}px, ${y / 2 - 7}px)` },
          { transform: 'none' },
        ],
        ease,
      ),
    );
  }
  // These offsets are measured in the local axes of the tilted plate.
  for (const [item, left] of from.controls) {
    const delta = left - item.offsetLeft;
    if (delta && item.offsetWidth) {
      moves.push(item.animate([{ translate: delta + 'px' }, { translate: 'none' }], ease));
    }
  }
  return () => moves.forEach((animation) => animation.cancel());
}

export function useExampleHandoff(d: Director, leaving: boolean) {
  const host = useRef<HTMLDivElement>(null);
  const [shown, show] = useState({ step: d.step, take: d.take });
  const held = useRef<Countdown | null>(null);
  const pending = useRef<string>();
  const before = useRef<ReturnType<typeof measure>>();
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
      before.current = measure(root);
      show({ step, take });
    });
  }, [changing, step, take, reduced, paused, settled, playing, leaving]);

  useLayoutEffect(() => {
    const saved = before.current;
    before.current = undefined;
    if (!reduced && saved && host.current) return move(host.current, saved);
  }, [shown, reduced]);

  return { host, ...shown, withdrawing: changing && !leaving };
}
