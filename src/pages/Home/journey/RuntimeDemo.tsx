import { Cloud, Play, Workflow } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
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
          <path className="j-ratio-cable" pathLength="1" d="M75 119 C94 119 95 130 116 130" />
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
          <span>{'{ }'}</span>Minimax H3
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

// The same five-second master becomes the background of the orbit.
// Only its current destination needs a decoder.
export function LakeClip({ paused }: { paused: boolean }) {
  const clip = useRef<HTMLVideoElement>(null);
  // Keep the decoded frame on the plate while paused. The browser handles
  // initial autoplay when the wipe first exposes the muted clip.
  useLayoutEffect(() => {
    const video = clip.current;
    if (!video) return;
    if (paused && !video.paused) video.pause();
    if (!paused && video.paused && video.readyState) void video.play().catch(() => {});
  }, [paused]);
  return (
    <video
      ref={clip}
      src="/astrid/journey/lake-01.mp4"
      poster={still}
      playsInline
      muted
      autoPlay={!paused}
      loop
    />
  );
}

export function RuntimePlate({ showClip, paused }: { showClip: boolean; paused: boolean }) {
  return (
    <div className="j-runtime" aria-hidden="true">
      <Cloud />
      <div>Cloud</div>
      <span className="j-runner">
        <i className="j-runtime-model">ComfyUI</i>
        <i className="j-runtime-running" />
        <i className="j-runtime-install">Minimax H3</i>
      </span>
      <div className="j-runtime-media">
        <img src={still} alt="" />
        <div className="j-runtime-clip">
          {showClip && <LakeClip paused={paused} />}
          <div>
            <Play fill="currentColor" />
            0:05
          </div>
        </div>
      </div>
    </div>
  );
}
