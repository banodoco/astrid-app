import { skyState } from '../publicAstridSkyRender';
// The scene clock and the first-draw fence are shared with the vendored
// embed, which imports these two modules from here. Neither runtime reads
// them out of `public/`: Vite serves that directory at the root path, so an
// app import of it is served (and intercepted) as a public asset.
import { breakLength, listeningPose } from './listeningTime.js';
import { afterFirstDraw } from './firstFrame.js';
import { lamps, replayFragment, replayVertex, terrainTarget } from './mobilePlanetTerrain';
import { loadMobilePlanetMesh, type MobilePlanetMesh } from './mobilePlanetMesh';
import type { PlanetEngineAPI, PlanetCallbacks, PlanetTime } from './planetEngine';
import { usesSoftwareRenderer } from './planetRenderer';
import { planetAngle, planetCamera, planetFocalLength, studioOnPlanet } from './planetTime';

// The full scene constructs ~19,000 objects on the main thread. This is the
// same geometry at phone resolution, with ambient shadow and lantern lighting
// baked by scripts/astrid-landing/bake-mobile-planet.mjs. Two ranges, no
// iframe, import map or in-browser geometry generation.
const screenUrl = `${import.meta.env.BASE_URL}living-planet/studio-screen.webp?v=3`;
const vertexShader = `
layout(location=0) in vec3 position;
layout(location=1) in vec2 groupAndSky;
layout(location=2) in vec4 pigment;
uniform vec3 camera;
uniform vec4 motion;
out vec3 world;
out vec3 base;
out vec2 light;
#ifdef MOVING
flat out float groupId;
#endif

vec2 turn(vec2 p, float a) {
  return mat2(cos(a), -sin(a), sin(a), cos(a)) * p;
}

void main() {
  vec3 p = position / 2048.;
#ifdef MOVING
  float t = motion.x;
  float group = groupAndSky.x;
  // The cottage drifts with the wind. Plane and flock share the inclined
  // orbit from airways.js and flight.js, on opposite sides of the world.
  if (group == 1.) {
    p.xz = turn(p.xz, motion.y + .048*t);
    p.y += .18*sin(.19*t) + .08*sin(.37*t) - ${planetCamera.houseDrop};
  } else if (group == 2. || group == 3.) {
    p.xz = turn(p.xz, motion.y - .275*t);
    p.y += group == 2. ? 1.44*sin(.3493 - .275*t) - .493 : .39*sin(.465*t + .66) - .239;
  } else if (group == 5.) {
    // Pivot through the neck in the artist's seat frame, headphones included.
    const vec3 neck = vec3(3.515, 1.531, 3.3204);
    p -= neck;
    p.xz = turn(p.xz, 2.112);
    p.yz = turn(p.yz, -motion.z);
    p.xz = turn(p.xz, -2.112);
    p += neck;
  }
  groupId = group;
#endif
  world = p;
  base = pigment.rgb;
  light = vec2(groupAndSky.y / 255., pigment.a);

  // Match the desktop camera at distance 24, elevation .285 and a 9:8 film.
  vec2 side = turn(p.xz, -camera.x);
  vec2 view = turn(vec2(p.y - ${planetCamera.center}, side.y), -camera.y);
  float depth = 24. - view.y;
  gl_Position = vec4(vec2(side.x * 8./9., view.x) * camera.z, (depth - 22.) * 1.25, depth);
}`;
const fragmentShader = `
precision highp float;
uniform vec4 sun;
uniform vec4 motion;
in vec3 world;
in vec3 base;
in vec2 light;
#ifdef MOVING
uniform sampler2D monitor;
flat in float groupId;
#endif
#ifdef CAPTURE
layout(location=0) out vec4 color;
layout(location=1) out float worldX;
#else
out vec4 color;
${lamps}
#endif

void main() {
  vec3 normal = normalize(cross(dFdx(world), dFdy(world)));
#ifdef MOVING
  if (groupId == 6.) {
    // The 48×32 cells include the ComfyUI view on either end of the break.
    vec2 cell = vec2(mod(motion.w, 15.), floor(motion.w / 15.));
    color = texture(monitor, (cell + clamp(light, .016, .984)) / vec2(15., 12.));
    return;
  }
#endif
  vec3 key = normalize(vec3(sun.x, sun.y, .46));
  float day = sun.z;
  float sky = smoothstep(.01,.65,light.x);
  float direct = max(0., dot(normal, key));
  float rim = max(0., dot(normal, normalize(vec3(-key.x,.6,-1.))));
  vec3 surface = base;
#ifdef MOVING
  if (groupId == 4.) {
    float flow = 11.*world.y + 7.*motion.x + 2.5*sin(37.*(world.x+world.z));
    surface += vec3(.14,.20,.21) * (.5+.5*sin(flow));
  }
#endif
  vec3 ambient = mix(vec3(.48,.53,.76), vec3(.98,1.,1.02), day);
  vec3 beam = mix(vec3(.65,.72,1.),vec3(1.,.96,.81),day);
  beam = mix(beam,vec3(1.3,.81,.56),sun.w);
  vec3 lit = surface * (ambient * (.4+.37*sky+.06*normal.y) +
    beam * (direct*.55 + rim*.18) * (.22+.78*sky));
  float strength = light.y * (1.2-.5*day);
#ifdef CAPTURE
  color = vec4(lit, strength);
  worldX = world.x;
#else
  color = lamps(lit, strength, world.x, motion.x);
#endif
}`;

function link(gl: WebGL2RenderingContext, define = '', vertex = vertexShader, fragment = fragmentShader) {
  const program = gl.createProgram();
  if (!program) throw new Error('Unable to allocate planet program');
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Unable to allocate planet shader');
    gl.shaderSource(shader, '#version 300 es\n' + define + source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  return program;
}

function prepare(gl: WebGL2RenderingContext, program: WebGLProgram, { vertices, indices }: MobilePlanetMesh) {
  // The bake writes complete groups in order. Locate the boundary in
  // triangle units without scanning a quarter million indices on startup.
  let low = 0, high = indices.length / 3;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (vertices[12 * indices[3 * middle] + 6] === 0) low = middle + 1;
    else high = middle;
  }
  const split = 3 * low;
  const terrain = split && split < indices.length ? link(gl) : null;
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 3, gl.SHORT, false, 12, 0);
  gl.vertexAttribPointer(1, 2, gl.UNSIGNED_BYTE, false, 12, 6);
  gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 12, 8);
  for (const attribute of [0, 1, 2]) gl.enableVertexAttribArray(attribute);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.enable(gl.DEPTH_TEST);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([36,32,55,255]));
  const pass = (shader: WebGLProgram, start: number, end: number) => ({
    program: shader,
    camera: gl.getUniformLocation(shader, 'camera'),
    motion: gl.getUniformLocation(shader, 'motion'),
    sun: gl.getUniformLocation(shader, 'sun'),
    count: end - start,
    offset: start * indices.BYTES_PER_ELEMENT,
  });
  // Keep the full shader as a single-pass fallback. Let the specialized
  // program link during buffer uploads before asking the driver for status.
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'Planet shader failed');
  const ground = terrain && gl.getProgramParameter(terrain, gl.LINK_STATUS) ? pass(terrain, 0, split) : null;
  const moving = pass(program, ground ? split : 0, indices.length);
  type Pass = typeof moving;
  function createCache() {
    // Keep hardware and memory-constrained phones on the direct path.
    // Ask this canvas once, after reveal, without opening a probe context.
    const { deviceMemory } = navigator as Navigator & { deviceMemory?: number };
    if (deviceMemory !== undefined && deviceMemory <= 4) return null;
    if (!usesSoftwareRenderer(gl) || !gl.getExtension('EXT_color_buffer_float')) return null;
    const capture = link(gl, '#define CAPTURE\n');
    const replay = link(gl, '', replayVertex, replayFragment);
    if (!gl.getProgramParameter(capture, gl.LINK_STATUS) || !gl.getProgramParameter(replay, gl.LINK_STATUS)) return null;
    const paint = terrainTarget(gl, replay);
    return paint && { paint, capture: pass(capture, 0, split) };
  }
  let cache: ReturnType<typeof createCache> | undefined;
  let previousView = '';
  function render(view: string, elapsed: number, zoom: number, animate: boolean, draw: (pass: Pass) => void) {
    // Keep the first presentation, scrubbing and reduced motion on the
    // direct path. Spend texture memory only for a repeated animated view.
    if (ground) {
      let reused = false;
      if (animate && previousView === view && cache !== null) {
        try {
          const target = cache ??= createCache();
          if (target) reused = target.paint(view, elapsed, zoom, () => draw(target.capture));
        } catch { /* Optional program or texture allocation failed. */ }
        if (!reused) cache = null;
      }
      if (!reused) draw(ground);
      previousView = view;
    }
    draw(moving);
  }
  return { screenReady: false, lastPose: '', render };
}

const wrap = (hours: number) => (hours % 24 + 24) % 24;
const radians = Math.PI / 180;

export function initMobilePlanet(
  parent: HTMLDivElement, callbacks: PlanetCallbacks, initial: PlanetTime,
  animate: boolean, onUnavailable: () => void, animateStudio = animate,
): PlanetEngineAPI {
  const canvas = document.createElement('canvas');
  canvas.className = 'planet-mobile';
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'slider');
  canvas.setAttribute('aria-label', 'Turn the planet through the day');
  canvas.setAttribute('aria-valuemin', '0');
  canvas.setAttribute('aria-valuemax', '24');
  // The canvas fills its host. Allocate the initial WebGL backing store at
  // the displayed size instead of resizing twice just before first draw.
  const renderWidth = (width: number) => Math.min(900, Math.round(width * Math.min(devicePixelRatio, 1.5)));
  const initialWidth = renderWidth(parent.clientWidth);
  if (initialWidth) {
    canvas.width = initialWidth;
    canvas.height = Math.round(initialWidth * 8 / 9);
  }
  // WebKit can clear the composited backing store between idle frames and
  // after page scrolls. A single bounded, non-multisampled buffer also keeps
  // the last user-selected view visible when reduced motion stops the loop.
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL 2 unavailable');
  parent.append(canvas);
  // Keep the notes legible at phone scale without adding a draw call.
  const notes = document.createElement('span');
  notes.className = 'planet-studio-notes';
  notes.setAttribute('aria-hidden', 'true');
  notes.hidden = true;
  if (animateStudio) parent.append(notes);
  let reel: HTMLImageElement | undefined;
  let studioTime = 0;
  const request = new AbortController();
  let fence: WebGLSync | null = null;
  let cancelFirstDraw: (() => void) | undefined;
  let program: WebGLProgram | undefined;
  let scene: ReturnType<typeof prepare> | undefined;
  let mesh: MobilePlanetMesh | undefined;
  let { hours, times } = initial;
  let zoom = planetCamera.zoom, angleOffset = 0;
  let studio: ReturnType<typeof studioOnPlanet> = null;
  let lastYaw: number | undefined, lastZoom: number | undefined;
  let frame = 0, wake = 0, last = 0, elapsed = 0;
  let paused = true, drawn = false, revealed = false;
  let drag: { id: number; x: number; y: number; time: number; active: boolean } | null = null;
  let pending = 0, speed = 0;
  // Place the house high in the opening sky at any local hour. Once the
  // visitor starts turning, it stays on its own independent flight path.
  const orbit = (planetAngle(hours) + 122) * radians;

  function schedule(delay = 0) {
    if (frame || !scene || paused || request.signal.aborted) return;
    if (wake) {
      window.clearTimeout(wake);
      wake = 0;
    }
    if (delay > 0) wake = window.setTimeout(schedule, delay);
    else frame = requestAnimationFrame(paint);
  }
  function frameInterval() {
    const listening = animateStudio && studio && scene?.screenReady &&
      studioTime >= 3.6 && (studioTime - 3.6) % 31 < breakLength(10);
    return listening ? 32 : animate ? 80 : 120;
  }
  function scheduleIdle(interval: number) {
    // Wake shortly before the next eligible paint to avoid polling on each
    // refresh. The frame timestamp still enforces the draw interval.
    schedule(last + interval - performance.now() - 8);
  }
  function stop() {
    // Refresh on return even if the compositor dropped a held surface.
    if (scene) scene.lastPose = '';
    cancelAnimationFrame(frame);
    window.clearTimeout(wake);
    frame = wake = speed = pending = last = 0;
    if (fence) gl?.deleteSync(fence);
    fence = null;
    cancelFirstDraw?.();
    drag = null;
  }
  let requestedWidth = 0;
  const needsResize = () => requestedWidth &&
    (canvas.width !== requestedWidth || canvas.height !== Math.round(requestedWidth * 8 / 9));
  function resize() {
    requestedWidth = renderWidth(canvas.clientWidth);
    if (needsResize()) schedule();
  }
  function paint(now: number) {
    frame = 0;
    if (!scene || !gl || paused || gl.isContextLost()) return;
    const dt = last ? Math.min((now - last) / 1000, .16) : 0;
    // Leave headroom for page scrolling and the sky on high-refresh phones.
    const interval = frameInterval();
    if (revealed && last && !pending && !speed && dt < interval / 1000) { scheduleIdle(interval); return; }
    // Keep at most one frame in flight. Otherwise a software GPU or a busy
    // WebKit compositor can strand page input while old frames stack up.
    if (fence) {
      if (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) { schedule(); return; }
      gl.deleteSync(fence);
      fence = null;
    }
    last = now;
    if (animate && revealed) elapsed += dt;
    if (!drag && speed) {
      const decay = Math.exp(-dt * 6);
      pending += speed * (1 - decay) / 6;
      speed = Math.abs(speed) < .04 ? 0 : speed * decay;
    }
    if (pending) {
      hours = wrap(hours + pending);
      pending = 0;
      callbacks.onTimeChange(hours);
    }
    const { night } = skyState(hours, times);
    const noon = (times.sunrise + times.sunset) / 2;
    const west = Math.sin((hours - noon) * Math.PI / 12);
    const twilight = Math.max(0, 1 - Math.min(Math.abs(hours - times.sunrise), Math.abs(hours - times.sunset)) / 1.5);
    const yaw = (planetAngle(hours) + angleOffset) * radians;
    if (yaw !== lastYaw || zoom !== lastZoom) {
      studio = studioOnPlanet(yaw, zoom);
      lastYaw = yaw;
      lastZoom = zoom;
      if (studio) {
        notes.style.left = `${(studio.x + .26 * studio.radius) * 100}%`;
        notes.style.top = `${(studio.y - .22 * studio.radius) * 100}%`;
      }
    }
    // The planet never waits on the reel. Only run this clock while the
    // open wall faces the visitor. A slow fetch still starts on frame zero.
    if (revealed && studio && !reel) {
      reel = new Image();
      reel.decoding = 'async';
      reel.fetchPriority = 'low';
      reel.onload = () => schedule();
      reel.src = screenUrl;
    }
    if (!scene.screenReady && reel?.complete && reel.naturalWidth) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, reel);
      scene.screenReady = true;
    }
    const playing = animateStudio && studio && scene.screenReady && revealed;
    if (playing) studioTime += dt;
    const age = Math.max(0, studioTime - 3.6) % 31;
    const duration = breakLength(10);
    const cell = age < duration ? Math.round(age * 179 / duration) : 0;
    const { nod, notes: inRhythm } = listeningPose(age, 10);
    const showNotes = !!playing && inRhythm;
    if (notes.hidden === showNotes) notes.hidden = !showNotes;
    // Changing either canvas dimension clears its backing store. Wait for
    // the GPU fence and resize on the very draw that replaces those pixels.
    // The last frame stays visible during a rotation or toolbar change.
    if (needsResize()) {
      if (canvas.width !== requestedWidth) canvas.width = requestedWidth;
      canvas.height = Math.round(requestedWidth * 8 / 9);
    }
    const view = [canvas.width, canvas.height, yaw, zoom, hours, times.sunrise, times.sunset].join('|');
    if (!animate) {
      // The software desktop holds the rest of the world still. Keep the
      // studio clock ticking, but reuse the preserved buffer between poses.
      // Capture the actual inputs, including the first decoded monitor frame.
      const pose = [view, scene.screenReady, nod, cell].join('|');
      const listening = playing && studioTime >= 3.6 && age < duration;
      if (drawn && !listening && scene.lastPose === pose) {
        if (playing) scheduleIdle(frameInterval());
        return;
      }
      scene.lastPose = pose;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    scene.render(view, elapsed, zoom, revealed && (animate || !!playing), pass => {
      gl.useProgram(pass.program);
      gl.uniform3f(pass.camera, yaw, planetCamera.elevation, planetFocalLength(zoom));
      gl.uniform4f(pass.motion, elapsed, orbit, nod, cell);
      gl.uniform4f(pass.sun, -west * (1 - night) - .65 * night, 1.1 - .6 * west ** 2, 1 - night, twilight);
      gl.drawElements(gl.TRIANGLES, pass.count, gl.UNSIGNED_SHORT, pass.offset);
    });
    if (!drawn) {
      cancelFirstDraw?.();
      cancelFirstDraw = afterFirstDraw(gl, () => {
        // Check errors after the fence so getError can't stall the UI
        // waiting for the first draw to complete.
        if (gl.getError() !== gl.NO_ERROR) { onUnavailable(); return; }
        drawn = true;
        callbacks.onReady();
      });
    } else {
      // The end of the animation frame submits both draws and their fence.
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    }
    const minute = Math.round(hours * 60) % 1440;
    const label = String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
    if (canvas.getAttribute('aria-valuetext') !== label) {
      canvas.setAttribute('aria-valuenow', String(minute / 60));
      canvas.setAttribute('aria-valuetext', label);
    }
    if (animate && revealed || playing) {
      if (pending || speed) schedule();
      else scheduleIdle(frameInterval());
    }
  }

  canvas.onpointerdown = event => {
    if (event.button !== 0 || drag || paused) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp, active: false };
    speed = 0;
    canvas.setPointerCapture(event.pointerId);
  };
  canvas.onpointermove = event => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    if (!drag.active) {
      const dy = event.clientY - drag.y;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return;
      if (Math.abs(dx) < Math.abs(dy)) { drag = null; return; }
      drag.active = true;
    }
    const delta = -dx * 155 * 2.8 / (15 * canvas.clientHeight);
    const ms = Math.max(4, event.timeStamp - drag.time);
    if (animate) speed += (Math.max(-32, Math.min(32, delta * 1000 / ms)) - speed) * (1 - Math.exp(-ms / 42));
    pending += delta;
    drag.x = event.clientX;
    drag.time = event.timeStamp;
    schedule();
  };
  // Pointer capture keeps events on the canvas, but it doesn't stop Safari
  // claiming a later, more vertical move for native scrolling. Once turning,
  // cancel only the one-finger pan. A vertical start and pinch stay native.
  canvas.addEventListener('touchmove', event => {
    if (drag?.active && event.touches.length === 1 && event.cancelable) event.preventDefault();
  }, { passive: false, signal: request.signal });
  canvas.addEventListener('touchstart', event => {
    if (event.touches.length < 2) return;
    drag = null;
    pending = speed = 0;
  }, { passive: true, signal: request.signal });
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = event => {
    if (!drag || event.pointerId !== drag.id) return;
    if (event.type !== 'pointerup' || event.timeStamp - drag.time > 85) speed = 0;
    drag = null;
  };
  canvas.onkeydown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') pending -= 1;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') pending += 1;
    else if (event.key === 'Home') pending = -hours;
    else if (event.key === 'End') pending = 23 + 59 / 60 - hours;
    else return;
    event.preventDefault();
    speed = 0;
    schedule();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  function mount() {
    if (!gl || gl.isContextLost() || request.signal.aborted) return;
    try {
      // Start the full program during transfer without waiting on the linker.
      if (!program) {
        program = link(gl, '#define MOVING\n');
        gl.flush();
      }
      if (!mesh) return;
      resize();
      scene = prepare(gl, program, mesh);
      // Submit immediately while visible so the GPU can work through the
      // next layout. The first draw fence still controls the reveal.
      if (!paused) paint(performance.now());
    } catch {
      request.abort();
      onUnavailable();
    }
  }
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    stop();
    drawn = revealed = false;
    program = undefined;
    scene = undefined;
    callbacks.onLost();
  }, { signal: request.signal });
  canvas.addEventListener('webglcontextrestored', mount, { signal: request.signal });
  void loadMobilePlanetMesh(request.signal).then(data => {
    mesh = data;
    mount();
  }).catch(() => { if (!request.signal.aborted) onUnavailable(); });
  mount();

  return {
    finishDenoise() {
      // The first draw matches the baked pose. Start the flight and water
      // clocks only once the visitor can see them.
      revealed = true;
      last = 0;
      schedule();
    },
    setTimeOfDay(next) {
      if (next.hours === hours && times.sunrise === next.times.sunrise && times.sunset === next.times.sunset) return;
      ({ hours, times } = next);
      schedule();
    },
    tune(value, angle) { zoom = value; angleOffset = angle - planetAngle(hours); schedule(); },
    setPaused(value) {
      paused = value;
      if (paused) stop();
      else schedule();
    },
    dispose() {
      stop();
      observer.disconnect();
      request.abort();
      notes.remove();
      canvas.remove();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
