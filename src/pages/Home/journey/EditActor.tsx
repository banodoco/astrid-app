import { beatCuts } from './beatCuts';
import { measureJourneyLayout } from './useJourneyParallax';
import { EDIT } from './JourneyContext';
import { editResultDelay, delayFor } from './journeyMotion';
import {
  ARRANGED_SECONDS,
  ENDING_RETIME,
  HOLD_SECONDS,
  OPENING_SECONDS,
  ROUGH_SECONDS,
  SCORE_SECONDS,
  SHOT_SECONDS,
  mixAt,
} from './journeyTiming';
import { useLayoutEffect, useRef } from 'react';
import { ACTION_ID_ATTR } from '@/tools/video-editor/lib/timeline-dom.ts';
import './EditActor.css';

type Props = { step: number; paused: boolean; reduced: boolean; retiring: boolean };

export function EditActor({ step, paused, reduced, retiring }: Props) {
  const layer = useRef<HTMLDivElement>(null);
  const cuts = useRef<ReturnType<typeof beatCuts> | null>(null);
  const cutting = step === 3 && !reduced;

  useLayoutEffect(() => {
    if (paused) cuts.current?.pause();
    else cuts.current?.resume();
  }, [paused]);

  useLayoutEffect(() => {
    // Release the live cuts and observers immediately. The final pointer
    // keeps its registered position just long enough to pull away.
    if (retiring) return;
    const host = layer.current;
    const timeline = host
      ?.closest('.astrid-public-site')
      ?.querySelector<HTMLElement>('.astrid-timeline-surface');
    if (!host || !timeline) return;
    cuts.current = cutting ? beatCuts(host) : null;
    host.style.setProperty('--edit-dwell', (delayFor(EDIT, step) ?? 0) + 'ms');
    const rhythm = host.parentElement?.querySelector<HTMLElement>('.j-rhythm');
    host.parentElement?.style.setProperty('--edit-credit', editResultDelay(step) + 'ms');
    host.parentElement?.style.setProperty('--edit-note', HOLD_SECONDS + 's');

    // During a trim the actual clip edge is the cursor's anchor. A separate
    // left transition can start a frame late and freeze there on Pause.
    const trimId = step === 1 ? 'lake-01' : step === 6 ? 'lake-05' : null;
    const hand = host.querySelector<HTMLElement>('.j-hand');
    const tail = host.querySelector<HTMLElement>('.j-tail');
    let edge: HTMLElement | null = null;
    let beat = 0;
    let edgeOrigin = 0;
    let edgeScale = 1;
    const followEdge = () => {
      if (!edge || !hand) return;
      // Follow the live clip in its own coordinate system. A tilted
      // rectangle's rightmost corner is no longer the trim handle.
      const current = getComputedStyle(edge);
      const right = edgeOrigin + edgeScale * (parseFloat(current.left) + parseFloat(current.width));
      // This callback follows layout. Move only the painted hand, so
      // measuring the live trim does not trigger a second layout pass.
      hand.style.translate = right + 'px';
      // The editor can adopt the new out point a frame after the gesture.
      // Keep the fill between the fixed beat and the actual moving edge.
      if (tail) tail.style.width = Math.max(0, right - beat) + 'px';
    };
    const trim = trimId ? new ResizeObserver(followEdge) : null;

    const measure = () => measureJourneyLayout(host, () => {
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
        if (slot === edge) {
          edgeOrigin = rect.left - stage.left - scale * parseFloat(current.left);
          edgeScale = scale;
        }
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
      const first = box('lake-01');
      const second = box('lake-02');
      const third = box('lake-03');
      const fourth = box('lake-04');
      const last = box('lake-05');
      const audio = box('music');
      if (!first || !second || !third || !fourth || !last || !audio) return;
      // The visitor's first cut stays fixed. Move the next three seams,
      // taking the entire fifth shot along with the last one.
      cuts.current?.update([second.slot, third.slot, fourth.slot, last.slot], audio.slot);
      const span = (audio.right - audio.center) * 2;
      const hold = (span * HOLD_SECONDS) / SCORE_SECONDS;
      beat = audio.right - hold;
      if (cutting && rhythm?.offsetWidth) {
        // Short windows hide the times. Leave from the panel edge there.
        const label = rhythm.querySelector<HTMLElement>('.j-edit-score span');
        const origin = label?.offsetHeight ? label : rhythm;
        const bottom = origin.getBoundingClientRect().bottom - stage.top;
        host.style.setProperty('--edit-drop', px(Math.max(0, first.top - bottom - 6)));
      }
      const at = (seconds: number) => audio.right - span + (span * seconds) / SCORE_SECONDS;
      const anchors = {
        first: first.right,
        incoming: 2 * second.center - second.right,
        middle: fourth.right,
        retimeStart: third.right,
        fade: (span / SCORE_SECONDS) * mixAt(step).fade,
        last: last.right,
        beat,
        hold,
        cutA: second.right,
        cutB: third.right,
        cutC: fourth.right,
        beforeA: at(OPENING_SECONDS + SHOT_SECONDS),
        beforeB: at(OPENING_SECONDS + 2 * SHOT_SECONDS),
        beforeC: at(OPENING_SECONDS + 3 * SHOT_SECONDS),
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
    });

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
      if (trim) hand?.style.removeProperty('translate');
      resize.disconnect();
      changes.disconnect();
      timeline.removeEventListener('transitionend', settle);
    };
  }, [step, cutting, retiring]);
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
              {ENDING_RETIME.sourceSeconds}s → {ENDING_RETIME.sourceSeconds / ENDING_RETIME.speed}s ·{' '}
              {ENDING_RETIME.speed}×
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
              ? `You · −${ROUGH_SECONDS - ARRANGED_SECONDS} s`
              : step === 4
                ? `You · ${Math.round(mixAt(step).volume * 100)}%`
                : 'You'}
            {step === 6 && <b> · +{HOLD_SECONDS} s</b>}
          </span>
        </div>
      </div>
      {(step === 2 || step === 3 || step === 5) && (
        <div key={step} className={cutting ? 'j-agent-cursor j-cut-pass' : 'j-agent-cursor'}>
          <svg width="26" height="28" viewBox="0 0 26 28">
            <path
              d="M2 2 23 14 14 15 10 24Z"
              fill="var(--j-orange)"
              stroke="#fff9ee"
              strokeWidth="2.1"
              strokeLinejoin="round"
            />
          </svg>
          <span>Astrid</span>
        </div>
      )}
      {cutting &&
        ['first', 'middle', 'last'].map((edge) => <div key={edge} className={'j-blade j-blade-' + edge} />)}
    </div>
  );
}
