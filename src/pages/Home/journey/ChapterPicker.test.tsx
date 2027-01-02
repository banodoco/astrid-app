// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChapterPicker } from './ChapterPicker';

const OriginalObserver = window.ResizeObserver;

afterEach(() => {
  cleanup();
  window.ResizeObserver = OriginalObserver;
  vi.restoreAllMocks();
});

it('aligns the chapter marks in the first resize delivery without forcing an extra layout on mount', () => {
  let resize!: () => void;
  window.ResizeObserver = class implements ResizeObserver {
    constructor(callback: ResizeObserverCallback) { resize = () => callback([], this); }
    unobserve() {}
    observe() {}
    disconnect() {}
  };
  const bounds = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.matches('.j-sheet') ? new DOMRect(10, 17, 430, 138) : new DOMRect(240, 40, 170, 52);
  });
  const {container} = render(
    <main className="astrid-public-site">
      <div className="j-sheet"><span className="astrid-hero-subtitle" style={{ fontSize: 20, lineHeight: '28px' }} /></div>
      <ChapterPicker section={1} onChoose={() => {}} />
    </main>,
  );
  expect(bounds).not.toHaveBeenCalled();
  resize();
  expect(bounds).toHaveBeenCalledTimes(2);
  const marks = container.querySelector<HTMLElement>('.j-chapter-trigger')!;
  expect(parseFloat(marks.style.getPropertyValue('--marks-top'))).toBeCloseTo(28.7);
});
