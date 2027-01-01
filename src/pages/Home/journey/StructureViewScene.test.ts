import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderStructure } from './StructureViewScene';

const renderer = {
  setAnimationLoop: vi.fn(),
  setDrawingBufferSize: vi.fn(),
  render: vi.fn(),
  dispose: vi.fn(),
  forceContextLoss: vi.fn(),
};
const loads: ((image: { width: number; height: number }) => void)[] = [];

vi.mock('three', async (importOriginal) => {
  class Loader {
    load(_url: string, ready: (typeof loads)[number]) { loads.push(ready); }
    setOptions() { return this; }
  }
  return {
    ...await importOriginal<typeof import('three')>(),
    WebGLRenderer: class { constructor() { return renderer; } },
    ImageLoader: Loader,
    ImageBitmapLoader: Loader,
  };
});

afterEach(() => {
  vi.clearAllMocks();
  loads.length = 0;
});

describe('the illustrated 3D camera', () => {
  it('only schedules frames when both the scene and all its textures are ready', () => {
    const first = vi.fn();
    const scene = renderStructure({} as OffscreenCanvas, ['a', 'b'], first, vi.fn());
    const image = { width: 576, height: 324 };
    scene.play(true);
    loads[0](image);
    expect(renderer.setAnimationLoop).not.toHaveBeenCalled();
    loads[1](image);
    expect(renderer.setAnimationLoop).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
    const draw = renderer.setAnimationLoop.mock.calls[0][0];
    draw(100);
    expect(first).toHaveBeenCalledOnce();
    const world = renderer.render.mock.calls[0][0];
    world.traverse((node: { material?: { depthTest: boolean } }) => {
      if (node.material) expect(node.material.depthTest).toBe(false);
    });
    scene.play(false);
    expect(renderer.setAnimationLoop).toHaveBeenLastCalledWith(null);
    scene.dispose();
  });

  it('stays dormant if the last image arrives while paused', () => {
    const scene = renderStructure({} as OffscreenCanvas, ['a'], vi.fn(), vi.fn());
    scene.play(true);
    scene.play(false);
    loads[0]({ width: 576, height: 324 });
    expect(renderer.setAnimationLoop).not.toHaveBeenCalled();
    scene.play(true);
    expect(renderer.setAnimationLoop).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
    scene.dispose();
    expect(renderer.setAnimationLoop).toHaveBeenLastCalledWith(null);
  });
});
