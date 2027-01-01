// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicAstridSkySession } from '../publicAstridSkySession';
import { EDIT, EXTEND, GENERATE } from './JourneyContext';
import { chapterIds, delayFor, exampleDelay, settleDelay, slideshowDelay, stillsReady } from './journeyMotion';
import { useJourneyDirector } from './useJourneyDirector';

// These contacts are already owned by the browser's native scroll.
function nativeContact(target: Element) {
  return (type: string, y = 752) => {
    const finger = { identifier: 1, clientX: 286, clientY: y };
    return target.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), {
      touches: type === 'touchend' ? [] : [finger],
      changedTouches: [finger],
    }));
  };
}

function setupDirector(phone = false) {
  const root = { current: document.createElement('main') };
  chapterIds.forEach((id, index) => {
    const section = document.createElement('section');
    section.id = id;
    section.getBoundingClientRect = () => new DOMRect(0, 200 + index * 1000 - window.scrollY, 800, 1000);
    root.current.appendChild(section);
  });
  const session = {
    getSnapshot: () => ({ phone, reducedMotion: false }),
    setJourneyFocus: vi.fn(),
  } as unknown as PublicAstridSkySession;
  return { root, session };
}
function enterExamples() {
  vi.stubGlobal('scrollY', 2200);
  const { root, session } = setupDirector();
  const view = renderHook(({ active }) => useJourneyDirector(root, session, active, false, true), {
    initialProps: { active: true },
  });
  advance(32);
  advance(settleDelay);
  expect(view.result.current).toMatchObject({ section: EXTEND, settled: true, step: 0, playing: true });
  return view;
}
function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe('stacked chapter deck', () => {
  function setupDeck() {
    const { root, session } = setupDirector(true);
    const track = document.createElement('div');
    track.className = 'j-track';
    const playhead = document.createElement('div');
    playhead.className = 'j-page-rule';
    playhead.append(document.createElement('i'));
    const finale = root.current.querySelector<HTMLElement>('#vision')!;
    finale.className = 'j-finale';
    track.append(playhead, ...Array.from(root.current.children).slice(0, -1));
    root.current.prepend(track);
    return { root, session, track, playhead: playhead.firstElementChild as HTMLElement, finale };
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('scrollTo', vi.fn(({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top)));
    history.replaceState(null, '', '/');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    history.replaceState(null, '', '/');
  });

  it('measures safe areas before committing the phone deck and keeps the measured inset', () => {
    const { root, session } = setupDeck();
    const page = root.current;
    page.style.setProperty('--j-browser-inset', '18px');
    page.style.setProperty('--j-browser-svh', '7.9px');
    const width = vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(390);
    const computed = window.getComputedStyle;
    const readings: boolean[] = [];
    vi.stubGlobal('getComputedStyle', (element: Element) => {
      if (element === page) readings.push(page.hasAttribute('data-chapter-deck'));
      return computed.call(window, element);
    });
    try {
      renderHook(() => useJourneyDirector(root, session, true, true, true));
      expect(readings).toEqual([false]);
      expect(page.hasAttribute('data-chapter-deck')).toBe(true);
      expect(page.dataset.phoneFit).toBe('tall');
      expect(page.style.getPropertyValue('--j-held-inset')).toBe('18px');
      expect(page.style.getPropertyValue('--j-held-svh')).toBe('7.9px');
      page.style.setProperty('--j-browser-inset', '0px');
      act(() => window.dispatchEvent(new Event('resize')));
      expect(page.style.getPropertyValue('--j-held-inset')).toBe('18px');
    } finally {
      width.mockRestore();
    }
  });

  it('resolves even a long swipe once on release and ignores a physical scroll offset', () => {
    const { root, session, track, playhead, finale } = setupDeck();
    const view = renderHook(() => useJourneyDirector(root, session, true, true, true));
    const touch = (type: string, y: number) => {
      const finger = { identifier: 1, clientX: 120, clientY: y };
      track.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        touches: type === 'touchend' ? [] : [finger],
        changedTouches: [finger],
      }));
    };

    expect(root.current.hasAttribute('data-chapter-deck')).toBe(true);
    expect(finale.inert).toBe(true);
    act(() => {
      touch('touchstart', 790);
      touch('touchmove', 60);
    });
    expect(view.result.current.section).toBe(1);
    expect(location.hash).toBe('');
    expect(playhead.style.getPropertyValue('--read')).toBe('0%');
    act(() => touch('touchend', 60));
    expect(view.result.current.section).toBe(GENERATE);
    expect(location.hash).toBe('#generate');
    expect(playhead.style.getPropertyValue('--read')).toBe('25%');

    act(() => {
      view.result.current.moveChapter(1, 1);
      vi.stubGlobal('scrollY', 3100);
      window.dispatchEvent(new Event('scroll'));
    });
    advance(128);
    expect(view.result.current.section).toBe(GENERATE);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(location.hash).toBe('#generate');
  });

  it('keeps a trackpad flick to one step on narrow screens and ignores zoom and reading gestures', () => {
    const { root, session, track } = setupDeck();
    const thread = document.createElement('div');
    thread.className = 'j-messenger';
    thread.dataset.open = 'true';
    track.appendChild(thread);
    document.body.appendChild(root.current);
    const view = renderHook(() => useJourneyDirector(root, session, true, true, true));
    const wheel = (deltaY: number, target = track, options: WheelEventInit = {}) => {
      act(() => { target.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY, ...options })); });
    };
    wheel(100, thread);
    wheel(90, track, { ctrlKey: true });
    wheel(50, track, { deltaX: 60 });
    expect(view.result.current.section).toBe(1);
    for (const delta of [15, 28, 93, 120, 80, 60, 33, 10]) wheel(delta);
    expect(view.result.current.section).toBe(GENERATE);
    wheel(-65);
    root.current.remove();
    expect(view.result.current.section).toBe(1);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('opens a fragment directly, restores history and moves between the deck and the desktop anchor', () => {
    const { root, session, finale } = setupDeck();
    history.replaceState(null, '', '#vision');
    const view = renderHook(() => useJourneyDirector(root, session, true, true, true));
    expect(view.result.current.section).toBe(5);
    expect(finale.inert).toBe(false);
    expect(root.current.hasAttribute('data-chapter-turn')).toBe(false);
    expect(scrollTo).not.toHaveBeenCalled();

    act(() => {
      history.replaceState(null, '', '#edit');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(view.result.current.section).toBe(EDIT);
    expect(finale.inert).toBe(true);
    expect(scrollTo).not.toHaveBeenCalled();

    act(() => {
      vi.stubGlobal('innerWidth', 1440);
      window.dispatchEvent(new Event('resize'));
    });
    advance(64);
    expect(root.current.hasAttribute('data-chapter-deck')).toBe(false);
    expect(finale.inert).toBe(false);
    expect(view.result.current.section).toBe(EDIT);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 1200, behavior: 'instant' });

    vi.mocked(scrollTo).mockClear();
    act(() => {
      vi.stubGlobal('innerWidth', 820);
      window.dispatchEvent(new Event('resize'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', cancelable: true }));
    });
    expect(root.current.hasAttribute('data-chapter-deck')).toBe(true);
    expect(view.result.current.section).toBe(EXTEND);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});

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

  it('passes over intermediate desktop examples in a flick and drops a reversal before it starts', () => {
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('scrollTo', vi.fn());
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    const frame = (y: number) => {
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      advance(16);
      return view.result.current.section;
    };
    advance(48);
    expect([250, 560, 560, 900, 1400, 1920, 2180].map(frame)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    advance(32);
    expect(view.result.current.section).toBe(EXTEND);
    expect(root.current.dataset.journeyFrom).toBe('1');
    expect([1650, 1180, 790, 395, 830, 1420, 1960].map(frame)).toEqual([4, 4, 4, 4, 4, 4, 4]);
    advance(32);
    expect(root.current.dataset.journeyFrom).toBe('1');
    expect(scrollTo).not.toHaveBeenCalled();
    // Ordinary wheel travel takes effect on the first frame across the line.
    for (let y = 1930; y >= 1630; y -= 30) frame(y);
    expect(view.result.current.section).toBe(EXTEND);
    expect(frame(1600)).toBe(EDIT);
    expect(frame(1630)).toBe(EDIT);
    view.unmount();
  });

  it('hands off during ordinary wheel ticks without waiting for a quiet wheel', () => {
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('scrollTo', vi.fn());
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(48);
    const wheel = (y: number) => {
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: y - window.scrollY }));
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
      return view.result.current.section;
    };
    expect([80, 160, 240, 320, 400, 480].map(wheel)).toEqual([1, 2, 2, 2, 2, 2]);
    // The handoff begins before the next heading reaches the centre.
    expect(wheel(560)).toBe(EDIT);
    expect(root.current.dataset.journeyFrom).toBe('2');
    expect(wheel(530)).toBe(EDIT);
    expect(scrollTo).not.toHaveBeenCalled();
    view.unmount();
  });

  it('distinguishes a deliberate turn during the first glide from a small trackpad wobble', () => {
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    const { root, session } = setupDirector();
    const anchors = [900, 1656, 2412, 3384];
    const centers = [801, 1557, 2313];
    chapterIds.forEach((id, i) => {
      const section = root.current.querySelector('#' + id)!;
      section.getBoundingClientRect = () => new DOMRect(0, anchors[i] - scrollY, 800, 900);
      if (i === 3) return;
      const note = document.createElement('div');
      note.className = 'j-note';
      note.getBoundingClientRect = () => new DOMRect(0, centers[i] + 300 - scrollY, 260, 300);
      section.append(note);
    });
    document.body.append(root.current);
    const scroll = (y: number) => {
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
    };
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => scroll(top!));
    const wheelTo = (y: number) => {
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: y - scrollY }));
      scroll(y);
    };
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    try {
      advance(48);
      wheelTo(108);
      advance(180);
      expect(view.result.current.section).toBe(GENERATE);
      expect(scrollY).toBeGreaterThan(180);
      expect(scrollY).toBeLessThan(700);
      // The old departure was still the opening. Even returning to
      // 37 px (one pixel past its exit margin) pulled us to 801 px.
      wheelTo(37);
      advance(900);
      expect(view.result.current.section).toBe(1);
      expect(scrollY).toBe(0);
      wheelTo(108);
      advance(32);
      wheelTo(scrollY - 23);
      advance(900);
      expect(view.result.current.section).toBe(GENERATE);
      expect(scrollY).toBe(801);
    } finally {
      view.unmount();
      root.current.remove();
    }
  });

  it('skips examples across missed scroll frames in a diagonal trackpad flick', () => {
    vi.stubGlobal('scrollY', 1);
    vi.stubGlobal('innerWidth', 1728);
    vi.stubGlobal('innerHeight', 1117);
    vi.stubGlobal('scrollTo', vi.fn());
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    const wheel = (y: number, deltaY: number, wait: number) => {
      window.dispatchEvent(new WheelEvent('wheel', { deltaX: 40, deltaY }));
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      advance(wait);
      return view.result.current.section;
    };
    advance(48);
    // At the top, resizing leaves fresh measurements for the first wheel.
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('innerHeight', 975);
    window.dispatchEvent(new Event('resize'));
    advance(48);
    // The compositor can deliver a new wheel batch before its scroll offset.
    expect(wheel(130, 350, 112)).toBe(1);
    expect(wheel(810, 450, 64)).toBe(1);
    expect(wheel(1720, -320, 48)).toBe(1);
    expect(wheel(1040, -550, 64)).toBe(1);
    expect(wheel(0, -290, 16)).toBe(1);
    advance(128);
    expect(wheel(86, 20, 32)).toBe(1);
    expect(wheel(105, 19, 16)).toBe(GENERATE);
    expect(wheel(1800, 620, 160)).toBe(EXTEND);
    expect(root.current.dataset.journeyFrom).toBe('2');
    // WebKit can publish the first offset after the input window expires.
    window.dispatchEvent(new WheelEvent('wheel', { deltaY: -1800 }));
    advance(192);
    vi.stubGlobal('scrollY', 700);
    window.dispatchEvent(new Event('scroll'));
    advance(96);
    expect(view.result.current.section).toBe(EXTEND);
    expect(wheel(0, -50, 16)).toBe(1);
    expect(scrollTo).not.toHaveBeenCalled();
    view.unmount();
  });

  it('keeps the active phone example between snap stops, then accepts the next tap immediately', () => {
    const initial = location.href;
    const state = history.state;
    const style = document.documentElement.style;
    const original = style.scrollSnapType;
    style.scrollSnapType = 'y mandatory';
    vi.stubGlobal('scrollY', 200);
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    const { root, session } = setupDirector(true);
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    try {
      advance(32);
      for (const y of [790, 1310, 1910]) {
        vi.stubGlobal('scrollY', y);
        window.dispatchEvent(new Event('scroll'));
        advance(16);
        expect(view.result.current.section).toBe(GENERATE);
      }
      act(() => view.result.current.moveChapter(1));
      expect(view.result.current.section).toBe(EDIT);
      advance(96);
      expect(window.scrollY).toBe(1200);
      expect(view.result.current.section).toBe(EDIT);
    } finally {
      view.unmount();
      style.scrollSnapType = original;
      history.replaceState(state, '', initial);
    }
  });

  it('does not open intervening examples on a smooth desktop return home', () => {
    const initial = location.href;
    const state = history.state;
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('scrollTo', vi.fn());
    const view = enterExamples();
    try {
      act(() => view.result.current.goHome());
      expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
      for (const y of [1450, 860, 410, 60]) {
        vi.stubGlobal('scrollY', y);
        advance(16);
        expect(view.result.current.section).toBe(EXTEND);
      }
      vi.stubGlobal('scrollY', 0);
      advance(16);
      expect(view.result.current.section).toBe(1);
    } finally {
      view.unmount();
      history.replaceState(state, '', initial);
    }
  });

  it('lets native Home and End skip a chapter even across a pause, until the reader intervenes', () => {
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('scrollTo', vi.fn());
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    const scroll = (y: number) => {
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      advance(120);
      return view.result.current.section;
    };
    advance(32);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    expect(scroll(610)).toBe(1);
    expect(scroll(3200)).toBe(5);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }));
    expect(scroll(1400)).toBe(5);
    window.dispatchEvent(new WheelEvent('wheel'));
    advance(16);
    expect(view.result.current.section).toBe(EDIT);
    expect(scrollTo).not.toHaveBeenCalled();
    view.unmount();
  });

  it('returns from a jump over Extend to its first tool or the last selection', () => {
    vi.stubGlobal('scrollY', 3200);
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    const jump = (y: number) => {
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
    };
    advance(32);
    expect(view.result.current.section).toBe(5);
    advance(30000);
    jump(2200);
    expect(view.result.current).toMatchObject({ section: EXTEND, step: 0, playing: true });
    act(() => view.result.current.select(1));
    jump(200);
    jump(3200);
    advance(30000);
    jump(2200);
    expect(view.result.current).toMatchObject({ section: EXTEND, step: 1, playing: false });
    view.unmount();
  });

  it('goes directly to the Agent cut and releases the shortcut on a wheel gesture', () => {
    const initial = location.href;
    const state = history.state;
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('scrollTo', vi.fn());
    const { root, session } = setupDirector();
    root.current.dataset.audience = 'agent';
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    try {
      act(() => view.result.current.goToChapter(EDIT));
      expect(location.hash).toBe('#edit');
      expect(scrollTo).toHaveBeenCalledWith({ top: 1250, behavior: 'smooth' });
      vi.stubGlobal('scrollY', 200);
      act(() => window.dispatchEvent(new Event('scroll')));
      advance(32);
      expect(view.result.current).toMatchObject({ section: EDIT, step: 3 });
      act(() => window.dispatchEvent(new Event('wheel')));
      advance(32);
      expect(view.result.current).toMatchObject({ section: GENERATE, step: 0 });
    } finally {
      view.unmount();
      history.replaceState(state, '', initial);
    }
  });

  it('opens Agent’s shared Beat markers even when a restored phone has no snap stops yet', () => {
    const initial = location.href;
    const state = history.state;
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    const available = performance.now() + 180;
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => {
      if (performance.now() >= available) vi.stubGlobal('scrollY', top);
    });
    const { root, session } = setupDirector(true);
    root.current.dataset.audience = 'agent';
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    try {
      act(() => view.result.current.goToChapter(EXTEND));
      advance(320);
      expect(window.scrollY).toBe(2200);
      expect(view.result.current).toMatchObject({ section: EXTEND, step: 2 });
      expect(location.hash).toBe('#extend');
    } finally {
      view.unmount();
      history.replaceState(state, '', initial);
    }
  });

  it('keeps the chosen tool and the actual last generation on a round trip', () => {
    const view = enterExamples();
    const jump = (y: number) => {
      vi.stubGlobal('scrollY', y);
      act(() => window.dispatchEvent(new Event('scroll')));
      advance(40);
    };
    jump(2200);
    act(() => view.result.current.select(1));
    jump(200);
    expect(view.result.current).toMatchObject({ section: GENERATE, step: 0, playing: true });
    jump(1200);
    expect(view.result.current).toMatchObject({ section: EDIT, step: 0 });
    jump(200);
    expect(view.result.current).toMatchObject({ section: GENERATE, step: 0, playing: true });
    jump(2200);
    expect(view.result.current).toMatchObject({ section: EXTEND, step: 1, playing: false });
    jump(0);
    jump(2200);
    advance(settleDelay + exampleDelay + 250);
    expect(view.result.current).toMatchObject({ section: EXTEND, step: 1, playing: false });
  });

  it('lets the film strip land before the example starts when the browser misses paints', () => {
    vi.stubGlobal('scrollY', 2200);
    const { root, session } = setupDirector();
    const strip = root.current.appendChild(document.createElement('div'));
    strip.className = 'astrid-timeline-surface';
    const pose = { transitionProperty: 'transform', playState: 'running' };
    const animations = vi.fn(() => [pose, { transitionProperty: 'color', playState: 'running' }]);
    Object.defineProperty(strip, 'getAnimations', { value: animations });
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(32);
    advance(settleDelay - 64);
    expect(animations).not.toHaveBeenCalled();
    advance(exampleDelay + 600);
    expect(view.result.current).toMatchObject({ section: EXTEND, settled: false, step: 0 });
    pose.playState = 'finished';
    advance(32);
    expect(view.result.current.settled).toBe(true);
    advance(delayFor(EXTEND, 0) - 1);
    expect(view.result.current.step).toBe(0);
    advance(1);
    expect(view.result.current.step).toBe(1);
    view.unmount();
  });

  it('drops a pending arrival on reversal and skips the wait with reduced motion', () => {
    const { root, session } = setupDirector();
    const strip = root.current.appendChild(document.createElement('div'));
    strip.className = 'astrid-timeline-surface';
    const motions = vi.fn(() => [{ transitionProperty: 'transform', playState: 'running' }]);
    Object.defineProperty(strip, 'getAnimations', { value: motions });
    const view = renderHook(({ reduced }) => useJourneyDirector(root, session, true, reduced, true), {
      initialProps: { reduced: false },
    });
    advance(32);
    advance(settleDelay + 320);
    expect(view.result.current.settled).toBe(false);
    vi.stubGlobal('scrollY', 0);
    act(() => window.dispatchEvent(new Event('scroll')));
    advance(32);
    expect(view.result.current.section).toBe(1);
    motions.mockClear();
    advance(settleDelay);
    view.rerender({ reduced: true });
    vi.stubGlobal('scrollY', 1200);
    act(() => window.dispatchEvent(new Event('scroll')));
    advance(32);
    advance(1);
    expect(view.result.current).toMatchObject({ section: 3, settled: true });
    expect(motions).not.toHaveBeenCalled();
    view.unmount();
  });

  it('holds the first five shots equally long on entry and replay, including a pause', () => {
    vi.stubGlobal('scrollY', 200);
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(32);
    // The first timer begins with the print, up to one paint before
    // this check. Settling the editor must not restart that timer.
    const duration = delayFor(GENERATE, 0);
    expect(duration - stillsReady - 420).toBeGreaterThanOrEqual(2000);
    advance(settleDelay);
    advance(duration - settleDelay - 40);
    expect(view.result.current).toMatchObject({ section: GENERATE, step: 0, settled: true });
    advance(40);
    expect(view.result.current.step).toBe(1);
    act(() => view.result.current.replay(GENERATE));
    advance(730);
    act(() => view.result.current.pause(true));
    advance(duration);
    act(() => view.result.current.pause(false));
    advance(duration - 731);
    expect(view.result.current.step).toBe(0);
    advance(1);
    expect(view.result.current.step).toBe(1);
    view.unmount();
  });

  it('keeps the Gallery counter and the reply on one clock through pause and resume', () => {
    vi.stubGlobal('scrollY', 200);
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(32);
    advance(settleDelay);
    advance(delayFor(GENERATE, 0) - settleDelay);
    for (const step of [1, 2]) advance(delayFor(GENERATE, step));
    for (const step of [3, 4, 5, 6, 7]) {
      expect(view.result.current).toMatchObject({ section: GENERATE, step });
      advance(260);
      act(() => view.result.current.pause(true));
      advance(30000);
      expect(view.result.current.step).toBe(step);
      act(() => view.result.current.pause(false));
      advance(delayFor(GENERATE, step) - 260);
    }
    expect(view.result.current).toMatchObject({ step: 7, playing: false });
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
          const entry: ResizeObserverEntry = {
            target: grid,
            contentRect: rect,
            borderBoxSize: [],
            contentBoxSize: [],
            devicePixelContentBoxSize: [],
          };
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
      expect(root.current.style.getPropertyValue('--j-hero-overflow')).toBe(
        'max(0px, 840px - var(--j-window, 100svh))',
      );
      view.unmount();
    } finally {
      window.ResizeObserver = Observer;
    }
  });

  it('moves immediately from the visible chapter even if the URL is stale and no hashchange arrives', () => {
    const initial = location.href;
    const original = history.state;
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 200);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    const { root, session } = setupDirector(true);
    const view = renderHook(() => useJourneyDirector(root, session, true, false, false));
    advance(32);
    history.replaceState({ marker: 1 }, '', '#edit');
    const replace = vi.spyOn(history, 'replaceState');
    const push = vi.spyOn(history, 'pushState').mockImplementation(() => {});
    try {
      act(() => view.result.current.moveChapter(1));
      expect(replace).toHaveBeenCalledWith({ marker: 1 }, '', '#generate');
      expect(push).toHaveBeenCalledExactlyOnceWith({ astridJourneyFrom: '#generate' }, '', '#edit');
      expect(view.result.current.section).toBe(3);
      expect(window.scrollY).toBe(1200);
      act(() => view.result.current.moveChapter(-1));
      expect(window.scrollY).toBe(200);
      expect(view.result.current.section).toBe(2);
      // Some embedded pages deny history writes. A local jump still works.
      push.mockImplementation(() => {
        throw new DOMException('Denied', 'SecurityError');
      });
      act(() => view.result.current.moveChapter(-1));
      expect(window.scrollY).toBe(0);
      expect(view.result.current.section).toBe(1);
    } finally {
      view.unmount();
      replace.mockRestore();
      push.mockRestore();
      history.replaceState(original, '', initial);
    }
  });

  it.each([320, 305])('returns below the Vision anchor before the next press at height %ipx', (height) => {
    const initial = location.href;
    const state = history.state;
    const style = document.documentElement.style;
    const previousSnap = style.scrollSnapType;
    style.scrollSnapType = 'y mandatory';
    vi.stubGlobal('innerWidth', 640);
    vi.stubGlobal('innerHeight', 320);
    vi.stubGlobal('scrollY', 3205);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    const { root, session } = setupDirector(true);
    const finale = root.current.querySelector('#vision')!;
    finale.getBoundingClientRect = () => new DOMRect(0, 3200 - window.scrollY, 640, 325);
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    const touch = (type: string, y: number) => {
      const finger = { clientX: 120, clientY: y, identifier: 1 };
      finale.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        touches: type === 'touchend' ? [] : [finger], changedTouches: [finger],
      }));
    };
    try {
      advance(48);
      expect(view.result.current.section).toBe(5);
      touch('touchstart', 100);
      if (height !== window.innerHeight) {
        vi.stubGlobal('innerHeight', height);
        window.dispatchEvent(new Event('resize'));
      }
      touch('touchmove', 134);
      act(() => touch('touchend', 134));
      expect(window.scrollY).toBe(2200);
      expect(location.hash).toBe('#extend');
      act(() => view.result.current.moveChapter(-1));
      advance(160);
      expect(window.scrollY).toBe(1200);
      expect(view.result.current.section).toBe(EDIT);
      expect(location.hash).toBe('#edit');
    } finally {
      view.unmount();
      style.scrollSnapType = previousSnap;
      history.replaceState(state, '', initial);
    }
  });

  it('keeps one Back stop per chapter when a swipe retraces the last arrow', () => {
    const initial = location.href;
    const state = history.state;
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    const { root, session } = setupDirector(true);
    const view = renderHook(() => useJourneyDirector(root, session, true, true, true));
    const push = vi.spyOn(history, 'pushState');
    const replace = vi.spyOn(history, 'replaceState');
    const swipeBack = () => {
      window.dispatchEvent(new Event('touchstart'));
      vi.stubGlobal('scrollY', 200);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
      expect(view.result.current.section).toBe(GENERATE);
      expect(location.hash).toBe('#edit');
    };
    try {
      act(() => view.result.current.moveChapter(1));
      act(() => view.result.current.moveChapter(1));
      expect(push).toHaveBeenCalledTimes(2);
      for (let i = 0; i < 2; i++) {
        swipeBack();
        act(() => view.result.current.moveChapter(1));
        expect(window.scrollY).toBe(1200);
        expect(view.result.current.section).toBe(EDIT);
        expect(push).toHaveBeenCalledTimes(2);
      }

      // Another feature can adopt a chapter entry. Keep its state on
      // the departure even if the visitor retraces exactly the same path.
      history.replaceState({ ...history.state, marker: 'retained' }, '');
      swipeBack();
      act(() => view.result.current.moveChapter(1));
      expect(replace).toHaveBeenCalledWith(expect.objectContaining({ marker: 'retained' }), '', '#generate');
      expect(push).toHaveBeenCalledTimes(3);
    } finally {
      view.unmount();
      push.mockRestore();
      replace.mockRestore();
      history.replaceState(state, '', initial);
    }
  });

  it('keeps only the latest tap when the browser re-applies an older scroll on the next paint', () => {
    const initial = location.href;
    const state = history.state;
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    const { root, session } = setupDirector(true);
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    try {
      act(() => {
        view.result.current.moveChapter(1);
        view.result.current.moveChapter(1);
        view.result.current.moveChapter(-1);
      });
      expect(location.hash).toBe('#generate');
      expect(window.scrollY).toBe(200);
      vi.stubGlobal('scrollY', 1200);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
      expect(window.scrollY).toBe(200);
      expect(view.result.current.section).toBe(GENERATE);
    } finally {
      view.unmount();
      history.replaceState(state, '', initial);
    }
  });

  it('releases a clean tap after two paints so a new native scroll can take over', () => {
    const initial = location.href;
    const state = history.state;
    const style = document.documentElement.style;
    const previousSnap = style.scrollSnapType;
    style.scrollSnapType = 'y mandatory';
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 200);
    const scroll = vi.fn(({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    vi.stubGlobal('scrollTo', scroll);
    const { root, session } = setupDirector(true);
    const view = renderHook(() => useJourneyDirector(root, session, true, false, false));
    try {
      advance(32);
      act(() => view.result.current.moveChapter(1));
      advance(48);
      expect(view.result.current.section).toBe(EDIT);
      expect(window.scrollY).toBe(1200);
      scroll.mockClear();
      // Assistive scrolling and scrollIntoView need not have touchstart.
      vi.stubGlobal('scrollY', 2200);
      window.dispatchEvent(new Event('scroll'));
      advance(80);
      expect(view.result.current.section).toBe(EXTEND);
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      style.scrollSnapType = previousSnap;
      history.replaceState(state, '', initial);
    }
  });

  it('keeps a tap through the tail of a native fling without fighting each scroll frame', () => {
    const initial = location.href;
    const state = history.state;
    const style = document.documentElement.style;
    const previousSnap = style.scrollSnapType;
    style.scrollSnapType = 'y mandatory';
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 2110);
    const scroll = vi.fn(({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    vi.stubGlobal('scrollTo', scroll);
    const { root, session } = setupDirector(true);
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    const carry = (y: number) => {
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      window.dispatchEvent(new Event('scrollend'));
      advance(16);
    };
    try {
      advance(32);
      expect(view.result.current.section).toBe(EXTEND);
      act(() => view.result.current.moveChapter(-1));
      expect(view.result.current.section).toBe(EDIT);
      expect(scroll).not.toHaveBeenCalled();
      advance(16);
      expect(window.scrollY).toBe(1200);
      // On Chromium the compositor applies small deltas, then resumes
      // the old snap trajectory even after reporting scrollend.
      for (const y of [1216, 1234, 2130, 2176, 2190, 2198, 2200]) {
        carry(y);
        expect(view.result.current.section).toBe(EDIT);
      }
      expect(scroll).toHaveBeenCalledOnce();
      advance(16);
      expect(window.scrollY).toBe(1200);
      expect(scroll).toHaveBeenCalledTimes(2);
      // Refresh the native snap target only after two quiet paints.
      advance(32);
      expect(scroll).toHaveBeenCalledTimes(3);
      expect(scroll).toHaveBeenLastCalledWith({ top: 1200, behavior: 'instant' });
      expect(location.hash).toBe('#edit');
      act(() => view.result.current.moveChapter(1));
      carry(2120);
      window.dispatchEvent(new Event('touchstart'));
      carry(200);
      advance(2000);
      expect(window.scrollY).toBe(200);
      expect(view.result.current.section).toBe(GENERATE);
    } finally {
      view.unmount();
      style.scrollSnapType = previousSnap;
      history.replaceState(state, '', initial);
    }
  });

  it.each([
    { source: 'Up', from: GENERATE, to: 1, hash: '#tour-start' },
    { source: 'Next', from: GENERATE, to: EDIT, hash: '#edit' },
    { source: 'card', from: 1, to: GENERATE, hash: '#generate' },
  ] as const)('keeps the $source landing through a second contact and a toolbar resize, but yields to a drag', ({
    source, from, to, hash,
  }) => {
    const initial = location.href;
    const state = history.state;
    const style = document.documentElement.style;
    const previousSnap = style.scrollSnapType;
    style.scrollSnapType = 'y mandatory';
    vi.stubGlobal('innerWidth', 393);
    vi.stubGlobal('innerHeight', 792);
    vi.stubGlobal('scrollY', from === GENERATE ? 590 : 130);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    const { root, session } = setupDirector(true);
    const sheet = root.current.appendChild(document.createElement('div'));
    document.body.appendChild(root.current);
    let stride = 713;
    chapterIds.forEach((id, i) => {
      root.current.querySelector('#' + id)!.getBoundingClientRect = () =>
        new DOMRect(0, stride * (i + 1) - window.scrollY, 393, stride);
    });
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    const touch = nativeContact(sheet);
    const scroll = (y: number) => {
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      advance(16);
    };
    try {
      advance(32);
      expect(view.result.current.section).toBe(from);
      act(() => {
        if (source === 'card') view.result.current.goToChapter(GENERATE);
        else view.result.current.moveChapter(source === 'Up' ? -1 : 1);
      });
      advance(16);
      expect(window.scrollY).toBe((to - 1) * stride);
      // The old snap resumes after an apparently successful instant jump.
      // Up is already disabled on the hero. A second tap hits the sheet.
      scroll(690);
      touch('pointerdown');
      touch('touchstart', 752);
      touch('touchmove', 749); // Thumb drift within a tap, not a new scroll.
      touch('touchend');
      scroll(to === GENERATE ? 0 : stride);
      advance(64);
      expect(window.scrollY).toBe((to - 1) * stride);
      expect(view.result.current.section).toBe(to);
      expect(location.hash).toBe(hash);

      // WebKit can restore the old snap index as the toolbar slides back.
      advance(320);
      stride = 660;
      vi.stubGlobal('innerHeight', 734);
      window.dispatchEvent(new Event('resize'));
      scroll(to === GENERATE ? 0 : stride);
      advance(64);
      expect(window.scrollY).toBe((to - 1) * stride);
      expect(view.result.current.section).toBe(to);
      touch('pointerdown');
      touch('touchstart', 752);
      touch('touchmove', 749);
      touch('touchmove', 731);
      scroll(to === GENERATE ? 0 : stride);
      advance(2000);
      expect(view.result.current.section).toBe(to === GENERATE ? 1 : GENERATE);
    } finally {
      view.unmount();
      root.current.remove();
      style.scrollSnapType = previousSnap;
      history.replaceState(state, '', initial);
    }
  });

  it.each([16, 64])('keeps the second arrow through the first fling’s delayed snap after %ims', (gap) => {
    const initial = location.href;
    const state = history.state;
    const style = document.documentElement.style;
    const previousSnap = style.scrollSnapType;
    style.scrollSnapType = 'y mandatory';
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 2110);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    const { root, session } = setupDirector(true);
    const link = root.current.appendChild(document.createElement('a'));
    link.href = '#generate';
    const touch = nativeContact(link);
    document.body.appendChild(root.current);
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    try {
      advance(32);
      act(() => view.result.current.moveChapter(-1));
      advance(gap);
      expect(window.scrollY).toBe(1200);
      link.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      touch('touchstart');
      touch('touchend');
      act(() => view.result.current.moveChapter(-1));
      advance(64);
      expect(window.scrollY).toBe(200);
      // The old fling resumes after the second tap has already settled.
      vi.stubGlobal('scrollY', 2200);
      window.dispatchEvent(new Event('scroll'));
      advance(64);
      expect(window.scrollY).toBe(200);
      expect(view.result.current.section).toBe(GENERATE);
      expect(location.hash).toBe('#generate');

      touch('touchstart');
      touch('touchmove', 701);
      vi.stubGlobal('scrollY', 1200);
      window.dispatchEvent(new Event('scroll'));
      advance(64);
      expect(view.result.current.section).toBe(EDIT);
    } finally {
      view.unmount();
      root.current.remove();
      style.scrollSnapType = previousSnap;
      history.replaceState(state, '', initial);
    }
  });

  it.each([true, false])('restores a cached chapter against fresh phone anchors (suspended = %s)', (suspended) => {
    const initial = location.href;
    const state = history.state;
    const style = document.documentElement.style;
    const previousSnap = style.scrollSnapType;
    style.scrollSnapType = 'y mandatory';
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 1519);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    const { root, session } = setupDirector(true);
    let first = 760;
    chapterIds.forEach((id, i) => {
      root.current.querySelector('#' + id)!.getBoundingClientRect = () =>
        new DOMRect(0, first + i * 759 - window.scrollY, 390, 759);
    });
    const view = renderHook(({ active }) => useJourneyDirector(root, session, active, false, true), {
      initialProps: { active: true },
    });
    try {
      advance(32);
      expect(view.result.current.section).toBe(EDIT);
      // A swipe may have left an unrelated fragment in the address bar.
      history.replaceState(state, '', '#extend');
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
      if (suspended) view.rerender({ active: false });
      // A restored document can change its snap layout without resizing.
      style.scrollSnapType = 'none';
      first = 186;
      vi.stubGlobal('scrollY', 760);
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      if (suspended) view.rerender({ active: true });
      window.dispatchEvent(new Event('scroll'));
      advance(80);
      expect(window.scrollY).toBe(945);
      expect(view.result.current.section).toBe(EDIT);
      expect(location.hash).toBe('#extend');
      act(() => view.result.current.moveChapter(-1));
      advance(80);
      expect(window.scrollY).toBe(186);
      expect(view.result.current.section).toBe(GENERATE);
    } finally {
      view.unmount();
      style.scrollSnapType = previousSnap;
      history.replaceState(state, '', initial);
    }
  });

  it.each(['arrow', 'card'])('recovers a blocked %s through a delayed snap without trapping a new swipe', (source) => {
    const initial = location.href;
    const state = history.state;
    const style = document.documentElement.style;
    const original = style.cssText;
    style.setProperty('scroll-snap-type', 'y mandatory', 'important');
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', source === 'arrow' ? 200 : 0);
    // Ignore programmatic scrolling for substantially longer than three
    // paints, then accept only an explicit jump to an unsnapped anchor.
    vi.stubGlobal('scrollTo', vi.fn());
    const { root, session } = setupDirector(true);
    const anchor = root.current.querySelector('#edit')!;
    const releaseAt = performance.now() + 180;
    anchor.scrollIntoView = vi.fn(() => {
      expect(style.scrollSnapType).toBe('none');
      if (performance.now() >= releaseAt) vi.stubGlobal('scrollY', 1200);
    });
    const view = renderHook(() => useJourneyDirector(root, session, true, false, false));
    const push = vi.spyOn(history, 'pushState');
    try {
      advance(32);
      act(() => {
        if (source === 'arrow') view.result.current.moveChapter(1);
        else view.result.current.goToChapter(EDIT);
      });
      advance(96);
      expect(window.scrollY).toBe(source === 'arrow' ? 200 : 0);
      expect(style.scrollSnapType).toBe('y mandatory');
      expect(style.getPropertyPriority('scroll-snap-type')).toBe('important');
      advance(224);
      expect(window.scrollY).toBe(1200);
      expect(view.result.current.section).toBe(EDIT);

      // A late compositor update is not another navigation. Neither the
      // history entry nor the example should be started twice.
      vi.stubGlobal('scrollY', 200);
      window.dispatchEvent(new Event('scroll'));
      advance(96);
      expect(window.scrollY).toBe(1200);
      expect(view.result.current.section).toBe(EDIT);
      expect(push).toHaveBeenCalledOnce();

      window.dispatchEvent(new Event('touchstart'));
      vi.stubGlobal('scrollY', 200);
      window.dispatchEvent(new Event('scroll'));
      advance(2000);
      expect(window.scrollY).toBe(200);
      expect(view.result.current.section).toBe(GENERATE);
      expect(style.scrollSnapType).toBe('y mandatory');
    } finally {
      view.unmount();
      push.mockRestore();
      style.cssText = original;
      history.replaceState(state, '', initial);
    }
  });

  it('releases the desktop scroll as soon as the keyboard reaches the requested heading', () => {
    const initial = location.href;
    const state = history.state;
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    try {
      act(() => view.result.current.goToChapter(GENERATE, true));
      expect(window.scrollY).toBe(250);
      // The next scroll can arrive before WebKit paints the focused heading.
      vi.stubGlobal('scrollY', 2200);
      act(() => window.dispatchEvent(new Event('scroll')));
      advance(48);
      expect(window.scrollY).toBe(2200);
      expect(view.result.current.section).toBe(EXTEND);
    } finally {
      view.unmount();
      history.replaceState(state, '', initial);
    }
  });

  it('finishes a stalled desktop jump and respects Back before another jump starts moving', () => {
    const initial = location.href;
    const state = history.state;
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('scrollTo', ({ behavior, top }: ScrollToOptions) => {
      if (behavior === 'instant') vi.stubGlobal('scrollY', top);
    });
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    try {
      act(() => view.result.current.goToChapter(EXTEND));
      advance(500);
      expect(window.scrollY).toBe(2250);
      expect(view.result.current).toMatchObject({ section: EXTEND, step: 4 });
      act(() => view.result.current.goHome(true));
      expect(window.scrollY).toBe(0);
      act(() => view.result.current.goToChapter(EDIT));
      history.replaceState(state, '', initial);
      act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
      vi.stubGlobal('scrollY', 200);
      advance(500);
      expect(window.scrollY).toBe(0);
      expect(view.result.current.section).toBe(1);
    } finally {
      view.unmount();
      history.replaceState(state, '', initial);
    }
  });

  it('records a single departure for a double click or another card before the first scroll frame', () => {
    const initial = location.href;
    const state = history.state;
    vi.stubGlobal('innerWidth', 1440);
    vi.stubGlobal('innerHeight', 900);
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal(
      'scrollTo',
      vi.fn(({ behavior, top }: ScrollToOptions) => {
        if (behavior === 'instant') vi.stubGlobal('scrollY', top);
      }),
    );
    const { root, session } = setupDirector();
    const card = root.current.appendChild(document.createElement('a'));
    card.href = '#edit';
    document.body.appendChild(root.current);
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    const push = vi.spyOn(history, 'pushState');
    try {
      act(() => {
        view.result.current.goToChapter(EDIT);
        card.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        view.result.current.goToChapter(EDIT);
      });
      expect(window.scrollTo).toHaveBeenCalledTimes(1);
      act(() => view.result.current.goToChapter(EXTEND));
      advance(500);
      expect(push).toHaveBeenCalledTimes(1);
      expect(location.hash).toBe('#extend');
      expect(view.result.current).toMatchObject({ section: EXTEND, step: 4 });
    } finally {
      view.unmount();
      root.current.remove();
      push.mockRestore();
      history.replaceState(state, '', initial);
    }
  });

  it('retries a missed touch jump but releases it immediately on the next gesture', () => {
    const initial = location.href;
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 200);
    const scroll = vi.fn(({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    vi.stubGlobal('scrollTo', scroll);
    const push = vi.spyOn(history, 'pushState').mockImplementation(() => {});
    const { root, session } = setupDirector(true);
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    try {
      advance(32);
      scroll.mockImplementationOnce(() => {});
      act(() => view.result.current.moveChapter(1));
      expect(view.result.current.section).toBe(3);
      advance(16);
      expect(window.scrollY).toBe(1200);
      scroll.mockImplementationOnce(() => {});
      act(() => view.result.current.moveChapter(-1));
      window.dispatchEvent(new Event('touchstart'));
      vi.stubGlobal('scrollY', 2200);
      window.dispatchEvent(new Event('scroll'));
      advance(64);
      expect(scroll).toHaveBeenCalledTimes(3);
      expect(view.result.current.section).toBe(4);
    } finally {
      view.unmount();
      push.mockRestore();
      history.replaceState(history.state, '', initial);
    }
  });

  it('keeps a cold deep link from reclaiming a successful first tap on the next paint', () => {
    const initial = location.href;
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 200);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    const { root, session } = setupDirector(true);
    document.body.appendChild(root.current);
    history.replaceState(history.state, '', '#generate');
    // Keep :target on the initial chapter during the simulated WebKit paints.
    const push = vi.spyOn(history, 'pushState').mockImplementation(() => {});
    const view = renderHook(() => useJourneyDirector(root, session, true, false, false));
    try {
      advance(32);
      act(() => view.result.current.moveChapter(-1));
      expect(window.scrollY).toBe(0);
      vi.stubGlobal('scrollY', 200);
      window.dispatchEvent(new Event('scroll'));
      advance(16);
      expect(window.scrollY).toBe(0);
      expect(view.result.current.section).toBe(1);
      window.dispatchEvent(new Event('touchstart'));
      vi.stubGlobal('scrollY', 200);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
      expect(view.result.current.section).toBe(2);
    } finally {
      view.unmount();
      root.current.remove();
      push.mockRestore();
      history.replaceState(history.state, '', initial);
    }
  });

  it('restores the hero anchor when traversing to #tour-start with manual scroll restoration', () => {
    const initial = location.href;
    const { root, session } = setupDirector(true);
    const start = root.current.appendChild(document.createElement('div'));
    start.id = 'tour-start';
    start.scrollIntoView = vi.fn();
    const view = renderHook(() => useJourneyDirector(root, session, true, true, true));
    try {
      advance(32);
      expect(view.result.current.section).toBe(2);
      history.replaceState(history.state, '', '#tour-start');
      act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
      expect(start.scrollIntoView).toHaveBeenCalledWith({ behavior: 'instant' });
    } finally {
      view.unmount();
      history.replaceState(history.state, '', initial);
    }
  });

  it('finishes a chapter link in both directions across a tall opening’s extra snap stops', () => {
    const initial = location.href;
    vi.stubGlobal('innerWidth', 844);
    vi.stubGlobal('innerHeight', 390);
    vi.stubGlobal('scrollY', 0);
    const { root, session } = setupDirector(true);
    const start = root.current.appendChild(document.createElement('div'));
    start.id = 'tour-start';
    start.getBoundingClientRect = () => new DOMRect(0, -window.scrollY, 844, 390);
    const stops = [0, 45, 367, 718];
    chapterIds.forEach((id, i) => {
      root.current.querySelector('#' + id)!.getBoundingClientRect = () =>
        new DOMRect(0, 718 + 351 * i - window.scrollY, 844, 351);
    });
    // WebKit can stop even an instant jump at the first intervening snap point.
    const scrollTo = ({ top = 0 }: ScrollToOptions) => {
      const direction = Math.sign(top - window.scrollY);
      if (direction) vi.stubGlobal('scrollY', stops[stops.indexOf(window.scrollY) + direction]);
    };
    vi.stubGlobal('scrollTo', scrollTo);
    start.scrollIntoView = () => scrollTo({ top: 0 });
    root.current.querySelector('#generate')!.scrollIntoView = () => scrollTo({ top: 718 });
    const style = document.documentElement.style;
    const original = style.scrollSnapType;
    style.scrollSnapType = 'y mandatory';
    history.replaceState(history.state, '', '#generate');
    const view = renderHook(() => useJourneyDirector(root, session, true, false, false));
    try {
      advance(32);
      expect(window.scrollY).toBe(718);
      expect(view.result.current.section).toBe(2);
      history.replaceState(history.state, '', '#tour-start');
      act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
      // A new tap or rotation may arrive before the first scroll frame.
      expect(window.scrollY).toBe(0);
      expect(view.result.current.section).toBe(1);
    } finally {
      view.unmount();
      style.scrollSnapType = original;
      history.replaceState(history.state, '', initial);
    }
  });

  it.each([
    { width: 390, reduced: false },
    { width: 844, reduced: false },
    { width: 390, reduced: true },
    { width: 1440, reduced: false },
  ])('restores the last arrow without a moving target on Forward at $width px (reduced = $reduced)', ({ width, reduced }) => {
    const initial = location.href;
    vi.stubGlobal('innerWidth', width);
    vi.stubGlobal('innerHeight', 840);
    vi.stubGlobal('scrollTo', vi.fn());
    const { root, session } = setupDirector();
    const vision = root.current.querySelector('#vision')!;
    vision.scrollIntoView = vi.fn();
    const view = renderHook(() => useJourneyDirector(root, session, true, reduced, true));
    try {
      vi.stubGlobal('scrollY', 2200);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
      expect(view.result.current.section).toBe(4);
      history.replaceState(history.state, '', '#vision');
      act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
      expect(vision.scrollIntoView).toHaveBeenCalledWith({ behavior: 'instant' });
      expect(window.scrollTo).not.toHaveBeenCalledWith({ top: 3200, behavior: 'smooth' });
      vi.stubGlobal('scrollY', 3200);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
      expect(view.result.current.section).toBe(5);
    } finally {
      view.unmount();
      history.replaceState(history.state, '', initial);
    }
  });

  it('tracks a finger in both directions through the chapter margin and eases only anchor jumps', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 1000);
    vi.stubGlobal('scrollY', 0);
    const { root, session } = setupDirector(true);
    const bar = document.createElement('div');
    bar.className = 'j-page-rule';
    const pointer = document.createElement('i');
    bar.appendChild(pointer);
    root.current.appendChild(bar);
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    const scroll = (y: number) => {
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
      return [
        view.result.current.section,
        pointer.style.getPropertyValue('--read'),
        pointer.hasAttribute('data-jump'),
      ];
    };
    advance(32);
    expect(scroll(200)).toEqual([2, '25%', true]);
    expect(scroll(0)).toEqual([1, '0%', true]);
    expect(scroll(80)).toEqual([1, '10%', false]);
    expect(scroll(100)).toEqual([2, '12.5%', false]);
    expect(scroll(1140)).toEqual([2, '48.5%', false]);
    expect(scroll(1160)).toEqual([3, '49%', false]);
    expect(scroll(1140)).toEqual([3, '48.5%', false]);
    expect(scroll(200)).toEqual([2, '25%', true]);
    expect(scroll(220)).toEqual([2, '25.5%', false]);
    expect(scroll(1200)).toEqual([3, '50%', true]);
    expect(scroll(1200)).toEqual([3, '50%', true]);
    view.unmount();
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
    const bounds = vi.spyOn(root.current.querySelector('#generate')!, 'getBoundingClientRect');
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

  it('keeps touch navigation live when reversing the Extend handoff before the next paint', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 1200);
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
    const { root, session } = setupDirector(true);
    const score = root.current.appendChild(document.createElement('span'));
    score.dataset.actionId = 'music';
    score.getBoundingClientRect = () => new DOMRect(80, 320, 260, 38);
    const before = Object.getOwnPropertyDescriptor(document, 'startViewTransition');
    const capture = vi.fn(() => ({ skipTransition: vi.fn(), finished: new Promise<void>(() => {}) }));
    Object.defineProperty(document, 'startViewTransition', { configurable: true, value: capture });
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    try {
      advance(32);
      for (const [y, section] of [
        [2200, 4],
        [1200, 3],
        [200, 2],
      ]) {
        vi.stubGlobal('scrollY', y);
        window.dispatchEvent(new Event('scroll'));
        advance(16);
        expect(view.result.current.section).toBe(section);
      }
      expect(capture).not.toHaveBeenCalled();
    } finally {
      view.unmount();
      if (before) Object.defineProperty(document, 'startViewTransition', before);
      else Reflect.deleteProperty(document, 'startViewTransition');
    }
  });

  it.each([390, 820, 1440])('tracks the full journey in both directions independent of chapter changes at %ipx', (width) => {
    vi.stubGlobal('innerWidth', width);
    vi.stubGlobal('innerHeight', 1000);
    const { root, session } = setupDirector(width <= 640);
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    const scroll = (y: number) => {
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
      return vi.mocked(session.setJourneyFocus).mock.lastCall;
    };
    expect(scroll(800)).toEqual([0.15625]);
    expect(scroll(1600)).toEqual([0.5]);
    expect(scroll(2400)).toEqual([0.84375]);
    expect(scroll(3200)).toEqual([1]);
    expect(scroll(2400)).toEqual([0.84375]);
    expect(scroll(800)).toEqual([0.15625]);
    expect(scroll(0)).toEqual([0]);
    expect(scroll(3200)).toEqual([1]);
    expect(scroll(1600)).toEqual([0.5]);
    view.unmount();
  });

  it('keeps the original framing until the last panel with reduced motion', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 1000);
    const { root, session } = setupDirector(true);
    const view = renderHook(() => useJourneyDirector(root, session, true, true, true));
    for (const y of [800, 1600, 2200, 3200, 800]) {
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
      expect(session.setJourneyFocus).toHaveBeenLastCalledWith(y === 3200 ? 1 : 0);
    }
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
    advance(delayFor(EXTEND, 0) - 650);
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

  it('carries the active layer into Vision and resumes only its remaining time on return', () => {
    vi.stubGlobal('scrollY', 2200);
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    const jump = (y: number) => {
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
    };
    advance(32);
    advance(settleDelay);
    advance(delayFor(EXTEND, 0));
    expect(view.result.current).toMatchObject({ section: 4, step: 1, settled: true, playing: true });
    advance(delayFor(EXTEND, 1) - 600);
    jump(3200);
    advance(30000);
    expect(view.result.current).toMatchObject({ section: 5, step: 1 });
    jump(2200);
    advance(480);
    expect(view.result.current).toMatchObject({ section: 4, step: 1, settled: true });
    advance(120);
    expect(view.result.current.step).toBe(2);

    act(() => view.result.current.select(4));
    jump(3200);
    expect(view.result.current).toMatchObject({ section: 5, step: 4, playing: false });
    jump(2200);
    advance(30000);
    expect(view.result.current).toMatchObject({ section: 4, step: 4, playing: false });
    view.unmount();
  });

  it('lets chapter panels open through an early pause while holding the action inside', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('scrollY', 200);
    const { root, session } = setupDirector(true);
    function element(parent: Element, className: string) {
      const node = parent.appendChild(document.createElement('div'));
      node.className = className;
      return node;
    }
    const stage = element(root.current, 'j-stage');
    const lakes = element(element(stage, 'j-tray'), 'j-lakes');
    const track = element(element(lakes, 'j-render-status'), 'j-render-track');
    const image = element(lakes, 'j-image');
    const motion = (target: Element, type: { transitionProperty: string } | { animationName: string }) => ({
      ...type,
      effect: { target },
      playState: 'running',
      pause: vi.fn(),
    });
    const opening = [
      motion(lakes, { transitionProperty: 'clip-path' }),
      motion(lakes, { transitionProperty: 'scale' }),
      motion(lakes, { transitionProperty: 'translate' }),
      motion(element(element(root.current, 'j-messenger'), 'j-sending'), { animationName: 'j-send-request' }),
      motion(element(root.current, 'j-page-rule'), { transitionProperty: 'transform' }),
    ];
    const action = [
      motion(element(image, 'j-grain'), { animationName: 'j-denoise' }),
      motion(image.appendChild(document.createElement('img')), { animationName: 'j-focus' }),
      motion(track.appendChild(document.createElement('i')), { transitionProperty: 'transform' }),
      motion(element(element(root.current, 'j-pulse'), 'dot'), { animationName: 'j-type' }),
    ];
    root.current.getAnimations = () => [...opening, ...action] as unknown as Animation[];
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(32);
    expect(view.result.current).toMatchObject({ section: GENERATE, settled: false });
    act(() => view.result.current.pause(true));
    advance(30000);
    expect(view.result.current).toMatchObject({ step: 0, settled: true, paused: true });
    for (const move of opening) expect(move.pause).not.toHaveBeenCalled();
    for (const move of action) expect(move.pause).toHaveBeenCalledOnce();
    view.unmount();
  });

  it.each([390, 1440])(
    'keeps the paused layer and manual choice when focus returns from Vision at %ipx',
    (width) => {
      vi.stubGlobal('innerWidth', width);
      vi.stubGlobal('innerHeight', 844);
      vi.stubGlobal('scrollY', 2200);
      const { root, session } = setupDirector(width < 1100);
      const extend = root.current.querySelector<HTMLElement>('#extend')!;
      const copy = extend.appendChild(document.createElement('div'));
      copy.className = 'j-copy';
      const control = copy.appendChild(document.createElement('button'));
      control.getBoundingClientRect = () => new DOMRect(100, 100, 44, 44);
      extend.scrollIntoView = vi.fn(() => {
        vi.stubGlobal('scrollY', 2200);
        window.dispatchEvent(new Event('scroll'));
      });
      const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
      function returnByFocus() {
        vi.stubGlobal('scrollY', 3200);
        window.dispatchEvent(new Event('scroll'));
        advance(32);
        expect(view.result.current.section).toBe(5);
        advance(30000);
        act(() => view.result.current.focusChapter(EXTEND, control));
        expect(window.scrollY).toBe(2200);
        expect(view.result.current).toMatchObject({ section: 4, paused: true, settled: true });
      }
      advance(32);
      advance(settleDelay);
      advance(delayFor(EXTEND, 0));
      advance(260);
      act(() => view.result.current.pause(true));
      returnByFocus();
      advance(30000);
      expect(view.result.current).toMatchObject({ step: 1, playing: true, paused: true });
      act(() => view.result.current.pause(false));
      advance(delayFor(EXTEND, 1) - 261);
      expect(view.result.current.step).toBe(1);
      advance(1);
      expect(view.result.current.step).toBe(2);

      act(() => {
        view.result.current.pause(true);
        view.result.current.select(4);
      });
      returnByFocus();
      advance(30000);
      expect(view.result.current).toMatchObject({ step: 4, playing: false, paused: true });
      view.unmount();
    },
  );

  it('suspends the trim with its cursor in a hidden tab and leaves the palette running', () => {
    vi.stubGlobal('scrollY', 1200);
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
    expect(view.result.current.section).toBe(EDIT);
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

  it('holds a trim published after Pause and removes the listener on Resume', () => {
    vi.stubGlobal('scrollY', 1200);
    const { root, session } = setupDirector();
    const timeline = document.createElement('div');
    timeline.className = 'astrid-timeline-surface';
    const clip = timeline.appendChild(document.createElement('div'));
    clip.dataset.actionId = 'light-study-01';
    root.current.appendChild(timeline);
    const trim = {
      effect: { target: clip },
      transitionProperty: 'width',
      currentTime: 16,
      playState: 'running',
      pause: vi.fn(() => {
        trim.playState = 'paused';
      }),
      play: vi.fn(() => {
        trim.playState = 'running';
      }),
    };
    const publish = () => {
      clip.getAnimations = () => [trim] as unknown as Animation[];
      const event = new Event('transitionrun', { bubbles: true });
      Object.defineProperty(event, 'propertyName', { value: 'width' });
      clip.dispatchEvent(event);
    };
    root.current.getAnimations = () => [];
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(32);
    advance(settleDelay);
    advance(delayFor(EDIT, 0));
    act(() => view.result.current.pause(true));
    publish();
    expect(trim.pause).toHaveBeenCalledOnce();
    expect(trim.currentTime).toBe(0);
    advance(5000);
    expect(view.result.current.step).toBe(1);
    act(() => view.result.current.pause(false));
    expect(trim.play).toHaveBeenCalledOnce();
    publish();
    expect(trim.pause).toHaveBeenCalledOnce();
    view.unmount();
  });

  it('holds the finished cut for 90 seconds and through Extend and Vision with the actor still live', () => {
    vi.stubGlobal('scrollY', 1200);
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(32);
    advance(settleDelay);
    for (let step = 0; step < 6; step++) {
      expect(view.result.current.step).toBe(step);
      advance(delayFor(EDIT, step));
    }
    const final = { section: EDIT, step: 6, playing: true, settled: true };
    expect(view.result.current).toMatchObject(final);
    advance(90000);
    expect(view.result.current).toMatchObject(final);
    for (const y of [2200, 3200, 2200, 1200]) {
      vi.stubGlobal('scrollY', y);
      window.dispatchEvent(new Event('scroll'));
      advance(32);
      expect(view.result.current).toMatchObject({ section: y === 3200 ? 5 : y === 2200 ? EXTEND : EDIT });
      advance(90000);
    }
    expect(view.result.current).toMatchObject(final);
    view.unmount();
  });

  it('holds a chosen comparison frame and continues the edit from there', () => {
    vi.stubGlobal('scrollY', 1200);
    const { root, session } = setupDirector();
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(32);
    advance(settleDelay);
    expect(view.result.current.section).toBe(EDIT);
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

  describe('reduced motion', () => {
    function open(y: number, reduced: boolean) {
      vi.stubGlobal('scrollY', y);
      const { root, session } = setupDirector();
      const view = renderHook(
        ({ active, reduced }) => useJourneyDirector(root, session, active, reduced, true),
        { initialProps: { active: true, reduced } },
      );
      advance(32);
      advance(settleDelay);
      return view;
    }

    it('keeps Color picker selected until a requested replay shows all five layers once', () => {
      const view = open(2200, false);
      act(() => view.result.current.select(1));
      view.rerender({ active: true, reduced: true });
      advance(30000);
      expect(view.result.current).toMatchObject({ step: 1, playing: false });
      act(() => view.result.current.replay(EXTEND));
      advance(slideshowDelay - 80);
      act(() => view.result.current.pause(true));
      advance(30000);
      expect(view.result.current.step).toBe(0);
      act(() => view.result.current.pause(false));
      advance(80);
      expect(view.result.current.step).toBe(1);
      for (const step of [2, 3, 4]) {
        advance(slideshowDelay);
        expect(view.result.current).toMatchObject({ step, playing: step < 4 });
      }
      advance(slideshowDelay);
      expect(view.result.current.step).toBe(4);
      view.unmount();
    });

    it('keeps the selected 19 second cut through both changes of preference', () => {
      const view = open(1200, false);
      act(() => view.result.current.compareEdit(4));
      for (const reduced of [true, false]) {
        view.rerender({ active: true, reduced });
        advance(30000);
        expect(view.result.current).toMatchObject({ step: 4, paused: true, playing: false });
      }
      view.unmount();
    });

    it('finishes an active generation but does not restart a delivery or video on motion return', () => {
      const view = open(200, false);
      view.rerender({ active: true, reduced: true });
      expect(view.result.current).toMatchObject({ step: 7, playing: false });
      act(() => view.result.current.replay(GENERATE));
      for (let i = 0; i < 3; i++) advance(slideshowDelay);
      expect(view.result.current).toMatchObject({ step: 3 });
      view.rerender({ active: true, reduced: false });
      expect(view.result.current).toMatchObject({ step: 3, paused: true });
      advance(30000);
      expect(view.result.current.step).toBe(3);
      view.unmount();
    });

    it.each(['Vision', 'another tab'])('waits for Resume after a visit to %s', (away) => {
      const view = open(2200, true);
      act(() => view.result.current.replay(EXTEND));
      advance(slideshowDelay - 120);
      function leave(value: boolean) {
        if (away === 'Vision') {
          vi.stubGlobal('scrollY', value ? 3200 : 2200);
          window.dispatchEvent(new Event('scroll'));
          advance(32);
        } else view.rerender({ active: !value, reduced: true });
      }
      leave(true);
      advance(30000);
      leave(false);
      advance(30000);
      expect(view.result.current).toMatchObject({ section: 4, step: 0, paused: true });
      act(() => view.result.current.pause(false));
      advance(120);
      expect(view.result.current.step).toBe(1);
      view.unmount();
    });
  });

  it('pins a manual selection and gives a replay its own full duration', () => {
    const view = enterExamples();
    advance(delayFor(EXTEND, 0) - 100);
    act(() => view.result.current.select(1));
    advance(60000);
    expect(view.result.current.step).toBe(1);
    act(() => view.result.current.replay(EXTEND));
    advance(delayFor(EXTEND, 0) - 1);
    expect(view.result.current.step).toBe(0);
    advance(1);
    expect(view.result.current.step).toBe(1);
    for (const step of [2, 3, 4, 0]) {
      advance(exampleDelay);
      expect(view.result.current.step).toBe(step);
    }
    view.unmount();
  });

  it('publishes the pinned edge before the panels measure, even while chapter selection waits for WebKit', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    const { root, session } = setupDirector();
    const grid = document.createElement('section');
    grid.className = 'astrid-landing-grid';
    root.current.prepend(grid);
    // At fractional device scales a 100dvh grid rounds up to 845px.
    const height = vi.spyOn(grid, 'offsetHeight', 'get').mockReturnValue(845);
    const edge = () => root.current.style.getPropertyValue('--j-hero-overflow');
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(32);
    expect(view.result.current.section).toBe(2);
    expect(edge()).toBe('');
    expect(root.current.hasAttribute('data-tall-opening')).toBe(false);

    vi.stubGlobal('innerWidth', 844);
    vi.stubGlobal('innerHeight', 390);
    height.mockReturnValue(881);
    window.dispatchEvent(new Event('resize'));
    expect(edge()).toBe('max(0px, 881px - var(--j-window, 100svh))');

    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    height.mockReturnValue(844);
    window.dispatchEvent(new Event('resize'));
    expect(edge()).toBe('');
    view.unmount();
  });

  it.each([
    ['Extend', 2208, 4],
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

  it('keeps the active chapter when WebKit re-snaps in both directions on rotation', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 1519);
    const { root, session } = setupDirector(true);
    let anchors = [760, 1519, 2279, 3038];
    chapterIds.forEach((id, i) => {
      root.current.querySelector('#' + id)!.getBoundingClientRect = () =>
        new DOMRect(0, anchors[i] - window.scrollY, window.innerWidth, window.innerHeight);
    });
    const style = document.documentElement.style;
    const original = style.scrollSnapType;
    style.scrollSnapType = 'y mandatory';
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    try {
      advance(48);
      expect(view.result.current.section).toBe(3);

      // WebKit re-snaps before the extra height of the opening has been measured.
      // The new Generate stop then falls between the viewport and Edit.
      vi.stubGlobal('innerWidth', 844);
      vi.stubGlobal('innerHeight', 390);
      vi.stubGlobal('scrollY', 702);
      anchors = [718, 1069, 1420, 1771];
      vi.stubGlobal('scrollTo', ({ top = 0 }: ScrollToOptions) => {
        vi.stubGlobal('scrollY', window.scrollY < anchors[0] && top > anchors[0] ? anchors[0] : top);
      });
      window.dispatchEvent(new Event('resize'));
      advance(80);
      expect(window.scrollY).toBe(1069);
      expect(view.result.current.section).toBe(3);

      // Previous now leads to Generate. Removing the two landscape opening
      // stops can put the browser on Extend before the first portrait frame.
      vi.stubGlobal('scrollY', 718);
      window.dispatchEvent(new Event('scroll'));
      advance(48);
      expect(view.result.current.section).toBe(2);
      vi.stubGlobal('innerWidth', 390);
      vi.stubGlobal('innerHeight', 844);
      anchors = [760, 1519, 2279, 3038];
      vi.stubGlobal('scrollY', anchors[2]);
      window.dispatchEvent(new Event('resize'));
      advance(16);
      // The compositor can reapply that stale snap index after the first
      // portrait measurement, before the CSS viewport units settle.
      vi.stubGlobal('scrollY', anchors[2]);
      advance(80);
      expect(window.scrollY).toBe(760);
      expect(view.result.current.section).toBe(2);
    } finally {
      view.unmount();
      style.scrollSnapType = original;
    }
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
  ])('keeps Extend through a landscape resize at +$offset px ($mode)', ({ offset, round }) => {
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

  it.each([
    [556, 640, 24],
    [640, 556, -24],
  ])('keeps the first drag from a stationary anchor as the toolbar changes %i → %i', (from, to, delta) => {
    vi.stubGlobal('innerWidth', 375);
    vi.stubGlobal('innerHeight', from);
    vi.stubGlobal('scrollY', 2200);
    const scrollTo = vi.fn(({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    vi.stubGlobal('scrollTo', scrollTo);
    const { root, session } = setupDirector(true);
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(32);
    act(() => view.result.current.select(1));
    vi.stubGlobal('innerHeight', to);
    window.dispatchEvent(new Event('resize'));
    advance(16);
    vi.stubGlobal('scrollY', 2200 + delta);
    window.dispatchEvent(new Event('scroll'));
    advance(32);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(window.scrollY).toBe(2200 + delta);
    expect(view.result.current).toMatchObject({ section: EXTEND, step: 1, playing: false });
    view.unmount();
  });

  it('sends the suggested Runtime request exactly once and restores its example on Forward', () => {
    const initial = location.href;
    const state = history.state;
    const { root, session } = setupDirector(true);
    root.current.dataset.audience = 'agent';
    const link = document.createElement('a');
    link.append(document.createElement('span'), document.createElement('i'));
    vi.stubGlobal('scrollY', 0);
    const scroll = vi.fn(({ top }: ScrollToOptions) => {
      vi.stubGlobal('scrollY', top);
    });
    scroll.mockImplementationOnce(() => {}).mockImplementationOnce(() => {});
    vi.stubGlobal('scrollTo', scroll);
    const view = renderHook(() => useJourneyDirector(root, session, true, true, true));
    try {
      act(() => view.result.current.prepareRequest(link, false));
      const request = history.state;
      expect(location.hash).toBe('#extend');
      expect(view.result.current.sends).toBe(0);
      advance(32);
      expect(window.scrollY).toBe(2200);
      expect(view.result.current).toMatchObject({ section: EXTEND, step: 0, sends: 1 });
      act(() => view.result.current.select(3));
      history.replaceState(state, '', initial);
      act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
      expect(view.result.current.section).toBe(1);
      history.replaceState(request, '', '#extend');
      act(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
      advance(64);
      expect(view.result.current).toMatchObject({ section: EXTEND, step: 0, sends: 1 });
    } finally {
      view.unmount();
      history.replaceState(state, '', initial);
    }
  });

  it('measures a short phone request at its pin and lets a reversal cancel the handoff', () => {
    const initial = location.href;
    const state = history.state;
    const { root, session } = setupDirector(true);
    root.current.dataset.audience = 'agent';
    const grid = root.current.appendChild(document.createElement('div'));
    grid.className = 'astrid-landing-grid';
    vi.spyOn(grid, 'offsetHeight', 'get').mockReturnValue(540);
    vi.stubGlobal('innerWidth', 640);
    vi.stubGlobal('innerHeight', 360);
    vi.stubGlobal('scrollY', 0);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    const link = document.createElement('a');
    const text = link.appendChild(document.createElement('span'));
    link.appendChild(document.createElement('i'));
    const measure = vi.fn(() => new DOMRect(180, 290 - Math.min(180, window.scrollY), 100, 24));
    text.getBoundingClientRect = measure;
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    try {
      window.dispatchEvent(new Event('resize'));
      advance(32);
      act(() => view.result.current.prepareRequest(link, false));
      expect(window.scrollY).toBe(2200);
      vi.stubGlobal('scrollY', 0);
      window.dispatchEvent(new Event('scroll'));
      advance(64);
      expect(measure).not.toHaveBeenCalled();
      expect(view.result.current).toMatchObject({ section: 1, sends: 0 });

      act(() => view.result.current.prepareRequest(link, false));
      advance(64);
      expect(measure).toHaveBeenCalledOnce();
      expect(measure.mock.results[0].value.y).toBe(110);
      expect(view.result.current).toMatchObject({ section: EXTEND, sends: 1 });
    } finally {
      view.unmount();
      history.replaceState(state, '', initial);
    }
  });

  it('lets a new touch cancel a send even without scrollend', () => {
    const { root, session } = setupDirector(true);
    vi.stubGlobal('scrollY', 0);
    root.current.dataset.audience = 'agent';
    const oldURL = window.location.href;
    const link = document.createElement('a');
    link.append(document.createElement('span'), document.createElement('i'));
    vi.stubGlobal('scrollTo', vi.fn());
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(48);
    act(() => view.result.current.prepareRequest(link, false));
    window.dispatchEvent(new Event('touchstart'));
    vi.stubGlobal('scrollY', 200);
    window.dispatchEvent(new Event('scroll'));
    advance(48);
    expect(view.result.current).toMatchObject({ section: 2, sends: 0 });
    view.unmount();
    window.history.replaceState(null, '', oldURL);
  });

  it('keeps a drag out of Vision even if its anchor moves with the toolbar', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 790);
    vi.stubGlobal('scrollY', 3200);
    const scrollTo = vi.fn(({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    vi.stubGlobal('scrollTo', scrollTo);
    const { root, session } = setupDirector(true);
    const view = renderHook(() => useJourneyDirector(root, session, true, false, true));
    advance(48);
    expect(view.result.current.section).toBe(5);
    root.current.querySelector('#vision')!.getBoundingClientRect = () =>
      new DOMRect(0, 3254 - window.scrollY, 390, 844);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 3142);
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('scroll'));
    advance(80);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(window.scrollY).toBe(3142);
    view.unmount();
  });

  it.each([false, true])(
    'keeps the edit after a hidden rotation, including a native snap (%s)',
    (snapped) => {
      vi.stubGlobal('innerWidth', 844);
      vi.stubGlobal('innerHeight', 390);
      vi.stubGlobal('scrollY', 711);
      vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', Math.floor(top ?? 0)));
      const { root, session } = setupDirector(true);
      let anchors = [360, 711, 1062, 1764];
      chapterIds.forEach((id, i) => {
        root.current.querySelector('#' + id)!.getBoundingClientRect = () =>
          new DOMRect(0, anchors[i] - window.scrollY, window.innerWidth, window.innerHeight);
      });
      const view = renderHook(({ active }) => useJourneyDirector(root, session, active, true, true), {
        initialProps: { active: true },
      });
      advance(48);
      act(() => view.result.current.compareEdit(4));
      expect(view.result.current).toMatchObject({ section: EDIT, step: 4, paused: true });

      view.rerender({ active: false });
      vi.stubGlobal('innerWidth', 390);
      vi.stubGlobal('innerHeight', 844);
      anchors = [186, 945, 1705, 3224];
      window.dispatchEvent(new Event('resize'));
      advance(1000);
      expect(window.scrollY).toBe(711);
      if (snapped) vi.stubGlobal('scrollY', anchors[2]);
      view.rerender({ active: true });
      advance(80);
      expect(window.scrollY).toBe(945);
      expect(view.result.current).toMatchObject({ section: EDIT, step: 4, paused: true });
      view.unmount();
    },
  );

  it('carries a manual choice through rotation without taking over ordinary scrolling', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('scrollY', 2675);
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
    expect(window.scrollY).toBeGreaterThan(2200);
    expect(view.result.current).toMatchObject({ section: EXTEND, step: 1, playing: false });
    resize(390, 844);
    expect(window.scrollY).toBeCloseTo(2675);
    expect(view.result.current).toMatchObject({ section: EXTEND, step: 1, playing: false });
    resize(390, 770);
    expect(scrollTo).toHaveBeenCalledTimes(2);
    vi.stubGlobal('scrollY', 0);
    window.dispatchEvent(new Event('scroll'));
    advance(32);
    expect(view.result.current.section).toBe(1);
    view.unmount();
  });
});
