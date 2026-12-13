/**
 * Explicit bt709 limited-range YUV -> RGB conversion for the preview paint path.
 *
 * The browser's own video decode (Chrome/libyuv) expands limited-range YUV differently
 * from ffmpeg/swscale, which the Agent export is decoded with. These are swscale's
 * fixed-point coefficients for an unscaled yuv420p -> rgb24 conversion of a bt709
 * limited-range source (integer arithmetic, shifts round toward negative infinity):
 *
 *   luma = ((Y - 16) * 9539) >> 13
 *   R = luma + ((Cr - 128) * 14686 >> 13)
 *   G = luma + ((Cb - 128) * -1747 >> 13) + ((Cr - 128) * -4366 >> 13)
 *   B = luma + ((Cb - 128) * 17305 >> 13)
 *
 * with each channel clamped to 0..255 only at the end, and 4:2:0 chroma replicated
 * to the 2x2 luma block (chroma sample x, y serves luma pixels 2x, 2x+1, 2y, 2y+1).
 * `255 / 219` and the bt709 matrix (Kr 0.2126, Kb 0.0722) scaled by `255 / 224` are
 * the float reference these coefficients quantise.
 */
export const BT709_LIMITED_RANGE_FIXED_POINT = {
  shift: 13,
  luma: 9539,
  vToR: 14686,
  uToG: -1747,
  vToG: -4366,
  uToB: 17305,
} as const;

export const BT709_FLOAT_REFERENCE = {
  kr: 0.2126,
  kb: 0.0722,
  lumaRange: 219,
  chromaRange: 224,
} as const;

/** Unrounded bt709 limited-range reference, before clamping to 0..255. */
export const bt709LimitedRangeFloatReference = (y: number, cb: number, cr: number): readonly [number, number, number] => {
  const { kr, kb, lumaRange, chromaRange } = BT709_FLOAT_REFERENCE;
  const kg = 1 - kr - kb;
  const luma = ((y - 16) * 255) / lumaRange;
  const b = ((cb - 128) * 255) / chromaRange;
  const r = ((cr - 128) * 255) / chromaRange;
  return [
    luma + (2 * (1 - kr)) * r,
    luma - (2 * (1 - kb) * kb) / kg * b - (2 * (1 - kr) * kr) / kg * r,
    luma + (2 * (1 - kb)) * b,
  ];
};

const table = (value: (sample: number) => number) => Int32Array.from({ length: 256 }, (_, index) => value(index));
const LUMA = table((y) => ((y - 16) * BT709_LIMITED_RANGE_FIXED_POINT.luma) >> BT709_LIMITED_RANGE_FIXED_POINT.shift);
const V_TO_R = table((v) => ((v - 128) * BT709_LIMITED_RANGE_FIXED_POINT.vToR) >> BT709_LIMITED_RANGE_FIXED_POINT.shift);
const U_TO_G = table((u) => ((u - 128) * BT709_LIMITED_RANGE_FIXED_POINT.uToG) >> BT709_LIMITED_RANGE_FIXED_POINT.shift);
const V_TO_G = table((v) => ((v - 128) * BT709_LIMITED_RANGE_FIXED_POINT.vToG) >> BT709_LIMITED_RANGE_FIXED_POINT.shift);
const U_TO_B = table((u) => ((u - 128) * BT709_LIMITED_RANGE_FIXED_POINT.uToB) >> BT709_LIMITED_RANGE_FIXED_POINT.shift);

/** The converted RGB of one 8-bit YCbCr sample, matching swscale's decode. */
export const bt709LimitedRangeRgb = (y: number, cb: number, cr: number): readonly [number, number, number] => {
  const luma = LUMA[y];
  return [
    Math.min(255, Math.max(0, luma + V_TO_R[cr])),
    Math.min(255, Math.max(0, luma + U_TO_G[cb] + V_TO_G[cr])),
    Math.min(255, Math.max(0, luma + U_TO_B[cb])),
  ];
};

export type PixelRect = { left: number; top: number; width: number; height: number };

/** Planar 8-bit 4:2:0 (I420) planes as copied out of a decoded video frame. */
export type I420Planes = {
  data: Uint8Array;
  yOffset: number;
  uOffset: number;
  vOffset: number;
  yStride: number;
  cStride: number;
  codedWidth: number;
  codedHeight: number;
};

/**
 * The planes and the rectangle that `VideoSample.copyTo` writes with its default
 * options: only the visible area, packed from the origin of each plane, so its
 * luma plane is the visible size and nothing of the sample's `visibleRect`
 * `left`/`top` applies a second time.
 */
type PlanePosition = { offset: number; stride: number };

export const copiedI420Planes = (
  data: ArrayBuffer,
  [y, u, v]: readonly [PlanePosition, PlanePosition, PlanePosition],
  visible: { width: number; height: number },
): { planes: I420Planes; rect: PixelRect } => ({
  planes: {
    data: new Uint8Array(data),
    yOffset: y.offset,
    uOffset: u.offset,
    vOffset: v.offset,
    yStride: y.stride,
    cStride: u.stride,
    codedWidth: visible.width,
    codedHeight: visible.height,
  },
  rect: { left: 0, top: 0, width: visible.width, height: visible.height },
});

/**
 * Converts `rect` (in coded pixels, top-left origin) of an I420 frame into opaque
 * RGBA, one row at a time with no resampling.
 */
export const bt709LimitedRangeI420ToRgba = (planes: I420Planes, rect: PixelRect, out: Uint8ClampedArray): void => {
  const { data, yOffset, uOffset, vOffset, yStride, cStride } = planes;
  for (let row = 0; row < rect.height; row++) {
    const py = rect.top + row;
    const chromaRow = (py >> 1) * cStride;
    const lumaRow = py * yStride + rect.left;
    let target = (row * rect.width) * 4;
    for (let column = 0; column < rect.width; column++) {
      const px = rect.left + column;
      const chroma = chromaRow + (px >> 1);
      const luma = LUMA[data[yOffset + lumaRow + column]];
      const cb = data[uOffset + chroma];
      const cr = data[vOffset + chroma];
      out[target] = luma + V_TO_R[cr];
      out[target + 1] = luma + U_TO_G[cb] + V_TO_G[cr];
      out[target + 2] = luma + U_TO_B[cb];
      out[target + 3] = 255;
      target += 4;
    }
  }
};

/** Opaque RGBA for `rect`, allocated by the caller. */
export const rgbaSize = (rect: PixelRect): number => rect.width * rect.height * 4;

/** GLSL ES 3.00 twin of `bt709LimitedRangeI420ToRgba`, generated from the same constants. */
export const BT709_LIMITED_RANGE_FRAGMENT_SHADER = `#version 300 es
precision highp int;
precision highp float;
// Unsigned samplers have no default precision in GLSL ES 3.00; without this the shader does not compile.
precision highp usampler2D;
uniform usampler2D u_y;
uniform usampler2D u_u;
uniform usampler2D u_v;
uniform ivec2 u_rectOrigin;
uniform ivec2 u_codedSize;
out vec4 outColor;
void main() {
  ivec2 pixel = ivec2(gl_FragCoord.xy) + u_rectOrigin;
  ivec2 chromaPixel = pixel >> 1;
  int luma = ((int(texelFetch(u_y, ivec2(pixel.x, u_codedSize.y - 1 - pixel.y), 0).r) - 16) * ${BT709_LIMITED_RANGE_FIXED_POINT.luma}) >> ${BT709_LIMITED_RANGE_FIXED_POINT.shift};
  // The chroma row of a luma row is found in the frame's own (top-down) coordinates, so the flip is applied before halving.
  int chromaRow = (u_codedSize.y - 1 - pixel.y) >> 1;
  int cb = int(texelFetch(u_u, ivec2(chromaPixel.x, chromaRow), 0).r) - 128;
  int cr = int(texelFetch(u_v, ivec2(chromaPixel.x, chromaRow), 0).r) - 128;
  int r = luma + ((cr * ${BT709_LIMITED_RANGE_FIXED_POINT.vToR}) >> ${BT709_LIMITED_RANGE_FIXED_POINT.shift});
  int g = luma + ((cb * ${BT709_LIMITED_RANGE_FIXED_POINT.uToG}) >> ${BT709_LIMITED_RANGE_FIXED_POINT.shift}) + ((cr * ${BT709_LIMITED_RANGE_FIXED_POINT.vToG}) >> ${BT709_LIMITED_RANGE_FIXED_POINT.shift});
  int b = luma + ((cb * ${BT709_LIMITED_RANGE_FIXED_POINT.uToB}) >> ${BT709_LIMITED_RANGE_FIXED_POINT.shift});
  outColor = vec4(vec3(clamp(ivec3(r, g, b), 0, 255)) / 255.0, 1.0);
}`;

const VERTEX_SHADER = `#version 300 es
void main() {
  vec2 corner = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(corner * 2.0 - 1.0, 0.0, 1.0);
}`;

type GlState = {
  gl: WebGL2RenderingContext;
  canvas: HTMLCanvasElement;
  planes: [WebGLTexture, WebGLTexture, WebGLTexture];
  // One record per texture: the U and V planes have the same size but separate storage.
  planeSizes: [[number, number], [number, number], [number, number]];
  outputSize: [number, number];
  rectOrigin: WebGLUniformLocation;
  codedSize: WebGLUniformLocation;
};

let glState: GlState | null | undefined;

const compile = (gl: WebGL2RenderingContext, type: number, source: string): WebGLShader => {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('WebGL shader allocation failed');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(String(gl.getShaderInfoLog(shader)));
  return shader;
};

const upload = (
  gl: WebGL2RenderingContext,
  texture: WebGLTexture,
  unit: number,
  size: [number, number],
  width: number,
  height: number,
  data: Uint8Array,
): void => {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  if (size[0] !== width || size[1] !== height) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, width, height, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, null);
    size[0] = width;
    size[1] = height;
  }
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RED_INTEGER, gl.UNSIGNED_BYTE, data);
};

/** Draws `rect` of `planes` into the context's default framebuffer. */
const drawRect = (state: GlState, planes: I420Planes, rect: PixelRect): void => {
  const { gl, canvas } = state;
  // The chroma planes of a 4:2:0 frame hold one row per two luma rows, rounded up.
  const chromaHeight = (planes.codedHeight + 1) >> 1;
  upload(gl, state.planes[0], 0, state.planeSizes[0], planes.yStride, planes.codedHeight,
    planes.data.subarray(planes.yOffset, planes.yOffset + planes.yStride * planes.codedHeight));
  for (const [index, offset] of [planes.uOffset, planes.vOffset].entries()) {
    const unit = index + 1;
    upload(gl, state.planes[unit], unit, state.planeSizes[unit], planes.cStride, chromaHeight,
      planes.data.subarray(offset, offset + planes.cStride * chromaHeight));
  }
  if (state.outputSize[0] !== rect.width || state.outputSize[1] !== rect.height) {
    canvas.width = rect.width;
    canvas.height = rect.height;
    gl.viewport(0, 0, rect.width, rect.height);
    state.outputSize = [rect.width, rect.height];
  }
  gl.uniform2i(state.rectOrigin, rect.left, rect.top);
  gl.uniform2i(state.codedSize, planes.codedWidth, planes.codedHeight);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
};

const createGlState = (): GlState | null => {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true });
  if (!gl || gl.isContextLost()) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, BT709_LIMITED_RANGE_FRAGMENT_SHADER));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const planes = [0, 1, 2].map((unit) => {
    const texture = gl.createTexture();
    if (!texture) throw new Error('WebGL texture allocation failed');
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(program, ['u_y', 'u_u', 'u_v'][unit]), unit);
    return texture;
  }) as [WebGLTexture, WebGLTexture, WebGLTexture];
  const rectOrigin = gl.getUniformLocation(program, 'u_rectOrigin');
  const codedSize = gl.getUniformLocation(program, 'u_codedSize');
  if (!rectOrigin || !codedSize) return null;
  // The App creates many WebGL contexts and Chrome drops the oldest of them; a dropped one must not be used.
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    glState = null;
  });
  const state: GlState = {
    gl,
    canvas,
    planes,
    planeSizes: [[0, 0], [0, 0], [0, 0]],
    outputSize: [0, 0],
    rectOrigin,
    codedSize,
  };
  return glSelfCheck(state) ? state : null;
};

/** Renders a small frame through the GPU and requires it to equal the CPU reference. */
const glSelfCheck = (state: GlState): boolean => {
  // An 8x5 frame: an odd height, so the chroma planes' three rows are rounded up and each one serves
  // two luma rows, which exercises the chroma siting in both directions. The values cover clamping.
  const data = new Uint8Array([
    0, 16, 235, 255, 128, 128, 81, 240,
    255, 81, 128, 16, 240, 0, 16, 128,
    16, 128, 81, 240, 240, 16, 128, 81,
    81, 240, 240, 16, 128, 81, 200, 100,
    50, 150, 20, 250, 16, 128, 81, 240,
    16, 128, 81, 240, 240, 16, 128, 81, 0, 255, 60, 170,
    240, 16, 128, 81, 200, 100, 50, 150, 90, 20, 250, 60,
  ]);
  const planes: I420Planes = { data, yOffset: 0, uOffset: 40, vOffset: 52, yStride: 8, cStride: 4, codedWidth: 8, codedHeight: 5 };
  const rect = { left: 0, top: 0, width: 8, height: 5 };
  const expected = new Uint8ClampedArray(rgbaSize(rect));
  bt709LimitedRangeI420ToRgba(planes, rect, expected);
  try {
    drawRect(state, planes, rect);
    const actual = new Uint8ClampedArray(rgbaSize(rect));
    state.gl.readPixels(0, 0, rect.width, rect.height, state.gl.RGBA, state.gl.UNSIGNED_BYTE, actual);
    for (let row = 0; row < rect.height; row++) {
      for (let index = 0; index < rect.width * 4; index++) {
        // The framebuffer's origin is bottom-left; the reference's is top-left.
        const gpu = actual[((rect.height - 1 - row) * rect.width) * 4 + index];
        if (gpu !== expected[(row * rect.width) * 4 + index]) return false;
      }
    }
  } catch {
    return false;
  }
  state.outputSize = [0, 0];
  return true;
};

/**
 * The page's WebGL state. WebGL is tried once: when it is unavailable, fails its self-check or
 * loses its context, the CPU path is used for the rest of the page.
 */
const getGlState = (): GlState | null => {
  if (glState === undefined) {
    try {
      glState = createGlState();
    } catch {
      glState = null;
    }
  }
  // The loss event may not have been dispatched yet.
  if (glState && glState.gl.isContextLost()) glState = null;
  return glState;
};

/**
 * Converts `rect` of an I420 frame on the GPU into `target`, a caller-owned
 * canvas that is resized to `rect`'s size. Returns null when WebGL2 is
 * unavailable, fails or loses its context, in which case the CPU path is used.
 */
export const bt709LimitedRangeI420ToCanvasGl = (
  planes: I420Planes,
  rect: PixelRect,
  target: HTMLCanvasElement,
): HTMLCanvasElement | null => {
  const state = getGlState();
  if (!state) return null;
  try {
    drawRect(state, planes, rect);
    // A lost context draws nothing without failing, before or after the loss event is dispatched.
    if (state.gl.isContextLost()) throw new Error('WebGL context lost');
    if (target.width !== rect.width || target.height !== rect.height) {
      target.width = rect.width;
      target.height = rect.height;
    }
    const context = target.getContext('2d');
    if (!context) return null;
    context.drawImage(state.canvas, 0, 0);
    // The conversion writes an opaque frame, so a transparent corner means nothing reached the canvas.
    if (context.getImageData(0, 0, 1, 1).data[3] !== 255) throw new Error('WebGL drew nothing');
    return target;
  } catch {
    glState = null;
    return null;
  }
};
