type Box = { left: number; top: number; width: number; height: number };
type Route = 'fold' | 'expand';
type Travel = { from: Box; to: Box; motion: Animation; finish: () => void; route?: Route };
type Departure = {
  box: Box;
  closed: boolean;
  iconScale: number;
  route?: Route;
  progress?: number;
  contents?: HTMLElement;
  width: number;
  height: number;
  zoom: number;
  typography: string[];
};
const chatMetrics = ['--chat-head', '--chat-side', '--chat-in', '--chat-size', '--chat-gap'];
const trips = new WeakMap<HTMLElement, Travel>();
const departures = new WeakMap<HTMLElement, Departure>();

// Capture the visible crop, not the full (mostly clipped) message list.
// A second swipe may turn this one around before it has landed.
function visibleWindow(frame: HTMLElement): Box {
  const trip = trips.get(frame);
  const t = trip?.motion.effect?.getComputedTiming().progress;
  if (trip && t != null) {
    const at = (key: keyof Box) => trip.from[key] + (trip.to[key] - trip.from[key]) * t;
    return { left: at('left'), top: at('top'), width: at('width'), height: at('height') };
  }
  const button = frame.closest('.j-messenger[data-open="false"]') && frame.querySelector('.j-chat-avatar');
  return (button || frame).getBoundingClientRect();
}

function captureConversation(page: HTMLElement) {
  const frame = page.querySelector<HTMLElement>('.j-chat-frame');
  if (!frame) return;
  const trip = trips.get(frame);
  // When reversing a fold, retain the two full layouts and reverse the
  // playhead. The partially clipped rectangle is neither of those layouts.
  const box = trip?.route ? trip.to : visibleWindow(frame);
  if (!box.width || !box.height || box.top + box.height <= 0 || box.top >= innerHeight) return;
  const contents = frame.closest('.astrid-chat-surface')
    ? frame.querySelector<HTMLElement>('.astrid-scripted-conversation')
    : frame.closest('.j-messenger[data-open="true"]') && frame.querySelector<HTMLElement>('.j-chat-dock');
  const style = getComputedStyle(frame);
  const closed = !!frame.closest('.j-messenger[data-open="false"]');
  const avatar = closed && frame.querySelector('.j-chat-avatar img');
  const zoom = contents ? parseFloat(getComputedStyle(contents).zoom) || 1 : 1;
  departures.set(frame, {
    box, contents: contents ?? undefined,
    closed,
    iconScale: avatar ? parseFloat(getComputedStyle(avatar).scale) || 1 : 1,
    route: trip?.route,
    progress: trip?.route ? trip.motion.effect?.getComputedTiming().progress ?? undefined : undefined,
    width: frame.offsetWidth, height: frame.offsetHeight, zoom,
    typography: contents?.classList.contains('j-chat-dock') ? chatMetrics.map(key => style.getPropertyValue(key)) : [],
  });
}

// A departure folds first. A fresh return grows out of the corner for
// the whole trip. Keep both paths in panel-to-icon order so an interruption
// can reverse the active path without changing the visible silhouette.
const growth = 'cubic-bezier(.68, 0, .7, .94)';
function launcherPath(route: Route, panel: Box, icon: Box, pose: (box: Box) => Keyframe) {
  if (route === 'expand') return [{ ...pose(panel), easing: growth }, pose(icon)];
  const dot = (x: number, y: number) => pose({
    width: icon.width,
    height: icon.height,
    left: panel.left + (icon.left - panel.left) * x,
    top: panel.top + (icon.top - panel.top) * y,
  });
  return [
    { ...pose(panel), offset: 0, easing: 'cubic-bezier(.36, 0, .35, 1)' },
    { ...dot(.035, .018), offset: .32, easing: 'cubic-bezier(.38, .04, .72, .53)' },
    { ...dot(.59, .48), offset: .62, easing: 'cubic-bezier(.22, .52, .35, 1)' },
    { ...pose(icon), offset: 1 },
  ];
}

// Both layouts already have a portrait. Align the incoming one with the
// outgoing one before the first paint, including the editor's CSS zoom.
function foldTranscript(frame: HTMLElement, home: boolean, source: Departure, target: Box, route: Route, timing: KeyframeAnimationOptions) {
  const script = frame.querySelector<HTMLElement>('.astrid-scripted-conversation');
  if (!script) return [];
  const face = script.querySelector<HTMLElement>('[data-conversation-presentation] > div:first-child img');
  const image = home ? face : frame.querySelector<HTMLElement>('.j-chat-avatar img');
  const animations: Animation[] = [];
  const rect = face?.getBoundingClientRect();
  if (rect?.width && rect.height && image) {
    const icon = home ? source.box : target;
    const zoom = home ? parseFloat(getComputedStyle(script).zoom) || 1 : 1;
    const dx = icon.width / 2 - (rect.left + rect.width / 2 - target.left);
    const dy = icon.height / 2 - (rect.top + rect.height / 2 - target.top);
    const portrait = home
      ? { translate: '0px 0px', scale: 1 }
      : { translate: `${-dx}px ${-dy}px`, scale: rect.width / icon.width };
    const dot = home
      ? {
          translate: `${dx * frame.offsetWidth / target.width / zoom}px ${dy * frame.offsetHeight / target.height / zoom}px`,
          scale: source.iconScale * icon.width / rect.width,
        }
      : { translate: '0px 0px', scale: parseFloat(getComputedStyle(image).scale) || 1 };
    animations.push(image.animate(route === 'expand'
      ? [{ ...portrait, easing: growth }, dot]
      : [portrait, { ...dot, offset: .32 }, dot], timing));
  }
  const rows = script.querySelectorAll<HTMLElement>('[data-conversation-presentation] > div:not(:first-child)');
  if (route === 'expand') {
    // Keep the header full size. Grow the log and composer about a common
    // point just beneath it. The composer follows the lower rim instead of
    // waiting for an expanding mask to uncover it at the very end.
    const top = rows[0]?.offsetTop ?? 0;
    for (const row of rows) {
      animations.push(row.animate([
        { transform: 'translateY(0px) scale(1)', easing: growth },
        { transform: `translateY(${top - row.offsetTop}px) scale(0)` },
      ], timing));
      animations.push(row.animate([
        { opacity: 1 }, { opacity: 1, offset: .6 }, { opacity: 0, offset: .89 }, { opacity: 0 },
      ], timing));
    }
    animations.push(script.animate([
      { visibility: 'visible' }, { visibility: 'hidden', offset: .9 }, { visibility: 'hidden' },
    ], timing));
    return animations;
  }
  // Tuck the messages in before the rim reaches the text. Leave the
  // portrait visible on its own, clear of the title and header divider.
  for (const row of rows) {
    animations.push(row.animate([
      { opacity: 1, scale: 1, offset: 0 },
      { opacity: 0, scale: .68, offset: .18 },
      { opacity: 0, scale: .68, offset: 1 },
    ], timing));
  }
  animations.push(script.animate([
    { visibility: 'visible', offset: 0 },
    { visibility: 'hidden', offset: .21 },
    { visibility: 'hidden', offset: 1 },
  ], timing));
  return animations;
}

// Move the same window between the editor's perspective and the sticky pin.
// The destination gets one layout. Crop from its header corner, so the
// portrait stays at reading size and the text never wraps during the move.
export function moveConversation(frame: HTMLElement, parent: HTMLElement, home: boolean, animate: boolean) {
  const source = departures.get(frame);
  departures.delete(frame);
  trips.get(frame)?.finish();
  parent.appendChild(frame);
  if (!animate || !source || !frame.animate) return;

  const { box: from, contents } = source;
  const closed = home ? source.closed : !!frame.closest('.j-messenger[data-open="false"]');
  const route = closed ? source.route ?? (home ? 'expand' : 'fold') : undefined;
  frame.dataset.travelling = home ? 'home' : 'corner';
  const box = (home ? frame : parent).getBoundingClientRect();
  const to = visibleWindow(frame);
  if (!to.width || !to.height || !box.width || !box.height) {
    frame.removeAttribute('data-travelling');
    return;
  }
  const width = frame.offsetWidth;
  const height = frame.offsetHeight;
  const x = width / box.width;
  const y = height / box.height;
  const pose = (rect: Box) => {
    const sx = Math.max(1, rect.width / box.width);
    const sy = Math.max(1, rect.height / box.height);
    const right = Math.max(0, width - rect.width * x / sx);
    const bottom = Math.max(0, height - rect.height * y / sy);
    const radius = rect.width < 80 ? rect.width / 2 : 16;
    return {
      transform: `translate(${(rect.left - box.left) * x}px, ${(rect.top - box.top) * y}px) scale(${sx}, ${sy})`,
      clipPath: `inset(0px ${right}px ${bottom}px 0px round ${radius * x}px)`,
    };
  };
  // Keep the outgoing text at its original line breaks inside the crop.
  // On a minimized arrival it stays until only the portrait fits.
  if (contents && source.width && source.height) {
    contents.dataset.departing = '';
    contents.inert = true;
    contents.style.setProperty('--from-width', source.width / source.zoom + 'px');
    contents.style.setProperty('--from-height', source.height / source.zoom + 'px');
    contents.style.setProperty('--from-scale',
      `${Math.min(width, from.width * x) / source.width} ${Math.min(height, from.height * y) / source.height}`);
    if (home) chatMetrics.forEach((key, i) => contents.style.setProperty(key, source.typography[i]));
  }
  let companions: Animation[] = [];
  let motion: Animation;
  if (route) {
    frame.dataset.launcher = route;
    const progress = source.progress ?? (home ? 1 : 0);
    const duration = route === 'expand' ? 770 : 620;
    const timing: KeyframeAnimationOptions = {
      duration,
      direction: home ? 'reverse' : 'normal',
      delay: -duration * (home ? 1 - progress : progress),
      // WebKit can deliver finish a paint after the last sampled frame.
      // Keep that endpoint until the resting styles take over together.
      fill: 'both',
    };
    const icon = home ? from : to;
    companions = foldTranscript(frame, home, source, to, route, timing);
    motion = frame.animate(launcherPath(route, home ? to : from, icon, pose), timing);
  } else {
    motion = frame.animate([pose(from), pose(to)], {
      duration: home ? 660 : 590,
      easing: 'cubic-bezier(.27, 0, .2, 1)',
    });
  }
  const finish = () => {
    if (trips.get(frame)?.motion !== motion) return;
    trips.delete(frame);
    frame.removeAttribute('data-travelling');
    frame.removeAttribute('data-launcher');
    motion.cancel();
    companions.forEach(animation => animation.cancel());
    if (contents) {
      contents.inert = false;
      contents.removeAttribute('data-departing');
      for (const prop of ['--from-width', '--from-height', '--from-scale']) contents.style.removeProperty(prop);
      if (home) chatMetrics.forEach(key => contents.style.removeProperty(key));
    }
  };
  trips.set(frame, { from, to, motion, finish, route });
  motion.onfinish = motion.oncancel = finish;
}

export function refitConversation(page: HTMLElement) {
  if (page.dataset.audience === 'agent') captureConversation(page);
}

export function locateConversation(page: HTMLElement) {
  if (page.dataset.audience === 'agent') {
    captureConversation(page);
    return;
  }
  // App starts at its distinct, interactive launcher in the timeline.
  const panel = page.querySelector<HTMLElement>('.j-messenger');
  const pin = panel?.querySelector<HTMLElement>('.j-inbox');
  if (!panel || !pin || getComputedStyle(panel).visibility !== 'hidden') return;
  const launch = page.querySelector('.astrid-agent-launcher')?.getBoundingClientRect();
  if (!launch?.width || launch.bottom < 0 || launch.y > innerHeight) {
    panel.style.removeProperty('--j-launch');
    return;
  }
  const rect = panel.getBoundingClientRect();
  const x = launch.left + launch.width / 2 - rect.right;
  const y = launch.top + launch.height / 2 - rect.bottom;
  panel.style.setProperty('--j-launch', `calc(${x}px + var(--chat-dot) / 2) calc(${y}px + var(--chat-dot) / 2)`);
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
  const dock = panel.querySelector<HTMLElement>('.j-chat-dock');
  const windowBox = dock?.getBoundingClientRect();
  if (!bubble || !text?.width || !dock || !windowBox?.width || !windowBox.height) return;
  const base = panel.getBoundingClientRect();
  const box = bubble.getBoundingClientRect();
  // The travelling frame can still be taller than a short phone's open
  // inbox. Project the text back into the pin's unscaled coordinates.
  const sx = base.width / windowBox.width;
  const sy = base.height / windowBox.height;
  const x = from.left - ((text.left - windowBox.left) * sx + base.left) + (from.width - text.width * sx) / 2;
  const y = from.top - ((text.top - windowBox.top) * sy + base.top) + (from.height - text.height * sy) / 2;
  const scale = Math.min(1, from.width / (text.width * sx));
  const tail = Math.max(0, (arrow.right - from.right) / scale - (box.right - text.right) * sx);
  const paper = bubble.cloneNode(true) as HTMLElement;
  paper.classList.add('j-sending');
  paper.setAttribute('aria-hidden', 'true');
  paper.style.left = (box.left - windowBox.left) * sx + 'px';
  paper.style.top = (box.top - windowBox.top) * sy + 'px';
  paper.style.width = box.width * sx + 'px';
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
