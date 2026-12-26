export const ARRANGED_SECONDS = 26;
export const SCORE_SECONDS = 28;
export const MIDDLE_RETIME = { sourceSeconds: 9, speed: 0.6 } as const;
export const JOURNEY_DOWNBEATS = [7, 19, 27] as const;
export const MUSIC_URL = '/astrid/journey/light-study.mp3';
export const MUSIC_SHA256 = 'f0d8a7b61bd17804b4520c2fceaf86cd9d1e2d87703c15283a345eeec495e0b7';

// Absolute stereo peaks for each 100ms of the gapless 48kHz decode,
// normalised to 100. All views share the same 28-second envelope.
const peaks = [
  3, 6, 8, 12, 12, 11, 12, 10, 11, 10, 99, 55, 38, 31, 29, 30, 25, 23, 19, 20, 24, 18, 17, 15, 16, 15, 15, 15,
  14, 14, 81, 46, 42, 39, 31, 33, 25, 25, 18, 20, 16, 15, 15, 14, 16, 14, 15, 16, 13, 14, 95, 49, 31, 28, 24,
  23, 20, 18, 17, 15, 14, 12, 14, 12, 12, 14, 12, 15, 11, 11, 79, 56, 33, 32, 29, 27, 25, 20, 21, 18, 17, 18,
  14, 13, 12, 11, 12, 10, 11, 10, 99, 55, 38, 31, 29, 30, 25, 23, 19, 20, 23, 18, 16, 15, 16, 15, 15, 15, 14,
  14, 94, 45, 41, 36, 31, 33, 25, 25, 18, 20, 16, 16, 15, 13, 16, 13, 15, 17, 12, 14, 93, 49, 30, 27, 26, 23,
  21, 19, 17, 14, 15, 12, 14, 12, 13, 14, 12, 12, 12, 12, 80, 57, 34, 33, 29, 27, 25, 21, 21, 19, 17, 17, 14,
  14, 13, 11, 12, 12, 11, 11, 96, 53, 39, 32, 30, 30, 26, 23, 20, 20, 21, 18, 16, 15, 14, 14, 14, 14, 14, 13,
  87, 47, 42, 39, 32, 33, 25, 25, 19, 21, 15, 15, 16, 13, 16, 15, 14, 15, 12, 13, 74, 53, 40, 32, 32, 24, 24,
  21, 17, 18, 17, 14, 13, 12, 11, 11, 10, 11, 11, 11, 78, 57, 38, 35, 31, 31, 27, 23, 22, 19, 18, 18, 15, 14,
  13, 11, 13, 11, 11, 11, 100, 53, 42, 32, 31, 32, 28, 25, 21, 22, 22, 18, 18, 16, 17, 17, 14, 15, 15, 14, 94,
  47, 43, 37, 29, 25, 13, 11, 5, 3,
];

export function levelAt(index: number, bars: number) {
  return peaks[Math.floor((index * peaks.length) / bars)] / 100;
}

// A single path keeps the waveform out of React's per-bar reconciliation.
// The editor uses whole pixel heights on its pre-scaled strip.
interface WaveGeometry {
  count: number;
  x: number;
  y: number;
  spacing: number;
  amplitude: number;
  snap?: boolean;
}

export function waveformPath({ count, x, y, spacing, amplitude, snap }: WaveGeometry) {
  return Array.from({ length: count }, (_, i) => {
    const height = levelAt(i, count) * amplitude;
    const half = 1 + (snap ? Math.round(height) : height);
    return `M${x + i * spacing} ${y - half}v${2 * half}`;
  }).join('');
}

// Variations after the main edit. Each value drives both the snapshot and
// the visible annotations. The last mix restores the finished edit.
export const ambientMixes = [
  { volume: 0.4, fade: 1.5, dwell: 10500 },
  { volume: 0.6, fade: 1.5, dwell: 9300 },
  { volume: 0.75, fade: 1.5, dwell: 11200 },
  { volume: 0.75, fade: 0.75, dwell: 10200 },
  { volume: 0.75, fade: 2, dwell: 9600 },
  { volume: 0.6, fade: 1.5, dwell: 12100 },
] as const;

export function mixAt(step: number) {
  return ambientMixes[step - 7] ?? { volume: step < 4 ? 1 : 0.6, fade: 1.5 };
}
