import {
  PUBLIC_ASTRID_SKY_LAYERS,
  publicAstridSkyContext,
  type PublicAstridSkyCanvases,
  type PublicAstridSkyLayer,
  type PublicAstridSkyRenderer,
} from '../publicAstridSkyRenderer';

type Frame = Parameters<PublicAstridSkyRenderer['paint']>[0];
export type RasterRequest = { input: Frame; pixels: ArrayBuffer; reuseQuiet: boolean };
export type RasterResponse = { pixels: ArrayBuffer; changed: readonly PublicAstridSkyLayer[] };

// One job in flight and one replaceable destination. A fast flick never
// produces a backlog of old skies. Hand the buffer back after the canvas
// copies its pixels. Home keeps this worker through the first pull-apart.
// Vision and static layouts keep their own synchronous renderer.
export function createJourneyRaster(
  renderer: PublicAstridSkyRenderer,
  canvases: PublicAstridSkyCanvases,
  publishTone: (darkness: number) => void,
) {
  let worker: Worker;
  try {
    worker = new Worker(new URL('./journeyRaster.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
  let pending: Frame | undefined;
  let latest: Frame | undefined;
  let pixels = new ArrayBuffer(0);
  const published = new Map<PublicAstridSkyLayer, HTMLCanvasElement>();
  let sentQuiet: Frame['quiet'];
  let failed = false;
  let closed = false;
  let watchdog: number;

  function stop() {
    clearTimeout(watchdog);
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
  }

  function paintHere(input: Frame) {
    renderer.paint(input, canvases);
    publishTone(input.state.night);
  }

  function fallback() {
    if (closed || failed) return;
    failed = true;
    stop();
    renderer.invalidate();
    const input = latest ?? pending;
    pending = latest = undefined;
    if (input) paintHere(input);
  }

  function paint(input: Frame) {
    if (closed) return;
    if (failed) {
      paintHere(input);
      return;
    }
    if (pending) {
      latest = input;
      return;
    }
    pending = input;
    const length = input.columns * input.rows * 4 * PUBLIC_ASTRID_SKY_LAYERS.length;
    if (pixels.byteLength !== length) pixels = new ArrayBuffer(length);
    try {
      watchdog = window.setTimeout(fallback, 3000);
      // Geometry publishes a new mask when the heading moves. Avoid copying
      // thousands of identical cells on every reveal or twinkle.
      const reuseQuiet = !!input.quiet && sentQuiet === input.quiet;
      const frame = reuseQuiet ? { ...input, quiet: undefined } : input;
      worker.postMessage({ input: frame, pixels, reuseQuiet } satisfies RasterRequest, [pixels]);
      sentQuiet = input.quiet;
    } catch {
      fallback();
    }
  }

  worker.onerror = worker.onmessageerror = fallback;
  worker.onmessage = ({ data }: MessageEvent<RasterResponse>) => {
    if (closed || failed || !pending) return;
    clearTimeout(watchdog);
    const { columns, rows } = pending;
    const size = columns * rows * 4;
    try {
      pixels = data.pixels;
      if (!latest || (latest.columns === columns && latest.rows === rows)) {
        PUBLIC_ASTRID_SKY_LAYERS.forEach((layer, i) => {
          const canvas = canvases[layer];
          // A twinkle changes only the stars. A new or resized canvas
          // still needs its first image, even if the worker reused it.
          if (
            canvas &&
            canvas === published.get(layer) &&
            canvas.width === columns &&
            canvas.height === rows &&
            !data.changed.includes(layer)
          )
            return;
          published.delete(layer);
          const context = publicAstridSkyContext(canvas);
          if (!canvas || !context) return;
          if (canvas.width !== columns) canvas.width = columns;
          if (canvas.height !== rows) canvas.height = rows;
          const rgba = new Uint8ClampedArray(pixels, i * size, size);
          context.putImageData(new ImageData(rgba, columns, rows), 0, 0);
          published.set(layer, canvas);
        });
        // A newer target may be waiting. Match the reading contrast to the
        // four images actually on screen, including on a fast flick.
        publishTone(pending.state.night);
      }
    } catch {
      fallback();
      return;
    }
    const next = latest;
    pending = latest = undefined;
    if (next) paint(next);
  };
  return {
    paint,
    dispose() {
      closed = true;
      if (!failed) stop();
    },
  };
}
