import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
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
      <path className="j-bars" d={bars} stroke="currentColor" strokeWidth="1.7" />
      {JOURNEY_DOWNBEATS.map((sec, i) => (
        <g
          key={sec}
          className="j-beat"
          transform={'translate(' + sec * 10 + ' 0)'}
          style={{ '--second': sec, '--i': i } as CSSProperties}
        >
          <path d="M0 68V9M-5 3H5L0 11Z" />
          <circle cy="36" r="5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </g>
      ))}
      <path className="j-pass" d="M0 2V70M-3 62H3V69H-3Z" />
    </svg>
  );
});

// Work in CSS pixels. A normalized viewBox combined with a non-scaling
// stroke can leave a dash only partway up a tall cable. The port sits on
// the tilted plate, so read its position after layout, not the label width.
function ModelRoute({ port }: { port: RefObject<HTMLElement> }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const source = port.current;
    const host = box.current;
    const elbow = host?.querySelector('path');
    const tag = host?.querySelector('span');
    const slot = source?.parentElement;
    if (!host || !elbow || !tag || !source || !slot) return;

    const connect = () => {
      const area = host.getBoundingClientRect();
      const start = source.getBoundingClientRect();
      const x = start.left - area.left;
      const y = start.top - area.top;
      const side = Math.max(area.width, x + 6);
      const end = tag.offsetLeft + tag.offsetWidth - 3;
      const r = Math.min(11, (side - x) * 0.7, (side - end) * 0.7);
      elbow.setAttribute(
        'd',
        `M${x} ${y} H${side - r} Q${side} ${y} ${side} ${y - r} V${r} Q${side} 0 ${side - r} 0 H${end}`,
      );
    };
    const observer = new ResizeObserver(connect);
    for (const element of [host, slot, tag]) observer.observe(element);
    // A visitor can choose New model while the plate is still rising.
    const plate = slot.parentElement;
    plate?.addEventListener('animationend', connect);
    connect();
    return () => {
      observer.disconnect();
      plate?.removeEventListener('animationend', connect);
    };
  }, [port]);
  return (
    <div className="j-model-route" ref={box}>
      <svg>
        <path pathLength={1} />
      </svg>
      <span>LTX‑Video</span>
    </div>
  );
}

function Stack({ d }: { d: Director }) {
  const n = d.step;
  const Icon = icons[n];
  const port = useRef<HTMLElement>(null);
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
        {n === 2 && (
          <div className="j-model-slot">
            <b>LTX‑Video</b>
            <i ref={port} />
          </div>
        )}
      </div>
      {n === 2 && <ModelRoute port={port} />}
      <svg viewBox="61 28 15 60" preserveAspectRatio="none" className="j-wires">
        <path
          key={n}
          d={['M62 39 H66 Q68 39 68 37 V30 H72', 'M63 70 H67 Q69 70 69 68 V50 H72', 'M71 60 H69'][n]}
        />
        {n === 2 && <circle cx="69" cy="60" r="0.33" fill="var(--j-orange)" />}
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
              <code className="j-times">
                <span>3 downbeats</span>07 / 19 / 27 s
                <span>
                  <br />✓ Saved for reuse
                </span>
              </code>
            </>
          ) : (
            <>
              <small>Example install log</small>
              <code className="j-install-log">
                <span>✓ Model files ready</span>
                <span>✓ Added to Runtime</span>
                <span>✓ Available in Agent</span>
                <span>✓ Ready on your GPU</span>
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
      {/* A reduced-motion deep link can arrive before the editor. Its
          zero-delay settle still waits for the real timeline to mount. */}
      {d.settled && <EditActor step={step} reduced={d.reduced || !d.playing} paused={d.paused} />}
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
