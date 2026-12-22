import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectSoftwareWebGLRenderer, isSoftwareRendererName } from './planetRenderer';

const softwareNames = [
  'SwiftShader',
  'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
  'llvmpipe (LLVM 15.0.7, 256 bits)',
  'Microsoft Basic Render Driver',
  'Software Adapter',
];

const hardwareNames = [
  'Apple M2',
  'ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Direct3D11 vs_5_0 ps_5_0, D3D11)',
  'Mesa Intel(R) UHD Graphics 630 (CFL GT2)',
];

describe('isSoftwareRendererName', () => {
  it.each(softwareNames)('flags the software renderer %s', name => {
    expect(isSoftwareRendererName(name)).toBe(true);
  });

  it.each(hardwareNames)('keeps the hardware renderer %s on the live engine', name => {
    expect(isSoftwareRendererName(name)).toBe(false);
  });

  it('treats an unreadable renderer as hardware', () => {
    expect(isSoftwareRendererName(null)).toBe(false);
    expect(isSoftwareRendererName(undefined)).toBe(false);
    expect(isSoftwareRendererName('')).toBe(false);
  });
});

describe('detectSoftwareWebGLRenderer', () => {
  function stubRenderer(unmaskedRenderer: string) {
    vi.stubGlobal('WebGL2RenderingContext', class WebGL2RenderingContext {});
    const loseContext = vi.fn();
    const gl = {
      RENDERER: 0x1f01,
      getExtension: (name: string) => {
        if (name === 'WEBGL_debug_renderer_info') return { UNMASKED_RENDERER_WEBGL: 0x9246 };
        if (name === 'WEBGL_lose_context') return { loseContext };
        return null;
      },
      getParameter: () => unmaskedRenderer,
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation((() => gl) as unknown as typeof HTMLCanvasElement.prototype.getContext);
    return loseContext;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('detects a software renderer through WEBGL_debug_renderer_info and releases the probe context', () => {
    const loseContext = stubRenderer('SwiftShader');
    expect(detectSoftwareWebGLRenderer()).toBe(true);
    expect(loseContext).toHaveBeenCalledTimes(1);
  });

  it('keeps a hardware renderer on the live engine', () => {
    stubRenderer('ANGLE (NVIDIA GeForce RTX 3080)');
    expect(detectSoftwareWebGLRenderer()).toBe(false);
  });

  it('keeps the live engine when WebGL is unavailable', () => {
    vi.stubGlobal('WebGL2RenderingContext', undefined);
    expect(detectSoftwareWebGLRenderer()).toBe(false);
  });
});
