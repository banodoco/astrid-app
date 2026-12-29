import { useEffect, useRef, useState, type CSSProperties, type RefObject, type SyntheticEvent } from 'react';
import { flushSync } from 'react-dom';
import { Cloud, Cpu, Play } from 'lucide-react';
import { LakeDelivery } from './LakeDelivery';
import { LakeDiffusion } from './LakeDiffusion';
import type { Director } from './useJourneyDirector';
import './LakeTray.css';

// On WebKit a new media element can download the whole movie on every
// rotation, even with immutable response headers. Keep up to five short
// clips (1.44 MB) while this tray rolls.
function lakePlaylist() {
  const controller = new AbortController();
  const pending = new Map<number, Promise<string>>();
  const urls: string[] = [];

  async function load(clip: number) {
    const { signal } = controller;
    const response = await fetch('/astrid/journey/lake-0' + (clip + 1) + '.mp4', { signal });
    if (!response.ok) throw new Error('Lake preview unavailable');
    const blob = await response.blob();
    if (signal.aborted) throw signal.reason;
    const url = URL.createObjectURL(blob);
    urls.push(url);
    return url;
  }

  return {
    get(clip: number) {
      const source = pending.get(clip) ?? load(clip);
      pending.set(clip, source);
      return source;
    },
    dispose() {
      controller.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    },
  };
}

type RenderStatusProps = {
  step: number;
  complete: number;
  iteration: RefObject<HTMLElement>;
};

function RenderStatus({ step, complete, iteration }: RenderStatusProps) {
  const clips = step >= 2;
  return (
    <div className="j-render-status">
      <span className="j-render-engine">
        {clips ? <Cloud /> : <Cpu />}
        {clips ? 'Cloud · Wan 2.2' : step ? 'Local · Center crop' : 'Local GPU · Flux'}
        {clips && <span>· Wan2GP</span>}
        {step === 0 && <span>· ComfyUI</span>}
      </span>
      <div
        role="progressbar"
        aria-label={clips ? 'Clips in Source' : 'Stills generated'}
        aria-valuemin={0}
        aria-valuemax={5}
        aria-valuenow={complete}
        className="j-render-track"
      >
        <i style={{ transform: `scaleX(${complete / 5})` }} />
      </div>
      <span className={step === 0 ? 'j-render-step' : 'j-render-result'}>
        {step === 0 && complete < 5 ? (
          <>
            Denoise <span>· Step </span>
            <b ref={iteration} />
            /100
          </>
        ) : (
          <span className="j-render-output">
            {clips ? 'Clips in Source' : step ? '16:9 → 9:16' : '16:9 stills'}
          </span>
        )}
      </span>
      <span className="j-render-count">{complete}/5</span>
    </div>
  );
}

// Firefox can reuse a failed image while the timeline still references it.
// Keep the ten URLs per visit. Only a failed one gets a fresh cache key on
// the next take. The frame's small inline preview stays visible until then.
export function createLakeStills() {
  const retries = new Map<string, number>();
  return function still(path: string) {
    const attempt = retries.get(path) ?? 0;
    return {
      src: attempt ? path + '?retry=' + attempt : path,
      onError(event: SyntheticEvent<HTMLImageElement>) {
        event.currentTarget.hidden = true;
        retries.set(path, attempt + 1);
      },
    };
  };
}

export function LakeTray({ d, still }: { d: Director; still: ReturnType<typeof createLakeStills> }) {
  // The reflection axis in each master, as a fraction of picture height.
  // A center crop keeps that point in the same place in the portrait.
  const [shots] = useState(() =>
    [0.58, 0.63, 0.56, 0.6, 0.57].map((waterline, i) => {
      const id = 'lake-0' + (i + 1);
      const path = '/astrid/journey/' + id;
      return { id, waterline, wide: still(path + '-wide.webp'), portrait: still(path + '.webp') };
    }),
  );
  const [ambientClip, setClip] = useState(4);
  // Count actual reveals and Source arrivals. Both pause with the editor,
  // and a static frame never has to wait for an animation event.
  const [developed, setDeveloped] = useState(0);
  const iteration = useRef<HTMLElement>(null);
  const denoising = d.step === 0 && d.playing && !d.reduced;
  const complete = d.step >= 2 ? d.readyStep - 2 : denoising ? developed : 5;
  const clip = d.step < 7 ? Math.max(0, d.step - 2) : ambientClip;
  const video = useRef<HTMLVideoElement>(null);
  const duration = useRef<HTMLDivElement>(null);
  const rolling = d.step >= 2 && !d.reduced && d.settled;
  const queueNext = d.step >= 2 && d.step < 6;
  const playlist = useRef<ReturnType<typeof lakePlaylist> | null>(null);
  const [failed, setFailed] = useState<number[]>([]);
  useEffect(() => {
    if (!rolling) return;
    const sources = lakePlaylist();
    playlist.current = sources;
    return () => {
      playlist.current = null;
      sources.dispose();
    };
  }, [rolling]);
  useEffect(() => {
    if (!rolling || d.paused || d.step < 7 || failed.length === 5) return;
    // WebKit can stop a nanosecond before the last frame without emitting
    // ended. Give the native event priority, then move on at media time.
    const player = video.current;
    const next = () => setClip((clip + 1) % 5);
    let timeout = window.setTimeout(next, failed.includes(clip) ? 1500 : 8000);
    function playing() {
      if (!player || !Number.isFinite(player.duration)) return;
      clearTimeout(timeout);
      timeout = window.setTimeout(next, (player.duration - player.currentTime) * 1000 + 150);
    }
    if (player && !player.paused) playing();
    player?.addEventListener('playing', playing);
    player?.addEventListener('ended', next);
    return () => {
      clearTimeout(timeout);
      player?.removeEventListener('playing', playing);
      player?.removeEventListener('ended', next);
    };
  }, [clip, failed, rolling, d.paused, d.step]);
  useEffect(() => {
    const player = video.current;
    const sources = playlist.current;
    if (!player || !sources || !rolling || d.paused) return;
    let active = true;
    void sources.get(clip).then(
      (url) => {
        if (!active) return;
        if (player.src !== url) player.src = url;
        void player.play().catch(() => {});
        // During delivery, each middle shot has just 740ms on screen.
        // Fetch its successor while this one plays. The normal get()
        // handles any rejection when that shot actually becomes active.
        if (queueNext) void sources.get(clip + 1).catch(() => {});
      },
      () => {
        if (active) setFailed((list) => [...new Set([...list, clip])]);
      },
    );
    return () => {
      active = false;
      player.pause();
    };
  }, [rolling, clip, queueNext, d.paused]);
  return (
    <div className="j-tray" data-portrait={d.step > 0} data-framing={d.step === 1}>
      <div className="j-lakes" data-generating={denoising}>
        <div className="j-film">
          {shots.map(({ id, waterline, wide, portrait }, i) => (
            <div
              key={id}
              className="j-shot"
              data-shot={i + 1}
              data-denoising={denoising && i >= developed}
              data-landed={i + 3 <= d.readyStep}
              style={{ '--i': i, '--waterline': waterline * 100 + '%' } as CSSProperties}
            >
              <div className="j-frame">
                <div className="j-image">
                  <img {...wide} alt="" />
                  <img {...portrait} alt="" />
                  {denoising && i >= developed && (
                    <i
                      className="j-grain"
                      onAnimationEnd={(event) => {
                        if (event.animationName === 'j-denoise') {
                          // WebKit can batch several reveals during the editor's
                          // entrance. Paint the count with each finished still.
                          flushSync(() => setDeveloped((count) => Math.max(count, i + 1)));
                        }
                      }}
                    >
                      {i === developed && (
                        <LakeDiffusion
                          seed={i + 1}
                          waterline={waterline}
                          paused={d.paused}
                          iteration={iteration}
                        />
                      )}
                    </i>
                  )}
                  {rolling && clip === i && !failed.includes(i) && (
                    <>
                      <video
                        ref={video}
                        muted
                        playsInline
                        poster={portrait.src}
                        onPlaying={(event) => {
                          event.currentTarget.dataset.rolling = '';
                        }}
                        onTimeUpdate={({ currentTarget: player }) => {
                          // Follow the film, including stalls and the partial
                          // first plays while each Source print is travelling.
                          if (player === video.current && player.duration > 0) {
                            const played = player.currentTime / player.duration;
                            duration.current?.style.setProperty('--played', String(played));
                          }
                        }}
                        onError={() => setFailed((list) => [...new Set([...list, i])])}
                      />
                      <div ref={duration} className="j-shot-duration" aria-hidden="true">
                        <Play fill="currentColor" />
                        0:05
                      </div>
                    </>
                  )}
                  {d.step > 0 && clip === i && (
                    <img className="j-shot-mink" src="/astrid-mink-provisional.webp" alt="" />
                  )}
                </div>
              </div>
              <span>{id}</span>
            </div>
          ))}
        </div>
        <RenderStatus step={d.step} complete={complete} iteration={iteration} />
      </div>
      <LakeDelivery
        landed={Math.max(0, d.step - 2)}
        reduced={d.reduced || !d.settled || d.readyStep === d.step}
      />
    </div>
  );
}
