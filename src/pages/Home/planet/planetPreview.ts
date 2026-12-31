import type { PublicAstridSkySceneSnapshot } from '../publicAstridSkySession';
import { colors, density, surface } from './mobilePlanetPreview';
import { planetAngle, planetCamera, planetFocalLength } from './planetTime';

// The embed starts its shader on this same 9:8 grid, noise seed and amplitude.
export const handoffCols = 104;
export const gridRows = (cols: number) => Math.round(cols * 8 / 9);
const radians = Math.PI / 180;
const lift = Math.sin(planetCamera.elevation), level = Math.cos(planetCamera.elevation);
let samples: string;

/** Reproject the baked surface with the live camera. No image decode, WebGL,
 * or rounding to a time slot is needed to show the first frame of Vision. */
export function projectPlanet(image: ImageData, hour: number, compact: boolean) {
  samples ??= atob(surface);
  const { width, height, data } = image;
  const depth = new Float32Array(width * height).fill(Infinity);
  const yaw = planetAngle(hour) * radians;
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  // Only the compact engine starts airborne subjects on a fixed bearing.
  const airSin = compact ? Math.sin(planetAngle(16) * radians) : sin;
  const airCos = compact ? Math.cos(planetAngle(16) * radians) : cos;
  const focal = height / 2 * planetFocalLength(planetCamera.zoom);
  for (let i = 0; i < samples.length; i += 4) {
    const sx = samples.charCodeAt(i), sy = samples.charCodeAt(i + 1);
    const x = ((sx & 127) - 64) / density;
    const y = ((sy & 127) - 64) / density - planetCamera.center - (compact && sy >= 128 ? planetCamera.houseDrop : 0);
    const z = (samples.charCodeAt(i + 2) - 64) / density;
    const c = sx >= 128 ? airCos : cos, s = sx >= 128 ? airSin : sin;
    const along = x * s + z * c;
    const d = planetCamera.distance - y * lift - along * level;
    const scale = focal / d;
    const u = (width - 1) / 2 + scale * (x * c - z * s);
    const v = (height - 1) / 2 - scale * (y * level - along * lift);
    // Cover a texel's projected footprint. Resolve overlaps by depth, so
    // cottages on the far shore never show through the nearer hillside.
    const radius = Math.max(.56, .76 * scale / density);
    const color = colors[samples.charCodeAt(i + 3)];
    for (let row = Math.max(0, Math.ceil(v - radius)); row <= v + radius && row < height; row++) {
      for (let col = Math.max(0, Math.ceil(u - radius)); col <= u + radius && col < width; col++) {
        const cell = row * width + col;
        if (d >= depth[cell]) continue;
        depth[cell] = d;
        data[cell * 4] = color >> 16;
        data[cell * 4 + 1] = (color >> 8) & 255;
        data[cell * 4 + 2] = color & 255;
        data[cell * 4 + 3] = 255;
      }
    }
  }
}

export function gradePoster({ data: pixels, width }: ImageData, { hours, darkness, times }: PublicAstridSkySceneSnapshot,
  noise: number, step: number, view?: PreviewView) {
  // The session supplies local solar times rather than fixed dawn/dusk weights.
  const horizon = (hour: number) => Math.max(0, 1 - Math.abs((hours - hour + 36) % 24 - 12) / 1.5);
  const dawn = horizon(times.sunrise);
  const dusk = horizon(times.sunset);
  const glow = Math.max(dawn, dusk);
  // The baked pigments use ambient light. The live embed has a warm key,
  // the phone a softer one. Both pick up a blue fill under the moon.
  const day = view ? 1 - darkness : 0;
  const compact = view === 'compact';
  const redGain = compact ? 1 - .11 * day + .12 * darkness : 1;
  const greenGain = 1 - .13 * day + (compact ? .12 * darkness : 0);
  const blueGain = 1 - (compact ? .05 : .12) * day;
  const moonlight = view ? darkness * (compact ? 12 : 16) : 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3];
    if (!alpha) continue;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    // Protect bright amber lights, not the entire red channel of the terrain.
    const ember = Math.max(0, Math.min(1, (r - 150) / 70, (r - b) / 90, (g - b) / 42));
    const shade = darkness * (1 - (view ? .66 : 1) * ember);
    const light = (r + 2 * g + b) / 1020;
    // Match renderer.js blockNoise exactly, including the top-left cell origin.
    const cell = i / 4;
    let hash = cell % width + 1024 * Math.floor(cell / width) + 1048576 * step;
    hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
    hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
    const rgb = alpha > .04 * 255 ? hash ^ (hash >>> 16) : 0;
    const amplitude = alpha > .04 * 255 ? noise : 0;
    const grain = amplitude * ((rgb & 255) / 255 - .5);
    const red = amplitude * (((rgb >> 8) & 255) / 255 - .5) * 22;
    const blue = amplitude * (((rgb >> 16) & 255) / 255 - .5) * 26;
    pixels[i] = r * redGain * (1 - .64 * shade) + 16 * darkness * ember + glow * (52 * light - 9) + grain * 42 + red;
    pixels[i + 1] = g * greenGain * (1 - .58 * shade) + 8 * darkness * ember + light * (6 * dusk - 6 * dawn) + grain * 42;
    pixels[i + 2] = b * blueGain * (1 - .42 * shade) + moonlight + glow * (18 - 50 * light) + grain * 42 + blue;
    pixels[i + 3] = alpha + grain * Math.min(alpha, 255 - alpha) * .7;
  }
}

// Advance in painted frames. Neither an iframe compiling shaders nor a slow
// first frame after a snapshot should consume the rest of the reveal.
export function previewProgress(progress: number, elapsed: number, ready: boolean) {
  return Math.min(1, progress + Math.max(0, Math.min(40, elapsed)) / (ready ? 320 : 960));
}

export type PreviewView = 'compact' | 'desktop' | 'still';
export const previewSteps = 18;

/** One projection per pose. Sample that same texture as the grid resolves,
 * so thin features don't jump between depth samples on successive frames. */
export function createPreview(view: PreviewView) {
  const film = document.createElement('canvas');
  film.width = handoffCols;
  film.height = gridRows(handoffCols);
  const source = film.getContext('2d', { willReadFrequently: true });
  let projectedHour: number | undefined;
  return (canvas: HTMLCanvasElement, sky: PublicAstridSkySceneSnapshot, step: number) => {
    const pen = canvas.getContext('2d', { willReadFrequently: true });
    if (!source || !pen) return false;
    // The permanent non-WebGL illustration is locked to the 16:00 camera.
    const hour = view === 'still' ? 16 : sky.hours;
    if (hour !== projectedHour) {
      const surface = source.createImageData(film.width, film.height);
      projectPlanet(surface, hour, view === 'compact');
      source.putImageData(surface, 0, 0);
      projectedHour = hour;
    }
    const progress = step / previewSteps;
    canvas.width = Math.round(44 + (handoffCols - 44) * progress);
    canvas.height = gridRows(canvas.width);
    pen.drawImage(film, 0, 0, canvas.width, canvas.height);
    const image = pen.getImageData(0, 0, canvas.width, canvas.height);
    gradePoster(image, sky, 1.8 - 1.32 * progress, 12 + step, view);
    pen.putImageData(image, 0, 0);
    return true;
  };
}
