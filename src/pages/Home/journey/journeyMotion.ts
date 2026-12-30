import { GENERATE, EDIT, EXTEND, type Chapter, type Section } from './JourneyContext';

const sectionIds = {
  1: 'home',
  [GENERATE]: 'generate',
  [EDIT]: 'edit',
  [EXTEND]: 'extend',
  5: 'vision',
} as const;
export const chapterIds = [sectionIds[2], sectionIds[3], sectionIds[4], sectionIds[5]] as const;
// Vision scrolls the last illustration offscreen, so the backdrop and
// the mounted editor keep the same pose and frame on either side.
export function sceneFor(section: Section) {
  return sectionIds[section === 5 ? 4 : section];
}
export const lastStep = { 1: 0, [GENERATE]: 7, [EDIT]: 6, [EXTEND]: 4, 5: 4 };
export const poseDuration = 1360;
export const settleDelay = poseDuration + 200;
export const slideshowDelay = 1600;
// The returning header clears and the composer becomes legible at 325ms.
// Keep typing through the landing. Shorter follow-ups still fit between
// the editor's existing actions.
export const openingDraft = {
  lead: 325,
  [GENERATE]: 2160,
  [EDIT]: 1930,
  [EXTEND]: 1800,
} as const;
export const layerTiming = {
  entry: 220,
  withdraw: 230,
  send: 800,
  connect: 920,
  load: 1560,
  reveal: 2170,
  receive: 4000,
  dwell: 5950,
} as const;
// The desktop wire starts just after Send. Shift its entire sequence by
// the extra time spent composing, leaving later tool switches untouched.
export const openingLayerLead = openingDraft.lead + openingDraft[EXTEND] - layerTiming.send;
// The Runtime sample is two separate operations. Leave enough time to
// follow the graph, then read the job it hands the finished image to.
export const runtimeTiming = { switchAt: 3800, receive: 5300, dwell: 8500 } as const;
// Milliseconds from the request on a phone. After Runtime the incoming
// card mounts one withdrawal later. Its local clock starts at that point.
export const pocketResultAt = [runtimeTiming.receive, 2590, 2470, 2410, 2380] as const;
export const exampleDelay: number = layerTiming.dwell;
// The CSS exposure clock and the reply must agree even after a pause.
// The first exposure develops as the gallery opens. The remaining four
// keep their full render time, and the reply follows the last one.
export const stillTiming = { exposure: 1890, crop: 2170 } as const;
export const stillsReady = 5 * stillTiming.exposure + 280;
const dwell = {
  // Print five pictures, then leave the full reply in view for two seconds.
  [GENERATE]: [stillsReady + 3430, 4480, 2700, 740, 740, 740, 740, 5100],
  [EDIT]: [2100, 2000, 3000, 3500, 2200, 3400],
  [EXTEND]: [runtimeTiming.dwell, ...Array<number>(lastStep[EXTEND]).fill(exampleDelay)],
};

export interface Countdown {
  key: string | number;
  remaining: number;
}

// Sleep through the lead-in instead of asking the compositor for an
// identical frame every refresh. The caller retains its active elapsed
// time, so pausing before the first frame preserves the remaining lead.
export function startAfterLead(delay: number, draw: FrameRequestCallback) {
  let frame = 0;
  const start = () => {
    frame = requestAnimationFrame(draw);
  };
  const timer = delay > 0 ? window.setTimeout(start, delay) : undefined;
  if (timer === undefined) start();
  return () => {
    window.clearTimeout(timer);
    cancelAnimationFrame(frame);
  };
}

// The edit and its caption both stop when the reader pauses or hides the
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

// The pointer releases, then the caption, reply and mink acknowledge
// the same edit. Keep the three downbeats on their two-second sequence.
export function captionDelay(step: number) {
  if (step === 2) return 1280;
  if (step === 3) return 2000;
  if (step === 5) return 1480;
  if (step === 1 || step === 4 || step === 6) return 600;
  return 820;
}

export function nextStep(section: Chapter, step: number) {
  if (section === EXTEND) return (step + 1) % (lastStep[EXTEND] + 1);
  return Math.min(lastStep[section], step + 1);
}

export function delayFor(section: Chapter, step: number) {
  return dwell[section][step];
}

// The same pixel has the same reading position in both directions. The
// chapter can change early or late inside the small reversal margin.
export function readingPosition(tops: number[], y: number, height: number, overflow = 0) {
  // On a short screen the opening first scrolls into place. Only the
  // distance from its pinned position to the first example advances the mark.
  if (y < tops[0]) return (25 * Math.max(0, y - overflow)) / Math.max(1, tops[0] - overflow);
  const page = y < tops[1] ? 0 : y < tops[2] ? 1 : 2;
  const end = tops[page + 1] - (page === 2 ? height : 0);
  const fraction = (y - tops[page]) / Math.max(1, end - tops[page]);
  return 25 * (page + 1 + Math.max(0, Math.min(1, fraction)));
}

// A phone keeps the same screen until the next stop. Allow a small
// margin for travel in each direction and reveal Vision in normal flow.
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
  snap = false,
  departure?: Section,
  desktopStops?: readonly (number | undefined)[],
): Section {
  // A retained page can have no layout boxes yet. All four anchors then
  // report the same position, even when the previous scroll was nonzero.
  // Wait for real geometry instead of promoting the hero to the finale.
  if (tops.length > 1 && tops[0] === tops[tops.length - 1]) return current;
  if (!tops.length || tops[0] <= 0) return 1;
  // Start the handoff a little before the usual line when leaving a stop.
  // Keep the same offset through a small reversal. Using the last scroll
  // delta here would change the threshold under a resting finger.
  const lead = (candidate: number) =>
    departure === candidate - 1 ? 1 : departure === candidate ? -1 : 0;
  // On the way back, open the previous example by the time its
  // heading is nearer. Keep the same departure until we reach the stop,
  // so a small reversal cannot immediately reopen the other example.
  function boundary(candidate: number, entry: number) {
    if (!desktopStops || !departure || departure < candidate) return entry;
    const previous = desktopStops[candidate - 2];
    const next = desktopStops[candidate - 1];
    if (previous === undefined || next === undefined) return entry;
    const midpoint = (previous + next) / 2;
    return Math.max(entry, midpoint + (current < candidate ? height * 0.06 : 0));
  }
  if (snap) {
    // All four pinned screens share the same distance. Measure it from
    // the stops themselves so a moving browser toolbar cannot shift them.
    const stride = tops[1] - tops[0];
    for (const candidate of [2, 3, 4] as const) {
      const line = (current < candidate ? 0.46 : 0.54) + lead(candidate) * 0.10;
      if (y < tops[candidate - 2] - stride * line) return (candidate - 1) as Section;
    }
  } else if (y < boundary(2, heroOverflow + height * (current === 1 ? 0.1 : 0.04))) return 1;
  // The first two pinned chapters each span 90svh. Keep their trigger
  // lines fixed when browser chrome moves. Vision uses the live sheet edge.
  const span = tops[1] - tops[0];
  const pinnedHeight = phone && span > 0 ? Math.min(height, span / 0.9) : height;
  let section: Section = snap ? 4 : 2;
  for (const candidate of [3, 4, 5] as const) {
    if (snap && candidate !== 5) continue;
    // Vision stays tied to the sheet's real edge. Keep the reading
    // layout's trigger in sync with its inline description.
    const advance = candidate === 5 || phone ? 0 : lead(candidate) * 0.06;
    const line = entryLine(candidate, phone) + advance + (candidate <= current ? 0.06 : 0);
    const viewport = candidate === 5 ? height : pinnedHeight;
    if (boundary(candidate, tops[candidate - 2] - viewport * line) > y) break;
    section = candidate;
  }
  return section;
}
