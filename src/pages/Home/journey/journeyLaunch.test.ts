// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { locateConversation, moveConversation, refitConversation } from './journeyLaunch';

afterEach(() => {
  document.body.replaceChildren();
});

function opening() {
  const page = document.createElement('main');
  document.body.append(page);
  page.dataset.audience = 'agent';
  page.innerHTML = `
    <div class="astrid-chat-surface">
      <div class="j-chat-frame"><span class="j-chat-avatar"></span><input /></div>
    </div>
    <aside class="j-messenger" data-open="false"><div class="j-inbox"></div></aside>`;
  const home = page.querySelector<HTMLElement>('.astrid-chat-surface')!;
  const frame = page.querySelector<HTMLElement>('.j-chat-frame')!;
  const dock = page.querySelector<HTMLElement>('.j-inbox')!;
  const child = frame.querySelector('input')!;
  child.value = 'Unsent';
  const homeRect = new DOMRect(100, 100, 300, 360);
  const dockRect = new DOMRect(200, 200, 300, 360);
  dock.getBoundingClientRect = () => dockRect;
  frame.getBoundingClientRect = () => frame.parentElement === home ? homeRect : dockRect;
  frame.querySelector('span')!.getBoundingClientRect = () => new DOMRect(452, 512, 48, 48);
  Object.defineProperties(frame, { offsetWidth: { value: 300 }, offsetHeight: { value: 360 } });
  const motion = () => ({
    cancel: vi.fn(), effect: { getComputedTiming: () => ({ progress: 0.5 }) },
    onfinish: null as (() => void) | null,
  });
  const first = motion();
  const second = motion();
  const animate = vi.fn<(keys: Keyframe[]) => ReturnType<typeof motion>>()
    .mockReturnValueOnce(first).mockReturnValueOnce(second);
  frame.animate = animate as unknown as typeof frame.animate;
  return { page, home, dock, frame, child, animate, first, second };
}

it('keeps the same window and draft, moving only its transform and crop', () => {
  const { page, home, dock, frame, child, animate, first } = opening();
  locateConversation(page);
  moveConversation(frame, dock, false, true);
  expect(dock.firstChild).toBe(frame);
  expect(animate).toHaveBeenCalledOnce();
  const [start, end] = animate.mock.calls[0][0];
  expect(start.transform).toBe('translate(-100px, -100px) scale(1, 1)');
  expect(end.transform).toBe('translate(252px, 312px) scale(1, 1)');
  expect(Object.keys(start).sort()).toEqual(['clipPath', 'transform']);
  first.onfinish!();
  refitConversation(page);
  moveConversation(frame, home, true, true);
  expect(home.firstElementChild).toBe(frame);
  expect(frame.querySelector('input')).toBe(child);
  expect(child.value).toBe('Unsent');
  expect(animate.mock.calls[1][0][0].transform).toBe('translate(352px, 412px) scale(1, 1)');
});

it('picks up a reversal at the current crop and ignores stale completions', () => {
  const { page, home, dock, frame, animate, first, second } = opening();
  locateConversation(page);
  moveConversation(frame, dock, false, true);
  refitConversation(page);
  moveConversation(frame, home, true, true);
  expect(first.cancel).toHaveBeenCalledOnce();
  expect(animate.mock.calls[1][0][0].transform).toBe('translate(176px, 206px) scale(1, 1)');
  first.onfinish!();
  expect(frame.dataset.travelling).toBe('home');
  second.onfinish!();
  expect(frame.hasAttribute('data-travelling')).toBe(false);
});

it('places the frame directly with reduced motion or no visible source', () => {
  const { page, home, dock, frame, animate } = opening();
  locateConversation(page);
  moveConversation(frame, dock, false, false);
  expect(frame.parentElement).toBe(dock);
  moveConversation(frame, home, true, true);
  expect(frame.parentElement).toBe(home);
  expect(animate).not.toHaveBeenCalled();
});

it('keeps the App launcher as the source for an App departure', () => {
  const { page, dock } = opening();
  const panel = dock.parentElement!;
  page.dataset.audience = 'app';
  panel.style.visibility = 'hidden';
  panel.getBoundingClientRect = () => new DOMRect(30, 170, 340, 420);
  const button = document.createElement('button');
  button.className = 'astrid-agent-launcher';
  button.getBoundingClientRect = () => new DOMRect(320, 460, 42, 42);
  page.append(button);
  locateConversation(page);
  expect(panel.style.getPropertyValue('--j-launch')).toBe('calc(-29px + var(--chat-dot) / 2) calc(-109px + var(--chat-dot) / 2)');
});
