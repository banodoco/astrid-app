import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AudioLines } from 'lucide-react';
import { poseDuration } from './journeyMotion';
import { useJourneyParallax } from './useJourneyParallax';
import { LayerStack } from './LayerStack';
import {
  ARRANGED_SECONDS,
  JOURNEY_DOWNBEATS,
  ROUGH_SECONDS,
  HOLD_SECONDS,
  SCORE_SECONDS,
  waveformPath,
  mixAt,
} from './journeyTiming';
import { GENERATE, EDIT, EXTEND } from './JourneyContext';
import type { Director } from './useJourneyDirector';
import { EditActor } from './EditActor';
import { createLakeStills, LakeTray } from './LakeTray';
import { spliceDuration, useSourceHandoff } from './useExampleHandoff';

const Waveform = memo(function Waveform() {
  const bars = waveformPath({
    count: 112,
    x: 1,
    y: 36,
    spacing: 2.5,
    amplitude: 27,
  });
  return (
    <svg
      className="j-wave"
      viewBox="0 0 280 72"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path className="j-original-level" d={bars} stroke="currentColor" strokeWidth="1.7" />
      <path className="j-bars" d={bars} stroke="currentColor" strokeWidth="1.7" />
      {JOURNEY_DOWNBEATS.map((sec, i) => (
        <g
          key={sec}
          className="j-beat"
          transform={'translate(' + sec * 10 + ' 0)'}
          style={{ '--second': sec, '--i': i } as CSSProperties}
        >
          <path d="M0 68V9M-5 3H5L0 11Z" />
          <circle cy="36" r="5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </g>
      ))}
    </svg>
  );
});

function Edit({ d, retiring }: { d: Director; retiring: boolean }) {
  const { step } = d;
  return (
    <div className="j-edit" data-edit={step}>
      <div className="j-project j-pocket">
        <strong>Light study</strong>
        <span>
          {step < 3
            ? `5 clips · ${step === 2 ? ARRANGED_SECONDS : ROUGH_SECONDS} s`
            : <><span className="j-score-label">Beat-sync · </span>{JOURNEY_DOWNBEATS.join(' / ')} s</>}
        </span>
      </div>
      <div
        className="j-rhythm"
        style={{
          '--edit-volume': mixAt(step).volume,
          '--edit-hold': `${(100 * HOLD_SECONDS) / SCORE_SECONDS}%`,
        } as CSSProperties}
      >
        <strong>
          <AudioLines size={16} />
          Beat-sync
        </strong>
        <div className="j-edit-score">
          <Waveform />
          {step === 6 && <div className="j-note-decay" />}
          {JOURNEY_DOWNBEATS.map((beat, i) => (
            <span
              key={beat}
              style={
                {
                  left: `${(100 * beat) / SCORE_SECONDS}%`,
                  '--i': i,
                } as CSSProperties
              }
            >
              {beat} s
            </span>
          ))}
        </div>
        <small>{step < 3 ? `Music · ${SCORE_SECONDS} s` : '3 downbeats'}</small>
      </div>
      {/* A reduced-motion deep link can arrive before the editor. Its
          zero-delay settle still waits for the real timeline to mount. */}
      {(d.settled || retiring) && (
        <EditActor
          key={'actor-' + d.take}
          step={step}
          reduced={d.reduced || !d.playing}
          paused={d.paused}
          retiring={retiring}
        />
      )}
    </div>
  );
}

type IllustrationProps = {
  d: Director;
  still: ReturnType<typeof createLakeStills>;
  leaving?: boolean;
  fan?: boolean;
};

const Illustration = memo(function Illustration({ d, still, leaving = false, fan = false }: IllustrationProps) {
  // Keep the actual panels mounted for the return path, but stop the
  // camera, media and actors as soon as the chapter loses the stage.
  const frame = leaving
    ? { ...d, paused: true, settled: false }
    : d.section === 5
      ? { ...d, paused: true }
      : d;
  return (
    <div
      className="j-illustration"
      aria-hidden={leaving || d.section !== EXTEND}
      {...(leaving || d.section === 5 ? { inert: '' } : {})}
      data-leaving={leaving}
      data-live={d.playing && !d.reduced}
    >
      {(d.section === EXTEND || d.section === 5) && (
        <LayerStack d={frame} leaving={leaving} />
      )}
      {d.section === GENERATE && <LakeTray key={d.take} d={frame} still={still} />}
      {d.section === EDIT && <Edit d={frame} retiring={fan && leaving && d.settled} />}
    </div>
  );
});

function SourceHandoff() {
  const carrier = useSourceHandoff();
  return (
    <div className="j-source-prints" ref={carrier} aria-hidden="true">
      {Array.from({ length: 5 }, (_, i) => (
        <i key={i} data-print={i + 1} />
      ))}
    </div>
  );
}

export const JourneyStage = memo(function JourneyStage({
  director: d,
  children,
}: {
  director: Director;
  children?: ReactNode;
}) {
  const stage = useRef<HTMLDivElement>(null);
  useJourneyParallax(stage, d);
  const [front, show] = useState(d);
  const [back, retain] = useState<Director>();
  const [opened, markOpened] = useState(false);
  const [still] = useState(createLakeStills);
  const animate = d.active && !d.paused && !d.reduced;
  // One key across Extend and Vision. The browser moves the intact
  // illustration off the page and can return with the same actors.
  const scene = Math.min(4, d.section);
  // Pass the panel that is actually on screen to the next chapter. When
  // a third chapter interrupts a pair, only the older panel retires.
  // A tray still folded into the opening can go straight back home, but
  // shouldn't pop open over Edit just to supply five departing pictures.
  const turning = Math.min(4, front.section) !== scene;
  const canFold = front.settled || opened || (front.section === GENERATE && scene === 1);
  const previous = canFold && front.section !== 1 && front.section !== 5 ? front : undefined;
  const outgoing = animate ? (turning ? previous : back) : undefined;
  const fan =
    (outgoing?.section === EDIT && scene === EXTEND) ||
    (outgoing?.section === EXTEND && scene === EDIT);
  // The editor and illustration are siblings. Share their brief handoff
  // directly so a new chat message needn't restyle every inspector child.
  useLayoutEffect(() => {
    if (!fan) return;
    const site = stage.current?.closest('.astrid-public-site');
    site?.setAttribute('data-stage-fan', '');
    return () => site?.removeAttribute('data-stage-fan');
  }, [fan]);
  const splice =
    outgoing?.section === GENERATE && scene === EDIT
      ? 'edit'
      : outgoing?.section === EDIT && scene === GENERATE
        ? 'generate'
        : undefined;
  // The gallery is a sibling of the editor. It crosses the monitor in
  // App and passes behind chat in Agent. The ruler masks it in both.
  // Follow that edge only while the two panels are actually exchanging.
  const exchanging =
    animate && (scene === GENERATE ? !d.settled : scene === 1 && outgoing?.section === GENERATE);
  useLayoutEffect(() => {
    const host = stage.current;
    if (!host || !exchanging) return;
    const from = host.closest<HTMLElement>('[data-journey]')?.dataset.journeyFrom;
    if (Number(from) !== (scene === 1 ? GENERATE : 1)) return;
    const paper = host.querySelector<HTMLElement>('.j-illustration:has(> .j-tray)');
    const strip = host.previousElementSibling?.querySelector<HTMLElement>('.astrid-timeline-surface');
    if (!paper || !strip) return;
    let frame = 0;
    const deadline = performance.now() + poseDuration;
    const release = () => {
      cancelAnimationFrame(frame);
      delete paper.dataset.atRuler;
      paper.style.removeProperty('--j-cover');
    };
    const follow = () => {
      if (!strip.isConnected || performance.now() >= deadline) return release();
      const box = paper.getBoundingClientRect();
      const edge = strip.getBoundingClientRect().top;
      if (box.height) paper.style.setProperty('--j-cover', `${((box.bottom - edge + 1) / box.height) * 100}%`);
      frame = requestAnimationFrame(follow);
    };
    paper.dataset.atRuler = '';
    follow();
    return release;
  }, [exchanging, scene]);
  useEffect(() => {
    show(d);
    retain(outgoing);
    // Both sides of a splice or fan are visible from the first paint.
    // Other entrances become reversible on the CSS opening cue.
    if (turning) markOpened(!!splice || fan);
  }, [d, outgoing, turning, splice, fan]);
  useEffect(() => {
    if (!outgoing) return;
    const timer = window.setTimeout(
      () => retain(undefined),
      splice === 'edit' ? spliceDuration : fan || splice ? poseDuration : 720,
    );
    return () => clearTimeout(timer);
  }, [outgoing, splice, fan]);
  return (
    <div
      ref={stage}
      className="j-stage"
      aria-hidden={d.section !== EXTEND}
      data-splice={splice}
      data-stow-clips={splice === 'generate' && outgoing?.settled ? '' : undefined}
      data-fan={fan || undefined}
      onAnimationEnd={(event) => {
        if (
          event.animationName === 'j-reverse-ready' &&
          event.target instanceof HTMLElement &&
          event.target.matches('.j-illustration[data-leaving=false]')
        ) markOpened(true);
      }}
    >
      {outgoing && <Illustration key={outgoing.section} d={outgoing} still={still} leaving fan={fan} />}
      {d.section !== 1 && <Illustration key={scene} d={d} still={still} />}
      {/* Only import shots into Edit. Returning clears the lane without
          flying finished pictures over a fresh diffusion. */}
      {splice === 'edit' && <SourceHandoff />}
      {children}
    </div>
  );
});
