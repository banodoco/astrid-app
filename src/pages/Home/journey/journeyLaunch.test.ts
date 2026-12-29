// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { locateConversation } from './journeyLaunch';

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

it('does not fold a conversation that is already showing the full history', () => {
  const { page, panel } = opening();
  locateConversation(page, 'history');
  expect(page.hasAttribute('data-journey-fold')).toBe(false);
  panel.style.visibility = 'visible';
  panel.dataset.insideAgent = 'true';
  locateConversation(page);
  expect(page.hasAttribute('data-journey-fold')).toBe(false);
});

it('keeps the desktop title aligned with the opening avatar', () => {
  const { page, panel } = opening(1280);
  locateConversation(page);
  expect(page.hasAttribute('data-journey-fold')).toBe(false);
  expect(panel.style.getPropertyValue('--j-launch')).toBe(
    'calc(20px - var(--chat-head) / 2) calc(50px - var(--chat-head) / 2)',
  );
});
