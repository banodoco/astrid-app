import { planetAngle, planetCamera } from './planetTime';
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { conservePublicData } from '../publicAstridNetwork';
import type { PublicAstridSkySession } from '../publicAstridSkySession';
import type { PlanetCallbacks, PlanetEngineAPI } from './planetEngine';
import { MOBILE_PLANET_QUERY } from './planetLayout';
import { hasSoftwareWebGLRenderer } from './planetRenderer';
import { createPreview, gradePoster, gridRows, previewFrame, previewProgress, previewSteps } from './planetPreview';
import './PublicAstridPlanet.css';

// Bake /living-planet/index.html?embed&angle=-122&zoom=2.40&hour=16&v=15 at 1800×1600, DPR 1, transparent and uncropped.
const livingPlanetPoster = new URL('./living-planet-poster.png', import.meta.url).href;
// Leave room for a cold mesh or embed download on a 2G connection.
const firstDrawTimeoutMs = 120_000;
const defaults = { zoom: planetCamera.zoom, x: 0, y: 0 };
const sliders = [
  ['zoom', 'Zoom', .4, 3.6, .01],
  ['x', 'Left / right (X)', -500, 500, 1],
  ['y', 'Up / down (Y)', -400, 400, 1],
  ['angle', 'Orientation (°)', -180, 180, 1],
] as const;

// Reserve the full illustration for the permanent fallback. Neither live
// renderer should have to wait for (or switch away from) its fixed camera.
const stillCols = 416;
let poster: HTMLCanvasElement | undefined;
let decoding: Promise<HTMLCanvasElement> | undefined;
function decodePoster(image: HTMLImageElement) {
  // Reuse the fallback image's same-origin request. A separate fetch can
  // download it twice on mobile, competing with the 3D mesh.
  if (decoding) return decoding;
  const ready = typeof image.decode === 'function'
    ? image.decode()
    : new Promise<void>((resolve, reject) => {
        const finish = () => {
          image.removeEventListener('load', finish);
          image.removeEventListener('error', finish);
          if (image.naturalWidth) resolve();
          else reject(new Error('Planet poster unavailable'));
        };
        if (image.complete) finish();
        else {
          image.addEventListener('load', finish);
          image.addEventListener('error', finish);
        }
      });
  return decoding = ready.then(() => {
    const sample = document.createElement('canvas');
    sample.width = stillCols;
    sample.height = gridRows(stillCols);
    const pen = sample.getContext('2d');
    if (!pen) throw new Error('Unable to sample the planet poster');
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(image, 0, 0, sample.width, sample.height);
    return poster = sample;
  }).finally(() => { decoding = undefined; });
}

export function PublicAstridPlanet({ live, active = true, session }: {
  live: boolean;
  active?: boolean;
  session: PublicAstridSkySession;
}) {
  // Keep the compact scene across orientation changes. It also runs on
  // software WebGL, where the full desktop simulation would block scrolling.
  const [mobile] = useState(() => window.matchMedia(MOBILE_PLANET_QUERY).matches);
  const reduced = !live || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [unavailable, setUnavailable] = useState(false);
  const supported = !unavailable && typeof WebGL2RenderingContext !== 'undefined';
  const compact = mobile || (supported && !reduced && hasSoftwareWebGLRenderer());
  // The compact scene is interactive even with reduced motion. In that
  // mode it only renders on demand, with no idle animation or momentum.
  const canRender = supported && (mobile || !reduced);

  const stageRef = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<PlanetEngineAPI | null>(null);
  const [inView, setInView] = useState(true);
  const [rendered, setRendered] = useState(false);
  const stackRef = useRef<HTMLDivElement>(null);
  const [boot, setBoot] = useState<'idle' | 'started' | 'stalled'>('idle');
  const [transitionLive, setTransitionLive] = useState(
    () => !!document.documentElement.dataset.astridPageTransition);
  const [finished, setFinished] = useState(false);
  const visible = active && inView && !transitionLive;
  // A stall keeps the local camera at full preview detail without fetching
  // the fixed-angle poster reserved for unsupported or failed renderers.
  const livePreview = canRender && boot !== 'stalled';
  const [adjustments, setAdjustments] = useState<Partial<typeof defaults & { angle: number }>>({});
  const tuning = { ...defaults, angle: planetAngle(session.getSnapshot().hours), ...adjustments };
  const [showTuner] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.has('tune-planet') || params.get('tune') === '1';
  });
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState('');
  const config = `zoom=${tuning.zoom.toFixed(2)} x=${tuning.x}px y=${tuning.y}px angle=${tuning.angle}°`;
  const copyConfig = async () => {
    try {
      await navigator.clipboard.writeText(config);
      setCopied(config);
    } catch {
      setCopied('failed');
    }
  };

  const paint = useMemo(() => createPreview(!canRender ? 'still' : compact ? 'compact' : 'desktop'),
    [canRender, compact]);
  const progress = useRef(0);

  useLayoutEffect(() => {
    const stack = stackRef.current;
    const canvas = stack?.querySelector('canvas');
    const grain = stack?.querySelector<HTMLCanvasElement>('.planet-grain');
    if (!active || !inView || finished || !stack || !canvas) return;

    let disposed = false;
    let sky = session.getSnapshot();
    if (!rendered) progress.current = 0;
    const draw = () => {
      if (!canRender && poster) {
        const pen = canvas.getContext('2d', { willReadFrequently: true });
        if (!pen) return;
        canvas.width = poster.width;
        canvas.height = poster.height;
        pen.drawImage(poster, 0, 0);
        const image = pen.getImageData(0, 0, canvas.width, canvas.height);
        gradePoster(image, sky, 0, 30);
        pen.putImageData(image, 0, 0);
        stack.dataset.armed = '';
      } else {
        const step = reduced || !livePreview ? previewSteps : previewFrame(progress.current).step;
        if (!paint(canvas, sky, step)) return;
        // Two tiny exposures of one pose. Only their mix changes while the
        // main thread is building the scene or waiting for the first draw.
        if (grain) paint(grain, sky, 0, 47);
      }
      stack.dataset.painted = '';
    };

    draw();
    const unsubscribe = session.subscribe(() => {
      const next = session.getSnapshot();
      if (next.hours === sky.hours && next.times.sunrise === sky.times.sunrise &&
        next.times.sunset === sky.times.sunset) return;
      sky = next;
      draw();
    });
    const image = stack.querySelector('img');
    if (!canRender && !poster && image) void decodePoster(image).then(() => {
      if (!disposed) draw();
    }, () => {
      // A failed still leaves the inlined surface in place.
    });
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [active, inView, canRender, livePreview, finished, paint, reduced, rendered, session]);

  useLayoutEffect(() => {
    const stack = stackRef.current;
    const canvas = stack?.querySelector('canvas');
    const scene = stageRef.current?.querySelector<HTMLElement>('iframe, .planet-mobile');
    if (!visible || finished || !rendered || !engine || !stack || !scene || !canvas) return;
    const complete = () => {
      engine.finishDenoise();
      setFinished(true);
    };
    if (reduced) { complete(); return; }

    // Measure from this ready, visible paint. Re-entering starts a fresh
    // interval so time hidden behind a page transition never gets charged.
    let previous = performance.now();
    let previousElapsed = 0;
    let lastStep = previewFrame(progress.current).step;
    let frame = 0;
    const tick = (now: number) => {
      const elapsed = Math.max(0, now - previous);
      previous = now;
      progress.current = previewProgress(progress.current, elapsed, previousElapsed);
      previousElapsed = elapsed;
      const { step, live, preview, grain } = previewFrame(progress.current);
      if (step !== lastStep) {
        paint(canvas, session.getSnapshot(), step);
        lastStep = step;
      }
      stack.style.setProperty('--grain', String(grain));
      scene.style.opacity = String(live);
      stack.style.opacity = String(preview);
      if (progress.current < 1) frame = requestAnimationFrame(tick);
      else complete();
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      scene.style.removeProperty('opacity');
      stack.style.removeProperty('opacity');
      stack.style.removeProperty('--grain');
    };
  }, [visible, finished, engine, rendered, reduced, session, paint]);

  useLayoutEffect(() => {
    const field = stageRef.current?.parentElement;
    if (!active || !field || typeof IntersectionObserver === 'undefined') return;
    const rect = field.getBoundingClientRect();
    setInView(rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight &&
      rect.right > 0 && rect.left < window.innerWidth);
    const observer = new IntersectionObserver(entries => {
      setInView(entries[entries.length - 1].isIntersecting);
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [active]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const sync = () => setTransitionLive(!!root.dataset.astridPageTransition);
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ['data-astrid-page-transition'] });
    sync();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (boot !== 'idle' || !canRender || !visible) return;
    // Give the projected surface a paint before compiling the desktop world.
    if (compact) { setBoot('started'); return; }
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setBoot('started')); });
    return () => cancelAnimationFrame(frame);
  }, [visible, boot, canRender, compact]);

  // Bound the entire wait, including the import, response body and GPU fence.
  // A rendered globe has no timer. A lost context gets a fresh window to recover.
  const remaining = useRef(firstDrawTimeoutMs);
  useLayoutEffect(() => {
    if (rendered || boot !== 'started' || !canRender) {
      remaining.current = firstDrawTimeoutMs;
      return;
    }
    if (!visible) return;
    const start = performance.now();
    const timer = window.setTimeout(() => setBoot('stalled'), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (performance.now() - start));
    };
  }, [visible, boot, canRender, rendered]);

  // Scrolling or switching rooms cannot restart a failed transfer.
  useEffect(() => {
    if (boot !== 'stalled') return;
    const retry = () => setBoot('idle');
    window.addEventListener('online', retry, { once: true });
    return () => window.removeEventListener('online', retry);
  }, [boot]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!canRender || boot !== 'started' || !stage) return;
    let mounted = true;
    let scene: PlanetEngineAPI | undefined;
    const unavailable = () => {
      if (!mounted) return;
      // An offline fetch can't be fixed by downloading the larger poster.
      // Keep the projected view and try the scene when connectivity returns.
      if (navigator.onLine === false) setBoot('stalled');
      else setUnavailable(true);
    };
    const start = async () => {
      const callbacks: PlanetCallbacks = {
        onReady: () => { if (mounted) setRendered(true); },
        onLost: () => {
          if (!mounted) return;
          flushSync(() => {
            setFinished(false);
            setRendered(false);
          });
        },
        onTimeChange: session.setManualHours,
      };
      if (compact) {
        const { initMobilePlanet } = await import('./mobilePlanet');
        if (!mounted) return;
        scene = initMobilePlanet(stage, callbacks, session.getSnapshot(), mobile && !reduced, unavailable, !reduced);
      } else {
        const { initPlanetEngine } = await import('./planetEngine');
        if (!mounted) return;
        scene = initPlanetEngine(stage, callbacks, session.getSnapshot());
      }
      setEngine(scene);
    };
    void start().catch(unavailable);
    return () => {
      mounted = false;
      scene?.dispose();
      setEngine(null);
      setRendered(false);
      setFinished(false);
    };
  }, [boot, canRender, compact, mobile, reduced, session]);

  useLayoutEffect(() => {
    engine?.setPaused(!visible);
  }, [visible, engine]);

  useEffect(() => {
    if (!engine || !active || !inView) return;
    const sync = () => engine.setTimeOfDay(session.getSnapshot());
    sync();
    return session.subscribe(sync);
  }, [active, inView, engine, rendered, session]);

  return (
    <div className="astrid-vision-planet" data-live={rendered || undefined} data-paused={!visible || undefined}
      style={{
        '--tune-x': adjustments.x === undefined ? undefined : `${adjustments.x}px`,
        '--tune-y': adjustments.y === undefined ? undefined : `${adjustments.y}px`,
      } as CSSProperties}>
      <div className="planet-stage" ref={stageRef}>
        {(!finished || !rendered) && <div className="planet-denoise" ref={stackRef} aria-hidden="true"
          data-preview={livePreview || undefined}>
            <canvas />
            {livePreview && !reduced && <div className="planet-grain-mix"><canvas className="planet-grain" /></div>}
            {!poster && !canRender && !conservePublicData() && <img src={livingPlanetPoster} decoding="async" alt="" />}
          </div>}
      </div>
      {showTuner && rendered && engine && <div className="planet-tuner">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>Tune planet</button>
        {open && <section aria-label="Zoom & Orientation Tuner">
          <strong>Zoom &amp; Orientation</strong>
          {sliders.map(([key, label, min, max, step]) => (
            <label key={key}>{label}
              <input type="range" min={min} max={max} step={step} value={tuning[key]}
                onChange={event => {
                  const next = { ...tuning, [key]: event.currentTarget.valueAsNumber };
                  setAdjustments({ ...adjustments, [key]: next[key] });
                  setCopied('');
                  if (key === 'zoom' || key === 'angle') engine.tune(next.zoom, next.angle);
                }} />
            </label>
          ))}
          <output>{config}</output>
          <div>
            <button type="button" onClick={() => {
              setAdjustments({});
              setCopied('');
              engine.tune(defaults.zoom, planetAngle(session.getSnapshot().hours));
            }}>Reset</button>
            <button type="button" onClick={copyConfig}>
              {copied === config ? 'Copied' : copied === 'failed' ? 'Select text to copy' : 'Copy config'}
            </button>
          </div>
        </section>}
      </div>}
    </div>
  );
}
