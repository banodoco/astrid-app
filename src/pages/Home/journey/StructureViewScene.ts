import { prepareStructure, type StructureImage } from './StructureViewPainter';

export type SceneSize = { width: number; height: number; ratio: number };
export type StructureScene = ReturnType<typeof renderStructure>;

async function load(url: string): Promise<StructureImage> {
  if (typeof document === 'undefined') {
    const response = await fetch(url);
    if (!response.ok) throw new Error('The preview could not load');
    return createImageBitmap(await response.blob(), { imageOrientation: 'flipY', premultiplyAlpha: 'none' });
  }
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

export function renderStructure(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  clips: string[],
  firstFrame: () => void,
  onFailure: () => void,
) {
  const context = canvas.getContext('webgl2');
  if (!context) throw new Error('WebGL2 is unavailable for the 3D panel');
  const gl = context as WebGL2RenderingContext;
  const cleanup: (() => void)[] = [];
  const images: StructureImage[] = [];
  let render: ReturnType<typeof prepareStructure> | undefined;
  let loaded = 0;
  let playing = false;
  let disposed = false;
  let frame = 0;
  let start = 0;
  let elapsed = 0;
  let last = 0;

  function releaseImages() {
    for (const image of images) if (image && 'close' in image) image.close();
    images.length = 0;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    releaseImages();
    for (const release of cleanup) release();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  function fail() {
    if (disposed) return;
    dispose();
    onFailure();
  }

  function draw(now: number) {
    if (disposed || !playing) return;
    frame = requestAnimationFrame(draw);
    if (now - last < 1000 / 30 - 2) return;
    last = now;
    // A selection can be hidden again while decoding. Defer allocation
    // and upload until a frame is actually requested. Start the camera
    // on the SVG pose, regardless of how long the download took.
    const first = !render;
    if (!render) {
      try {
        render = prepareStructure(gl, images, cleanup);
      } catch {
        return fail();
      }
      releaseImages();
      start = now;
    }
    elapsed = now - start;
    render(elapsed);
    if (first) firstFrame();
  }

  clips.forEach((url, index) => {
    void load(url).then((image) => {
      if (disposed) {
        if ('close' in image) image.close();
        return;
      }
      images[index] = image;
      loaded++;
      if (playing && loaded === clips.length) frame = requestAnimationFrame(draw);
    }, fail);
  });
  return {
    resize({ width, height, ratio }: SceneSize) {
      if (disposed) return;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      gl.viewport(0, 0, canvas.width, canvas.height);
      render?.(elapsed);
    },
    play(running: boolean) {
      if (disposed || playing === running) return;
      playing = running;
      if (loaded !== clips.length) return;
      start = performance.now() - elapsed;
      if (running) frame = requestAnimationFrame(draw);
      else cancelAnimationFrame(frame);
    },
    dispose,
  };
}
