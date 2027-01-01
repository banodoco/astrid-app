import { memo, useId, useRef, useState, type CSSProperties } from 'react';
import { AudioLines, Repeat2, Scissors, UserRound } from 'lucide-react';
import { EDITOR_TOUR_MEDIA } from '@/tools/video-editor/tour/tourMedia';
import { GENERATE, EDIT, EXTEND, type Chapter } from './journey/JourneyContext';
import { createLakeSampler } from './journey/LakeDiffusion';
import type { PublicAstridAudience } from './publicAstridMotion';
import { JOURNEY_DOWNBEATS, SCORE_SECONDS, waveformPath } from './journey/journeyTiming';
import sunrise from './journey/lake-previews/01.webp?url';
import trees from './journey/lake-previews/02.webp?url';
import peaks from './journey/lake-previews/03.webp?url';
import forest from './journey/lake-previews/04.webp?url';
import mountains from './journey/lake-previews/05.webp?url';

const waveform = waveformPath({ count: 84, x: 1, y: 20, spacing: 2, amplitude: 15 });

// A single mask threads the three layers of light around the projected
// trefoil together. Each copy needs its own mask during a card handoff.
const orbit = 'M5 24C5 7 59 3 68 18S36 45 26 32 40 -5 50 7 33 42 13 34Q5 31 5 24Z';

function AmberOrbit() {
  const thread = useId();
  return (
    <div className="astrid-callout-orbit">
      <img src={sunrise} alt="" />
      <svg viewBox="-27 0 128 42" fill="none" strokeLinecap="round">
        <mask id={thread}>
          <path d={orbit} pathLength="1" stroke="white" strokeWidth="7" strokeDasharray="1" />
        </mask>
        <g className="astrid-orbit-code" stroke="#fff1ce" strokeWidth="2.35">
          <path d="M-10 12C-16 12 -10 21 -17 21C-10 21 -16 30 -10 30" />
          <path d="M84 12C90 12 84 21 91 21C84 21 90 30 84 30" />
        </g>
        <g className="astrid-orbit-knot">
          <path className="astrid-orbit-wire" d={orbit} stroke="#ffd28c" strokeWidth="1.25" />
          <g mask={`url(#${thread})`}>
            <path d={orbit} stroke="#ad400a" strokeWidth="4.3" strokeDasharray=".1 4.2" />
            <path d={orbit} stroke="#ff9e2f" strokeWidth="3.6" strokeDasharray=".1 4.2" transform="translate(0 -.4)" />
            <path d={orbit} stroke="#fff9cd" strokeWidth="2" strokeDasharray=".1 4.2" transform="translate(-.3 -1)" />
          </g>
          <g className="astrid-orbit-comet">
            <path d={orbit} pathLength="100" stroke="#ff8d24" strokeWidth="4" strokeDasharray="15 85" />
            <path d={orbit} pathLength="100" stroke="#fff8b6" strokeWidth="2" strokeDasharray="8 92" />
            <path d={orbit} pathLength="100" stroke="#fff" strokeWidth="5" strokeDasharray=".2 99.8" />
          </g>
        </g>
      </svg>
    </div>
  );
}

// A small contact sheet of the same progressively resolved pixels as
// Generate. Build only on first play, then let CSS step through the strip.
const samples = 18;
function expose(canvas: HTMLCanvasElement, seed: number, waterline: number) {
  const image = canvas.previousElementSibling;
  if (canvas.dataset.ready || !(image instanceof HTMLImageElement)) return;
  if (!image.complete) {
    image.addEventListener('load', () => {
      if (canvas.isConnected && canvas.getAnimations().length) expose(canvas, seed, waterline);
    }, { once: true });
    return;
  }
  if (!image.naturalWidth) return;
  const frame = document.createElement('canvas');
  frame.width = canvas.width;
  frame.height = canvas.height / samples;
  try {
    const sheet = canvas.getContext('2d');
    const draw = createLakeSampler(frame, image, seed, waterline);
    if (!sheet || !draw) return;
    for (let i = 0; i < samples; i++) {
      draw(.13 + .84 * i / (samples - 1));
      sheet.drawImage(frame, 0, i * frame.height);
    }
    canvas.dataset.ready = 'true';
  } catch {
    // A blocked canvas read leaves the original poster and the transfer.
    canvas.hidden = true;
  }
}

// The next render comes from just beyond the six visible cells. Once a
// picture lands it becomes the first cell, even if the pointer has left.
const takes = [
  { src: EDITOR_TOUR_MEDIA.stills[1].thumbUrl, waterline: 1 },
  { src: mountains, waterline: .57 },
  { src: peaks, waterline: .56 },
  { src: EDITOR_TOUR_MEDIA.stills[3].thumbUrl, waterline: 1 },
  { src: trees, waterline: .63 },
  { src: EDITOR_TOUR_MEDIA.guide.thumbUrl, waterline: 1 },
  { src: forest, waterline: .60 },
];

function LocalRender() {
  const [take, setTake] = useState(0);
  const delivery = useRef<HTMLImageElement>(null);
  const { src, waterline } = takes[take % takes.length];
  const advance = () => {
    // The arrow pulses only for hover and visible focus. Re-entering
    // mid-flight should never interrupt a picture or queue extra runs.
    if (!delivery.current?.getAnimations().length) setTake(n => n + 1);
  };

  return (
    <div className="astrid-callout-render" style={{ '--samples': samples } as CSSProperties}>
      <div className="astrid-render-scene" data-advanced={take > 0 || undefined}>
        <div className="astrid-render-source" key={src}>
          <img src={src} alt="" />
          <canvas width={96} height={54 * samples} onAnimationStart={e => expose(e.currentTarget, take + 2, waterline)} />
        </div>
        <svg className="astrid-render-arrow" viewBox="0 0 16 12" fill="currentColor"
          onAnimationStart={advance} onAnimationIteration={advance}>
          <path d="M0 5H2V7H0ZM4 5H11V3H9V1H11V3H13V5H15V7H13V9H11V11H9V9H11V7H4Z" />
        </svg>
        <div className="astrid-render-gallery" key={take}>
          <div className="astrid-render-slot">
            <img ref={delivery} src={src} alt="" />
          </div>
          {takes.slice(1).map((_, i) => {
            const previous = takes[(take + takes.length - i - 1) % takes.length];
            return <img key={previous.src} src={previous.src} alt="" />;
          })}
        </div>
      </div>
    </div>
  );
}

function EditorCursor() {
  return (
    <span className="astrid-edit-pointer">
      <svg viewBox="0 0 18 18">
        <path d="M1 1L16 8.5 9.5 10 6 16Z" stroke="#18162d" strokeWidth="1.7" fill="currentColor" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

// The two pointers work on opposite sides of one cut. The first shot
// shortens, then the remaining shots move together to close the gap.
function Edit() {
  return (
    <div className="astrid-callout-edit">
      <svg className="astrid-callout-score" viewBox="0 0 168 40" preserveAspectRatio="none">
        <path d={waveform} stroke="currentColor" strokeWidth="1.4" />
      </svg>
      <div className="astrid-edit-clips">
        {[sunrise, trees, peaks, forest].map((src, index) => (
          <div key={src}>
            <img src={src} alt="" />
            {index < 2 && <EditorCursor />}
          </div>
        ))}
      </div>
      <i className="astrid-edit-playhead" />
    </div>
  );
}

const recipients = [
  { x: 133, y: 14, color: '#ffb57d', ink: '#63321c', d: 'M109 25C118 25 116 14 123 14' },
  { x: 150, y: 33, color: '#d4cdff', ink: '#373572', d: 'M109 25C121 25 119 35 140 33', joining: true },
];

function SharedBeats() {
  return (
    <svg className="astrid-callout-beats" viewBox="0 0 168 48">
      <g transform="translate(7 5) scale(.6 1)">
        <path d={waveform} stroke="#575778" strokeWidth="1.7" />
        <path d={waveform} className="astrid-beat-scan" stroke="#cfbfff" strokeWidth="1.7" />
        <path d={waveform} className="astrid-beat-sweep" stroke="#ffedaf" strokeWidth="2.6" opacity="0" />
        {JOURNEY_DOWNBEATS.map(beat => (
          <g key={beat} transform={`translate(${168 * beat / SCORE_SECONDS} 0)`}
            className="astrid-beat-hit" style={{ '--beat': beat / SCORE_SECONDS } as CSSProperties}>
            <path className="astrid-beat-pin" d="M-6 0H6V5L1 9V38H-1V9L-6 5Z" fill="#ff985a" />
          </g>
        ))}
      </g>
      {recipients.map(({ x, y, color, ink, d, joining }) => (
        <g className="astrid-beat-delivery" key={color} data-joining={joining}>
          {joining && (
            <g className="astrid-beat-slot" stroke={color} strokeWidth="1.25">
              <path d={d} fill="none" strokeOpacity=".24" />
              <circle cx={x} cy={y} r="10.5" fill={color} fillOpacity=".08" strokeOpacity=".58" />
            </g>
          )}
          <path d={d} className="astrid-beat-share" stroke={color} strokeWidth="1.6" pathLength="1" fill="none" />
          <path d={d} className="astrid-beat-signal" stroke="#fff5c3" strokeWidth="4"
            strokeLinecap="round" strokeDasharray=".04 1.2" pathLength="1" opacity="0" fill="none" />
          <g className="astrid-beat-user">
            <circle cx={x} cy={y} r="12" fill={color} stroke="#26233e" strokeWidth="2" />
            <UserRound x={x - 7} y={y - 7} width="14" height="14" stroke={ink} strokeWidth="2.4" />
          </g>
        </g>
      ))}
    </svg>
  );
}

// The saved routes stay in place as each new shot passes through.
const routes = [
  { color: '#ffac68', d: 'M32 24H42C55 24 48 12 61 12H99C108 12 108 19 118 19' },
  { color: '#85d4cd', d: 'M32 24H42C55 24 48 36 61 36H99C115 36 112 28 134 28' },
];

function AgentWorkflow() {
  return (
    <svg className="astrid-callout-workflow" viewBox="0 0 168 48">
      <g fill="none" strokeLinecap="round" strokeWidth="1.7">
        {routes.map(({ d, color }) => (
          <g key={color}>
            <path d={d} stroke={color} />
            <path d={d} className="astrid-workflow-run" pathLength="1" strokeDasharray=".25 1"
              opacity="0" stroke="#fff9df" strokeWidth="2.5" />
            <path d={d} className="astrid-workflow-signal" pathLength="1" strokeDasharray=".17 1"
              opacity="0" stroke="#fff9df" strokeWidth="3.6" />
          </g>
        ))}
      </g>
      <rect x="7" y="11" width="27" height="26" rx="7" fill="#fff1d8" />
      <g className="astrid-workflow-repeat">
        <Repeat2 x="11" y="14.5" width="19" height="19" stroke="#593823" strokeWidth="2.5" />
      </g>
      <g className="astrid-workflow-step">
        <rect x="69" y="2" width="22" height="20" rx="5" fill="#ffc48e" />
        <Scissors x="72.5" y="4.5" width="15" height="15" stroke="#63321c" />
      </g>
      <g className="astrid-workflow-step">
        <rect x="69" y="26" width="22" height="20" rx="5" fill="#a2e3dc" />
        <AudioLines x="72" y="28" width="16" height="16" stroke="#163739" />
      </g>
      {[sunrise, forest].map((shot, i) => (
        <g key={shot} transform={i ? 'translate(131 18)' : 'translate(116 6)'}>
          <g className="astrid-workflow-result">
            <rect width="31" height="24" rx="4" fill="#231f30" stroke={i ? '#a2e3dc' : '#ffc48e'} strokeWidth="1.5" />
            <image href={shot} x="2" y="2" width="27" height="20" preserveAspectRatio="xMidYMid slice" />
          </g>
        </g>
      ))}
    </svg>
  );
}

const INTEGRATIONS = [
  { id: 'comfyui', name: 'ComfyUI' },
  { id: 'wan2gp', name: 'Wan2GP' },
  { id: 'hyperframes', name: 'HyperFrames' },
  { id: 'ai-toolkit', name: 'AI Toolkit' },
] as const;

function IntegrationLogos() {
  return (
    <ul className="astrid-callout-preview astrid-integration-logos" aria-label="Open-source integrations">
      {INTEGRATIONS.map(({ id, name }) => (
        <li key={id} data-integration={id}>
          <div className="astrid-tool-mark">
            <img src={`/integration-logos/${id}.webp`} alt={name} decoding="async" width={32} height={32} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export const PublicAstridCalloutPreview = memo(function PublicAstridCalloutPreview({
  chapter, audience, open = true,
}: { chapter: Chapter; audience: PublicAstridAudience; open?: boolean }) {
  // Keep the frame in the disclosure grid from the start. Build its inline
  // artwork in the opening commit and retain it through the closing animation.
  // Generate's photos and logos need the network, so start those immediately.
  const [shown, setShown] = useState(open);
  if (open && !shown) setShown(true);
  const agent = audience === 'agent';
  // Keep the four tools accessible by name alongside the chapter link.
  if (agent && chapter === GENERATE) return <IntegrationLogos />;
  return (
    <div className="astrid-callout-preview" aria-hidden="true">
      {shown && chapter === EXTEND && (agent ? <SharedBeats /> : <AmberOrbit />)}
      {chapter === GENERATE && <LocalRender />}
      {shown && chapter === EDIT && (agent ? <AgentWorkflow /> : <Edit />)}
    </div>
  );
});
