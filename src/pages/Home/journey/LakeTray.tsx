import { useEffect, useRef, useState, type CSSProperties, type RefObject, type SyntheticEvent } from 'react';
import { flushSync } from 'react-dom';
import { Cpu, Image as ImageIcon, Play } from 'lucide-react';
import { LakeDiffusion, DENOISE_STEPS } from './LakeDiffusion';
import type { Director } from './useJourneyDirector';
import { stillTiming } from './journeyMotion';
import './LakeTray.css';

const previewSeconds = 2;

// On WebKit a new media element can download the whole movie on every
// rotation, even with immutable response headers. Keep up to five short
// clips (about 1.6 MB) while this tray rolls.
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
  const stills = clips ? 5 : complete;
  const videos = clips ? complete : 0;
  const total = stills + videos;
  return (
    <div className="j-render-status">
      <span className="j-render-engine">
        <Cpu />
        {clips ? 'Minimax H3' : step ? <><span>Local · </span>Center crop</> : 'Ideogram'}
        {step !== 1 && <span>· {clips ? 'Wan2GP' : 'ComfyUI'}</span>}
      </span>
      <div
        role="progressbar"
        aria-label="Gallery"
        aria-valuetext={`${stills} ${stills === 1 ? 'still' : 'stills'}, ${videos} ${videos === 1 ? 'video' : 'videos'}`}
        aria-valuemin={0}
        aria-valuemax={10}
        aria-valuenow={total}
        className="j-render-track"
      >
        <i style={{ transform: `scaleX(${total / 10})` }} />
      </div>
      <span className={step === 0 ? 'j-render-step' : 'j-render-result'}>
        {step === 0 && complete < 5 ? (
          <>
            Denoise <span>· Step </span>
            <b ref={iteration} />
            /{DENOISE_STEPS}
          </>
        ) : (
          <span className="j-render-output">
            {clips ? `${videos} ${videos === 1 ? 'clip' : 'clips'}` : step ? '16:9 → 9:16' : '16:9 stills'}
          </span>
        )}
      </span>
      <span className="j-render-count">Gallery <b key={total}>{total}</b>/10</span>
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

const emptyFrame = (
  <span className="j-empty-frame" aria-hidden="true">
    <ImageIcon strokeWidth={1.5} />
  </span>
);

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
  // Rendering can finish several clips while we watch one. Keep the
  // gallery count on the render clock and the previews on media time.
  const [clip, setClip] = useState(() => Math.max(0, Math.min(4, d.step - 2)));
  // Each five-second clip is ready in Gallery as its render completes,
  // with one transfer onto the editable row when the chapter changes.
  const [developed, setDeveloped] = useState(0);
  const iteration = useRef<HTMLElement>(null);
  const denoising = d.step === 0 && d.playing && !d.reduced;
  const complete = d.step >= 2 ? d.step - 2 : denoising ? developed : 5;
  const spotlight = d.step < 2 ? Math.min(4, complete) : clip;
  const video = useRef<HTMLVideoElement>(null);
  const duration = useRef<HTMLDivElement>(null);
  const rolling = d.step >= 2 && !d.reduced && d.settled;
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
    if (!rolling || d.paused || failed.length === 5) return;
    const player = video.current;
    const next = () => setClip((clip + 1) % 5);
    // Start the excerpt on playback, never while the movie is fetching.
    // A stalled decoder still has a bounded wait, even without an error.
    let timeout = window.setTimeout(next, failed.includes(clip) ? 1500 : 8000);
    function waiting() {
      clearTimeout(timeout);
      timeout = window.setTimeout(next, 8000);
    }
    function playing() {
      if (!player) return;
      clearTimeout(timeout);
      const remaining = previewSeconds - player.currentTime;
      timeout = window.setTimeout(next, Math.max(0, remaining) * 1000 / player.playbackRate);
    }
    if (player && !player.paused) playing();
    player?.addEventListener('playing', playing);
    player?.addEventListener('waiting', waiting);
    player?.addEventListener('ended', next);
    return () => {
      clearTimeout(timeout);
      player?.removeEventListener('playing', playing);
      player?.removeEventListener('waiting', waiting);
      player?.removeEventListener('ended', next);
    };
  }, [clip, failed, rolling, d.paused]);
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
        // Warm the next shot without restarting this one when a render lands.
        if (clip < 4) void sources.get(clip + 1).catch(() => {});
      },
      () => {
        if (active) setFailed((list) => [...new Set([...list, clip])]);
      },
    );
    return () => {
      active = false;
      player.pause();
    };
  }, [rolling, clip, d.paused]);
  return (
    <div className="j-tray" data-portrait={d.step > 0} data-framing={d.step === 1}>
      <div
        className="j-lakes"
        data-generating={denoising}
        style={{ '--exposure': stillTiming.exposure + 'ms' } as CSSProperties}
      >
        <div className="j-film">
          {shots.map(({ id, waterline, wide, portrait }, i) => (
            <div
              key={id}
              className="j-shot"
              data-shot={i + 1}
              data-featured={i === spotlight}
              data-denoising={denoising && i >= developed}
              data-landed={i + 3 <= d.step}
              style={{ '--i': i, '--waterline': waterline * 100 + '%' } as CSSProperties}
            >
              <div className="j-frame">
                <div className="j-image">
                  <img {...wide} alt="" />
                  <img {...portrait} alt="" />
                  {i + 3 <= d.step && (
                    <div className="j-movie-flag" aria-hidden="true">
                      <Play fill="currentColor" />
                    </div>
                  )}
                  {denoising && i >= developed && (
                    <i
                      className="j-grain"
                      onAnimationEnd={(event) => {
                        // A completion queued before the tray paused must
                        // not advance the enlarged picture during takeoff.
                        if (event.animationName === 'j-denoise' && !d.paused) {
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
                  {denoising && i > 0 && i >= developed && emptyFrame}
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
                          // first plays as the next clip is rendered.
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
                </div>
              </div>
              <div className="j-proof" aria-hidden="true">
                {denoising && i > 0 && i >= developed && emptyFrame}
                {i + 3 <= d.step && <Play fill="currentColor" />}
              </div>
              <span>{id}</span>
            </div>
          ))}
        </div>
        <RenderStatus step={d.step} complete={complete} iteration={iteration} />
      </div>
    </div>
  );
}
