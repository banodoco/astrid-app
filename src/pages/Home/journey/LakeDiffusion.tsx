import { useEffect, useRef, type RefObject } from 'react';
import { updateJourneyText } from './updateJourneyText';

// Only the active thumbnail needs a preview. Its final pixels always come
// from the original full-resolution <img> underneath the dissolving grain.
export const DENOISE_STEPS = 30;

function ramp(t: number, from: number, to: number) {
  const x = Math.max(0, Math.min(1, (t - from) / (to - from)));
  return x * x * (3 - 2 * x);
}

export function createLakeSampler(canvas: HTMLCanvasElement, image: HTMLImageElement, seed: number, waterline: number) {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const frame = ctx.createImageData(width, height);

  // The same noise field survives successive steps. Coherent patches steer
  // the silhouettes, smaller ones define the tree line and the reflection.
  const expand = (w: number, h: number) => {
    if (w !== width) ctx.drawImage(canvas, 0, 0, w, h, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  };
  const noise = (w: number, h: number) => {
    const field = ctx.createImageData(w, h);
    for (let i = 0; i < field.data.length; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      field.data[i] = i % 4 === 3 ? 255 : seed >>> 24;
    }
    ctx.putImageData(field, 0, 0);
    return expand(w, h);
  };

  const detail = (w: number, h: number) => {
    ctx.drawImage(image, 0, 0, w, h);
    return expand(w, h);
  };

  const clouds = noise(15, 9);
  const texture = noise(54, 30);
  const grain = noise(width, height);
  const shapes = detail(18, 10);
  const ridges = detail(58, 33);
  const lake = detail(width, height);
  const shore = Math.round(height * waterline);

  return (t: number) => {
    // Shift through green samples only. Crossing into the alpha
    // channel would brighten the whole image every fourth frame.
    const shimmer = Math.floor(t * 24) * 157 * 4 + 1;
    const alpha = Math.round(ramp(t, 0, 0.13) * 255);
    const pixels = frame.data;
    let i = 0;
    for (let y = 0; y < height; y++) {
      // Resolve the ridge first, then its reflection out from the bank.
      // Mirror only the coarse noise. The ripple texture and all image
      // samples still belong to the actual water in this shot.
      const water = y >= shore;
      const reflected = water ? (2 * (shore - y) - 1) * width * 4 : 0;
      const delay = 0.24 * ramp(y, shore - 2, height - 1);
      const phase = Math.max(0, (t - delay) / (1 - delay));
      const contours = ramp(phase, 0.22, 0.64);
      const edges = ramp(phase, 0.51, 0.91);
      const drift = 1 - ramp(phase, 0.08, 0.69);
      const scatter = 1 - ramp(phase, 0.22, 0.92);
      const wind = Math.cos(8 * phase) * drift;
      const turn = Math.sin(8 * phase) * drift;
      for (let x = 0; x < width; x++, i += 4) {
        const patch = i + reflected;
        const a = clouds[patch] - 128;
        const b = clouds[patch + 1] - 128;
        // Let separate patches of the scene resolve at different times.
        // The large, shifting shadows settle before the fine grain does.
        const depth = clouds[patch + 2] - 128;
        const exposure = ramp(phase + depth * 0.001, 0.04, 0.46);
        const tint = (a * wind + b * turn) * 0.72;
        const dx = a * 0.1 * drift + b * 0.05 * wind + (texture[i] - 128) * 0.035 * scatter;
        const dy = b * 0.075 * drift - a * 0.035 * wind + (texture[i + 1] - 128) * 0.03 * scatter;
        const sx = Math.max(0, Math.min(width - 1, Math.round(x + dx)));
        const sy = Math.max(0, Math.min(height - 1, Math.round(y + (water ? -dy : dy))));
        const sample = 4 * (sy * width + sx);
        const dust = (grain[i] - 128) * 0.32 + (grain[(i + shimmer) % grain.length] - 128) * 0.15;
        const light = (texture[i + 2] - 128) * 0.48 + dust;
        for (let c = 0; c < 3; c++) {
          const index = sample + c;
          const base = shapes[index] + (ridges[index] - shapes[index]) * contours;
          const color = base + (lake[index] - base) * edges;
          const seedColor = 142 + (clouds[i + c] - 128) * 0.35 + (c === 1 ? -14 : 5);
          pixels[i + c] = seedColor + (color - seedColor) * exposure + tint + light * scatter;
        }
        pixels[i + 3] = alpha;
      }
    }
    ctx.putImageData(frame, 0, 0);
  };
}

type Props = {
  seed: number;
  waterline: number;
  paused: boolean;
  iteration: RefObject<HTMLElement>;
};

export function LakeDiffusion({ seed, waterline, paused, iteration }: Props) {
  const preview = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = preview.current;
    const mask = canvas?.parentElement;
    const image = mask?.parentElement?.querySelector('img');
    const clock = mask
      ?.getAnimations?.()
      .find((move) => 'animationName' in move && move.animationName === 'j-denoise');
    if (!canvas || !image || !clock?.effect || paused) return;
    const effect = clock.effect;
    let draw: ReturnType<typeof createLakeSampler>;
    let frame = 0;
    let last = -1;
    // At 94% the grain has cleared and the original is fully visible.
    // Sample the reveal once per preview frame, including after a pause.
    // Updating just the digits keeps the editor off this clock.
    const paint = () => {
      const t = effect.getComputedTiming().progress;
      if (t == null) return;
      const progress = Math.min(1, t / 0.94);
      const step = Math.floor(progress * DENOISE_STEPS);
      if (step !== last) {
        last = step;
        if (iteration.current) updateJourneyText(iteration.current, String(step).padStart(2, '0'));
        if (step === DENOISE_STEPS) return;
        if (step && image.naturalWidth && !canvas.hidden) {
          try {
            draw ??= createLakeSampler(canvas, image, seed, waterline);
            draw?.(step / DENOISE_STEPS);
          } catch {
            // A blocked canvas read leaves the CSS grain and inline poster.
            canvas.hidden = true;
          }
        }
      }
      frame = requestAnimationFrame(paint);
    };
    paint();
    return () => cancelAnimationFrame(frame);
  }, [seed, waterline, paused, iteration]);
  return <canvas aria-hidden="true" ref={preview} width={160} height={90} />;
}
