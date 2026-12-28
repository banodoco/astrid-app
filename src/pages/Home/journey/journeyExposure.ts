import { finishPublicTransition } from '../publicAstridTransition';

// Create once inside the active director's layout effect. Do not retain
// the director's old section or scroll coordinates in an async callback.
export function createJourneyExposure(page: HTMLElement) {
  const doc = page.ownerDocument;
  const root = doc.documentElement;
  type Turn = { committed: boolean; animation?: { skipTransition: () => void } };
  let turn: Turn | undefined;
  let entering = false;

  function clear() {
    const old = turn;
    if (!old) return;
    turn = undefined;
    delete root.dataset.journeyExposure;
    root.style.removeProperty('--j-slit');
    old.animation?.skipTransition();
  }

  // Call only when next !== current.current. The browser captures the
  // pinned screen once, then read() recomputes the latest destination.
  function defer(eligible: boolean, read: () => void) {
    if (entering) return false;
    if (turn) {
      if (!turn.committed) return true;
      // A fast reversal goes directly to the live strip.
      clear();
      return false;
    }
    if (
      !eligible ||
      doc.hidden ||
      !doc.startViewTransition ||
      root.hasAttribute('data-astrid-page-transition') ||
      root.hasAttribute('data-astrid-dusk-wash')
    ) {
      return false;
    }
    const score = page.querySelector('[data-action-id="music"]')?.getBoundingClientRect();
    if (!score?.height) return false;
    const slit = score.y + score.height / 2;
    if (slit <= 0 || slit >= window.innerHeight) return false;
    root.style.setProperty('--j-slit', slit + 'px');
    root.dataset.journeyExposure = '';

    const job: Turn = { committed: false };
    turn = job;
    const apply = () => {
      if (turn !== job || job.committed) return;
      job.committed = true;
      entering = true;
      try {
        read();
      } finally {
        entering = false;
      }
    };
    const finish = () => {
      if (turn !== job) return;
      apply();
      job.animation = undefined;
      clear();
    };
    try {
      const animation = doc.startViewTransition(apply);
      job.animation = animation;
      finishPublicTransition(animation, finish);
      return true;
    } catch {
      clear();
      return job.committed;
    }
  }

  return { defer, clear };
}
