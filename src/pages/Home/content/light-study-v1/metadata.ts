// Frame 0 of first-light.mp4 at its authored 1280 × 720. Bundle it with
// the shell so the monitor never waits for the editor or another request.
import firstLightPosterUrl from '../../light-study-assets/first-light-opening.webp?inline';
import type { PublicAstridExampleMetadata } from '../../publicAstridExample.tsx';

/** Lightweight shell metadata; the timeline/provider/script stay behind the editor boundary. */
export const LIGHT_STUDY_METADATA: PublicAstridExampleMetadata = Object.freeze({
  id: 'light-study-v1',
  title: 'Light study',
  timelineName: 'Light study',
  posterUrl: firstLightPosterUrl,
  durationSeconds: 28,
  clipCount: 3,
});
