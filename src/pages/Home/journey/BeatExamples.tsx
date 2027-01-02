import { useLayoutEffect, useRef } from 'react';
import { updateJourneyText } from './updateJourneyText';
import { JOURNEY_DOWNBEATS, SCORE_SECONDS } from './journeyTiming';
import { startAfterLead } from './journeyMotion';
import './BeatExamples.css';

function clock(seconds: number) {
  return '0:' + String(Math.floor(seconds)).padStart(2, '0');
}

// The illustrated pass compresses 28 seconds into a few seconds. Follow
// the downbeats with a soft attack and a longer release instead of
// flashing through the individual peaks of the full-resolution waveform.
const spacing = JOURNEY_DOWNBEATS[1] - JOURNEY_DOWNBEATS[0];
function meterLevel(seconds: number, bar: number) {
  const offset = (seconds - JOURNEY_DOWNBEATS[0]) / spacing - (bar - 2) * 0.045;
  const phase = offset - Math.floor(offset);
  const distance = phase < 0.7 ? phase / 0.7 : (1 - phase) / 0.3;
  const pulse = (1 + Math.cos(Math.PI * distance)) / 2;
  const gain = 0.82 - 0.17 * Math.abs(bar - 2);
  const edge = Math.min(1, seconds, SCORE_SECONDS - seconds);
  return 0.12 + edge * gain * (0.22 + 0.78 * pulse);
}

// A short silent pass over the real score. The playhead, meters, waveform
// and contact frame for each falling pin all use the same local clock.
export function BeatTimeline({
  active,
  delay,
  duration,
  score,
}: {
  active: boolean;
  delay: number;
  duration: number;
  score: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const elapsed = useRef(0);
  useLayoutEffect(() => {
    const root = host.current;
    if (!root || !active) return;
    const plate = root.style;
    const data = root.dataset;
    const time = root.querySelector('time')!;
    const bars = root.querySelectorAll<HTMLElement>('.j-sound-meter b');
    const pins = root.querySelectorAll('i');
    let frame = 0;
    let last = performance.now();
    function paint() {
      const t = Math.max(0, elapsed.current - delay) % (duration + 460);
      const position = Math.min(1, t / duration);
      const seconds = position * SCORE_SECONDS;
      const stamp = clock(seconds);
      updateJourneyText(time, stamp);
      plate.setProperty('--played', String(position * 100));
      bars.forEach((bar, i) => {
        bar.style.scale = '1 ' + meterLevel(seconds, i);
      });
      let planted = 0;
      pins.forEach((pin, i) => {
        const age = t - (duration * JOURNEY_DOWNBEATS[i]) / SCORE_SECONDS;
        if (age >= 0) planted++;
        const drop = Math.max(0, Math.min(1, 1 + age / 210));
        const hit = age < 0 ? 0 : Math.max(0, 1 - age / 300) ** 2;
        pin.style.setProperty('--drop', String(drop ** 2));
        pin.style.setProperty('--hit', String(hit));
      });
      // The card replays. The real timeline keeps the marks from pass one.
      if (elapsed.current >= delay + duration) planted = pins.length;
      if (data.planted !== String(planted)) data.planted = String(planted);
    }
    function draw(now: number) {
      frame = requestAnimationFrame(draw);
      if (now - last < 31) return;
      elapsed.current += now - last;
      last = now;
      if (elapsed.current >= delay) paint();
    }
    paint();
    const cancelStart = startAfterLead(delay - elapsed.current, draw);
    return () => {
      cancelStart();
      cancelAnimationFrame(frame);
      // Remember the unpainted lead only. Once the playhead is moving,
      // resume from the last displayed frame without a fractional jump.
      if (elapsed.current < delay) {
        elapsed.current = Math.min(delay, elapsed.current + Math.max(0, performance.now() - last));
      }
    };
  }, [active, delay, duration]);
  return (
    <div className="j-strip" ref={host}>
      <div className="j-score-heading">
        <div className="j-sound-meter">
          <b />
          <b />
          <b />
          <b />
          <b />
        </div>
        Light study
        <time>{clock(SCORE_SECONDS)}</time>
        <span> / {clock(SCORE_SECONDS)}</span>
      </div>
      <div className="j-score-lanes">
        <div className="j-strip-film">
          {[1, 2, 3, 4, 5].map((i) => (
            <img src={`/astrid/journey/lake-0${i}-wide.webp`} alt="" key={i} />
          ))}
        </div>
        <svg viewBox="0 0 280 72" preserveAspectRatio="none" strokeWidth="1.8">
          <path d={score} stroke="#a27960" />
          <path className="j-played-signal" d={score} stroke="#ffab61" />
        </svg>
        <div className="j-playhead" />
        {JOURNEY_DOWNBEATS.map((beat) => (
          <i key={beat} style={{ left: (100 * beat) / SCORE_SECONDS + '%' }}>
            <span>{beat}s</span>
          </i>
        ))}
      </div>
    </div>
  );
}
