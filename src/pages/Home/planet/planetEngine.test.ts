import { describe, expect, it, vi } from 'vitest';
import { initPlanetEngine } from './planetEngine';

describe('desktop Vision handoff', () => {
  it.each(['load', 'resume'])('recovers a completed frame before %s without another render', boundary => {
    const host = document.createElement('div');
    const onReady = vi.fn();
    const engine = initPlanetEngine(host, {
      onReady, onLost: vi.fn(), onStudio: vi.fn(), onTimeChange: vi.fn(),
    }, { hours: 10, times: { sunrise: 6, sunset: 19 } });
    const frame = host.querySelector('iframe')!;
    const scene = document.implementation.createHTMLDocument();
    const source = { postMessage: vi.fn() };
    Object.defineProperties(frame, {
      contentDocument: { value: scene },
      contentWindow: { value: source },
    });
    try {
      if (boundary === 'resume') {
        frame.dispatchEvent(new Event('load'));
        engine.setPaused(true);
      }
      scene.documentElement.dataset.drawn = '';
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'living-planet:ready' }, source: source as unknown as Window, origin: location.origin,
      }));
      expect(onReady).not.toHaveBeenCalled();
      if (boundary === 'load') frame.dispatchEvent(new Event('load'));
      else engine.setPaused(false);
      expect(onReady).toHaveBeenCalledTimes(1);
    } finally {
      engine.dispose();
    }
  });
});
