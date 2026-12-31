import { planetAngle, planetCamera } from './planetTime';
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { VisionDialog } from '../VisionDialog';
import type { PublicAstridSkySession } from '../publicAstridSkySession';
import type { PlanetCallbacks, PlanetEngineAPI } from './planetEngine';
import { hasSoftwareWebGLRenderer } from './planetRenderer';
import { createPreview, gradePoster, gridRows, previewProgress, previewSteps } from './planetPreview';
import './PublicAstridPlanet.css';

// Bake /living-planet/index.html?embed&angle=-122&zoom=2.40&hour=16&v=15 at 1800×1600, DPR 1, transparent and uncropped.
const livingPlanetPoster = new URL('./living-planet-poster.png', import.meta.url).href;
const studioAssets = `${import.meta.env.BASE_URL ?? '/'}living-planet/`;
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
  const [mobile] = useState(() => window.matchMedia('(max-width: 960px), (pointer: coarse)').matches);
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
  const [boot, setBoot] = useState(false);
  const [transitionLive, setTransitionLive] = useState(
    () => !!document.documentElement.dataset.astridPageTransition);
  const [finished, setFinished] = useState(false);
  const [watching, setWatching] = useState(false);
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

  const [previewReady, setPreviewReady] = useState(false);
  const readyRef = useRef(rendered);
  useLayoutEffect(() => {
    readyRef.current = rendered;
  }, [rendered]);

  useLayoutEffect(() => {
    const stack = stackRef.current;
    const canvas = stack?.querySelector('canvas');
    setPreviewReady(false);
    if (!active || !inView || finished || !stack || !canvas) return;

    let disposed = false;
    let frame = 0;
    let previous: number | undefined;
    let progress = reduced ? 1 : 0;
    let sky = session.getSnapshot();
    const paint = createPreview(!canRender ? 'still' : compact ? 'compact' : 'desktop');
    const draw = () => {
      if (!canRender && poster && progress === 1) {
        const pen = canvas.getContext('2d', { willReadFrequently: true });
        if (!pen) return;
        canvas.width = poster.width;
        canvas.height = poster.height;
        pen.drawImage(poster, 0, 0);
        const image = pen.getImageData(0, 0, canvas.width, canvas.height);
        gradePoster(image, sky, 0, 30);
        pen.putImageData(image, 0, 0);
        stack.dataset.armed = '';
      } else if (!paint(canvas, sky, Math.floor(progress * previewSteps))) return;
      stack.dataset.painted = '';
    };

    // Seed the incoming snapshot synchronously. A page transition can hold
    // this frame for its entire lifetime, so start the clock after it clears.
    draw();
    const unsubscribe = session.subscribe(() => {
      const next = session.getSnapshot();
      if (next.hours === sky.hours && next.times.sunrise === sky.times.sunrise &&
        next.times.sunset === sky.times.sunset) return;
      sky = next;
      draw();
    });

    const tick = (now: number) => {
      const elapsed = previous === undefined ? 0 : now - previous;
      previous = now;
      const next = previewProgress(progress, elapsed, readyRef.current);
      const changed = Math.floor(next * previewSteps) !== Math.floor(progress * previewSteps);
      progress = next;
      if (changed) draw();
      if (progress < 1) frame = requestAnimationFrame(tick);
      else if (canRender) setPreviewReady(true);
    };
    if (!transitionLive) {
      if (reduced) setPreviewReady(canRender);
      else frame = requestAnimationFrame(tick);
    }
    const image = stack.querySelector('img');
    if (!canRender && !poster && image) void decodePoster(image).then(() => {
      if (!disposed && progress === 1) draw();
    }, () => {
      // A failed still leaves the inlined surface in place.
    });
    return () => {
      disposed = true;
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, [active, inView, canRender, finished, compact, reduced, session, transitionLive]);

  // These two independent signals can arrive in either order. The clock
  // stops at the handoff grid on slow connections. On a warm start the
  // renderer holds its first frame until the same grid has actually drawn.
  useLayoutEffect(() => {
    const stack = stackRef.current;
    const scene = stageRef.current?.querySelector('iframe, .planet-mobile');
    if (!active || !inView || transitionLive || !previewReady || !engine || !rendered || !stack || !scene) return;
    const complete = () => {
      engine.finishDenoise();
      setFinished(true);
    };
    if (reduced) { complete(); return; }
    // Keep a full silhouette while swapping films. Compositor timing avoids
    // prolonging the blend on devices that can only draw a few 3D frames/s.
    const reveal = scene.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 100, fill: 'both' });
    const fade = stack.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 190, easing: 'ease-in-out', fill: 'both',
    });
    fade.onfinish = complete;
    return () => {
      fade.onfinish = null;
      fade.cancel();
      reveal.cancel();
    };
  }, [active, inView, transitionLive, previewReady, engine, rendered, reduced]);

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
    if (boot || !canRender || !active || !inView || transitionLive) return;
    // Give the projected surface a paint before compiling the desktop world.
    if (compact) { setBoot(true); return; }
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setBoot(true)); });
    return () => cancelAnimationFrame(frame);
  }, [active, inView, boot, canRender, transitionLive, compact]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!canRender || !boot || !stage) return;
    let mounted = true;
    let scene: PlanetEngineAPI | undefined;
    const unavailable = () => { if (mounted) setUnavailable(true); };
    const start = async () => {
      const callbacks: PlanetCallbacks = {
        onReady: () => setRendered(true),
        onStudio: () => { if (mounted) setWatching(true); },
        onLost: () => {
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
    engine?.setPaused(!active || !inView || transitionLive || watching);
    if (!active && watching) setWatching(false);
    // The compact canvas preserves its last frame. Keep that exact view for
    // scroll-back, modal dismissal and the next Home-to-Vision transition.
    if (!compact && (!active || !inView)) {
      setRendered(false);
      setFinished(false);
    }
  }, [active, inView, transitionLive, engine, compact, watching]);

  useEffect(() => {
    if (!engine || !active || !inView) return;
    const sync = () => engine.setTimeOfDay(session.getSnapshot());
    sync();
    return session.subscribe(sync);
  }, [active, inView, engine, rendered, session]);

  return (
    <div className="astrid-vision-planet" data-live={rendered || undefined}
      style={{
        '--tune-x': adjustments.x === undefined ? undefined : `${adjustments.x}px`,
        '--tune-y': adjustments.y === undefined ? undefined : `${adjustments.y}px`,
      } as CSSProperties}>
      <div className="planet-stage" ref={stageRef}>
        {(!finished || !rendered) && <div className="planet-denoise" ref={stackRef} aria-hidden="true"
          data-preview={canRender || undefined}>
            <canvas />
            {!poster && !canRender && <img src={livingPlanetPoster} decoding="async" alt="" />}
          </div>}
      </div>
      {watching && active && (
        <VisionDialog className="astrid-studio" identity="studio" title="A break with Melih"
          eyebrow="banodoco · #showcase" onClose={() => setWatching(false)}>
          <video controls playsInline muted autoPlay={!reduced}
            poster={studioAssets + 'studio.webp'} src={studioAssets + 'banodoco.mp4?v=2'}
            aria-label="The artist takes a break from ComfyUI to watch Melih’s neon drawings in banodoco, nodding along in headphones." />
        </VisionDialog>
      )}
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
