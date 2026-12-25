import { ambientMixes } from './journeyTiming';
import type { Chapter, Section } from './JourneyContext';

export const chapterIds = ['extend', 'generate', 'edit', 'vision'] as const;
export const lastStep = [0, 0, 2, 7, 6, 0];
export const poseDuration = 1360;
export const settleDelay = poseDuration + 200;
export const slideshowDelay = 1600;
export const exampleDelay = 6500;
const dwell = {
  2: [exampleDelay, exampleDelay, exampleDelay],
  3: [3600, 3200, 2700, 740, 740, 740, 740, 5100],
  4: [2100, 2000, 3000, 3500, 2200, 3400, 8300, ...ambientMixes.map((m) => m.dwell)],
};

export function nextStep(section: Chapter, step: number) {
  if (section === 2) return (step + 1) % 3;
  if (section === 3) return Math.min(7, step + 1);
  return step === dwell[4].length - 1 ? 7 : step + 1;
}

export function delayFor(section: Chapter, step: number) {
  return dwell[section][step];
}

// Keep the current chapter when the toolbar or a small reversal moves the
// trigger line by a few pixels. A flick resolves directly to its destination.
export function sectionAt(
  tops: number[],
  y: number,
  height: number,
  phone: boolean,
  current: Section,
  heroOverflow = 0,
): Section {
  if (!tops.length || tops[0] <= 0 || y < heroOverflow + height * (current === 1 ? 0.1 : 0.04)) return 1;
  let section: Section = 2;
  for (const candidate of [3, 4, 5] as const) {
    const line = candidate <= current ? (phone ? 0.83 : 0.72) : phone ? 0.78 : 0.66;
    if (tops[candidate - 2] > y + height * line) break;
    section = candidate;
  }
  return section;
}
