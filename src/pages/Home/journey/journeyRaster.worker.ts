import { createPublicAstridSkyRasterCache, renderPublicAstridSky } from '../publicAstridSkyRender';
import {
  PUBLIC_ASTRID_SKY_LAYERS,
  publicAstridSkyLayerKey,
  type PublicAstridSkyLayer,
} from '../publicAstridSkyRenderer';
import type { RasterRequest, RasterResponse } from './journeyRaster';

const cache = createPublicAstridSkyRasterCache();
const previous = new Map<string, string>();
let quiet: RasterRequest['input']['quiet'];

// Reuse the same four layers across messages. For example, twinkling stars
// don't require the worker to recompute the disc or the clouds.
self.onmessage = ({ data }: MessageEvent<RasterRequest>) => {
  const { pixels, reuseQuiet } = data;
  const input = reuseQuiet ? { ...data.input, quiet } : data.input;
  if (!reuseQuiet && (quiet || input.quiet)) {
    quiet = input.quiet;
    previous.clear();
  }
  const size = input.columns * input.rows * 4;
  const changed: PublicAstridSkyLayer[] = [];
  PUBLIC_ASTRID_SKY_LAYERS.forEach((layer, i) => {
    const key = publicAstridSkyLayerKey(input, layer);
    if (previous.get(layer) === key) return;
    renderPublicAstridSky({ ...input, layer }, new Uint8ClampedArray(pixels, i * size, size), cache);
    previous.set(layer, key);
    changed.push(layer);
  });
  self.postMessage({ pixels, changed } satisfies RasterResponse, { transfer: [pixels] });
};
