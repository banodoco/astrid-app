import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import {
  PUBLIC_ASTRID_SKY_PIXEL,
} from './publicAstridSkyRender';
import {
  PARALLAX_DEPTH,
  PARALLAX_MARGIN,
  SCROLL_DEPTH,
  type PublicAstridSkySession,
} from './publicAstridSkySession';
import { createJourneyRaster, type RasterRequest } from './journey/journeyRaster';
import { createJourneySkyGlide, journeySkyFrame, journeySkyOpacity } from './journey/journeySky';
import './PublicAstridSky.css';
import { PUBLIC_ASTRID_SKY_LAYERS as SKY_LAYERS, type PublicAstridSkyLayer as SkyLayer } from './publicAstridSkyRenderer';

/**
 * Touch browsers (iOS Safari above all) draw the page under the status bar and the floating toolbar, outside
 * the layout viewport that a fixed `inset: 0` layer covers. Without more sky there, those strips show the
 * bare page colour as a band at the top and bottom of the screen. The sky runs this far past both edges.
 */
const TOUCH_SKY_BLEED = 120;

export type { PublicAstridSkySettings } from './publicAstridSkySession';
export {
  DEFAULT_PUBLIC_ASTRID_SKY_SETTINGS,
  PUBLIC_ASTRID_SKY_REPLAY_MS,
  PUBLIC_ASTRID_SKY_REPLAY_SETTLE_MS,
  PUBLIC_ASTRID_SKY_REPLAY_TURN_MS,
  replayOffsetHours,
  skyDate,
  skyLocation,
} from './publicAstridSkySession';
export { quietField } from './publicAstridSkyGeometry';

interface PublicAstridSkyProps {
  session: PublicAstridSkySession;
  reducedMotion?: boolean;
  offloadRaster?: boolean;
  active?: boolean;
  geometryRoot?: { readonly current: HTMLElement | null };
  geometryOwner?: string;
  /** The page's reading text (a CSS selector). The sky quiets behind it so it stays crisp: the moon's
   *  craters and seas smooth out, its rim softens a little, and the stars and clouds thin. */
  quietBehind?: string;
  /** A moving finale needs a reading mask only once its text comes to rest. */
  quietAfterScroll?: boolean;
}

/** A huge pixel sun or moon far behind the page, following the visitor's clock. Decorative only. Drawn as
 *  three layers (sun, moon and stars; far clouds; near clouds) that drift apart a little with the
 *  pointer, for depth. */
function useSkyControls(session: PublicAstridSkySession, active: boolean) {
  // The session writes the continuous palette directly on the active page.
  // Only React-owned switches and the theme boundary need a render during
  // a day replay or a drag on the globe.
  const appearance = () => {
    const { settings, palette } = session.getControlsSnapshot();
    return [settings.enabled, settings.openFrame, settings.details.pixelMono,
      settings.details.pixelBeta, palette.theme].join('|');
  };
  useSyncExternalStore(active ? session.subscribeControls : () => () => {}, appearance, appearance);
  return session.getControlsSnapshot();
}

function useSkyGeometry(
  session: PublicAstridSkySession,
  active: boolean,
  rootRef: { readonly current: HTMLElement | null } | undefined,
  selector: string | undefined,
  owner: string,
  afterScroll = false,
) {
  useLayoutEffect(() => {
    const root = rootRef?.current;
    if (!active || !root || !selector) return undefined;
    const register = () => session.registerGeometryRoot(root, selector, owner);
    if (!afterScroll) return register();

    // The finale reframes the sky while it moves. Measuring moving text
    // every frame would force all four layers to repaint on every scroll.
    let release: (() => void) | undefined;
    let timer: number;
    const defer = () => {
      clearTimeout(timer);
      release?.();
      release = undefined;
      timer = window.setTimeout(() => { release = register(); }, 160);
    };
    window.addEventListener('scroll', defer, { passive: true });
    defer();
    return () => {
      window.removeEventListener('scroll', defer);
      clearTimeout(timer);
      release?.();
    };
  }, [active, afterScroll, owner, rootRef, selector, session]);
}

interface SkySceneGeometry {
  columns: number;
  rows: number;
  viewRows: number;
}

export function PublicAstridSky({ session, active = true, offloadRaster = false, geometryRoot, geometryOwner = 'sky', quietBehind, quietAfterScroll }: PublicAstridSkyProps) {
  const canvasRefs = useRef<Record<SkyLayer, HTMLCanvasElement | null>>({ sky: null, stars: null, far: null, near: null });
  const skyRef = useRef<HTMLDivElement>(null);
  const discRef = useRef<HTMLDivElement>(null);
  const sceneFrame = useRef<{ width: number; height: number; orientation: number; touch: boolean } | null>(null);
  const { settings } = useSkyControls(session, active);
  useSkyGeometry(session, settings.enabled && active, geometryRoot, quietBehind, geometryOwner, quietAfterScroll);

  // A single active-view pass consumes the latest values from the independent channels. Parallax
  // wakes only compositor writes; raster/geometry/resize signals coalesce without React frame renders.
  // Geometry releases its reading mask in layout cleanup. Cancel raster work
  // in that same commit, before a queued frame can paint the cleared mask
  // behind a dialog. Passive cleanup leaves a one-frame repaint window.
  useLayoutEffect(() => {
    if (!active || !settings.enabled) return undefined;
    const glide = createJourneySkyGlide();
    let focus = 0;
    let displayed: ReturnType<typeof journeySkyOpacity> | undefined;
    function publishFrame(input: RasterRequest['input']) {
      if (geometryOwner !== 'home' || !skyRef.current) return;
      // Use the frame that actually reached the canvas. A worker can
      // still be finishing a scroll or replay when navigation starts.
      const disc = discRef.current;
      if (disc && input.centre && input.size) {
        const { columns, rows, centre } = input;
        const radius = Math.ceil(input.size * rows);
        const x = Math.round(centre.x * columns) - radius;
        const y = Math.round(centre.y * rows) - radius;
        const pixel = PUBLIC_ASTRID_SKY_PIXEL;
        disc.style.setProperty('--disc-x', x * pixel - PARALLAX_MARGIN + 'px');
        disc.style.setProperty('--disc-y', y * pixel - PARALLAX_MARGIN + 'px');
        disc.style.setProperty('--disc-size', 2 * radius * pixel + 'px');
      }
      const tone = journeySkyOpacity(input.state.night, focus);
      if (tone.onLight !== displayed?.onLight)
        skyRef.current.style.setProperty('--j-sky-on-light', String(tone.onLight));
      if (tone.onDark !== displayed?.onDark)
        skyRef.current.style.setProperty('--j-sky-on-dark', String(tone.onDark));
      displayed = tone;
    }
    const background = offloadRaster ? createJourneyRaster(session.renderer, canvasRefs.current, publishFrame) : null;
    let alive = true;
    let frame = 0;
    let rasterDirty = true;
    let idleHandle: number | null = null;
    let moonKey = '';
    const idle = window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 400));
    const cancelIdle = window.cancelIdleCallback ?? window.clearTimeout;
    const coarse = window.matchMedia?.('(pointer: coarse)');
    const measureScene = () => {
      const bleed = coarse?.matches ? TOUCH_SKY_BLEED : 0;
      const columns = Math.ceil((window.innerWidth + 2 * PARALLAX_MARGIN) / PUBLIC_ASTRID_SKY_PIXEL);
      // Read the CSS large-viewport frame, not toolbar-sensitive innerHeight.
      // The fallback also supports non-layout test environments and older engines.
      const cssHeight = skyRef.current?.clientHeight;
      const measuredHeight = cssHeight ? Math.max(1, cssHeight - 2 * bleed) : window.innerHeight;
      const orientation = window.screen.orientation?.angle ?? 0;
      const previousFrame = sceneFrame.current;
      // Some embedded iOS browsers resize even the large-viewport frame as
      // their controls move. Keep one scene at a given touch width/orientation;
      // bleed covers the exposed strip without moving or rescaling the clouds.
      const viewHeight = bleed && previousFrame?.touch && previousFrame.width === window.innerWidth &&
        previousFrame.orientation === orientation ? previousFrame.height : measuredHeight;
      sceneFrame.current = { width: window.innerWidth, height: viewHeight, orientation, touch: bleed > 0 };
      const viewRows = Math.ceil((viewHeight + 2 * PARALLAX_MARGIN) / PUBLIC_ASTRID_SKY_PIXEL);
      const rows = viewRows + 2 * Math.ceil(bleed / PUBLIC_ASTRID_SKY_PIXEL);
      return { columns, rows, viewRows };
    };
    const applyLayerSize = ({ columns, rows, viewRows }: SkySceneGeometry) => {
      const bleedOffset = `${-(rows - viewRows) / 2 * PUBLIC_ASTRID_SKY_PIXEL}px`;
      if (skyRef.current && skyRef.current.style.top !== bleedOffset) {
        skyRef.current.style.top = bleedOffset;
      }
      for (const layer of SKY_LAYERS) {
        const canvas = canvasRefs.current[layer];
        if (!canvas) continue;
        const width = `${columns * PUBLIC_ASTRID_SKY_PIXEL}px`;
        const height = `${rows * PUBLIC_ASTRID_SKY_PIXEL}px`;
        if (canvas.style.width !== width) canvas.style.width = width;
        if (canvas.style.height !== height) canvas.style.height = height;
      }
    };
    const schedule = () => {
      if (alive && !frame) frame = window.requestAnimationFrame(paint);
    };
    const invalidate = () => { rasterDirty = true; schedule(); };
    // The fixed CSS frame only changes with the viewport or pointer mode.
    // Recheck it on first paint after mount, then keep animation off layout.
    let viewport: SkySceneGeometry | undefined;
    const resize = () => { viewport = undefined; invalidate(); };
    function paint(now: number, initial = false) {
      if (!alive) return;
      frame = 0;
      // Read: no DOM writes until all scene, viewport and geometry inputs have been captured.
      const snapshot = session.getSnapshot();
      if ((!initial && !snapshot.visible) || !snapshot.settings.enabled) return;
      const settings = snapshot.settings;
      // The parent restores the saved chapter or resets Vision's focus
      // after this child's layout effect. Use the incoming page immediately.
      const closing = initial && discRef.current && skyRef.current?.parentElement?.dataset.journey === '5';
      const target = geometryOwner === 'vision' ? 0 : closing ? 1 : snapshot.journeyFocus;
      const next = glide.sample(target, now, geometryOwner !== 'home' || snapshot.reducedMotion);
      if (glide.moving) schedule();
      if (next !== focus) {
        focus = next;
        rasterDirty = true;
      }
      if (!viewport) {
        viewport = measureScene();
        const { columns, rows, viewRows } = viewport;
        session.setGeometryViewport(columns, rows, { pixel: PUBLIC_ASTRID_SKY_PIXEL, left: PARALLAX_MARGIN, top: PARALLAX_MARGIN + (rows - viewRows) / 2 * PUBLIC_ASTRID_SKY_PIXEL });
        applyLayerSize(viewport);
      }
      if (rasterDirty) {
        const { columns, rows, viewRows } = viewport;
        const geometry = session.getGeometrySnapshot();
        const quiet = geometry.columns === columns && geometry.rows === rows ? geometry.quiet : null;
        const input = {
          columns,
          rows,
          ...journeySkyFrame(
            focus === snapshot.journeyFocus ? snapshot : { ...snapshot, journeyFocus: focus },
            columns - 2 * PARALLAX_MARGIN / PUBLIC_ASTRID_SKY_PIXEL, viewRows, rows, columns,
          ),
          phase: snapshot.phase,
          // Strength is set for day and night; through twilight it moves between the two.
          intensity: settings.intensity.light + (settings.intensity.dark - settings.intensity.light) * snapshot.darkness,
          tick: snapshot.tick,
          quiet: quiet ?? undefined,
          preserveMoonDetail: focus > 0,
        };
        if (background && !initial) background.paint(input);
        else {
          session.renderer.paint(input, canvasRefs.current);
          publishFrame(input);
          // Keep the moon the size the viewport alone would give, without bleed.
          const moonSize = settings.size[settings.path] * (viewRows / rows);
          const nextMoonKey = [rows, snapshot.phase, moonSize, settings.moonScale].join('|');
          if (nextMoonKey !== moonKey) {
            moonKey = nextMoonKey;
            if (idleHandle !== null) cancelIdle(idleHandle);
            idleHandle = idle(() => {
              idleHandle = null;
              if (alive && session.getSnapshot().visible) session.renderer.prepareMoon(rows, snapshot.phase, moonSize, settings.moonScale);
            });
          }
        }
      }
      rasterDirty = false;
      for (const layer of SKY_LAYERS) {
        const canvas = canvasRefs.current[layer];
        if (!canvas) continue;
        const x = snapshot.parallaxX * PARALLAX_DEPTH[layer];
        const y = snapshot.parallaxY * SCROLL_DEPTH[layer];
        // The disc and its capture box ride the same parallax. Keep the
        // transform available for the live transition on touch devices.
        if (layer === 'sky' && discRef.current) {
          // Start with the complete disc. A small lift on the compositor
          // continues independently of worker startup and survives a reversal.
          const lift = (1 - snapshot.reveal) * (1 - focus) * 2 * PUBLIC_ASTRID_SKY_PIXEL;
          const translation = `${x}px ${y + lift}px`;
          if (discRef.current.style.translate !== translation) discRef.current.style.translate = translation;
        } else {
          const transform = `translate3d(${x}px, ${y}px, 0)`;
          if (canvas.style.transform !== transform) canvas.style.transform = transform;
        }
      }
    }
    const cleanups = [session.subscribeRaster(invalidate), session.subscribeGeometry(invalidate), session.subscribeParallax(schedule)];
    window.addEventListener('resize', resize);
    coarse?.addEventListener?.('change', resize);
    // Both pages remount their canvases. The browser can capture the new
    // page before the first animation frame or worker response. Upload the
    // four layers in the layout commit, then recheck the settled viewport.
    const prime = () => {
      if (frame) window.cancelAnimationFrame(frame);
      viewport = undefined;
      rasterDirty = true;
      session.renderer.invalidate();
      paint(performance.now(), true);
      resize();
    };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) prime(); };
    window.addEventListener('pageshow', restore);
    prime();
    return () => {
      alive = false;
      background?.dispose();
      window.cancelAnimationFrame(frame);
      if (idleHandle !== null) cancelIdle(idleHandle);
      cleanups.forEach((cleanup) => cleanup());
      window.removeEventListener('resize', resize);
      window.removeEventListener('pageshow', restore);
      coarse?.removeEventListener?.('change', resize);
      session.renderer.invalidate();
    };
  }, [active, geometryOwner, offloadRaster, session, settings.enabled]);

  if (!settings.enabled) return null;
  const renderLayer = (layer: SkyLayer) => (
    <canvas
      key={layer}
      ref={(node) => { canvasRefs.current[layer] = node; }}
      data-layer={layer}
      style={{
        left: -PARALLAX_MARGIN,
        top: -PARALLAX_MARGIN,
      }}
    />
  );
  return (
    <div ref={skyRef} className="astrid-sky" aria-hidden="true">
      {SKY_LAYERS.map((layer) => layer === 'sky' && geometryOwner === 'home'
        ? <div key={layer} className="astrid-sky-disc" ref={discRef}>{renderLayer(layer)}</div>
        : renderLayer(layer))}
    </div>
  );
}

export function usePublicAstridSkyControls(session: PublicAstridSkySession, active = true) {
  return useSkyControls(session, active);
}
