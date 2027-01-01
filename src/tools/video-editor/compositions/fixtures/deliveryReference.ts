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
 * The saved world TH-1's own package fixture carries (`world_package()` →
 * `tests/packs/rendering/test_live_scene_boundary.py::_package`): the revision is the digest of
 * `packageBody` and the source is the package object, so the world a control clips is TH-1's package
 * and not a copy of it.
 */
export const TH1_WORLD_PACKAGE = {
  revision: 'sha256:e2192e7f266af25f567c6cb695b919eec6f3cfd4f291da990b639c54da007227',
  sourceObjectId: 'package-object',
  packageBody: '{"manifest":{"formatVersion":1,"entry":"scene.html","duration":100,"authoredFps":30},'
    + '"entry":{"object_id":"entry-object",'
    + '"digest":"sha256:b633a587c652d02386c4f16f8c6f6aab7352d97f16367c3c40576214372dd628",'
    + '"media_type":"text/html","size":13,"filename":"scene.html"},"assets":[]}',
} as const;

/**
 * The Python overlay TH-1 pins: the hello_renderer square, one second, editable color. It is the
 * graphic that sits on its own track and is composed separately from the world and the title.
 */
export const TH1_PYTHON_OVERLAY_INPUTS = {
  id: 'square',
  track: 'overlay',
  clipType: 'hello-square',
  at: 6,
  hold: 1,
  params: { color: '#f0d214' },
} as const;

/**
 * The Python graphic as the App admits it: `hello_renderer`'s transparent square, installed as a
 * project element of its pack (`RendererPack.integration.test.ts` installs and reads back this
 * identity). `TH1_PYTHON_OVERLAY_INPUTS.at` is written in the project the preview window starts at
 * 6.0s, so the graphic's offset *into* the localized shot is 0 — inside it, not six seconds past it.
 */
export const TH1_GRAPHIC_ELEMENT_REF = {
  id: TH1_PYTHON_OVERLAY_INPUTS.clipType,
  kind: 'effect',
  packId: 'hello_renderer',
  revision: 'v1',
} as const;

export const TH1_GRAPHIC_PLACEMENT = {
  track: TH1_PYTHON_OVERLAY_INPUTS.track,
  at: TH1_PYTHON_OVERLAY_INPUTS.at - TH1_CAMERA.start_frame / TH1_CAMERA.fps,
  hold: TH1_PYTHON_OVERLAY_INPUTS.hold,
} as const;

/** The theme TH-1's control is authored under. */
export const TH1_THEME = 'banodoco-default';

/**
 * The delivery reference's own clips (`delivery_reference.json`, `mixed`), window-relative to the
 * preview camera: the window starts at frame 180 = 0.0s, so the saved world and title sit at 0.0 and
 * the ordinary audio at 0.2. The world is trimmed to 63–65 at speed 2 and the title is held for one
 * second — the reference's values, carried unchanged.
 */
export const TH1_DELIVERY_CLIPS = {
  world: {
    id: 'world_180_210',
    track: 'worlds',
    clipType: 'haus.astrid.liveScene',
    at: 0,
    from: 63,
    to: 65,
    speed: 2,
  },
  title: { id: 'title_180_210', track: 'titles', clipType: 'text', at: 0, hold: 1 },
  audio: {
    id: 'pulse_180_210',
    track: 'audio',
    clipType: 'media',
    at: 0.2,
    from: 1,
    to: 2.2,
    speed: 2,
    asset: 'pulse',
    volume: 0.8,
  },
} as const;

/**
 * TH-1's ordinary audio object, spelled the way the App's resolved registry spells a managed object:
 * the reference names only `object_id` (`controls.py::assets_registry`), so `mediaId` is the digest
 * of that object id and is the App-side identity of the same object.
 */
export const TH1_AUDIO_OBJECT = {
  objectId: 'pulse-object',
  mediaId: 'sha256:58214aeca93aab76b0d96cfda07588e91977491a5b1b4314c44669e03846f704',
} as const;
