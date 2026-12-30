// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { locateConversation, refitConversation } from './journeyLaunch';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function opening(width = 390) {
  vi.stubGlobal('innerWidth', width);
  const page = document.createElement('main');
  document.body.append(page);
  page.dataset.audience = 'agent';
  page.innerHTML = `
    <div class="astrid-editor-surfaces">
      <div class="astrid-timeline-surface"></div>
      <div class="astrid-chat-surface"><div data-conversation-presentation><img /></div></div>
    </div>
    <aside class="j-messenger" style="visibility:hidden"><div class="j-inbox"></div></aside>`;
  const card = page.querySelector<HTMLElement>('.astrid-chat-surface')!;
  const assembly = card.parentElement!;
  const panel = page.querySelector<HTMLElement>('.j-messenger')!;
  const strip = page.querySelector<HTMLElement>('.astrid-timeline-surface')!;
  Object.defineProperties(card, { offsetWidth: { value: 420 }, offsetHeight: { value: 350 } });
  Object.defineProperty(assembly, 'offsetWidth', { value: 420 });
  assembly.getBoundingClientRect = () => new DOMRect(30, 200, 336, 280);
  strip.getBoundingClientRect = () => new DOMRect(30, 400, 336, 80);
  panel.getBoundingClientRect = () => new DOMRect(30, 170, 340, 420);
  card.querySelector('img')!.getBoundingClientRect = () => new DOMRect(40, 210, 20, 20);
  return { page, card, panel, strip };
}

it('minimizes onto the App corner before the phone messenger leaves that same point', () => {
  const { page, card, panel, strip } = opening();
  locateConversation(page);
  expect(page.hasAttribute('data-journey-fold')).toBe(true);
  const [dx, dy] = card.style.getPropertyValue('--j-fold-to').split(' ').map(parseFloat);
  const [sx, sy] = card.style.getPropertyValue('--j-fold-size').split(' ').map(Number);
  expect(420 * 0.8 * sx).toBeCloseTo(42);
  expect(350 * 0.8 * sy).toBeCloseTo(42);
  expect(30 + (210 + dx) * 0.8).toBeCloseTo(360.96);
  expect(200 + (175 + dy) * 0.8).toBeCloseTo(477.48);
  const launch = panel.style.getPropertyValue('--j-launch');
  const offsets = Array.from(launch.matchAll(/calc\(([-.\d]+)px \+ var\(--chat-dot\)/g), (m) => Number(m[1]));
  expect(370 + offsets[0]).toBeCloseTo(360.96);
  expect(590 + offsets[1]).toBeCloseTo(477.48);

  // A second swipe during a reversal must not remeasure a travelling strip.
  panel.style.visibility = 'visible';
  strip.getBoundingClientRect = () => new DOMRect(0, 0, 10, 10);
  locateConversation(page);
  expect(panel.style.getPropertyValue('--j-launch')).toBe(launch);
});

it('clears a stale agent fold when the user has minimized to App', () => {
  const { page } = opening();
  page.dataset.journeyFold = '';
  page.dataset.audience = 'app';
  locateConversation(page);
  expect(page.hasAttribute('data-journey-fold')).toBe(false);
});

it.each([false, true])('returns the folded chat directly from the current phone dock (open: %s)', (open) => {
  const { page, card, panel } = opening();
  page.dataset.journeyFold = 'docked';
  panel.dataset.visible = 'true';
  panel.dataset.open = String(open);
  const source = document.createElement('span');
  source.className = open ? 'j-chat-frame' : 'j-chat-avatar';
  const rect = open ? new DOMRect(30, 170, 340, 420) : new DOMRect(319, 525, 48, 48);
  source.getBoundingClientRect = () => rect;
  panel.append(source);
  refitConversation(page);
  const [dx, dy] = card.style.getPropertyValue('--j-fold-to').split(' ').map(parseFloat);
  const [sx, sy] = card.style.getPropertyValue('--j-fold-size').split(' ').map(Number);
  expect(30 + (210 + dx) * 0.8).toBeCloseTo(rect.left + rect.width / 2);
  expect(200 + (175 + dy) * 0.8).toBeCloseTo(rect.top + rect.height / 2);
  expect(420 * 0.8 * sx).toBeCloseTo(rect.width);
  expect(350 * 0.8 * sy).toBeCloseTo(rect.height);
});

it.each([820, 1180, 1440])('carries the full projected chat from the editor at %ipx', (width) => {
  const { page, panel, card } = opening(width);
  page.getBoundingClientRect = () => new DOMRect(10, 4, width, 800);
  card.getBoundingClientRect = () => new DOMRect(210, 154, 370, 360);
  card.querySelector('img')!.getBoundingClientRect = () => new DOMRect(214, 161, 42, 42);
  panel.style.setProperty('--j-launch', '100px 100px');
  locateConversation(page);
  expect(page.hasAttribute('data-journey-fold')).toBe(false);
  expect(page.dataset.journeyWindow).toBe('');
  expect(panel.style.getPropertyValue('--j-launch')).toBe('');
  expect(panel.style.getPropertyValue('--j-home-right')).toBe(width - 570 + 'px');
  expect(panel.style.getPropertyValue('--j-home-bottom')).toBe('290px');
  expect(panel.style.getPropertyValue('--j-home-width')).toBe('370px');
  expect(panel.style.getPropertyValue('--j-home-height')).toBe('360px');
  expect(panel.style.getPropertyValue('--j-face-x')).toBe('25px');
  expect(panel.style.getPropertyValue('--j-face-y')).toBe('28px');

  // Reversing mid-flight must not replace the origin with a folded plate.
  panel.style.visibility = 'visible';
  card.getBoundingClientRect = () => new DOMRect(0, 0, 80, 8);
  locateConversation(page);
  expect(panel.style.getPropertyValue('--j-home-height')).toBe('360px');
  page.dataset.audience = 'app';
  locateConversation(page);
  expect(page.hasAttribute('data-journey-window')).toBe(false);
});
