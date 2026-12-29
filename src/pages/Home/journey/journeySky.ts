import { ARC_PEAK, DUSK_SWITCH } from '../publicAstridSkyRender';
import type { PublicAstridSkySceneSnapshot, PublicAstridSkySession } from '../publicAstridSkySession';

// Soften the art at twilight to keep the words legible as the ink switches.
export function journeySkyOpacity(darkness: number) {
  const ramp = (value: number) => Math.min(1, Math.max(0, value));
  const dusk = darkness - DUSK_SWITCH.at;
  return {
    onLight: 0.15 + 0.85 * ramp(-dusk / 0.24),
    onDark: 0.15 + 0.7 * ramp(dusk / 0.36),
  };
}

export function setJourneySky(session: PublicAstridSkySession, focus: number) {
  session.setJourneyFocus(Math.round(48 * Math.max(0, Math.min(1, focus))) / 48);
}

// The sky normally fills the whole background. Pull back to frame a
// complete disc on the final sheet, allowing for the phone's overscan.
// Keep local light, cloud position and lunar phase throughout the move.
export function journeySkyFrame(
  { state, settings, journeyFocus: focus, cloudHours, replayOffset }: PublicAstridSkySceneSnapshot,
  width: number,
  height: number,
  rows: number,
) {
  const scale = height / rows;
  const path = settings.path;
  const size = settings.size[path] * scale;
  const lift = settings.lift[path];
  // The closing panel frames the sun or moon at the centre. Ease back
  // to the full arc for the day replay, then return to the current scroll
  // position. The clock already eases at each end of the 24-hour loop.
  const edge = Math.min(1, Math.max(0, Math.min(replayOffset, 24 - replayOffset) / 0.5));
  const journeyFocus = focus * (1 - edge * edge * (3 - 2 * edge));
  if (!journeyFocus) {
    return {
      state: { ...state, hours: cloudHours },
      size,
      lift,
      path,
      moonScale: settings.moonScale,
    };
  }
  const mix = (from: number, to: number) => from + journeyFocus * (to - from);
  // During the gap after sunset or before sunrise the moon is normally
  // below the horizon. Bring it up from the nearest edge on the last sheet.
  const body = state.body === 'none' ? 'moon' : state.body;
  const start = state.body === 'none' ? Number(state.hours < 12) : state.progress;
  const radius = Math.min(0.39 * height, 0.41 * width) / rows;
  return {
    state: { ...state, body, progress: mix(start, 0.5), hours: cloudHours },
    size: mix(size * (body === 'moon' ? settings.moonScale : 1), radius),
    lift: mix(lift, ARC_PEAK - 0.5 + 0.05 * scale),
    path: 'arc' as const,
    moonScale: 1,
  };
}
