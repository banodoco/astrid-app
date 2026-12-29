import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { AudioLines, Check } from 'lucide-react';
import { type Countdown, captionDelay, runCountdown } from './journeyMotion';
import { LayerStack } from './LayerStack';
import { JOURNEY_DOWNBEATS, MIDDLE_RETIME, SCORE_SECONDS, waveformPath, mixAt } from './journeyTiming';
import type { Director } from './useJourneyDirector';
import { EditActor } from './EditActor';
import { createLakeStills, LakeTray } from './LakeTray';

const Waveform = memo(function Waveform() {
  const bars = waveformPath({
    count: 112,
    x: 1,
    y: 36,
    spacing: 2.5,
    amplitude: 27,
  });
  return (
    <svg className="j-wave" viewBox="0 0 280 72" aria-hidden="true">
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

  const shown = live ? record : step;
  return (
    <div className="j-caption">
      {step === 3 && shown < 3 ? (
        <span className="j-pocket">
          <AudioLines />
          Astrid · Using Beat-sync
        </span>
      ) : shown < 3 ? (
        <span className="j-pocket">
          <Check />5 alternate takes in Source
        </span>
      ) : (
        <span className="j-pocket">
          <AudioLines />
          Beat-sync ·{' '}
          {shown < 6
            ? `last beat at ${JOURNEY_DOWNBEATS[2]} s`
            : `${JOURNEY_DOWNBEATS[2]} s → You · ${SCORE_SECONDS} s`}
        </span>
      )}
      <span className="j-full-caption">
        {step === 3 && shown < 3
          ? 'Astrid · Using Beat-sync'
          : step < 3
            ? 'Light study · 5 alternate takes in Source'
            : step < 5
              ? 'Beat-sync · Cuts at 7, 19 and 27 s'
              : `${MIDDLE_RETIME.speed}× Passing shapes  /  ${mixAt(step).fade} s crossfade`}
      </span>
    </div>
  );
}

function Edit({ d }: { d: Director }) {
  const { step } = d;
  return (
    <div className="j-edit" data-edit={step}>
      <div className="j-project j-pocket">
        <strong>Light study</strong>
        <span>3 clips · {SCORE_SECONDS} s</span>
      </div>
      <EditNotes key={d.take} d={d} />
      <div className="j-rhythm">
        <strong>
          <AudioLines size={16} />
          Beat-sync
        </strong>
        <Waveform />
        <small>{step < 3 ? 'Tool built by your agent' : '3 downbeats · 07 / 19 / 27 s'}</small>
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
      aria-hidden={leaving || d.section !== 2}
      {...(leaving ? { inert: '' } : {})}
      data-leaving={leaving}
      data-live={d.playing && !d.reduced}
    >
      {d.section === 2 && <LayerStack waveform={<Waveform />} d={frame} leaving={leaving} />}
      {d.section === 3 && <LakeTray key={d.take} d={frame} still={still} />}
      {d.section >= 4 && <Edit d={frame} />}
    </div>
  );
});

export const JourneyStage = memo(function JourneyStage({ director: d }: { director: Director }) {
  const [last, remember] = useState<Director>();
  const [still] = useState(createLakeStills);
  const animate = d.active && !d.paused && !d.reduced;
  // One key across Edit and Vision. The browser moves the intact
  // illustration off the page and can return with the same actors.
  const scene = Math.min(4, d.section);
  const outgoing = animate && last?.section !== scene ? last : undefined;
  useEffect(() => {
    if (!outgoing) {
      // A quick flick must never resurrect an example that didn't settle.
      remember(animate && d.settled && d.section !== 5 ? d : undefined);
      return;
    }
    // Allow the last plate to close. Reversing before then reuses that
    // element, so CSS can turn it around at its current position.
    const timer = window.setTimeout(() => remember(undefined), 720);
    return () => clearTimeout(timer);
  }, [d, animate, outgoing]);
  return (
    <div className="j-stage" aria-hidden={d.section !== 2}>
      {outgoing && <Illustration key={outgoing.section} d={outgoing} still={still} leaving />}
      {d.section !== 1 && <Illustration key={scene} d={d} still={still} />}
    </div>
  );
});
