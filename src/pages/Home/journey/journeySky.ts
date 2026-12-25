import { DUSK_SWITCH } from '../publicAstridSkyRender';
import type { PublicAstridSkySession } from '../publicAstridSkySession';

// The sky can reach dawn before the chapter switches its paper. A full
// strength night cloud on cream (or day cloud on indigo) obscures the copy.
// Keep its silhouette through twilight. Let the sun return at full strength
// and reserve a little contrast for type over the brightest moon craters.
export function journeySkyOpacity(darkness: number) {
  const ramp = (value: number) => Math.min(1, Math.max(0, value));
  const dusk = darkness - DUSK_SWITCH.at;
  return {
    onLight: 0.15 + 0.85 * ramp(-dusk / 0.24),
    onDark: 0.15 + 0.7 * ramp(dusk / 0.36),
  };
}

/** Pass zero on Home deactivation. The session keeps the original arc for the return from Vision. */
export function setJourneySky(
  session: PublicAstridSkySession,
  progress: number,
  sectionProgress = Math.round(progress * 3) / 3,
) {
  const { phone, reducedMotion } = session.getSnapshot();
  const step = (value: number) => Math.round(Math.max(0, Math.min(1, value)) * 48) / 48;
  const section = step(sectionProgress);
  session.setScrollProgress(progress <= 0 ? 0 : phone || reducedMotion ? section : step(progress), section);
}
