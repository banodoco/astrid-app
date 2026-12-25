// Test the destination surface itself. Some browsers expose OffscreenCanvas
// but only support WebGL on the page. Three reuses this same WebGL2 context.
export async function loadStructure(canvas: HTMLCanvasElement | OffscreenCanvas) {
  if (!canvas.getContext('webgl2', { alpha: true, antialias: true })) return undefined;
  return (await import('./StructureViewScene')).renderStructure;
}
