import { AudioLines, Cpu, Play, Scissors, Image as Picture, UserRound } from 'lucide-react';
import { GENERATE, EDIT, EXTEND, type Chapter } from './journey/JourneyContext';
import type { PublicAstridAudience } from './publicAstridMotion';
import { JOURNEY_DOWNBEATS, SCORE_SECONDS, waveformPath } from './journey/journeyTiming';
import sunrise from './journey/lake-previews/01.webp?url';
import trees from './journey/lake-previews/02.webp?url';
import peaks from './journey/lake-previews/03.webp?url';
import forest from './journey/lake-previews/04.webp?url';
import mountains from './journey/lake-previews/05.webp?url';
const lakeViews = [sunrise, trees, peaks, forest, mountains];

// A single projected loop suggests the amber bead rig without keeping a second canvas running.
const orbit = 'M5 22C-1 35 27 38 40 27S44 0 29 4 15 33 33 38 68 23 55 14 5 10 5 22Z';

function AmberOrbit() {
  return (
    <div className="astrid-callout-orbit">
      <img src={sunrise} alt="" />
      <svg viewBox="0 0 60 42" fill="none" strokeLinecap="round">
        <path d={orbit} stroke="#dd6d19" strokeWidth="1.2" />
        <path d={orbit} stroke="#ff982e" strokeWidth="3.1" strokeDasharray=".1 3.4" />
        <path d={orbit} stroke="#fff4ba" strokeWidth="1.6" strokeDasharray=".1 3.4" transform="translate(-.3 -.6)" />
      </svg>
    </div>
  );
}

// One still resolves on the machine, then the same view fills a movie
// frame. The camera move uses the existing poster, without another player.
function LocalRender() {
  return (
    <div className="astrid-callout-render">
      <div className="astrid-render-source">
        <img src={sunrise} alt="" />
      </div>
      <span className="astrid-render-chip">
        <Cpu size={18} strokeWidth={1.7} />
      </span>
      <div className="astrid-render-film">
        <img src={sunrise} alt="" />
        <Play size={16} fill="currentColor" strokeWidth={1.4} />
      </div>
    </div>
  );
}

const waveform = waveformPath({ count: 84, x: 1, y: 20, spacing: 2, amplitude: 15 });

function Edit() {
  return (
    <div className="astrid-callout-edit">
      <div>
        {lakeViews.map((shot) => <img key={shot} src={shot} alt="" />)}
      </div>
      <svg className="astrid-callout-score" viewBox="0 0 168 40" preserveAspectRatio="none">
        <path d={waveform} stroke="currentColor" strokeWidth="1.4" />
      </svg>
    </div>
  );
}

// The shareable beat tool finds the same three downbeats as the Timeline
// layer. The two people receive the marked score together.
function SharedBeats() {
  return (
    <svg className="astrid-callout-beats" viewBox="0 0 168 48">
      <path d="M7 25H161" stroke="#595269" />
      <g transform="translate(7 5) scale(.66 1)">
        <path d={waveform} stroke="#ffc484" strokeWidth="1.65" />
        {JOURNEY_DOWNBEATS.map((beat, i) => (
          <g key={beat} transform={`translate(${168 * beat / SCORE_SECONDS} 0)`}>
            <path className="astrid-beat-pin" d="M-6 0H6L1 7V39H-1V7Z" fill="#ff854a"
              style={{ animationDelay: `calc(var(--preview-at) + ${i * 170}ms)` }} />
          </g>
        ))}
      </g>
      <g className="astrid-tool-users">
        <circle cx="133" cy="21" r="12" fill="#fcb072" stroke="#232135" strokeWidth="2" />
        <UserRound x="126" y="14" width="14" height="14" stroke="#63321c" strokeWidth="2.4" />
        <circle cx="149" cy="28" r="12" fill="#cfd3ff" stroke="#232135" strokeWidth="2" />
        <UserRound x="142" y="21" width="14" height="14" stroke="#373572" strokeWidth="2.4" />
      </g>
    </svg>
  );
}

// Picture and sound run through separate branches of the saved workflow.
// The cut resolves into a single, playable shot.
function AgentWorkflow() {
  return (
    <svg className="astrid-callout-workflow" viewBox="0 0 168 48">
      <g fill="none" strokeLinecap="round" strokeWidth="1.8">
        <path d="M31 24H41C51 24 48 11 58 11H69M89 11H98C108 11 105 24 116 24H129"
          stroke="#ffac68" pathLength="1" />
        <path d="M31 24H41C51 24 48 37 58 37H69M89 37H98C108 37 105 24 116 24H129"
          stroke="#afaaff" pathLength="1" />
      </g>
      <rect x="7" y="12" width="24" height="24" rx="6" fill="#fff5e3" />
      <Picture x="11" y="16" width="16" height="16" stroke="#49362d" />
      <rect x="69" y="2" width="20" height="19" rx="5" fill="#ffc48e" />
      <Scissors x="72" y="4.5" width="14" height="14" stroke="#63321c" />
      <rect x="69" y="27" width="20" height="19" rx="5" fill="#d2cdff" />
      <AudioLines x="72" y="29.5" width="14" height="14" stroke="#393570" />
      <rect x="128" y="11" width="33" height="26" rx="5" fill="#544d62" stroke="#ffe0bf" />
      <g className="astrid-workflow-result">
        <image href={sunrise} x="130" y="13" width="29" height="22" preserveAspectRatio="xMidYMid slice" />
        <circle cx="144.5" cy="24" r="8" fill="#20192c" fillOpacity=".76" />
        <path d="M142 19.5L149 24L142 28.5Z" fill="white" />
      </g>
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
