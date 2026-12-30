// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Section } from './JourneyContext';
import { useChapterSheet } from './useChapterSheet';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function sheet() {
  const page = document.createElement('main');
  page.setAttribute('data-chapter-deck', '');
  page.setAttribute('data-chapter-turn', '');
  page.innerHTML = '<div class="j-track"><div class="j-sheet"></div><div class="j-note"></div><div class="j-page-index"></div></div>';
  const track = page.firstElementChild!;
  const root = { current: page };
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  let time = performance.now();
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    frames.set(++id, fn);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key));
  const { rerender, unmount } = renderHook(
    ({ section, animate }: { section: Section; animate: boolean }) => useChapterSheet(root, section, animate),
    { initialProps: { section: 1 as Section, animate: true } },
  );
  function position() {
    const values = [...track.querySelectorAll<HTMLElement>('*')].map(piece => piece.style.getPropertyValue('--j-turn'));
    expect(new Set(values).size).toBe(1);
    expect(track.hasAttribute('data-sheet-moving')).toBe(values[0] !== '');
    return values[0] ? Number(values[0]) : undefined;
  }
  return {
    page, frames, position, unmount,
    go: (section: Section, animate = true) => rerender({ section, animate }),
    advance: (delta: number) => {
      time += delta;
      const callbacks = Array.from(frames.values());
      frames.clear();
      act(() => callbacks.forEach(fn => fn(time)));
      return position();
    },
  };
}

it('keeps painting the return even if restoring the editor costs more than a full turn', () => {
  const s = sheet();
  s.go(2);
  for (let i = 0; i < 6; i++) s.advance(100);
  expect(s.position()).toBeUndefined();
  s.go(1);
  expect(s.position()).toBe(1);
  let previous = 1;
  for (let i = 0; i < 4; i++) {
    const current = s.advance(560)!;
    expect(current).toBeGreaterThan(0);
    expect(current).toBeLessThan(previous);
    previous = current;
  }
  expect(s.advance(560)).toBeUndefined();
  expect(s.frames.size).toBe(0);
});

it('redirects from the actual position and releases pending work on reduced motion and unmount', () => {
  const s = sheet();
  s.go(2);
  s.advance(80);
  const mid = s.advance(90)!;
  s.go(1);
  expect(s.position()).toBe(mid);
  expect(s.frames.size).toBe(1);
  expect(s.advance(16)).toBeLessThan(mid);
  s.go(1, false);
  expect(s.position()).toBeUndefined();
  expect(s.frames.size).toBe(0);
  s.go(3);
  s.unmount();
  expect(s.frames.size).toBe(0);
  expect(s.position()).toBeUndefined();
});

it('keeps the initial location, the Vision boundary and desktop changes instantaneous', () => {
  const s = sheet();
  s.page.removeAttribute('data-chapter-turn');
  s.go(4);
  s.page.setAttribute('data-chapter-turn', '');
  s.go(5);
  s.go(4);
  vi.stubGlobal('innerWidth', 1600);
  s.go(1);
  expect(s.frames.size).toBe(0);
  expect(s.position()).toBeUndefined();
});
