/**
 * The App-side pin of TH-1's delivery reference (`tests/fixtures/threejs_worlds/delivery_reference.json`
 * and `controls.py` on astrid-agent, pinned by the plan's `Source identities`). TH-2b compares the manual
 * preview against it: the saved world and title render at the delivery canvas 320x180 @ 30fps over a
 * one-second source window, and the EA-2f preview proxy is half that canvas, so a preview is never the
 * delivery resolution. The preview harness never renders; it slices the same saved project.
 */
export const TH1_DELIVERY_CANVAS = { width: 320, height: 180, fps: 30 } as const;

/** The delivery size the export renders at, in the `WIDTHxHEIGHT` shape a resolved config carries. */
export const TH1_DELIVERY_RESOLUTION = `${TH1_DELIVERY_CANVAS.width}x${TH1_DELIVERY_CANVAS.height}`;

/** The EA-2f preview proxy decodes at half the delivery canvas on each axis. */
export const TH1_PREVIEW_CANVAS = {
  width: TH1_DELIVERY_CANVAS.width / 2,
  height: TH1_DELIVERY_CANVAS.height / 2,
} as const;

/** The preview camera TH-1 pins: 30 frames at the authored 30 fps. */
export const TH1_CAMERA = { start_frame: 180, end_frame: 210, fps: TH1_DELIVERY_CANVAS.fps } as const;

/** The source window the preview slices: 6.0s..7.0s, one second. */
export const TH1_FRAME_TIMES = {
  source_window_start_seconds: 6.0,
  source_window_end_seconds: 7.0,
  duration_seconds: 1.0,
} as const;

/**
 * The Python overlay TH-1 pins: the hello_renderer square, one second, editable color. The App admits
 * the pack element through its own catalog id, so only the placement and the color are reused here.
 */
export const TH1_PYTHON_OVERLAY_INPUTS = {
  id: 'square',
  track: 'overlay',
  clipType: 'hello-square',
  at: 6,
  hold: 1,
  params: { color: '#f0d214' },
} as const;
