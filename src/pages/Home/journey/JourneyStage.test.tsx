// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JourneyStage, JourneyStory } from './Journey';
import type { Director } from './useJourneyDirector';

function frame(section: Director['section'], state: Partial<Director> = {}): Director {
  return {
    section,
    active: true,
    paused: false,
    playing: true,
    reduced: false,
    settled: false,
    step: 0,
    readyStep: state.step ?? 0,
    reading: false,
    repeatingMix: false,
    take: 0,
    select: vi.fn(),
    focusChapter: vi.fn(),
    compareEdit: vi.fn(),
    replay: vi.fn(),
    pause: vi.fn(),
    ...state,
  };
}

describe('changing illustrations', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps the complete chapter names and the focused link as the page number rolls', () => {
    const view = render(<JourneyStory director={frame(2)} />);
    const next = view.getByRole('link', { name: 'Next chapter · Generate anywhere' });
    next.focus();
    view.rerender(<JourneyStory director={frame(3)} />);
    expect(next).toHaveFocus();
    expect(next).toHaveAttribute('href', '#edit');
    expect(view.container.querySelector('#generate .j-eyebrow')).toHaveTextContent('03 / Generate anywhere');
    expect(view.getByRole('heading', { name: 'Open models, without the setup pain.' })).toBeVisible();
  });

  it('records a departure only for plain chapter activations and leaves the link native', () => {
    const replace = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    const story = (section: Director['section']) => (
      <div
        onClick={(event) => {
          expect(event.defaultPrevented).toBe(false);
          event.preventDefault(); // Stop jsdom after inspecting the chapter link.
        }}
      >
        <JourneyStory director={frame(section)} />
      </div>
    );
    const view = render(story(2));
    const next = view.getByRole('link', { name: /Next chapter/ });
    view.rerender(story(3));
    for (const key of ['metaKey', 'ctrlKey', 'altKey', 'shiftKey']) {
      fireEvent.click(next, { [key]: true });
    }
    fireEvent.click(next, { button: 1 });
    expect(replace).not.toHaveBeenCalled();
    fireEvent.click(next, { detail: 0 }); // Keyboard activation
    expect(replace).toHaveBeenCalledExactlyOnceWith(window.history.state, '', '#generate');
    view.rerender(story(2));
    fireEvent.click(view.getByRole('link', { name: /Previous chapter/ }));
    expect(replace).toHaveBeenLastCalledWith(window.history.state, '', '#extend');
  });

  it('describes the focused example without announcing every automatic change', () => {
    const view = render(<JourneyStory director={frame(2)} ready={false} />);
    const beat = view.getByRole('tab', { name: 'Beat-sync' });
    expect(beat).not.toHaveAccessibleDescription();
    view.rerender(<JourneyStory director={frame(2)} />);
    const first = view.getByRole('tab', { name: '3D view' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(beat).toHaveFocus();
    // Focus precedes the render of the new panel. Never read the previous example.
    expect(beat).toHaveAccessibleDescription(
      'Simulated result · Saved Beat-sync. It found beats at 7, 19 and 27s.',
    );
    view.rerender(<JourneyStory director={frame(2, { step: 1, playing: false })} />);
    expect(beat).toHaveFocus();
    expect(view.getByRole('tabpanel', { name: 'Beat-sync' })).not.toHaveAttribute('aria-live');
  });

  it('folds away the actual selected tab and request on returning home', () => {
    const view = render(<JourneyStory director={frame(2, { step: 2, playing: false, settled: true })} />);
    const request = view.container.querySelector('#extend .j-request');
    const chapter = view.container.querySelector('#extend');
    expect(request).toHaveTextContent('Set up LTX-Video');
    view.rerender(<JourneyStory director={frame(1, { playing: false })} />);
    expect(chapter).toHaveAttribute('inert');
    expect(chapter?.querySelector('.j-request')).toBe(request);
    expect(chapter?.querySelector('[aria-selected=true]')).toHaveTextContent('New model');
    act(() => vi.advanceTimersByTime(725));
    expect(chapter).not.toHaveAttribute('inert');
    expect(chapter?.querySelector('[aria-selected=true]')).toHaveTextContent('3D view');
    view.unmount();
  });

  it('returns keyboard focus when a reduced-motion slideshow finishes', () => {
    const running = frame(2, { reduced: true, step: 1 });
    const done = { ...running, playing: false, step: 2 };
    const screen = render(<JourneyStory director={running} />);
    const pause = screen.getByRole('button', { name: 'Pause' });
    pause.focus();
    expect(pause).toHaveFocus();
    screen.rerender(<JourneyStory director={done} />);
    expect(screen.getByRole('button', { name: 'Show the steps · Make it yours' })).toHaveFocus();

    screen.rerender(<JourneyStory director={running} />);
    screen.getByRole('button', { name: 'Pause' }).focus();
    const transcript = screen.getAllByText('Transcript')[0];
    transcript.focus();
    screen.rerender(<JourneyStory director={done} />);
    expect(transcript).toHaveFocus();
  });

  describe('switching examples', () => {
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    const advance = (ms: number) =>
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    const stack = (step: number, extra: Partial<Director> = {}) => (
      <JourneyStage director={frame(2, { step, settled: true, ...extra })} />
    );
    beforeEach(() => {
      const old = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
      Object.defineProperty(Element.prototype, 'animate', { value: animate, configurable: true });
      return () => {
        if (old) Object.defineProperty(Element.prototype, 'animate', old);
        else Reflect.deleteProperty(Element.prototype, 'animate');
        animate.mockClear();
      };
    });

    it('holds a half-closed example on pause and moves the original panel from the last visible bounds', () => {
      const { container, rerender } = render(stack(1));
      const panel = container.querySelector('.j-window')!;
      const worker = container.querySelector('.j-worker');
      const view = container.querySelector('.j-view');
      vi.spyOn(panel, 'getBoundingClientRect').mockImplementation(() =>
        panel.closest('[data-example="1"]')
          ? new DOMRect(1109, 300, 286, 261)
          : new DOMRect(1090, 402, 305, 208),
      );
      rerender(stack(2));
      advance(60);
      rerender(stack(2, { paused: true }));
      advance(5000);
      rerender(stack(2));
      advance(89);
      expect(container.querySelector('.j-analysis-route')).toBeTruthy();
      advance(1);
      expect(container.querySelector('.j-analysis-route')).toBeNull();
      expect(container.querySelector('.j-model-route')).toBeTruthy();
      expect(container.querySelector('.j-window')).toBe(panel);
      expect(container.querySelector('.j-worker')).toBe(worker);
      expect(container.querySelector('.j-view')).toBe(view);
      expect(animate).toHaveBeenCalledWith(
        [{ transform: expect.stringContaining('translate(19px, -102px)') }, { transform: 'none' }],
        expect.objectContaining({ duration: 300 }),
      );
    });

    it('commits only the last quick tab selection and bypasses travel on paused or reduced manual changes', () => {
      const { container, rerender } = render(stack(0));
      const selected = (step: number) => stack(step, { playing: false });
      rerender(selected(1));
      advance(60);
      rerender(selected(2));
      advance(90);
      expect(container.querySelector('.j-runtime b')).toHaveTextContent('LTX');
      expect(container.querySelector('.j-analysis-route')).toBeNull();
      rerender(stack(1, { paused: true, playing: false }));
      expect(container.querySelector('.j-times')).toHaveTextContent('07 / 19 / 27 s');
      rerender(stack(2, { reduced: true }));
      expect(container.querySelector('.j-model-route')).toBeTruthy();
      advance(1000);
      expect(container.querySelector('.j-model-route')).toBeTruthy();
    });

    it('cancels the active sheet as soon as reduced motion is requested', () => {
      const { rerender } = render(stack(1));
      rerender(stack(2, { playing: false }));
      advance(150);
      const moves = animate.mock.results.map(({ value }) => value);
      expect(moves.length).toBeGreaterThan(0);
      rerender(stack(2, { playing: false, reduced: true }));
      for (const move of moves) expect(move.cancel).toHaveBeenCalledOnce();
      rerender(stack(2, { playing: false }));
      advance(500);
      expect(animate).toHaveBeenCalledTimes(moves.length);
    });

    it('holds a manual withdrawal even when auto-advance was already off', () => {
      const tab = (step: number, paused = false) => stack(step, { playing: false, paused });
      const { container, rerender } = render(tab(1));
      rerender(tab(2));
      advance(60);
      rerender(tab(2, true));
      advance(4000);
      expect(container.querySelector('.j-analysis-route')).toBeTruthy();
      rerender(tab(2));
      advance(89);
      expect(container.querySelector('.j-analysis-route')).toBeTruthy();
      advance(1);
      expect(container.querySelector('.j-model-route')).toBeTruthy();
      rerender(tab(1));
      advance(40);
      rerender(tab(1, true));
      rerender(tab(0, true));
      expect(container.querySelector('.j-code')).toBeTruthy();
    });

    it('types the source again on Replay without replacing the scene', () => {
      const { container, rerender } = render(stack(0));
      const view = container.querySelector('.j-view svg');
      const code = container.querySelector('.j-code');
      rerender(stack(0, { take: 1 }));
      advance(150);
      expect(container.querySelector('.j-code')).not.toBe(code);
      expect(container.querySelector('.j-view svg')).toBe(view);
    });
  });

  it('keeps the incoming request in place without previewing a future result', () => {
    const view = (chapter: Director['section']) => <JourneyStory director={frame(chapter)} />;
    const { container, rerender } = render(view(2));
    for (const [id, chapter] of [
      ['generate', 3],
      ['edit', 4],
    ] as const) {
      const dialog = container.querySelector('#' + id + ' .j-dialog')!;
      const request = dialog.querySelector('.j-request');
      expect(request).toBeTruthy();
      expect(dialog).toHaveAttribute('data-upcoming', 'true');
      expect(dialog.querySelector('.j-reply')).toHaveAttribute('aria-hidden', 'true');
      rerender(view(chapter));
      expect(dialog.querySelector('.j-request')).toBe(request);
      expect(dialog).toHaveAttribute('data-upcoming', 'false');
      expect(dialog.querySelector('.j-reply')).toHaveAttribute('aria-hidden', String(chapter === 4));
    }
  });

  it('holds the same question through a failed load and retry without promising a result', () => {
    const d = frame(2);
    const screen = render(<JourneyStory director={d} ready={false} />);
    const request = screen.container.querySelector('#extend .j-request');
    const reply = screen.container.querySelector('#extend .j-reply');
    expect(screen.container.querySelector('#extend .j-waiting')).toBeTruthy();
    expect(reply).toHaveAttribute('aria-hidden', 'true');
    screen.rerender(<JourneyStory director={d} ready={false} retry={vi.fn()} />);
    expect(screen.container.querySelector('#extend .j-waiting')).toBeNull();
    expect(screen.container.querySelector('#extend .j-thinking')).toBeNull();
    expect(reply).toHaveAttribute('aria-hidden', 'true');
    screen.rerender(<JourneyStory director={d} />);
    expect(screen.container.querySelector('#extend .j-request')).toBe(request);
    expect(screen.container.querySelector('#extend .j-thinking')).toBeTruthy();
    expect(reply).toHaveAttribute('aria-hidden', 'false');
  });

  it('keeps a paused tab choice still after Resume without interrupting an earlier animation', () => {
    const view = (step: number, paused: boolean) => (
      <JourneyStory director={frame(2, { step, paused, playing: step === 0 })} />
    );
    const screen = render(view(0, false));
    const turn = () => screen.container.querySelector('#extend .j-turn');
    screen.rerender(view(0, true));
    expect(turn()).toHaveAttribute('data-still', 'false');
    screen.rerender(view(2, true));
    expect(turn()).toHaveAttribute('data-still', 'true');
    screen.rerender(view(2, false));
    expect(turn()).toHaveAttribute('data-still', 'true');
    screen.rerender(view(1, false));
    expect(turn()).toHaveAttribute('data-still', 'false');
  });

  it('lets the trim and the slide answer the first request before Astrid speaks', () => {
    const view = (step: number) => <JourneyStory director={frame(4, { step, settled: true })} />;
    const { container, rerender } = render(view(0));
    const reply = () => container.querySelector('#edit .j-reply');
    const request = container.querySelector('#edit .j-request');
    for (const step of [0, 1, 2]) {
      rerender(view(step));
      expect(container.querySelector('#edit .j-request')).toBe(request);
      expect(container.querySelector('#edit .j-thinking')).toBeNull();
      // Reserve exactly the same reply space throughout the handoff.
      expect(reply()).toHaveTextContent('Closed the gap. That’s 26s of video.');
      expect(reply()).toHaveAttribute('aria-hidden', String(step < 2));
    }
    rerender(view(3));
    expect(container.querySelector('#edit .j-thinking')).toBeTruthy();
  });

  it('makes the retime legible alongside the speed on the timeline', () => {
    const director = frame(4, { step: 5, settled: true });
    const { container } = render(
      <>
        <JourneyStory director={director} />
        <JourneyStage director={director} />
      </>,
    );
    expect(container.querySelector('#edit .j-reply')).toHaveTextContent('I stretched 9s of footage to 15s.');
    expect(container.querySelector('#edit .j-chip')).toHaveTextContent('0.6× · 1.5s crossfade');
    expect(container.querySelector('.j-edit .j-caption')).toHaveTextContent('0.6× Passing shapes');
  });

  it('keeps the previous history through a paused drag, a slide and the three cuts', () => {
    const view = (step: number, paused = false) => (
      <JourneyStage director={frame(4, { step, paused, settled: true })} />
    );
    const { container, rerender } = render(view(0));
    const latest = () => container.querySelector('.j-history p:last-child')?.textContent;
    const advance = (ms: number) =>
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    rerender(view(1));
    advance(300);
    rerender(view(1, true));
    advance(2400);
    expect(latest()).toBe('Light study · 3 clips');
    rerender(view(1));
    advance(299);
    expect(latest()).toBe('Light study · 3 clips');
    advance(1);
    expect(latest()).toBe('You · trimmed First light');

    rerender(view(2));
    advance(819);
    expect(latest()).toBe('You · trimmed First light');
    advance(1);
    expect(latest()).toBe('Astrid · moved two shots left');
    rerender(view(3));
    advance(1999);
    expect(latest()).toBe('Astrid · moved two shots left');
    advance(1);
    expect(latest()).toBe('Astrid · synced all 3 shots');
  });

  it('holds the previous entry as an unfinished move leaves the screen', () => {
    const { container, rerender } = render(<JourneyStage director={frame(4, { step: 1, settled: true })} />);
    rerender(<JourneyStage director={frame(4, { step: 2, settled: true })} />);
    const outgoing = container.querySelector('.j-history');
    rerender(<JourneyStage director={frame(5, { step: 2, settled: true })} />);
    act(() => vi.advanceTimersByTime(6000));
    expect(container.querySelector('.j-history')).toBe(outgoing);
    expect(outgoing).toHaveTextContent('You · trimmed First light');
    expect(outgoing).not.toHaveTextContent('Astrid · moved two shots left');
  });

  it('drops pending history on replay or when switching to a finished edit', () => {
    const view = (step: number, state: Partial<Director> = {}) => (
      <JourneyStage director={frame(4, { step, settled: true, ...state })} />
    );
    const { container, rerender } = render(view(0));
    const latest = () => container.querySelector('.j-history p:last-child')?.textContent;
    rerender(view(1));
    rerender(view(0, { take: 1 }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(latest()).toBe('Light study · 3 clips');
    rerender(view(5, { take: 1 }));
    rerender(view(3, { playing: false, take: 1 }));
    expect(latest()).toBe('Astrid · synced all 3 shots');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(latest()).toBe('Astrid · synced all 3 shots');
    rerender(view(6, { reduced: true }));
    expect(latest()).toBe('You · extended A quiet finish');
  });

  it('keeps the selected cut history on the first frame after Resume', () => {
    const view = (step: number, pinned = false) => (
      <JourneyStage director={frame(4, { step, settled: true, paused: pinned, playing: !pinned })} />
    );
    const { container, rerender } = render(view(0));
    const history = () => container.querySelector('.j-history')!.textContent;
    rerender(view(1));
    act(() => vi.advanceTimersByTime(280));
    rerender(view(6, true));
    rerender(view(4, true));
    const chosen = history();
    expect(chosen).toContain('You · lowered the music');
    rerender(view(4));
    expect(history()).toBe(chosen);
    act(() => vi.advanceTimersByTime(850));
    expect(history()).toBe(chosen);
  });

  it('restarts the entrance gesture on a second Replay during the opening hold', () => {
    const take = (take: number) => <JourneyStage director={frame(4, { take, settled: true })} />;
    const { container, rerender } = render(take(1));
    const pointer = container.querySelector('.j-pointer');
    const panel = container.querySelector('.j-edit');
    act(() => vi.advanceTimersByTime(950));
    rerender(take(2));
    expect(container.querySelector('.j-edit')).toBe(panel);
    expect(container.querySelector('.j-pointer')).not.toBe(pointer);
  });

  it('continues the last four edits when the mix repeats', () => {
    const { container, rerender } = render(<JourneyStage director={frame(4, { step: 12 })} />);
    const rows = () => Array.from(container.querySelectorAll('.j-history p'), (p) => p.textContent);
    const before = rows();
    rerender(<JourneyStage director={frame(4, { step: 7, repeatingMix: true })} />);
    expect(rows()).toEqual([...before.slice(-3), 'Astrid · lowered the music']);
    rerender(<JourneyStage director={frame(4, { step: 7 })} />);
    expect(rows().at(-2)).toBe('You · extended A quiet finish');
  });

  it('folds the same tray closed but stops its player on the first frame', () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const view = render(<JourneyStage director={frame(3, { settled: true, step: 7 })} />);
    const tray = view.container.querySelector('.j-tray');
    expect(tray?.querySelector('video')).toBeTruthy();
    view.rerender(<JourneyStage director={frame(4)} />);
    expect(view.container.querySelector('.j-edit')).toBeTruthy();
    expect(view.container.querySelector('[data-leaving=true] .j-tray')).toBe(tray);
    expect(pause).toHaveBeenCalled();
    expect(view.container.querySelector('video')).toBeNull();
    act(() => vi.advanceTimersByTime(390));
    expect(tray?.isConnected).toBe(true);
    act(() => vi.advanceTimersByTime(340));
    expect(tray?.isConnected).toBe(false);
  });

  it('lets the last edit scroll out with the page, then returns to the same panels', () => {
    const view = render(<JourneyStage director={frame(4, { step: 6, settled: true })} />);
    const history = view.container.querySelector('.j-history');
    view.rerender(<JourneyStage director={frame(5, { step: 6, settled: true })} />);
    act(() => vi.advanceTimersByTime(6000));
    expect(history?.isConnected).toBe(true);
    view.rerender(<JourneyStage director={frame(4, { step: 6, playing: false })} />);
    expect(view.container.querySelector('.j-history')).toBe(history);
  });

  it('cancels the exit on reversal and skips intermediate scenes during a flick', () => {
    const view = render(<JourneyStage director={frame(2, { settled: true, step: 1 })} />);
    const stack = view.container.querySelector('.j-stack');
    expect(stack).toBeTruthy();
    view.rerender(<JourneyStage director={frame(3)} />);
    view.rerender(<JourneyStage director={frame(2, { step: 2 })} />);
    act(() => vi.advanceTimersByTime(300));
    expect(view.container.querySelector('.j-stack')).toBe(stack);
    expect(view.container.querySelector('.j-tray')).toBeNull();
    view.rerender(<JourneyStage director={frame(4)} />);
    expect(view.container.querySelector('[data-leaving=true]')).toBeNull();
  });

  it('switches immediately with reduced motion or paused playback', () => {
    for (const setting of [{ reduced: true }, { paused: true }]) {
      const view = render(<JourneyStage director={frame(2, { settled: true, step: 1 })} />);
      view.rerender(<JourneyStage director={frame(3, setting)} />);
      expect(view.container.querySelector('.j-stack')).toBeNull();
      expect(view.container.querySelector('.j-tray')).toBeTruthy();
      view.unmount();
    }
  });
});

describe('lake playback', () => {
  const request = vi.fn<typeof fetch>();
  const release = vi.fn();
  const create = vi.fn();
  const ready = frame(3, { settled: true, step: 7 });

  beforeEach(() => {
    release.mockReset();
    create.mockReset().mockImplementation(() => 'blob:shot-' + create.mock.calls.length);
    request.mockReset().mockImplementation(async () => new Response('clip'));
    vi.stubGlobal('fetch', request);
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = create;
        static revokeObjectURL = release;
      },
    );
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('projects the active crop onto a late Source cell and clears the flight on resize', async () => {
    const scene = (step: number) => (
      <div className="astrid-public-site">
        <div className="astrid-timeline-surface" />
        <JourneyStage director={frame(3, { settled: true, step, readyStep: 2 })} />
      </div>
    );
    const { container, rerender } = render(scene(2));
    const image = container.querySelector('[data-shot="1"] .j-image')!;
    vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 40, 45, 80));
    vi.spyOn(image.closest('.j-shot')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 40, 45, 93));
    rerender(scene(3));
    const carrier = container.querySelector<HTMLElement>('.j-delivery')!;
    expect(carrier).not.toHaveAttribute('data-ready');
    const slot = document.createElement('div');
    slot.dataset.actionId = 'lake-01';
    slot.style.setProperty('--j-shot', 'url(lake-01-wide.webp)');
    slot.style.setProperty('--j-lake-preview', 'url(01.webp)');
    vi.spyOn(slot, 'getBoundingClientRect').mockReturnValue(new DOMRect(80, 190, 60, 30));
    container.querySelector('.astrid-timeline-surface')!.append(slot);
    await waitFor(() => expect(carrier).toHaveAttribute('data-ready', 'true'));
    const number = (name: string) => parseFloat(carrier.style.getPropertyValue('--drop-' + name));
    expect((number('width') - 2 * number('crop')) * number('scale')).toBeCloseTo(45);
    expect(number('height') * number('scale')).toBeCloseTo(80);
    expect(number('height') - 2 * number('trim')).toBeCloseTo(30);
    expect(number('x')).toBeCloseTo(-67.5);
    expect(number('y')).toBeCloseTo(-125);
    expect(number('lip')).toBeCloseTo(133);
    expect(carrier.style.getPropertyValue('--j-shot')).toContain('lake-01-wide.webp');
    expect(carrier.style.getPropertyValue('--j-lake-preview')).toContain('01.webp');
    expect(slot).toHaveAttribute('data-journey-incoming');
    fireEvent(window, new Event('resize'));
    expect(slot).not.toHaveAttribute('data-journey-incoming');
    expect(carrier).not.toHaveAttribute('data-ready');
  });

  it('waits for the last source before marking it ready on both layouts and in the reply', () => {
    const scene = (readyStep: number) => {
      const d = frame(3, { settled: true, playing: false, step: 7, readyStep });
      return (
        <>
          <JourneyStage director={d} />
          <JourneyStory director={d} />
        </>
      );
    };
    const { container, rerender } = render(scene(6));
    expect(container.querySelectorAll('.j-shot[data-landed=true]')).toHaveLength(4);
    expect(container.querySelector('.j-tray .j-readouts')).toHaveTextContent('4/5 ready');
    expect(container.querySelector('.j-machines')).toHaveTextContent('4/5 ready');
    expect(container.querySelector('#generate .j-reply')).toHaveTextContent('Animating');
    const movie = container.querySelector('video');
    rerender(scene(7));
    expect(container.querySelector('video')).toBe(movie);
    expect(container.querySelectorAll('.j-shot[data-landed=true]')).toHaveLength(5);
    expect(container.querySelector('.j-tray .j-readouts')).toHaveTextContent('5 clips');
    expect(container.querySelector('.j-machines')).toHaveTextContent('Wan2GP');
    expect(container.querySelector('.j-machines')).toHaveTextContent('5/5 ready');
    expect(container.querySelector('#generate .j-reply')).toHaveTextContent(
      'Five 9:16 clips added to Source.',
    );
  });

  it('only retries a missing still on replay or return, then reuses the recovered image', () => {
    const view = render(<JourneyStage director={frame(3)} />);
    const stills = () => [
      ...view.container.querySelectorAll<HTMLImageElement>('.j-image img:not(.j-shot-mink)'),
    ];
    const urls = () => stills().map((img) => img.src);
    const original = urls();
    expect(original).toHaveLength(10);

    const portrait = stills()[1];
    fireEvent.error(portrait);
    view.rerender(<JourneyStage director={frame(3, { step: 1, paused: true })} />);
    expect(portrait.hidden).toBe(true);
    expect(urls()).toEqual(original);

    const replay = frame(3, { take: 1 });
    view.rerender(<JourneyStage director={replay} />);
    const first = original[1] + '?retry=1';
    expect(urls()).toEqual(original.map((url, i) => (i === 1 ? first : url)));
    expect(stills()[1].hidden).toBe(false);

    fireEvent.error(stills()[1]);
    view.rerender(<JourneyStage director={frame(4, { reduced: true })} />);
    view.rerender(<JourneyStage director={replay} />);
    const recovered = original[1] + '?retry=2';
    expect(stills()[1].src).toBe(recovered);
    fireEvent.load(stills()[1]);
    view.rerender(<JourneyStage director={frame(3, { take: 2 })} />);
    expect(urls()).toEqual(original.map((url, i) => (i === 1 ? recovered : url)));

    view.rerender(<JourneyStage key="new visit" director={frame(3)} />);
    expect(urls()).toEqual(original);
  });

  it('fetches each shot once over two rotations and releases all five when leaving', async () => {
    const view = render(<JourneyStage director={ready} />);
    for (let i = 0; i < 10; i++) {
      const current = view.container.querySelectorAll('video');
      expect(current).toHaveLength(1);
      await waitFor(() => expect(current[0].src).toBe('blob:shot-' + ((i % 5) + 1)));
      expect(request).toHaveBeenCalledTimes(Math.min(5, i + 1));
      if (i !== 9) fireEvent.ended(current[0]);
    }
    expect(request.mock.calls.map(([path]) => path)).toEqual(
      [5, 1, 2, 3, 4].map((n) => '/astrid/journey/lake-0' + n + '.mp4'),
    );
    expect(create).toHaveBeenCalledTimes(5);
    expect(release).not.toHaveBeenCalled();
    view.rerender(<JourneyStage director={frame(4)} />);
    expect(release.mock.calls.flat()).toEqual(create.mock.results.map((r) => r.value));
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it('waits for motion and keeps the selected frame when paused and resumed', async () => {
    const view = render(<JourneyStage director={{ ...ready, reduced: true }} />);
    view.rerender(<JourneyStage director={{ ...ready, paused: true }} />);
    expect(request).not.toHaveBeenCalled();
    view.rerender(<JourneyStage director={ready} />);
    const player = view.container.querySelector('video')!;
    await waitFor(() => expect(player.play).toHaveBeenCalledTimes(1));
    player.currentTime = 2.6;
    const src = vi.spyOn(HTMLMediaElement.prototype, 'src', 'set');
    view.rerender(<JourneyStage director={{ ...ready, paused: true }} />);
    expect(player.pause).toHaveBeenCalledTimes(1);
    // A native event may have been queued just before the pause.
    fireEvent.ended(player);
    expect(view.container.querySelector('video')).toBe(player);
    view.rerender(<JourneyStage director={ready} />);
    await waitFor(() => expect(player.play).toHaveBeenCalledTimes(2));
    expect(request).toHaveBeenCalledTimes(1);
    expect(src).not.toHaveBeenCalled();
    expect(player.currentTime).toBe(2.6);
  });

  it('never publishes a stale movie when leaving during a download', async () => {
    let finish!: (data: Blob) => void;
    const body = new Promise<Blob>((resolve) => {
      finish = resolve;
    });
    const response = new Response('clip');
    const blob = vi.spyOn(response, 'blob').mockReturnValue(body);
    request.mockResolvedValueOnce(response);
    const view = render(<JourneyStage director={ready} />);
    await waitFor(() => expect(blob).toHaveBeenCalled());
    view.unmount();
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () => finish(new Blob()));
    expect(create).not.toHaveBeenCalled();
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  });

  it('moves past a stalled decoder, but never while paused', async () => {
    vi.useFakeTimers();
    const view = render(<JourneyStage director={ready} />);
    const shot = () => view.container.querySelector('video')?.closest('.j-shot')?.getAttribute('data-shot');
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(shot()).toBe('5');
    view.rerender(<JourneyStage director={{ ...ready, paused: true }} />);
    await act(() => vi.advanceTimersByTimeAsync(20000));
    expect(shot()).toBe('5');
    view.rerender(<JourneyStage director={ready} />);
    await act(() => vi.advanceTimersByTimeAsync(8000));
    expect(shot()).toBe('1');
  });

  it('advances after the last frame even if WebKit never reports ended', async () => {
    vi.useFakeTimers();
    const view = render(<JourneyStage director={ready} />);
    const player = view.container.querySelector('video')!;
    Object.defineProperty(player, 'duration', { value: 5 });
    player.currentTime = 3.5;
    fireEvent.playing(player);
    await act(() => vi.advanceTimersByTimeAsync(1500));
    player.currentTime = 4.999999999;
    expect(player.isConnected).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(150));
    expect(player.isConnected).toBe(false);
    expect(view.container.querySelector('[data-shot="1"] video')).toBeTruthy();
  });
});
