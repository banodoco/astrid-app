import { PHONE_LAUNCHER_SIZE, phoneLauncher } from '../publicAstridPhoneConnector';

// Keep the fold in the editor's unscaled coordinates. A note or an
// interrupted switch can have moved the card away from its layout box.
function phoneFold(page: HTMLElement, dock?: DOMRect) {
  const card = page.querySelector<HTMLElement>('.astrid-chat-surface');
  const assembly = card?.parentElement;
  if (!card?.offsetWidth || !card.offsetHeight || !assembly?.offsetWidth) return;
  const base = assembly.getBoundingClientRect();
  const scale = base.width / assembly.offsetWidth;
  const edge = dock ?? page.querySelector('.astrid-timeline-surface')?.getBoundingClientRect();
  if (!scale || !edge?.width || edge.bottom < 0 || (dock ? dock.top : edge.bottom) > innerHeight) return;
  const corner = dock ? { x: dock.left + dock.width / 2, y: dock.top + dock.height / 2 } : phoneLauncher(edge);
  const x = (corner.x - base.left) / scale - card.offsetLeft - card.offsetWidth / 2;
  const y = (corner.y - base.top) / scale - card.offsetTop - card.offsetHeight / 2;
  const width = (dock?.width ?? PHONE_LAUNCHER_SIZE) / scale;
  const height = (dock?.height ?? PHONE_LAUNCHER_SIZE) / scale;
  card.style.setProperty('--j-fold-to', `${x}px ${y}px`);
  card.style.setProperty('--j-fold-size', `${width / card.offsetWidth} ${height / card.offsetHeight}`);
  if (dock) void card.offsetWidth;
  return corner;
}

// The stage and the card's layout box survive the pull into the timeline.
// On rotation use those boxes, never the projected, folded Agent plate.
const windowHomes = new WeakMap<HTMLElement, {
  sx: number; sy: number; dx: number; dy: number; width: number; height: number;
}>();

function placeWindow(panel: HTMLElement, right: number, bottom: number, width: number, height: number) {
  panel.style.setProperty('--j-home-right', right + 'px');
  panel.style.setProperty('--j-home-bottom', bottom + 'px');
  panel.style.setProperty('--j-home-width', width + 'px');
  panel.style.setProperty('--j-home-height', height + 'px');
}

export function refitConversation(page: HTMLElement) {
  // The hero chat is already folded and hidden. Place it directly under
  // the live button (or open thread) before the editor starts moving back.
  // Mid-fold reversals must instead continue from the current frame.
  if (innerWidth <= 640 && page.dataset.journeyFold === 'docked') {
    const dock = page.querySelector('.j-messenger[data-visible="true"]');
    const target = dock?.querySelector(dock.getAttribute('data-open') === 'true' ? '.j-chat-frame' : '.j-chat-avatar');
    if (target) phoneFold(page, target.getBoundingClientRect());
    return;
  }
  const home = windowHomes.get(page);
  if (!home || !page.hasAttribute('data-journey-window')) return;
  const panel = page.querySelector<HTMLElement>('.j-messenger');
  const frame = panel?.parentElement?.getBoundingClientRect();
  if (!panel || !frame || (frame.width === home.width && frame.height === home.height)) return;
  const surface = page.querySelector<HTMLElement>('.astrid-chat-surface');
  const box = surface?.closest('.astrid-editor-stage')?.getBoundingClientRect();
  if (!box || !surface?.offsetWidth || !surface.offsetHeight) return;
  const width = surface.offsetWidth * home.sx;
  const height = surface.offsetHeight * home.sy;
  placeWindow(panel,
    frame.right - box.left - (box.width + width) / 2 - home.dx,
    frame.bottom - box.top - (box.height + height) / 2 - home.dy,
    width, height,
  );
}

// The open Agent window has a different containing block from the editor.
// Take the projected bounds before the editor loses its perspective. The
// messenger can then move the entire conversation, including its avatar,
// to either its open position or its minimized button.
function dockWindow(page: HTMLElement, panel: HTMLElement) {
  const surface = page.querySelector<HTMLElement>('.astrid-chat-surface');
  const card = surface?.getBoundingClientRect();
  const pin = panel.parentElement?.getBoundingClientRect();
  if (!surface || !card?.width || !card.height || !pin?.width || !pin.height ||
      card.bottom <= pin.top || card.top >= pin.bottom) return false;
  const face = surface.querySelector('[data-conversation-presentation] img')?.getBoundingClientRect();
  const stage = surface.closest('.astrid-editor-stage')?.getBoundingClientRect();
  if (stage?.width && stage.height && surface.offsetWidth && surface.offsetHeight) {
    windowHomes.set(page, {
      sx: card.width / surface.offsetWidth,
      sy: card.height / surface.offsetHeight,
      dx: card.left + card.width / 2 - (stage.left + stage.width / 2),
      dy: card.top + card.height / 2 - (stage.top + stage.height / 2),
      width: pin.width, height: pin.height,
    });
  }
  panel.style.removeProperty('--j-launch');
  placeWindow(panel, pin.right - card.right, pin.bottom - card.bottom, card.width, card.height);
  if (face?.width) {
    panel.style.setProperty('--j-face-x', face.left + face.width / 2 - card.left + 'px');
    panel.style.setProperty('--j-face-y', face.top + face.height / 2 - card.top + 'px');
  }
  // Commit the source frame, including the clip and avatar, before motion
  // is enabled. Otherwise the first trip starts at the last App position.
  page.dataset.journeyWindow = 'measuring';
  void panel.offsetWidth;
  page.dataset.journeyWindow = '';
  return true;
}

// The launcher and the thread live in different coordinate spaces. Measure
// both while the original editor is still on screen. CSS can then reverse the
// same path on a small upward scroll, even midway through the opening.
export function locateConversation(page: HTMLElement) {
  const panel = page.querySelector<HTMLElement>('.j-messenger');
  const pin = panel?.querySelector<HTMLElement>('.j-inbox');
  if (!panel || !pin) return;
  const app = page.dataset.audience === 'app';
  if (app) {
    page.removeAttribute('data-journey-fold');
    page.removeAttribute('data-journey-window');
  }
  // A reversal already has a valid origin. Keep its transition in flight.
  if (getComputedStyle(panel).visibility !== 'hidden') return;
  if (!app && innerWidth > 640 && dockWindow(page, panel)) {
    page.removeAttribute('data-journey-fold');
    return;
  }
  page.removeAttribute('data-journey-window');
  const corner = !app && innerWidth <= 640 ? phoneFold(page) : undefined;
  const launch = app ? page.querySelector('.astrid-agent-launcher')?.getBoundingClientRect() : undefined;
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
  const x = source.x - rect.right;
  const y = source.y - rect.bottom;
  panel.style.setProperty('--j-launch', `calc(${x}px + var(--chat-dot) / 2) calc(${y}px + var(--chat-dot) / 2)`);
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
