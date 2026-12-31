# Living planet embed copy

Verbatim copy of https://github.com/xliry/astrid-living-planet at commit
4838248 (v6.3.0), embedded in the Astrid Vision hero as an iframe behind
`src/pages/Home/planet/planetEngine.ts`. The iframe keeps the upstream
scene's global DOM, keyboard and WebGL lifecycle isolated from the app;
unmounting the hero removes the frame and the browser tears the scene down.

The embed entry is the pre-bundled `planet.bundle.js` (`index.html` loads it
directly), so the copy ships no bare-specifier module graph at runtime; the
`src/` files are the readable source of that bundle. Rebuild the bundle from
`src/main.js` whenever the module sources in this copy change, then bump the
cache-bust version.

Local deviations from upstream, all under `?embed`:
- `index.html`: import map points `three` at the vendored `./three.module.js`
  (three@0.180.0, the version upstream pins) instead of `node_modules/`;
  `three.core.js` is vendored beside it (three r180's module imports it).
  an inline script adds `.embed` to `<html>` when `?embed` is present.
- Custom Astrid scenes: this copy is art-directed for Astrid rather than a
  straight upstream mirror. `src/village.js`, `src/folk.js`, `src/life.js`,
  `src/starwork.js`, `src/studio.js`, `src/market.js`, `src/observatory.js`,
  `src/orchard.js`, `src/hike.js`, `src/watering.js`, `src/wayside.js`,
  `src/wild.js`, `src/fishing.js`, `src/camp.js`, `src/campers.js`,
  `src/balloon-house.js`, `src/windmill.js`, `src/skim.js`, `src/flight.js`
  and `src/cameos.js` carry the Astrid inhabitants and landmarks: the orange
  `#F26B21`/cream minks (`finishes.js` palette), the Makers' stall hologram,
  the KSampler starwork, the Dread Pirate Roberts Mink and the rest of the
  cameos. `src/flight.js` and `src/skim.js` own the airborne pieces.
- `style.css`: appended embed rules hide the standalone brand wordmark and
  the Compare button, and tighten the footer on narrow frames, and drop the standalone sky
  gradients (`body`, `#dawn/#noon/#dusk/#night`) so the planet floats
  transparently over the host page instead of painting a rectangle. The 2D
  star/spark canvases are hidden and the shader sky layer (clouds, aurora)
  is removed, leaving only the sphere, its bloom and shooting stars over
  the page's own background. On wide frames the host mounts the frame as a
  fixed full-viewport layer and the stage is scaled around a right-of-center
  origin so the sphere floats on its own midpoint beside the host copy,
  clear of every viewport edge at the default framing. Zoom is capped
  per-viewport (`zoomCap()` in `src/main.js`): it stops at the largest size
  where the whole sphere still fits the canvas and the presented viewport,
  so the planet is never cropped at any zoom level. The post shader also
  fades alpha at the canvas edges (`edgeFade` in `src/renderer.js`, widening
  only beyond the fit range) as a safety net for landmark-focus shifts.
  Bump the `?v=32` asset version when files in this copy change.
- `src/main.js`: the `K` compare shortcut is ignored in embed mode (the
  concept-art `references/` are not shipped in the embed copy).
- The host seeds the local hour, orientation and twilight bounds together.
  The scene uses the same sunrise and sunset as the page in `src/daylight.js`.
  Only a visitor turning the scene sends a new hour to the page. A clock
  update rotates the scene by 15 degrees per hour without echoing it back.
  Rebuild from the app root with
  `node_modules/.bin/esbuild public/living-planet/src/main.js --format=esm --minify --external:three --bundle --outfile=public/living-planet/planet.bundle.js`.
- The scene clock (`src/pages/Home/planet/listeningTime.js`) and the
  first-draw fence (`src/pages/Home/planet/firstFrame.js`) live in the app
  source because the app's compact planet imports the same two modules and
  Vite serves the public directory at the root path, so app code cannot be
  imported from it. `src/listening.js` and `src/main.js` import them from
  there; the rebuild command above still resolves and inlines them, and
  `planet.bundle.js` is byte-for-byte the pre-bundled copy.
- The embed holds its first sharp frame. The host waits for GPU completion
  while the projected surface shimmers, then resolves into that exact frame
  once. `living-planet:denoise-finish` releases the simulation. Pausing an
  intact canvas does not restart this sequence.
- The artist takes an automatic listening break between ComfyUI runs.
  `src/listening.js` shares a clock with the monitor, headphones, arms and
  notes. The three silent `melih-*.webp` sheets split the supplied portrait
  clip at 0, 10 and 20 seconds. Each uses 36×64 frames at 15 fps in a 10×15
  grid. Only one sheet loads per break while the room faces the camera.
- On the compact planet, `studio-screen.webp` holds 180 views of the monitor
  at 48×32 in a 15×12 grid, including both app switches. The studio head and
  screen occupy groups 5 and 6 of the existing mesh. After geometry edits,
  run `node scripts/astrid-landing/bake-mobile-planet.mjs` followed by
  `node scripts/astrid-landing/bake-mobile-planet-preview.mjs`.
- Playback stays on the monitor. The embedded planet only handles rotation.
- Not shipped: `work/`, `docs/`, `references/`, `server.mjs`, `package.json`.

All embed assets carry a `?v=32` cache-bust (stylesheet, pre-bundled entry and
an import map pinning the vendored three modules): bump the version whenever
files in this copy change, or long-lived host tabs keep running the old build.

Upstream license texts are kept in `licenses/`.
