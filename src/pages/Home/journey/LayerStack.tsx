import { useCallback, useLayoutEffect, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { JOURNEY_DOWNBEATS, SCORE_SECONDS, waveformPath } from './journeyTiming';
import { EXTEND } from './JourneyContext';
import { layers, conversations } from './journeyScript';
import { BeatTimeline } from './BeatExamples';
import { ColorTool } from './ColorTool';
import { StructureView } from './StructureView';
import { Check, MessageCircle } from 'lucide-react';
import { RuntimeJob, RuntimePlate, useLayerFilm } from './RuntimeDemo';
import { Orbit } from './Orbit';
import { LayerSignal } from './LayerSignal';
import { usePocketLayout } from './JourneyMessenger';
import { layerTiming, openingLayerLead, pocketResultAt, runtimeTiming } from './journeyMotion';
import { useExampleHandoff, useChapterEntry } from './useExampleHandoff';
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

// Keep the same signal under the cut strip and the orbit rig. The beat
// markers are independent of clip boundaries until the later edit.
const score = waveformPath({
  count: 112,
  x: 1,
  y: 36,
  spacing: 2.5,
  amplitude: 27,
});

function Markers() {
  return (
    <div className="j-orbit-score">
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
      <span className="j-orbit-cursor" />
    </div>
  );
}

function LayerButtons({ step, select, leaving }: Pick<Director, 'step' | 'select'> & { leaving: boolean }) {
  return (
    <div role="tablist" aria-label="Editor layers" aria-orientation="vertical" className="j-layer-list">
      {layers.map(({ name }, i) => (
        <button
          key={name}
          type="button"
          className="j-layer-button"
          id={'example-' + i}
          role="tab"
          aria-label={name}
          aria-controls="j-example-result"
          aria-selected={step === i}
          aria-description={conversations[EXTEND][i][1]}
          tabIndex={!leaving && step === i ? 0 : -1}
          onClick={() => select(i)}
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
            select(next);
          }}
        >
          <span>{name}</span>
        </button>
      ))}
    </div>
  );
}

export function LayerStack({ d, leaving }: { d: Director; leaving: boolean }) {
  const { host, step: n, take, withdrawing, replaced } = useExampleHandoff(d, leaving);
  // Retain the real editor and its examples through a reversal. Only the
  // request wire belongs to a visit, including a return to a pinned tab.
  const [visit, setVisit] = useState({ leaving, id: 0 });
  if (visit.leaving !== leaving) setVisit({ leaving, id: visit.id + Number(!leaving) });
  const { icon: Icon, tool, result, source } = layers[n];
  const desktop = !usePocketLayout();
  const entering = useChapterEntry(d);
  const lead = entering && d.section === EXTEND ? (desktop ? openingLayerLead : layerTiming.entry) : 0;
  // Don't build a hidden mountain scene for every Runtime visitor.
  // Once opened, keep this same SVG and renderer for repeat selections.
  const [visitedWorld, rememberWorld] = useState(n === 3);
  if (n === 3 && !visitedWorld) rememberWorld(true);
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
  // The phone's short examples already show the request on the tool.
  // A direct selection skips the draft and starts its wire immediately.
  const brief = !desktop && n !== 0;
  const connect = !live ? 0 : brief ? 460 : lead + layerTiming.connect;
  const receive = n === 0
    ? intro + runtimeTiming.receive
    : desktop ? lead + layerTiming.receive : pocketResultAt[n] - layerTiming.withdraw;
  // Confirm the job down the same cable that selected the layer.
  const arrival = receive - 100;
  const cue = n + '-' + take;
  // A contact belongs only to its own visit. A rapid turn back must
  // redraw the wire before the old projection can appear again.
  const [choice, setChoice] = useState({ step: -1, retry: 0 });
  const signal = cue + '-' + d.reduced + '-' + visit.id + '-' + choice.retry;
  const [delivered, setDelivered] = useState<string>();
  const onConnectionChange = useCallback((connected: boolean) => {
    setDelivered(connected ? signal : undefined);
  }, [signal]);
  const connected = delivered === signal && !leaving && !withdrawing;
  // A tap selects the destination immediately. The outgoing example
  // and its cable still retire on their own clock before the new result.
  const select = (step: number) => {
    // Re-selecting a withdrawing plate keeps its cue. Give it a new
    // wire so the previous contact cannot satisfy this request.
    const retry = step === n && (withdrawing || (d.playing && !connected));
    setChoice({ step, retry: choice.retry + Number(retry) });
    d.select(step);
  };
  const chosen = !d.playing && !leaving && choice.step === d.step;
  const timing = {
    '--j-live-connect': connect + 'ms',
    '--j-withdraw': layerTiming.withdraw + 'ms',
    '--j-load': lead + layerTiming.load + 'ms',
    '--j-reveal': lead + layerTiming.reveal + 'ms',
    '--j-receive': receive + 'ms',
    '--j-arrival': arrival + 'ms',
    '--j-job-start': intro + runtimeTiming.switchAt + 'ms',
    '--j-rewind': runtimeTiming.dwell - 350 + 'ms',
    '--j-orbit-start': (desktop && live ? lead + layerTiming.reveal : 350) + 'ms',
  } as CSSProperties;
  const active = !withdrawing && !d.paused && !d.reduced && d.settled;
  const preview = connected ? surfaces?.preview : null;
  const film = useLayerFilm(
    d.active && d.section === EXTEND && !leaving && !d.reduced,
    active && (runtime || (n === 4 && !!preview)),
  );
  return (
    <div
      ref={host}
      style={timing}
      className="j-stack"
      data-layer={n}
      data-highlight={chosen || connected ? d.step : undefined}
      data-brief={brief || undefined}
      data-withdraw={withdrawing}
      data-swap={(!desktop && replaced && d.settled) || undefined}
      data-runtime={runtime ? (pinned ? 'repeat' : 'once') : undefined}
    >
      <div className="j-stack-plates">
        <LayerButtons step={d.step} select={select} leaving={leaving} />
        <div className="j-agent" aria-hidden="true">
          <img src="/astrid-mink-provisional.webp" alt="" />
          Astrid{' '}
          <span className="j-tool-slot">
            {n > 0 ? (
              <>
                <i className="j-tool-original">Tools</i>
                <i className="j-tool-installed">Color picker</i>
              </>
            ) : (
              'Tools'
            )}
          </span>
          <span>Models</span>
          <span>Workflows</span>
        </div>
        {/* Replay the demo inside a stable plate. Its label and cable share
            that plate's position through every loop and selection. */}
        <div className="j-runtime" aria-hidden="true">
          <RuntimePlate
            key={'runtime-' + take + '-' + loop}
            showClip={n === 0 && d.settled && !d.reduced && !leaving}
            paused={d.paused}
            src={film}
          />
        </div>
      </div>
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
            {!desktop && !d.reduced && (
              <div className="j-layer-wait" key={signal}>
                <span />
                <span />
                <span />
              </div>
            )}
            <div className="j-layer-view" hidden={n !== 3}>
              {visitedWorld && <StructureView active={active && n === 3} />}
            </div>
            {n !== 3 && (
              <div key={n + '-' + take} className="j-layer-scene">
                {n === 0 && <RuntimeJob key={loop} repeat={pinned ? () => setLoop((value) => value + 1) : undefined} />}
                {n === 1 && <ColorTool motion={!d.reduced} active={active} />}
                {n === 2 && (
                  <BeatTimeline
                    key={Number(d.reduced) + '-' + live}
                    active={active}
                    delay={desktop && live ? lead + layerTiming.reveal - 470 : live ? 50 : 250}
                    duration={live ? 2800 : 4900}
                    score={score}
                  />
                )}
                {n === 4 && (
                  <>
                    <Orbit
                      active={active}
                      preview={preview}
                      motion={!d.reduced && d.settled}
                      src={film}
                    />
                    <Markers />
                  </>
                )}
              </div>
            )}
            {desktop && live && n > 2 && (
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
      {(n > 3 || (n === 3 && connected)) &&
        !leaving &&
        surfaces?.tabs &&
        createPortal(
          <span
            className="j-installed-panel"
            data-installing={n === 3 && !d.reduced}
            aria-hidden="true"
          >
            3D
          </span>,
          surfaces.tabs,
        )}
      <LayerSignal
        key={signal}
        onConnectionChange={onConnectionChange}
        index={n}
        settled={d.settled}
        live={live}
        direct={!live && !d.paused && !d.reduced && !withdrawing && !leaving}
        leaving={leaving || withdrawing}
      />
    </div>
  );
}
