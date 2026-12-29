import { shotPalettes } from './journey/shotPalettes';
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

function LakePrints() {
  return (
    <div className="astrid-callout-prints">
      {lakeViews.map((shot) => <img key={shot} src={shot} alt="" />)}
    </div>
  );
}

// Compress the same 28-second envelope and three cues used by the full Beat-sync example.
const waveform = waveformPath({ count: 84, x: 1, y: 20, spacing: 2, amplitude: 15 });

function Score({ marked }: { marked: boolean }) {
  return (
    <svg className="astrid-callout-score" viewBox="0 0 168 40" preserveAspectRatio="none">
      <path d={waveform} stroke="currentColor" strokeWidth="1.4" />
      {marked && JOURNEY_DOWNBEATS.map((beat) => (
        <path key={beat} transform={`translate(${168 * beat / SCORE_SECONDS} 0)`} fill="#fff6de"
          d="M-5 1H5L1 7V39H-1V7Z" />
      ))}
    </svg>
  );
}

// Keep the preview in register with the same five samples as the Agent tool.
function LakePalette() {
  const { samples } = shotPalettes[0];
  return (
    <div className="astrid-callout-palette">
      <div>
        <img src={sunrise} alt="" />
        {samples.map(({ x, y, color }, i) => (
          <i
            key={color}
            style={{ left: x * 100 + '%', top: y * 100 + '%', animationDelay: i * 165 + 'ms' }}
          />
        ))}
      </div>
      {samples.map(({ color }, i) => (
        <b key={color} style={{ backgroundColor: color, animationDelay: 90 + i * 165 + 'ms' }} />
      ))}
    </div>
  );
}

function Edit({ sync }: { sync: boolean }) {
  return (
    <div className="astrid-callout-edit" data-sync={sync}>
      <div>
        {lakeViews.map((shot) => <img key={shot} src={shot} alt="" />)}
      </div>
      <Score marked={sync} />
    </div>
  );
}

export function PublicAstridCalloutPreview({ chapter, audience }: { chapter: Chapter; audience: PublicAstridAudience }) {
  const agent = audience === 'agent';
  return (
    <div className="astrid-callout-preview" aria-hidden="true">
      {chapter === EXTEND && (agent ? <LakePalette /> : <AmberOrbit />)}
      {chapter === GENERATE && <LakePrints />}
      {chapter === EDIT && <Edit sync={agent} />}
    </div>
  );
}
