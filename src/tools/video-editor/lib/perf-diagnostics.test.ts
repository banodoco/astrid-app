// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootDiagnostics, EffectLoopDetector, MemoryPressureDetector, RenderStormDetector } from './perf-diagnostics.ts';
import { useEffectDiagnostic, useRenderDiagnostic } from '../hooks/usePerfDiagnostics.ts';

const ownStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');

afterEach(() => {
  vi.restoreAllMocks();
  if (ownStorage) Object.defineProperty(window, 'localStorage', ownStorage);
  else Reflect.deleteProperty(window, 'localStorage');
  MemoryPressureDetector.stop();
});

function blockStorage() {
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get() { throw new DOMException('denied', 'SecurityError'); },
  });
}

describe('perf diagnostics with browser storage', () => {
  it('stay off, and never throw, when reading the storage property itself is refused', () => {
    blockStorage();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    // The editor provider calls these on every render of every editor surface.
    const { result } = renderHook(() => {
      useRenderDiagnostic('VideoEditorProvider');
      return useEffectDiagnostic('effect');
    });
    expect(() => {
      for (let index = 0; index < 40; index += 1) {
        RenderStormDetector.track('storm');
        EffectLoopDetector.track('loop');
        result.current();
      }
      bootDiagnostics();
      MemoryPressureDetector.track();
    }).not.toThrow();
    expect(log).not.toHaveBeenCalled();
  });

  it('stay off when reading the stored flag is refused', () => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: { getItem() { throw new DOMException('denied', 'SecurityError'); } },
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (let index = 0; index < 40; index += 1) RenderStormDetector.track('storm-2');
    expect(log).not.toHaveBeenCalled();
  });

  it('report a render storm once the person turned them on', () => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: { getItem: (key: string) => (key === 'astrid:perf-diagnostics' ? '1' : null) },
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (let index = 0; index < 40; index += 1) RenderStormDetector.track('storm-3');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('render-storm: storm-3'));
  });
});
