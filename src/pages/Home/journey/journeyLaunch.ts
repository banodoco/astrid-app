// The launcher and the thread live in different coordinate spaces. Measure
// both while the original editor is still on screen. CSS can then reverse the
// same path on a small upward scroll, even midway through the opening.
export function locateConversation(page: HTMLElement) {
  const panel = page.querySelector<HTMLElement>('.j-messenger');
  const pin = panel?.querySelector<HTMLElement>('.j-inbox');
  const selector =
    page.dataset.audience === 'app'
      ? '.astrid-agent-launcher'
      : '.astrid-chat-surface [data-conversation-presentation] img';
  const launch = page.querySelector(selector)?.getBoundingClientRect();
  if (!panel || !pin) return;
  if (!launch?.width || launch.bottom < 0 || launch.y > innerHeight) {
    panel.style.removeProperty('--j-launch');
    return;
  }
  // A reversal already has a valid origin. Keep its transition in flight.
  if (getComputedStyle(panel).visibility !== 'hidden') return;
  const rect = panel.getBoundingClientRect();
  const x = launch.left + launch.width / 2 - rect.right;
  const y = launch.top + launch.height / 2 - rect.bottom;
  panel.style.setProperty(
    '--j-launch',
    `calc(${x}px + var(--chat-dot) / 2) calc(${y}px + var(--chat-dot) / 2)`,
  );
  // Commit the starting position before the new chapter changes the clip.
  pin.style.transition = 'none';
  void getComputedStyle(pin).translate;
  pin.style.removeProperty('transition');
}

export interface SuggestedRequest {
  from: DOMRect;
  arrow: DOMRect;
  keyboard: boolean;
}

// The new request travels outside the moving window, then joins the thread.
// Its landing point is measured in the window's final coordinate space, even
// while the avatar is on the other side of the screen.
export function deliverRequest(
  page: HTMLElement,
  { from, arrow, keyboard }: SuggestedRequest,
  reduced: boolean,
) {
  const panel = page.querySelector<HTMLElement>('.j-messenger');
  if (keyboard) panel?.querySelector<HTMLElement>('.j-chat-heading')?.focus({ preventScroll: true });
  if (!panel || reduced || window.innerWidth > 640 || !from.width) return;
  const bubble = panel.querySelector<HTMLElement>('.j-exchange:last-child .j-prompt');
  const text = bubble?.lastElementChild?.getBoundingClientRect();
  const windowBox = panel.querySelector('.j-chat-dock')?.getBoundingClientRect();
  if (!bubble || !text?.width || !windowBox) return;
  const base = panel.getBoundingClientRect();
  const box = bubble.getBoundingClientRect();
  const x = from.left - (text.left - windowBox.left + base.left) + (from.width - text.width) / 2;
  const y = from.top - (text.top - windowBox.top + base.top) + (from.height - text.height) / 2;
  const scale = Math.min(1, from.width / text.width);
  const tail = Math.max(0, (arrow.right - from.right) / scale - (box.right - text.right));
  const paper = bubble.cloneNode(true) as HTMLElement;
  paper.classList.add('j-sending');
  paper.setAttribute('aria-hidden', 'true');
  paper.style.left = box.left - windowBox.left + 'px';
  paper.style.top = box.top - windowBox.top + 'px';
  paper.style.width = box.width + 'px';
  paper.style.setProperty('--j-tail', tail + 'px');
  paper.style.setProperty('--j-departure', `translate(${x}px,${y}px) scale(${scale})`);
  bubble.toggleAttribute('data-sent', true);
  panel.append(paper);
  const clear = () => {
    paper.remove();
    bubble.removeAttribute('data-sent');
  };
  const finish = (event: AnimationEvent) => {
    if (event.animationName === 'j-send-request') clear();
  };
  paper.addEventListener('animationend', finish);
  paper.addEventListener('animationcancel', finish);
  return clear;
}
