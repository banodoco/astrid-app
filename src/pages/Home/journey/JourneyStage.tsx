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
import { type Countdown, historyDelay, runCountdown } from './journeyMotion';
import { icons, recentHistory } from './journeyScript';
import { JOURNEY_DOWNBEATS, MIDDLE_RETIME, waveformPath, mixAt } from './journeyTiming';
import type { Director } from './useJourneyDirector';
import { StructureView } from './StructureView';
import structureSource from './StructureViewScene.ts?raw';
import { EditActor } from './EditActor';
import { createLakeStills, LakeTray, Stamp } from './LakeTray';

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

// Measure the ports on the tilted plates in CSS pixels. A normalized
// viewBox with a non-scaling stroke can strand a dash halfway up the wire.
function ExtensionRoute({
  port,
  workflow,
}: {
  port: RefObject<HTMLElement>;
  workflow?: RefObject<HTMLElement>;
}) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = box.current;
    const elbow = host?.querySelector('path');
    const runtime = port.current;
    const slot = runtime?.parentElement;
    const socket = workflow?.current;
    const tag = socket?.parentElement ?? host?.querySelector('span');
    if (!host || !elbow || !runtime || !slot || !tag) return;

    const connect = () => {
      const area = host.getBoundingClientRect();
      const bottom = runtime.getBoundingClientRect();
      const top = socket?.getBoundingClientRect();
      // The inspector label scales in. Use its final edge from the start.
      const x = bottom.left - area.left;
      const y = bottom.top - area.top;
      const endX = top ? top.left - area.left : tag.offsetLeft + tag.offsetWidth - 3;
      const endY = top ? top.top - area.top : 0;
      const side = Math.max(area.width, x + 6, endX + 6);
      const r = Math.min(11, (side - x) * 0.7, (side - endX) * 0.7, Math.abs(y - endY) * 0.4);
      elbow.setAttribute(
        'd',
        `M${x} ${y} H${side - r} Q${side} ${y} ${side} ${y - r} V${endY + r} Q${side} ${endY} ${side - r} ${endY} H${endX}`,
      );
    };
    const observer = new ResizeObserver(connect);
    for (const element of [host, slot, tag]) observer.observe(element);
    // Either plate can still be rising when a tab is chosen.
    const plates = [slot.parentElement, socket?.parentElement?.parentElement];
    for (const plate of plates) plate?.addEventListener('animationend', connect);
    connect();
    return () => {
      observer.disconnect();
      for (const plate of plates) plate?.removeEventListener('animationend', connect);
    };
  }, [port, workflow]);
  return (
    <div className={workflow ? 'j-analysis-route' : 'j-model-route'} ref={box}>
      <svg>
        <path pathLength={1} />
      </svg>
      {!workflow && <span>LTX‑Video</span>}
    </div>
  );
}

function Stack({ d }: { d: Director }) {
  const n = d.step;
  const Icon = icons[n];
  const port = useRef<HTMLElement>(null);
  const workflow = useRef<HTMLElement>(null);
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
        <span>Models</span>
        <span className="j-workflow-slot">
          Workflows
          <i ref={workflow} />
        </span>
      </div>
      <div className="j-runtime">
        <Cpu /> Runtime <span>ComfyUI</span>
        <span className="j-runner">Wan2GP</span>
        {n !== 0 && (
          <div className="j-model-slot" key={n}>
            <b>{n === 1 ? 'Audio analysis' : 'LTX‑Video'}</b>
            <i ref={port} />
          </div>
        )}
      </div>
      {n !== 0 && <ExtensionRoute key={n} port={port} workflow={n === 1 ? workflow : undefined} />}
      {n !== 1 && (
        <svg viewBox="61 28 15 60" preserveAspectRatio="none" className="j-wires">
          <path key={n} d={n === 0 ? 'M62 39 H66 Q68 39 68 37 V30 H72' : 'M71 60 H69'} />
          {n === 2 && <circle cx="69" cy="60" r="0.33" fill="var(--j-orange)" />}
        </svg>
      )}
      <div className="j-work">
        {n === 0 && (
          <div className="j-code">
            <small>StructureViewScene.ts</small>
            <code>{excerpt}</code>
          </div>
        )}
        <div className="j-window">
          <div className="j-extension-title">
            <strong>
              <Icon size={16} />
              {['Structure of the edit', 'Beat-sync', 'LTX‑Video setup'][n]}
            </strong>
            {n === 1 && (
              <small>
                <span>Music-video cut · </span>Community workflow
              </small>
            )}
            {n === 2 && <small>Example install log</small>}
          </div>
          <div className="j-view" hidden={n !== 0}>
            <StructureView active={n === 0 && !d.paused && !d.reduced && d.settled} />
          </div>
          {n === 0 ? null : n === 1 ? (
            <>
              <Waveform />
              <code className="j-times">
                <span>3 downbeats</span>07 / 19 / 27 s
                <span>
                  <br />✓ Saved for reuse
                </span>
              </code>
            </>
          ) : (
            <code className="j-install-log">
              <span>✓ Model files ready</span>
              <span>✓ Added to Runtime</span>
              <span>✓ Available in Agent</span>
              <span>✓ Ready on your GPU</span>
            </code>
          )}
          <Stamp key={n + '-' + d.take} verb={n === 2 ? 'installed' : 'built'} />
        </div>
        <img key={n} className="j-worker" src="/astrid-mink-tinkering.png" alt="" />
      </div>
    </div>
  );
}

// Keep the previous rows on screen until the move has finished. Delaying
// only the new row's opacity leaves a one-line phone history empty.
function EditHistory({ d }: { d: Director }) {
  const { step, repeatingMix, paused } = d;
  // An outgoing illustration keeps the last visible row as its panel closes.
  const live = d.playing && !d.reduced && (d.settled || paused);
  const [record, publish] = useState({ step, repeatingMix });
  const held = useRef<Countdown | null>(null);
  useEffect(() => {
    if (!live || paused || step === record.step) return;
    return runCountdown(held, step, historyDelay(step), () => publish({ step, repeatingMix }));
  }, [live, paused, step, repeatingMix, record.step]);

  const shown = live ? record : d;
  return (
    <div className="j-history">
      <strong>
        <History size={16} />
        History
      </strong>
      {!shown.step && <p>Light study · 3 clips</p>}
      {recentHistory(shown.step, shown.repeatingMix).map((row) => (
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
  );
}

function Edit({ d }: { d: Director }) {
  const { step } = d;
  return (
    <div className="j-edit" data-edit={step}>
      <EditHistory key={d.take} d={d} />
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
          : `${MIDDLE_RETIME.speed}× Passing shapes  /  ${mixAt(step).fade} s crossfade`}
      </div>
    </div>
  );
}

type IllustrationProps = {
  d: Director;
  still: ReturnType<typeof createLakeStills>;
  leaving?: boolean;
};

const Illustration = memo(function Illustration({ d, still, leaving = false }: IllustrationProps) {
  // Keep the actual panels mounted for the return path, but stop the
  // camera, media and actors as soon as the chapter loses the stage.
  const frame = leaving ? { ...d, paused: true, settled: false } : d;
  return (
    <div className="j-illustration" data-leaving={leaving} data-live={d.playing && !d.reduced}>
      {d.section === 2 && <Stack d={frame} />}
      {d.section === 3 && <LakeTray key={d.take} d={frame} still={still} />}
      {d.section === 4 && <Edit d={frame} />}
    </div>
  );
});

export const JourneyStage = memo(function JourneyStage({ director: d }: { director: Director }) {
  const [last, remember] = useState<Director>();
  const [still] = useState(createLakeStills);
  const animate = d.active && !d.paused && !d.reduced;
  // Edit and Vision already share a natural scroll boundary. Keep the
  // edit on its page as it leaves, even when the visitor stops halfway.
  const leavingPage = d.active && d.section === 5 && last?.section === 4;
  const outgoing = (leavingPage || animate) && last?.section !== d.section ? last : undefined;
  useEffect(() => {
    if (!outgoing) {
      // A quick flick must never resurrect an example that didn't settle.
      remember(animate && d.settled ? d : undefined);
      return;
    }
    if (leavingPage) return;
    // Allow the last plate to close. Reversing before then reuses that
    // element, so CSS can turn it around at its current position.
    const timer = window.setTimeout(() => remember(undefined), 720);
    return () => clearTimeout(timer);
  }, [d, animate, outgoing, leavingPage]);
  return (
    <div className="j-stage" aria-hidden="true">
      {outgoing && <Illustration key={outgoing.section} d={outgoing} still={still} leaving />}
      {d.section !== 1 && d.section !== 5 && <Illustration key={d.section} d={d} still={still} />}
    </div>
  );
});
