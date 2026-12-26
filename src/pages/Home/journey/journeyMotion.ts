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

export interface Countdown {
  key: string | number;
  remaining: number;
}

// The edit and its history both stop when the reader pauses or hides the
// tab. Resume the same step from its remaining time, never from the start.
export function runCountdown(
  held: { current: Countdown | null },
  key: Countdown['key'],
  duration: number,
  finish: () => void,
) {
  const wait = held.current?.key === key ? held.current.remaining : duration;
  const end = performance.now() + wait;
  const timer = window.setTimeout(finish, wait);
  return () => {
    clearTimeout(timer);
    held.current = { key, remaining: Math.max(0, end - performance.now()) };
  };
}

// Leave the 520 ms drag or 800 ms crossfade visible before crediting
// the edit. The three downbeats have their own two-second sequence.
export function historyDelay(step: number) {
  if (step === 3) return 2000;
  if (step === 1 || step === 4 || step === 6) return 600;
  return 820;
}

export function nextStep(section: Chapter, step: number) {
  if (section === 2) return (step + 1) % 3;
  if (section === 3) return Math.min(7, step + 1);
  return step === dwell[4].length - 1 ? 7 : step + 1;
}

export function delayFor(section: Chapter, step: number) {
  return dwell[section][step];
}

// Adjacent stacked chapters share one stage. The title enters first,
// then the editor changes when the controls above it have cleared the
// stage. Leave the finale's trigger higher up the page.
export function entryLine(next: number, stacked: boolean) {
  if (!stacked) return 0.66;
  return next === 5 ? 0.68 : 0.04;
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
  // A retained page can have no layout boxes yet. All four anchors then
  // report the same position, even when the previous scroll was nonzero.
  // Wait for real geometry instead of promoting the hero to the finale.
  if (tops.length > 1 && tops[0] === tops[tops.length - 1]) return current;
  if (!tops.length || tops[0] <= 0 || y < heroOverflow + height * (current === 1 ? 0.1 : 0.04)) return 1;
  let section: Section = 2;
  for (const candidate of [3, 4, 5] as const) {
    const line = entryLine(candidate, phone) + (candidate <= current ? 0.06 : 0);
    if (tops[candidate - 2] > y + height * line) break;
    section = candidate;
  }
  return section;
}
