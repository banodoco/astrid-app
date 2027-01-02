import { JOURNEY_DOWNBEATS } from './journeyTiming';
import {
  buoyAt,
  center,
  frames,
  height,
  lakeModel,
  voyage,
  width,
  type Face,
  type Point,
} from './StructureViewWorld';

type GL = WebGL2RenderingContext;
type Material = 'SOLID' | 'GRADIENT' | 'PHOTO';
export type StructureImage = HTMLImageElement | ImageBitmap;

// The panel has one orthographic camera and no lights. Its moving parts
// need only the two visible rows of the model-view matrix. Keep the same
// projection and sample positions on both worker and local canvases.
const vertex = `#version 300 es
layout(location = 0) in vec3 position;
layout(location = 1) in vec4 paint;
uniform mat4x2 view;
uniform float opacity;
uniform vec4 crop;
out vec4 ink;
out vec2 uv;
void main() {
  vec2 p = view * vec4(position, 1.);
  gl_Position = vec4(p * vec2(${2 / width}, ${2 / height}), 0., 1.);
  uv = paint.xy * crop.xy + crop.zw;
  ink = vec4(paint.rgb, paint.a * opacity);
}`;

// A flat face already has its final sRGB values. Only the sky, water,
// glass gradients and filtered pictures interpolate in linear light.
const fragment = (material: Material) => `#version 300 es
#define ${material}
precision highp float;
uniform sampler2D frame;
in vec4 ink;
in vec2 uv;
out vec4 pixel;
void main() {
  #ifdef SOLID
    pixel = ink;
  #else
    #ifdef PHOTO
      vec4 c = texture(frame, uv);
    #else
      vec4 c = ink;
    #endif
    pixel = vec4(mix(pow(c.rgb, vec3(0.41666)) * 1.055 - .055,
      c.rgb * 12.92, lessThanEqual(c.rgb, vec3(.0031308))), c.a);
  #endif
}`;

function color(hex: string, gradient: boolean) {
  function channel(byte: number) {
    const value = byte / 255;
    if (!gradient) return value;
    return value < 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }
  const rgb = parseInt(hex.slice(1, 7), 16);
  const alpha = hex.length > 7 ? parseInt(hex.slice(7), 16) / 255 : 1;
  return [channel(rgb >> 16), channel((rgb >> 8) & 255), channel(rgb & 255), alpha];
}

export function prepareStructure(gl: GL, images: StructureImage[], cleanup: (() => void)[]) {
  // Register each resource as it is created. A partial upload or failed
  // shader link can take the same exit as a completed scene.
  function keep<T>(resource: T | null, release: (resource: T) => void) {
    if (!resource) throw new Error('Unable to allocate the 3D panel');
    cleanup.push(() => release.call(gl, resource));
    return resource;
  }
  function link(material: Material) {
    const pipeline = keep(gl.createProgram(), gl.deleteProgram);
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment(material)],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('Unable to allocate the panel shader');
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(pipeline, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(pipeline);
    return pipeline;
  }
  function program(pipeline: WebGLProgram) {
    if (!gl.getProgramParameter(pipeline, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(pipeline) || 'The 3D panel could not start');
    }
    return {
      pipeline,
      view: gl.getUniformLocation(pipeline, 'view'),
      opacity: gl.getUniformLocation(pipeline, 'opacity'),
      crop: gl.getUniformLocation(pipeline, 'crop'),
    };
  }
  // Submit all three links before the first synchronous status check.
  const [photo, gradient, solid] = (['PHOTO', 'GRADIENT', 'SOLID'] as const).map(link).map(program);
  const vertices: number[] = [];
  const indices: number[] = [];
  type Batch = { first: number; count: number; shader: ReturnType<typeof program>; blend: boolean };

  // One static vertex/index pair for the entire model. The reflected
  // faces and the glass share planes. Preserve illustration order, batching
  // consecutive faces only when their material and blend mode agree.
  function mesh(faces: Face[]) {
    const batches: Batch[] = [];
    let batch: Batch | undefined;
    for (const { points, fill, bottom } of faces) {
      const shader = bottom ? gradient : solid;
      const top = color(fill, !!bottom);
      const base = bottom ? color(bottom, true) : top;
      const blend = top[3] < 1 || base[3] < 1;
      if (batch?.shader !== shader || batch.blend !== blend) {
        batch = { first: indices.length, count: 0, shader, blend };
        batches.push(batch);
      }
      batch.count += (points.length - 2) * 3;
      const start = vertices.length / 7;
      points.forEach((point, i) => {
        vertices.push(...point, ...(i > 1 ? base : top));
        if (i > 1) indices.push(start, start + i - 1, start + i);
      });
    }
    return batches;
  }

  const model = lakeModel();
  const landscape = mesh(model.landscape);
  const canoe = mesh(model.canoe);
  const paddle = mesh(model.paddle);
  const buoy = mesh(model.buoy);
  const glass = mesh(model.glass);
  const cursor = mesh(model.cursor);

  // WebGL ignores this flag for ImageBitmap. The worker flips on decode.
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  const shots = images.map((image, i) => {
    const { x, y, z, width, height } = frames[i];
    const position: Point = [x + width / 2, y - height / 2, z];
    const start = vertices.length / 7;
    const batch = { first: indices.length, count: 6, shader: photo, blend: true };
    for (const v of [1, 0]) {
      for (const u of [0, 1]) vertices.push(width * (u - 0.5), height * (v - 0.5), 0, u, v, 0, 1);
    }
    indices.push(start, start + 2, start + 1, start + 2, start + 3, start + 1);
    // Match the still's xMidYMid slice without stretching a long hold.
    const aspect = width / height / (image.width / image.height);
    const u = Math.min(1, aspect),
      v = Math.min(1, 1 / aspect);
    const texture = keep(gl.createTexture(), gl.deleteTexture);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D);
    return { batches: [batch], position, texture, u, v };
  });
  gl.bindBuffer(gl.ARRAY_BUFFER, keep(gl.createBuffer(), gl.deleteBuffer));
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, keep(gl.createBuffer(), gl.deleteBuffer));
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  // Buffer and texture uploads can fail without throwing. Check once
  // before replacing the still, never during the animation loop.
  if (gl.getError() !== gl.NO_ERROR) throw new Error('The 3D panel could not upload');

  const anchors = JOURNEY_DOWNBEATS.map(buoyAt);
  const origin: Point = [0, 0, 0];
  const matrix = new Float32Array(8);
  return (elapsed: number) => {
    const pose = voyage(elapsed);
    const cy = Math.cos(pose.yaw),
      sy = Math.sin(pose.yaw);
    const cx = Math.cos(pose.pitch),
      sx = Math.sin(pose.pitch);
    // Rotate the camera about the centre of the lake. Only the paddle
    // turns in its own plane and only the passing buoys change size.
    function draw(batches: Batch[], [x, y, z]: Point = origin, scale = 1, rotate = 0, opacity = 1) {
      const c = Math.cos(rotate) * scale,
        s = Math.sin(rotate) * scale;
      matrix[0] = cy * c;
      matrix[1] = -sy * sx * c + cx * s;
      matrix[2] = -cy * s;
      matrix[3] = sy * sx * s + cx * c;
      matrix[4] = -sy * scale;
      matrix[5] = -cy * sx * scale;
      matrix[6] = cy * x - sy * z;
      matrix[7] = (y - center) * cx - (sy * x + cy * z) * sx;
      for (const { shader, first, count, blend } of batches) {
        if (blend || opacity < 1) gl.enable(gl.BLEND);
        else gl.disable(gl.BLEND);
        gl.useProgram(shader.pipeline);
        gl.uniform1f(shader.opacity, opacity);
        gl.uniformMatrix4x2fv(shader.view, false, matrix);
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 2 * first);
      }
    }
    gl.clear(gl.COLOR_BUFFER_BIT);
    draw(landscape);
    draw(canoe, pose.canoe, 1, 0, pose.opacity);
    draw(paddle, [pose.canoe[0] + 8, 14, pose.canoe[2] + 2], 1, pose.paddle, pose.opacity);
    anchors.forEach((point, i) => draw(buoy, point, pose.scales[i]));
    draw(glass);
    gl.useProgram(photo.pipeline);
    for (const shot of shots) {
      gl.bindTexture(gl.TEXTURE_2D, shot.texture);
      gl.uniform4f(photo.crop, shot.u, shot.v, (1 - shot.u) / 2, (1 - shot.v) / 2);
      draw(shot.batches, shot.position);
    }
    draw(cursor, pose.cursor);
  };
}
