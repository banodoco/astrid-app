import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PublicAstridSkySession } from '../publicAstridSkySession';
import { renderPublicAstridSky } from '../publicAstridSkyRender';
import { attachDial, formatHour, wrap24 } from './dial';
import planetStill from "./planet-12.webp";
import './PublicAstridPlanet.css';

const visited = new WeakSet<PublicAstridSkySession>();
const pausedVisits = new WeakSet<PublicAstridSkySession>();
// The eight stills are painted in the fixed UTC light of 12 December.
// Match the local exposure while the GPU takes over, especially near dawn.
const paintedNight = [1, 1, .737, 0, 0, 0, .816, 1];
function exposure(night: number) {
  return Math.sqrt(1 - .78 * night);
}
const posters = import.meta.glob<string>('./planet-*.webp', { eager: true, import: 'default' });
type PlanetModule = typeof import('./planetEngine');
const loadPlanetEngine = (): Promise<Pick<PlanetModule, 'initPlanetEngine'> &
  Partial<Pick<PlanetModule, 'prepareVisit'>>> => import('./planetEngine');
type Engine = NonNullable<ReturnType<Awaited<ReturnType<typeof loadPlanetEngine>>['initPlanetEngine']>>;
type Props = {
  live: boolean;
  active?: boolean;
  session: PublicAstridSkySession;
  fixedPose?: boolean;
  loadEngine?: typeof loadPlanetEngine;
};

const labels: Record<string, string> = {
  mill: 'Waterwheel', fish: 'Riverbank', tea: 'Tea table', meadow: 'Meadow', maple: 'Maple', ball: 'Stitched ball',
  elder: 'Elder', stars: 'Telescope', rose: 'Rose', sheep: 'Sheep', seed: 'Split seed', studio: 'Studio',
  derrick: 'Derrick', hand: 'Helping hand', monolith: 'Monolith', library: 'Flying library',
  swifts: 'Swifts', courier: 'Courier', plane: 'Plane', moth: 'Moth', quarry: 'Quarry', door: 'Hillside door',
  balloons: 'Library balloons', cave: 'Cave paintings', samara: 'Winged seed',
};
const places = ['The telescope ridge', 'The rose garden', 'The elder’s shore', 'The meadow',
  'The mill and riverbank', 'The tea table', 'The split seed', 'The studio'];

function skyOf(session: PublicAstridSkySession) {
  const { hours, darkness, times } = session.getSnapshot();
  return { hours, darkness, dawn: times.sunrise, dusk: times.sunset };
}

// A pointer, keyboard focus or touch on Vision can start the two downloads
// before navigation. Never build a world or open a GPU context on Home.
export function preloadPlanet(session: PublicAstridSkySession) {
  if (typeof WebGL2RenderingContext === 'undefined' || visited.has(session)) return;
  const slot = Math.round(session.getSnapshot().hours / 3) % 8;
  const image = new Image();
  image.src = posters['./planet-' + slot * 3 + '.webp'];
  void loadPlanetEngine().catch(() => undefined);
}

export function PublicAstridPlanet({ live, active = true, session, loadEngine = loadPlanetEngine,
  fixedPose = typeof window !== 'undefined' && new URLSearchParams(location.search).get('planet-test-pose') === 'fixed',
}: Props) {
  // A browser without WebGL2 can still turn the illustrated globe without
  // scheduling GPU work or downloading Three. An injected renderer owns its own support check.
  const canRender = live && (loadEngine !== loadPlanetEngine || typeof WebGL2RenderingContext !== 'undefined');
  const firstApproach = useRef(canRender && !fixedPose && !visited.has(session));
  const [approaching, setApproaching] = useState(firstApproach.current);
  const stageRef = useRef<HTMLDivElement>(null);
  const target = useRef<Engine | null>(null);
  const [panning, setPanning] = useState(approaching);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [ready, setReady] = useState(false);
  const [paused, setPaused] = useState(() => pausedVisits.has(session));
  const [inView, setInView] = useState(true);
  const [announcement, setAnnouncement] = useState('');
  const [actions, setActions] = useState<string[]>([]);
  // Keep the illustrated fallback current while the renderer initializes.
  const slot = useSyncExternalStore(session.subscribe,
    () => Math.round(session.getSnapshot().hours / 3) % 8);
  // The live mesh owns every turn. Don't fetch other angles underneath it.
  const shade = useSyncExternalStore(session.subscribe,
    () => ready ? 0 : Math.round(session.getSnapshot().darkness * 100) / 100);
  const lastStill = useRef({ slot, shade });
  useLayoutEffect(() => { if (!ready) lastStill.current = { slot, shade }; }, [ready, slot, shade]);
  const still = ready ? lastStill.current : { slot, shade };
  const gain = exposure(still.shade) / exposure(paintedNight[still.slot]);
  const poster = posters['./planet-' + still.slot * 3 + '.webp'];
  const visible = active && (inView || panning);
  const mounted = canRender && (active || !!engine);
  const interactive = canRender && ready && !!engine;

  // Paint a small, distant version of the site's sun or moon once. Its
  // phase and light come from the same clock as the destination. It slips
  // behind the nearer hillside and never follows a later turn of the dial.
  useLayoutEffect(() => {
    const field = stageRef.current?.parentElement;
    if (!field || !panning || typeof CanvasRenderingContext2D === 'undefined') return;
    const { state, phase, settings } = session.getSnapshot();
    if (!settings.enabled || state.body === 'none') return;
    const art = document.createElement('canvas');
    const size = 72;
    art.width = art.height = size;
    const pen = art.getContext('2d');
    if (!pen) return;
    const image = pen.createImageData(size, size);
    renderPublicAstridSky({
      columns: size, rows: size, state: { ...state, progress: .5, altitude: 1 },
      phase, path: 'arc', size: .44, lift: -.43, layer: 'sky', intensity: .44,
    }, image.data);
    pen.putImageData(image, 0, 0);
    field.style.setProperty('--arrival-body', `url("${art.toDataURL()}")`);
    return () => { field.style.removeProperty('--arrival-body'); };
  }, [session, panning]);

  // The sky and the illustrated globe share one compositor move. Start
  // inside the page fade even if the 3D module has not arrived yet.
  useLayoutEffect(() => {
    if (!active || !approaching || !canRender) return;
    const stage = stageRef.current;
    if (!stage) return;
    // Establish the starting transform before the first change of style.
    void getComputedStyle(stage).translate;
    let frame = 0;
    const begin = () => {
      if (document.getElementById('boot')) {
        frame = requestAnimationFrame(begin);
        return;
      }
      visited.add(session);
      setApproaching(false);
    };
    frame = requestAnimationFrame(begin);
    return () => cancelAnimationFrame(frame);
  }, [approaching, active, canRender, session]);

  // A parked portal has no transition to finish. A quick Back must not
  // re-arm the entrance or leave input disabled when the canvas returns.
  useLayoutEffect(() => {
    if (!panning || approaching) return;
    const stage = stageRef.current;
    const moves = stage?.getAnimations?.() ?? [];
    if (!moves.length || !stage?.isConnected) { setPanning(false); return; }
    let current = true;
    void Promise.allSettled(moves.map(move => move.finished)).then(() => {
      if (current) setPanning(false);
    });
    return () => { current = false; };
  }, [approaching, panning, active]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!mounted || !canvas) return;
    let disposed = false, restored = false;
    let current: Engine | null = null;
    let generation = 0;
    let last = skyOf(session);
    const sync = () => {
      const next = skyOf(session);
      if (next.hours === last.hours && next.darkness === last.darkness &&
        next.dawn === last.dawn && next.dusk === last.dusk) return;
      last = next;
      current?.setSky(next.hours, next.darkness, next.dawn, next.dusk);
    };
    const stop = () => {
      generation++;
      target.current = null;
      setReady(false);
      setEngine(null);
      current?.dispose();
      current = null;
    };
    const boot = async () => {
      const ticket = ++generation;
      const valid = () => !disposed && ticket === generation;
      try {
        const { initPlanetEngine, prepareVisit } = await loadEngine();
        if (!valid()) return;
        if (prepareVisit && !fixedPose) {
          await prepareVisit(session, skyOf(session), valid);
        }
        // CPU preparation can overlap the fade. Opening a WebGL context
        // during the snapshot, however, can block its compositor. The
        // illustrated approach is already in flight. A retained canvas
        // bypasses this startup path altogether.
        while (valid() && document.documentElement.dataset.astridPageTransition) {
          await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        }
        if (!valid()) return;
        last = skyOf(session);
        const instance = initPlanetEngine(canvas, {
          onReady: () => { if (valid()) { visited.add(session); setReady(true); restored = false; } },
          onError: () => { if (valid()) stop(); },
        }, { ...last, fixedPose, session, fromPoster: firstApproach.current && !restored && !pausedVisits.has(session) });
        if (!valid()) { instance?.dispose(); return; }
        current = instance ?? null;
        setEngine(current);
        sync();
      } catch {
        if (valid()) stop();
      }
    };
    const lost = (event: Event) => { event.preventDefault(); stop(); };
    const restore = () => {
      if (!restored) { restored = true; void boot(); }
    };
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restore);
    const unsubscribe = session.subscribe(sync);
    // Allow the editorial page and its poster to paint before building the world.
    const frame = requestAnimationFrame(() => { if (!disposed) void boot(); });
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      unsubscribe();
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restore);
      target.current = null;
      current?.dispose();
      setReady(false);
      setEngine(null);
    };
  }, [mounted, session, fixedPose, loadEngine]);

  // A detached canvas reports an empty intersection. Observe only the
  // current attachment so a late callback cannot keep the next visit still.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!active || !canvas || typeof IntersectionObserver !== 'function') return;
    let observing = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (observing) setInView(entry.isIntersecting);
    });
    observer.observe(canvas);
    return () => {
      observing = false;
      observer.disconnect();
      setInView(true);
    };
  }, [active, canRender]);

  // The incoming page is live throughout a View Transition. Resume on
  // attachment so the river is moving underneath the outgoing snapshot.
  useLayoutEffect(() => { engine?.setVisible(visible); }, [engine, visible]);
  useEffect(() => {
    if (paused) pausedVisits.add(session);
    else pausedVisits.delete(session);
    engine?.setPaused(paused);
  }, [engine, paused, session]);
  useEffect(() => { target.current = interactive ? engine : null; }, [interactive, engine]);
  useEffect(() => {
    const surface = stageRef.current;
    if (!visible || !surface) return;
    const announce = () => setAnnouncement(formatHour(session.getSnapshot().hours));
    // Keep the same pointer capture when the poster gives way to the live canvas.
    return attachDial(surface, session, {
      steer: active => target.current?.steer(active),
      tap: (x, y) => target.current?.tap(x, y),
      capture(x, y) {
        const id = target.current?.pick(x, y);
        return id ? () => target.current?.activate(id) : undefined;
      },
    },
      announce, canRender && !paused);
  }, [visible, canRender, session, paused]);

  useEffect(() => {
    if (!visible || !interactive || !engine || paused || panning) { setActions([]); return; }
    const update = () => {
      // Do not move the keyboard focus while the visitor is choosing.
      if (stageRef.current?.parentElement?.querySelector('.planet-actions :focus')) return;
      const ids = engine.actions();
      setActions((old) => old.join('|') === ids.join('|') ? old : ids);
    };
    update();
    const timer = window.setInterval(update, 800);
    return () => window.clearInterval(timer);
  }, [engine, interactive, visible, paused, panning]);

  function takeControl() {
    if (panning) {
      // Keep the frame already under the pointer. Speed up the remaining
      // approach without restarting it or jumping to its final position.
      const stage = stageRef.current;
      if (stage) {
        stage.dataset.steering = 'true';
        for (const move of stage.getAnimations?.() ?? []) move.updatePlaybackRate?.(2.5);
      }
    }
    firstApproach.current = false;
    setPanning(false);
    setApproaching(false);
  }
  function step(delta: number) {
    takeControl();
    session.setManualHours(wrap24(session.getSnapshot().hours + delta));
    setAnnouncement(formatHour(session.getSnapshot().hours));
  }
  function reset() {
    session.setNow();
    setAnnouncement('Live, ' + formatHour(session.getSnapshot().hours));
  }

  return (
    <div className="astrid-vision-planet" data-live={interactive || undefined} data-panning={panning || undefined} data-arriving={canRender && approaching || undefined}>
      <div className="planet-stage" ref={stageRef} onPointerDownCapture={takeControl}>
        <img src={poster || planetStill} style={{ filter: Math.abs(gain - 1) > .01 ? `brightness(${gain.toFixed(3)})` : undefined }} loading="eager" alt="" draggable={false} />
        {canRender && <canvas ref={canvasRef} data-square={fixedPose || undefined} aria-hidden="true" className="astrid-vision-planet-canvas" />}
      </div>
      <div className="planet-keys" role="group" aria-label="Rotate planet" onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
        e.preventDefault();
        step((e.key === 'ArrowLeft' ? -1 : 1) * (interactive ? (e.shiftKey ? 2 : .5) : 3));
      }}>
        <button type="button" onClick={() => step(interactive ? -.5 : -3)}>Earlier</button>
        <button type="button" onClick={() => step(interactive ? .5 : 3)}>Later</button>
        <button type="button" onClick={reset}>Return to now</button>
        {interactive && <button type="button" onClick={() => setPaused(!paused)}>
          {paused ? 'Resume motion' : 'Pause motion'}
        </button>}
      </div>
      <span className="planet-caption">{interactive || poster ? places[slot] : 'Illustration of the planet'}</span>
      <span className="planet-caption" role="status">{announcement}</span>
      {interactive && actions.length > 0 && <div className="planet-actions" role="group" aria-label="Discoveries">
        {actions.map((id) => <button key={id} type="button" onClick={() => engine?.activate(id)}>{labels[id] || id}</button>)}
      </div>}
    </div>
  );
}
