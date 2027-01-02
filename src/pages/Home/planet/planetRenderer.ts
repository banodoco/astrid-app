// The Living Planet embed renders its first WebGL frame on the page's main thread.
// On a software WebGL renderer that single frame starves the thread for tens of
// seconds (SwiftShader at 1440×900: three animation frames, then no timer for the
// next 30 s; held before its first frame, one 5 s stall). Such machines are served
// the compact scene on demand. No idle frames or full simulation are needed to
// preserve the local camera and let the visitor turn the planet.
const softwareRendererMarkers = [
  'swiftshader',
  'llvmpipe',
  'microsoft basic render driver',
  'software adapter',
] as const;

/** True when a WebGL RENDERER string names a known software rasterizer. */
export function isSoftwareRendererName(name: string | null | undefined): boolean {
  if (!name) return false;
  const value = name.toLowerCase();
  return softwareRendererMarkers.some(marker => value.includes(marker));
}

export function usesSoftwareRenderer(gl: WebGL2RenderingContext | WebGLRenderingContext) {
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  return isSoftwareRendererName(typeof renderer === 'string' ? renderer : null);
}

/**
 * Probe a throwaway WebGL context for its renderer string. False when WebGL is
 * unavailable or the renderer cannot be read, so an unreadable machine keeps the
 * live engine rather than losing it to a failed probe.
 */
export function detectSoftwareWebGLRenderer(): boolean {
  if (typeof document === 'undefined' || typeof WebGL2RenderingContext === 'undefined') return false;
  let gl: WebGL2RenderingContext | WebGLRenderingContext | null = null;
  try {
    const canvas = document.createElement('canvas');
    gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (!gl) return false;
    return usesSoftwareRenderer(gl);
  } catch {
    return false;
  } finally {
    // Release the probe's context so it never counts against the page's limit.
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

let cached: boolean | undefined;

/** {@link detectSoftwareWebGLRenderer}, memoized — the probe costs a WebGL context. */
export function hasSoftwareWebGLRenderer(): boolean {
  if (cached === undefined) cached = detectSoftwareWebGLRenderer();
  return cached;
}
