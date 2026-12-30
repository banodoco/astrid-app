import { ARC_PEAK, DUSK_SWITCH, MOON_TWILIGHT_HOURS, skyDiscCentre } from '../publicAstridSkyRender';
import type { PublicAstridSkySceneSnapshot, PublicAstridSkySession } from '../publicAstridSkySession';

// Soften the art at twilight to keep the words legible as the ink switches.
export function journeySkyOpacity(darkness: number, focus = 0) {
  const ramp = (value: number) => Math.min(1, Math.max(0, value));
  const dusk = darkness - DUSK_SWITCH.at;
  // The closing disc sits under larger centred type. Recover its edge
  // as the example leaves so it remains visible at the palette switch.
  const final = ramp((focus - 0.84) / 0.16);
  return {
    onLight: Math.max(0.15 + 0.85 * ramp(-dusk / 0.24), 0.15 + 0.24 * final),
    onDark: Math.max(0.15 + 0.7 * ramp(dusk / 0.36), 0.15 + 0.36 * final),
  };
}

// The longest travel on a laptop stays within one 6px art pixel per step.
const focusSteps = 384;

export function setJourneySky(session: PublicAstridSkySession, focus: number) {
  session.setJourneyFocus(Math.round(focusSteps * Math.max(0, Math.min(1, focus))) / focusSteps);
}

// Only the framing has inertia. The director, clock and navigation always
// know the actual scroll position. Two equal low-pass stages give a
// critically damped response without storing a queue of scroll positions.
export function createJourneySkyGlide() {
  let position: number | undefined;
  let lead = 0;
  let last: number | undefined;

  function rest(target: number) {
    position = lead = target;
    last = undefined;
    return target;
  }

  return {
    get moving() { return last !== undefined; },
    sample(target: number, now: number, immediate = false) {
      if (immediate || position === undefined) return rest(target);
      if (last === undefined && position === target) return target;

      // Exact time step, independent of frame rate. A fresh gesture starts
      // at rest, with no accumulated time from an idle page.
      const elapsed = last === undefined ? 0 : Math.max(0, now - last);
      last = now;
      const t = elapsed / 92;
      const decay = Math.exp(-t);
      position = target + (position - target + (lead - target) * t) * decay;
      lead = target + (lead - target) * decay;

      // Both stages must be quiet. The disc can pass through its new
      // target mid-reversal with some momentum left.
      const tolerance = 0.5 / focusSteps;
      if (Math.max(Math.abs(position - target), Math.abs(lead - target)) < tolerance) return rest(target);
      return Math.round(position * focusSteps) / focusSteps;
    },
  };
}

// The last sheet starts at the top of an arc, whatever the local hour.
// Travel from there to the next horizon, follow the other body across
// the sky, then finish the returning half-arc exactly where we started.
// The session still owns the time, the star field and the colour changes.
function closingProgress({ state, times, replayOffset }: PublicAstridSkySceneSnapshot) {
  if (replayOffset <= 0 || replayOffset >= 24) return 0.5;
  const sun = state.body === 'sun';
  const daylight = times.sunset - times.sunrise;
  const span = sun ? daylight : 24 - daylight;
  const sinceRise = (state.hours - (sun ? times.sunrise : times.sunset) + 24) % 24;
  const untilSet = Math.max(0, span - sinceRise);
  if (sinceRise >= replayOffset) return 0.5 + 0.5 * replayOffset / (replayOffset + untilSet);
  const remaining = 24 - replayOffset;
  if (untilSet >= remaining) return 0.5 * sinceRise / (sinceRise + remaining);
  return span > 0 ? Math.min(1, sinceRise / span) : 0.5;
}

// The local sky is empty between setting and rising. While the disc is
// below the horizon, carry its origin from the setting side to the rising
// side. The same face cools from sun to moon at dusk and warms at dawn.
// Use time from the two horizons, including nights that cross midnight.
function twilight({ state, times }: PublicAstridSkySceneSnapshot) {
  const sinceSet = (state.hours - times.sunset + 24) % 24;
  const untilRise = (times.sunrise - state.hours + 24) % 24;
  const night = sinceSet + untilRise;
  const t = Math.min(1, Math.min(sinceSet, untilRise) / MOON_TWILIGHT_HOURS);
  const moon = t * t * (3 - 2 * t);
  // A short summer night can have overlapping twilights.
  const progress = night < 2 * MOON_TWILIGHT_HOURS
    ? untilRise / Math.max(night, Number.EPSILON)
    : sinceSet < untilRise ? 1 - moon : moon;
  return { progress, sun: 1 - moon };
}

// Interpolate the centres on the screen, not the angles along the sky.
// Interpolating the angle and radius together makes a low disc overshoot
// the centre, then double back. The two endpoints also work during replay.
export function journeySkyFrame(
  snapshot: PublicAstridSkySceneSnapshot,
  width: number,
  height: number,
  rows: number,
  columns = width,
) {
  const { state, settings, journeyFocus, cloudHours } = snapshot;
  const scale = height / rows;
  const path = settings.path;
  const size = settings.size[path] * scale;
  const lift = settings.lift[path];
  if (!journeyFocus) {
    return {
      state: { ...state, hours: cloudHours },
      size,
      lift,
      path,
      moonScale: settings.moonScale,
    };
  }
  const mix = (from: number, to: number) => from * (1 - journeyFocus) + journeyFocus * to;
  const gap = state.body === 'none' ? twilight(snapshot) : undefined;
  const body = state.body === 'none' ? 'moon' : state.body;
  const moonSize = size * settings.moonScale;
  const startSize = body === 'sun' ? size : moonSize + (size - moonSize) * (gap?.sun ?? 0);
  const start = gap
    ? { x: path === 'arc' ? 1.1 * gap.progress - 0.05 : 0.6, y: 1 + startSize }
    : skyDiscCentre(state, path, startSize, lift);
  const radius = Math.min(0.39 * height, 0.41 * width) / rows;
  const finalLift = ARC_PEAK - 0.5 + 0.05 * scale;
  const closing = { ...state, body, progress: closingProgress(snapshot), hours: cloudHours };
  const end = skyDiscCentre(closing, 'arc', radius, finalLift);
  // Align only the endpoints with the original pixel grid. Rounding the
  // centre again on every frame can fight the changing radius and make
  // the rim move backwards during a slow approach.
  const axis = (from: number, to: number, count: number) =>
    mix(Math.round(from * count), Math.round(to * count)) / count;
  return {
    state: { ...closing, progress: mix(gap?.progress ?? state.progress, closing.progress) },
    centre: { x: axis(start.x, end.x, columns), y: axis(start.y, end.y, rows) },
    size: mix(startSize, radius),
    lift: mix(lift, finalLift),
    path: 'arc' as const,
    moonScale: 1,
    moonMapRadius: body === 'moon' ? moonSize : undefined,
    twilightSun: gap?.sun,
  };
}
