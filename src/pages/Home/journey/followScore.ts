import { JOURNEY_DOWNBEATS, SCORE_SECONDS } from './journeyTiming';

/**
 * Read the native audio clock, including after a seek or a stall. Only the
 * annotation moves. Auditioning never seeks or publishes to the editor.
 */
export function followScore(player: HTMLAudioElement, reduced: boolean) {
  const page = player.closest('.astrid-public-site');
  const buttons = player.parentElement?.querySelectorAll('[data-beat]');
  let head: HTMLElement | null = null;
  let frame = 0;
  let last = -1;
  let waitingAt: number | null = null;

  function mark(beat: number) {
    if (last === beat) return;
    last = beat;
    buttons?.forEach((el, i) => el.toggleAttribute('data-hit', i === beat));
    page
      ?.querySelectorAll('.j-rhythm .j-beat')
      .forEach((el, i) => el.toggleAttribute('data-hit', i === beat));
  }

  function stop() {
    waitingAt = null;
    cancelAnimationFrame(frame);
    frame = 0;
    if (head) {
      head.hidden = true;
      head.removeAttribute('data-hit');
    }
    mark(-1);
  }

  function tick() {
    frame = 0;
    if (player.ended || player.error) return stop();
    const time = player.currentTime;
    const hit = JOURNEY_DOWNBEATS.findIndex((t) => time >= t && time < t + 0.6);
    // The transcript can open before the clips have settled into position.
    if (!head?.isConnected) head = page?.querySelector<HTMLElement>('.j-score-head') ?? null;
    if (head && (!reduced || hit !== last || (hit >= 0 && head.hidden))) {
      // With reduced motion show only the exact, stationary accent.
      const position = reduced ? JOURNEY_DOWNBEATS[hit] : time;
      head.toggleAttribute('hidden', position === undefined);
      head.toggleAttribute('data-hit', hit >= 0);
      if (position !== undefined)
        head.style.setProperty('--played', String(Math.min(1, position / SCORE_SECONDS)));
    }
    mark(hit);
    if (!player.paused) frame = requestAnimationFrame(tick);
  }

  // A paused native transport is a still frame the visitor can scrub.
  // Leave the needle there, without running a frame loop while stopped.
  function sync() {
    waitingAt = null;
    cancelAnimationFrame(frame);
    tick();
  }

  // After resuming a seek, WebKit can signal "waiting" while playing
  // buffered audio, without ever firing "playing" again. Check one frame
  // for progress. A real stall stays idle until the media clock advances.
  function checkProgress() {
    if (waitingAt === null || player.paused || player.seeking) return;
    if (player.currentTime !== waitingAt) sync();
  }

  function wait() {
    stop();
    waitingAt = player.currentTime;
    if (!player.paused && player.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA)
      frame = requestAnimationFrame(checkProgress);
  }

  const stops = ['ended', 'error'];
  const updates = ['playing', 'pause', 'seeked'];
  player.addEventListener('waiting', wait);
  player.addEventListener('timeupdate', checkProgress);
  stops.forEach((name) => player.addEventListener(name, stop));
  updates.forEach((name) => player.addEventListener(name, sync));
  if (!player.paused) sync();
  return () => {
    stop();
    player.removeEventListener('waiting', wait);
    player.removeEventListener('timeupdate', checkProgress);
    stops.forEach((name) => player.removeEventListener(name, stop));
    updates.forEach((name) => player.removeEventListener(name, sync));
  };
}
