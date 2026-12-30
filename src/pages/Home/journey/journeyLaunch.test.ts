// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { GENERATE } from './JourneyContext';
import { launcherOffset, launcherTimeLeft, locateConversation, moveConversation, refitConversation } from './journeyLaunch';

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
  const animate = vi.fn<(keys: Keyframe[], options: KeyframeAnimationOptions) => ReturnType<typeof motion>>()
    .mockReturnValueOnce(first).mockReturnValueOnce(second);
  frame.animate = animate as unknown as typeof frame.animate;
  return { page, home, dock, frame, child, animate, first, second };
}

it('closes around the portrait before travelling, then grows from the corner throughout a fresh return', () => {
  const { page, home, dock, frame, child, animate, first } = opening();
  locateConversation(page);
  moveConversation(frame, dock, false, true);
  expect(dock.firstChild).toBe(frame);
  expect(animate).toHaveBeenCalledOnce();
  const [keys, timing] = animate.mock.calls[0];
  const start = keys[0];
  const end = keys.at(-1)!;
  expect(start.transform).toBe('translate(-100px, -100px) scale(1, 1)');
  expect(end.transform).toBe('translate(252px, 312px) scale(1, 1)');
  expect(timing.direction).toBe('normal');
  expect(keys[1].offset).toBeLessThan(.4);
  expect(keys.length).toBeGreaterThan(2);
  for (const key of keys.slice(1)) {
    expect(key.clipPath).toBe('inset(0px 252px 312px 0px round 24px)');
    expect(key.transform).toContain('scale(1, 1)');
  }
  expect(frame.hasAttribute('data-launcher')).toBe(true);
  first.onfinish!();
  expect(frame.hasAttribute('data-launcher')).toBe(false);
  refitConversation(page);
  moveConversation(frame, home, true, true);
  expect(home.firstElementChild).toBe(frame);
  expect(frame.querySelector('input')).toBe(child);
  expect(child.value).toBe('Unsent');
  const [expansion, reverse] = animate.mock.calls[1];
  expect(expansion).toHaveLength(2);
  expect(expansion[0].clipPath).toBe('inset(0px 0px 0px 0px round 16px)');
  expect(expansion[1].clipPath).toBe(end.clipPath);
  expect(expansion[1].transform).toBe('translate(352px, 412px) scale(1, 1)');
  expect(Number(reverse.duration)).toBeGreaterThan(Number(timing.duration));
  expect(animate.mock.calls[1][1].direction).toBe('reverse');
});

it('contracts on the way to the gallery corner and retraces a partial contraction', () => {
  const { page, home, dock, frame, animate, first, second } = opening();
  locateConversation(page);
  moveConversation(frame, dock, false, true, GENERATE);
  const [keys, timing] = animate.mock.calls[0];
  const duration = Number(timing.duration);
  const seal = keys[1];
  // The frame should still be closing halfway through the journey.
  expect(Number(seal.offset)).toBeGreaterThan(.6);
  expect(duration * Number(seal.offset)).toBeGreaterThan(600);
  expect(seal.clipPath).toBe(keys.at(-1)!.clipPath);
  const travel = (key: Keyframe) => String(key.transform).match(/-?[\d.]+(?=px)/g)!.map(Number);
  for (const axis of [0, 1]) {
    const start = travel(keys[0])[axis];
    const distance = travel(keys.at(-1)!)[axis] - start;
    const fraction = (travel(seal)[axis] - start) / distance;
    expect(fraction).toBeGreaterThan(.8);
    expect(fraction).toBeLessThan(1);
  }
  Object.assign(first, { currentTime: 270 });
  expect(launcherTimeLeft(frame)).toBe(duration - 270);
  refitConversation(page);
  moveConversation(frame, home, true, true, 1);
  expect(frame.dataset.launcher).toBe('dock');
  expect(animate.mock.calls[1][0][1].offset).toBe(seal.offset);
  expect(animate.mock.calls[1][1]).toMatchObject({ duration, direction: 'reverse', delay: -duration / 2 });
  second.onfinish!();
  expect(launcherTimeLeft(frame)).toBe(0);
});

it('slows the open Agent window on the way into Generate only', () => {
  const { page, home, dock, frame, animate, first } = opening();
  dock.parentElement!.dataset.open = 'true';
  locateConversation(page);
  moveConversation(frame, dock, false, true, GENERATE);
  expect(launcherTimeLeft(frame)).toBe(0);
  first.onfinish!();
  refitConversation(page);
  moveConversation(frame, home, true, true, 1);
  expect(Number(animate.mock.calls[0][1].duration)).toBeGreaterThan(Number(animate.mock.calls[1][1].duration));
});

it('reverses a flying launcher at the current playhead and ignores stale completions', () => {
  const { page, home, dock, frame, animate, first, second } = opening();
  locateConversation(page);
  moveConversation(frame, dock, false, true);
  refitConversation(page);
  moveConversation(frame, home, true, true);
  expect(first.cancel).toHaveBeenCalledOnce();
  const [, options] = animate.mock.calls[1];
  expect(frame.dataset.launcher).toBe('fold');
  expect(options.direction).toBe('reverse');
  expect(options.delay).toBe(-Number(options.duration) / 2);
  first.onfinish!();
  expect(frame.dataset.travelling).toBe('home');
  second.onfinish!();
  expect(frame.hasAttribute('data-travelling')).toBe(false);
});

it('retraces a partial expansion instead of jumping to the start of a new fold', () => {
  const { page, home, dock, frame, animate } = opening();
  dock.appendChild(frame);
  refitConversation(page);
  moveConversation(frame, home, true, true);
  locateConversation(page);
  moveConversation(frame, dock, false, true);
  const [keys, options] = animate.mock.calls[1];
  expect(keys).toHaveLength(2);
  expect(frame.dataset.launcher).toBe('expand');
  expect(options.direction).toBe('normal');
  expect(options.delay).toBe(-Number(options.duration) / 2);
});

it('keeps a deliberately open conversation at window size through a reversal', () => {
  const { page, home, dock, frame, animate } = opening();
  dock.parentElement!.dataset.open = 'true';
  locateConversation(page);
  moveConversation(frame, dock, false, true);
  expect(frame.hasAttribute('data-launcher')).toBe(false);
  expect(animate.mock.calls[0][0]).toHaveLength(2);
  refitConversation(page);
  moveConversation(frame, home, true, true);
  expect(animate.mock.calls[1][0][0].transform).toBe('translate(50px, 50px) scale(1, 1)');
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

it('keeps the App portrait on the launcher and cancels an interrupted return', () => {
  const { page, dock } = opening();
  const panel = dock.parentElement!;
  page.dataset.audience = 'app';
  const offset = launcherOffset({ x: 341, y: 481 }, new DOMRect(30, 170, 340, 420));
  expect(offset).toBe('calc(-29px + var(--chat-dot) / 2) calc(-109px + var(--chat-dot) / 2)');
  panel.setAttribute('data-pinned', '');
  refitConversation(page);
  expect(panel.hasAttribute('data-returning')).toBe(true);
  locateConversation(page);
  expect(panel.hasAttribute('data-returning')).toBe(false);
});
