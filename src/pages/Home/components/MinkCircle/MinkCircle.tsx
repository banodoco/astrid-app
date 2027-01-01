import loopUrl from './astrid-minks-loop.webp';
import stillUrl from './astrid-minks-still.png';

/** The full 96px loop has 600 frames. For the tiny film loader, spin
 * the inline still so it never downloads a second movie while buffering. */
export function MinkCircle({ reducedMotion, size = 96 }: { reducedMotion: boolean; size?: number }) {
  const compact = size < 96;
  return <img
    data-astrid-mink-circle
    data-spin={compact && !reducedMotion || undefined}
    src={reducedMotion || compact ? stillUrl : loopUrl}
    width={size}
    height={size}
    alt=""
    aria-hidden="true"
    decoding="async"
    style={{ imageRendering: 'pixelated' }}
  />;
}
