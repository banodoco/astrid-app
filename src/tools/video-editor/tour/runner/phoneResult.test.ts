import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { phoneResultOffset, usePhoneResultOffset } from './phoneResult';

const preview = { x: 7, y: 148, width: 376, height: 217 };
const row = { x: 7, y: 449, width: 359, height: 48 };
const result = [row, preview];

describe('phone result layout', () => {
  it('leaves the preview and row still when folded and clears the expanded card above them', () => {
    expect(phoneResultOffset(result, 141, 844, false)).toBe(0);
    const shift = phoneResultOffset(result, 213, 844, true);
    expect(preview.y + shift).toBe(8 + 213 + 8);
    expect(row.y + row.height + shift).toBeLessThan(844);
  });

  it('makes space underneath the row even on a short phone, without clipping the picture', () => {
    const shift = phoneResultOffset(result, 141, 576, false);
    expect(row.y + row.height + shift + 8 + 141).toBe(576 - 8);
    expect(preview.y + shift).toBeGreaterThan(0);
  });

  it('moves a gallery only when there is too little space above it', () => {
    const gallery = { x: 0, y: 184, width: 375, height: 325 };
    expect(phoneResultOffset([gallery], 233, 667, true)).toBe(65);
    expect(phoneResultOffset([{ ...gallery, y: 361 }], 233, 844, true)).toBe(0);
    expect(phoneResultOffset([], 233, 844, true)).toBe(0);
  });

  it('keeps the editor and spotlight together throughout a partial fold and restores the editor on exit', () => {
    const shell = document.createElement('main');
    shell.dataset.shellLayout = 'touch';
    shell.innerHTML = '<div data-editor-tour="preview"></div>';
    document.body.append(shell);
    const host = { current: document.createElement('div') };
    host.current.innerHTML = '<div data-editor-tour-details="open"><div></div></div>';
    const details = host.current.firstElementChild as HTMLElement;
    Object.defineProperty(details.firstElementChild, 'scrollHeight', { value: 72 });
    Object.defineProperty(details, 'offsetHeight', { value: 20 });
    const view = renderHook(({ height }) => usePhoneResultOffset(host, 'step', { key: 'step', width: 366, height }, result, false), { initialProps: { height: 161 } });
    try {
      expect(view.result.current).toBe(81);
      expect(shell.dataset.editorTourRest).toBe('in');
      expect(shell.style.getPropertyValue('--tour-result-offset')).toBe('81px');
      details.dataset.editorTourDetails = 'folded';
      act(() => view.rerender({ height: 161 }));
      expect(view.result.current).toBe(0);
      expect(shell.style.getPropertyValue('--tour-result-offset')).toBe('0px');
      view.unmount();
      expect(shell.style.getPropertyValue('--tour-result-offset')).toBe('');
      expect(shell.dataset.editorTourRest).toBeUndefined();
    } finally {
      shell.remove();
    }
  });
});
