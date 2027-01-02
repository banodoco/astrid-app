import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderStructure } from './StructureViewScene';
import { center, voyage } from './StructureViewWorld';

function camera(clips = ['a', 'b']) {
  const loads: (() => void)[] = [];
  vi.stubGlobal(
    'Image',
    class {
      width = 576;
      height = 324;
      decode() {
        return new Promise<void>((ready) => loads.push(ready));
      }
    },
  );
  let frame = 0;
  const schedule = vi.fn((_draw: FrameRequestCallback) => ++frame);
  const cancel = vi.fn();
  vi.stubGlobal('requestAnimationFrame', schedule);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const release = vi.fn();
  const gl = {
    NO_ERROR: 0,
    getError: vi.fn(() => 0),
    BLEND: 3042,
    DEPTH_TEST: 2929,
    createProgram: vi.fn(() => ({})),
    createShader: vi.fn(() => ({})),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    attachShader: vi.fn(),
    deleteShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    getProgramInfoLog: vi.fn(),
    useProgram: vi.fn(),
    getUniformLocation: vi.fn(),
    uniform1f: vi.fn(),
    uniform4f: vi.fn(),
    uniformMatrix4x2fv: vi.fn((_location: unknown, _transpose: boolean, values: Float32Array) => values.slice()),
    enable: vi.fn(),
    disable: vi.fn(),
    blendFuncSeparate: vi.fn(),
    createBuffer: vi.fn(() => ({})),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    pixelStorei: vi.fn(),
    createTexture: vi.fn(() => ({})),
    bindTexture: vi.fn(),
    texImage2D: vi.fn(),
    texParameteri: vi.fn(),
    generateMipmap: vi.fn(),
    clear: vi.fn(),
    drawElements: vi.fn(),
    viewport: vi.fn(),
    getExtension: vi.fn(() => ({ loseContext: release })),
    deleteProgram: vi.fn(),
    deleteBuffer: vi.fn(),
    deleteTexture: vi.fn(),
  };
  const canvas = { getContext: () => gl } as unknown as HTMLCanvasElement;
  const first = vi.fn();
  const fail = vi.fn();
  const scene = renderStructure(canvas, clips, first, fail);
  const load = async (i: number) => {
    loads[i]();
    await Promise.resolve();
    await Promise.resolve();
  };
  const draw = (t: number) => schedule.mock.calls.at(-1)![0](t);
  return { scene, gl, first, fail, schedule, cancel, release, load, draw };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the illustrated 3D camera', () => {
  it('only schedules frames when both the scene and all its textures are ready', async () => {
    const { scene, first, schedule, cancel, gl, draw, load } = camera();
    scene.play(true);
    await load(0);
    expect(schedule).not.toHaveBeenCalled();
    await load(1);
    expect(schedule).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
    draw(100);
    expect(first).toHaveBeenCalledOnce();
    expect(gl.drawElements).toHaveBeenCalled();
    expect(gl.enable).not.toHaveBeenCalledWith(gl.DEPTH_TEST);
    scene.play(false);
    expect(cancel).toHaveBeenLastCalledWith(schedule.mock.calls.length);
    scene.dispose();
  });

  it('stays dormant if the last image arrives while paused', async () => {
    const { scene, schedule, gl, cancel, load } = camera(['a']);
    scene.play(true);
    scene.play(false);
    await load(0);
    expect(schedule).not.toHaveBeenCalled();
    expect(gl.createProgram).not.toHaveBeenCalled();
    scene.play(true);
    expect(schedule).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
    scene.dispose();
    expect(cancel).toHaveBeenLastCalledWith(schedule.mock.calls.length);
  });

  it('uploads the geometry and all five shots once across frames, pauses and resizes', async () => {
    const { scene, first, gl, load, draw, release } = camera(['a', 'b', 'c', 'd', 'e']);
    scene.play(true);
    for (let i = 0; i < 5; i++) await load(i);
    draw(3100);
    const opening = voyage(0);
    const matrix = gl.uniformMatrix4x2fv.mock.results[0].value;
    expect(matrix[0]).toBeCloseTo(Math.cos(opening.yaw));
    expect(matrix[7]).toBeCloseTo(-center * Math.cos(opening.pitch));
    draw(3116);
    expect(gl.clear).toHaveBeenCalledOnce();
    draw(3134);
    expect(gl.clear).toHaveBeenCalledTimes(2);
    scene.play(false);
    scene.resize({ width: 259, height: 171, ratio: 2 });
    expect(gl.viewport).toHaveBeenLastCalledWith(0, 0, 518, 342);
    expect(gl.clear).toHaveBeenCalledTimes(3);
    scene.play(true);
    draw(3200);
    expect(gl.getError).toHaveBeenCalledOnce();
    expect(gl.bufferData).toHaveBeenCalledTimes(2);
    expect(gl.texImage2D).toHaveBeenCalledTimes(5);
    expect(first).toHaveBeenCalledOnce();
    scene.dispose();
    expect(release).toHaveBeenCalledOnce();
    expect(gl.deleteTexture).toHaveBeenCalledTimes(5);
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(2);
  });

  it('does not report a blank first frame when shader linking fails', async () => {
    const { scene, first, gl, load, draw, fail } = camera(['a']);
    gl.getProgramParameter.mockReturnValue(false);
    scene.play(true);
    await load(0);
    draw(300);
    expect(fail).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
    expect(gl.drawElements).not.toHaveBeenCalled();
    scene.dispose();
  });

  it('releases the partial model and keeps the still if a GPU upload fails', async () => {
    const { scene, first, gl, load, draw, fail, release } = camera(['a']);
    gl.getError.mockReturnValue(0x0505); // OUT_OF_MEMORY
    scene.play(true);
    await load(0);
    draw(300);
    expect(fail).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
    expect(gl.drawElements).not.toHaveBeenCalled();
    expect(gl.deleteTexture).toHaveBeenCalledOnce();
    expect(gl.deleteBuffer).toHaveBeenCalledTimes(2);
    scene.dispose();
    expect(release).toHaveBeenCalledOnce();
  });

  it('drops a late texture after disposal without starting the GPU', async () => {
    const { scene, gl, load, schedule, fail } = camera();
    scene.play(true);
    await load(0);
    scene.dispose();
    await load(1);
    expect(gl.createProgram).not.toHaveBeenCalled();
    expect(schedule).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
  });
});
