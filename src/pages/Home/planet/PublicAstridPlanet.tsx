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
  courier: 'Courier', plane: 'Plane', moth: 'Moth', quarry: 'Quarry', door: 'Hillside door',
  balloons: 'Library balloons', cave: 'Cave paintings', samara: 'Winged seed',
};
const places = ['The telescope ridge', 'The rose garden', 'The elder’s shore', 'The meadow',
  'The mill and riverbank', 'The tea table', 'The split seed', 'The studio'];

function skyOf(session: PublicAstridSkySession) {
  const { hours, darkness, times } = session.getSnapshot();
  return { hours, darkness, dawn: times.sunrise, dusk: times.sunset };
}

export function PublicAstridPlanet({ live, active = true, session, loadEngine = loadPlanetEngine,
  fixedPose = typeof window !== 'undefined' && new URLSearchParams(location.search).get('planet-test-pose') === 'fixed',
}: Props) {
  // A browser without WebGL2 can still turn the illustrated globe without
  // scheduling GPU work or downloading Three. An injected renderer owns its own support check.
  const canRender = live && (loadEngine !== loadPlanetEngine || typeof WebGL2RenderingContext !== 'undefined');
  const [approaching, setApproaching] = useState(() => canRender && !fixedPose && !visited.has(session));
  const stageRef = useRef<HTMLDivElement>(null);
  const target = useRef<Engine | null>(null);
  const playEntrance = useRef(approaching);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [wide, setWide] = useState(false);
  const [ready, setReady] = useState(false);
  const [paused, setPaused] = useState(() => pausedVisits.has(session));
  const [inView, setInView] = useState(true);
  const [announcement, setAnnouncement] = useState('');
  const [actions, setActions] = useState<string[]>([]);
  // Session changes reach the renderer directly. Only refresh the poster on a new view.
  const slot = useSyncExternalStore(session.subscribe,
    () => Math.round(session.getSnapshot().hours / 3) % 8);
  // The live mesh owns every turn. Don't fetch other angles underneath it.
  // Keep the last painted still under the fade, including any turns made
  // while waiting for the first GPU frame.
  const shade = useSyncExternalStore(session.subscribe,
    () => ready ? 0 : Math.round(session.getSnapshot().darkness * 100) / 100);
  const lastStill = useRef({ slot, shade });
  useLayoutEffect(() => { if (!ready) lastStill.current = { slot, shade }; }, [ready, slot, shade]);
  const still = ready ? lastStill.current : { slot, shade };
  const gain = exposure(still.shade) / exposure(paintedNight[still.slot]);
  const poster = posters['./planet-' + still.slot * 3 + '.webp'];
  const visible = active && inView;
  const interactive = canRender && ready && !!engine;

  // Paint a small, distant version of the site's sun or moon once. Its
  // phase and light come from the same clock as the destination. It slips
  // behind the nearer hillside and never follows a later turn of the dial.
  useLayoutEffect(() => {
    const field = stageRef.current?.parentElement;
    if (!field || !playEntrance.current || typeof CanvasRenderingContext2D === 'undefined') return;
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
  }, [session]);

  // The shared Astrid loader can still cover the whole page after mount.
  // Wait for the illustrated globe to be visible before beginning the move.
  const approachStart = useRef(0);
  useEffect(() => {
    if (!approaching) return;
    let frame = 0;
    const began = performance.now();
    const begin = (now: number) => {
      if (now - began < 2000 && (document.getElementById('boot') ||
          document.documentElement.dataset.astridPageTransition === 'vision' ||
          !stageRef.current?.querySelector('img')?.complete)) {
        frame = requestAnimationFrame(begin);
        return;
      }
      approachStart.current = now;
      setApproaching(false);
    };
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(begin); });
    return () => cancelAnimationFrame(frame);
  }, [approaching]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canRender || !canvas) return;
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
      approachStart.current = performance.now() - 1500;
      setApproaching(false);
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
          // Give the first illustration a paint before the cost of WebGL setup.
          const image = stageRef.current?.querySelector('img');
          if (image?.decode) await Promise.race([
            image.decode().catch(() => undefined),
            new Promise(resolve => setTimeout(resolve, 160)),
          ]);
          // Let the shared Home → Vision transition present the illustration
          // before starting CPU work. Imports and image decode can overlap it.
          do {
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          } while (valid() && document.documentElement.dataset.astridPageTransition === 'vision');
          if (!valid()) return;
          await prepareVisit(session, skyOf(session), valid);
          // Let the compositor carry the fast part of the approach before
          // shader compilation can stall it. A grab releases this immediately.
          while (valid() && playEntrance.current && !visited.has(session) &&
            (!approachStart.current || performance.now() - approachStart.current < 2050)) {
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          }
        }
        if (!valid()) return;
        last = skyOf(session);
        const instance = initPlanetEngine(canvas, {
          onReady: () => { if (valid()) { visited.add(session); setReady(true); setApproaching(false); } },
          onError: () => { if (valid()) stop(); },
        }, { ...last, fixedPose, session, entrance: playEntrance.current && !visited.has(session) });
        if (!instance && valid()) setApproaching(false);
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
    const observer = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(([entry]) => setInView(entry.isIntersecting)) : null;
    observer?.observe(canvas);
    // Allow the editorial page and its poster to paint before building the world.
    const frame = requestAnimationFrame(() => { if (!disposed) void boot(); });
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      unsubscribe();
      observer?.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restore);
      stop();
    };
  }, [canRender, session, fixedPose, loadEngine]);

  useEffect(() => { engine?.setVisible(visible); }, [engine, visible]);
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
      tap: (x, y) => target.current?.tap(x, y),
      turnOrigin: () => target.current?.turnOrigin(),
      capture(x, y) {
        const id = target.current?.pick(x, y);
        return id ? () => target.current?.activate(id) : undefined;
      },
    },
      announce, canRender && !paused);
  }, [visible, canRender, session, paused]);

  useEffect(() => {
    if (!visible || !interactive || !engine || paused) { setActions([]); return; }
    const update = () => {
      // Do not move the keyboard focus while the visitor is choosing.
      if (stageRef.current?.parentElement?.querySelector('.planet-actions :focus')) return;
      const ids = engine.actions();
      setActions((old) => old.join('|') === ids.join('|') ? old : ids);
    };
    update();
    const timer = window.setInterval(update, 800);
    return () => window.clearInterval(timer);
  }, [engine, interactive, visible, paused]);

  function takeControl() {
    if (playEntrance.current) {
      // Keep the frame already under the pointer. Speed up the remaining
      // approach without restarting it or jumping to its final position.
      const stage = stageRef.current;
      if (stage) {
        stage.dataset.steering = 'true';
        for (const move of stage.getAnimations?.() ?? []) move.updatePlaybackRate?.(2.5);
      }
    }
    playEntrance.current = false;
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
    <div className="astrid-vision-planet" data-wide={wide || undefined} data-live={interactive || undefined} data-arriving={canRender && approaching || undefined}>
      <div className="planet-stage" ref={stageRef} onPointerDownCapture={takeControl}>
        <img src={poster || planetStill} style={{ filter: Math.abs(gain - 1) > .01 ? `brightness(${gain.toFixed(3)})` : undefined }} loading="eager" alt="" draggable={false} />
        {canRender && <canvas ref={canvasRef} aria-hidden="true" className="astrid-vision-planet-canvas" />}
      </div>
      <button className="planet-zoom" type="button" aria-label={wide ? 'Zoom in on planet' : 'See whole planet'}
        onClick={() => { takeControl(); setWide(value => !value); }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="7" />
          <path d="M16 16l5 5M7.5 10.5h6" />
          {wide && <path d="M10.5 7.5v6" />}
        </svg>
      </button>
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
