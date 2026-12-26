// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicAstridSkySession } from '../publicAstridSkySession';
import { chapterIds, delayFor, exampleDelay, settleDelay } from './journeyMotion';
import { useJourneyDirector } from './useJourneyDirector';

function setupDirector() {
  const root = { current: document.createElement('main') };
  chapterIds.forEach((id, index) => {
    const section = document.createElement('section');
    section.id = id;
    section.getBoundingClientRect = () => new DOMRect(0, 200 + index * 1000 - window.scrollY, 800, 1000);
    root.current.appendChild(section);
  });
  const session = {
    getSnapshot: () => ({ phone: false, reducedMotion: false }),
    setScrollProgress: vi.fn(),
    changesThemeAt: vi.fn().mockReturnValue(false),
  } as unknown as PublicAstridSkySession;
  return { root, session };
}
function enterExamples() {
  const { root, session } = setupDirector();
  const view = renderHook(({ active }) => useJourneyDirector(root, session, active, false, true), {
    initialProps: { active: true },
  });
  advance(32);
  advance(settleDelay);
  expect(view.result.current).toMatchObject({ section: 2, settled: true, step: 0, playing: true });
  return view;
}
function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe('chapter playback time', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'],
    });
    vi.stubGlobal('scrollY', 190);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('waits for a real box before measuring the pinned edge on first paint', () => {
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('innerHeight', 700);
    const { root, session } = setupDirector();
    const grid = document.createElement('section');
    grid.className = 'astrid-landing-grid';
    root.current.prepend(grid);
    const height = vi.spyOn(grid, 'offsetHeight', 'get').mockReturnValue(840);
    let resize!: (rect: DOMRect) => void;
    const Observer = window.ResizeObserver;
    window.ResizeObserver = class implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resize = (rect) => {
          const entry = { target: grid, contentRect: rect } as ResizeObserverEntry;
          callback([entry], this);
        };
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    try {
      const view = renderHook(() => useJourneyDirector(root, session, true, false, false));
      resize(new DOMRect());
      expect(height).not.toHaveBeenCalled();
      resize(new DOMRect(0, 0, 1040, 840));
      expect(height).toHaveBeenCalledOnce();
      expect(root.current.style.getPropertyValue('--j-hero-overflow')).toBe('max(0px, 840px - 100svh)');
      view.unmount();
    } finally {
      window.ResizeObserver = Observer;
    }
  });

  it('lets the hero load without measuring the story but handles a scroll before observation', () => {
    const read = vi.fn();
    for (const key of ['scrollY', 'innerWidth', 'innerHeight'] as const) {
      const value = key === 'scrollY' ? 0 : window[key];
      vi.stubGlobal(key, value);
      Object.defineProperty(window, key, {
        configurable: true,
        get: () => {
          read(key);
          return value;
        },
      });
    }
    const { root, session } = setupDirector();
    const bounds = vi.spyOn(root.current.querySelector('#extend')!, 'getBoundingClientRect');
    const view = renderHook(({ ready }) => useJourneyDirector(root, session, true, false, ready), {
      initialProps: { ready: false },
    });
    const initial = view.result.current;
    view.rerender({ ready: true });
    expect(view.result.current).toBe(initial);
    expect(read).not.toHaveBeenCalled();
    advance(32);
    expect(bounds).not.toHaveBeenCalled();

    vi.stubGlobal('scrollY', 190);
    window.dispatchEvent(new Event('scroll'));
    advance(32);
    expect(bounds).toHaveBeenCalledOnce();
    expect(view.result.current).toMatchObject({ section: 2, step: 0 });
    view.unmount();
  });

  it('approaches twilight only on the way into a different reading palette', () => {
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 1000);
    const { root, session } = setupDirector();
    const view = renderHook(({ reduced }) => useJourneyDirector(root, session, true, reduced, true), {
      initialProps: { reduced: false },
    });
    advance(32);
    const scroll = (y: number) => {
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
      return [view.result.current.section, root.current.hasAttribute('data-twilight')];
    };

    // The light holds through the first handoff. The next one changes it.
    expect(scroll(400)).toEqual([2, false]);
    expect(scroll(800)).toEqual([3, false]);
    vi.mocked(session.changesThemeAt).mockReturnValue(true);
    expect(scroll(1000)).toEqual([3, false]);
    expect(scroll(1290)).toEqual([3, true]);
    expect(session.changesThemeAt).toHaveBeenLastCalledWith(2 / 3);
    expect(scroll(1290)).toEqual([3, true]);
    expect(scroll(1260)).toEqual([3, false]);
    expect(scroll(1390)).toEqual([3, true]);
    expect(scroll(1700)).toEqual([4, false]);
    expect(scroll(1500)).toEqual([4, true]);
    expect(session.changesThemeAt).toHaveBeenLastCalledWith(1 / 3);
    expect(scroll(1460)).toEqual([3, false]);

    expect(scroll(1510)).toEqual([3, true]);
    view.rerender({ reduced: true });
    expect(root.current.hasAttribute('data-twilight')).toBe(false);
    expect(scroll(1530)).toEqual([3, false]);
    expect(scroll(3100)).toEqual([5, false]);
    view.unmount();
  });

  it('keeps the chapter light when returning to its own heading on a phone', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 1000);
    vi.stubGlobal('scrollY', 1200);
    const { root, session } = setupDirector();
    vi.mocked(session.changesThemeAt).mockReturnValue(true);
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(32);
    const scroll = (y: number) => {
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
      return [view.result.current.section, root.current.hasAttribute('data-twilight')];
    };

    // The title rests at 1200. Looking back from the text is still
    // inside this chapter, even when the previous one is a short tug away.
    expect(scroll(1480)).toEqual([3, false]);
    expect(scroll(1390)).toEqual([3, false]);
    expect(scroll(1200)).toEqual([3, false]);
    expect(scroll(1170)).toEqual([3, true]);
    expect(scroll(1200)).toEqual([3, false]);
    expect(scroll(1090)).toEqual([2, false]);
    view.unmount();
  });

  it('saves the lookup for the bottom of the phone screen and ignores a small reversal', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 1000);
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    const finale = root.current.querySelector('#vision')!;
    const scroll = (progress: number) => {
      vi.stubGlobal('scrollY', 200 + 3000 * progress);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
      return finale.hasAttribute('data-peak');
    };
    expect(scroll(0.94)).toBe(false);
    expect(view.result.current.section).toBe(5);
    expect(scroll(0.98)).toBe(true);
    expect(scroll(0.93)).toBe(true);
    expect(scroll(0.89)).toBe(false);
    expect(scroll(0.96)).toBe(false);
    expect(scroll(1)).toBe(true);
    view.unmount();
  });

  it.each(['pause', 'hidden'])('preserves the unplayed duration across %s', (reason) => {
    const view = enterExamples();
    advance(exampleDelay - 650);
    const stop = (value: boolean) => {
      if (reason === 'pause') act(() => view.result.current.pause(value));
      else view.rerender({ active: !value });
    };
    stop(true);
    advance(90000);
    expect(view.result.current.step).toBe(0);
    stop(false);
    advance(649);
    expect(view.result.current.step).toBe(0);
    advance(1);
    expect(view.result.current.step).toBe(1);
    view.unmount();
  });

  it('suspends the trim with its cursor in a hidden tab and leaves the palette running', () => {
    vi.stubGlobal('scrollY', 2200);
    const { root, session } = setupDirector();
    const stage = document.createElement('div');
    stage.className = 'j-stage';
    const timeline = document.createElement('div');
    timeline.className = 'astrid-timeline-surface';
    const clip = document.createElement('div');
    clip.dataset.actionId = 'light-study-01';
    timeline.appendChild(clip);
    root.current.append(stage, timeline);
    const transition = (target: HTMLElement, transitionProperty: string) => {
      const animation = {
        effect: { target },
        transitionProperty,
        playState: 'running',
        pause: vi.fn(() => {
          animation.playState = 'paused';
        }),
        play: vi.fn(),
      };
      return animation;
    };
    const trim = transition(clip, 'width');
    const cursor = transition(stage, 'left');
    const palette = transition(stage, 'color');
    const sky = transition(stage, '--j-phase');
    const surface = transition(timeline, 'transform');
    root.current.getAnimations = () => [trim, cursor, palette, sky, surface] as unknown as Animation[];
    const view = renderHook(({ active }) => useJourneyDirector(root, session, active, false, true), {
      initialProps: { active: true },
    });
    advance(32);
    advance(settleDelay);
    expect(view.result.current.section).toBe(4);
    view.rerender({ active: false });
    expect(trim.pause).toHaveBeenCalledOnce();
    expect(cursor.pause).toHaveBeenCalledOnce();
    expect(palette.pause).not.toHaveBeenCalled();
    expect(sky.pause).not.toHaveBeenCalled();
    expect(surface.pause).not.toHaveBeenCalled();
    view.rerender({ active: true });
    expect(trim.play).toHaveBeenCalledOnce();
    expect(cursor.play).toHaveBeenCalledOnce();
    view.unmount();
  });

  it('carries the previous mix through multiple passes until a replay or comparison', () => {
    vi.stubGlobal('scrollY', 2200);
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(32);
    advance(settleDelay);
    const advancePastMix = () => {
      for (let step = view.result.current.step; step <= 12; step++) {
        expect(view.result.current.step).toBe(step);
        advance(delayFor(4, step));
      }
      expect(view.result.current).toMatchObject({ step: 7, repeatingMix: true });
    };
    expect(view.result.current.repeatingMix).toBe(false);
    advancePastMix();
    advancePastMix();
    act(() => view.result.current.compareEdit(6));
    expect(view.result.current).toMatchObject({ step: 6, repeatingMix: false });
    act(() => view.result.current.pause(false));
    advancePastMix();
    act(() => view.result.current.replay(4));
    expect(view.result.current).toMatchObject({ step: 0, repeatingMix: false });
    view.unmount();
  });

  it('holds a chosen comparison frame and continues the edit from there', () => {
    vi.stubGlobal('scrollY', 2200);
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(32);
    advance(settleDelay);
    expect(view.result.current.section).toBe(4);
    act(() => view.result.current.compareEdit(4));
    advance(60000);
    expect(view.result.current).toMatchObject({ paused: true, playing: false, step: 4 });
    act(() => view.result.current.compareEdit(6));
    expect(view.result.current.step).toBe(6);
    act(() => view.result.current.compareEdit(4));
    act(() => view.result.current.pause(false));
    advance(2200);
    expect(view.result.current).toMatchObject({ paused: false, playing: true, step: 5 });
    view.unmount();
  });

  it('pins a manual selection and gives a replay its own full duration', () => {
    const view = enterExamples();
    advance(exampleDelay - 100);
    act(() => view.result.current.select(1));
    advance(60000);
    expect(view.result.current.step).toBe(1);
    act(() => view.result.current.replay(2));
    advance(exampleDelay - 1);
    expect(view.result.current.step).toBe(0);
    advance(1);
    expect(view.result.current.step).toBe(1);
    view.unmount();
  });

  it('publishes the pinned edge before the panels measure, even while chapter selection waits for WebKit', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    const { root, session } = setupDirector();
    const grid = document.createElement('section');
    grid.className = 'astrid-landing-grid';
    root.current.prepend(grid);
    const height = vi.spyOn(grid, 'offsetHeight', 'get').mockReturnValue(844);
    const edge = () => root.current.style.getPropertyValue('--j-hero-overflow');
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(32);
    expect(view.result.current.section).toBe(2);
    expect(edge()).toBe('');

    vi.stubGlobal('innerWidth', 844);
    vi.stubGlobal('innerHeight', 390);
    height.mockReturnValue(881);
    window.dispatchEvent(new Event('resize'));
    expect(edge()).toBe('max(0px, 881px - 100svh)');

    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    height.mockReturnValue(844);
    window.dispatchEvent(new Event('resize'));
    expect(edge()).toBe('');
    view.unmount();
  });

  it.each([
    ['Edit', 2208, 4],
    ['the hero', 0, 1],
  ] as const)('keeps a jump to %s made while a new viewport is settling', (_, destination, section) => {
    vi.stubGlobal('innerWidth', 320);
    vi.stubGlobal('innerHeight', 568);
    vi.stubGlobal('scrollY', 2905);
    const scrollTo = vi.fn(({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    vi.stubGlobal('scrollTo', scrollTo);
    const { root, session } = setupDirector();
    let positions = [740, 1288, 1984, 2905];
    chapterIds.forEach((id, i) => {
      root.current.querySelector('#' + id)!.getBoundingClientRect = () =>
        new DOMRect(0, positions[i] - window.scrollY, window.innerWidth, window.innerHeight);
    });
    const view = renderHook(() => useJourneyDirector(root, session, true, true, true));
    advance(32);
    expect(view.result.current.section).toBe(5);

    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    window.dispatchEvent(new Event('resize'));
    advance(16);
    positions = [925, 1540, 2208.25, 3277];
    vi.stubGlobal('scrollY', destination);
    window.dispatchEvent(new Event('scroll'));
    advance(32);
    expect(window.scrollY).toBe(destination);
    expect(view.result.current.section).toBe(section);
    view.unmount();
  });

  it('keeps the editor in view when the first layout already has the phone anchors', () => {
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('scrollY', 2862);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', Math.floor(top ?? 0)));
    const { root, session } = setupDirector();
    let anchors = [252, 1557, 2862, 4167];
    chapterIds.forEach((id, i) => {
      root.current.querySelector('#' + id)!.getBoundingClientRect = () =>
        new DOMRect(0, anchors[i] - window.scrollY, window.innerWidth, window.innerHeight);
    });
    const view = renderHook(() => useJourneyDirector(root, session, true, true, true));
    advance(32);
    expect(view.result.current.section).toBe(4);

    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    anchors = [185.69, 1155.63, 2207.95, 3277.17];
    window.dispatchEvent(new Event('resize'));
    advance(16);
    expect(window.scrollY).toBe(2207);
    // A later layout can still refine the anchor before choosing a chapter.
    anchors = [245, 1200, 2240, 3310];
    advance(32);
    expect(window.scrollY).toBe(2240);
    expect(view.result.current.section).toBe(4);
    view.unmount();
  });

  it('distinguishes a browser clamping to the new page bottom from a fresh jump', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 2200);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, true, true));
    advance(32);
    expect(view.result.current.section).toBe(4);

    vi.stubGlobal('innerWidth', 844);
    vi.stubGlobal('innerHeight', 390);
    window.dispatchEvent(new Event('resize'));
    advance(16);
    chapterIds.forEach((id, i) => {
      root.current.querySelector('#' + id)!.getBoundingClientRect = () =>
        new DOMRect(0, 400 + i * 560 - window.scrollY, 844, 390);
    });
    vi.stubGlobal('scrollY', 2080);
    advance(32);
    expect(window.scrollY).toBe(1520);
    expect(view.result.current.section).toBe(4);
    view.unmount();
  });

  it.each([
    { offset: 0, round: Math.round, mode: 'nearest pixel' },
    { offset: 65, round: Math.round, mode: 'nearest pixel' },
    { offset: 65, round: Math.floor, mode: 'whole pixels below the target' },
  ])('keeps Edit through a landscape resize at +$offset px ($mode)', ({ offset, round }) => {
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('scrollY', 2862 + offset);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', round(top ?? 0)));
    const { root, session } = setupDirector();
    const desktop = [252, 1557, 2862, 4167];
    const compact = [577.02, 1296.5, 2078.58, 2856.33];
    let anchors = desktop;
    chapterIds.forEach((id, i) => {
      root.current.querySelector('#' + id)!.getBoundingClientRect = () =>
        new DOMRect(0, anchors[i] - window.scrollY, window.innerWidth, window.innerHeight);
    });
    const view = renderHook(() => useJourneyDirector(root, session, true, true, true));
    advance(32);
    function resize(width: number, height: number, next: number[]) {
      vi.stubGlobal('innerWidth', width);
      vi.stubGlobal('innerHeight', height);
      window.dispatchEvent(new Event('resize'));
      advance(16);
      anchors = next;
      vi.stubGlobal('scrollY', Math.min(window.scrollY, round(anchors[3])));
      advance(32);
      expect(view.result.current.section).toBe(4);
    }

    // Browsers round the fractional anchor on the shorter page. That fraction
    // must not accumulate as reading progress when the layout changes back.
    for (let i = 0; i < 3; i++) {
      resize(844, 390, compact);
      expect(window.scrollY).toBe(round(offset === 0 ? 2078.58 : 2125.92));
      resize(1440, 900, desktop);
      expect(Math.abs(window.scrollY - (2862 + offset))).toBeLessThanOrEqual(1);
    }
    view.unmount();
  });

  it('carries a manual choice through rotation without taking over ordinary scrolling', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 275);
    const scrollTo = vi.fn(({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    vi.stubGlobal('scrollTo', scrollTo);
    const { root, session } = setupDirector();
    let layoutHeight = window.innerHeight;
    chapterIds.forEach((id, i) => {
      root.current.querySelector('#' + id)!.getBoundingClientRect = () => {
        const top = layoutHeight > 500 ? 200 + i * 1200 : 600 + i * 800;
        return new DOMRect(0, top - window.scrollY, 390, 800);
      };
    });
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(32);
    act(() => view.result.current.select(1));
    function resize(width: number, height: number) {
      vi.stubGlobal('innerWidth', width);
      vi.stubGlobal('innerHeight', height);
      window.dispatchEvent(new Event('resize'));
      // The first resize frame can still expose the previous CSS layout.
      advance(16);
      layoutHeight = height;
      advance(16);
    }
    resize(844, 390);
    expect(window.scrollY).toBeGreaterThan(600);
    expect(view.result.current).toMatchObject({ section: 2, step: 1, playing: false });
    resize(390, 844);
    expect(window.scrollY).toBeCloseTo(275);
    expect(view.result.current).toMatchObject({ section: 2, step: 1, playing: false });
    resize(390, 770);
    expect(scrollTo).toHaveBeenCalledTimes(2);
    vi.stubGlobal('scrollY', 0);
    window.dispatchEvent(new Event('scroll'));
    advance(32);
    expect(view.result.current.section).toBe(1);
    view.unmount();
  });
});
