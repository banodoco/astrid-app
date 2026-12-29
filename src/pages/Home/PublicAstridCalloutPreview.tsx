import { useId } from 'react';
import { AudioLines, Cpu, MousePointer2, Play, Repeat2, Scissors, UserRound } from 'lucide-react';
import { GENERATE, EDIT, EXTEND, type Chapter } from './journey/JourneyContext';
import type { PublicAstridAudience } from './publicAstridMotion';
import { JOURNEY_DOWNBEATS, SCORE_SECONDS, waveformPath } from './journey/journeyTiming';
import sunrise from './journey/lake-previews/01.webp?url';
import trees from './journey/lake-previews/02.webp?url';
import peaks from './journey/lake-previews/03.webp?url';
import forest from './journey/lake-previews/04.webp?url';
import mountains from './journey/lake-previews/05.webp?url';

const lakeViews = [sunrise, trees, peaks, forest, mountains];
const waveform = waveformPath({ count: 84, x: 1, y: 20, spacing: 2, amplitude: 15 });

// A single mask threads the three layers of light around the projected
// trefoil together. Each copy needs its own mask during a card handoff.
const orbit = 'M5 24C5 7 59 3 68 18S36 45 26 32 40 -5 50 7 33 42 13 34Q5 31 5 24Z';

function AmberOrbit() {
  const thread = useId();
  return (
    <div className="astrid-callout-orbit">
      <img src={sunrise} alt="" />
      <svg viewBox="0 0 74 42" fill="none" strokeLinecap="round">
        <mask id={thread}>
          <path d={orbit} pathLength="1" stroke="white" strokeWidth="7" strokeDasharray="1" />
        </mask>
        <g mask={`url(#${thread})`}>
          <path d={orbit} stroke="#ad400a" strokeWidth="4.3" strokeDasharray=".1 4.2" />
          <path d={orbit} stroke="#ff9e2f" strokeWidth="3.6" strokeDasharray=".1 4.2" transform="translate(0 -.4)" />
          <path d={orbit} stroke="#fff9cd" strokeWidth="2" strokeDasharray=".1 4.2" transform="translate(-.3 -1)" />
        </g>
      </svg>
    </div>
  );
}

function LocalRender() {
  return (
    <div className="astrid-callout-render">
      <div className="astrid-render-source">
        <img src={peaks} alt="" />
      </div>
      <span className="astrid-render-chip">
        <Cpu size={21} />
      </span>
      <div className="astrid-render-film">
        <img src={peaks} alt="" />
        <Play size={16} fill="currentColor" strokeWidth={1.4} />
      </div>
    </div>
  );
}

// Each pointer stays attached to its own clip as the first cut is
// shortened by two seconds, then Astrid slides the rest into the gap.
function Edit() {
  return (
    <div className="astrid-callout-edit">
      <div className="astrid-edit-clips">
        {lakeViews.map((shot, i) => (
          <div key={shot}>
            <img src={shot} alt="" />
            {(i === 0 || i === 2) && (
              <MousePointer2 size={17} stroke="#1c1c2b" strokeWidth={1.8} fill="currentColor" />
            )}
          </div>
        ))}
      </div>
      <svg className="astrid-callout-score" viewBox="0 0 168 40" preserveAspectRatio="none">
        <path d={waveform} stroke="currentColor" strokeWidth="1.4" />
      </svg>
    </div>
  );
}

function SharedBeats() {
  return (
    <svg className="astrid-callout-beats" viewBox="0 0 168 48">
      <g transform="translate(7 5) scale(.6 1)">
        <path d={waveform} stroke="#575778" strokeWidth="1.7" />
        <path d={waveform} className="astrid-beat-scan" stroke="#cfbfff" strokeWidth="1.7" />
        {JOURNEY_DOWNBEATS.map((beat, i) => (
          <g key={beat} transform={`translate(${168 * beat / SCORE_SECONDS} 0)`}>
            <path className="astrid-beat-pin" d="M-6 0H6V5L1 9V38H-1V9L-6 5Z" fill="#ff985a"
              style={{ animationDelay: `calc(var(--preview-at) + ${210 + i * 120}ms)` }} />
          </g>
        ))}
      </g>
      <path className="astrid-beat-share" d="M109 25C118 25 116 14 125 14M109 25C121 25 119 35 140 35"
        stroke="#ffaf7a" strokeWidth="1.6" pathLength="1" fill="none" />
      <g className="astrid-beat-user">
        <circle cx="133" cy="15" r="12" fill="#ffb57d" stroke="#26233e" strokeWidth="2" />
        <UserRound x="126" y="8" width="14" height="14" stroke="#63321c" strokeWidth="2.4" />
      </g>
      <g className="astrid-beat-user">
        <circle cx="149" cy="32" r="12" fill="#d4cdff" stroke="#26233e" strokeWidth="2" />
        <UserRound x="142" y="25" width="14" height="14" stroke="#373572" strokeWidth="2.4" />
      </g>
    </svg>
  );
}

// The saved routes stay in place as each new shot passes through.
const routes = [
  { color: '#ffac68', d: 'M32 24H43C55 24 48 12 61 12H99C112 12 105 24 119 24H130' },
  { color: '#85d4cd', d: 'M32 24H43C55 24 48 36 61 36H99C112 36 105 24 119 24H130' },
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
          </g>
        ))}
      </g>
      <rect x="7" y="11" width="27" height="26" rx="7" fill="#fff1d8" />
      <Repeat2 x="11" y="14.5" width="19" height="19" stroke="#593823" strokeWidth="2.5" />
      <rect x="69" y="2" width="22" height="20" rx="5" fill="#ffc48e" />
      <Scissors x="72.5" y="4.5" width="15" height="15" stroke="#63321c" />
      <rect x="69" y="26" width="22" height="20" rx="5" fill="#a2e3dc" />
      <AudioLines x="72" y="28" width="16" height="16" stroke="#163739" />
      {[sunrise, forest].map((shot, i) => (
        <g key={shot} transform={i ? 'translate(130 15)' : 'translate(124 8)'}>
          <g className="astrid-workflow-result">
            <rect width="31" height="24" rx="4" fill="#231f30" stroke={i ? '#a2e3dc' : '#ffc48e'} strokeWidth="1.5" />
            <image href={shot} x="2" y="2" width="27" height="20" preserveAspectRatio="xMidYMid slice" />
          </g>
        </g>
      ))}
    </svg>
  );
}

export function PublicAstridCalloutPreview({ chapter, audience }: { chapter: Chapter; audience: PublicAstridAudience }) {
  const agent = audience === 'agent';
  return (
    <div className="astrid-callout-preview" aria-hidden="true">
      {chapter === EXTEND && (agent ? <SharedBeats /> : <AmberOrbit />)}
      {chapter === GENERATE && <LocalRender />}
      {chapter === EDIT && (agent ? <AgentWorkflow /> : <Edit />)}
    </div>
  );
}
