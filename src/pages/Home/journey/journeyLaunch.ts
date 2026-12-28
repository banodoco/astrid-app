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
  const bubble = page.dataset.audience === 'app';
  const x = launch.left + launch.width / 2 - (bubble ? rect.right : rect.left);
  const y = launch.top + launch.height / 2 - (bubble ? rect.bottom : rect.top);
  const radius = bubble ? '+ var(--chat-dot) / 2' : '- var(--chat-head) / 2';
  panel.style.setProperty('--j-launch', `calc(${x}px ${radius}) calc(${y}px ${radius})`);
  // Commit the starting position before the new chapter changes the clip.
  pin.style.transition = 'none';
  void getComputedStyle(pin).translate;
  pin.style.removeProperty('transition');
}

// The Agent opening already has a chat window. When the visitor asks for
// the full history, cover that card with the live thread. Its outer pin
// stays in the same place so leaving the opening can reuse the normal
// translation to the corner without reparenting or replacing the log.
export function coverOpeningConversation(panel: HTMLElement) {
  const page = panel.closest('.astrid-public-site');
  const card = page?.querySelector<HTMLElement>('.astrid-chat-surface');
  const pin = panel.parentElement;
  if (!card || !pin) return;
  const align = () => {
    const source = card.getBoundingClientRect();
    const base = panel.getBoundingClientRect();
    if (!source.width || !base.height) return;
    const inset = 9;
    const width = Math.min(innerWidth - 2 * inset, source.width + 12);
    const height = Math.min(innerHeight - 2 * inset, Math.max(source.height + 12, 258));
    const x = Math.max(inset, Math.min(source.left - 6, innerWidth - width - inset));
    const y = Math.max(inset, Math.min(source.top - 6, innerHeight - height - inset));
    panel.style.setProperty('--j-cover-size-x', width + 'px');
    panel.style.setProperty('--j-cover-size-y', height + 'px');
    panel.style.setProperty('--j-cover-origin', `${x - base.left}px ${y - base.top}px`);
  };
  align();
  const observer = new ResizeObserver(align);
  observer.observe(card);
  observer.observe(pin);
  window.addEventListener('scroll', align, { passive: true });
  return () => {
    window.removeEventListener('scroll', align);
    observer.disconnect();
  };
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
  const bubble = panel.querySelector<HTMLElement>('.j-exchange[data-current="true"] .j-prompt');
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
