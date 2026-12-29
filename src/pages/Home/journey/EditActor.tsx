import { beatCuts } from './beatCuts';
import { EDIT } from './JourneyContext';
import { captionDelay, delayFor } from './journeyMotion';
import { ARRANGED_SECONDS, JOURNEY_DOWNBEATS, MIDDLE_RETIME, SCORE_SECONDS, mixAt } from './journeyTiming';
import { useLayoutEffect, useRef } from 'react';
import { ACTION_ID_ATTR } from '@/tools/video-editor/lib/timeline-dom.ts';
import './EditActor.css';

type Props = { step: number; paused: boolean; reduced: boolean };
const holdSeconds = SCORE_SECONDS - JOURNEY_DOWNBEATS[2];

export function EditActor({ step, paused, reduced }: Props) {
  const layer = useRef<HTMLDivElement>(null);
  const cuts = useRef<ReturnType<typeof beatCuts> | null>(null);
  const cutting = step === 3 && !reduced;

  useLayoutEffect(() => {
    if (paused) cuts.current?.pause();
    else cuts.current?.resume();
  }, [paused]);

  useLayoutEffect(() => {
    const host = layer.current;
    const timeline = host
      ?.closest('.astrid-public-site')
      ?.querySelector<HTMLElement>('.astrid-timeline-surface');
    if (!host || !timeline) return;
    cuts.current = cutting ? beatCuts(host) : null;
    host.style.setProperty('--edit-dwell', (delayFor(EDIT, step) ?? 0) + 'ms');
    const rhythm = host.parentElement?.querySelector<HTMLElement>('.j-rhythm');
    host.parentElement?.style.setProperty('--edit-credit', captionDelay(step) + 'ms');
    host.parentElement?.style.setProperty('--edit-note', holdSeconds + 's');
    rhythm?.style.setProperty('--edit-volume', String(mixAt(step).volume));

    // During a trim the actual clip edge is the cursor's anchor. A separate
    // left transition can start a frame late and freeze there on Pause.
    const trimId = step === 1 ? 'light-study-01' : step === 6 ? 'light-study-03' : null;
    const hand = host.querySelector<HTMLElement>('.j-hand');
    const tail = host.querySelector<HTMLElement>('.j-tail');
    let edge: HTMLElement | null = null;
    let beat = 0;
    const followEdge = () => {
      if (!edge || !hand) return;
      const right = edge.getBoundingClientRect().right - host.getBoundingClientRect().left;
      hand.style.left = right + 'px';
      // The editor can adopt the new out point a frame after the gesture.
      // Keep the fill between the fixed beat and the actual moving edge.
      if (tail) tail.style.width = Math.max(0, right - beat) + 'px';
    };
    const trim = trimId ? new ResizeObserver(followEdge) : null;

    const measure = () => {
      const stage = host.getBoundingClientRect();
      if (!stage.width || !timeline.offsetWidth) return;
      const scale = timeline.getBoundingClientRect().width / timeline.offsetWidth;
      const dpr = window.devicePixelRatio || 1;
      const px = (value: number) => Math.round(value * dpr) / dpr + 'px';
      const box = (id: string) => {
        const slot = timeline.querySelector<HTMLElement>(`[${ACTION_ID_ATTR}="${id}"]`);
        if (!slot) return;
        if (trim && id === trimId && slot !== edge) {
          trim.disconnect();
          edge = slot;
          trim.observe(slot);
        }
        // A CSS transition may be in flight. Inline styles hold its destination.
        const rect = slot.getBoundingClientRect();
        const current = getComputedStyle(slot);
        const left =
          rect.left - stage.left + scale * (parseFloat(slot.style.left) - parseFloat(current.left));
        const width = scale * parseFloat(slot.style.width);
        return {
          slot,
          right: left + width,
          center: left + width / 2,
          top: rect.top - stage.top,
          height: rect.height,
        };
      };
      const first = box('light-study-01');
      const middle = box('light-study-02');
      const last = box('light-study-03');
      const lake = box('lake-05');
      const audio = box('music');
      if (!first || !middle || !last || !audio) return;
      cuts.current?.update([first.slot, middle.slot, last.slot], audio.slot);
      const pixels = window.innerWidth < 1100 || dpr < 2 ? 2 : 3;
      const span = (audio.right - audio.center) * 2;
      const hold = (span * holdSeconds) / SCORE_SECONDS;
      beat = audio.right - hold;
      // The tool and the cut list share one horizontal clock. Offset from
      // the panel's padding edge, independent of chat and its vertical fold.
      if (rhythm && rhythm.offsetWidth) {
        const zero = audio.right - span - rhythm.offsetLeft - rhythm.clientLeft;
        rhythm.style.setProperty('--edit-zero', px(zero));
        rhythm.style.setProperty('--edit-width', px(span));
        rhythm.style.setProperty('--edit-hold', px(hold));
        if (cutting) {
          // Short windows hide the times. Leave from the panel edge there.
          const label = rhythm.querySelector<HTMLElement>('.j-edit-score span');
          const origin = label?.offsetHeight ? label : rhythm;
          const bottom = origin.getBoundingClientRect().bottom - stage.top;
          host.style.setProperty('--edit-drop', px(Math.max(0, first.top - bottom - 6)));
        }
      }
      const anchors = {
        unit: pixels / dpr,
        // The running strip was drawn at twice the seated sprite's
        // resolution. Keep her height and her physical pixels consistent.
        stride: Math.ceil(pixels / 2) / dpr,
        first: first.right,
        incoming: 2 * middle.center - middle.right,
        middle: middle.right,
        // The incoming transition occupies its own pre-roll inside the
        // preceding shot. Measure against the complete 28-second music lane.
        fade: (span / SCORE_SECONDS) * mixAt(step).fade,
        last: last.right,
        beat,
        hold,
        carry: middle.center,
        watch: lake?.center ?? middle.center,
        source: lake ? lake.top + lake.height * (window.innerWidth <= 640 ? 0.88 : 0.52) : first.top,
        rail: first.top,
        depth: first.height,
        guide: audio.top - first.top + 2,
        music: audio.center,
        span,
        score: audio.top + audio.height - first.top,
        // The music strip scales around its centre. Drag its upper edge.
        level: audio.top + (audio.height * (1 - mixAt(step).volume)) / 2,
      };
      followEdge();
      for (const [name, value] of Object.entries(anchors))
        host.style.setProperty('--edit-' + name, px(value));
      host.dataset.ready = 'true';
    };

    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(host);
    resize.observe(timeline);
    const changes = new MutationObserver((records) => {
      if (
        records.some(
          ({ target, addedNodes }) =>
            (target instanceof Element && target.matches('[data-action-id], [data-journey-timeline]')) ||
            [...addedNodes].some(
              (node) =>
                node instanceof Element &&
                (node.matches('[data-action-id]') || node.querySelector('[data-action-id]')),
            ),
        )
      )
        measure();
    });
    changes.observe(timeline, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['style', 'data-version'],
    });
    const settle = (event: TransitionEvent) => {
      if (event.target === timeline && event.propertyName === 'transform') measure();
    };
    timeline.addEventListener('transitionend', settle);
    return () => {
      cuts.current?.cancel();
      cuts.current = null;
      trim?.disconnect();
      if (trim) hand?.style.removeProperty('left');
      resize.disconnect();
      changes.disconnect();
      timeline.removeEventListener('transitionend', settle);
    };
  }, [step, cutting]);
  return (
    <div
      ref={layer}
      className="j-edit-actors"
      aria-hidden="true"
      data-cue={step}
      data-paused={paused}
      data-reduced={reduced}
    >
      {step <= 2 && <div className="j-trim-gap" />}
      {step >= 5 && (
        <>
          <div className="j-stretch">
            <span>
              {MIDDLE_RETIME.sourceSeconds}s → {MIDDLE_RETIME.sourceSeconds / MIDDLE_RETIME.speed}s ·{' '}
              {MIDDLE_RETIME.speed}×
            </span>
          </div>
          <div className="j-crossfade">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none">
              <path d="M0 0L100 100M0 100L100 0" vectorEffect="non-scaling-stroke" />
            </svg>
          </div>
        </>
      )}
      {step >= 6 && (
        <>
          <div className="j-tail" />
          <div className="j-note-decay" />
        </>
      )}
      <div className="j-hand">
        {step === 4 && !reduced && <div className="j-gain" />}
        <div key={step} className="j-pointer">
          <svg width="26" height="28" viewBox="0 0 26 28">
            <path
              d="M2 2 23 14 14 15 10 24Z"
              fill="#171410"
              stroke="#fff9ee"
              strokeWidth="2.4"
              strokeLinejoin="round"
            />
          </svg>
          <span>
            {step === 1
              ? `You · −${SCORE_SECONDS - ARRANGED_SECONDS} s`
              : step === 4
                ? `You · ${Math.round(mixAt(step).volume * 100)}%`
                : 'You'}
            {step === 6 && <b> · +{holdSeconds} s</b>}
          </span>
        </div>
      </div>
      <div key={step} className="j-mink-anchor">
        <div className="j-mink-sit">
          {step === 1 && !reduced && <i className="j-notice" />}
          {cutting && <img className="j-snip" src="/astrid-north-star-adapt-snap.png" alt="" />}
        </div>
        {!reduced && [2, 3, 5].includes(step) && <div className="j-mink-dash" />}
      </div>
      {cutting &&
        ['first', 'middle', 'last'].map((edge) => <div key={edge} className={'j-blade j-blade-' + edge} />)}
    </div>
  );
}
