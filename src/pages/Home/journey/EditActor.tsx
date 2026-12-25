import { mixAt } from './journeyTiming';
import { useLayoutEffect, useRef } from 'react';
import { ACTION_ID_ATTR } from '@/tools/video-editor/lib/timeline-dom.ts';
import './EditActor.css';

type Props = { step: number; paused: boolean; reduced: boolean };

export function EditActor({ step, paused, reduced }: Props) {
  const layer = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const host = layer.current;
    const timeline = host
      ?.closest('.astrid-public-site')
      ?.querySelector<HTMLElement>('.astrid-timeline-surface');
    if (!host || !timeline) return;

    // During a trim the actual clip edge is the cursor's anchor. A separate
    // left transition can start a frame late and freeze there on Pause.
    const trimId = step === 1 ? 'light-study-01' : step === 6 ? 'light-study-03' : null;
    const hand = host.querySelector<HTMLElement>('.j-hand');
    let edge: HTMLElement | null = null;
    const followEdge = () => {
      if (!edge || !hand) return;
      hand.style.left = edge.getBoundingClientRect().right - host.getBoundingClientRect().left + 'px';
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
      const unit = (window.innerWidth < 1100 || dpr < 2 ? 2 : 3) / dpr;
      const anchors = {
        unit,
        first: first.right,
        middle: middle.right,
        // The incoming transition occupies its own pre-roll inside the
        // preceding shot. Measure against the complete 28-second music lane.
        fade: (((audio.right - audio.center) * 2) / 28) * mixAt(step).fade,
        last: last.right,
        carry: middle.center,
        watch: lake?.center ?? middle.center,
        source: lake ? lake.top + lake.height * (window.innerWidth <= 640 ? 0.88 : 0.52) : first.top,
        rail: first.top,
        depth: first.height,
        music: audio.center,
        level: audio.top + audio.height * 0.4,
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
      trim?.disconnect();
      if (trim) hand?.style.removeProperty('left');
      resize.disconnect();
      changes.disconnect();
      timeline.removeEventListener('transitionend', settle);
    };
  }, [step]);

  const cutting = step === 3 && !reduced;
  return (
    <div
      ref={layer}
      className="j-edit-actors"
      aria-hidden="true"
      data-cue={step}
      data-ambient={step > 6}
      data-paused={paused}
      data-reduced={reduced}
    >
      {step >= 5 && (
        <>
          <div className="j-stretch">
            <span>0.6×</span>
          </div>
          <div className="j-crossfade" />
        </>
      )}
      <div className="j-hand">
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
          <span>You</span>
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
