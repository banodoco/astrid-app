import type { SceneSize, StructureScene } from './StructureViewScene';

export type SceneRequest =
  | { type: 'init'; canvas: OffscreenCanvas; clips: string[] }
  | ({ type: 'resize' } & SceneSize)
  | { type: 'play'; running: boolean }
  | { type: 'dispose' };
export type SceneReply = 'initialized' | 'frame' | 'failed' | 'disposed';

// The first WebGL draw can block input for several hundred milliseconds.
// Transfer the surface once. The camera, textures and animation loop stay
// on the worker, so subsequent frames do not need a main-thread copy.
export function createStructureWorker(
  canvas: HTMLCanvasElement,
  clips: string[],
  firstFrame: () => void,
  onFailure: () => void,
): StructureScene {
  const view = canvas.transferControlToOffscreen();
  const worker = new Worker(new URL('./structureView.worker.ts', import.meta.url), { type: 'module' });
  let initialized = false;
  let latestSize: SceneSize | undefined;
  let running = false;
  let closed = false;
  let timer = window.setTimeout(onFailure, 8000);

  function resize(size: SceneSize) {
    latestSize = size;
    if (initialized) worker.postMessage({ type: 'resize', ...size } satisfies SceneRequest);
  }
  function play(active: boolean) {
    running = active;
    if (initialized) worker.postMessage({ type: 'play', running } satisfies SceneRequest);
  }

  function stop() {
    window.clearTimeout(timer);
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
  }

  worker.onerror = (error) => {
    error.preventDefault();
    if (closed) stop();
    else onFailure();
  };
  worker.onmessageerror = () => (closed ? stop() : onFailure());
  worker.onmessage = ({ data }: MessageEvent<SceneReply>) => {
    if (closed) {
      if (data === 'disposed') stop();
      return;
    }
    if (data === 'initialized') {
      initialized = true;
      window.clearTimeout(timer);
      // The visitor may have paused or rotated while the module loaded.
      if (latestSize) resize(latestSize);
      play(running);
    } else if (data === 'frame') firstFrame();
    else if (data === 'failed') onFailure();
  };
  try {
    worker.postMessage({ type: 'init', canvas: view, clips } satisfies SceneRequest, [view]);
  } catch (error) {
    stop();
    throw error;
  }

  return {
    resize,
    play,
    dispose() {
      if (closed) return;
      closed = true;
      if (!initialized) return stop();
      // Release Three's GPU resources before terminating a running scene.
      // An unresponsive worker must not block exit or survive the chapter.
      timer = window.setTimeout(stop, 750);
      worker.postMessage({ type: 'dispose' } satisfies SceneRequest);
    },
  };
}
