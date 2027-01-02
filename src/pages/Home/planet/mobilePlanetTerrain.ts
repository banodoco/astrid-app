import { planetCamera } from './planetTime';

// Store the terrain's lighting before the moving lamplight is applied. Use
// the same expression for the direct and cached passes, including at night.
export const lamps = `
vec4 lamps(vec3 lit, float strength, float x, float t) {
  float warm = strength * (.98+.035*sin(t*4.+x));
  lit += vec3(1.,.57,.14) * warm;
  return vec4(lit + vec3(.024,.014,.026),1.);
}`;

export const replayVertex = `
void main() {
  // One triangle covers the viewport without a diagonal seam.
  vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  gl_Position = vec4(p, 0., 1.);
}`;

export const replayFragment = `
precision highp float;
uniform highp sampler2D lighting;
uniform highp sampler2D worldX;
uniform highp sampler2D depth;
uniform float time;
out vec4 color;
${lamps}

void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy);
  gl_FragDepth = texelFetch(depth, pixel, 0).r;
  if (gl_FragDepth >= 1.) discard;
  vec4 surface = texelFetch(lighting, pixel, 0);
  color = lamps(surface.rgb, surface.a, texelFetch(worldX, pixel, 0).r, time);
}`;

// The bake's extrema across all yaws are checked in mobilePlanetMesh.test.
// Trim only the right and top. Changing the origin changes raster rounding.
// At the default zoom this saves 28% of the texture memory and replay area.
export function terrainSize(width: number, height: number, zoom: number) {
  const scale = zoom / planetCamera.zoom;
  return {
    right: Math.min(width, Math.ceil(width * (.5 + .4 * scale))),
    top: Math.min(height, Math.ceil(height * (.5 + .3 * scale))),
  };
}

// A single view, bounded by the same 900 × 800 cap as the canvas. The three
// textures stay on units 1–3. The studio monitor owns the default unit.
export function terrainTarget(gl: WebGL2RenderingContext, replay: WebGLProgram) {
  const target = gl.createFramebuffer();
  if (!target) return null;
  // Match the canvas depth precision. A different format can flip which
  // of two nearly coincident faces wins, even with identical projections.
  const bits = gl.getParameter(gl.DEPTH_BITS);
  const depth = bits === 16 ? gl.DEPTH_COMPONENT16 : bits === 32 ? gl.DEPTH_COMPONENT32F : gl.DEPTH_COMPONENT24;
  const depthType = bits === 16 ? gl.UNSIGNED_SHORT : bits === 32 ? gl.FLOAT : gl.UNSIGNED_INT;
  const textures = [
    { name: 'lighting', attachment: gl.COLOR_ATTACHMENT0, format: gl.RGBA32F, channels: gl.RGBA, type: gl.FLOAT },
    { name: 'worldX', attachment: gl.COLOR_ATTACHMENT1, format: gl.R32F, channels: gl.RED, type: gl.FLOAT },
    { name: 'depth', attachment: gl.DEPTH_ATTACHMENT, format: depth, channels: gl.DEPTH_COMPONENT, type: depthType },
  ];
  const handles: WebGLTexture[] = [];
  function release() {
    for (const texture of handles) gl.deleteTexture(texture);
    gl.deleteFramebuffer(target);
  }
  const time = gl.getUniformLocation(replay, 'time');
  gl.useProgram(replay);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  try {
    for (const [i, { name, attachment }] of textures.entries()) {
      const texture = gl.createTexture();
      if (!texture) { release(); return null; }
      handles.push(texture);
      gl.activeTexture(gl.TEXTURE0 + i + 1);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, texture, 0);
      gl.uniform1i(gl.getUniformLocation(replay, name), i + 1);
    }
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
  } finally {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  let width = 0, height = 0, pose = '';
  return (view: string, elapsed: number, zoom: number, draw: () => void) => {
    if (pose !== view) {
      const { right, top } = terrainSize(gl.canvas.width, gl.canvas.height, zoom);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      try {
        if (width !== right || height !== top) {
          for (const [i, { format, channels, type }] of textures.entries()) {
            gl.activeTexture(gl.TEXTURE0 + i + 1);
            gl.texImage2D(gl.TEXTURE_2D, 0, format, right, top, 0, channels, type, null);
          }
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE || gl.getError() !== gl.NO_ERROR) {
            release();
            return false;
          }
          width = right;
          height = top;
        }
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        draw();
        pose = view;
      } finally {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
    }
    gl.useProgram(replay);
    gl.uniform1f(time, elapsed);
    gl.viewport(0, 0, width, height);
    try { gl.drawArrays(gl.TRIANGLES, 0, 3); }
    finally { gl.viewport(0, 0, gl.canvas.width, gl.canvas.height); }
    return true;
  };
}
