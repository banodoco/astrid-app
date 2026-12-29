import { PHONE_LAUNCHER_SIZE, phoneLauncher } from '../publicAstridPhoneConnector';

// Keep the fold in the editor's unscaled coordinates. A note or an
// interrupted switch can have moved the card away from its layout box.
function phoneFold(page: HTMLElement) {
  const card = page.querySelector<HTMLElement>('.astrid-chat-surface');
  const assembly = card?.parentElement;
  const strip = page.querySelector('.astrid-timeline-surface');
  if (!card?.offsetWidth || !card.offsetHeight || !assembly?.offsetWidth || !strip) return;
  const base = assembly.getBoundingClientRect();
  const scale = base.width / assembly.offsetWidth;
  const edge = strip.getBoundingClientRect();
  if (!scale || !edge.width || edge.bottom < 0 || edge.bottom > innerHeight) return;
  const corner = phoneLauncher(edge);
  const x = (corner.x - base.left) / scale - card.offsetLeft - card.offsetWidth / 2;
  const y = (corner.y - base.top) / scale - card.offsetTop - card.offsetHeight / 2;
  const size = PHONE_LAUNCHER_SIZE / scale;
  card.style.setProperty('--j-fold-to', `${x}px ${y}px`);
  card.style.setProperty('--j-fold-size', `${size / card.offsetWidth} ${size / card.offsetHeight}`);
  return corner;
}

// The launcher and the thread live in different coordinate spaces. Measure
// both while the original editor is still on screen. CSS can then reverse the
// same path on a small upward scroll, even midway through the opening.
export function locateConversation(page: HTMLElement, action: 'journey' | 'history' = 'journey') {
  const panel = page.querySelector<HTMLElement>('.j-messenger');
  const pin = panel?.querySelector<HTMLElement>('.j-inbox');
  if (!panel || !pin) return;
  const app = page.dataset.audience === 'app';
  if (app || action === 'history' || panel.hasAttribute('data-inside-agent')) {
    page.removeAttribute('data-journey-fold');
  }
  // A reversal already has a valid origin. Keep its transition in flight.
  if (getComputedStyle(panel).visibility !== 'hidden') return;
  const corner = !app && action === 'journey' && innerWidth <= 640 ? phoneFold(page) : undefined;
  const selector = app
    ? '.astrid-agent-launcher'
    : '.astrid-chat-surface [data-conversation-presentation] img';
  const launch = corner ? undefined : page.querySelector(selector)?.getBoundingClientRect();
  const source =
    corner ??
    (launch?.width && launch.bottom >= 0 && launch.y <= innerHeight
      ? { x: launch.left + launch.width / 2, y: launch.top + launch.height / 2 }
      : undefined);
  page.toggleAttribute('data-journey-fold', !!corner);
  if (!source) {
    panel.style.removeProperty('--j-launch');
    return;
  }
  const rect = panel.getBoundingClientRect();
  const bubble = app || innerWidth <= 640;
  const x = source.x - (bubble ? rect.right : rect.left);
  const y = source.y - (bubble ? rect.bottom : rect.top);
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
