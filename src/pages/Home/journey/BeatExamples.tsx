import { useLayoutEffect, useRef } from 'react';
import { JOURNEY_DOWNBEATS, SCORE_SECONDS, levelAt } from './journeyTiming';
import { startAfterLead } from './journeyMotion';
import './BeatExamples.css';

function clock(seconds: number) {
  return '0:' + String(Math.floor(seconds)).padStart(2, '0');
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
      if (time.textContent !== stamp) time.textContent = stamp;
      plate.setProperty('--played', position * 100 + '%');
      const sample = Math.floor(seconds * 10);
      bars.forEach((bar, i) => {
        const index = sample - i * 2;
        const samples = SCORE_SECONDS * 10;
        const level = index < 0 || index >= samples || t === 0 ? 0 : levelAt(index, samples);
        bar.style.scale = '1 ' + Math.min(1, 0.12 + level * 1.6);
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
        Lake at dawn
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
