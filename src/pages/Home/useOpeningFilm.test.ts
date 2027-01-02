// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useOpeningFilm } from './useOpeningFilm';

const film = '/astrid/light-study/first-light.mp4';
const create = vi.fn(() => 'blob:opening');
const revoke = vi.fn();
const response = () => new Response('film', { headers: { 'Content-Type': 'video/mp4' } });

beforeEach(() => {
  history.replaceState(null, '', '/home');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = create;
    static revokeObjectURL = revoke;
  });
  vi.stubGlobal('fetch', vi.fn(async () => response()));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('opening film transfer', () => {
  it('starts on demand, shares the file with the retained editor and releases it on replacement', async () => {
    const view = renderHook(({ active, attempt }) => useOpeningFilm(active, attempt), {initialProps: {active: true, attempt: 0}});
    expect(fetch).not.toHaveBeenCalled();
    const opening = view.result.current(film);
    expect(view.result.current(film)).toBe(opening);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(film, {signal: expect.any(AbortSignal)});
    await expect(opening?.ready).resolves.toBe('blob:opening');
    expect(create).toHaveBeenCalledOnce();
    view.rerender({active: false, attempt: 0});
    expect(revoke).not.toHaveBeenCalled();
    expect(view.result.current(film)).toBe(opening);
    expect(view.result.current('/other.mp4')).toBeUndefined();
    expect(fetch).toHaveBeenCalledOnce();
    view.rerender({active: true, attempt: 0});
    expect(view.result.current(film)).toBe(opening);
    view.rerender({active: true, attempt: 1});
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:opening');
    expect(view.result.current(film)).not.toBe(opening);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('leaves a late opening to the editor once it chose its ordinary URL on Agent', () => {
    const view = renderHook(active => useOpeningFilm(active, 0), {initialProps: false});
    expect(view.result.current(film, 'editor')).toBeUndefined();
    view.rerender(true);
    expect(view.result.current(film)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('guards late editor imports when the tab, page or App view is no longer active', () => {
    const view = renderHook(active => useOpeningFilm(active, 0), {initialProps: true});
    const start = view.result.current;
    view.rerender(false);
    expect(start(film)).toBeUndefined();
    view.rerender(true);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    expect(start(film)).toBeUndefined();
    view.unmount();
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    expect(start(film)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('leaves deep links, offline and data-saving connections to normal player loading', () => {
    const {result} = renderHook(() => useOpeningFilm(true, 0));
    history.replaceState(null, '', '/vision');
    expect(result.current(film)).toBeUndefined();
    history.replaceState(null, '', '/home#generate');
    expect(result.current(film)).toBeUndefined();
    history.replaceState(null, '', '/home');
    vi.stubGlobal('navigator', { onLine: false });
    expect(result.current(film)).toBeUndefined();
    for (const connection of [{saveData: true}, {effectiveType: 'slow-2g'}, {effectiveType: '2g'}]) {
      vi.stubGlobal('navigator', { onLine: true, connection });
      expect(result.current(film)).toBeUndefined();
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['headers', 'body'])('releases playback on stalled %s even if the transfer ignores cancellation', async phase => {
    vi.useFakeTimers();
    try {
      let resume!: () => void;
      const stalled = new Promise<void>(resolve => { resume = resolve; });
      const reply = response();
      if (phase === 'headers') vi.mocked(fetch).mockReturnValueOnce(stalled.then(() => reply));
      else {
        const blob = reply.blob();
        vi.spyOn(reply, 'blob').mockReturnValue(stalled.then(() => blob));
        vi.mocked(fetch).mockResolvedValueOnce(reply);
      }
      const { result } = renderHook(() => useOpeningFilm(true, 0));
      const opening = result.current(film);
      const signal = vi.mocked(fetch).mock.calls[0][1]?.signal;
      await vi.advanceTimersByTimeAsync(19_999);
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(signal?.aborted).toBe(true);
      await expect(opening?.ready).resolves.toBeNull();
      resume();
      await vi.advanceTimersByTimeAsync(0);
      expect(create).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('aborts on unmount and discards a late response even when fetch ignores cancellation', async () => {
    let finish!: (value: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const view = renderHook(() => useOpeningFilm(true, 0));
    const opening = view.result.current(film);
    view.unmount();
    expect(vi.mocked(fetch).mock.calls[0][1]?.signal?.aborted).toBe(true);
    finish(response());
    await expect(opening?.ready).resolves.toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it.each([() => new Response('missing', {status: 404}), () => new Response('<html>'),
    () => new Response('partial', {status: 206}), () => Promise.reject(new TypeError('offline'))])(
    'does not pass failed or incomplete transfers to the decoder', async failed => {
      vi.mocked(fetch).mockImplementationOnce(async () => failed());
      const {result} = renderHook(() => useOpeningFilm(true, 0));
      await expect(result.current(film)?.ready).resolves.toBeNull();
      expect(create).not.toHaveBeenCalled();
    });
});
