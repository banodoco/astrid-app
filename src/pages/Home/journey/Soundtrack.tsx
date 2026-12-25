import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { JOURNEY_DOWNBEATS, MUSIC_URL } from './journeyTiming';

/** The editor stays muted. This example plays only on an explicit gesture. */
export function Soundtrack({ active, onPlay }: { active: boolean; onPlay: () => void }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const player = ref.current;
    if (!active) player?.pause();
    const onVisibilityChange = () => {
      if (document.hidden) player?.pause();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      player?.pause();
    };
  }, [active]);

  function audition(time: number) {
    const player = ref.current;
    if (!player) return;
    // WebKit can request a media URL even with preload="none". Assign the
    // source in the gesture itself so reading the transcript stays silent.
    // A media error is sticky. A new gesture may retry a failed request.
    if (!player.hasAttribute('src') || player.error) player.src = MUSIC_URL;
    // Leave just enough lead-in to hear each accent arrive.
    player.currentTime = Math.max(0, time - 0.75);
    void player.play().catch((error) => {
      if (error.name !== 'AbortError') setUnavailable(true);
    });
    if (!time) player.focus({ preventScroll: true });
  }

  return (
    <div className="j-soundtrack">
      <strong>Light study · Soundtrack</strong>
      <p>Listen for the two cuts and the final beat.</p>
      <audio
        ref={ref}
        controls
        preload="none"
        aria-label="Light study soundtrack"
        onPlay={(event) => {
          if (active && !document.hidden) onPlay();
          else event.currentTarget.pause();
        }}
        onPlaying={() => setUnavailable(false)}
        onError={() => setUnavailable(true)}
      />
      <button type="button" className="j-play-track" onClick={() => audition(0)}>
        <Play size={14} aria-hidden /> Play from start · 28 s
      </button>
      <div>
        {JOURNEY_DOWNBEATS.map((time) => (
          <button
            key={time}
            onClick={() => audition(time)}
            aria-label={`Play from just before the beat at ${time} seconds`}
          >
            <Play size={13} aria-hidden /> {time} s
          </button>
        ))}
      </div>
      {unavailable && <p role="status">Audio unavailable. The markers are at 7, 19 and 27 seconds.</p>}
    </div>
  );
}
