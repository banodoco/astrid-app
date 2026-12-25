import { memo, useEffect, useState, type CSSProperties } from 'react';
import { AudioLines, Cpu, History, MousePointer2 } from 'lucide-react';
import { icons, historyRows } from './journeyScript';
import { JOURNEY_DOWNBEATS, waveformPath, mixAt } from './journeyTiming';
import type { Director } from './useJourneyDirector';
import { StructureView } from './StructureView';
import structureSource from './StructureViewScene.ts?raw';
import { EditActor } from './EditActor';
import { LakeTray, Stamp } from './LakeTray';

const excerpt = structureSource
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => /^(const planes =|scene.add\(\.\.\.planes|plane.rotation.y|camera.lookAt)/.test(line))
  .slice(0, 3)
  .join('\n');

const Waveform = memo(function Waveform() {
  const bars = waveformPath({ count: 112, x: 1, y: 36, spacing: 2.5, amplitude: 27 });
  return (
    <svg className="j-wave" viewBox="0 0 280 72" aria-hidden="true">
      <path d={bars} stroke="currentColor" strokeWidth="1.7" />
      {JOURNEY_DOWNBEATS.map((sec) => (
        <path key={sec} fill="#ff7a2e" stroke="#ff7a2e" d={'M' + sec * 10 + ' 66V5h-4l4 6 4-6h-4'} />
      ))}
    </svg>
  );
});

function Stack({ d }: { d: Director }) {
  const n = d.step;
  const Icon = icons[n];
  return (
    <div className="j-stack" data-example={n}>
      {['Preview', 'Panels', 'Timeline', 'Agent', 'Runtime'].map((label, i) => (
        <span
          className="j-label"
          data-lit={i === [1, 3, 4][n]}
          key={label}
          style={{ '--i': i } as CSSProperties}
        >
          {label}
        </span>
      ))}
      <div className="j-agent">
        <img src="/astrid-mink-provisional.webp" alt="" />
        Astrid <span>Tools</span>
        <span>Workflows</span>
        <span>Models</span>
      </div>
      <div className="j-runtime">
        <Cpu /> Runtime <span>ComfyUI</span>
        <span>Wan2GP</span>
        {n === 2 && <b>LTX‑Video</b>}
      </div>
      {n === 2 && (
        <div className="j-model-route">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none">
            <path
              d="M25 100 H85 Q100 100 100 96 V4 Q100 0 85 0 H10"
              pathLength={1}
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <span>LTX‑Video</span>
        </div>
      )}
      <svg viewBox="61 28 15 52" preserveAspectRatio="none" className="j-wires">
        <path
          key={n}
          d={
            [
              'M62 36 H66 Q68 36 68 34 V30 H72',
              'M63 65 H67 Q69 65 69 63 V50 H72',
              'M66 79 H69 Q71 79 71 77 V64 H75',
            ][n]
          }
        />
      </svg>
      <div className="j-work">
        {n === 0 && (
          <div className="j-code">
            <small>StructureViewScene.ts</small>
            <code>{excerpt}</code>
          </div>
        )}
        <div className="j-window">
          <strong>
            <Icon size={16} />
            {['Structure of the edit', 'Beat-sync', 'LTX‑Video setup'][n]}
          </strong>
          <div className="j-view" hidden={n !== 0}>
            <StructureView active={n === 0 && !d.paused && !d.reduced && d.settled} />
          </div>
          {n === 0 ? null : n === 1 ? (
            <>
              <small>Music-video cut · Community workflow</small>
              <Waveform />
              <code>
                Audio analysis → 3 downbeats
                <br />✓ Saved for reuse
              </code>
            </>
          ) : (
            <>
              <small>Example install log</small>
              <code>
                ✓ Model files ready
                <br />✓ Added to Runtime
                <br />✓ Tool available in Agent
                <br />✓ Ready on your GPU
              </code>
            </>
          )}
          <Stamp key={n + '-' + d.take} verb={n === 2 ? 'installed' : 'built'} />
        </div>
        <img key={n} className="j-worker" src="/astrid-mink-tinkering.png" alt="" />
      </div>
    </div>
  );
}

function Edit({ d }: { d: Director }) {
  const { step } = d;
  return (
    <div className="j-edit" data-edit={step}>
      <div className="j-history">
        <strong>
          <History size={16} />
          History
        </strong>
        {!step && <p>Light study · 3 clips</p>}
        {historyRows.slice(Math.max(0, step - 4), step).map((row) => (
          <p key={row}>
            {row.startsWith('You') ? (
              <MousePointer2 size={15} fill="currentColor" />
            ) : (
              <img alt="" src="/astrid-mink-provisional.webp" />
            )}
            {row}
          </p>
        ))}
      </div>
      <div className="j-rhythm">
        <strong>
          <AudioLines size={16} />
          Beat-sync
        </strong>
        <Waveform />
        <small>{step < 3 ? 'Tool built by your agent' : '3 downbeats · 07 / 19 / 27 s'}</small>
      </div>
      {(d.settled || d.reduced) && <EditActor step={step} reduced={d.reduced} paused={d.paused} />}
      <div className="j-caption">
        {step < 5
          ? 'Editing Light study · 5 lake sources kept intact'
          : `0.6× Passing shapes  /  ${mixAt(step).fade} s crossfade`}
      </div>
    </div>
  );
}

const Illustration = memo(function Illustration({ d, leaving = false }: { d: Director; leaving?: boolean }) {
  // Only decorative overlays dissolve. Stop the outgoing camera, video and
  // edit actors immediately. The live surfaces travel independently below.
  const frame = leaving ? { ...d, paused: true, settled: false } : d;
  return (
    <div className="j-illustration" data-leaving={leaving} data-live={d.playing && !d.reduced}>
      {d.section === 2 && <Stack d={frame} />}
      {d.section === 3 && <LakeTray key={d.take} d={frame} />}
      {d.section === 4 && <Edit d={frame} />}
    </div>
  );
});

export const JourneyStage = memo(function JourneyStage({ director: d }: { director: Director }) {
  const [last, remember] = useState<Director>();
  const animate = d.active && !d.paused && !d.reduced;
  const outgoing = animate && last?.section !== d.section ? last : undefined;
  useEffect(() => {
    if (!outgoing) {
      // A quick flick must never resurrect an example that didn't settle.
      remember(animate && d.settled ? d : undefined);
      return;
    }
    const timer = window.setTimeout(() => remember(undefined), 260);
    return () => clearTimeout(timer);
  }, [d, animate, outgoing]);
  return (
    <div className="j-stage" aria-hidden="true">
      {outgoing && <Illustration key={outgoing.section} d={outgoing} leaving />}
      {d.section !== 1 && d.section !== 5 && <Illustration key={d.section} d={d} />}
    </div>
  );
});
