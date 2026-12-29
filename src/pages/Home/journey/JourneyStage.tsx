import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { AudioLines, Check, MousePointer2 } from 'lucide-react';
import { type Countdown, captionDelay, runCountdown } from './journeyMotion';
import { LayerStack } from './LayerStack';
import {
  ARRANGED_SECONDS,
  JOURNEY_DOWNBEATS,
  MIDDLE_RETIME,
  SCORE_SECONDS,
  waveformPath,
  mixAt,
} from './journeyTiming';
import { GENERATE, EDIT, EXTEND } from './JourneyContext';
import type { Director } from './useJourneyDirector';
import { EditActor } from './EditActor';
import { createLakeStills, LakeTray } from './LakeTray';
import { useSourceHandoff } from './useExampleHandoff';

const Waveform = memo(function Waveform({ matchTrack = false }: { matchTrack?: boolean }) {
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
      preserveAspectRatio={matchTrack ? 'none' : undefined}
      aria-hidden="true"
    >
      {matchTrack && <path className="j-original-level" d={bars} stroke="currentColor" strokeWidth="1.7" />}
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
      <path className="j-pass" d="M0 2V70M-3 62H3V69H-3Z" />
    </svg>
  );
});

// A gesture gets one line below the strip. Keep the last beat as a
// reference while the editor drags the picture beyond Astrid's cut.
function editNote(step: number, shown: number) {
  const [first, middle, last] = JOURNEY_DOWNBEATS;
  if (step === 3 && shown < 3) return { icon: AudioLines, text: 'Astrid · Using Beat-sync' };
  if (step === 6 && shown < 6) return { icon: AudioLines, text: `Beat-sync · last beat at ${last} s` };
  switch (shown) {
    case 1:
      return {
        icon: MousePointer2,
        text: `You · Trimmed ${SCORE_SECONDS - ARRANGED_SECONDS} s from First light`,
      };
    case 2:
      return {
        icon: Check,
        text: `Astrid · Closed the gap · ${ARRANGED_SECONDS} s`,
      };
    case 3:
      return {
        icon: AudioLines,
        text: `Beat-sync · last beat at ${last} s`,
        desktop: `Astrid · Cut at ${first}, ${middle} and ${last} s`,
      };
    case 4:
      return {
        icon: MousePointer2,
        text: `You · Music 100% → ${Math.round(mixAt(shown).volume * 100)}%`,
      };
    case 5:
      return {
        icon: Check,
        text: `Astrid · ${MIDDLE_RETIME.speed}× · ${mixAt(shown).fade} s crossfade`,
        desktop: `Astrid · ${MIDDLE_RETIME.speed}× Passing shapes · ${mixAt(shown).fade} s crossfade`,
      };
    case 6:
      return {
        icon: MousePointer2,
        text: `Beat · ${last} s → You · ${SCORE_SECONDS} s · Let it ring`,
        desktop: `You · Held the shot to ${SCORE_SECONDS} s as the last note faded`,
      };
    default:
      return {
        icon: Check,
        text: '5 lake shots in Source',
        desktop: 'Light study · 5 lake shots in Source',
      };
  }
}

// Keep the caption in sync with the move on the timeline.
function EditNotes({ d }: { d: Director }) {
  const { step, paused } = d;
  // An outgoing illustration keeps the last visible row as its panel closes.
  const live = d.playing && !d.reduced && (d.settled || paused);
  const [record, publish] = useState(step);
  const held = useRef<Countdown | null>(null);
  useEffect(() => {
    if (!live) {
      held.current = null;
      if (step !== record) publish(step);
      return;
    }
    if (paused || step === record) return;
    return runCountdown(held, step, captionDelay(step), () => publish(step));
  }, [live, paused, step, record]);

  const { icon: Icon, text, desktop } = editNote(step, live ? record : step);
  return (
    <div className="j-caption">
      <span className="j-pocket">
        <Icon />
        {text}
      </span>
      <span className="j-full-caption">{desktop ?? text}</span>
    </div>
  );
}

function Edit({ d }: { d: Director }) {
  const { step } = d;
  return (
    <div className="j-edit" data-edit={step}>
      <div className="j-project j-pocket">
        <strong>Light study</strong>
        <span>
          {step < 3 ? `3 clips · ${SCORE_SECONDS} s` : `Beat-sync · ${JOURNEY_DOWNBEATS.join(' / ')} s`}
        </span>
      </div>
      <EditNotes key={d.take} d={d} />
      <div className="j-rhythm">
        <strong>
          <AudioLines size={16} />
          Beat-sync
        </strong>
        <div className="j-edit-score">
          <Waveform matchTrack />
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
      {d.settled && (
        <EditActor key={'actor-' + d.take} step={step} reduced={d.reduced || !d.playing} paused={d.paused} />
      )}
    </div>
  );
}

type IllustrationProps = {
  d: Director;
  still: ReturnType<typeof createLakeStills>;
  leaving?: boolean;
};

const Illustration = memo(function Illustration({ d, still, leaving = false }: IllustrationProps) {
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
        <LayerStack waveform={<Waveform />} d={frame} leaving={leaving} />
      )}
      {d.section === GENERATE && <LakeTray key={d.take} d={frame} still={still} />}
      {d.section === EDIT && <Edit d={frame} />}
    </div>
  );
});

function SourceHandoff({ landed }: { landed: number }) {
  const carrier = useSourceHandoff(landed);
  return (
    <div className="j-source-prints" ref={carrier} aria-hidden="true">
      {Array.from({ length: 5 }, (_, i) => (
        <i key={i} data-print={i + 1} />
      ))}
    </div>
  );
}

export const JourneyStage = memo(function JourneyStage({ director: d }: { director: Director }) {
  const [last, remember] = useState<Director>();
  const [still] = useState(createLakeStills);
  const animate = d.active && !d.paused && !d.reduced;
  // One key across Extend and Vision. The browser moves the intact
  // illustration off the page and can return with the same actors.
  const scene = Math.min(4, d.section);
  const outgoing = animate && last?.section !== scene ? last : undefined;
  const splice =
    outgoing?.section === GENERATE && scene === EDIT
      ? 'edit'
      : outgoing?.section === EDIT && scene === GENERATE
        ? 'generate'
        : undefined;
  const settled = !outgoing && animate && d.settled && d.section !== 5 ? d : undefined;
  useEffect(() => {
    if (!outgoing) {
      // A quick flick must never resurrect an example that didn't settle.
      remember(settled);
      return;
    }
    // Allow the last plate to close. Reversing before then reuses that
    // element, so CSS can turn it around at its current position.
    const timer = window.setTimeout(() => remember(undefined), splice === 'edit' ? 1050 : 720);
    return () => clearTimeout(timer);
  }, [settled, outgoing, splice]);
  return (
    <div className="j-stage" aria-hidden={d.section !== EXTEND} data-splice={splice}>
      {outgoing && <Illustration key={outgoing.section} d={outgoing} still={still} leaving />}
      {d.section !== 1 && <Illustration key={scene} d={d} still={still} />}
      {splice === 'edit' && outgoing && <SourceHandoff landed={Math.max(0, outgoing.readyStep - 2)} />}
    </div>
  );
});
