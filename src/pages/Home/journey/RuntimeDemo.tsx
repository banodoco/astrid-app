import { Cpu, Play, Workflow } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { lakePlaylist } from './lakePlaylist';
import './RuntimeDemo.css';

const frame = 'lake-01.webp';
const still = '/astrid/journey/' + frame;
const latent = 'M151.5 89 V110';
const pixels = 'M185 123 C220 123 192 69 216 69';

// Both backends use the same picture. Keep it on screen as the workflow
// folds away, then load it into the image-to-video job.
export function RuntimeJob({ repeat }: { repeat?: () => void }) {
  return (
    <div className="j-nodes">
      <div className="j-graph">
        <div className="j-backend">
          <Workflow />
          ComfyUI
        </div>
        <svg viewBox="0 0 300 150" preserveAspectRatio="none">
          <path d="M75 41 C102 41 91 58 113 58 M75 80 C102 80 91 70 113 70 M75 119 C107 119 92 82 113 82" />
          <path d={latent} />
          <path className="j-ratio-cable" pathLength="1" d="M75 119 C94 119 95 130 114 130" />
          <path d={pixels} />
          <g className="j-decode-flow">
            <path d={latent} pathLength="1" />
            <path d={pixels} pathLength="1" />
          </g>
        </svg>
        <div className="j-input">Seed</div>
        <div className="j-input">Prompt</div>
        <div className="j-input j-ratio">Ratio</div>
        <div className="j-sampler">Ideogram</div>
        <div className="j-decode">Crop</div>
      </div>
      <div
        className="j-job"
        onAnimationEnd={(event) => {
          if (event.currentTarget === event.target && event.animationName === 'j-store-file') repeat?.();
        }}
      >
        <div className="j-backend">
          <span>{'{ }'}</span>Wan2GP
        </div>
      </div>
      <img src={still} alt="" />
      <div className="j-manifest">
        <div>{'{'}</div>
        <div>
          <i>"model"</i>: <b>"Minimax H3"</b>,
        </div>
        <div className="j-input-line">
          <span>
            <i>"input"</i>: "
          </span>
          <b>{frame}</b>
          <span>",</span>
        </div>
        <div>
          <i>"seconds"</i>: <em>5</em>
        </div>
        <div>{'}'}</div>
      </div>
    </div>
  );
}

// Runtime rebuilds its plate on every replay. Keep the five-second film
// with the chapter so the new plate and the orbit share even a slow fetch.
export function useLayerFilm(retain: boolean, requested: boolean) {
  const playlist = useRef<ReturnType<typeof lakePlaylist>>();
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!retain) return;
    return () => {
      playlist.current?.dispose();
      playlist.current = undefined;
      setUrl(undefined);
    };
  }, [retain]);
  useEffect(() => {
    if (!retain || !requested) return;
    let active = true;
    const download = () => {
      if (!active || playlist.current) return;
      const sources = lakePlaylist();
      playlist.current = sources;
      void sources.get(0).then(
        (src) => {
          if (playlist.current === sources) setUrl(src);
        },
        () => {
          if (playlist.current === sources) playlist.current = undefined;
        },
      );
    };
    const reconnect = () => {
      const sources = playlist.current;
      if (sources) {
        // Reconnection can arrive before an interrupted download rejects.
        void sources.get(0).catch(download);
      } else {
        download();
      }
    };
    download();
    window.addEventListener('online', reconnect);
    return () => {
      active = false;
      window.removeEventListener('online', reconnect);
    };
  }, [retain, requested]);
  return retain ? url : undefined;
}

export function LakeClip({ paused, src }: { paused: boolean; src?: string }) {
  const clip = useRef<HTMLVideoElement>(null);
  // Keep the decoded frame on the plate while paused. The browser handles
  // initial autoplay when the wipe first exposes the muted clip.
  useLayoutEffect(() => {
    const video = clip.current;
    if (!video || !src || paused) return;
    if (video.paused && video.readyState) void video.play().catch(() => {});
    return () => {
      if (!video.paused) video.pause();
    };
  }, [paused, src]);
  return (
    <video
      ref={clip}
      src={src}
      poster={still}
      playsInline
      muted
      autoPlay={!paused}
      loop
    />
  );
}

export function RuntimePlate({ showClip, paused, src }: { showClip: boolean; paused: boolean; src?: string }) {
  return (
    <>
      <Cpu />
      <div>Local</div>
      <span className="j-runner">
        <i className="j-runtime-model">ComfyUI</i>
        <i className="j-runtime-running" />
        <i className="j-runtime-install">Wan2GP</i>
      </span>
      <div className="j-runtime-media">
        <img src={still} alt="" />
        <div className="j-runtime-clip">
          {showClip && <LakeClip paused={paused} src={src} />}
          <div>
            <Play fill="currentColor" />
            0:05
          </div>
        </div>
      </div>
    </>
  );
}
