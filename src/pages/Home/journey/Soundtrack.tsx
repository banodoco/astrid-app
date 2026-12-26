import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Pause, Play } from 'lucide-react';
import { followScore } from './followScore';
import { useJourney } from './JourneyContext';
import { JOURNEY_DOWNBEATS, MIDDLE_RETIME, MUSIC_URL, SCORE_SECONDS, waveformPath } from './journeyTiming';

const originalCut = JOURNEY_DOWNBEATS[1];
const slowedCut = JOURNEY_DOWNBEATS[0] + MIDDLE_RETIME.sourceSeconds / MIDDLE_RETIME.speed;
// Reuse the editor's 100 ms envelope. No decoding or second player.
const bars = waveformPath({ count: SCORE_SECONDS * 10, x: 0.5, y: 12, spacing: 1, amplitude: 10 });

interface SoundtrackProps {
  active: boolean;
  onPlay: () => void;
  onCompare: (frame: 4 | 6) => void;
}

/** The editor stays muted. This example plays only on an explicit gesture. */
export function Soundtrack({ active, onPlay, onCompare }: SoundtrackProps) {
  const ref = useRef<HTMLAudioElement>(null);
  const pendingCue = useRef<number | null>(null);
  const keyboardCue = useRef(false);
  const scrubber = useRef<HTMLInputElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const { paused, reduced, step } = useJourney();

  useEffect(() => {
    const player = ref.current;
    if (active && paused && player) return followScore(player, reduced);
    // A replay or a deliberate resumption of the edit takes back the stage.
    player?.pause();
  }, [active, paused, reduced]);

  useEffect(() => {
    const player = ref.current;
    const onVisibilityChange = () => {
      if (document.hidden) player?.pause();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      player?.pause();
    };
  }, []);

  function play(player: HTMLAudioElement) {
    void player.play().catch((error) => {
      if (error.name !== 'AbortError') setUnavailable(true);
    });
  }

  function seek(player: HTMLAudioElement) {
    // WebKit can report "playing" with a stalled clock after a premature
    // seek. Keep the latest request until the duration is known.
    if (pendingCue.current === null || !player.readyState) return;
    if (player.currentTime !== pendingCue.current) player.currentTime = pendingCue.current;
    pendingCue.current = null;
  }

  function audition(time: number, keyboard: boolean) {
    const player = ref.current;
    if (!player) return;
    // Assign the source only on a gesture. A new gesture may also retry
    // a failed request, since media errors persist until the source changes.
    if (!player.hasAttribute('src') || player.error) player.src = MUSIC_URL;
    pendingCue.current = Math.max(0, time - 0.75);
    seek(player);
    play(player);
    keyboardCue.current = keyboard;
    if (!time || keyboard) player.focus({ preventScroll: true });
  }

  function scrub(time: number) {
    const player = ref.current;
    if (!active || !player?.readyState || player.error) return;
    player.pause();
    pendingCue.current = null;
    player.currentTime = time;
  }

  function showPosition(player: HTMLAudioElement) {
    const slider = scrubber.current;
    if (!slider || (reduced && !player.paused)) return;
    const time = Math.max(originalCut, Math.min(slowedCut, player.currentTime));
    slider.value = time.toFixed(1);
  }

  function transportKey(event: KeyboardEvent<HTMLAudioElement>) {
    // Capture Space before the native controls. WebKit otherwise scrolls
    // the page and Chromium can toggle twice. Once the visitor navigates
    // inside the player, leave all of its controls to the browser.
    if (!keyboardCue.current) return;
    if (event.key !== ' ') {
      keyboardCue.current = false;
      return;
    }
    event.preventDefault();
    if (event.repeat) return;
    const player = event.currentTarget;
    if (player.paused) play(player);
    else player.pause();
  }

  return (
    <div className="j-soundtrack">
      <strong>Compare the second cut</strong>
      <p>
        Beat-sync places cuts at 7 and 19 seconds and ends the picture at 27. Playing the first{' '}
        {MIDDLE_RETIME.sourceSeconds} seconds of the middle shot at {MIDDLE_RETIME.speed}× moves the second
        cut to 22 seconds. You extend the ending to 28.
      </p>
      <div className="j-cuts" role="group" aria-label="Show an edit on the timeline">
        <button
          type="button"
          aria-pressed={active && (step === 3 || step === 4)}
          onClick={() => onCompare(4)}
        >
          Beat-sync <span>19 s</span>
        </button>
        <button type="button" aria-pressed={active && step >= 5} onClick={() => onCompare(6)}>
          Slowed <span>22 s</span>
        </button>
      </div>
      <strong>Hear the original score</strong>
      <audio
        ref={ref}
        controls
        preload="none"
        aria-label="Light study soundtrack"
        onKeyDownCapture={transportKey}
        onBlur={() => {
          keyboardCue.current = false;
        }}
        onPointerDown={() => {
          keyboardCue.current = false;
        }}
        onLoadedMetadata={(event) => {
          seek(event.currentTarget);
          setLoaded(true);
        }}
        onEmptied={() => setLoaded(false)}
        onSeeked={(event) => showPosition(event.currentTarget)}
        onTimeUpdate={(event) => showPosition(event.currentTarget)}
        onPlay={(event) => {
          if (active && !document.hidden) onPlay();
          else event.currentTarget.pause();
        }}
        onPlaying={() => setUnavailable(false)}
        onError={() => setUnavailable(true)}
      />
      <button
        type="button"
        className="j-play-track"
        data-retry={unavailable}
        onClick={(event) => audition(0, event.detail === 0)}
      >
        <Play size={14} aria-hidden /> {unavailable ? 'Retry' : 'Play'} from start · {SCORE_SECONDS} s
      </button>
      <div>
        {JOURNEY_DOWNBEATS.map((time) => (
          <button
            key={time}
            data-beat={time}
            onClick={(event) => audition(time, event.detail === 0)}
            aria-label={`Play from just before the beat at ${time} seconds`}
          >
            <Play size={13} aria-hidden /> {time} s
          </button>
        ))}
      </div>
      {loaded && !unavailable && (
        <span className="j-pocket j-scrub">
          <button
            type="button"
            aria-label={`Pause at ${originalCut} seconds`}
            onClick={() => scrub(originalCut)}
          >
            <Pause size={10} aria-hidden /> {originalCut} s
          </button>
          <svg
            viewBox={`${originalCut * 10} 0 ${(slowedCut - originalCut) * 10} 24`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <path d={bars} stroke="currentColor" strokeWidth="0.36" />
          </svg>
          <input
            ref={scrubber}
            type="range"
            aria-label="Pause and scrub the score between cuts, in seconds"
            min={originalCut}
            max={slowedCut}
            step={0.1}
            defaultValue={originalCut}
            onChange={(event) => scrub(event.currentTarget.valueAsNumber)}
            onClick={(event) => {
              // The handle parks at the nearest cut during playback beyond
              // the range. A tap on that same value fires no change event.
              if (ref.current && !ref.current.paused) scrub(event.currentTarget.valueAsNumber);
            }}
            onKeyDown={(event) => {
              // Home/End must also seek when playback is outside this range.
              if (event.key !== 'Home' && event.key !== 'End') return;
              event.preventDefault();
              const time = event.key === 'Home' ? originalCut : slowedCut;
              event.currentTarget.valueAsNumber = time;
              scrub(time);
            }}
          />
          <button type="button" aria-label={`Pause at ${slowedCut} seconds`} onClick={() => scrub(slowedCut)}>
            <Pause size={10} aria-hidden /> {slowedCut} s
          </button>
        </span>
      )}
      {unavailable && <p role="status">Audio unavailable. The markers are at 7, 19 and 27 seconds.</p>}
    </div>
  );
}
