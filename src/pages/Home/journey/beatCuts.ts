// The edit is published once. Let each *shared* edge travel to its final
// beat in turn, without ever opening a gap between adjacent real clips.
const landings = [520, 1020, 1520];
const travel = 320;
const duration = landings[landings.length - 1];

export function cutFrames(before: number[], after: number[], index: number) {
  const edge = (i: number, time: number) => (i > 0 && time >= landings[i - 1] ? after[i] : before[i]);
  return [0, ...landings.flatMap((time) => [time - travel, time])].map((time) => {
    const left = edge(index, time);
    return {
      left: left + 'px',
      width: edge(index + 1, time) - left + 'px',
      offset: time / duration,
      easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)',
    };
  });
}

// Read the original edges when the gesture starts, then wait for the real
// editor to adopt its new configuration. Its inline pixels are authoritative
// even while the element is moving. A refit invalidates those coordinates.
export function beatCuts(host: HTMLElement) {
  let before: number[] | undefined;
  let scale: string | undefined;
  let started = false;
  const moves: Animation[] = [];
  // CSS can pause the scissors in a different frame from the Web
  // Animations that resize the three clips. Seek all three to the
  // held gesture, even if a pending first paint resolves after Pause.
  function pause() {
    if (!moves.length) return;
    const snip = host.querySelector('.j-snip')?.getAnimations()[0];
    function hold() {
      if (host.dataset.paused !== 'true' || snip?.currentTime == null) return;
      for (const move of moves) {
        move.pause();
        move.currentTime = snip.currentTime;
      }
    }
    hold();
    if (snip?.pending) void snip.ready.then(hold, () => {});
  }
  function cancel() {
    for (const move of moves) move.cancel();
    moves.length = 0;
  }
  function update(clips: HTMLElement[], music: HTMLElement) {
    if (scale !== undefined && scale !== music.style.width) {
      started = true;
      cancel();
    }
    if (started || !clips[0].animate) return;
    const edges = [
      parseFloat(clips[0].style.left),
      ...clips.map((clip) => parseFloat(clip.style.left) + parseFloat(clip.style.width)),
    ];
    if (!before) {
      before = edges;
      scale = music.style.width;
      return;
    }
    if (edges[1] === before[1]) return;
    started = true;
    const snip = host.querySelector('.j-snip')?.getAnimations()[0];
    const elapsed = Number(snip?.currentTime ?? 0);
    if (elapsed >= duration) return;
    const initial = before;
    clips.forEach((clip, i) => {
      const move = clip.animate(cutFrames(initial, edges, i), duration);
      moves.push(move);
    });
    if (host.dataset.paused === 'true') return pause();

    // A currentTime seek alone still waits for the browser to start the
    // pending animation. Use the actual gesture origin on the document clock.
    function align() {
      if (snip?.startTime == null) return;
      for (const move of moves) if (move.playState === 'running') move.startTime = snip.startTime;
    }
    if (snip?.pending) void snip.ready.then(align, () => {});
    else align();
  }
  // An adoption can arrive after the director paused the other actors.
  function resume() {
    for (const move of moves) if (move.playState === 'paused') move.play();
  }
  return { update, pause, resume, cancel };
}
