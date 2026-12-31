import { skyState } from '../publicAstridSkyRender';
import type { PlanetEngineAPI, PlanetCallbacks, PlanetTime } from './planetEngine';
import { planetAngle, planetCamera, planetFocalLength } from './planetTime';

// The full scene constructs ~19,000 objects on the main thread. This is the
// same geometry at phone resolution, with ambient shadow and lantern lighting
// baked by scripts/astrid-landing/bake-mobile-planet.mjs. One draw call, no
// iframe, float render targets, import map or in-browser mesh processing.
const meshUrl = new URL('./mobile-planet.bin', import.meta.url).href;
const vertexShader = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec2 groupAndSky;
layout(location=2) in vec4 pigment;
uniform vec3 camera;
uniform vec2 motion;
out vec3 world;
out vec3 base;
out vec2 light;
flat out float water;

vec2 turn(vec2 p, float a) {
  return mat2(cos(a), -sin(a), sin(a), cos(a)) * p;
}

void main() {
  vec3 p = position / 2048.;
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
  }
  water = group == 4. ? 1. : 0.;
  world = p;
  base = pigment.rgb;
  light = vec2(groupAndSky.y / 255., pigment.a);

  // Match the desktop camera at distance 24, elevation .285 and a 9:8 film.
  vec2 side = turn(p.xz, -camera.x);
  vec2 view = turn(vec2(p.y - ${planetCamera.center}, side.y), -camera.y);
  float depth = 24. - view.y;
  gl_Position = vec4(vec2(side.x * 8./9., view.x) * camera.z, (depth - 22.) * 1.25, depth);
}`;
const fragmentShader = `#version 300 es
precision highp float;
uniform vec4 sun;
uniform vec2 motion;
in vec3 world;
in vec3 base;
in vec2 light;
flat in float water;
out vec4 color;

void main() {
  vec3 normal = normalize(cross(dFdx(world), dFdy(world)));
  vec3 key = normalize(vec3(sun.x, sun.y, .46));
  float day = sun.z;
  float sky = smoothstep(.01,.65,light.x);
  float direct = max(0., dot(normal, key));
  float rim = max(0., dot(normal, normalize(vec3(-key.x,.6,-1.))));
  vec3 surface = base;
  if (water > .5) {
    float flow = 11.*world.y + 7.*motion.x + 2.5*sin(37.*(world.x+world.z));
    surface += vec3(.14,.20,.21) * (.5+.5*sin(flow));
  }
  vec3 ambient = mix(vec3(.48,.53,.76), vec3(.98,1.,1.02), day);
  vec3 beam = mix(vec3(.65,.72,1.),vec3(1.,.96,.81),day);
  beam = mix(beam,vec3(1.3,.81,.56),sun.w);
  vec3 lit = surface * (ambient * (.4+.37*sky+.06*normal.y) +
    beam * (direct*.55 + rim*.18) * (.22+.78*sky));
  float warm = light.y * (1.2-.5*day) * (.98+.035*sin(motion.x*4.+world.x));
  lit += vec3(1.,.57,.14) * warm;
  color = vec4(lit + vec3(.024,.014,.026),1.);
}`;

function prepare(gl: WebGL2RenderingContext, data: ArrayBuffer) {
  const count = new DataView(data).getUint32(0, true);
  const indexStart = 4 + count * 12;
  if (!count || count > 65535 || data.byteLength <= indexStart || (data.byteLength - indexStart) % 6) {
    throw new Error('Invalid mobile planet mesh');
  }
  const program = gl.createProgram();
  if (!program) throw new Error('Unable to allocate planet program');
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexShader], [gl.FRAGMENT_SHADER, fragmentShader]] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('Unable to allocate planet shader');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'Planet shader failed');
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(data, 4, count * 12), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 3, gl.SHORT, false, 12, 0);
  gl.vertexAttribPointer(1, 2, gl.UNSIGNED_BYTE, false, 12, 6);
  gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 12, 8);
  for (const attribute of [0, 1, 2]) gl.enableVertexAttribArray(attribute);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  const indices = new Uint16Array(data, indexStart);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.enable(gl.DEPTH_TEST);
  return {
    camera: gl.getUniformLocation(program, 'camera'),
    motion: gl.getUniformLocation(program, 'motion'),
    sun: gl.getUniformLocation(program, 'sun'),
    indices: indices.length,
  };
}

const wrap = (hours: number) => (hours % 24 + 24) % 24;
const radians = Math.PI / 180;

export function initMobilePlanet(
  parent: HTMLDivElement, callbacks: PlanetCallbacks, initial: PlanetTime,
  animate: boolean, onUnavailable: () => void,
): PlanetEngineAPI {
  const canvas = document.createElement('canvas');
  canvas.className = 'planet-mobile';
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'slider');
  canvas.setAttribute('aria-label', 'Turn the planet through the day');
  canvas.setAttribute('aria-valuemin', '0');
  canvas.setAttribute('aria-valuemax', '24');
  // WebKit can clear the composited backing store between idle frames and
  // after page scrolls. A single bounded, non-multisampled buffer also keeps
  // the last user-selected view visible when reduced motion stops the loop.
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL 2 unavailable');
  parent.append(canvas);
  const request = new AbortController();
  let fence: WebGLSync | null = null;
  let scene: ReturnType<typeof prepare> | undefined;
  let mesh: ArrayBuffer | undefined;
  let { hours, times } = initial;
  let zoom = planetCamera.zoom, angleOffset = 0;
  let frame = 0, last = 0, elapsed = 0;
  let paused = true, drawn = false, revealed = false;
  let drag: { id: number; x: number; y: number; time: number; active: boolean } | null = null;
  let pending = 0, speed = 0;
  // Place the house high in the opening sky at any local hour. Once the
  // visitor starts turning, it stays on its own independent flight path.
  const orbit = (planetAngle(hours) + 122) * radians;

  function schedule() {
    if (!frame && scene && !paused && !request.signal.aborted) frame = requestAnimationFrame(paint);
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame = speed = pending = last = 0;
    if (fence) gl?.deleteSync(fence);
    fence = null;
    drawn = false;
    drag = null;
  }
  let requestedWidth = 0;
  function resize() {
    requestedWidth = Math.min(900, Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 1.5)));
    if (requestedWidth && canvas.width !== requestedWidth) schedule();
  }
  function paint(now: number) {
    frame = 0;
    if (!scene || !gl || paused || gl.isContextLost()) return;
    const dt = last ? Math.min((now - last) / 1000, .16) : 0;
    // Leave headroom for page scrolling and the sky on high-refresh phones.
    if (animate && revealed && last && !pending && !speed && dt < .08) { schedule(); return; }
    // Keep at most one frame in flight. Otherwise a software GPU or a busy
    // WebKit compositor can strand page input while old frames stack up.
    if (fence) {
      if (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) { schedule(); return; }
      gl.deleteSync(fence);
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
    // Changing either canvas dimension clears its backing store. Wait for
    // the GPU fence and resize on the very draw that replaces those pixels.
    // The last frame stays visible during a rotation or toolbar change.
    if (requestedWidth && canvas.width !== requestedWidth) {
      canvas.width = requestedWidth;
      canvas.height = Math.round(requestedWidth * 8 / 9);
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform3f(scene.camera, yaw, planetCamera.elevation, planetFocalLength(zoom));
    gl.uniform2f(scene.motion, elapsed, orbit);
    gl.uniform4f(scene.sun, -west * (1 - night) - .65 * night, 1.1 - .6 * west ** 2, 1 - night, twilight);
    gl.drawElements(gl.TRIANGLES, scene.indices, gl.UNSIGNED_SHORT, 0);
    fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const minute = Math.round(hours * 60) % 1440;
    const label = String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
    if (canvas.getAttribute('aria-valuetext') !== label) {
      canvas.setAttribute('aria-valuenow', String(minute / 60));
      canvas.setAttribute('aria-valuetext', label);
    }
    if (!drawn) {
      if (gl.getError() !== gl.NO_ERROR) { onUnavailable(); return; }
      drawn = true;
      callbacks.onReady();
    }
    if (animate && revealed) schedule();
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
    if (!mesh || !gl || gl.isContextLost() || request.signal.aborted) return;
    try {
      resize();
      scene = prepare(gl, mesh);
      schedule();
    } catch { onUnavailable(); }
  }
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    stop();
    scene = undefined;
    callbacks.onLost();
  }, { signal: request.signal });
  canvas.addEventListener('webglcontextrestored', mount, { signal: request.signal });
  void fetch(meshUrl, { signal: request.signal }).then(async response => {
    if (!response.ok) throw new Error('Planet mesh unavailable');
    mesh = await response.arrayBuffer();
    mount();
  }).catch(() => { if (!request.signal.aborted) onUnavailable(); });

  return {
    finishDenoise() {
      // The first draw matches the baked pose. Start the flight and water
      // clocks only once the visitor can see them.
      revealed = true;
      last = 0;
      if (animate) schedule();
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
      canvas.remove();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
