import { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { LIGHT_STUDY_MEDIA } from '../content/light-study-v1/media';

// The poster costs no extra video decode until someone pauses over the
// conversation or deliberately presses Play.
export function HeroOutput({ active }: { active: boolean }) {
  const shot = LIGHT_STUDY_MEDIA['quiet-finish'];
  const video = useRef<HTMLVideoElement>(null);
  const progress = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState<'idle' | 'playing' | 'ended' | 'failed'>('idle');
  const manual = useRef(false);

  useEffect(() => {
    const player = video.current;
    const frame = player?.closest<HTMLElement>('.j-chat-frame');
    if (!active || !player || !frame || !window.matchMedia) return;
    manual.current = false;
    const hover = window.matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)');
    let timer: number | undefined;
    const leave = () => {
      window.clearTimeout(timer);
      if (!manual.current && !player.paused) player.pause();
    };
    const enter = (event: PointerEvent) => {
      if (manual.current || !hover.matches || event.pointerType === 'touch') return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (manual.current || !frame.closest('.astrid-chat-surface') || frame.hasAttribute('data-launcher')) return;
        // A browser may block even muted playback. Leave the Play button usable.
        void player.play().catch(() => {});
      }, 240);
    };
    frame.addEventListener('pointerenter', enter);
    frame.addEventListener('pointerleave', leave);
    hover.addEventListener('change', leave);
    return () => {
      window.clearTimeout(timer);
      if (!player.paused) player.pause();
      frame.removeEventListener('pointerenter', enter);
      frame.removeEventListener('pointerleave', leave);
      hover.removeEventListener('change', leave);
    };
  }, [active]);

  function toggle() {
    const player = video.current;
    if (!player) return;
    manual.current = true;
    if (!player.paused) return player.pause();
    if (state === 'failed') player.load();
    if (player.ended) player.currentTime = 0;
    void player.play().catch(error => {
      if (error.name !== 'AbortError') setState('failed');
    });
  }

  return (
    <button className="hero-output" type="button" onClick={toggle}
      aria-label={state === 'playing' ? 'Pause final shot' : state === 'failed' ? 'Retry final shot' : 'Play final shot'}>
      <video src={shot.videoUrl} playsInline muted preload="none" poster={shot.thumbnailUrl}
        ref={video} aria-hidden="true" onPlaying={() => setState('playing')}
        onPause={() => setState('idle')} onEnded={() => setState('ended')}
        onTimeUpdate={({ currentTarget }) => {
          if (progress.current) progress.current.style.transform = 'scaleX(' + currentTarget.currentTime / shot.duration + ')';
        }} />
      <span className="hero-player-button" data-running={state === 'playing'}>
        {state === 'playing' ? <Pause /> : state === 'idle' ? <Play /> : <RotateCcw />}
      </span>
      <span className="hero-player-track" ref={progress} />
    </button>
  );
}
