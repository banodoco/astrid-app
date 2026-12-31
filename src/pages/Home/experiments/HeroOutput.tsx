import { useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { LIGHT_STUDY_MEDIA } from '../content/light-study-v1/media';

// Reuse the real final shot, including its poster. Do not start a second
// playback clock until someone explicitly plays the result.
export function HeroOutput() {
  const shot = LIGHT_STUDY_MEDIA['quiet-finish'];
  const video = useRef<HTMLVideoElement>(null);
  const progress = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState<'idle' | 'playing' | 'ended' | 'failed'>('idle');

  function toggle() {
    const player = video.current;
    if (!player) return;
    if (!player.paused) return player.pause();
    if (state === 'failed') player.load();
    if (player.ended) player.currentTime = 0;
    void player.play().catch(error => {
      if (error.name !== 'AbortError') setState('failed');
    });
  }

  return (
    <button className="hx-output" type="button" onClick={toggle}
      aria-label={state === 'playing' ? 'Pause final shot' : state === 'failed' ? 'Retry final shot' : 'Play final shot'}>
      <video src={shot.videoUrl} playsInline muted preload="none" poster={shot.thumbnailUrl}
        ref={video} aria-hidden="true" onPlaying={() => setState('playing')}
        onPause={() => setState('idle')} onEnded={() => setState('ended')}
        onTimeUpdate={({ currentTarget }) => {
          if (progress.current) progress.current.style.transform = 'scaleX(' + currentTarget.currentTime / shot.duration + ')';
        }} />
      <span className="hx-player-button" data-running={state === 'playing'}>
        {state === 'playing' ? <Pause /> : state === 'idle' ? <Play /> : <RotateCcw />}
      </span>
      <span className="hx-player-track" ref={progress} />
    </button>
  );
}
