import { useLayoutEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview';
import { FIRST_LIGHT } from './content/light-study-v1/opening';
import type { useOpeningFilm } from './useOpeningFilm';
import './OpeningPreview.css';

// The monitor moves from Suspense's fallback into the working editor. Keep
// its exact video node across those two hosts, including the decoded frame.
export interface OpeningSession {
  video?: HTMLVideoElement;
  touched?: boolean;
  // Removing a playing video during a Suspense swap can emit a UA pause
  // before the next layout effect. Carry the visitor's intent through it.
  playing?: boolean;
  focus?: 'play' | 'seek';
}

export function handOffOpening(session: OpeningSession, player: PreviewHandle | null, active: boolean) {
  const film = session.video;
  if (!film) return;
  const resume = active && session.playing && !film.ended && !film.error;
  const time = film.currentTime;
  film.pause();
  session.video = undefined;
  session.playing = false;
  if (player && session.touched) {
    player.seek(Math.min(FIRST_LIGHT.duration, time));
    if (resume) player.play();
  }
}

export function OpeningPreview({ request, session }: {
  request: ReturnType<typeof useOpeningFilm>;
  session: OpeningSession;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const host = useRef<HTMLSpanElement>(null);
  const range = useRef<HTMLInputElement>(null);
  const play = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    let current = true;
    const opening = request(FIRST_LIGHT.videoUrl);
    void opening?.ready.then(src => {
      // An errored native node does not fire a second error when Suspense
      // reattaches it. Leave recovery to the editor and its Retry control.
      if (current && !session.video?.error) setUrl(src);
    });
    return () => { current = false; };
  }, [request, session]);

  useLayoutEffect(() => {
    const parent = host.current;
    if (!parent || !url) return;
    let film = session.video;
    if (!film) {
      film = document.createElement('video');
      film.playsInline = true;
      film.muted = true;
      film.preload = 'metadata';
      film.setAttribute('aria-hidden', 'true');
      film.src = url;
      session.video = film;
    }
    const video = film;
    const toggle = () => setPlaying(!video.paused && !video.ended);
    const clock = () => {
      if (range.current) range.current.value = String(video.currentTime);
    };
    const finished = () => { session.playing = false; };
    const failed = () => { finished(); setUrl(null); };
    video.addEventListener('ended', finished);
    video.addEventListener('play', toggle);
    video.addEventListener('pause', toggle);
    video.addEventListener('timeupdate', clock);
    video.addEventListener('error', failed);
    parent.append(video);
    if (session.playing && video.paused && !video.ended) {
      void video.play().catch(() => { if (video.isConnected) finished(); });
    }
    toggle();
    clock();
    // A keyboard user may still be operating the clip at the instant
    // React swaps the fallback for the actual editor surfaces.
    if (session.focus) {
      (session.focus === 'play' ? play : range).current?.focus({preventScroll: true});
      session.focus = undefined;
    }
    const button = play.current;
    const slider = range.current;
    return () => {
      session.focus = document.activeElement === button ? 'play' : document.activeElement === slider ? 'seek' : undefined;
      video.removeEventListener('play', toggle);
      video.removeEventListener('pause', toggle);
      video.removeEventListener('timeupdate', clock);
      video.removeEventListener('error', failed);
      video.removeEventListener('ended', finished);
      video.remove();
    };
  }, [session, url]);

  if (!url) return null;
  const toggle = () => {
    const film = session.video;
    if (!film) return;
    session.touched = true;
    session.playing = film.paused;
    if (!session.playing) film.pause();
    else void film.play().catch(() => {
      if (!film.isConnected) return;
      session.playing = false;
      setPlaying(false);
    });
  };
  return (
    <span data-opening-preview="" role="group" aria-label="First light">
      <span ref={host} />
      <button ref={play} type="button" onClick={toggle} aria-label={playing ? 'Pause first clip' : 'Play first clip'}>
        {playing ? <Pause /> : <Play />}
      </button>
      <input type="range" ref={range} aria-label="Seek first clip" min={0} max={FIRST_LIGHT.duration} step={0.1}
        defaultValue={0} onChange={event => {
          if (!session.video) return;
          session.touched = true;
          session.video.currentTime = event.currentTarget.valueAsNumber;
        }} />
    </span>
  );
}
