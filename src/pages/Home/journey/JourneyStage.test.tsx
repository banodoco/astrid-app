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

  it('continues the last four edits when the mix repeats', () => {
    const { container, rerender } = render(<JourneyStage director={frame(4, { step: 12 })} />);
    const rows = () => Array.from(container.querySelectorAll('.j-history p'), (p) => p.textContent);
    const before = rows();
    rerender(<JourneyStage director={frame(4, { step: 7, repeatingMix: true })} />);
    expect(rows()).toEqual([...before.slice(-3), 'Astrid · lowered the music']);
    rerender(<JourneyStage director={frame(4, { step: 7 })} />);
    expect(rows().at(-2)).toBe('You · extended A quiet finish');
  });

  it('lets the same tray fade away but stops its player on the first frame', () => {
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
    act(() => vi.advanceTimersByTime(270));
    expect(tray?.isConnected).toBe(false);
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
