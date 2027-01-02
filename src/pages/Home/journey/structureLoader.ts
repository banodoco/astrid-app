// Test the destination surface itself. Some browsers expose OffscreenCanvas
// but only support WebGL on the page. The renderer reuses this WebGL2 context.
export async function loadStructure(canvas: HTMLCanvasElement | OffscreenCanvas) {
  // All surfaces draw in illustration order, including translucent edges.
  // Keep antialiasing without allocating a multisampled depth buffer.
  if (!canvas.getContext('webgl2', { alpha: true, antialias: true, depth: false })) return undefined;
  return (await import('./StructureViewScene')).renderStructure;
}
