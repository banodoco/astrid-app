import { useLayoutEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { JOURNEY_DOWNBEATS, SCORE_SECONDS, waveformPath } from './journeyTiming';
import { EXTEND } from './JourneyContext';
import { layers, conversations } from './journeyScript';
import { StructureView } from './StructureView';
import { Check, MessageCircle } from 'lucide-react';
import { RuntimeJob, RuntimePlate } from './RuntimeDemo';
import { Orbit } from './Orbit';
import { LayerSignal } from './LayerSignal';
import { usePocketLayout } from './JourneyMessenger';
import { layerTiming, runtimeTiming } from './journeyMotion';
import { useExampleHandoff, useLayerLead } from './useExampleHandoff';
import type { Director } from './useJourneyDirector';

function BeatTimes() {
  return (
    <div className="j-beat-times">
      {JOURNEY_DOWNBEATS.map((beat) => (
        <span
          key={beat}
          style={
            {
              left: (100 * beat) / SCORE_SECONDS + '%',
              '--second': beat,
            } as CSSProperties
          }
        >
          {beat} s
        </span>
      ))}
    </div>
  );
}

// Each detected marker rolls the previous reading out of the register.
// The final count is also the static view for direct selection.
function ScanTrack() {
  return (
    <div className="j-scan-track">
      Lake at dawn
      <div>
        {JOURNEY_DOWNBEATS.map((beat, n) => (
          <span key={beat} style={{ '--second': beat } as CSSProperties}>
            {n ? n + (n === 1 ? ' downbeat' : ' downbeats') : SCORE_SECONDS + ' s'}
          </span>
        ))}
        <span>{JOURNEY_DOWNBEATS.length} downbeats</span>
      </div>
    </div>
  );
}

// Keep the same signal under the cut strip and the orbit rig. The beat
// markers are independent of clip boundaries until the later edit.
const score = waveformPath({
  count: 112,
  x: 1,
  y: 36,
  spacing: 2.5,
  amplitude: 27,
});

function Markers({ clips = false }: { clips?: boolean }) {
  return (
    <div className={clips ? 'j-strip' : 'j-orbit-score'}>
      {clips && (
        <div>
          {[1, 2, 3, 4, 5].map((i) => (
            <img src={`/astrid/journey/lake-0${i}-wide.webp`} alt="" key={i} />
          ))}
        </div>
      )}
      <svg viewBox="0 0 280 72" preserveAspectRatio="none">
        <path d={score} stroke="currentColor" strokeWidth="1.8" />
      </svg>
      <BeatTimes />
      {JOURNEY_DOWNBEATS.map((sec) => (
        <i
          key={sec}
          style={
            {
              left: (100 * sec) / SCORE_SECONDS + '%',
              '--second': sec,
            } as CSSProperties
          }
        />
      ))}
      {!clips && <span className="j-orbit-cursor" />}
    </div>
  );
}

function LayerButtons({ d, leaving }: { d: Director; leaving: boolean }) {
  return (
    <div role="tablist" aria-label="Editor layers" aria-orientation="vertical" className="j-layer-list">
      {layers.map(({ name }, i) => (
        <button
          key={name}
          type="button"
          className="j-layer-button"
          id={'example-' + i}
          role="tab"
          aria-controls="j-example-result"
          aria-selected={d.step === i}
          aria-description={conversations[EXTEND][i][1]}
          tabIndex={!leaving && d.step === i ? 0 : -1}
          onClick={() => d.select(i)}
          onKeyDown={(e) => {
            const direction = {
              ArrowUp: i + 1,
              ArrowRight: i + 1,
              ArrowLeft: i - 1,
              ArrowDown: i - 1,
              Home: 0,
              End: layers.length - 1,
            }[e.key];
            if (direction === undefined) return;
            e.preventDefault();
            e.stopPropagation();
            const next = (direction + layers.length) % layers.length;
            document.getElementById('example-' + next)?.focus({ preventScroll: true });
            d.select(next);
          }}
        >
          <span>{name}</span>
        </button>
      ))}
    </div>
  );
}

export function LayerStack({ d, leaving, waveform }: { d: Director; leaving: boolean; waveform: ReactNode }) {
  const { host, step: n, take, withdrawing } = useExampleHandoff(d, leaving);
  const { icon: Icon, tool, result, source } = layers[n];
  const desktop = !usePocketLayout();
  const lead = useLayerLead(d);
  const [surfaces, setSurfaces] = useState<{
    preview: Element | null;
    tabs: Element | null;
  }>();
  useLayoutEffect(() => {
    const site = host.current?.closest('.astrid-showcase');
    if (!site || leaving || n < 3) return;
    const preview = site.querySelector('.astrid-player-surface');
    const inspector = site.querySelector('.astrid-inspector-surface');
    const findTabs = () => inspector?.querySelector("[role='tablist'].grid-cols-4") ?? null;
    const tabs = findTabs();
    setSurfaces({ preview, tabs });
    // On a direct link the inspector can still be loading when someone
    // selects Panels. Install the tab as soon as its real host mounts.
    if (!inspector || tabs) return;
    const ready = new MutationObserver(() => {
      const target = findTabs();
      if (!target) return;
      ready.disconnect();
      setSurfaces({ preview, tabs: target });
    });
    ready.observe(inspector, { childList: true, subtree: true });
    return () => ready.disconnect();
  }, [n, host, d.settled, leaving]);
  const live = d.playing && !d.reduced;
  // A hand-picked Runtime tab replays locally without resending the
  // prompt or advancing any of the other layers.
  const [loop, setLoop] = useState(0);
  const runtime = n === 0 && !d.reduced;
  const pinned = runtime && !live && !leaving && !withdrawing;
  const intro = desktop && live ? lead : 0;
  const receive = n === 0
    ? intro + runtimeTiming.receive
    : desktop ? lead + layerTiming.receive : [0, 2140, 1550, 1750, 1400][n];
  // The preview and inspector live outside the stack. Give both the
  // same instant as the socket, just before the chat confirms the change.
  const arrival = receive - 100;
  const cue = n + '-' + take;
  const timing = {
    '--j-connect': lead + layerTiming.connect + 'ms',
    '--j-load': lead + layerTiming.load + 'ms',
    '--j-reveal': lead + layerTiming.reveal + 'ms',
    '--j-receive': receive + 'ms',
    '--j-arrival': arrival + 'ms',
    '--j-job-start': intro + runtimeTiming.switchAt + 'ms',
    '--j-rewind': runtimeTiming.dwell - 350 + 'ms',
    '--j-wire-change': (desktop ? lead + layerTiming.reveal : 325) + 'ms',
  } as CSSProperties;
  const active = !withdrawing && !d.paused && !d.reduced && d.settled;
  return (
    <div
      ref={host}
      style={timing}
      className="j-stack"
      data-layer={n}
      data-withdraw={withdrawing}
      data-runtime={runtime ? (pinned ? 'repeat' : 'once') : undefined}
    >
      <LayerButtons d={d} leaving={leaving} />
      <div className="j-agent" aria-hidden="true">
        <img src="/astrid-mink-provisional.webp" alt="" />
        Astrid{' '}
        <span className="j-tool-slot">
          {n > 0 ? (
            <>
              <i className="j-tool-original">Tools</i>
              <i className="j-tool-installed">Beat-sync</i>
            </>
          ) : (
            'Tools'
          )}
        </span>
        <span>Models</span>
        <span>Workflows</span>
      </div>
      <RuntimePlate
        key={'runtime-' + take + '-' + loop}
        showClip={n === 0 && d.settled && !d.reduced && !leaving}
        paused={d.paused}
      />
      <div
        className="j-work"
        id="j-example-result"
        role="tabpanel"
        aria-live="off"
        aria-labelledby={'example-' + d.step}
      >
        <div className="j-layer-card">
          <div className="j-layer-title" key={'title' + n}>
            <strong>
              <Icon size={16} />
              {tool}
            </strong>
            <small aria-hidden="true">0{n + 1} / 05</small>
            {!desktop && (
              <span className="j-layer-request" aria-hidden="true">
                <MessageCircle size={13} />
                {conversations[EXTEND][n][0]}
              </span>
            )}
          </div>
          <div className="j-layer-media" aria-hidden="true">
            <div className="j-layer-view" hidden={n !== 3}>
              <StructureView active={active && n === 3} />
            </div>
            {n !== 3 && (
              <div key={n + '-' + take} className="j-layer-scene">
                {n === 0 && <RuntimeJob key={loop} repeat={pinned ? () => setLoop((value) => value + 1) : undefined} />}
                {n === 1 && (
                  <div className="j-analysis">
                    <ScanTrack />
                    {waveform}
                    <BeatTimes />
                  </div>
                )}
                {n === 2 && <Markers clips />}
                {n === 4 && (
                  <>
                    <Orbit
                      active={active}
                      preview={leaving ? null : surfaces?.preview}
                      timed={live ? arrival : 0}
                      motion={!d.reduced && d.settled}
                    />
                    <Markers />
                  </>
                )}
              </div>
            )}
            {desktop && live && n > 1 && (
              <div className="j-layer-loading" key={'load' + cue}>
                <span />
                <span />
                <span />
                <span />
                <span />
              </div>
            )}
          </div>
          {desktop && (
            <div className="j-layer-receipt" key={'status' + cue + '-' + loop} aria-hidden="true">
              <div className="j-layer-progress">{source}</div>
              <div className="j-layer-complete">
                <Check size={14} />
                {result}
              </div>
            </div>
          )}
          <span className="sr-only">{conversations[EXTEND][n][1]}</span>
        </div>
      </div>
      {n >= 3 &&
        !leaving &&
        surfaces?.tabs &&
        createPortal(
          <span
            className="j-installed-panel"
            data-installing={live && n === 3}
            style={{ animationDelay: arrival + 'ms' }}
            aria-hidden="true"
          >
            3D
          </span>,
          surfaces.tabs,
        )}
      {!leaving && (
        <LayerSignal key={cue} index={n} settled={d.settled} desktop={desktop} direct={!live && active} />
      )}
    </div>
  );
}
